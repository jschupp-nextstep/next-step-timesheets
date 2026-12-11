-- Self-check for 0044 (urgent schedule-change alerts). Runs as a pretend
-- scheduler and ALWAYS ends with an error on purpose, so nothing it creates is
-- kept and no email is sent (pg_net only sends after a commit). Read the
-- result in the error message. Expected, in order:
--   PASS soon: 1 alert, 2 changes (Added …, Sub: … covering for …)
--   PASS far: no alert (outside the window)
--   PASS admin: no alert (admin changes never alert)
--   PASS regroup: a change 3+ minutes after the last one starts a new alert
--   PASS time: a time change alerts with old → new times
--   PASS subject: "Schedule change: <program> <day> <date>"
--   PASS flush: every due alert left 'pending' (sending, or skipped if no key/address)
do $$
declare
  v_prog uuid := (select id from programs where name = 'Annual Program');
  v_loc uuid := (select id from locations where is_active order by name limit 1);
  v_today date := (now() at time zone 'America/New_York')::date;
  v_c1 uuid; v_c2 uuid;
  v_soon uuid; v_far uuid; v_admin uuid; v_moved uuid;
  v_sched uuid;
  v_mail jsonb;
  v_out text[] := '{}';
begin
  select id into v_c1 from coaches where is_active order by name limit 1;
  select id into v_c2 from coaches where is_active order by name offset 1 limit 1;

  insert into schedulers (name, email) values ('ALERT CHECK', 'alertcheck@example.com') returning id into v_sched;
  insert into scheduler_scopes (scheduler_id, program_id) values (v_sched, v_prog);
  insert into events (program_id, location_id, event_date, start_time, end_time, session_name)
    values (v_prog, v_loc, v_today + 1, '17:00', '18:00', 'ALERT CHECK soon') returning id into v_soon;
  insert into events (program_id, location_id, event_date, start_time, end_time, session_name)
    values (v_prog, v_loc, v_today + 5, '17:00', '18:00', 'ALERT CHECK far') returning id into v_far;
  insert into events (program_id, location_id, event_date, start_time, end_time, session_name)
    values (v_prog, v_loc, v_today + 1, '19:00', '20:00', 'ALERT CHECK admin') returning id into v_admin;
  insert into events (program_id, location_id, event_date, start_time, end_time, session_name)
    values (v_prog, v_loc, v_today + 1, '09:00', '10:00', 'ALERT CHECK moved') returning id into v_moved;

  -- As the scheduler.
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000044","email":"alertcheck@example.com","role":"authenticated"}', true);
  execute 'set local role authenticated';
  perform schedule_add(v_soon, v_c1, 'Check add');
  perform schedule_sub(v_soon, v_c1, v_c2, 'Check sub');
  perform schedule_add(v_far, v_c1, 'Check far');
  execute 'reset role';

  v_out := v_out || format('%s soon: %s alert(s), changes: %s',
    case when (select count(*) from schedule_alerts where event_id = v_soon) = 1
          and (select jsonb_array_length(changes) from schedule_alerts where event_id = v_soon) = 2 then 'PASS' else 'FAIL' end,
    (select count(*) from schedule_alerts where event_id = v_soon),
    (select string_agg(x ->> 'what', ' | ') from schedule_alerts a, jsonb_array_elements(a.changes) x where a.event_id = v_soon));
  v_out := v_out || format('%s far: %s alert(s)',
    case when not exists (select 1 from schedule_alerts where event_id = v_far) then 'PASS' else 'FAIL' end,
    (select count(*) from schedule_alerts where event_id = v_far));

  -- As an admin (any admin email): no alert.
  perform set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-000000000045', 'email', (select email from admins limit 1), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform schedule_add(v_admin, v_c1, 'Check admin');
  execute 'reset role';
  v_out := v_out || format('%s admin: %s alert(s)',
    case when not exists (select 1 from schedule_alerts where event_id = v_admin) then 'PASS' else 'FAIL' end,
    (select count(*) from schedule_alerts where event_id = v_admin));

  -- A change 3 minutes after the last one starts a new alert.
  update schedule_alerts set last_change_at = now() - interval '3 minutes' where event_id = v_soon;
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000044","email":"alertcheck@example.com","role":"authenticated"}', true);
  execute 'set local role authenticated';
  perform schedule_remove(v_soon, v_c2, 'Check remove');
  perform schedule_change_time(v_moved, '11:00', '12:00', 'Check time');
  execute 'reset role';
  v_out := v_out || format('%s regroup: %s alert(s) on the session',
    case when (select count(*) from schedule_alerts where event_id = v_soon) = 2 then 'PASS' else 'FAIL' end,
    (select count(*) from schedule_alerts where event_id = v_soon));
  v_out := v_out || format('%s time: %s',
    case when exists (select 1 from schedule_alerts where event_id = v_moved) then 'PASS' else 'FAIL' end,
    coalesce((select changes -> 0 ->> 'what' from schedule_alerts where event_id = v_moved), 'no alert'));

  v_mail := schedule_alert_email((select id from schedule_alerts where event_id = v_soon order by first_change_at limit 1));
  v_out := v_out || format('%s subject: %s',
    case when v_mail ->> 'subject' like 'Schedule change: Annual Program %' then 'PASS' else 'FAIL' end,
    v_mail ->> 'subject');
  v_out := v_out || ('text: ' || replace(v_mail ->> 'text', E'\n', ' / '));

  -- Flush: make them all due, then send (rolled back -- nothing leaves).
  update schedule_alerts set last_change_at = now() - interval '5 minutes'
  where event_id in (v_soon, v_moved);
  perform schedule_alerts_flush();
  v_out := v_out || format('%s flush: %s',
    case when not exists (select 1 from schedule_alerts where event_id in (v_soon, v_moved) and status = 'pending') then 'PASS' else 'FAIL' end,
    (select string_agg(status || coalesce(' (' || error || ')', ''), ', ') from schedule_alerts where event_id in (v_soon, v_moved)));

  raise exception E'RESULT (all rolled back):\n%', array_to_string(v_out, E'\n');
end $$;
