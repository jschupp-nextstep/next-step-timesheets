// Shared between Payment Due, the Zoho export, and the admin Edit Entry form
// -- all need "what does this entry actually cost," and it must be exactly
// the same calculation everywhere, since Payment Due is what an admin reviews
// before trusting the export's totals, and (R8) what gets saved on the entry
// when it's marked paid.

export type PayrollEntry = {
  id: string
  coach_id: string
  program_id: string
  // The rate in effect on this date is the one that applies (R8, 0027).
  entry_date: string
  hours: number | null
  flat_amount: number | null
  programs: { entry_mode: string } | null
}

export type RateRow = {
  coach_id: string
  program_id: string
  hourly_rate: number
  // R8 (0027_rate_history.sql): a rate applies from effective_from (null =
  // since the beginning) through effective_to (null = ongoing). A rate change
  // closes the old row and starts a new one, so earlier entries keep the
  // rate that applied when they happened.
  effective_from?: string | null
  effective_to?: string | null
  is_active?: boolean
}

// (coachId, programId, date) -> the rate in effect that day, if any.
export type RateLookup = (coachId: string, programId: string, date: string) => RateRow | undefined

export function buildRateLookup(rates: RateRow[]): RateLookup {
  const byKey = new Map<string, RateRow[]>()
  for (const r of rates) {
    if (r.is_active === false) continue
    const key = `${r.coach_id}|${r.program_id}`
    byKey.set(key, [...(byKey.get(key) ?? []), r])
  }
  return (coachId, programId, date) =>
    byKey
      .get(`${coachId}|${programId}`)
      ?.find((r) => (!r.effective_from || r.effective_from <= date) && (!r.effective_to || date <= r.effective_to))
}

export type RateProgram = { id: string; name: string; code: string; entry_mode: string }

// The program that holds the default rate an admin sets for a coach. It was
// called "Coaching" until 0046. Found by code, never by name: names can be
// edited on the Programs screen.
export const DEFAULT_RATE_CODE = 'COACH'
export const isDefaultRateProgram = (p: { code?: string }) => p.code === DEFAULT_RATE_CODE

// Pay that isn't an hourly rate for work, so it never counts as a coach's
// lowest rate: 1v1 fees, reimbursements, stipends, adjustments.
const countsAsLowest = (p: RateProgram) =>
  !isDefaultRateProgram(p) &&
  p.entry_mode !== 'direct_flat' &&
  p.entry_mode !== 'reimbursement' &&
  p.code !== 'STI' &&
  p.code !== 'ADJ'

// What a coach is paid for a program with no rate of its own: the default an
// admin set, or else their lowest hourly rate (programName = where from).
export type DefaultRate = { rate: number; kind: 'set' } | { rate: number; kind: 'lowest'; programName: string }

export type RateBook = {
  rateFor: RateLookup
  lowestFor: (coachId: string, date: string) => DefaultRate | null
  defaultFor: (coachId: string, date: string) => DefaultRate | null
}

// A rate on a program missing from `programs` never counts toward a default,
// so nothing is priced from a half-loaded page.
export function buildRateBook(rates: RateRow[], programs: RateProgram[]): RateBook {
  const rateFor = buildRateLookup(rates)
  const setProgram = programs.find(isDefaultRateProgram)
  const candidates = programs.filter(countsAsLowest).sort((a, b) => a.name.localeCompare(b.name))
  const lowestFor = (coachId: string, date: string) => {
    let lowest: DefaultRate | null = null
    for (const p of candidates) {
      const rate = Number(rateFor(coachId, p.id, date)?.hourly_rate ?? 0)
      if (rate > 0 && (!lowest || rate < lowest.rate)) lowest = { rate, kind: 'lowest', programName: p.name }
    }
    return lowest
  }
  const defaultFor = (coachId: string, date: string): DefaultRate | null => {
    const set = setProgram && rateFor(coachId, setProgram.id, date)
    return set ? { rate: Number(set.hourly_rate), kind: 'set' } : lowestFor(coachId, date)
  }
  return { rateFor, lowestFor, defaultFor }
}

const dollars = (n: number) => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`

export const defaultSource = (d: DefaultRate) => (d.kind === 'set' ? 'set by you' : `lowest rate, from ${d.programName}`)
export const describeDefault = (d: DefaultRate) => `${dollars(d.rate)} (${defaultSource(d)})`

export type OneVOneRateRow = { coach_id: string; session_fee: number }

// How an amount was arrived at -- saved on the entry as paid_rate_basis
// (0024_paid_amounts.sql), so a default rate stays visible after payment.
// 'default' (0045): no rate for the program, so the coach's default was used.
// 'coaching_fallback' is what that was saved as before 0045.
// 'manual' is only ever set by an admin overriding on Edit Entry.
// 'weekly' (R7, 0026): paid as part of a weekly-rate week; the entry carries
// $0 and the money is on its weekly_payments row.
export type PaidRateBasis = 'exact' | 'default' | 'coaching_fallback' | 'flat' | 'one_v_one' | 'manual' | 'weekly'

export const isDefaultBasis = (basis: PaidRateBasis | null) => basis === 'default' || basis === 'coaching_fallback'

export type AmountResult = {
  amount: number
  missingRate: boolean
  // Hourly rate used; null for flat fees and 1v1 sessions.
  rate: number | null
  basis: PaidRateBasis | null
  // Which default was used (basis 'default' only).
  defaultRate?: DefaultRate
  // What's missing, when missingRate: an hourly rate, a 1v1 fee, or the
  // entry's own hours (a rate wouldn't help that one).
  missing?: 'rate' | 'one_v_one' | 'hours'
}

const cents = (n: number) => Math.round(n * 100) / 100

// The rate for the program ($0 counts: it was put there on purpose), else the
// coach's default (set by an admin, else their lowest rate that day), else
// missing -- never a silent $0.
export function computeAmount(entry: PayrollEntry, book: RateBook, oneVOneByCoach: Map<string, OneVOneRateRow>): AmountResult {
  if (entry.flat_amount != null) return { amount: entry.flat_amount, missingRate: false, rate: null, basis: 'flat' }

  if (entry.programs?.entry_mode === 'direct_flat') {
    const rate = oneVOneByCoach.get(entry.coach_id)
    if (rate) return { amount: rate.session_fee, missingRate: false, rate: null, basis: 'one_v_one' }
    return { amount: 0, missingRate: true, rate: null, basis: null, missing: 'one_v_one' }
  }

  if (entry.hours != null) {
    const exact = book.rateFor(entry.coach_id, entry.program_id, entry.entry_date)
    if (exact) {
      return { amount: cents(entry.hours * exact.hourly_rate), missingRate: false, rate: exact.hourly_rate, basis: 'exact' }
    }
    const defaultRate = book.defaultFor(entry.coach_id, entry.entry_date)
    if (defaultRate) {
      return { amount: cents(entry.hours * defaultRate.rate), missingRate: false, rate: defaultRate.rate, basis: 'default', defaultRate }
    }
    return { amount: 0, missingRate: true, rate: null, basis: null, missing: 'rate' }
  }

  // No hours and no flat amount: nothing to pay it from. Treated as missing
  // rather than a silent $0, so it can't be marked paid by accident.
  return { amount: 0, missingRate: true, rate: null, basis: null, missing: 'hours' }
}

export const PAID_RATE_BASIS_LABEL: Record<PaidRateBasis, string> = {
  exact: 'Program rate',
  default: 'Default rate',
  coaching_fallback: 'Default rate',
  flat: 'Flat amount',
  one_v_one: '1v1 session fee',
  manual: 'Set by admin',
  weekly: 'Weekly rate',
}
