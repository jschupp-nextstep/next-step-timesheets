-- The "Coaching" program holds the default rate an admin sets for a coach;
-- this renames it to say so. Rates are untouched: each existing Coaching rate
-- is now that coach's set default.
--
-- Run AFTER the matching code is live. The new code finds this program by its
-- code (COACH); the code before it looked for the name 'Coaching', so running
-- this early would turn every fallback into "No rate" on the live site.

do $$
begin
  if (select count(*) from programs where code = 'COACH') <> 1 then
    raise exception 'Expected exactly one program with code COACH; nothing was renamed.';
  end if;
  update programs set name = 'Default rate' where code = 'COACH';
end;
$$;
