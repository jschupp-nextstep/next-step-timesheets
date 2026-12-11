-- Round 2 test run: Phase 9 scheduling (series, Export to Sprocket, Link
-- Sprocket IDs, changes, compare mode, delete). Steps are in
-- supabase/checks/test_round2_checklist.md. Remove with test_round2_cleanup.sql.
--
-- Uses a REAL location (Medway Middle School, Sprocket LocationID 70435) so the
-- sessions can go to Sprocket; they're private Club sessions named
-- "TEST R2 - ..." (Round 1's cleanup leaves them alone).
--
-- Makes:
--   * TEST COACH switched on (Round 1 switches it off again at its cleanup)
--   * TEST SCHEDULER (schupp.14+scheduler@gmail.com) with one rule:
--     Futsal at Medway Middle School -- so it can create the test series.
--     Its login must exist in Authentication -> Users (re-create it if it was
--     deleted after Round 1).
-- The sessions themselves are made in the app (step 1 of the checklist).
do $$
declare
  v_prog uuid := (select id from programs where name = 'Futsal');
  v_loc uuid := (select id from locations where name = 'Medway Middle School');
  v_coach uuid := (select id from coaches where name = 'TEST COACH');
  v_sched uuid;
begin
  if v_prog is null then raise exception 'No Futsal program found.'; end if;
  if v_loc is null then raise exception 'No Medway Middle School location found.'; end if;
  if (select sprocket_location_id from locations where id = v_loc) is distinct from '70435' then
    raise exception 'Medway Middle School has no Sprocket ID 70435 -- check Sprocket Mappings.';
  end if;
  if v_coach is null then raise exception 'No TEST COACH on the roster.'; end if;
  if exists (select 1 from events where session_name like 'TEST R2 -%') then
    raise exception 'Round 2 test sessions already exist -- run test_round2_cleanup.sql first.';
  end if;

  update coaches set is_active = true where id = v_coach;

  insert into schedulers (name, email) values ('TEST SCHEDULER', 'schupp.14+scheduler@gmail.com')
    on conflict (email) do update set is_active = true, name = 'TEST SCHEDULER'
    returning id into v_sched;
  if not exists (select 1 from scheduler_scopes where scheduler_id = v_sched and program_id = v_prog and location_id = v_loc) then
    insert into scheduler_scopes (scheduler_id, program_id, location_id) values (v_sched, v_prog, v_loc);
  end if;
end $$;

select s.name, s.email, p.name as program, l.name as location
from schedulers s
join scheduler_scopes sc on sc.scheduler_id = s.id
left join programs p on p.id = sc.program_id
left join locations l on l.id = sc.location_id
where s.email = 'schupp.14+scheduler@gmail.com';
