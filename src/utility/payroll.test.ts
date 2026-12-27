import { describe, expect, it } from 'vitest'

import { buildRateBook, computeAmount, describeDefault, type OneVOneRateRow, type RateProgram, type RateRow } from './payroll'

const programs: RateProgram[] = [
  { id: 'town', name: 'Town Session', code: 'TS', entry_mode: 'session' },
  { id: 'futsal', name: 'Futsal', code: 'FUT', entry_mode: 'session' },
  { id: 'ap', name: 'Annual Program', code: 'AP', entry_mode: 'session' },
  { id: 'office', name: 'Office Hours', code: 'OH', entry_mode: 'direct_time' },
  { id: 'def', name: 'Default rate', code: 'COACH', entry_mode: 'backend_only' },
  { id: 'stipend', name: 'Stipend', code: 'STI', entry_mode: 'admin_only' },
  { id: 'adj', name: 'Adjustment', code: 'ADJ', entry_mode: 'admin_only' },
  { id: 'reimb', name: 'Reimbursement', code: 'REIMB', entry_mode: 'reimbursement' },
  { id: '1v1', name: '1v1 / Private Training', code: 'PT', entry_mode: 'direct_flat' },
]
const book = (rates: Omit<RateRow, 'coach_id'>[], list = programs) => buildRateBook(rates.map((r) => ({ coach_id: 'pat', ...r })), list)
const oneVOne = new Map<string, OneVOneRateRow>([['pat', { coach_id: 'pat', session_fee: 75 }]])
const entry = (overrides: Partial<Parameters<typeof computeAmount>[0]> = {}) => ({
  id: 'e',
  coach_id: 'pat',
  program_id: 'town',
  entry_date: '2026-10-12',
  hours: 2,
  flat_amount: null,
  programs: { entry_mode: 'session' },
  ...overrides,
})
const pay = (rates: Omit<RateRow, 'coach_id'>[], overrides = {}) => computeAmount(entry(overrides), book(rates), oneVOne)

