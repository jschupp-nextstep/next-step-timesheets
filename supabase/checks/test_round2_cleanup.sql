-- Removes what the Round 2 test run left (test_round2_checklist.md).
-- Refuses while a TEST R2 session is still linked to Sprocket: delete it in
-- the app (step 14) and send the export, so Sprocket deletes it too.
do $$
declare
  v_events uuid[] := array(select id from events where session_name like 'TEST R2 -%');
  v_coach uuid := (select id from coaches where name = 'TEST COACH');
begin
  if exists (select 1 from event_sprocket_rows where event_id = any(v_events) and state = 'linked') then
    raise exception 'A TEST R2 session is still in Sprocket. Delete it in the app (Delete session), send the Export to Sprocket file and mark it uploaded, then run this again.';
  end if;
  if exists (select 1 from sprocket_deletions where label like '%TEST R2 -%' and status = 'pending') then
    raise exception 'A TEST R2 delete has not been sent to Sprocket yet. Export to Sprocket, import the file in Sprocket, mark it uploaded, then run this again.';
  end if;

  delete from entry_messages where entry_id in (select id from timesheet_entries where event_id = any(v_events));
  delete from payment_claims where event_id = any(v_events);
  delete from swap_requests where event_id = any(v_events);
  delete from timesheet_entries where event_id = any(v_events);
  delete from events where id = any(v_events);   -- assignments, history, Sprocket rows cascade
  delete from event_series where session_name like 'TEST R2 -%';
  delete from sprocket_deletions where label like '%TEST R2 -%';
  delete from sprocket_export_batches where csv like '%TEST R2 - futsal%';
  delete from schedulers where email = 'schupp.14+scheduler@gmail.com';  -- scopes cascade
  update coaches set is_active = false where id = v_coach;
end $$;

-- Check: every count should be 0.
select
  (select count(*) from events where session_name like 'TEST R2 -%') as test_sessions,
  (select count(*) from event_series where session_name like 'TEST R2 -%') as test_series,
  (select count(*) from sprocket_deletions where label like '%TEST R2 -%') as test_deletes,
  (select count(*) from sprocket_export_batches where csv like '%TEST R2 - futsal%') as test_export_files,
  (select count(*) from schedulers where email = 'schupp.14+scheduler@gmail.com') as test_scheduler;
