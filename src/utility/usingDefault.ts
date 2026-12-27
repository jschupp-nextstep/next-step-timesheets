import { computeAmount, type DefaultRate, type RateBook } from './payroll'
import { weeklyRateFor, type WeeklyRate } from './weeklyPay'

// The "Using the default" list: coach + program pairs with work coming up or
// not yet paid, and no rate of their own on that date.

export type WorkItem = {
  kind: 'upcoming' | 'unpaid'
  id: string
  coach_id: string
  coachName: string
  program_id: string
  programName: string
  entry_mode: string
  location_id: string | null
  event_id: string | null
  date: string
  flat_amount: number | null
  // Upcoming sessions have no hours yet; anything non-null does.
  hours: number | null
}

export type UsingDefaultRow = {
  key: string
  coachId: string
  coachName: string
  programId: string
  programName: string
  upcoming: number
  unpaid: number
  // Earliest of those sessions: where a new rate would have to start.
  firstDate: string
  // What they'd be paid from on that date; null = no rate at all.
  defaultRate: DefaultRate | null
}

export function findUsingDefault(items: WorkItem[], book: RateBook, weeklyRates: WeeklyRate[]): UsingDefaultRow[] {
  const logged = new Set(items.filter((i) => i.kind === 'unpaid' && i.event_id).map((i) => `${i.coach_id}|${i.event_id}`))
  const rows = new Map<string, UsingDefaultRow>()
  for (const item of [...items].sort((a, b) => a.date.localeCompare(b.date))) {
    // Today's session, already logged: count it once, as unpaid.
    if (item.kind === 'upcoming' && logged.has(`${item.coach_id}|${item.event_id}`)) continue
    const entry = { ...item, entry_date: item.date }
    if (weeklyRateFor(entry, weeklyRates)) continue
    // The same rule that prices Payment Due. 1v1 and flat amounts never get
    // as far as an hourly rate, so they drop out here.
    const result = computeAmount({ ...entry, programs: { entry_mode: item.entry_mode } }, book, new Map())
    if (result.basis !== 'default' && result.missing !== 'rate') continue
    const key = `${item.coach_id}|${item.program_id}`
    const row = rows.get(key) ?? {
      key,
      coachId: item.coach_id,
      coachName: item.coachName,
      programId: item.program_id,
      programName: item.programName,
      upcoming: 0,
      unpaid: 0,
      firstDate: item.date,
      defaultRate: result.defaultRate ?? null,
    }
    row[item.kind] += 1
    rows.set(key, row)
  }
  return [...rows.values()].sort((a, b) => a.coachName.localeCompare(b.coachName) || a.programName.localeCompare(b.programName))
}