describe('computeAmount: which rate an hourly entry gets', () => {
  it('a. the program rate wins over a default and over a lower rate', () => {
    expect(
      pay([
        { program_id: 'town', hourly_rate: 60 },
        { program_id: 'def', hourly_rate: 25 },
        { program_id: 'office', hourly_rate: 18 },
      ]),
    ).toEqual({ amount: 120, missingRate: false, rate: 60, basis: 'exact' })
  })

  it('a. a $0 program rate pays $0 (Kevin, Futsal), not the default', () => {
    expect(
      pay([{ program_id: 'futsal', hourly_rate: 0 }, { program_id: 'def', hourly_rate: 50 }], { program_id: 'futsal' }),
    ).toEqual({ amount: 0, missingRate: false, rate: 0, basis: 'exact' })
  })

  it('b. a default set by an admin beats the lowest rate', () => {
    const r = pay([{ program_id: 'def', hourly_rate: 40 }, { program_id: 'ap', hourly_rate: 30 }])
    expect(r).toEqual({ amount: 80, missingRate: false, rate: 40, basis: 'default', defaultRate: { rate: 40, kind: 'set' } })
    expect(describeDefault(r.defaultRate!)).toBe('$40 (set by you)')
  })

  it('c. otherwise the lowest rate, saying which program it came from', () => {
    const r = pay([{ program_id: 'ap', hourly_rate: 30 }, { program_id: 'futsal', hourly_rate: 45 }])
    expect(r).toMatchObject({ amount: 60, rate: 30, basis: 'default', defaultRate: { kind: 'lowest', programName: 'Annual Program' } })
    expect(describeDefault(r.defaultRate!)).toBe('$30 (lowest rate, from Annual Program)')
  })

  it('c. the lowest skips $0 rates and inactive rates', () => {
    expect(
      pay([
        { program_id: 'futsal', hourly_rate: 0 },
        { program_id: 'office', hourly_rate: 18, is_active: false },
        { program_id: 'ap', hourly_rate: 30 },
      ]),
    ).toMatchObject({ rate: 30, defaultRate: { programName: 'Annual Program' } })
  })

  it('c. the lowest only counts rates in effect on the session date', () => {
    const rates = [
      { program_id: 'office', hourly_rate: 18, effective_to: '2026-09-30' },
      { program_id: 'futsal', hourly_rate: 20, effective_from: '2026-11-01' },
      { program_id: 'ap', hourly_rate: 30 },
    ]
    expect(pay(rates, { entry_date: '2026-09-30' }).rate).toBe(18)
    expect(pay(rates, { entry_date: '2026-10-12' }).rate).toBe(30)
    expect(pay(rates, { entry_date: '2026-11-01' }).rate).toBe(20)
  })

  it('c. an ended or inactive default no longer applies', () => {
    const ap = { program_id: 'ap', hourly_rate: 30 }
    expect(pay([ap, { program_id: 'def', hourly_rate: 40, effective_to: '2026-10-11' }]).rate).toBe(30)
    expect(pay([ap, { program_id: 'def', hourly_rate: 40, is_active: false }]).rate).toBe(30)
  })

  it('c. stipend, adjustment, reimbursement and 1v1 rates never count as the lowest', () => {
    const others = ['stipend', 'adj', 'reimb', '1v1'].map((program_id) => ({ program_id, hourly_rate: 5 }))
    expect(pay([...others, { program_id: 'ap', hourly_rate: 30 }]).rate).toBe(30)
    expect(pay(others)).toMatchObject({ missingRate: true, missing: 'rate' })
  })

  it('d. a coach with no rates, or only $0 ones, is missing -- never a silent $0', () => {
    expect(pay([])).toEqual({ amount: 0, missingRate: true, rate: null, basis: null, missing: 'rate' })
    expect(pay([{ program_id: 'futsal', hourly_rate: 0 }])).toMatchObject({ missingRate: true, missing: 'rate' })
    expect(computeAmount(entry({ coach_id: 'someone else' }), book([{ program_id: 'ap', hourly_rate: 30 }]), oneVOne).missingRate).toBe(true)
  })

  it('finds the default by code, whatever the program is called', () => {
    const renamed = programs.map((p) => (p.id === 'def' ? { ...p, name: 'Coaching' } : p))
    expect(computeAmount(entry(), book([{ program_id: 'def', hourly_rate: 40 }], renamed), oneVOne).defaultRate).toEqual({ rate: 40, kind: 'set' })
  })

  it("doesn't guess a default before the programs have loaded", () => {
    expect(computeAmount(entry(), book([{ program_id: 'def', hourly_rate: 40 }], []), oneVOne).missingRate).toBe(true)
  })
})

describe('computeAmount: everything else', () => {
  it('pays flat amounts and 1v1 fees with no hourly rate', () => {
    expect(pay([], { flat_amount: 107.5 })).toEqual({ amount: 107.5, missingRate: false, rate: null, basis: 'flat' })
    expect(pay([], { programs: { entry_mode: 'direct_flat' } })).toEqual({ amount: 75, missingRate: false, rate: null, basis: 'one_v_one' })
  })

  it('a missing 1v1 fee or missing hours is not filled from a default', () => {
    const rates = [{ program_id: 'def', hourly_rate: 40 }]
    expect(pay(rates, { coach_id: 'x', programs: { entry_mode: 'direct_flat' } })).toMatchObject({ missingRate: true, missing: 'one_v_one' })
    expect(pay(rates, { hours: null })).toMatchObject({ missingRate: true, missing: 'hours' })
  })

  it('rounds to cents', () => {
    expect(pay([{ program_id: 'town', hourly_rate: 60 }], { hours: 1.333 }).amount).toBe(79.98)
  })

  it('prices each entry at the rate in effect on its own date (R8)', () => {
    const history = [
      { program_id: 'town', hourly_rate: 50, effective_to: '2026-09-30' },
      { program_id: 'town', hourly_rate: 60, effective_from: '2026-10-01' },
    ]
    expect(pay(history, { entry_date: '2026-09-30' })).toMatchObject({ amount: 100, rate: 50 })
    expect(pay(history, { entry_date: '2026-10-01' })).toMatchObject({ amount: 120, rate: 60 })
  })
})
