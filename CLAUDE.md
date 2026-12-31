# Next Step Coach Timesheet App — Project Reference

## What this project is
Replacing Next Step's current Google Sheets + Apps Script payroll/timesheet system with a real
web app: **Refine + React + Vite** on **GitHub Pages** (frontend), **Supabase/Postgres with Row
Level Security** (backend). This doc is the persistent reference for the build — current system
behavior to replicate/fix, target architecture, decisions made, and where things stand.

---

## Why we're rebuilding (Option B, not a Sheets polish)

Considered "polish the existing Sheets/Apps Script system with a nicer frontend" (Option A) vs.
"rebuild on a real database" (Option B). Landed on **B**:

- The new coach-facing flow (select a *program*, then a *specific scheduled event* to log —
  instead of typing start/end times by hand) is a relational-data problem, not a spreadsheet
  problem. Building it in Sheets first would mean building it twice.
- The current system has already hit real structural failure modes from string-matching/VLOOKUP
  (see bugs below) — a real database with foreign keys eliminates the failure class rather than
  patching around it.
- Abandonment risk (only Justin deeply understands the system) is roughly a wash between A and B
  — no one else at Next Step is positioned to take over either version — so it made sense to pick
  the architecturally better option.
- Justin has full summer runway, wants to grow his own skills through the build, and wants this
  to become genuine Next Step IP.

---

## Current system (what exists today, being replaced)

- **Master spreadsheet**: one central file, Apps Script-driven, with a Payroll menu.
- **53 individual coach/nurse files**: one per coach, created from a shared template, each with
  its own bound Apps Script. Coaches log sessions into their own file; Master syncs from all of
  them via a Unique ID (UUID) stamped per row.
- Current versions: Master Timesheet Script v14, Coach Timesheet Script v8.

### Data model (roughly the schema the new app needs to cover)
- **Coaches**: Name, Initials (Coach_Roster tab)
- **Sessions/timesheet entries**: Name, Date, Program, Location, Session/Team Name, Start Time,
  End Time, Hours, Notes, Payment Status, Paid Date, Last Modified, Unique ID, Session Code
- **Program types**: label + code + active/inactive flag (SESSION_TYPES) — inactive types must
  stay valid for historical data, never hard-deleted
- **Rates**: Name + Program Type + Rate (hourly), exact-match lookup with fallback to that
  coach's "Coaching" rate only — no fallback to any other program type
- **1v1 Rates**: separate flat-fee-per-session structure (Session Fee + optional Oversight Coach
  + Oversight Fee)
- **Locations**: two categories, unified this session —
  - Camp/Nurse locations: Location + Half Day Hours + Full Day Hours (fixed hours by site)
  - Regular locations: just a name, hours computed from Start/End Time instead
  - Full combined location list now shown regardless of Program selected — no conditional
    restriction by Program type
- **Session Code format**: `TYPE_CODE-MMDD-HHMM-INITIALS`, generated from Program + Date + Start
  Time + Coach Initials — used to match against Sprocket exports during verification

### Business rules to preserve
- Hours for Camp/Nurse-type programs = fixed value looked up by Location, NOT calculated from
  Start/End Time (unused/locked for those program types)
- Hours for all other programs = calculated from Start/End Time
- Hours should be locked from manual entry (currently enforced via Sheets data-validation
  reject-input — new app can just make it a read-only computed field)
- Payment Due report: aggregates by coach, one Hours/$ column pair per program type, flags any
  coach+program combo missing a rate rather than silently defaulting to $0 or skipping
- Verification workflow: matches Master rows against a pasted Sprocket export, first by Session
  Code, falling back to Name+Date; flags MATCH / NOT ON TIMESHEET / NOT IN SPROCKET / CANCELLED /
  CANCELLED (no timesheet)

### Known structural bugs (the actual motivation for rebuilding)
- Trailing/leading spaces in coach names silently break exact-match lookups (VLOOKUP, session
  codes) — recurring issue, required TRIM() patches
- String-matching fragility generally: Program Type labels, Location names, coach names must
  match character-for-character across multiple tabs/files (e.g. "Town Session" vs.
  "Town Sessions")
- No real relational integrity — a coach in Rates but not Coach_Roster, or a Location typo, fails
  silently rather than erroring clearly
- Format mismatches: Sheets stores dates as Date objects vs. strings depending on source,
  requiring defensive normalizeDate_ handling
- Pushing logic updates across all 53 coach files required manual paste-in per file until a
  script-push system was built (Apps Script API + Cloud project + per-file Script ID mapping) —
  this whole mechanism becomes unnecessary with one real backend instead of 53 copies
  - *(Not needed going forward — this was a workaround specific to the spreadsheet architecture,
    with no equivalent in the new system.)*

---

## Target architecture

