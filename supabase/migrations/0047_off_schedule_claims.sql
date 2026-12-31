-- Sessions that aren't on the schedule go to review (Justin, 2026-12-30).
--
-- "Other (not on the calendar)" used to save straight to timesheet_entries.
-- It now sends a payment_claims row of a new type, 'off_schedule', which an
-- admin approves (with corrected times or location if needed) or denies.
-- A new type rather than stretching 'unstructured': that one has no times and
-- its hours are typed in by the admin.
--
-- Deploy order: run this BEFORE pushing the matching code. It only adds; the
-- deployed code neither reads nor writes any of it. 0048 closes the old path
-- and runs AFTER the new code is live.
--
-- Deliberately NO second foreign key to locations, programs, coaches or
-- events: the deployed screens embed those from payment_claims, and a second
-- one would make the embeds ambiguous (what 0020 did). So the approved
-- location is kept as text here; the entry itself has the real location_id.

alter table payment_claims
  add column session_name text,
  add column start_time time,
  add column end_time time,
  -- "Somewhere else": typed instead of a listed location.
  add column location_other text,
  -- What was approved, when it can differ from what the coach sent.
  add column approved_start_time time,
  add column approved_end_time time,
  add column approved_location text,
  -- A change to a session that was already approved: approving updates that
  -- entry instead of adding a second one. If the coach deletes the entry
  -- meanwhile, this goes null and approving makes a new entry.
  add column replaces_entry_id uuid references timesheet_entries (id) on delete set null,
  -- Lets approval notice the coach edited the claim while it was open.
  add column updated_at timestamptz not null default now();

alter table payment_claims alter column location_id drop not null;

alter table payment_claims drop constraint payment_claims_claim_type_check;
alter table payment_claims add constraint payment_claims_claim_type_check check (
  claim_type in ('late_event', 'unassigned_claim', 'unstructured', 'hours_correction', 'off_schedule')
);

alter table payment_claims drop constraint payment_claims_event_id_matches_type;
alter table payment_claims add constraint payment_claims_event_id_matches_type check (
  (claim_type in ('unstructured', 'off_schedule')) = (event_id is null)
);

-- approx_date holds the session's date for off_schedule too, so
-- claim_date() and the coach date rules (0015) cover it unchanged.
alter table payment_claims drop constraint payment_claims_approx_date_only_unstructured;
alter table payment_claims add constraint payment_claims_approx_date_only_unstructured check (
  claim_type in ('unstructured', 'off_schedule') or approx_date is null
);

alter table payment_claims add constraint payment_claims_off_schedule_fields check (
  case when claim_type = 'off_schedule' then
    approx_date is not null
    and start_time is not null and end_time is not null and end_time > start_time
    and coalesce(btrim(session_name), '') <> ''
    -- A listed location or a typed one, never both.
    and (location_id is null) = (coalesce(btrim(location_other), '') <> '')
  else
    -- Every other type still needs a listed location.
    location_id is not null
    and session_name is null and start_time is null and end_time is null and location_other is null
    and approved_start_time is null and approved_end_time is null and approved_location is null
    and replaces_entry_id is null
  end
);

-- A double tap on "Send for review" can't make two claims.
create unique index payment_claims_one_pending_off_schedule
  on payment_claims (coach_id, program_id, approx_date, start_time)
  where status = 'pending' and claim_type = 'off_schedule';
create unique index payment_claims_one_pending_change
  on payment_claims (replaces_entry_id)
  where status = 'pending' and replaces_entry_id is not null;

create or replace function check_off_schedule_claim() returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  e timesheet_entries%rowtype;
begin
  if new.claim_type <> 'off_schedule' then return new; end if;
  new.updated_at := now();

  if tg_op = 'INSERT' or new.program_id is distinct from old.program_id then
    if not exists (select 1 from programs where id = new.program_id and entry_mode = 'session') then
      raise exception 'This program isn''t logged this way.' using errcode = '22023';
    end if;
  end if;

  if is_admin() then return new; end if;

  -- A coach can't decide their own claim or fill in the approved values.
  if tg_op = 'INSERT' then
    new.status := 'pending';
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.approved_start_time := null;
    new.approved_end_time := null;
    new.approved_location := null;
  else
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
    new.approved_start_time := old.approved_start_time;
    new.approved_end_time := old.approved_end_time;
    new.approved_location := old.approved_location;
  end if;

  if new.replaces_entry_id is not null
     and (tg_op = 'INSERT' or new.replaces_entry_id is distinct from old.replaces_entry_id) then
    select * into e from timesheet_entries where id = new.replaces_entry_id;
    if not found or e.coach_id <> new.coach_id or e.event_id is not null
       or not exists (select 1 from programs where id = e.program_id and entry_mode = 'session') then
      raise exception 'That entry can''t be changed this way.' using errcode = '22023';
    end if;
    if e.status <> 'pending' then
      raise exception 'That session has already been paid. Contact Next Step.' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create trigger payment_claims_check_off_schedule
  before insert or update on payment_claims
  for each row execute function check_off_schedule_claim();

