-- Closes the old "Other (not on the calendar)" path in the database (see 0047).
--
-- Deploy order: run this AFTER the code that sends off_schedule claims is
-- live. The code before it saved these as entries, which this refuses.
--
-- A coach can't insert a session-program entry with no event, or change one
-- (an approved off-schedule session), or turn another entry into one. They
-- can still delete their own unpaid entry. Admins aren't affected, and neither
-- are office hours, 1v1s or reimbursements (not session programs).
--
-- A trigger rather than a tighter RLS policy: a policy hides the row from an
-- update, which then "succeeds" having changed nothing. This says why.
create or replace function refuse_off_schedule_entry() returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  -- No signed-in user = the SQL Editor.
  if auth.uid() is null or is_admin() then return new; end if;

  if (new.event_id is null
        and exists (select 1 from programs where id = new.program_id and entry_mode = 'session'))
     or (tg_op = 'UPDATE' and old.event_id is null
        and exists (select 1 from programs where id = old.program_id and entry_mode = 'session')) then
    raise exception 'A session that isn''t on the schedule has to be sent for review. Refresh the page and try again.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function refuse_off_schedule_entry() from public, anon, authenticated;

create trigger timesheet_entries_refuse_off_schedule
  before insert or update on timesheet_entries
  for each row execute function refuse_off_schedule_entry();
