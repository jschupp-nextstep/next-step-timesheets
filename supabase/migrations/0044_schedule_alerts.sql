-- Urgent schedule-change alerts (Justin, 2026-12-11).
--
-- When a SCHEDULER (never an admin) changes a session dated today through the
-- next N hours (Settings, default 48) -- add, sub, remove, time change,
-- cancel, restore, or a new session -- an email goes to the alert address
-- (Settings) through Resend, from payroll.next-step-training.com.
-- (Schedulers can't delete sessions: schedule_delete_event is admin-only.)
--
-- How:
--   * A trigger on schedule_changes (every scheduler change is logged there)
--     adds the change to an alert row for that session. Changes to the same
--     session less than 2 minutes apart share one alert.
--   * schedule_alerts_flush(), run every minute by pg_cron, sends each alert
--     2 minutes after its last change, by pg_net to Resend's API, and records
--     whether Resend accepted it. The Resend API key is read from Supabase Vault
--     (secret name 'resend_api_key') -- it is never in this file.
--
-- BEFORE RUNNING: enable the pg_cron and pg_net extensions (Database ->
-- Extensions). AFTER RUNNING: store the key, in the SQL Editor:
--   select vault.create_secret('re_...your key...', 'resend_api_key');
-- Until the key is stored, alerts are recorded as 'skipped' (no key).
--
-- Additive: new columns, table and functions; the deployed Settings page
-- ignores the new columns. Run BEFORE pushing the new Settings page.

create extension if not exists pg_net;
create extension if not exists pg_cron;

alter table app_settings
  add column if not exists urgent_alert_email text,
  add column if not exists urgent_alert_hours int not null default 48
    check (urgent_alert_hours between 1 and 336),
  add column if not exists app_url text not null default 'https://jschupp-nextstep.github.io/next-step-timesheets/';

update app_settings set urgent_alert_email = 'jschupp@next-step-training.com'
where id = 1 and urgent_alert_email is null;

create table schedule_alerts (
  id uuid primary key default gen_random_uuid(),
  -- No foreign key: the alert outlives the session if it is deleted later.
  event_id uuid not null,
  scheduler_email text not null,
  scheduler_name text,
  first_change_at timestamptz not null default now(),
  last_change_at timestamptz not null default now(),
  -- [{at, what, reason}] in order.
  changes jsonb not null default '[]',
  -- The session as it stood after the latest change.
  session jsonb not null default '{}',
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  subject text,
  sent_to text,
  request_id bigint,
  sent_at timestamptz,
  error text
);
create index schedule_alerts_open_idx on schedule_alerts (event_id, scheduler_email) where status = 'pending';

alter table schedule_alerts enable row level security;
revoke all on schedule_alerts from anon, authenticated;
grant select on schedule_alerts to authenticated;
create policy "Admins read schedule_alerts" on schedule_alerts for select using (is_admin());

-- Is a session (date + start) between today and now + the alert window?
create or replace function schedule_alert_in_window(p_date date, p_start time) returns boolean
language sql stable security definer
set search_path = public
as $$
  select p_date >= (now() at time zone 'America/New_York')::date
     and (p_date + coalesce(p_start, time '00:00'))
         <= (now() at time zone 'America/New_York')
            + make_interval(hours => coalesce((select urgent_alert_hours from app_settings where id = 1), 48));
$$;

create or replace function schedule_alert_time(t time) returns text
language sql immutable as $$ select to_char(t, 'FMHH12:MI AM') $$;

create or replace function schedule_alert_session(p_event_id uuid) returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'program', p.name,
    'date', e.event_date,
    'start', e.start_time,
    'end', e.end_time,
    'name', e.session_name,
    'location', l.name,
    'cancelled', e.is_cancelled,
    'timing', e.cancellation_timing,
    'coaches', coalesce((select string_agg(c.name, ', ' order by c.name)
                         from event_assignments a join coaches c on c.id = a.coach_id
                         where a.event_id = e.id), ''))
  from events e
  join programs p on p.id = e.program_id
  left join locations l on l.id = e.location_id
  where e.id = p_event_id;
$$;