- **Frontend:** Refine (free, open-source, MIT-licensed React framework for internal-tool/admin
  CRUD apps) — chosen over Ant Design Pro, Shadcn Admin, and paid boilerplates like Supastarter,
  which either lock into an unwanted visual framework or bundle unused features (billing,
  multi-tenancy). Hosted on **GitHub Pages**, deployed from the new **"Next Step" GitHub
  organization account** (not Justin's personal account).
- **Backend:** **Supabase** (hosted Postgres + auth + auto-generated REST API). Frontend talks to
  Supabase directly from the browser via supabase-js — no separate server layer.
- **Auth:** magic-link or PIN-based coach login (no passwords to manage).
- **Security posture:** Data API **on**, "automatically expose new tables" **off** (manual
  control per table), automatic **RLS on** — this is the real access-control boundary since the
  frontend hits Supabase directly with a public key. Matters more given payroll/rate data sits in
  the same project as coach-facing data.
- **GitHub ↔ Supabase integration:** authorized, scoped to the one project repo. "Deploy to
  production" auto-migration toggle intentionally **off** for now until the workflow is trusted.
- Supabase organization type: **Startup** (cosmetic/onboarding categorization only, no effect on
  pricing/features).

### Data model (as built — see "Where things stand right now" for full detail)
- `coaches` — replaces Coach_Roster. Gained `email` (nullable, unique — links a coach's roster
  record to their Supabase Auth login by match, no manually-copied user ID) and `pay_type`
  (`1099`/`w2`, default `1099` — drives which Zoho Books accounts a coach's pay routes to)
- `programs` — Annual Program, Town Sessions, Futsal, Pathway, 1v1, Camp, plus several added
  during the build (Office Hours, Set-up/Break-down, Stipend, Default rate (was "Coaching"), Camp-Half/Full Day,
  Nurse-Half/Full Day, Reimbursement). Gained `entry_mode` (`session` / `direct_time` /
  `direct_flat` / `admin_only` / `backend_only` / `reimbursement`) — drives which coach-facing UI
  flow, if any, a program uses (see below)
- `events` — actual scheduled sessions (program, location, date/time) — replaces Camp_Locations;
  what coaches pick from instead of typing times. Admin CRUD, plus two bulk-load paths now: the
  Sprocket CSV importer and the native bulk importer (`/bulk-import` — see "Native bulk importer"
  below)
- `event_assignments` — new table, not in the original plan: which coach(es) are actually
  scheduled to work a given event. Populated by the Sprocket importer, the native bulk importer,
  or by hand via the admin Schedule Board (`/schedule-board`, added in the scheduling &
  coach-confirmation work — see below). Gained `coach_confirmed_at` (tap-to-confirm) alongside a
  column-scoped RLS grant so a coach can only ever update that one column on their own row.
- `timesheet_entries` — coach + event (nullable) + location (nullable) + status + notes + payment
  status/paid date — replaces the Master tab. Gained `flat_amount` (captures a dollar amount at
  creation time for flat-fee/reimbursement entries, rather than recomputing from current rates)
- `rates` — coach + program → hourly rate. No rate for the program → the coach's default: the one an
  admin set, else their lowest hourly rate that day; never a silent $0 (see "Default rates" below)
- `one_v_one_rates` — flat session fee per coach, plus an optional oversight coach + oversight fee
- `oversight_approvals` — new table, not in the original plan: not every 1v1 session with an
  oversight coach configured actually had oversight happen, so an admin confirms each one
  individually; approving creates a real, separately-payable `timesheet_entries` row for the
  oversight coach rather than it being an invisible side calculation
- `swap_requests` — new table, not in the original plan: coach-initiated, admin-approved requests
  to be removed from an assigned event (see "Phase 5 continued" below). Unlike
  `oversight_approvals`, this has a real live `pending` state with admin UPDATE rights, since a
  request can sit visibly pending before either the coach or an admin acts on it.
- `pay_periods` — new table, not in the original plan: simple admin-managed start/end date
  reference rows, hand-correctable rather than computed off a fixed cadence. Exists purely to
  define the coach-facing logging-window bands (see "Pay-period logging windows" below).
- `payment_claims` — new table, not in the original plan: one review queue, four claim types
  (`late_event`, `unassigned_claim`, `unstructured`, `hours_correction`), same live-`pending`-state
  pattern as `swap_requests` rather than `oversight_approvals`' insert-only shape.

Session codes (TYPE-MMDD-HHMM-INITIALS) were retired entirely, as predicted — the event's own ID
is the match key. ~~There turned out to be no Sprocket-side stable ID either (its CSV export has no
ID column)~~ — **corrected 2026-10-13:** the calendar export *does* have `ClubCalendarEventID`,
unique on every row of the July export (one per staff row for Camps, one per session otherwise).
Not yet confirmed stable across re-exports, but if it is, the importer upgrade below can match
by it instead of by a field signature.

**Coach-facing entry_mode summary** (relevant since it's easy to assume more is covered than is):
`session` (pick a real calendar event) and `direct_time` (Office Hours: date + start/end time, no
calendar tie-in) are both fully coach self-service, as is an "Other (not on the calendar)" escape
hatch inside the `session` flow for a real session that isn't on the calendar. `direct_flat` (1v1)
is also coach self-service (pick a session length, no calendar tie-in). `admin_only` (Set-up/
Break-down, Stipend) is **never shown to a coach at all** — an admin has to enter these by hand on
the generic Timesheet Entries admin screen (`/entries/create` — which, despite this line predating
it, didn't actually exist until the cutover work on 2026-10-12; before that the admin screen was
list/edit only); there is no coach-initiated request/approval flow for
this, unlike the oversight-fee pattern above. `backend_only` (Default rate, formerly
"Coaching") isn't a loggable entry type on either side — it only holds a coach's set default rate.

### Confirmed feature scope (beyond core log-a-session flow)
- **Date picker for past/current days**, not just "today" — coaches log Tuesday's session on
  Thursday, same event list, filtered by chosen date. **Policy question resolved** (was
  deliberately deferred here since Phase 2): see "Pay-period logging windows" below — self-service
  is capped to the current pay period + 1 back; anything older routes through the
  `payment_claims` review queue instead of being blocked outright or left unlimited.
- **"My sessions" view**: coach's scheduled events split into logged vs. not-yet-logged, pulled
  from the same event data. Should shrink (not necessarily eliminate) the existing verification
  workflow, since gaps become visible in real time instead of being caught after the fact against
  Sprocket.
- **Payment status visibility**: toggle/tab between "Current" (pending) and "Paid history" (with
  paid date), built on the Payment Status / Paid Date fields that already exist today. One view
  with a filter, not two separate sections.

---

## Phased build plan

| Phase | Scope | Status |
|---|---|---|
| 0 | Repo, Supabase project, deploy pipeline — bare-bones page live end to end | ✅ Done |
| 1 | Admin CRUD for coaches/programs/events/rates (Refine's strength — largely auto-generated) | ✅ Done |
| 2 | Coach-facing flow: log a session (program → event → submit) + "my sessions" view with date picker and logged/missing status. Bespoke, hand-built — not accelerated by Refine boilerplate. | ✅ Done, plus coach self-service edit/delete on pending entries (not originally scoped) |
| 3 | Payroll views — Payment Due equivalent, payment status toggle, Paychex/Zoho exports | 🟡 Payment Due + toggle + Zoho export done; no Paychex export exists. Confirmed acceptable — W-2 pay runs through a separate service outside this app; only one-off `admin_only` entries (stipends) for a W-2 coach have no export path today, though Payment Due still tracks them and reimbursements already flow into the Zoho CSV regardless of pay_type |
| 4 | Reconciliation rework — likely smaller than today's system once events are real records | ✅ Done, plus the 1v1 oversight-fee approval workflow (not originally scoped) |
| 5 (stretch) | Auto-populate events from Rob's calendar/Sprocket instead of manual entry | 🟡 Sprocket importer (incl. re-import by Sprocket ID, 2026-10-15), admin scheduling board, coach tap-to-confirm, and swap requests done; export-to-Sprocket not built — see "Where things stand right now" |
| 6 (not originally scoped) | Pay-period logging windows + payment claims review queue | ✅ Done, deployed 2026-09-27 — see "Pay-period logging windows" below |
| 7 (not originally scoped) | Native bulk importer for events/event_assignments | ✅ Done, deployed 2026-09-27 — see "Native bulk importer" below |
| 8 (payroll lessons, Oct 2026) | R1–R9 from the Sep 1–Oct 6 Sheets payroll run — see "Payroll lessons" below | 🟡 Payment Due date range + R1 cutover done 2026-10-12; R2 done 2026-10-13 (R2a roles, R2b logged quick actions, R2c review queue + payroll hold, R2d swap-with-replacement); R3 paid-time rules done 2026-10-13; R8 minimal (paid rate/amount saved at payment) done 2026-10-13; R4 entry flags + coach questions done 2026-10-14; R7 weekly-rate coaches done 2026-10-14; R5, R6, rest of R8, and R9 done 2026-10-14 (routine scheduler adds skip review; Luis's scheduler login deferred — Justin schedules AP himself for now) |
| 9 (after go-live) | App becomes the schedule's source of truth; Sprocket CSV export with change tracking | 🟡 Designed 2026-11-22; steps 1 (mappings, event fields, AP merge), 2 (session series), 3 (export of new rows), 4 (link IDs) and 5 (export changes) built 2026-11-22 — the winter must-haves; 6 (export files) and 7 (deletes) built 2026-11-22 — see "Phase 9" below. Target: scheduling live 1/1/2027 (winter futsal from 1/8, DSA winter, AP winter built in the app) |

Rough effort estimate: Phases 0–2 (usable coach-facing app) ≈ 20–30 hours; full 0–4 ≈ 30–45
hours. Justin has full summer runway, not a tight 2–3 week window.

---

## Tooling & logistics
- **Claude Code** (via Claude Desktop's Code tab) is the build environment going forward — better
  fit for multi-file, multi-session, run-commands-directly work than regular chat. Shares the
  same Pro/Max/Team usage pool as chat.
- **New "Next Step" GitHub org account** — separate from Justin's personal GitHub. Claude/GitHub
  logins don't need to match.
- **GitHub Copilot declined** for this account — redundant with Claude Code.
- This file (**CLAUDE.md**) is the project's persistent reference doc so future sessions don't
  require re-explaining context.

---

### Migration ↔ deploy rule (added 2026-10-12)

Migrations are run by hand in the SQL Editor and the frontend deploys on push to `main`, so for a
while one is live without the other. **Every migration must work with both the currently deployed
code and the new code — or be run at the same moment as the matching push — so the live site never
breaks in between.** Learned the hard way in R2b: `0020` added a second FK from `event_assignments`
to `coaches`, which made the deployed Schedule Board's `coaches(name)` embed ambiguous and broke it
until the push landed. Practical checklist before handing over a migration:
- Additive first (new tables/columns/functions), removals and renames only after the code that
  stops using them is deployed.
- Anything that changes how existing queries resolve (new FKs, dropped columns, tightened RLS,
  renamed functions) — check the deployed code's queries against it, and ship the compatible code
  *first* when possible (e.g. FK-name hints work before the second FK exists).
- If that's impossible, say so explicitly and run the migration and the push together.

## Where things stand right now

Phases 0–4 are complete and deployed (GitHub Actions → GitHub Pages on every push to `main`).
The app is in real use: admin CRUD for all reference data, coach login (magic link + password) and
self-service session logging/editing, a Sprocket calendar importer, Reconciliation, Payment Due,
and a combined Zoho Books export. Full schema is in `supabase/migrations/0001`–`0048` (0045 and 0046 run 2026-12-27; 0047 run 2026-12-30; **0048 not run yet** — see "Sessions that aren't on the schedule"), applied
manually via the Supabase SQL Editor (no working Supabase CLI auth as of this session — a
migration file existing here doesn't guarantee nothing else was changed directly in the dashboard,
worth a spot-check if that's ever suspected).

**Phase 5 status (updated 2026-10-16).** `events`/`event_assignments` are populated by the Sprocket
importer (`/sprocket-import`, now matching by Sprocket's event ID — see "Sprocket fall import
upgrade" below), the native bulk importer, or by hand on the Schedule Board. The Sprocket import
template has landed (its layout = the export's columns), so the earlier "blocked on the template"
notes are obsolete. The re-import policy as built: Sprocket wins only for what Sprocket changed
since the last import and nobody changed here, and only for Sprocket-sourced assignments (the older
"Sprocket's data wins, straight overwrite" policy was superseded in R2).

**Still not built: export to Sprocket** — a CSV in the template's layout pushing app-side changes
(times, cancellations, coach names into Notes) back to Sprocket. Each imported event stores its raw
Sprocket rows (`sprocket_rows`) so this can be "stored row with our changes overlaid"; events
created only in the app have no Sprocket TeamID/ProgramID and would need a mapping.

Not carried forward from the old system: the script-pusher/Cloud project/Apps Script API
infrastructure, and the debugging detours that produced it (Drive upload conversion, OAuth scopes,
GCP project creation) — that machinery was a workaround specific to the spreadsheet architecture
with no equivalent need here.

---

**Admin home page (2026-10-16):** admins land on `/` (`src/pages/home`) — tiles for every admin
screen grouped Payroll / Schedule / People & rates / Setup, each with a one-line description
(Justin: landing on the Coaches list felt off). "Home" is the first sidebar item. Coaches and
schedulers get the same thing (`src/pages/home/RoleHome.tsx`, "Home" in their top menu): Schedule
for schedulers; Log a Session, My Sessions, and "Don't see something you coached?" for coaches; a
scheduler who coaches sees both groups. Tiles come from `src/components/TileGrid.tsx` — add one
when adding a screen.
**Everyone lands on Home after signing in** (Justin, 2026-10-16): the authenticated wrapper uses
`appendCurrentPathToQuery={false}`, so the login page no longer carries `?to=<last page>` and
password sign-in goes to `/`; magic links already returned to the site root.

**User guides + guided test run (2026-11-01).** Three Claude Docs guides — [Coach](https://claude.ai/code/artifact/336e64d0-c8af-413f-a1c7-a0070eccdd77),
[Scheduler](https://claude.ai/code/artifact/95b9468a-c1f3-4074-81d1-407e362d6879),
[Admin](https://claude.ai/code/artifact/e6ffcece-e5c5-4f04-a99c-c3260b65aa15). Justin walked all three
end to end on test data from `supabase/checks/test_run_setup.sql` (TEST LOCATION, TEST SCHEDULER,
five "TEST -" sessions) and removed it with `test_run_cleanup.sql` (all counts 0 — note it also
deletes *every* TEST COACH entry, incl. the old July pre-cutover ones). Everything matched the
guides; changes it led to: the scheduler Schedule list shows **+ Assign · Sub · Change time ·
Cancel/Restore · History ›** on every row (each opens the event page with that dialog up via
`?do=`; before, everything but + Assign needed clicking the row), and the Sub dialog explains that
coaches already on the session aren't in its list (use Remove instead). Hold stays on Timesheet
Entries only (Justin: fine there for now). Rerun the same scripts for future walkthroughs.
**Round 2 test run (Phase 9, written 2026-12-11):** `supabase/checks/test_round2_setup.sql` (TEST
SCHEDULER gets Futsal at Medway Middle School; TEST COACH on), the 15-step
`test_round2_checklist.md` (series as scheduler → export → upload → link → change → compare
Keep/Take → delete, private Club sessions "TEST R2 - futsal" on Mondays — named so Round 1's
cleanup skips them), and `test_round2_cleanup.sql` (refuses while a test session is still linked or
its delete unsent).

**Roster & rates tools (2026-11-01 → 11-22).** Coach profile page (`/coaches/show/:id`: details,
every hourly rate with Change from a date / Correct / Add / history, 1v1 + weekly pay), Add coach
with rates on one screen (`/coaches/create`), and **Import coaches & rates** (`/coaches/import`:
paste or CSV, downloadable template; preview of new / changed / unchanged rates, names not on the
roster — pick, add, or leave out — unknown programs, conflicting rates; changed rates apply as a
correction or from a date). Logic in `src/utility/coachRateImport.ts` (tested). **Staff type**
(`coaches.staff_type` coach/nurse/operations, `0032_staff_type.sql`, also on `coach_directory`):
filter on Coaches, set on the forms and import, and the scheduling coach pickers group by it
(`staffPickerOptions`). 0032 run 2026-11-22.
Rate data cleanup done 2026-11-22 at Justin's direction (corrections in place — nothing had been
paid in the app): Joselito Coaching $60, Valerie Coaching $35, Taron Camp/Set-up $25 + Office
Hours $25 (Stipend line removed), Shay Camp/Set-up $45; Caleb stays $30 for Camp; added Patrick
Pries, Bryce Nardizzi, Matheus Moreno; Taron Coaching $30; Taron's and Corven's hourly Stipend
lines removed (stipends are flat amounts); "Hayley K" → Hayley Katkowski; 10 coaches with no rates
set inactive. Weekly rates: Prince $1,100 Sat–Fri from 9/12/2026, Hayley $200 Mon–Sun from
9/7/2026, both on Town Session. Schedulers: **Nick Woodruff** (`nwoodruff@`, every session-type
program, all locations — one program rule per program, so a new program needs a rule added) and
**Luis Silva** (`lsilva@`, Annual Program); both staff type Operations, no hourly
rate; Justin creates their Auth users. 2027 pay periods added (1/11/2027 … 12/27/2027–1/9/2028). Town Session has no separate rates (Coaching fallback). Pay-rate spreadsheets
(`Pay Rates *.xlsx`) are gitignored.

**Home-screen app (2026-12-11):** `public/manifest.webmanifest` (standalone, home-screen name "Next Step", start/scope
`/next-step-timesheets/`), icons in `public/icons/` made from the Next Step logo (`brand/next-step-logo.png`, centered on
black; the maskable one keeps the mark inside the middle 80%), apple/theme tags in
`index.html`. No service worker (nothing cached, so every deploy shows at once). **Sign-in by
code:** an iPhone home-screen app doesn't share Safari's storage, so a magic link tapped in Mail
signs in Safari, not the app. The login page now leads with "Email me a sign-in code" → enter the
code (`verifyOtp`, type `email`); the link in the same email still works in a browser. Needs the
Supabase **Magic Link email template** to include `{{ .Token }}`.

### Before coach rollout (to-do)

Found 2026-10-12: only 1 of 61 active coaches (TEST COACH) has an email on the roster, so
coaches aren't actually logging in yet — the app's real use so far is admin-side.

- [x] **Custom SMTP for Supabase Auth email** — Resend, verified sending domain
  `payroll.next-step-training.com`; auth email rate limit raised to 150/hour; confirmed delivering to
  an address outside Justin's own (2026-10-14).
- [ ] **Collect coach emails** (Name,Email CSV) and run `scripts/provision-coach-logins.mjs` —
  dry run by default, `--apply` to write. Sets `coaches.email` (lowercased, name-matched exactly,
  unmatched names listed never guessed) and creates pre-confirmed Auth users with no email sent.
  Needs `SUPABASE_SERVICE_ROLE_KEY` as an env var for that run only — never in `.env.local`.
- [x] **Pay periods created** 2026-10-13 (Justin's spec: two weeks, Monday–Sunday, first new one
  starting Mon 10/19): 10/5–10/18 (covers the 10/7 cutover), then 10/19–11/1 through
  12/28–1/10/2027. Before this the table was empty, so every date was Band C and no coach could log
  or Confirm hours on a calendar session. 2027 periods added 2026-11-22 through 1/9/2028.
- "Allow new users to sign up" is **on** in Supabase Auth (it was off from 2026-10-12): a coach's
  login is made the first time they ask for a code. A login whose email is on no roster still reads
  nothing (`has_app_role()`) and gets the "no access" screen.

### Sprocket fall import upgrade (2026-10-15, `0030_sprocket_ids.sql`)

Driven by the fall export (10/19–12/6, 402 rows) and Sprocket's import template
(`Calendar_Import_Template_Field.xlsx`, kept out of the repo). Findings:
- **Games are `ClubEventType = 'Game'`** (24, all Dover-Sherborn Academy, arrival 30 min before) — R3's
  warm-up rule is confirmed. Games have no Title; the parser names them "Team vs/@ Opponent".
- **`ClubCalendarEventID` is the update key** — the template says it's "populated via the schedule
  download" when updating events, so it's stable by design. Each event stores `sprocket_event_ids`
  (array: Camp events collapse several rows), `sprocket_rows` (raw rows, for export back), and
  `sprocket_snapshot` (what Sprocket said last time).
- The **import layout = the export's columns**, so export-to-Sprocket can be "stored row with our
  changes overlaid". Not built yet.
- **Coaches are now in Notes** ("Max + Taron", "Taron/Matteus") or after an em dash in the Title
  ("Goalie Clinic — Jack"); `parseCoachNames` reads both. DSA and AP rows name no coach at all.
- 134 rows have **no location**; club-wide **Club** rows duplicate team rows (fall) but are real
  sessions on their own (July's AP Mondays).

Importer behavior now:
- Re-import matches by Sprocket ID and calls `sprocket_sync_event` (admin-only): a field changes only
  if Sprocket changed it since the last import **and** nobody changed it here; otherwise the app's
  value is kept and listed as a conflict. Coaches Sprocket adds are added; coaches Sprocket drops are
  removed only if their assignment is `source = 'sprocket'`. All logged as admin changes, reason
  "Sprocket re-import". Events missing from a later export are left alone (can't tell deleted from
  out-of-range). Events without IDs (July) still dedupe by the old field signature.
- Coach names: first names auto-match when exactly one active coach has that first name. **Team coaches**: rows naming no coach take a remembered
  per-team default (DSA teams incl. games, AP groups) — Justin's answer to "who's paid for a game".
- Blank locations map per town (team-name prefix before " - "); Club rows duplicating a team
  practice/game at the same date/time/location and all Other rows are skipped and listed.
- **Decide later** on every mapping (program, location, coach name, team coach) — never remembered,
  unlike Don't import / Leave unassigned. A location/program left for later skips those sessions
  (listed; they come in as new on a later upload); a coach/team left for later imports unassigned,
  and mapping it on a re-upload adds the coach via `sprocket_sync_event`.
  **Anything not picked defaults to Decide later** (Justin, 2026-10-15), so mappings never block
  Confirm; a "Left for later: …" count sits beside the button. (The bulk importer still blocks.)
- DSSC and Dover-Sherborn Academy → Town Sessions (Justin); program names match loosely (season
  suffix, case, plural).
- `Fall Calendar.csv` (gitignored) backs a parser test against the real file.
- **Wrong-file guard** (`src/utility/importFileCheck.ts`, both importers, 2026-10-16): refuses a
  non-.csv file (Justin dragged in the Numbers copy — `accept=".csv"` doesn't filter drag-and-drop)
  and a file meant for the other importer (Sprocket headers on Bulk Import, or vice versa), with a
  message saying where it goes, before any parsing.
- **Progress + result screen** (both importers, 2026-10-16): while importing, the mapping screen is
  replaced by "Importing… N of M sessions" with a progress bar; when done, only the result shows
  (at the top, with "Import another file"). Every other admin action is a single quick call that
  already confirms with a message, so nothing else needed this.

**Location TBD + details on re-import (`0031_location_tbd.sql`, Justin 2026-10-15):** an unmapped
(non-Camp) location imports at a real `Location TBD` location instead of being skipped (Justin:
program must be mapped, location may be blank); picking the real location on a later upload moves
those sessions. `sprocket_sync_event` now also carries `location_id` / `program_id` /
`session_name` in the snapshot under the same "Sprocket changed it and nobody here did" rule, logged
as a new `details` change type (reason lists old → new; `schedule_reverse` doesn't undo `details`
rows — fix by hand on Edit Event). Location/program edits on the Edit Event screen are still not
logged.

**Fixed in passing:** `getIdentity` swallowed errors from its three role lookups, so a request that
failed right after sign-in showed a real admin the "no access" screen (seen 2026-10-15). It now
retries and throws instead of returning `none`.

## Phase 9 — the app as the schedule's source of truth (after go-live; designed 2026-11-22, NOT built)

Justin's brief (2026-11-22): Justin, Nick and Luis build and maintain the schedule in the app; the
app produces a CSV that Sprocket imports; Sprocket becomes downstream. Payroll is unchanged —
sessions created here are the same sessions coaches confirm hours against. Target 1/1/2027; finish
timesheet go-live first, build in December. Order of work and cut list at the end.

### Step 1 built (2026-11-22, `0033`–`0035`, run and deployed 2026-11-22)
- **`0033_sprocket_mappings`**: `sprocket_programs` (Sprocket ProgramID, name, `combine_teams`,
  active — chose an active flag per program/season over the planned valid_from/valid_to: a new
  season is a new Sprocket program ID anyway), `sprocket_teams` (TeamID, name, Sprocket program,
  app `program_id`, `is_default` = gets a row on new sessions of that app program, active),
  `locations.sprocket_location_id` (not unique — dated camp locations share one), `fields` +
  `events.field_id`. Seeded from every imported event's raw rows. AP's program has
  `combine_teams`; Younger / Older / Jr. Academy are AP's defaults (Goalkeepers isn't — it only
  joins the video sessions). Read by anyone with a role, written by admins.
- **`0034_event_sprocket_fields`**: `events.event_type` (practice/game/club/other; null = unknown,
  export treats as practice), `opponent`, `away_game`, `uniform`, `is_private`, `arrival_minutes`
  (not paid time). Backfilled from the first raw row. `deleted_at` and `event_series` moved to
  steps 7 and 2.
- **`0035_event_sprocket_rows`**: one row per Sprocket calendar row a session produces (team or
  Club), with `club_calendar_event_id` (unique), raw `sprocket_row`, `state`
  (new/linked/delete_pending/deleted), `last_uploaded_hash`, `last_batch_id`. A trigger on
  `events.sprocket_rows` (insert, or `sprocket_sync_event` on re-import) keeps it in step, records
  new programs/teams/location IDs/fields, and fills the 0034 fields **blanks only** — so the
  importer needed no write-path changes.
- **AP merge** (in 0035): fall AP sessions of a `combine_teams` program at the same date + start +
  end + location became one session with all their rows — by slot, not title: at Rehoboth Jr.
  Academy's row is titled "Junior Annual Program" beside "Annual Program", and a coach running both
  is one session paid once. Name = distinct titles sorted (byte order) joined " / " (e.g. "Annual
  Program / Junior Annual Program"); single AP sessions were renamed to their title the same way
  (they had been named after the group). Only sessions with nothing attached are merged away; all
  62 fall AP sessions had nothing (2026-11-22) → 29.
- **Importer**: reads `combine_teams` programs and passes them to `parseSprocketCsv(text,
  { combineProgramIds })`, which groups those programs' rows by slot the same way
  (`combinedTitle()`; blank-location rows share one placeholder per program, else the video
  sessions split per team). Tested against the real fall export (62 rows → 29 sessions).
- Verified after running: 4 Sprocket programs (AP combined), 72 teams, 3 AP defaults, 375
  `event_sprocket_rows` all linked, 342 imported sessions (29 AP holding the 62 AP rows), every
  session's row count = its ID count; 317 practice / 25 game. Only 4 locations have a Sprocket ID —
  correct: the fall import used 4 real locations, everything else (mostly away games) is at
  Location TBD. Winter's Sluggers / Medway Middle / Fore Kicks fill in on the winter import.
- **`/sprocket-mappings`** (admin, "Sprocket Mappings" tile under Schedule): programs (combine
  switch, active), teams (app program, default, active, filter by program; shows each app
  program's default teams), locations' Sprocket IDs (filter "missing"), fields. Saves on change.

### Step 2 built (2026-11-22, `0036_session_series.sql`, run and deployed 2026-11-22)
- **`schedule_create_sessions(program, location, dates[], start, end, name, coaches[], reason,
  details jsonb)`** — one session or a series in one transaction, for **admins and schedulers**
  (Justin, 2026-11-22: schedulers may create whole series; same rule as `schedule_create_event` —
  a program/location rule). Max 150 at once. Details: `event_type` (default practice),
  opponent/away/uniform (games), `is_private`, `arrival_minutes` (a **game** also gets
  `paid_early_minutes` = arrival, R3), `field_id` (must be at the location), notes, `team_ids`
  (absent = the program's default Sprocket teams; ignored for Club, which gets one Club row) →
  `event_sprocket_rows` in state `new`. Logged per session (create + adds); a scheduler's go to
  review (the queue's top-level "Mark all reviewed" clears a series). Admin reason optional
  ("Scheduled").
- **`event_series`**: the rule (weekdays, first/last date, skip dates, times) for series made this
  way; `events.series_id` points at it. Older `series_id` values have no row.
- **`SessionForm`** (`src/components/SessionForm.tsx`) — admin Create Event (`/events/create`) and
  the scheduler's New session dialog both use it: program, location, field, type, opponent/away,
  name, date, repeat weekly on chosen days until a date, skip dates (multi-date picker), times,
  arrival, Sprocket teams (pre-filled with the program's defaults), coaches, private, notes, reason
  (required for schedulers), and a preview listing every date (plus skip dates that weren't going
  to be sessions anyway). Dates come from `seriesDates()` (`src/utility/sessionSeries.ts`, tested:
  DSA winter = 9 Saturdays, Medway futsal = 7 Fridays). The old admin "weekly for N weeks" path
  (direct inserts, no history) is gone.
- Admin **Edit Event** gained type, opponent, away, uniform, arrival, field, private.
- Verified live 2026-11-22: a 2-date AP series (admin, blank reason) → 2 sessions with the three AP
  default team rows (state new), arrival 15, series record with skip date, history "create /
  reviewed / Scheduled"; a Club futsal session → one Club row; end before start refused. On screen,
  picking AP filled the three teams, Weekly ticked Saturday, and 1/9–3/13 previewed 10 Saturdays.
  Test sessions deleted; their one `event_series` row remains (no API delete; harmless).

### Step 3 built (2026-11-22, no migration)
- **`/sprocket-export`** (admin, "Export to Sprocket" tile under Schedule): date range + optional
  programs → every `event_sprocket_rows` row in state `new` (made here, not in Sprocket) as a CSV in
  the exact 40-column layout (`SPROCKET_COLUMNS`, `buildNewRows()` in
  `src/utility/sprocketExport.ts`, tested). One row per team, one per Club session; Notes =
  `Coaches: Full Name/Full Name` (sorted; `parseCoachNames` now strips the `Coaches:` label so it
  reads back — round-trip tested). Constants: ClubID 371, Next Step Training, TimeZoneID 7,
  ShowTime Yes, Draft No, IsStaffEvent No. Games: Title blank (Sprocket composes "Team vs
  Opponent"), Opponent/AwayGame set. ArrivalTime = start − `arrival_minutes`. RSVP columns copied
  from the team's own linked Sprocket rows (DSSC collects staff RSVPs), Club rows' for Club, else
  Yes/No.
- A session is all-or-nothing and listed under "Can't export yet" with the reason: location with
  no Sprocket ID, no start/end time, field with no Sprocket ID, team without a Sprocket program, no
  team rows. A new session that's already cancelled is skipped (nothing to send).
- **Nothing is recorded about the download yet** (that's step 6, batches + confirm upload) — the
  page warns to upload once; exporting the same range again before step 4 links the IDs would
  create duplicates in Sprocket.
- Verified 2026-11-22 with temporary sessions: a 2-date AP series with a coach → 6 rows (3 groups
  × 2) with `Coaches: Taron Mills`; a Club session at Location TBD listed as can't-export (no
  Sprocket ID); existing rows in range excluded. Test sessions deleted.
- **Not yet checked against Sprocket itself** — waits on Justin's one-row test
  (`sprocket-test/`).

### Step 4 built (2026-11-22, `0037_link_sprocket_ids.sql`, run and deployed 2026-11-22)
- **`/sprocket-link`** ("Link Sprocket IDs"): upload a Sprocket calendar export after uploading an
  Export to Sprocket file. `planLinks()` (`src/utility/sprocketLink.ts`, tested) matches each
  Sprocket row whose ID the app doesn't know to an app row in state `new` by **team (or, for Club,
  Sprocket LocationID) + date + start time**; the title only breaks a tie. One-to-one both ways →
  automatic; otherwise picked by hand (e.g. a file uploaded to Sprocket twice — the duplicate is
  deleted in Sprocket). Also lists app rows in the file's dates that nothing matched.
- **`sprocket_link_rows(links)`** (admin): sets `club_calendar_event_id`, state `linked`, raw row;
  rebuilds the event's `sprocket_event_ids` / `sprocket_rows` (so the importer finds it) and sets
  **`events.app_managed`**.
- **Importer**: a session matched by ID that is `app_managed` is never synced from Sprocket
  ("left as they are" in the summary) — the app schedules it, Sprocket is downstream; a new-looking
  Sprocket row that matches an unlinked app row is **not** created (skipped: "link its IDs first",
  with a warning before import) — so uploading the export and then importing Sprocket's calendar
  can't duplicate. Regular locations now auto-map by `sprocket_location_id`.
- Verified 2026-11-22 with a temporary AP session: its export rows given made-up Sprocket IDs and
  uploaded on Link Sprocket IDs → 3 matched automatically, linked (state linked, event
  `app_managed`, IDs on the event); the same file again → "3 already linked". Import Calendar with
  that file plus a second, unlinked session's rows → warning before import, then 0 created, 1 "made
  in this app, left as they are", 1 skipped "link its IDs first". Test sessions deleted.
- 0037 also adds the winter locations: Sluggers Academy (66190), Medway Middle School (70435),
  Fore Kicks Sports Complex and Golf Course (66775).
- **Winter import at the switch** needs nothing new: Import Calendar with `Winter Calendar.csv`
  creates DSA and futsal with their Sprocket IDs linked (the normal import path). Map the blank
  program (futsal Club rows) to Futsal; DSA teams → Town Session as in fall.

### Step 5 built (2026-11-22, `0038_sprocket_changes.sql`, run and deployed 2026-11-22)
- **`app_settings.schedule_source_from`** (Settings → "Schedule kept in this app from"): the switch.
  Sessions dated on/after it are scheduled here and any change to them is exported; before it /
  while blank, only `app_managed` sessions. Set it at the switch (target 1/1/2027).
- **Export to Sprocket, "New and changed"** (default; "New sessions only" = step 3):
  `buildChangedRows()` / `desiredLinkedRow()` (`sprocketExport.ts`, tested). For each linked row:
  start from `event_sprocket_rows.sprocket_row` (what Sprocket has) and overlay date, times,
  cancelled (`IsCancelled=Yes`), location/field (only when the app's has a Sprocket ID — a session
  at Location TBD keeps Sprocket's), arrival, private, opponent/away (games), Notes = `Coaches: …`
  (always for app-managed; for imported sessions only when the coach set differs from
  `sprocket_snapshot.coach_ids`, so Sprocket's "Max + Taron" wording survives), Title (app-managed
  only). Compared field by field; a row is sent (with its ClubCalendarEventID) only if something
  differs, listed with tags (start, coaches, cancelled…) and before/after.
- **"I've uploaded this file"** → `sprocket_mark_uploaded(rows)` (admin): each sent linked row's
  `sprocket_row` becomes what was sent (+ `last_uploaded_hash`), so it isn't listed again. A later
  Sprocket import overwrites `sprocket_row` with Sprocket's truth (via the 0035 trigger).
- Deletes are still by hand in Sprocket (step 7).
- **Checked against real data 2026-11-22**: with a pretend switch date before fall, all 342 imported
  sessions / 375 rows came out unchanged (0 spurious updates).
- Verified 2026-11-22 with a temporary app session (linked with made-up IDs, then moved 6:00 → 6:30):
  Export listed 3 changed rows tagged start/end with before/after, imported sessions excluded before
  the switch; "I've uploaded this file" → "Recorded 3"; re-check → nothing to send, 3 unchanged.
  Deleted afterward.
- **Confirmed by Justin's one-row test (2026-11-24, ID 4198336):** an upload with the ID updates the
  event in place (6:00 → 6:30, same ID, no duplicate) and `IsCancelled=Yes` cancels it. `DeleteEvent=Yes`
  (Sprocket reported success) **removed it from the calendar** — though an export pulled right after
  still listed the row unchanged, so Sprocket's export may lag or include deleted events (harmless:
  the importer skips IDs deleted here, and Link Sprocket IDs skips known IDs). All three of update,
  cancel and delete work as built.

### Step 6 built (2026-11-22, `0039_sprocket_export_batches.sql`, run and deployed 2026-11-22)
- **`sprocket_export_batches`** (who, when, mode, range, programs, the CSV, new/changed counts,
  status `waiting_upload` → `uploaded` | `abandoned`, who decided) + **`sprocket_export_batch_rows`**
  (row, `new`/`change`, exact `sent_row`). Admin-read only.
- **`sprocket_create_batch(...)`**: Download on Export to Sprocket now records the file first, then
  downloads it. Refuses a new row that's already linked or in an open file (waiting, or uploaded
  and not linked). **`sprocket_decide_batch(batch, 'uploaded'|'abandoned')`**: uploaded → each
  changed row's `sprocket_row` = what was sent (replaces 0038's `sprocket_mark_uploaded`, now
  unused); discarded → its new rows are free again.
- `buildNewRows(..., heldRows)` leaves out new rows in an open file and lists them ("left out:
  already in an export file — mark it uploaded or discard it" / "— link their IDs").
- **Export files** card (`ExportHistory.tsx`) on the page: last 30 files, Download again, Mark
  uploaded, Discard, and for uploaded files "N new row(s) to link → Link Sprocket IDs".
- Still admin-only (design allowed schedulers for their own programs — not built).
- Verified 2026-11-22 on the page with a temporary session (browser download intercepted): Download
  → file "Waiting for upload"; re-check → "1 new session left out: already in an export file";
  `sprocket_create_batch` with the same rows → refused; Discard → rows free (3 new again);
  Download + Mark uploaded → held "link their IDs", file shows "3 new row(s) to link"; after linking
  → none to link. Session deleted; the two test file records (one discarded, one uploaded, dated
  11/22 19:51–19:52) remain — no API delete; Justin can remove them in SQL.

### Step 7 built (2026-11-22, `0040_sprocket_deletes.sql`, run and deployed 2026-11-22)
- The app had **no delete** before (only cancel). **`schedule_delete_event(event, reason)`** —
  admin only; refuses sessions with logged hours, claims or swap requests ("cancel it instead");
  assignments and history go with it. "Delete session" (admins only) on the session page, with a
  warning that cancelling is usually right.
- **`sprocket_deletions`**: a `before delete` trigger on `events` (any delete path) notes each
  linked Sprocket row (`pending`), and each never-linked row that was in an uploaded file
  (`manual` — no ID; "Delete by hand in Sprocket" list with Done → `done`). Reason from the
  transaction setting `app.delete_reason`.
- **Export to Sprocket** ("New and changed"): pending deletes go in every file regardless of date
  range, as Sprocket's own row + `DeleteEvent=Yes` (`deleteRow()`), listed under "Deleted here".
  7-argument **`sprocket_create_batch(..., p_deletes)`** (the 6-arg one from 0039 is left in place,
  unused); `sprocket_export_batch_deletions`; `deleted_rows` on files; marking a file uploaded sets
  its deletes `sent`. A delete in a waiting file isn't put in another.
- **Importer** skips a Sprocket row whose IDs were all deleted here ("Deleted in this app"), so a
  deleted session doesn't come back; the preview warns "N session(s) in this file were deleted in this app".
- Verified 2026-11-22 with temporary AP sessions: delete refused with a logged entry and with a
  blank reason; a linked session (made-up IDs) → 3 `pending`, listed under "Deleted here", file
  rows `DeleteEvent=Yes` with the IDs; the same deletes in a second file → refused while the first
  waits; Mark uploaded → `sent`; a never-linked session from an uploaded file → 3 `manual` on the
  "Delete by hand" list, Done → `done` (twice → "already handled"); Import Calendar with a deleted
  ID → 0 created, "Deleted in this app"; "Delete session" on screen → deleted, back to the board,
  nothing recorded (never in Sprocket). Test records remain (no API delete): 6
  `sprocket_deletions` (IDs 999000301–303 + 3 without) and 2 more test export files.
- **`0041_keep_sprocket_names.sql`** (found during this check): the 0035 sync trigger replaced a
  Sprocket team/program/field name with its bare ID when a row arrived without the name — test
  rows did that to the three AP default teams (named "73441" etc.; exports would have sent those
  as TeamName). 0041 keeps the stored name in that case and restores names from stored raw rows.
  Same function signature; safe in either order with the code.

### Step 8 built: compare mode (2026-11-24, `0043_sprocket_compare.sql`, run and deployed 2026-11-24)
- Justin wanted compare mode after all (2026-11-24): the backup for someone editing in Sprocket.
- **Import Calendar no longer syncs sessions the app keeps** — `app_managed`, or dated on/after
  `schedule_source_from` (before: only `app_managed` were skipped; post-switch imported sessions
  would still have been synced). Their Sprocket rows in the file are compared with
  `event_sprocket_rows.sprocket_row` (`findSprocketChanges()` in `src/utility/sprocketCompare.ts`,
  tested; dates/times/yes-no normalized), rows matching an export file still *Waiting for upload*
  are counted separately ("mark that file uploaded"). Differences → **"Changed in Sprocket"** card
  (`CompareCard.tsx`), decided per session, immediately:
  - **Take Sprocket's** → `sprocket_take_event(event, snapshot, rows, ids)`: date/times, cancelled,
    location (not to Location TBD), name (one-row non-game only), coaches (only when every Notes
    name is mapped — `coaches_complete`), private/opponent/away/arrival/field; logged admin changes,
    reason "Taken from Sprocket"; then stores Sprocket's rows (all of the session's rows,
    `mergedRows()`, so rows missing from the file aren't dropped by the 0035 trigger).
  - **Keep the app's** → `sprocket_keep_app(event, rows, sprocket_coach_ids)`: records Sprocket's
    rows as `sprocket_row` (and Sprocket's coach set in the snapshot), so Export to Sprocket lists
    the session and sends the app's version back.
- Verified live 2026-11-24 with a temporary AP session (linked with made-up IDs 999000401–403):
  a file moving it 6:00 → 6:30 → "Changed in Sprocket (1)" tagged start/end with all 3 rows; Keep →
  app unchanged, stored rows 6:30, Export listed 3 rows back to 6:00; a file at 7:00 with "Coaches:
  Taron Mills" → Take → 19:00–20:00, Taron added (source sprocket), history "Taken from Sprocket"
  (reviewed), 3 rows still linked, Export "3 unchanged". Cleanup: session deleted, its 3 deletes
  sent through a test export file marked uploaded (test records remain, like earlier steps).
- **Type-check gotcha (2026-11-24):** `npx tsc --noEmit -p .` checks nothing (root tsconfig has
  `files: []` + references). Use `npx tsc -b` or `npm run build`. A duplicate `const stored` in the
  importer got pushed past it and failed the deploy (live site stayed on the previous version).
- Known gap: a title edited in Sprocket on an *imported* (not app-made) session isn't sent back on
  Keep (export only writes Title for app-managed sessions).

### Weekly rates by location (2026-11-24, `0042_weekly_rate_locations.sql`, run and deployed 2026-11-24)
- Justin: a weekly-rate coach may fill in elsewhere. `weekly_rates.location_id` (null = any). A rate
  covers an entry when coach, dates, program (if set) and location (if set) match; most specific
  wins (program+location > program > location > all work) — `weeklyRateFor()`, tested.
  `attach_weekly_entries_internal` checks location too. Form/list/Payment Due/coach page show
  "Town Session at Dedham". **Prince's and Hayley's rates still need their location set** on Weekly
  Rates after 0042 runs (Justin to confirm which locations).
- Guides updated 2026-11-24 for Phase 9 (Admin: routine, sending to Sprocket, Changed in Sprocket,
  Delete session, Sprocket Mappings, switch checklist; Scheduler: schedule lives here from 1/1, series
  form; Coach: AP back-to-back).

### Urgent schedule-change alerts (2026-12-11, `0044_schedule_alerts.sql`, run and deployed 2026-12-11)
- Justin: when a **scheduler** (never an admin) changes a session dated today through the next N
  hours (Settings → "Window", default 48) — add, sub, remove, time, cancel, restore, new session —
  email the alert address(es) (Settings; comma-separated; blank = off) through Resend.
  Subject "Schedule change: <program> <Dy M/D>"; body: who, each change with its reason, the
  session (program, name, date/time, CANCELLED), location, coaches now, link to the session page.
  Schedulers can't delete sessions (admin-only), so there is no delete alert.
- All in the database: trigger `schedule_changes_alert` (after insert on `schedule_changes`) →
  `schedule_alerts` (one row per session+scheduler; changes < 2 min apart join the open row).
  `schedule_alerts_flush()` runs every minute (**pg_cron** job `schedule-alerts`): records Resend's
  answer for rows `sending` (from `net._http_response`), then sends rows whose last change is
  2+ minutes old via **pg_net** POST to `https://api.resend.com/emails`, from
  `alerts@payroll.next-step-training.com`. The **Resend API key lives in Vault**
  (`vault.create_secret('re_…', 'resend_api_key')`, run by Justin, never in a file); no key or no
  address → `skipped`. Admins read `schedule_alerts`; Settings shows the last 20 ("Recent schedule
  alerts", `RecentAlerts.tsx`) with status/error.
- New `app_settings`: `urgent_alert_email` (seeded jschupp@), `urgent_alert_hours`, `app_url`
  (link base). Address parsing/normalizing in `src/utility/alertSettings.ts` (tested).
- Self-check: `supabase/checks/0044_schedule_alerts_check.sql` (pretend scheduler + admin, window
  in/out, grouping, regroup after 2 min, time line, subject, flush; rolls itself back, sends nothing).
  Run 2026-12-11 after the Resend key was stored in Vault: all 7 PASS (flush → `sending`).

### AP back-to-back rule built (2026-11-22, no migration)
- `paidEarlyMinutes()` (`src/utils/hours.ts`) caps early minutes at the gap since the coach's
  previous session **that day at the same location** (`event.coach_previous_end`): straight after
  it → paid from the scheduled start; 10-minute gap → 10 min; overlap → 0; first session → full
  rule. Applies to any early minutes (AP's program rule and game warm-ups alike).
- `loadCoachPreviousEnd(coach, event)` / `useCoachPreviousEnd()`
  (`src/utility/coachPreviousSession.ts`): latest end among the coach's **assigned** sessions and
  **logged** entries there that day that start earlier — so it doesn't matter which of two
  back-to-back sessions is confirmed first. Used by Confirm hours / log a session and corrections
  (hours stay blank and Submit disabled until it's loaded), claim approval, and the review queue's
  "now worth" flag + "Update to N hrs" (flag waits until loaded). Entries confirmed earlier are not
  recomputed (no AP entries had coaches at the time).
- Verified 2026-11-22: temporary 6:30 and 7:30 AP sessions at Franklin with Taron on both → 1.25 and
  1.00 hrs; a coach on only the 7:30 → 1.25. Deleted.

### What already exists (as of 2026-11-22)
- `events`: program, location, date, start/end, `session_name` (= Sprocket Title), notes,
  `is_cancelled` + `cancellation_timing`, `series_id`, `paid_early_minutes` (**paid** time — not
  arrival: Town arrives 15 min early but is paid from the start), and from 0030
  `sprocket_event_ids[]` / `sprocket_rows` (raw rows) / `sprocket_snapshot`.
- Creating sessions: admin `/events/create` (one weekday, "weekly for N weeks", assign coaches);
  scheduler "New session" (`schedule_create_event`, one at a time, needs a program/location rule).
  All schedule writes go through the logged `schedule_*` functions; scheduler changes are reviewed.
- Import: `/sprocket-import` matches by `ClubCalendarEventID`, syncs only what Sprocket changed and
  nobody here changed. Its program/location/team-coach mappings live in **localStorage** (per
  browser) — not shareable by three schedulers; they move into the database below.
- **Missing:** field, event type (Practice/Game/Club), opponent, away, private, uniform, arrival
  time, any export, Sprocket ID mapping tables, export history.
- **AP today = three events per practice** (one per Sprocket group row: Younger / Older / Jr.
  Academy; all with 0 coaches on 2026-11-22). Assigning a coach to "the AP session" would mean three
  events → three Confirm hours → triple pay. Phase 9 fixes the model, not just the export.

### Decisions (Justin, 2026-11-22 — design approved with these changes)
- **No per-coach staff teams.** Export the way fall 2026 works: **one row per Sprocket team per
  session**, coach names in Notes as `Coaches: X/Y` — AP groups, DSA teams and named Town teams
  alike. A sub only changes Notes on the existing row (an update by ID; no delete-and-add).
- **Club rows are a third row type**: `ClubEventType = Club`, no ProgramID/TeamID (both futsal
  series are saved this way). A Club session produces exactly one row, keyed by the session itself.
- **AP split sessions** (Jr. Academy 6:30, others 7:30) are two app sessions; a coach on both is
  paid for both. **The AP +15 min applies only to the first session of a back-to-back block for the
  same coach at the same location**; the second pays from its scheduled start. (Built 2026-11-22 — see "AP back-to-back rule built" above.)
- **Winter already in Sprocket** (`Winter Calendar.csv`, gitignored; export of 1/1 onward, 97
  rows): DSA winter at Sluggers (ProgramID 20285, team IDs 101901/02/04/05/06/07/09, coaches in
  Notes; Saturdays 1/9–3/13, none 1/16) — **the pattern for team rows**; futsal as Club rows at
  Medway Middle School (LocationID 70435, Fridays 1/8–2/26, none 2/19, times vary by week — correct)
  and Fore Kicks (66775, Saturdays 1/9–3/13). They already have ClubCalendarEventIDs: **import them
  with IDs linked at the switch, never re-create** (would duplicate in Sprocket). Futsal has no
  coaches yet; assigned in the app.
- **AP winter** uses fall AP's programs/teams (mappings from the fall imports apply). If the export
  is ready, Luis builds AP after 1/1 in the app; otherwise Justin adds it in Sprocket by 12/30 and
  it's imported.
- Justin runs the one-row Sprocket test (create / update by ID / cancel / delete) with
  `sprocket-test/1-create.csv` … `4-delete.csv` (gitignored; a private Club row at Medway on
  12/30/2026, "TEST - app export (delete me)"; steps 2–4 need the ID from a Sprocket export pasted
  over `PASTE_ID_HERE`).

### Core idea: one app session, one or more Sprocket rows
An `events` row stays the unit coaches are scheduled on and paid for. It produces:
- **Team rows** — one per chosen Sprocket team (AP: Younger / Older / Jr. Academy; DSA: one team;
  Town: e.g. "Natick - Technical Training"), all sharing the session's time and location, Notes
  `Coaches: X/Y` generated from `event_assignments`.
- **or one Club row** (no team/program).
Each program has default teams (AP → the three groups) so a new AP session gets its rows
automatically; editable per session.

### Proposed migrations (each additive; follows the migration ↔ deploy rule)
1. **`0033_sprocket_mappings`** — `sprocket_programs` (app program → Sprocket ProgramID/Name, with
   valid_from/valid_to, since ProgramName carries the season); `sprocket_teams` (TeamID, TeamName,
   ProgramID, app program, default-for-program flag); `locations.sprocket_location_id`; new
   `fields` (location, name, `sprocket_field_id`) + `events.field_id`. Seeded by the importer from
   any export (Fall/July/Winter files already hold the IDs). Export refuses rows with a missing
   mapping and lists them.
2. **`0034_event_sprocket_fields`** — on `events`: `event_type` (practice/game/club/other),
   `opponent`, `away_game`, `is_private`, `uniform`, `arrival_minutes` (separate from
   `paid_early_minutes`; Town arrives 15 early but is paid from the start), `deleted_at` (soft
   delete so an exported session can still send DeleteEvent). New `event_series` (weekdays[],
   start/end, skip dates, template) for weekday series with skip dates.
3. **`0035_event_sprocket_rows`** — (event, `sprocket_team_id` or null for Club,
   `club_calendar_event_id`, `last_uploaded_hash`, state new/linked/delete_pending/deleted,
   `last_batch_id`). Backfilled from `sprocket_event_ids` + `sprocket_rows`. **AP merge**: collapse
   each fall AP triplet (same date/time/location, one per group) into one event with three team rows
   — only where the extra events have no entries/assignments/claims; others are listed.
4. **`0036_sprocket_exports`** — `sprocket_export_batches` (who, when, mode, range, programs, the
   CSV, status waiting_upload/uploaded/abandoned, confirmed by/at); functions to build a batch,
   confirm an upload (stamps `last_uploaded_hash`), and link IDs. Admins + schedulers (own
   programs). `app_settings.schedule_source_from`.

### Export
- Exact 40-column layout (ClubID … Draft). Constants seen in every row: ClubID 371 "Next Step
  Training", TimeZoneID 7, ShowTime Yes, IsStaffEvent No, Draft No.
- Modes: "new and changed since last upload" (no ID, content hash ≠ `last_uploaded_hash`, or
  cancelled/deleted since) and "full date range". Changed rows carry their ID; cancelled →
  `IsCancelled=Yes`; deleted → `DeleteEvent=Yes`.
- **Uploaded-but-unlinked rows are frozen** until "link IDs" gives them an ID, so a second upload
  can't duplicate them. A row in someone's still-waiting batch warns if exported again.

### Link IDs and compare (importer modes)
- **Link IDs**: after an upload, export from Sprocket; match each app row without an ID by TeamID
  (or Club + location) + date + start time + Title; exactly one candidate → save, else pick by hand.
- **Compare** (after `schedule_source_from`): Sprocket-side differences listed for review — take
  Sprocket's (logged admin change) or ignore (next export overwrites). Never automatic.

### Open questions / risks
- ~~The Sprocket one-row test~~ — done 2026-11-24: update, cancel and delete by ID all work.
- Who creates new Sprocket programs/teams for new seasons, and when (needed before export).
- Weekly rates are per program, not per location: Prince's $1,100 and Hayley's $200 are set on
  **Town Session**, so any other Town Session they work is covered by the week too. Fine while
  Dedham/Quincy is their only Town work; a location-scoped weekly rate would need a migration.

### Size, 1/1 realism, cut list
Rough build size: mappings + fields + seeding (~2 days), session create/series/AP merge (~2–3),
export + batches + change tracking (~3), link IDs + compare (~2), Sprocket test cycle + guides +
verification (~1–2): **~10–12 working sessions**. 1/1 is realistic only if December is mostly this
and the Sprocket test happens early. **To make 1/1, build in this order and cut from the end:**
1. mappings, fields, new event fields, AP merge; 2. create sessions with weekday series + skip
dates; 3. export "full date range", new rows only; 4. link IDs; 5. "changed since last upload"
with IDs + cancellations; 6. batch record + confirm upload; 7. DeleteEvent (until then: delete by
hand in Sprocket); 8. compare mode (until then: don't edit Sprocket directly). Items 1–5 are the
minimum for winter.

## Phase 5 continued — scheduling & coach confirmation (✅ done, deployed 2026-09-26)

Scoped in a claude.ai planning session on 2026-08-30, then reviewed against the actual codebase
in Claude Code and corrected before being recorded here. Built and verified end-to-end (schedule
board assign/multi-assign, event recurrence + assign-on-create, coach "I'll be there", "Confirm
hours", coach-side swap request, and admin approve/deny) against the real Supabase project on
2026-09-26, then committed and deployed. Sequencing was board view → tap-to-confirm → swap
requests, in that order, each verified working before the next started — the notes below are kept
as the design record, not a still-open TODO. The Sprocket export and importer reconciliation
upgrade described above remain unbuilt and are unaffected by this work.

### Admin scheduling board
- Weekly board view (day columns, time-slotted event cards), color-coded by assignment status.
  **This is the largest single piece of net-new UI in the whole plan**, not a one-line bullet —
  every existing admin screen in this app (`coaches`, `programs`, `locations`, `events`, `entries`)
  is a Refine `<Table>` list/create/edit; there is no calendar/grid/day-column pattern anywhere in
  the codebase to build from, and Ant Design's own `Calendar` component (unused here) is
  month-view-oriented, not a time-slotted weekly board. Budget for it as comparable in size to
  building the Sprocket importer.
- Unfilled events visually distinct (e.g. dashed border). Needs two independent visual dimensions,
  not one: fill status (empty/partial/full) and cancelled status — an event can be both cancelled
  and unfilled at the same time.
- Clicking a slot opens an inline coach picker; writes to `event_assignments` the same way the
  Sprocket importer does today. **Explicitly supports adding additional coaches to an
  already-partially-assigned event, not just empty-to-one** — Camp events routinely have several
  coaches on one event (the reason the importer collapses per-staff Sprocket rows into one event +
  N assignments in the first place), so the picker has to handle that from day one, not as a later
  add-on.
- **"Add session"**: not a standalone new screen — extends the existing `events/create.tsx`, which
  already has the program/location/date/start/end-time form. The only new piece is an optional
  coach-assign step on the same submit (insert into `events`, then conditionally insert into
  `event_assignments`).
- **Recurrence**: "Does not repeat / Weekly / Weekly for N weeks" — materializes as N separate
  `events` rows (date +7 days each), not a recurrence-template concept. `events` gains a nullable
  `series_id` (uuid), set to the same value on every row created together in one recurring batch,
  null for one-off events. Not used for anything at insert time beyond tagging — the board later
  reads it to pre-select "the series" for bulk edit, so that's a real backing relationship rather
  than the admin manually multi-selecting similar-looking cards with nothing tying them together.

### Coach: tap-to-confirm
Two distinct actions on `/my-sessions`, for assigned events:
- **"I'll be there"** (pre-session) — lightweight confirm, flips a new
  `event_assignments.coach_confirmed_at` column. Doesn't touch `timesheet_entries`.
- **"Confirm hours"** (post-session) — creates a `timesheet_entries` row pre-filled from the
  event's date/time/location/program, editable if it ran long/short. **Implemented by routing
  through `log-session.tsx`'s existing hours-resolution logic and edit-mode/pre-populate pattern**
  (`resolveEventHours`, the `FIXED_HOURS_HALF`/`FIXED_HOURS_FULL` lookup against a location's
  configured hours for Camp/Nurse, `timeSpanHours` for everything else, and the same pre-populate
  approach `/log-session/edit/:id` already uses) — not a new bespoke form that reimplements that
  branching a second time.
- The existing manual `/log-session` wizard is unchanged and stays the path for anything
  off-calendar (ad-hoc, office hours, stipends).

### Swap requests (admin-approved only — no direct coach-to-coach swaps)
- New table, record shape loosely modeled on `oversight_approvals` but **not** its RLS/mutation
  pattern — those are genuinely different, confirmed by reading the actual implementation.
  `oversight_approvals` is insert-only: `decide()` in `reconciliation/index.tsx` only ever inserts
  an already-decided row, and "pending" there just means no row exists yet — there is no admin
  update path on that table at all. `swap_requests` needs a real live pending state instead (a
  coach creates the request before any decision exists, and both the coach and an admin need to
  see it sitting there), so it needs an actual `status` column (`pending`/`approved`/`denied`)
  that gets updated in place — meaning admins need UPDATE rights on this table, which
  `oversight_approvals` never needed.
- Columns: `coach_id`, `event_id`, `reason`, `status`, `requested_at`, `reviewed_by` (bare `uuid`,
  no FK — there is no `admins` table anywhere in this schema; "admin" is purely "an authenticated
  user whose email doesn't match any `coaches.email`," per `is_admin()`), `reviewed_at`.
- No unique-per-source-entry constraint. `oversight_approvals.source_entry_id` is unique because
  that's a one-time, irreversible decision about a session that already happened — wrong fit here,
  since a denied coach may legitimately want to re-request later. Instead, a **partial unique
  index on `(event_id, coach_id) where status = 'pending'`** — blocks duplicate simultaneous
  pending requests for the same event/coach without blocking a later re-request after denial.
- Coach-side: "Request swap" on an assigned session in `/my-sessions`, with a reason field.
- **Only offered before "Confirm hours" has happened for that event.** Once a `timesheet_entries`
  row exists for that coach/event, any correction is an admin edit on the Timesheet Entries admin
  page, not a swap. This sidesteps the stale-entry problem entirely: since a swap can never be
  requested (let alone approved) once hours are confirmed, approval never needs to reconcile or
  clean up a `timesheet_entries` row, and no cascade/delete logic needs to be built for it.
- Admin-side: review queue, likely near `/reconciliation` (same general area as the oversight-fee
  queue, though the query itself is just `where status = 'pending'` — simpler than that queue's
  anti-join, since status is stored directly here instead of inferred from row absence). Approval
  removes the coach from `event_assignments` — the event becomes unfilled again and gets refilled
  through the same board assign flow, no separate reassignment logic. Denial just marks the
  request resolved (`status = 'denied'`), no other change. *(Updated in R2: removal now goes
  through the logged `schedule_remove`, and since R2d approval can also name a replacement,
  which runs `schedule_sub` in the same step — see "R2d" below.)*

### RLS — designed deliberately for this feature, not copy-pasted
- `event_assignments`: migration `0004` already grants blanket `select, insert, update, delete` on
  this table to every `authenticated` user — RLS only filters *which rows* a policy allows, never
  *which columns*. A naive `coach_id = current_coach_id()` UPDATE policy alone would let a coach
  also rewrite `event_id` or `program_id` on their own assignment row via a raw REST call, not
  just `coach_confirmed_at`. Needed:
  ```sql
  revoke update on event_assignments from authenticated;
  grant update (coach_confirmed_at) on event_assignments to authenticated;
  ```
  paired with a coach RLS policy scoped to `coach_id = current_coach_id()` on both `using` and
  `with check` (the `with check` alone already stops a coach reassigning the row to a different
  `coach_id`, since the post-update row would fail the check). Admins still need full-column
  update — that needs its own path (a broader grant gated by `is_admin()` in RLS, or a
  `security definer` function) so this narrower grant doesn't also cap admin writes.
- `swap_requests`: coach gets `insert` (`with check coach_id = current_coach_id()`) and `select`
  (`using coach_id = current_coach_id()`) — the select is required, not optional, so a coach can
  actually see a denial rather than it silently happening with no feedback in their UI. Admin gets
  `select`/`update` via `is_admin()` for reviewing and deciding. Coach delete is intentionally
  left undesigned for now (a coach wanting to withdraw a request they no longer need can be a
  later addition, not required for this to ship).

### Explicitly deferred
Broadcasting an open/swapped session to a pool of coaches for first-to-accept was scoped and
intentionally parked — real notification infrastructure (email/SMS) and a race-condition-safe
"first tap wins" mechanism, meaningfully bigger than the rest of this list. Not to be picked up
before the above ships.

### Schedule import bridge (Nick, Luis) — two different pipelines, not one
Nick produces a weekly schedule as an LLM-generated image (day/time grid, color-coded by coach);
Luis tracks Annual Program hours in a spreadsheet (date × coach matrix of durations, no
location/session data — a genuinely different shape than Nick's, not just a different file
format). Decided **not** to build bespoke in-app parsers for either.

- **Nick's data** maps naturally onto Sprocket's calendar-CSV shape (it has locations, times, and
  coaches — what `parseSprocketCsv.ts` actually needs) and goes through the existing
  Sprocket-CSV import path unchanged. A Team Claude Project (outside this codebase) translates the
  image into that CSV shape; whoever runs the translation (likely Ella) uploads it through
  `/sprocket-import` like any other export. Worth remembering `parseSprocketCsv.ts` has real
  idiosyncrasies the translation needs to reproduce, not just matching column headers — role
  suffixes encoded in `Title`, coach names embedded in `TeamName` with specific suffix-stripping,
  the `PROGRAM_NAME_MAP` translation table — so this isn't guaranteed correct on the first attempt
  the way "same CSV shape" makes it sound. The existing importer's manual review/mapping step
  (already required for every Sprocket import regardless of source) is exactly the safety net that
  catches a mismatch here too, so this is lower-risk than it would be without that step existing.
- **Luis's data doesn't fit that pipeline at all** — Sprocket's CSV format requires `Title`/
  `StartDate`/`LocationName` at minimum for every row; hours-with-no-location isn't a calendar
  event. It needs a different, lighter path — most likely straight into `timesheet_entries` as
  pending rows (probably admin-entered on a coach's behalf) rather than through
  `events`/`event_assignments` at all. **Not designed in detail yet — scoped as a separate, later
  piece of work**, not bundled into "the same importer" the way it first sounded.

---

## Pay-period logging windows & payment claims queue (✅ done, deployed 2026-09-27)

Extends the same "small/routine stays fast, anything else gets reviewed" principle already built
into `oversight_approvals` and `swap_requests` to session logging generally: coaches can only
self-service log what's genuinely current; anything older, unverifiable, or claiming an assignment
they weren't given routes through `payment_claims` for admin review instead. Scoped in a claude.ai
planning session, corrected against the actual codebase in Claude Code before being recorded, then
built and verified end-to-end against the real Supabase project before shipping.

**`pay_periods`**: admin-managed start/end date rows (`/pay-periods`, modeled on the `events`
admin CRUD pattern). Band boundaries are computed **client-side** (`src/utils/payPeriods.ts`) by
**row position**, not elapsed days — "current period" is the most recent row whose `start_date`
has passed, counting back from there — so editing dates later doesn't reshuffle bands relative to
a hardcoded interval, and an admin running a few days behind on creating the next period doesn't
strand today's date with no current period at all. With fewer than 4 periods defined, or before
any period has started, everything falls through to the fully-reviewed Band C path rather than the
app guessing — **this table needs real rows before the banding behavior does anything meaningful**
(with none configured, every date classifies as Band C).

**Three bands, `/log-session`** (gates only the `session`-entry_mode flow — `direct_time`/
`direct_flat`/reimbursement are unaffected by band, in every band, since they have no calendar
counterpart to be ambiguous against):
- **Band A** (current period + 1 back): the normal picker, gained two new filters — excludes
  events already paid for, and (a correction to this feature's own initial assumption: the picker
  had **zero** coach-assignment filtering before this, confirmed by reading the code, not "already
  true today" as first assumed) now restricted to events this coach is actually assigned to. This
  is a real, deliberate behavior change beyond just adding the new bands, made specifically so
  "Don't see something you coached?" (below) isn't pointless — without it, a coach could just log
  an unassigned event the normal way with no review at all.
- **Band B** (periods 3–4 back): "late request" — same cascading picker, unfiltered by assignment,
  but submits a `late_event` claim instead of logging directly.
- **Band C** (older): no event picker — a structured form (program/location/reason
  category/notes) submitting an `unstructured` claim, `event_id` null.

**"Don't see something you coached?"** (`/my-sessions/unassigned-claim`): Band-A-scoped event
picker, unfiltered by assignment, for flagging an event you weren't listed on (or nobody was) —
submits an `unassigned_claim`. Deliberately did not touch the existing "Other (not on the
calendar)" hatch or Reconciliation's existing mismatch flagging — both already cover adjacent
cases and needed no changes.

**"Confirm hours" needed zero code changes** — verified directly before building anything: it
already inserted straight from the event's scheduled start/end via the existing
`resolveEventHours`/`timeSpanHours` logic (now lifted out to `src/utils/hours.ts` since correction
requests and admin claim-approval both need the same functions), with no coach-editable time
fields anywhere in that path. It was already a pure confirm.

**Self-edit lockdown — the real gap, more specific than it first sounded**: the actual bypass
wasn't "hours/time fields are directly editable" on a session-linked pending entry (they weren't).
It was that switching **Location to "Other (not on the calendar)"** mid-edit re-routed the whole
entry around its event link entirely, swapping in free-form time inputs RLS already permitted the
coach to save with zero review. Fixed by rendering session-linked pending entries as a read-only
summary in edit mode (structurally unreachable to that Location switch) with a link to "Request a
correction" instead — not by patching the two fields that didn't exist for that path anyway.

**"Request a correction"** (`/log-session/correct/:eventId`): proposed hours (time-span
`TimePicker`s for regular programs, a plain hours `InputNumber` for Camp/Nurse fixed-hours
programs, since they have no time span to propose) + required reason, always reviewed regardless
of size — no tolerance threshold of any kind. Works both pre- and post-"Confirm hours" (`entry_id`
null vs. set on the claim, so admin approval knows whether to insert a new entry or update the
existing one). **Resubmitting while a correction is already pending updates that claim in place**
rather than trying to insert a second one — caught during manual testing when a real duplicate
attempt hit the partial unique index and just failed with no path forward; fixed same session.

**`payment_claims` gained two columns beyond the version scoped in chat** (both necessary to make
that version's own requirements representable, not scope creep): `entry_id` (so an approved
`hours_correction` claim updates the exact entry it's correcting rather than re-deriving one from
`(coach_id, event_id)`, which is ambiguous if the coach deletes/re-logs in between) and `notes`
(Band C's form needs both a fixed reason-category dropdown and free-text elaboration; `reason`
alone couldn't hold both).

**Admin review** (`/reconciliation`, new "Payment claims" card, filterable by type): `late_event`
and `unassigned_claim` approve identically (insert a normal entry from the event +
`resolveEventHours` — they only differ in *why* the claim exists). `unstructured` approval needs a
small modal prompting for hand-entered hours first, since there's no event to derive them from
(mirrors the plain hours `InputNumber` already on the generic admin Timesheet Entries edit screen).
`hours_correction` approval updates the linked entry (or inserts one, pre-confirm case) with the
requested hours; denial changes nothing. RLS gives coaches both insert and select on their own
claims (not insert-only), so a denial is actually visible to them — the same asymmetry gap caught
and fixed on `swap_requests` last time, not reintroduced here.

---

## Native bulk importer (✅ done, deployed 2026-09-27)

The Sprocket CSV importer isn't a general-purpose uploader — it's a translator for one vendor's
export, and that export has a real, unfixable gap: coach assignment only ever gets parsed for
Camp rows, because Sprocket only encodes staffing via a Camp-specific `" - Director"`/
`" - Counselor"` Title-suffix convention (confirmed directly against `parseSprocketCsv.ts` while
diagnosing a hand-built Town Sessions test file — the coach-name extraction and multi-row
grouping logic are both hard-gated on that suffix, not just conventionally Camp-flavored). Town
Sessions and every other program never carry a parseable coach, and that data was never in
Sprocket's export to begin with — no parser fix closes that gap. `/bulk-import` is the fix: a
format this app defines itself, going straight into `events`/`event_assignments`, additive to the
Sprocket importer (which is untouched — not a single line of `sprocket-import/index.tsx` or
`parseSprocketCsv.ts` changed).

**Format** (`src/utility/parseBulkImportCsv.ts`): `Program`, `Location`, `Date` (`YYYY-MM-DD`,
chosen specifically to avoid Sprocket's `M/D/YYYY` ambiguity), `Start Time`/`End Time` (`HH:mm`
24-hour, matching the admin-facing `TimePicker` convention used elsewhere — coach-facing screens
use `h:mm A` instead), `Session Name` (optional), `Coaches` (semicolon-separated). One row is
always one event — the whole point of this format is that `Coaches` supports multiple names
natively, so none of Sprocket's row-collapsing/role-suffix grouping logic exists here at all. No
`IsCancelled` column (deliberate): this format is for entering new schedule data; cancelling an
existing event is naturally an edit-time action elsewhere, not something to bulk-declare at
creation. No Camp half/full-day auto-resolution either — an admin importing a Camp session via
this format specifies the real fixed-hours program (e.g. `Camp-Full Day`) directly, no
vendor-specific guessing.

**Separate page, not a mode on `/sprocket-import`** — confirmed by reading the existing importer's
629 lines in full before deciding: it's one monolithic component, and almost nothing in it is
factored for reuse. The only genuinely format-agnostic pieces are the `IGNORE`/`IGNORE_OPTION`
sentinel and the localStorage remembered-mappings mechanism (both pulled out into a new
`src/utility/importMappingStorage.ts`, parameterized by storage key, used only by the new
importer — Sprocket's file keeps its own inline copy). Everything else — `LocationBlock`,
`groupEventsByLocationBlock`, `resolveCampDayType`, the Camp half/full-day branch, the dated
camp-location-block splitting — exists specifically to solve Sprocket-shaped problems this format
doesn't have. A mode toggle would have meant heavy conditional branching for no real sharing
benefit, and risked the existing (explicitly "leave untouched") tool.

**Unmatched coaches block import — deliberately diverging from Sprocket's behavior.** Sprocket's
importer lets an unmatched coach name through silently (the event still gets created, that one
assignment is just skipped and counted). Here, every distinct coach name across the file must be
either a real `coaches.name` match or an explicit `"Leave unassigned"` sentinel before the Confirm
button unlocks — same blocking treatment as Programs/Locations, just with a third option instead
of only two, since "the gate is *you haven't decided*, not *a match is mandatory*." No
auto-create of coach records from unmatched names, ever — a typo should surface to a human, not
silently create a ghost coach. Verified in isolation (not just as part of a larger resolved/
unresolved mix): a single-row file with an already-auto-resolved Program and Location and only an
unmatched coach name keeps the Confirm button `disabled: true`; selecting "Leave unassigned"
flips it to `false` with nothing else touched.

**Intra-file duplicate-row warning** — new, and not something Sprocket's importer needs. Two rows
in the *same upload* sharing identical Program/Location/Date/Time/Session Name but different
`Coaches` (e.g. a CSV author reverting to one-row-per-coach out of old Sprocket habit) would
otherwise import the first row, then silently get skipped as "already exists" on the second —
dropping that second row's coaches with no warning, since the in-memory dedup signature is added
after the first insert. Sprocket never needs this check because its Camp grouping merges by
design; this format has no such merging, so a same-file duplicate is always a mistake, and blocks
Confirm (not just a warning) until the file is fixed. Verified directly: two rows differing only
in `Coaches` produced a "Duplicate rows found in this file" alert naming both row numbers, and
Confirm stayed locked even after every other mapping was separately resolved.

**Duplicate handling against the database** reuses Sprocket's exact signature shape
(`[program_id, location_id, event_date, start_time, end_time, session_name].join('|')`) unchanged,
since both importers write to the same `events` table — a useful side effect is that the two
importers naturally dedupe against each other, not just against themselves.

**RLS — confirmed, zero changes needed.** Read `0004_phase2_schema.sql`, `0005_...`, `0006_...`,
and `0011_coach_confirm.sql` in full before building: `events` already restricts INSERT/UPDATE/
DELETE to `is_admin()`, and `event_assignments` has **no coach-facing INSERT/DELETE policy at
all** — only an admin `for all` policy, a coach read-only self-select, and a coach column-scoped
update limited to `coach_confirmed_at`. That already fully satisfies "admin-only write path, no
new coach-facing surface" — the new page just needed to live under `AdminRoutes` like
`/sprocket-import` does. No migration, no RLS change, for this entire feature.

---

## Coach session list (2026-12-30, no migration)

Log a Session and "Don't see something you coached?" pick from one list instead of typing details in.
Supersedes the Band A picker and the date-first form described under "Pay-period logging windows".
- **Program first**, then that program's sessions, newest first: "Your sessions" (logged as before),
  "Sessions you're not listed on" (read-only details + reason → `unassigned_claim`, never
  `timesheet_entries`), "Other (not on the calendar)" last. Other asks for the date and, if that
  program has open sessions that day, "Is it one of these?" before the typed form (a claim: next section).
- **Rules** in `src/utility/claimableSessions.ts` (tested): Band A from cutover through today
  (Eastern); leaves out canceled sessions and any this coach has an entry or a pending/approved claim
  for. **A denied claim brings the session back** (Justin). A failed load must never read as "none".
- `useClaimableSessions` loads directly, not through Refine (which caches lists for minutes), and is
  re-checked on submit, so a coach just taken off a session can't log it directly. That's enforced in
  the app only: RLS doesn't check assignment on a coach's entry insert (Justin, 2026-12-30: left out).
- "Coached it before <date>?" leads to the unchanged Band B/C forms. Confirm hours and corrections keep
  their own screens. Confirm hours no longer offers Other.
- **Several coaches may claim one session.** Reconciliation → Payment claims shows "Listed: … / Also
  claimed by: …" (`claimContext.ts`), since two approved claims on a session with nobody listed
  don't trip the double-pay flag.

## Sessions that aren't on the schedule (2026-12-30, `0047_off_schedule_claims.sql`, `0048_close_off_schedule_entries.sql`)

"Other (not on the calendar)" used to save straight to `timesheet_entries` as pending, payable with no
review. Now it sends an **`off_schedule`** payment claim. 0047 run and code pushed 2026-12-30; **0048 not
run yet**. Order: 0047 (only adds) → push → 0048 once the deploy is live (before that it would break Other on the live site).
- **Coach:** one form (`OffScheduleForm`) after "Is it one of these?", in both Log a Session and "Don't
  see something you coached?". "Send for review". My Sessions shows waiting (with Edit), approved (with
  what was changed), or denied.
- **Approved sessions are locked:** the coach can delete the unpaid entry, or **Send a change**, a new
  claim with `replaces_entry_id`; approving it updates that entry instead of adding a second one.
- **Review** (`OffScheduleReviewModal`, Reconciliation → Payment claims): correct times/location, then
  approve or deny. Warns, never blocks: same program on the schedule that day, and anything of the
  coach's that overlaps the times on screen (rules in `src/utility/offSchedule.ts`, tested). Checks run
  again on Approve; if the warnings changed it stops and shows them. If they can't load, no approving.
- **`approve_off_schedule_claim`** makes the entry and closes the claim in one step, and refuses if the
  coach edited the claim after it was opened (`p_seen` = `updated_at`).
- **Pays the approved times exactly**: no AP early minutes, no Camp/Nurse fixed hours (Justin).
- "Somewhere else" is kept as text (`location_other`; the entry's notes get `Location: …`). A weekly
  rate tied to a location won't match it, so pick the real location when approving Prince or Hayley.
- The approved location is text on purpose: a second FK from `payment_claims` to `locations` would make
  the deployed embeds ambiguous (see the migration ↔ deploy rule).
- **0048**: a non-admin can't insert or update a session-program entry with no event. Admins and the
  SQL Editor can; office hours, 1v1s and reimbursements aren't affected.
- Admin Home's Reconciliation tile shows "N waiting" (pending claims of every type).
- Self-check: `supabase/checks/0047_off_schedule_claims_check.sql` (rolls itself back; its three
  "closed" lines say SKIP until 0048). Passed on a throwaway local database, before and after 0048.

## Default rates (2026-12-27, `0045_default_rate_basis.sql`, `0046_rename_coaching_default_rate.sql`)

Replaces the old "fall back to the Coaching rate" rule; older notes below that mention it are history.
- **Order for an hourly entry** (`computeAmount` + `buildRateBook`, `src/utility/payroll.ts`): the
  rate for that coach + program ($0 counts: Kevin's Futsal is $0 on purpose, he's on a profit share) →
  the default an admin set → the coach's lowest hourly rate on the session's date (skips $0, inactive
  and out-of-date rates, and never counts 1v1, reimbursement, Stipend or Adjustment) → "No rate",
  which can't be marked paid. Used by Payment Due, the Zoho export and Edit Entry; worked out on load.
- **The set default lives in the old "Coaching" program**, renamed "Default rate" by 0046. Code finds
  it by `code = 'COACH'` (`isDefaultRateProgram`), **never by name — don't change that code** on the
  Programs screen. The rate import accepts "Coaching" or "Default rate". Existing Coaching rates were
  left alone and count as set defaults; Justin clears them after Nick checks the rates.
- Coach page: `DefaultRateCard` ("$30 (lowest rate, from Annual Program)" / "$25 (set by you)"), with
  Set / Change from a date / Go back to the lowest (ends the rows, or turns off ones not started yet).
- Payment Due: orange tag per default used, and "No rate", both open `SetRateModal` (new rate from the
  earliest unpaid session without one; stops the day before any later rate). "Mark all paid" lists
  every default used before paying. Saved as `paid_rate_basis = 'default'`; `coaching_fallback` stays
  valid for older payments. Which kind of default it was isn't saved.
- **Using the default** (`/using-default`, admin only, count on Home): coach + program pairs with an
  upcoming assigned session or a payable unpaid entry and no rate of their own (`findUsingDefault`,
  tested). Sessions a weekly rate covers are left out.
- Rates saved outside Refine (rpc, direct insert) must call `useRefreshRates()`, or other screens keep
  the cached rates for a few minutes.
- **Deployed 2026-12-27:** 0045 run before the push, 0046 after the deploy was live.
- **AP Futsal** (code `APF`) is a program too: paid for scheduled time only (no minutes before start).

## Payroll lessons (Oct 2026) — R1–R9

Justin ran the Sep 1 – Oct 6, 2026 payroll on the old Sheets system and wrote up what it surfaced
as nine requirements (R1 cutover, R2 on-the-fly schedule changes with a scheduler role/history/
review queue, R3 paid-time rules for AP +15 min and game warm-ups, R4 entry Hold/Canceled/Not Next
Step statuses with admin→coach questions, R5 double-pay flag on covered sessions, R6 whole-day
cancellations, R7 weekly-rate coaches, R8 rate history + paid-at amounts + adjustments, R9 AP
attendance from Luis). Assessed against the code on 2026-10-12. Findings that the requirements
doc didn't know about, worth remembering when building the rest:

- **Payment Due ignores Reconciliation entirely.** Cancelled events, "Other (not on the calendar)"
  entries (straight to pending, flagged `missing_event` in Reconciliation only), and anything else
  Reconciliation flags are still paid by default. R2's payroll gate, R4's Hold, and R6's
  cancelled-not-paid all need the same thing — **build one shared "payable" predicate** in
  `src/utility/payrollFilters.ts` (where `isPreCutoverExcluded` already lives) rather than three
  separate filters.
- ~~**Paid history is recomputed from current rates.**~~ Fixed by R8 (minimal), 2026-10-13 — paid
  entries now carry their own saved amount.
- ~~**The Coaching-rate fallback is silent**~~ — fixed in R8 (minimal): an orange "Coaching rate"
  tag in Payment Due, and `paid_rate_basis = 'coaching_fallback'` saved on the entry.
- **Sprocket's `ArrivalTime` column isn't parsed at all** (R3).
- Schedule Board and swap approval **delete** `event_assignments` rows — no history survives (R2).

### Done: Payment Due date range + R1 cutover (2026-10-12, migrations `0015_cutover.sql` + `0016_cutover_resolution.sql`)

**The bug fixed first:** Payment Due had no date range — it loaded every pending entry, and "Mark
all paid" marked all of a coach's pending entries — while the Zoho export *was* date-ranged and
told you to go mark entries paid on Payment Due afterward. Exporting Sep 1–Oct 6 and then clicking
"Mark all paid" would have marked Oct 7+ entries paid that were never exported.

- **Shared range** (`usePayrollRange` in `src/utility/payrollFilters.ts`), carried in the URL
  (`?from=&to=`) so Payment Due ↔ Zoho export links keep the same payroll run. Default is
  "since last payroll": the day after `app_settings.paid_through_date` through today. **Not**
  "day after the latest `paid_date`" — paid_date is when you clicked, not the period end, so that
  would skip sessions between period end and payroll day.
- **`paid_through_date` advances automatically only once every payable entry in the range is
  paid**, never backwards. A coach held back (e.g. missing rate) keeps it from advancing, so their
  entries can't fall out of the next default range. Warnings show counts of pending entries
  before/after the range, with an "Include them" button for the earlier ones.
- "Mark all paid" now confirms with the date range and total first.
- Pending tab fetches all pending entries and partitions client-side (so out-of-range and
  pre-cutover counts are visible); Paid history is range-filtered server-side since it grows.

**Cutover** — `app_settings` (single row, `id = 1`): `cutover_date` (2026-10-07) and
`paid_through_date`. Editable on `/settings`. Kept separate from `pay_periods` deliberately: band
math counts periods by row position, so "cutover = first pay_periods row" would silently move if
an earlier period were ever added.

- **Enforced in RLS, not just the UI** — the first time a coach-facing date rule is. New
  `coach_date_allowed(d)`: `d >= cutover_date()` and `d <= today in America/New_York` (explicit
  timezone — `current_date` is UTC and runs a day ahead every evening). Applied to coach
  insert/update on `timesheet_entries` and coach insert on `payment_claims` (via
  `claim_date(event_id, approx_date)`). This also closes logging in advance (Prince/Milo) at the
  DB level, and covers Office Hours/1v1/reimbursements, which have no band limits at all. Coach
  *delete* of pending entries was left unrestricted (deleting can't cause a payment).
- **`timesheet_entries.admin_entered`** — provenance, the "unless Justin enters it" exception.
  Set by a `before insert or update` trigger from `is_admin()` on insert, never trusted from the
  client, and **immutable afterward for everyone, admins included** (0016 — 0015 originally let
  an admin flip it, which mixed "who entered this" with "what did we decide"). Existing rows
  backfilled `false`. Admin-approved claims count as admin-entered: approval inserts the entry
  while an admin is logged in. A `hours_correction` approval that *updates* a coach's existing
  entry keeps the coach's `false` — correct, since claims can't be pre-cutover anyway.
- **`timesheet_entries.cutover_resolution`** (0016) — the per-entry decision on a pre-cutover
  pending entry: `paid_in_sheets` (a distinct marker, not just ordinary `paid`; the trigger also
  forces `status = 'paid'`, `paid_date = null` so every existing "already paid" check still
  applies) or `still_owed` (Sheets never paid it — payable here). Admin-only (trigger reverts a
  coach's change), and the trigger **raises** if it's set on an entry dated on/after cutover.
  Payment Due and the Zoho export exclude `entry_date < cutover and not admin_entered and
  cutover_resolution is distinct from 'still_owed'`.
- **Cleanup card** on Payment Due lists each undecided pending pre-cutover entry with its own
  "Paid in Sheets" / "Still owed" buttons (Popconfirm each) — deliberately no bulk select, since
  some September sessions were paid in Sheets and some weren't. The update also filters
  `.lt('entry_date', cutover)`; "Mark all paid" likewise filters to the selected range and
  `status = 'pending'` server-side, on top of the client-side partition. "Paid in Sheets" shows
  as "Old system" in coach Paid history and a purple tag on the admin entries list. At build time
  the only pre-cutover pending entries were 7 July TEST COACH entries.
- **Tests** — first in the repo: Vitest (`npm test`), `src/utility/payrollFilters.test.ts`.
  The partition logic was pulled out of Payment Due into `partitionPendingEntries` so it's
  testable: the cleanup bucket never contains a post-cutover entry under any flag combination,
  and the payable bucket ("Mark all paid" scope) is exactly the selected range, boundaries
  inclusive, every entry in exactly one bucket. Not wired into the GitHub Actions deploy.
- Coach UI mirrors it: every date picker blocks pre-cutover dates; edit/confirm/correct on a
  pre-cutover session shows a "handled in the old system" notice instead of a form; My Sessions'
  "Not yet logged" skips pre-cutover assignments; the unassigned-claim window starts at cutover.
- **New `/entries/create`** admin screen (hours or flat amount required).
- **Fixed in passing:** `0014` never gave coaches an UPDATE policy on `payment_claims`, so
  "resubmitting a pending correction updates it in place" (log-session.tsx) matched zero rows and
  silently did nothing while showing success. `0015` adds one (own, still-pending claims only;
  `with check` keeps status `pending`, so a coach can't decide their own claim). Not live-tested
  end-to-end — doing so would have left a test claim in the admin queue.

Verified against the real project 2026-10-12: as a coach, raw REST inserts dated 9/15 and
tomorrow were rejected by RLS, 10/8 accepted with `admin_entered = false`; forging
`admin_entered = true` was silently reverted by the trigger; moving an entry to 9/15 and a 9/15
`unstructured` claim were both rejected; the coach date picker enabled exactly 10/7–today. As
admin, a 9/15 admin-entered entry appeared in Payment Due only when the range included it; "Mark
all paid" over 10/7–10/10 paid only the 10/8 entry, left 9/15 pending, and advanced paid-through
to 10/10 (then reset to 10/6 and test rows deleted).

### R2 — on-the-fly schedule changes (plan agreed 2026-10-12)

Four stages, each verified before the next: **R2a** roles, **R2b** logged quick actions,
**R2c** review queue + payroll hold, **R2d** swap-with-replacement + Sprocket source tagging.

Decisions made with Justin:
- **Scheduler scope** = two kinds of rule, either matching is enough: *program and/or location*
  (e.g. Town Session at each Natick location — one row per location; a town/area grouping was
  considered and deferred until location lists get long), and *coach* (manages any event that
  coach is assigned to, anywhere). Not a coach *pool* restricting who they can assign.
- **Schedulers can create events**, but only via a program/location rule, not a coach rule.
- **Sprocket re-import policy changed** from the earlier "Sprocket wins, straight overwrite" (in
  "Where things stand right now" above): **Sprocket wins only for Sprocket-sourced
  assignments**; manual/bulk ones are kept and conflicts listed for Justin. Recorded now, built
  with the (still template-blocked) importer upgrade. Note the importer today skips existing
  events entirely, so it can't erase a manual sub yet — its real current gap is duplicating an
  event whose time changed in Sprocket.
- **"Scheduler changes wait for approval" switch deferred**; R2b change rows will store enough to
  apply later if it's ever wanted.
- History will live in an append-only `schedule_changes` table, with `event_assignments` staying
  current-state only — so the 6+ existing readers (My Sessions, Band A picker, Reconciliation,
  board, claims) don't each need a "skip removed rows" filter. All writes go through
  security-definer functions so a change can't happen without its log row.

**R2a done (2026-10-12, `0017_roles.sql`):**
- **Admin is now an allowlist** (`admins`, seeded `jschupp@next-step-training.com`). Before this,
  `is_admin()` was "signed in and not on the coach roster" — combined with magic-link sign-ups
  being enabled, any stranger could self-register as a full admin. Sign-ups were also turned off
  in Supabase Auth the same day. Add an admin: `insert into admins (email) values ('…')`
  (lowercase enforced by a check constraint).
- `schedulers` + `scheduler_scopes` (check constraint: a row is either program/location or
  coach), `current_scheduler_id()`, `is_scheduler_for_event(event_id)`,
  `is_scheduler_for_program_location()` (for R2b's create), and an `in_my_scope` computed column
  on `events` so the UI filters with the same check RLS uses. Schedulers get **read-only**
  in-scope `event_assignments`; no write access to anything until R2b.
- `getIdentity` now resolves roles from the DB (`rpc('is_admin')`, schedulers, coaches) — admin >
  scheduler > coach > `none`. A scheduler who is also a coach (same email in both tables) gets
  the coach screens too (`coachIdOf()` in authProvider). A login on no roster gets a "no access"
  screen instead of the admin UI. Schedulers get a phone-first `/schedule` day list (read-only);
  admins get `/schedulers` with a scope-rule editor.
- Coach emails entered on the Coaches screens are now lowercased on save — Auth stores login
  emails lowercase and `current_coach_id()` matches exactly, so a capitalized roster email could
  never log in.
- Added locations Natick - Bennett-Hemenway and Natick - Sargent 9v9 (Justin's request).
- Verified live as a test scheduler (`schupp.14+scheduler@gmail.com`, scoped to Town Session at
  the 5 Natick locations): routed to `/schedule` with no admin/coach screens; saw a Natick test
  event and its assignment, not an AP one (its event row is readable — events always were — but
  not who's on it); 0 rows readable from rates, 1v1 rates, entries, claims, swaps, admins,
  oversight; updates to events/assignments/settings/rates matched 0 rows, and inserts into
  events, assignments, admins, own scopes, and entries were refused by RLS. Adding a TEST COACH
  coach rule (via SQL) brought the AP test event into scope. **Test scheduler, its Natick rules,
  and two "R2A TEST" events are intentionally left in place for R2b testing — delete at the end
  of R2.**
- Gotcha: a magic link lands on the deployed site (Supabase's redirect), not localhost — testing
  undeployed UI as another role means carrying that session over to the dev server.
- Go-live (separate step, per Justin): locations, fall events via bulk import, coach logins,
  SMTP — and **reset the cutover date to the go-live date, with Paid through set to the day
  before**, in Settings.

**Access audit + read tightening (2026-10-12, `0018_tighten_reads.sql`, `0019_grant_hygiene.sql`):**
Done before R2b gives schedulers write access. Audited against a live dump of `pg_policies` and
grants (no drift from the migration files was found).
- `coaches` had been readable in full by any signed-in user since Phase 2 — every coach and
  scheduler could read every coach's `email` and `pay_type`. Now: admins read all rows, a coach
  reads only their own. Non-admin screens get names from the **`coach_directory` view** (id, name,
  initials, is_active): admins and schedulers see everyone, a coach only themselves, anon nothing.
  It's a non-`security_invoker` view (bypasses `coaches` RLS; its own WHERE restricts), which
  Supabase's Security Advisor reports as an ERROR-level `security_definer_view` — **expected and
  accepted**; it was the only advisor finding. Embed it with an alias to keep shapes:
  `coaches:coach_directory(name)`.
- Reference tables (programs, locations, events, pay_periods, app_settings) changed from
  "anyone signed in" to `has_app_role()` (admin, scheduler, or coach) — a login on no roster now
  reads nothing.
- `anon` holds no table privileges and can't execute our functions (Postgres grants EXECUTE to
  PUBLIC by default; revoked by name, granted to `authenticated`).
- `authenticated` lost TRUNCATE/TRIGGER/REFERENCES everywhere (TRUNCATE bypasses RLS; not
  reachable via PostgREST, but nothing needs it).
- Who can read/write what, as of 0019: reference tables — everyone with a role reads, admin
  writes; `coaches` — admin all, coach own row; rates/1v1 rates/oversight/admins — admin only;
  entries/claims/swaps — admin all, coach own rows only (writes as described in earlier
  sections); `event_assignments` — admin all, scheduler in-scope read, coach own read +
  `coach_confirmed_at` update; schedulers/scopes — admin all, scheduler own read.
- Verified live as anon (every table/view/function: permission denied), scheduler (0 coaches
  rows, directory names-only, `email` column doesn't exist on it), TEST COACH (own coach row and
  own name only; 0 rows of another coach's entry/claim/swap created for the test; 0 rates), and
  admin (full counts; Coaches, Payment Due, Zoho, Reconciliation, Board, Schedulers, Entries,
  Events, Rates, Settings all load with no failed requests).
- ~~**Open question for Justin:** should a deactivated coach still sign in?~~ **Decided
  2026-10-13:** yes, read-only — they keep sign-in and history, but RLS refuses their writes
  (`coach_is_active()`, done in R3's `0023`).

**R2b done (2026-10-12, `0020_schedule_changes.sql`, `0021_create_event_check_order.sql`):**
- `schedule_changes`: append-only history (create/sub/add/remove/time/cancel/restore, removed/added
  coach, old/new times, required reason, who/role/when, `review_status`). No API writes at all —
  only the functions below insert. Admins read all; schedulers read in-scope events' rows (plus
  their own); coaches read none. `on delete cascade` from events so admin event deletes still work.
- `event_assignments` gained `source` (`sprocket`/`bulk`/`manual`/`legacy` — the 238 rows that
  existed before were all set `legacy`, origin unknowable; the importer upgrade must treat
  `legacy` like `manual`) and `covering_for_coach_id` (set by a sub; R5 reads it). Importers now
  tag `sprocket`/`bulk`.
  **Gotcha:** two FKs from `event_assignments` to `coaches` now exist, so any embed of coaches
  through assignments must name the FK: `coaches!event_assignments_coach_id_fkey(name)` (or
  `coaches:coach_directory!event_assignments_coach_id_fkey(name)`), else PostgREST errors with an
  ambiguous-relationship error.
- Functions (security definer; each checks permission FIRST, then reason, then applies + logs in
  one transaction; return the batch id): `schedule_sub`, `schedule_add`, `schedule_remove`,
  `schedule_change_time` (optionally this + later events in the series — all-or-nothing for a
  scheduler, refusing with "you manage N of M…"), `schedule_set_cancelled` (single event; whole-day
  + timing is R6), `schedule_create_event` (scheduler needs a program/location rule). Refusals
  raise errcode 42501 (PostgREST 403) with person-readable text: "Not allowed: you don't manage
  this event." / "Not allowed: coaches can't change the schedule…" / "Not allowed: you can't
  create events for this program at this location." Validation errors are 400 with plain text.
  Scheduler changes → `needs_review`; admin changes → `reviewed`. Helpers (`schedule_log`,
  `schedule_assert_can_change`, …) aren't executable by anyone via the API.
- A trigger on `events` logs time/cancel edits made directly (the admin Edit Event form) as admin
  changes ("Edited on the Events screen"), skipped when a function already logged it (via the
  transaction-local `app.schedule_change_logged` setting) and for SQL-Editor edits (no
  `auth.uid()`).
- UI: `useScheduleAction()` (`src/utility/scheduleActions.ts`) is the only way the UI calls these
  — it always shows the database's error text. Phone-friendly event page (`/schedule/event/:id`
  for schedulers, `/schedule-board/event/:id` for admins) with Sub/Remove per coach, Add, Change
  time (+series), Cancel/Restore, and the history ("Pat covered for Keith", needs-review tag, who,
  when, reason). Scheduler schedule rows link to it; "New session" modal offers only creatable
  program/location pairs. Admin board picker now requires a reason and saves via
  `schedule_add`/`schedule_remove`, with an "Open event" link for subs/time/cancel. Swap approval
  removes via `schedule_remove` (logged).
- Verified live 2026-10-12: as TEST COACH every function → 403 coach message (incl. blank
  reason, after 0021), direct inserts into `schedule_changes` and calling `schedule_log` denied;
  as admin the board add, Events-form trigger, and swap approval all logged as `reviewed`; as the
  test scheduler a UI sub on a Natick event worked (history shows "covered for", needs review),
  the out-of-scope AP event showed the red "Not allowed: you don't manage this event." toast
  on screen with the dialog left open, all five actions + blank-reason call on it → 403 with the
  event unchanged, create at AP/Franklin → 403, create at Natick → OK, mixed-scope series → 403
  with nothing changed, in-scope series → both dates moved, removing TEST COACH from a session
  they'd already confirmed → assignment gone, **entry kept**; back as TEST COACH the subbed-out
  session vanished from My Sessions and the confirmed entry remained pending. Not seen on screen:
  the sub (Aimee) has no login, so "sub sees it" is verified only as her assignment row existing.
- The "sub sees it" gap above was closed in R2c: real coaches (Aimee, Alex) were scrubbed from the
  test data via SQL and replaced with a second test login, **TEST COACH 2**
  (`schupp.14+coach@gmail.com`, roster initials TC2).

**R2c done (2026-10-12, `0022_schedule_review.sql`):**
- `schedule_mark_reviewed(ids)` and `schedule_reverse(id, reason)` — admin-only (anyone else gets
  403 "Not allowed: only an admin can review/reverse schedule changes."). Reverse applies the
  inverse as new admin-logged changes ("Reversed: …"), marks the original `reversed`, and
  **refuses rather than clobbering** if the schedule moved on since (sub/added coach no longer
  there, removed coach already back, time changed again — "Reverse the later change first",
  already cancelled/active). Reversing a `create` cancels the event (entries may point at it).
- **Payroll hold**: an entry is held while its event has any `needs_review` change. Computed in
  the shared `partitionPendingEntries(..., heldEventIds)` (new `held` bucket; `useHeldEventIds()`
  in `payrollFilters.ts`), so Payment Due and the Zoho export agree. Payment Due shows a "held for
  schedule review" warning listing them; "Mark all paid" also filters held events server-side
  (keeping `event_id IS NULL` off-calendar entries eligible); `paid_through_date` won't advance
  while held entries in the range are unpaid. Out-of-range/pre-cutover entries keep their buckets.
- Reconciliation → **"Schedule changes to review"** card (`ScheduleChangesCard.tsx`): grouped by
  event, Mark reviewed / Reverse (reason required) per change, Mark all reviewed per event, and the
  event's entries with flags: taken off the session after logging (kept; edit/delete in Timesheet
  Entries), already paid (no clawback), recorded hours ≠ session's current worth after a time
  change (pending → one-click "Update to N hrs" via `resolveEventHours`; paid → no clawback),
  cancelled-with-hours (decision deferred to R6).
- Verified live 2026-10-12: as the scheduler, a sub TEST COACH → TEST COACH 2 and a time change on
  the Oct 9 session (whose entry was already confirmed); review/reverse → 403. As TEST COACH 2
  (on the deployed site) the session appeared under Upcoming immediately; as TEST COACH it was
  gone while the Oct 9 entry stayed pending. As admin: Payment Due (Oct 7–12) listed the Oct 9
  entry as held and excluded it, Zoho excluded it; the queue showed both flags; "Update to 1.50
  hrs" set the entry to 1.50 (5:00–6:30); reversing the TEST COACH 2 sub restored TEST COACH
  (logged as admin remove+add, original marked reversed); reversing a time change after a newer
  admin change showed "Can't reverse: the time was changed again since…" on screen; "Mark all
  reviewed" released the entry into Payment Due (TEST COACH 1.50 hrs, "No rate" — no Town
  Session rate on file) and into Zoho's missing-rate list.
- 23 unit tests (`npm test`), incl. 4 for the hold.
- Test data (TEST SCHEDULER, TEST COACH 2, "R2A/R2B TEST" events and everything on them) was
  removed at the end of R2 — see below.

**R2d done (2026-10-13, no migration):**
- Swap approval (Reconciliation → Swap requests → "Approve…") opens a dialog with an optional
  replacement coach. With one, approval runs `schedule_sub` (replacement assigned, marked
  `covering_for_coach_id` = requester, one logged admin change, already reviewed); without one,
  the plain logged `schedule_remove` from R2b and the session is left unfilled.
- Source tagging (`sprocket`/`bulk`/`manual`/`legacy`) and the revised Sprocket re-import policy
  were already done in R2b; the importer upgrade that *uses* them is still blocked on Sprocket's
  bulk-import template.
- Verified live: an admin-filed swap request for TEST COACH on a Natick test session, approved
  with TEST COACH 2 as replacement → request approved, TEST COACH 2 assigned covering for TEST
  COACH, history row "sub — Swap request approved: …" (admin, reviewed).
- Found while checking test data: TEST COACH carried a $100/hr Camp-Full Day rate (from earlier
  testing), which would have made its two July Camp-Full Day test entries payable ($600 each) if
  ever marked "Still owed". The end-of-R2 cleanup deletes all TEST COACH rates and deactivates
  TEST COACH (kept as Justin's standing test login — sign-in ignores `is_active`; see the open
  question above), and deletes TEST COACH 2, the test scheduler, and all "R2A/R2B TEST" data.

**R2 closed (2026-10-13).** Cleanup SQL run by Justin; verification query showed 0 test events, 0
`schedule_changes` rows, 0 test-coach assignments/rates/1v1 rates, 0 schedulers, and 7 remaining
TEST COACH entries (its July pre-cutover test entries — to be marked "Paid in Sheets" on Payment
Due). TEST COACH is now `is_active = false` with no rates (still signs in, since
`current_coach_id()` ignores `is_active`). The `+scheduler`/`+coach` Auth users are deleted by
hand in Authentication → Users. The two Natick locations added during R2a (Bennett-Hemenway,
Sargent 9v9) are real data and were kept.

### Done: R3 paid-time rules + inactive-coach lockout (2026-10-13, `0023_paid_time.sql`)

- **Paid start = scheduled start − N minutes; paid end = scheduled end.** N = the event's
  `paid_early_minutes` override, else the program's `paid_early_minutes`, else 0; ignored for
  Camp/Nurse fixed-hours programs. Stored as minutes, not a clock time, so a schedule time change
  carries the paid window along. "Annual Program" (the only AP-named program) = 15; every other
  program 0. Editable on the Programs screen (program rule) and Edit Event (per-event override,
  blank = use the program's).
- `src/utils/hours.ts`: `paidWindow()` / `paidEarlyMinutes()`; `resolveEventHours()` now takes the
  **program record**, not its name, so a call site can't silently drop the offset (all 5 call
  sites — log/confirm, correction, claim approval, review-queue stale check — were caught by the
  type check). **Entries now record the paid window** (e.g. 17:15–18:30 for a 5:30 AP session) so
  start/end agree with hours. Coach sees "Paid 5:15 PM – 6:30 PM (includes 15 min before the
  start)". Correction proposals default to the paid window. Existing entries were not recomputed.
- **Sprocket import:** `ArrivalTime` is filled on 233/239 rows of the July export (5 min before
  camps, 10–15 before AP practices), so it is **not** a game signal by itself. The parser sets
  the event override (start − arrival) **only on rows with `ClubEventType = 'Game'`**
  (`gameWarmupMinutes()`); AP's 15 comes from the program rule, not ArrivalTime (some AP rows say
  10). **Unconfirmed:** no export in hand contains a game, so the exact `ClubEventType` value for
  games still needs checking against a fall export.
- **Bulk import:** optional `Arrival Time` column (HH:mm, must be before Start Time; otherwise the
  row is rejected with a message).
- **Inactive coaches** (Justin, 2026-10-13): `coach_is_active()` added to the coach
  insert/update policies on `timesheet_entries` and `payment_claims` and the insert policy on
  `swap_requests`. They can still sign in, read their history, and delete their own pending
  entries (not asked to block). UI: `isInactiveCoach()` in authProvider → banner in the coach
  layout, and Log a Session shows a notice instead of the form.
- Tests: 37 (`npm test`) — paid-time cases, Sprocket game detection incl. a check against the real
  July export (no practice row gets warm-up), bulk Arrival Time parsing.
- Verified live: as inactive TEST COACH, inserts into entries/claims/swaps → 403, history still
  readable, banner + notice shown. As admin: Programs shows AP 15; a 30-min warm-up saved through
  Edit Event (no stray `schedule_changes` rows). As (temporarily reactivated) TEST COACH, Confirm
  hours on three Oct 12 test sessions: AP 5:30–6:30 → **1.25** (entry 17:15–18:30), game 10:00–11:00
  with 30-min warm-up → **1.50** (09:30–11:00), Town Session practice 5:00–6:00 → **1.00**. Needed a
  temporary Oct 5–18 pay period (the table is empty — see the go-live list).

### Done: R8 minimal — paid rate/amount saved at payment (2026-10-13, `0024_paid_amounts.sql`)

- `timesheet_entries` gained `paid_rate` (hourly; null for flat/1v1), `paid_amount`, and
  `paid_rate_basis` (`exact` / `coaching_fallback` / `flat` / `one_v_one` / `manual`). Entries paid
  before this have none of them and show **"Not recorded"** — never a recomputed guess.
- **Database rule** (`require_paid_amount` trigger): an entry can't become `paid` without
  `paid_amount`, except `cutover_resolution = 'paid_in_sheets'`. Legacy paid rows without an
  amount aren't touched, but an amount, once recorded, can't be removed.
- **`mark_entries_paid(rows, paid_date, range_start, range_end)`** — admin-only, all-or-nothing:
  every row must still be pending, inside the range, not held for schedule review, and carry an
  amount, else nothing changes and the count is reported. Payment Due's "Mark all paid" is the
  only caller; it sends each entry's rate/amount/basis from `computeAmount`, i.e. exactly the
  numbers on screen.
- `computeAmount` (`src/utility/payroll.ts`) now also returns `rate` and `basis`; an entry with no
  hours and no flat amount is now **missing** (blocks payment) rather than a silent $0.
- Payment Due: orange **"Coaching rate"** tag wherever the fallback applies (pending and paid);
  Paid history shows saved amounts only. Coach Paid history shows **rate and amount** (Justin:
  coaches see both on their own paid entries). Admin **Edit Entry**: Status = Paid reveals Paid
  rate / Paid amount, pre-filled from the lookup (and today's paid date if empty); amount always
  required, rate only for hourly entries; changing the amount saves basis `manual` ("Set by
  admin"); Paid in Sheets entries need neither.
- **Bug fixed in passing:** Edit Entry's inline `queryOptions.select` was re-run every render,
  which made Refine reset the form — so any edit was wiped the moment something re-rendered it
  (here, Status → Paid snapped back to Pending). Hoisted to a module-level `toFormValues`.
  The same inline-`select` pattern in the Events, Pay Periods, and Settings edit screens was
  hoisted the same way on 2026-10-13 (verified: Events and Settings load their values and keep an
  edit across re-renders). **Rule going forward: never pass an inline `queryOptions.select` to
  Refine's `useForm`.**
- **Known gap (rest of R8):** the Zoho export still prices pending entries from current rates at
  export time; if a rate changes between export and "Mark all paid" they can differ. Rate
  effective dates and dollar adjustments are also still to do.
- Tests: 42 (`npm test`), incl. 5 for `computeAmount` basis/rate/rounding.
- Verified live 2026-10-13 (admin, temporary TEST COACH rates Town $60 / Coaching $40): a direct
  "set paid" with no amount → refused; `mark_entries_paid` with one out-of-range row → refused,
  nothing changed; Payment Due showed Futsal $40 with the "Coaching rate" tag; Mark all paid saved
  Town 1.5h → $90 `exact`, Futsal 1h → $40 `coaching_fallback`, Reimbursement → $25 `flat`; raising
  the Town rate to $70 left Paid history at $90; Edit Entry pre-filled $70 / $140 for a 2h entry,
  and overriding to $130 saved basis `manual`. Test entries/rates deleted, paid-through reset to
  Oct 6. **Not seen on screen:** the coach Paid history columns (TEST COACH had no paid entries
  left to show).

### Done: R4 — entry flags and admin↔coach questions (2026-10-14, `0025_entry_flags.sql`)

- **`timesheet_entries.admin_flag`** (`hold` / `canceled` / `not_next_step`) + `admin_flag_reason`
  + `admin_flagged_at` — a separate column rather than new `status` values, because `status`
  ('pending'/'paid') is what ~16 RLS policies and most screens key off. **Payable = pending AND no
  flag.** Admin-only (trigger `protect_admin_flag` reverts a non-admin's write).
- Coaches can't edit or delete a flagged entry (Justin: reply only) — added `admin_flag is null`
  to the coach update/delete policies.
- **`entry_messages`**: append-only thread (admin reads all, coach reads own entries', no direct
  writes). Functions: `hold_entry(entry, question)` (question required, sets hold + posts it),
  `flag_entry(entry, 'canceled'|'not_next_step', reason)` (reason required — the coach sees it),
  `clear_entry_flag(entry, note?)` (release; optional note posted), `admin_entry_message`,
  `coach_reply_entry` (own entry, only while on hold). Only pending entries can be flagged.
  `mark_entries_paid` also refuses flagged entries.
- Shared partition: new `onHold` (in-range holds) and `excluded` (canceled/not NS, any date — never
  counted as owed) buckets; held entries block paid-through from advancing. Payment Due: "On hold"
  card (thread, "Awaiting coach"/"Coach replied", reply, Release, Edit entry) and a collapsed
  "Excluded" list. Zoho export skips flagged entries. Timesheet Entries list: flag tag + Hold… /
  Canceled… / Not NS… / Release per row (`EntryFlagActions`). Coach My Sessions: "Questions from
  Next Step" card with the thread and a reply box; flagged entries show "On hold" or "Not paid:
  canceled/not next step — reason" in place of Edit/Delete (Justin: coaches see the reason).
- `useEntryAction()` alongside `useScheduleAction()` (same always-show-the-error contract).
- Tests: 45 (`npm test`), incl. 3 for the flag buckets.
- Verified live 2026-10-13/14: hold without a question, double hold, and canceled without a reason
  → refused with clear messages; Mark all paid on a canceled entry → refused; Payment Due totals
  empty with all three flagged, "On hold (1) … Awaiting coach" and "Excluded (2)"; Zoho had none of
  them; Clear flag / Not NS… dialogs worked from the Entries list. As (temporarily reactivated)
  TEST COACH: the question card showed and a reply was sent; canceled/not-NS showed their reasons
  with no Edit/Delete; direct edit/delete of flagged entries matched 0 rows; clearing a flag or
  posting as admin → 403; replying on a non-held entry → refused; writing `entry_messages`
  directly → permission denied. Back as admin: "Coach replied", Release (with note) moved the
  entry into the Payment Due totals. Test entries deleted, TEST COACH re-deactivated.

### Done: R7 — weekly-rate coaches (2026-10-14, `0026_weekly_rates.sql`)

Decisions (Justin, 2026-10-14): a weekly rate covers either **all of a coach's work or one
program** (chosen per rate; anything not covered stays hourly); a week is paid **in full by
default, amount editable when paying** (a changed amount needs a note); **only weeks with logged
sessions appear as owed**; Prince's weeks start Saturday, Hayley's Monday (`week_start_dow`).

- `weekly_rates` (coach, program or null = all work, `weekly_amount`, `week_start_dow` 0=Sun…6=Sat,
  `effective_from`/`effective_to`) — admin screen `/weekly-rates`. `weekly_payments` (one row per
  paid coach-week: amount, `standard_amount`, note, paid date; unique per rate+week) holds the
  money. Paying a week marks its sessions `paid` with `paid_rate_basis = 'weekly'`, `paid_amount =
  0`, and `weekly_payment_id` — the money is on the week, not split across sessions, which keeps
  0024's "paid always carries an amount" rule honest. Coaches can read their own weekly payments.
- `pay_weekly(rate, week_start, amount, note, entry_ids, paid_date)` — admin-only, all-or-nothing:
  week_start must be the rate's start day, the rate must be in effect, a non-standard amount needs
  a note, a week can't be paid twice; also used to **pay in advance** (no entries).
  `attach_weekly_entries(payment, entry_ids)` links sessions logged after their week was paid.
  Neither `weekly_payments` nor `weekly_rates`-with-payments can be deleted through the API.
- `src/utility/weeklyPay.ts`: `weekStartFor`, `weeklyRateFor` (program rate beats all-work rate;
  effective dates respected), `splitWeekly` (hourly vs one line per coach-week). Used by Payment
  Due and the Zoho export so they agree.
- Payment Due: covered sessions leave the hourly table; **"Weekly pay"** card — one line per
  coach-week, Pay week… (amount pre-filled, note required if changed), Attach N new sessions for
  a week already paid, "Pay a week in advance…"; Paid history lists paid weeks. Zoho export:
  each unpaid week exported at the weekly amount. Coach Paid history: "Weekly pay: $X for M/D–M/D"
  instead of $0.
- **Fixed in passing:** "Mark all paid"/weekly pay advanced `paid_through_date` to the selected
  range's end even when that was in the future (seen live: paid through jumped to Oct 20 on Oct
  14). Now capped at today.
- Tests: 52 (`npm test`), incl. the doc's case — Prince's Sat 9/19–Fri 9/25 sessions group into one
  $1,100 line — plus Sat–Fri/Mon–Sun boundaries, effective dates, program-vs-all-work precedence.
- Verified live 2026-10-14 (test rate for TEST COACH: $1,100, all work, Saturday weeks, from
  10/1): three sessions in Sat 10/10–Fri 10/16 left the hourly table and showed as one "$1100.00"
  week line; Zoho showed TEST COACH 3 entries $1100.00; wrong start day, changed amount without a
  note, and a week before the rate began were each refused with nothing changed; Pay week (amount
  pre-filled 1100) created the payment and marked the 3 sessions paid $0 `weekly`, linked; paying
  10/17–10/23 in advance worked, paying it again → "This week has already been paid."; a session
  logged afterward showed "Attach 1 new session(s)" and attached; Paid history listed both weeks.
  **Not seen on screen:** the coach's "Weekly pay" line in My Sessions, and the paid-through cap
  (logic changed after the run that exposed it). Test sessions deleted and paid-through reset in
  the app; the 2 test `weekly_payments` + the test rate were removed by SQL (no API delete path).

### Done: R8 (rest), R6, R5, R9 code (2026-10-14, `0027_rate_history_adjustments.sql`, `0028_cancellations.sql`)

Built in one pass at Justin's request ("get as far as you can before needing me"); decisions made
along the way are marked **(decision)** — Justin can revisit any of them.

**R8 rest — rate history + adjustments (0027):**
- `rates.effective_from` / `effective_to` (null = since the beginning / ongoing; existing rates
  unchanged). The one-rate-per-coach+program unique constraint was dropped; a trigger
  (`rates_no_overlap`) refuses two **active** rates for the same coach+program covering the same
  day. `change_rate(rate, new_rate, from)` closes the current row the day before and starts a new
  one — Rates list → "Change rate…". Editing an amount in place still works but warns
  **(decision)**.
- `computeAmount` now takes a date-aware `RateLookup` (`buildRateLookup` in `payroll.ts`); every
  entry is priced at the rate in effect on its own `entry_date`. Paid entries never change (0024).
- **Adjustments:** an admin-only "Adjustment" program; Payment Due → "Add adjustment…" inserts a
  pending flat-amount entry with a required reason, so it pays (basis `flat`) and exports like any
  flat amount. **Positive only** (no clawbacks) **(decision)**.

**R6 — cancellations (0028):**
- `events.cancellation_timing` (`in_advance` / `same_day` / `after_arrival`).
  `schedule_set_cancelled` gained an optional `p_timing` (old 3-arg calls still resolve); the event
  page asks for timing when cancelling one session.
- `schedule_cancel_day(date, program_ids|null, reason, timing)`: admins cancel every matching
  session; **schedulers only the sessions they manage** (logged → review queue) **(decision)**;
  timing required; refuses if nothing matched. "Cancel a day…" on the Schedule Board and the
  scheduler Schedule page.
- Entries on a cancelled session aren't paid by default: new partition bucket
  `onCanceledSession`; Payment Due card "Entries on canceled sessions" (Pay anyway… / Hold /
  Canceled / Not NS); `approve_canceled_event_pay(entry, reason)` sets
  `timesheet_entries.canceled_event_pay_approved` (admin-only via `protect_admin_flag`) and posts
  the reason to the entry thread; `mark_entries_paid` and the Zoho export refuse/skip unapproved
  ones. Coaches see cancelled upcoming sessions in My Sessions labelled with the timing (no
  actions) instead of the session vanishing.

**R5 — double-pay flag (no migration):** `findDoublePay` (`src/utility/doublePay.ts`) flags a
session when a covering coach and the coach they covered for both logged (from
`covering_for_coach_id` or the sub history — reversed subs ignored), when more coaches logged than
were scheduled, or when an approved unassigned claim sits next to a scheduled coach's entry.
Canceled/Not-NS entries are ignored. `useDoublePayFlags()` (120-day lookback **(decision)**) feeds
Reconciliation → "Possible double pay" (Hold/Canceled per entry) and a red warning on Payment Due
while any flagged session is unpaid. Flags only; never blocks payment by itself.

**R9 — AP attendance from Luis (code part):** scheduler Schedule list → "+ Assign" on each session
(multi-coach, one logged `schedule_add` each); review queue → "Mark all reviewed" for routine
batches (a weekly AP roster otherwise means one review per session, and each unreviewed change
holds that session's pay). **Still to do (setup, not code):** Luis's Auth user + a scheduler row
with an "Annual Program" rule — **on hold:** Justin is doing AP scheduling himself for now (as an
admin; admin changes are never queued). **Routine adds (`0029_routine_scheduler_adds.sql`,
Justin 2026-10-14):** a scheduler's `schedule_add` to a session dated after today (Eastern), not
cancelled, whose current coaches were all put there by routine adds, is logged with
`schedule_changes.routine = true` and `reviewed` — no review, no pay hold; the event history tags
it "Routine (no review needed)". Subs, removals, time/cancel changes, adding to a session someone
else staffed, and anything today or earlier still need review. Event creation with coaches still
goes to review (not asked). Self-check: `supabase/checks/0029_routine_adds_check.sql` (runs as a
pretend scheduler and rolls itself back).

**Bug found and fixed (pre-existing):** Refine's supabase provider turns `{ operator: 'nnull',
value: true }` into `IS TRUE`, which errors on a uuid column — so the query silently returned
nothing. That pattern was in `log-session.tsx`'s Band A "exclude events you were already paid
for" query **since Phase 6**, i.e. a coach could re-log a session they'd been paid for. Fixed there
and in the new double-pay hook by passing `value: null`. **Rule: for `nnull`/`null` filters,
always pass `value: null`.**

- Tests: 63 (`npm test`): rate-history pricing (the doc's Pat $50 → $60 from 10/1), canceled-session
  bucket, 7 double-pay cases (incl. the Pat/Keith and Norley/Bryce patterns).
- Verified live 2026-10-14: change_rate split $50/$60 at 10/10 and priced 10/8 at $50, 10/12 at $60;
  overlapping and ended-rate changes refused; $107.50 adjustment in Payment Due and Zoho; cancel-day
  without timing refused, then cancelled 1 test session (same_day), again → "no active sessions";
  Mark all paid on its entry refused; Pay anyway (with reason) released it and posted the reason;
  "Possible double pay (1 open)" with both reasons and Payment Due's "1 session may be double-paid";
  Zoho $337.50 for the test coach; Rates list showed the dated rows; Cancel-a-day and single-cancel
  timing dialogs rendered; as TEST COACH, a cancelled upcoming session showed "Cancelled in advance"
  with no actions beside a normal active one. Test data removed by SQL afterward.
