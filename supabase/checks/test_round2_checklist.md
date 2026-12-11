# Round 2 test run: scheduling in the app → Sprocket

Covers what Round 1 (`test_run_setup.sql`) doesn't: making a series as a scheduler, sending it to
Sprocket, linking IDs, sending a change, catching an edit made in Sprocket, and deleting.
About 45 minutes. Do it before 1/1/2027 (the switch date must still be blank in Settings).

**Before you start**
- Run `supabase/checks/test_round2_setup.sql` in the SQL Editor (TEST SCHEDULER gets Futsal at
  Medway Middle School).
- Make sure the login `schupp.14+scheduler@gmail.com` exists (Authentication → Users). Use a
  second browser (or a private window) for it, so you can stay signed in as admin in the first.
- The test sessions are **private Club sessions at Medway Middle School on Mondays**, named
  `TEST R2 - futsal`, so parents don't see them and they don't sit beside the real Friday futsal.

Write down what you see in the "Result" column; anything that doesn't match, tell Code.

| # | Who | Do this | Expect | Result |
|---|---|---|---|---|
| 1 | Scheduler | Schedule → **New session**. Program **Futsal**, Location **Medway Middle School**, Type **Club**, Session name `TEST R2 - futsal`. Date = the next Monday. Repeat **Weekly**, On **Monday**, Until (last date) = three Mondays later. Skip dates: the 2nd Monday. Start 4:00 PM, End 5:00 PM. Coaches: TEST COACH. Tick **Private in Sprocket**. Reason: `Round 2 test`. | Preview lists **3 dates** (1st, 3rd, 4th Monday) and the skipped one. Save → 3 sessions on the Schedule list, each with TEST COACH. | |
| 2 | Admin | Reconciliation → Schedule changes to review → **Mark all reviewed** on the TEST R2 sessions. | They leave the list. | |
| 3 | Admin | **Export to Sprocket**: dates covering the 3 Mondays, **New and changed** → Check sessions. | **3 new rows** (one Club row per session), Notes `Coaches: TEST COACH`. Nothing under "Can't export yet". | |
| 4 | Admin | **Download CSV**. | File appears under Export files as **Waiting for upload**. Check sessions again → "left out: already in an export file". | |
| 5 | Admin | In Sprocket, import that CSV. Back in the app, **Mark uploaded**. | Sprocket shows 3 private events, Mondays 4:00–5:00 PM, at Medway. The file shows "3 new row(s) to link". | |
| 6 | Admin | In Sprocket, export the calendar covering those Mondays. In the app, **Link Sprocket IDs** → upload it → **Link 3 row(s)**. | 3 matched automatically; after linking, the file no longer shows rows to link. Upload the same file again → "already linked". | |
| 7 | Scheduler | Open the **1st** session → **Change time** to 4:30–5:30, reason `Round 2 test`. | Saved; shows "Needs review" in its history. | |
| 8 | Admin | Mark it reviewed. **Export to Sprocket** → Check sessions. | **1 changed row**, tagged start/end, Sprocket has 4:00 → will be 4:30. | |
| 9 | Admin | Download → import into Sprocket → **Mark uploaded**. | In Sprocket the 1st session is now 4:30–5:30 (same event, no duplicate). Check sessions again → nothing to send. | |
| 10 | Admin | **In Sprocket**, change the **3rd** session to 6:00–7:00 PM (this is the "someone edited Sprocket" case). Export Sprocket's calendar for those Mondays, upload it on **Import Calendar**. Decide in the Changed in Sprocket card only; **don't press Confirm import** (the file has real sessions too). | **Changed in Sprocket (1)**: the 3rd session, start/end, app 4:00 → Sprocket 6:00. Nothing else changes. | |
| 11 | Admin | Click **Keep the app's**. Then Export to Sprocket → Check sessions. | 1 changed row: Sprocket has 6:00 → will be 4:00. Download → import into Sprocket → Mark uploaded → Sprocket back at 4:00. | |
| 12 | Admin | In Sprocket, change the **4th** session to 6:00–7:00 PM again. Export, upload on Import Calendar, this time **Take Sprocket's** (confirm). Again, don't press Confirm import. | The app's 4th session moves to 6:00–7:00; its history says "Taken from Sprocket". Export → nothing to send for it. | |
| 13 | Coach (TEST COACH) | My Sessions. | All 3 sessions under Upcoming, with the 1st at 4:30 and the 4th at 6:00. **Don't Confirm hours** (a session with hours can't be deleted in step 14). | |
| 14 | Admin | Open each TEST R2 session → **Delete session**, reason `Round 2 cleanup`. Then Export to Sprocket → Check sessions. | 3 rows under **Deleted here**. Download → import into Sprocket → Mark uploaded → the 3 events are gone from Sprocket. | |
| 15 | Admin | Run `supabase/checks/test_round2_cleanup.sql`. | Every count 0. | |

**If something goes wrong partway:** stop, note the step, and tell Code. Don't delete test sessions
in Sprocket by hand unless step 14 can't be done — the app keeps track of them.