-- Approves one off_schedule claim: makes (or, for a change, updates) the
-- timesheet entry and closes the claim in one transaction, so a double click
-- can't pay twice. Pays exactly the times passed in -- no early minutes
-- (Justin, 2026-12-30). p_seen is the claim's updated_at as the admin saw it.
create or replace function approve_off_schedule_claim(
  p_claim_id uuid,
  p_seen timestamptz,
  p_start_time time,
  p_end_time time,
  p_location_id uuid,
  p_location_other text default null
) returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  c payment_claims%rowtype;
  e timesheet_entries%rowtype;
  v_entry uuid;
  v_place text;
  v_hours numeric;
  v_notes text;
begin
  if not is_admin() then
    raise exception 'Not allowed: only an admin can approve claims.' using errcode = '42501';
  end if;
  select * into c from payment_claims where id = p_claim_id for update;
  if not found then raise exception 'That claim no longer exists.' using errcode = 'P0002'; end if;
  if c.claim_type <> 'off_schedule' then
    raise exception 'This claim isn''t for a session that''s off the schedule.' using errcode = '22023';
  end if;
  if c.status <> 'pending' then
    raise exception 'This claim was already %.', c.status using errcode = '22023';
  end if;
  if c.updated_at is distinct from p_seen then
    raise exception 'The coach changed this claim after you opened it. Close it and check it again.' using errcode = '22023';
  end if;
  if p_start_time is null or p_end_time is null or p_end_time <= p_start_time then
    raise exception 'The end time has to be after the start time.' using errcode = '22023';
  end if;

  if p_location_id is not null then
    select name into v_place from locations where id = p_location_id;
    if not found then raise exception 'That location no longer exists.' using errcode = 'P0002'; end if;
  else
    v_place := nullif(btrim(p_location_other), '');
    if v_place is null then raise exception 'Pick a location.' using errcode = '22023'; end if;
  end if;

  v_hours := round(extract(epoch from (p_end_time - p_start_time)) / 3600, 2);
  -- An entry has nowhere else to keep a typed-in location.
  v_notes := nullif(concat_ws(E'\n',
    case when p_location_id is null then 'Location: ' || v_place end,
    nullif(btrim(c.notes), '')), '');

  if c.replaces_entry_id is not null then
    select * into e from timesheet_entries where id = c.replaces_entry_id for update;
    if e.status <> 'pending' then
      raise exception 'The session this changes has already been paid. Deny this claim, or add an adjustment.' using errcode = '22023';
    end if;
    update timesheet_entries
      set program_id = c.program_id, location_id = p_location_id, entry_date = c.approx_date,
          start_time = p_start_time, end_time = p_end_time, hours = v_hours,
          session_name = btrim(c.session_name), notes = v_notes
      where id = e.id;
    v_entry := e.id;
  else
    insert into timesheet_entries
      (coach_id, program_id, event_id, location_id, entry_date, start_time, end_time, hours, session_name, notes, status)
    values
      (c.coach_id, c.program_id, null, p_location_id, c.approx_date, p_start_time, p_end_time, v_hours,
       btrim(c.session_name), v_notes, 'pending')
    returning id into v_entry;
  end if;

  update payment_claims
    set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
        approved_start_time = p_start_time, approved_end_time = p_end_time, approved_location = v_place
    where id = c.id;
  return v_entry;
end;
$$;

revoke execute on function
  check_off_schedule_claim(), approve_off_schedule_claim(uuid, timestamptz, time, time, uuid, text)
from public, anon;
grant execute on function approve_off_schedule_claim(uuid, timestamptz, time, time, uuid, text) to authenticated;
