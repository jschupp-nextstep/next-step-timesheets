-- Self-check for 0047 and 0048 (sessions that aren't on the schedule). Runs as
-- a pretend coach and an admin, and ALWAYS ends with an error on purpose, so
-- nothing it creates or changes is kept (including the cutover date it moves
-- to be able to test before Jan 1). Read the result in the error message:
-- every line should start with PASS. Before 0048 is run, the three "closed"
-- lines say SKIP instead.
do $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_sess uuid; v_office uuid; v_flat uuid; v_reimb uuid;
  v_loc uuid := (select id from locations where is_active and name <> 'Location TBD' order by name limit 1);
  v_coach uuid; v_other uuid; v_event uuid;
  v_c1 uuid; v_c2 uuid; v_c3 uuid; v_c4 uuid; v_id uuid; v_e1 uuid; v_e2 uuid; v_seen timestamptz;
  v_closed boolean := exists (select 1 from pg_trigger where tgname = 'timesheet_entries_refuse_off_schedule');
  v_coach_jwt text := '{"sub":"00000000-0000-0000-0000-000000000047","email":"offschedulecheck@example.com","role":"authenticated"}';
  v_admin_jwt text := json_build_object('sub', '00000000-0000-0000-0000-000000000048',
    'email', (select email from admins limit 1), 'role', 'authenticated')::text;
  v_out text[] := '{}';
  v_n int; v_msg text; r record;
begin
  select id into v_sess from programs where name = 'Annual Program';
  select id into v_office from programs where entry_mode = 'direct_time' limit 1;
  select id into v_flat from programs where entry_mode = 'direct_flat' limit 1;
  select id into v_reimb from programs where entry_mode = 'reimbursement' limit 1;
  update app_settings set cutover_date = v_today - 30 where id = 1;
  insert into coaches (name, initials, email) values ('OFF SCHEDULE CHECK', 'OSC', 'offschedulecheck@example.com') returning id into v_coach;
  insert into coaches (name, initials) values ('OFF SCHEDULE CHECK 2', 'OS2') returning id into v_other;
  insert into events (program_id, location_id, event_date, start_time, end_time, session_name)
    values (v_sess, v_loc, v_today, '08:00', '09:00', 'OFF SCHEDULE CHECK') returning id into v_event;

  -- As the coach: four claims.
  perform set_config('request.jwt.claims', v_coach_jwt, true);
  execute 'set local role authenticated';
  insert into payment_claims (coach_id, claim_type, program_id, location_id, approx_date, start_time, end_time, session_name, notes, status)
    values (v_coach, 'off_schedule', v_sess, v_loc, v_today, '17:00', '18:30', 'Extra practice', 'Coach note', 'approved') returning id into v_c1;
  insert into payment_claims (coach_id, claim_type, program_id, location_other, approx_date, start_time, end_time, session_name)
    values (v_coach, 'off_schedule', v_sess, 'Smith Park', v_today, '12:00', '14:00', 'Clinic') returning id into v_c2;
  insert into payment_claims (coach_id, claim_type, program_id, location_id, approx_date, start_time, end_time, session_name)
    values (v_coach, 'off_schedule', v_sess, v_loc, v_today, '20:00', '21:00', 'Denied one') returning id into v_c3;
  select count(*) into v_n from timesheet_entries where coach_id = v_coach;
  select status into v_msg from payment_claims where id = v_c1;
  v_out := v_out || format('%s send: 3 claims, %s entries; claim sent as "approved" is saved as %s',
    case when v_n = 0 and v_msg = 'pending' then 'PASS' else 'FAIL' end, v_n, v_msg);

  -- Fix one that's waiting.
  update payment_claims set end_time = '18:00' where id = v_c1;
  get diagnostics v_n = row_count;
  v_out := v_out || format('%s edit a waiting claim: %s row changed', case when v_n = 1 then 'PASS' else 'FAIL' end, v_n);

  begin
    insert into payment_claims (coach_id, claim_type, program_id, location_id, approx_date, start_time, end_time, session_name)
      values (v_coach, 'off_schedule', v_sess, v_loc, v_today, '17:00', '19:00', 'Extra practice again');
    v_out := v_out || 'FAIL double send: a second claim was saved'::text;
  exception when unique_violation then v_out := v_out || 'PASS double send: refused'::text;
  end;
  begin
    insert into payment_claims (coach_id, claim_type, program_id, location_id, approx_date, start_time, end_time, session_name)
      values (v_other, 'off_schedule', v_sess, v_loc, v_today, '10:00', '11:00', 'For someone else');
    v_out := v_out || 'FAIL another coach''s claim was saved'::text;
  exception when insufficient_privilege then v_out := v_out || 'PASS claim for another coach: refused'::text;
  end;
  begin
    insert into payment_claims (coach_id, claim_type, program_id, location_id, approx_date, start_time, end_time, session_name)
      values (v_coach, 'off_schedule', v_office, v_loc, v_today, '10:00', '11:00', 'Office hours');
    v_out := v_out || 'FAIL office hours claim was saved'::text;
  exception when invalid_parameter_value then v_out := v_out || 'PASS claim for office hours: refused'::text;
  end;
  begin
    perform approve_off_schedule_claim(v_c1, (select updated_at from payment_claims where id = v_c1), '17:00', '18:00', v_loc);
    v_out := v_out || 'FAIL a coach approved a claim'::text;
  exception when insufficient_privilege then v_out := v_out || 'PASS coach approving: refused'::text;
  end;
  execute 'reset role';

  -- As an admin: approve as sent, correct and approve, deny.
  perform set_config('request.jwt.claims', v_admin_jwt, true);
  execute 'set local role authenticated';
  select updated_at into v_seen from payment_claims where id = v_c1;
  begin
    perform approve_off_schedule_claim(v_c1, v_seen - interval '1 second', '17:00', '18:00', v_loc);
    v_out := v_out || 'FAIL approved a claim that changed since it was opened'::text;
  exception when invalid_parameter_value then v_out := v_out || 'PASS claim changed since opened: refused'::text;
  end;
  v_e1 := approve_off_schedule_claim(v_c1, v_seen, '17:00', '18:00', v_loc);
  select * into r from timesheet_entries where id = v_e1;
  v_out := v_out || format('%s approve: AP %s-%s = %s hrs (no early minutes), %s, note "%s"',
    case when r.hours = 1.00 and r.start_time = '17:00' and r.status = 'pending' and r.location_id = v_loc and r.event_id is null
      then 'PASS' else 'FAIL' end, r.start_time, r.end_time, r.hours, r.status, r.notes);
  begin
    perform approve_off_schedule_claim(v_c1, v_seen, '17:00', '18:00', v_loc);
    v_out := v_out || 'FAIL approved twice'::text;
  exception when invalid_parameter_value then
    select count(*) into v_n from timesheet_entries where coach_id = v_coach;
    v_out := v_out || format('%s approve twice: refused, %s entry', case when v_n = 1 then 'PASS' else 'FAIL' end, v_n);
  end;

  v_e2 := approve_off_schedule_claim(v_c2, (select updated_at from payment_claims where id = v_c2), '12:30', '14:00', null, 'Smith Park');
  select e.hours, e.notes, c.start_time as sent, c.approved_start_time as approved into r
    from timesheet_entries e, payment_claims c where e.id = v_e2 and c.id = v_c2;
  v_out := v_out || format('%s correct and approve: sent %s, approved %s, %s hrs, note "%s"',
    case when r.hours = 1.50 and r.sent = '12:00' and r.approved = '12:30' and r.notes = 'Location: Smith Park' then 'PASS' else 'FAIL' end,
    r.sent, r.approved, r.hours, r.notes);

  update payment_claims set status = 'denied' where id = v_c3;
  select count(*) into v_n from timesheet_entries where coach_id = v_coach;
  v_out := v_out || format('%s deny: still %s entries', case when v_n = 2 then 'PASS' else 'FAIL' end, v_n);
  execute 'reset role';

  -- A change to an approved session updates its entry.
  perform set_config('request.jwt.claims', v_coach_jwt, true);
  execute 'set local role authenticated';
  insert into payment_claims (coach_id, claim_type, program_id, location_id, approx_date, start_time, end_time, session_name, replaces_entry_id)
    values (v_coach, 'off_schedule', v_sess, v_loc, v_today, '17:00', '19:00', 'Extra practice', v_e1) returning id into v_c4;
  execute 'reset role';
  perform set_config('request.jwt.claims', v_admin_jwt, true);
  execute 'set local role authenticated';
  v_id := approve_off_schedule_claim(v_c4, (select updated_at from payment_claims where id = v_c4), '17:00', '19:00', v_loc);
  select count(*), max(hours) filter (where id = v_e1) as hours into r from timesheet_entries where coach_id = v_coach;
  v_out := v_out || format('%s change an approved session: same entry, now %s hrs, still %s entries',
    case when v_id = v_e1 and r.hours = 2.00 and r.count = 2 then 'PASS' else 'FAIL' end, r.hours, r.count);
  execute 'reset role';

  -- The old path (0048).
  perform set_config('request.jwt.claims', v_coach_jwt, true);
  execute 'set local role authenticated';
  if not v_closed then
    v_out := v_out || array['SKIP closed insert: 0048 not run yet', 'SKIP closed edit: 0048 not run yet', 'SKIP closed unlink: 0048 not run yet'];
  else
    begin
      insert into timesheet_entries (coach_id, program_id, entry_date, start_time, end_time, hours, session_name)
        values (v_coach, v_sess, v_today, '10:00', '11:00', 1, 'Old path');
      v_out := v_out || 'FAIL closed insert: a coach saved an entry with no event'::text;
    exception when insufficient_privilege then v_out := v_out || 'PASS closed insert: refused'::text;
    end;
    begin
      update timesheet_entries set hours = 9 where id = v_e1;
      v_out := v_out || 'FAIL closed edit: a coach changed an approved session'::text;
    exception when insufficient_privilege then v_out := v_out || 'PASS closed edit: refused'::text;
    end;
    insert into timesheet_entries (coach_id, program_id, event_id, location_id, entry_date, start_time, end_time, hours)
      values (v_coach, v_sess, v_event, v_loc, v_today, '08:00', '09:00', 1) returning id into v_id;
    begin
      update timesheet_entries set event_id = null, hours = 9 where id = v_id;
      v_out := v_out || 'FAIL closed unlink: a coach unlinked an entry from its event'::text;
    exception when insufficient_privilege then v_out := v_out || 'PASS closed unlink: refused (and Confirm hours still saves)'::text;
    end;
  end if;

  -- Office hours, 1v1 and reimbursement still save and edit.
  insert into timesheet_entries (coach_id, program_id, entry_date, start_time, end_time, hours, session_name)
    values (v_coach, v_office, v_today, '10:00', '11:00', 1, 'Office Hours') returning id into v_id;
  update timesheet_entries set end_time = '12:00', hours = 2 where id = v_id;
  get diagnostics v_n = row_count;
  insert into timesheet_entries (coach_id, program_id, entry_date, hours, session_name, notes)
    values (v_coach, v_flat, v_today, 1, '60 minute session', 'Check');
  insert into timesheet_entries (coach_id, program_id, entry_date, flat_amount, session_name, notes)
    values (v_coach, v_reimb, v_today, 12.50, 'Reimbursement', 'Check');
  v_out := v_out || format('%s office hours, 1v1, reimbursement: saved, %s edited', case when v_n = 1 then 'PASS' else 'FAIL' end, v_n);

  -- A coach can still delete an unpaid approved session.
  delete from timesheet_entries where id = v_e1;
  get diagnostics v_n = row_count;
  v_out := v_out || format('%s coach deletes an unpaid approved session: %s deleted', case when v_n = 1 then 'PASS' else 'FAIL' end, v_n);
  execute 'reset role';

  -- An admin can still add and edit one with no event.
  perform set_config('request.jwt.claims', v_admin_jwt, true);
  execute 'set local role authenticated';
  insert into timesheet_entries (coach_id, program_id, entry_date, start_time, end_time, hours, session_name)
    values (v_coach, v_sess, v_today, '10:00', '11:00', 1, 'By hand') returning id into v_id;
  update timesheet_entries set hours = 1.25 where id = v_id;
  get diagnostics v_n = row_count;
  v_out := v_out || format('%s admin insert and edit with no event: %s edited', case when v_n = 1 then 'PASS' else 'FAIL' end, v_n);
  execute 'reset role';

  raise exception E'RESULT (all rolled back):\n%', array_to_string(v_out, E'\n');
end $$;
