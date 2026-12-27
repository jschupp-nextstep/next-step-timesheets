import { describe, expect, it } from 'vitest'

import { buildRateBook, type RateProgram, type RateRow } from './payroll'
import { findUsingDefault, type WorkItem } from './usingDefault'
import type { WeeklyRate } from './weeklyPay'

const programs: RateProgram[] = [
  { id: 'town', name: 'Town Session', code: 'TS', entry_mode: 'session' },
  { id: 'ap', name: 'Annual Program', code: 'AP', entry_mode: 'session' },
  { id: 'def', name: 'Default rate', code: 'COACH', entry_mode: 'backend_only' },
]
const item = (o: Partial<WorkItem> = {}): WorkItem => ({
  kind: 'upcoming',
  id: 'x',
  coach_id: 'pat',
  coachName: 'Pat',
  program_id: 'town',
  programName: 'Town Session',
  entry_mode: 'session',
  location_id: 'natick',
  event_id: 'e1',
  date: '2027-01-09',
  flat_amount: null,
  hours: 1,
  ...o,
})
const list = (items: WorkItem[], rates: RateRow[] = [], weekly: WeeklyRate[] = []) => findUsingDefault(items, buildRateBook(rates, programs), weekly)
const ap = { coach_id: 'pat', program_id: 'ap', hourly_rate: 30 }

describe('findUsingDefault', () => {
  it('is one row per coach and program, with counts and the earliest date', () => {
    expect(
      list([item({ date: '2027-01-16', event_id: 'e2' }), item({ kind: 'unpaid', event_id: 'e0', date: '2027-01-02' }), item()], [ap]),
    ).toEqual([
      expect.objectContaining({
        coachName: 'Pat',
        programName: 'Town Session',
        upcoming: 2,
        unpaid: 1,
        firstDate: '2027-01-02',
        defaultRate: { rate: 30, kind: 'lowest', programName: 'Annual Program' },
      }),
    ])
  })

  it('includes a coach with no rate at all', () => {
    expect(list([item()])).toEqual([expect.objectContaining({ defaultRate: null })])
  })

  it('leaves out a program with its own rate, $0 included', () => {
    expect(list([item()], [ap, { coach_id: 'pat', program_id: 'town', hourly_rate: 0 }])).toEqual([])
  })

  it('still lists sessions before the program rate starts', () => {
    const later = { coach_id: 'pat', program_id: 'town', hourly_rate: 40, effective_from: '2027-01-10' }
    expect(list([item(), item({ event_id: 'e2', date: '2027-01-16' })], [ap, later])).toEqual([expect.objectContaining({ upcoming: 1 })])
  })

  it('leaves out sessions a weekly rate covers, and only those', () => {
    const weekly: WeeklyRate = {
      id: 'w',
      coach_id: 'pat',
      program_id: 'town',
      location_id: 'dedham',
      weekly_amount: 1100,
      week_start_dow: 6,
      effective_from: '2026-09-12',
      effective_to: null,
    }
    expect(list([item({ location_id: 'dedham' })], [ap], [weekly])).toEqual([])
    expect(list([item({ location_id: 'natick' })], [ap], [weekly])).toHaveLength(1)
    expect(list([item({ location_id: 'dedham', date: '2026-09-11' })], [ap], [weekly])).toHaveLength(1)
  })

  it('leaves out flat amounts, 1v1s, and entries with no hours', () => {
    expect(
      list([
        item({ kind: 'unpaid', flat_amount: 50 }),
        item({ kind: 'unpaid', entry_mode: 'direct_flat' }),
        item({ kind: 'unpaid', hours: null }),
      ]),
    ).toEqual([])
  })

  it("counts today's session once when it's already logged", () => {
    expect(list([item(), item({ kind: 'unpaid' })], [ap])).toEqual([expect.objectContaining({ upcoming: 0, unpaid: 1 })])
  })
})
