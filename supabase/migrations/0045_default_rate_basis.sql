-- Default rates (Justin, 2026-12-27): an hourly entry with no rate for its
-- program is paid the coach's default -- the one an admin set, or else their
-- lowest hourly rate. Those payments are saved with basis 'default'.
-- 'coaching_fallback' stays allowed: older payments carry it.
--
-- Run BEFORE pushing the matching code: the new code saves 'default', which
-- the old constraint refuses. The deployed code never writes it, so running
-- this early changes nothing.

alter table timesheet_entries drop constraint timesheet_entries_paid_rate_basis_check;
alter table timesheet_entries add constraint timesheet_entries_paid_rate_basis_check
  check (paid_rate_basis in ('exact', 'default', 'coaching_fallback', 'flat', 'one_v_one', 'manual', 'weekly'));