-- One line describing a logged change.
create or replace function schedule_alert_line(c schedule_changes) returns text
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_timing text := (select case cancellation_timing
                             when 'in_advance' then ' (in advance)'
                             when 'same_day' then ' (same day, before arrival)'
                             when 'after_arrival' then ' (after coaches arrived)' else '' end
                    from events where id = c.event_id);
begin
  return case c.change_type
    when 'create' then 'New session'
    when 'add' then 'Added ' || schedule_coach_name(c.added_coach_id)
    when 'remove' then 'Removed ' || schedule_coach_name(c.removed_coach_id)
    when 'sub' then 'Sub: ' || schedule_coach_name(c.added_coach_id) || ' covering for ' || schedule_coach_name(c.removed_coach_id)
    when 'time' then 'Time: ' || coalesce(schedule_alert_time(c.old_start_time) || '–' || schedule_alert_time(c.old_end_time), 'none')
                     || ' → ' || coalesce(schedule_alert_time(c.new_start_time) || '–' || schedule_alert_time(c.new_end_time), 'none')
    when 'cancel' then 'Cancelled' || coalesce(v_timing, '')
    when 'restore' then 'Restored (no longer cancelled)'
    else initcap(c.change_type)
  end;
end;
$$;

-- After a change is logged: add it to the session's open alert, if a
-- scheduler made it and the session is inside the window.
create or replace function schedule_alert_note() returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  e events%rowtype;
  v_alert uuid;
  v_change jsonb;
begin
  if new.changed_by_role <> 'scheduler' then
    return null;
  end if;
  select * into e from events where id = new.event_id;
  if not found then
    return null;
  end if;
  -- A time change counts if the session was or is now inside the window.
  if not (schedule_alert_in_window(e.event_date, e.start_time)
          or (new.change_type = 'time' and schedule_alert_in_window(e.event_date, new.old_start_time))) then
    return null;
  end if;

  v_change := jsonb_build_object('at', new.changed_at, 'what', schedule_alert_line(new), 'reason', new.reason);

  select id into v_alert from schedule_alerts
  where event_id = new.event_id and scheduler_email = new.changed_by_email
    and status = 'pending' and last_change_at > now() - interval '2 minutes'
  order by last_change_at desc limit 1
  for update;

  if v_alert is null then
    insert into schedule_alerts (event_id, scheduler_email, scheduler_name, changes, session)
    values (new.event_id, new.changed_by_email,
            (select name from schedulers where email = new.changed_by_email),
            jsonb_build_array(v_change), schedule_alert_session(new.event_id));
  else
    update schedule_alerts
      set changes = changes || jsonb_build_array(v_change),
          session = schedule_alert_session(new.event_id),
          last_change_at = now()
      where id = v_alert;
  end if;
  return null;
end;
$$;

create trigger schedule_changes_alert
  after insert on schedule_changes
  for each row execute function schedule_alert_note();

create or replace function schedule_alert_html_escape(t text) returns text
language sql immutable as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

-- The email for one alert: {subject, html, text}.
create or replace function schedule_alert_email(p_alert_id uuid) returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  a schedule_alerts%rowtype;
  s jsonb;
  v_when text;
  v_who text;
  v_link text;
  v_lines_html text;
  v_lines_text text;
  v_session text;
begin
  select * into a from schedule_alerts where id = p_alert_id;
  if not found then return null; end if;
  -- Fresh details if the session still exists, else the last ones saved.
  s := coalesce(schedule_alert_session(a.event_id), a.session);

  v_when := to_char((s ->> 'date')::date, 'Dy FMMM/FMDD');
  v_who := coalesce(a.scheduler_name || ' (' || a.scheduler_email || ')', a.scheduler_email);
  v_link := (select app_url from app_settings where id = 1) || '#/schedule-board/event/' || a.event_id;
  v_session := concat_ws(' · ',
    s ->> 'program',
    nullif(s ->> 'name', ''),
    v_when || coalesce(' ' || schedule_alert_time((s ->> 'start')::time) || '–' || schedule_alert_time((s ->> 'end')::time), ''),
    case when (s ->> 'cancelled')::boolean then 'CANCELLED' end);

  select string_agg('<li>' || schedule_alert_html_escape(x ->> 'what')
                    || ' <span style="color:#666">— reason: “' || schedule_alert_html_escape(x ->> 'reason') || '”</span></li>', ''),
         string_agg('- ' || (x ->> 'what') || ' (reason: "' || (x ->> 'reason') || '")', E'\n')
    into v_lines_html, v_lines_text
  from jsonb_array_elements(a.changes) x;

  return jsonb_build_object(
    'subject', 'Schedule change: ' || (s ->> 'program') || ' ' || v_when,
    'html',
      '<p><strong>' || schedule_alert_html_escape(v_who) || '</strong> changed a session in the next '
      || (select urgent_alert_hours from app_settings where id = 1) || ' hours:</p>'
      || '<ul>' || v_lines_html || '</ul>'
      || '<p><strong>Session:</strong> ' || schedule_alert_html_escape(v_session) || '<br>'
      || '<strong>Location:</strong> ' || schedule_alert_html_escape(coalesce(s ->> 'location', '—')) || '<br>'
      || '<strong>Coaches now:</strong> ' || schedule_alert_html_escape(coalesce(nullif(s ->> 'coaches', ''), 'nobody')) || '</p>'
      || '<p><a href="' || schedule_alert_html_escape(v_link) || '">Open the session</a></p>',
    'text',
      v_who || ' changed a session:' || E'\n' || v_lines_text || E'\n\n'
      || 'Session: ' || v_session || E'\n'
      || 'Location: ' || coalesce(s ->> 'location', '—') || E'\n'
      || 'Coaches now: ' || coalesce(nullif(s ->> 'coaches', ''), 'nobody') || E'\n\n'
      || v_link);
end;
$$;

-- Every minute (pg_cron): record Resend's answers, then send alerts whose last
-- change was 2+ minutes ago.
create or replace function schedule_alerts_flush() returns int
language plpgsql security definer
set search_path = public
as $$
declare
  r schedule_alerts%rowtype;
  v_to text[];
  v_key text;
  v_mail jsonb;
  v_req bigint;
  v_sent int := 0;
begin
  update schedule_alerts a
    set status = case when resp.status_code between 200 and 299 then 'sent' else 'failed' end,
        sent_at = case when resp.status_code between 200 and 299 then now() end,
        error = case when resp.status_code between 200 and 299 then null
                     else left(coalesce(resp.status_code::text || ': ' || resp.content::text, resp.error_msg, 'no answer'), 500) end
  from net._http_response resp
  where a.status = 'sending' and resp.id = a.request_id;

  update schedule_alerts set status = 'failed', error = 'No answer from Resend after 15 minutes'
  where status = 'sending' and last_change_at < now() - interval '15 minutes';

  select array(select btrim(x) from unnest(string_to_array(urgent_alert_email, ',')) x where btrim(x) <> '')
    into v_to from app_settings where id = 1;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'resend_api_key' limit 1;

  for r in
    select * from schedule_alerts
    where status = 'pending' and last_change_at <= now() - interval '2 minutes'
    order by first_change_at
    for update skip locked
  loop
    v_mail := schedule_alert_email(r.id);
    if coalesce(array_length(v_to, 1), 0) = 0 or v_key is null then
      update schedule_alerts
        set status = 'skipped', subject = v_mail ->> 'subject',
            error = case when v_key is null then 'No Resend key in Vault (resend_api_key)' else 'No alert address in Settings' end
        where id = r.id;
      continue;
    end if;
    select net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object(
        'from', 'Next Step Timesheets <alerts@payroll.next-step-training.com>',
        'to', to_jsonb(v_to),
        'subject', v_mail ->> 'subject',
        'html', v_mail ->> 'html',
        'text', v_mail ->> 'text'),
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json')
    ) into v_req;
    update schedule_alerts
      set status = 'sending', request_id = v_req, subject = v_mail ->> 'subject', sent_to = array_to_string(v_to, ', ')
      where id = r.id;
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end;
$$;

revoke execute on function
  schedule_alert_in_window(date, time), schedule_alert_session(uuid), schedule_alert_line(schedule_changes),
  schedule_alert_note(), schedule_alert_email(uuid), schedule_alerts_flush()
from public, anon, authenticated;

select cron.schedule('schedule-alerts', '* * * * *', 'select public.schedule_alerts_flush()');
