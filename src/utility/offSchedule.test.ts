import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'

import { claimChanges, otherWork, overlaps, scheduledLabel, type CoachClaim, type DayEntry } from './offSchedule'
import { buildRateBook, computeAmount } from './payroll'
import { partitionPendingEntries } from './payrollFilters'

const claim = { id: 'c1', date: '2027-01-05', replaces_entry_id: null as string | null }
const times = { start: '17:00:00', end: '18:30:00' }

const entry = (over: Partial<DayEntry>): DayEntry => ({
  id: 'e1',
  start_time: '18:00:00',
  end_time: '19:00:00',
  session_name: 'U12',
  status: 'pending',
  admin_flag: null,
  programs: { name: 'Town Session', entry_mode: 'session' },
  ...over,
})
const other = (over: Partial<CoachClaim>): CoachClaim => ({
  id: 'c2',
  claim_type: 'off_schedule',
  entry_id: null,
  approx_date: '2027-01-05',
  start_time: '18:00:00',
  end_time: '19:00:00',
  session_name: 'Clinic',
  programs: { name: 'Futsal' },
  events: null,
  ...over,
})
const labels = (entries: DayEntry[], claims: CoachClaim[] = [], c = claim, t = times) =>
  otherWork(c, t, entries, claims).overlapping.map((w) => w.label)

describe('overlaps', () => {
  it('back-to-back is not an overlap, a shared minute is', () => {
    expect(overlaps(times, { start: '18:30:00', end: '19:30:00' })).toBe(false)
    expect(overlaps(times, { start: '16:00:00', end: '17:00:00' })).toBe(false)
    expect(overlaps(times, { start: '18:29:00', end: '19:30:00' })).toBe(true)
    expect(overlaps(times, { start: '17:15:00', end: '17:30:00' })).toBe(true)
  })
})

describe('otherWork', () => {
  it('warns about an entry, paid or not, that overlaps', () => {
    expect(labels([entry({}), entry({ id: 'e2', status: 'paid' })])).toEqual([
      'Town Session: U12 (entry)',
      'Town Session: U12 (paid entry)',
    ])
  })
  it('uses the corrected times, not the ones sent', () => {
    expect(labels([entry({})], [], claim, { start: '16:30:00', end: '18:00:00' })).toEqual([])
  })
  it('warns about waiting claims: another typed one, or one on a scheduled session', () => {
    const onEvent = other({
      id: 'c3',
      claim_type: 'unassigned_claim',
      approx_date: null,
      start_time: null,
      end_time: null,
      session_name: null,
      events: { event_date: '2027-01-05', start_time: '16:00:00', end_time: '17:30:00', session_name: 'U10' },
    })
    expect(labels([], [other({}), onEvent])).toEqual(['Futsal: Clinic (claim waiting)', 'Futsal: U10 (claim waiting)'])
  })
  it('ignores itself, other days, the entry it changes, and entries that are never paid', () => {
    expect(
      labels(
        [entry({ id: 'old' }), entry({ id: 'x', admin_flag: 'canceled' }), entry({ id: 'y', admin_flag: 'not_next_step' })],
        [other({ id: 'c1' }), other({ approx_date: '2027-01-06' })],
        { ...claim, replaces_entry_id: 'old' },
      ),
    ).toEqual([])
  })
  it('counts a correction once, through the entry it corrects', () => {
    expect(labels([entry({})], [other({ claim_type: 'hours_correction', entry_id: 'e1' })])).toEqual(['Town Session: U12 (entry)'])
  })
  it('lists work with no times separately, but not reimbursements', () => {
    const noTimes = { start_time: null, end_time: null }
    const { overlapping, untimed } = otherWork(
      claim,
      times,
      [
        entry({ ...noTimes, session_name: '60 minute session', programs: { name: '1v1', entry_mode: 'direct_flat' } }),
        entry({ ...noTimes, id: 'r', programs: { name: 'Reimbursement', entry_mode: 'reimbursement' } }),
      ],
      [],
    )
    expect(overlapping).toEqual([])
    expect(untimed.map((w) => w.label)).toEqual(['1v1: 60 minute session (entry)'])
  })
})

describe('labels', () => {
  it('says who is listed on a scheduled session', () => {
    const s = { id: 'ev', start_time: '17:00:00', end_time: '18:00:00', session_name: 'U12', locations: { name: 'Medway' }, event_assignments: [] }
    expect(scheduledLabel(s)).toBe('5:00–6:00 PM at Medway: U12 (nobody listed)')
    expect(scheduledLabel({ ...s, event_assignments: [{ coach_id: 'p', coaches: { name: 'Pat' } }] })).toContain('(listed: Pat)')
  })
  it('tells the coach what was changed, and nothing when nothing was', () => {
    const c = { start_time: '17:00:00', end_time: '18:00:00', location: 'Medway', approved_location: 'Medway' }
    expect(claimChanges({ ...c, approved_start_time: '17:00:00', approved_end_time: '18:00:00' })).toBeNull()
    expect(claimChanges({ ...c, approved_start_time: '17:15:00', approved_end_time: '18:00:00', approved_location: 'Natick' })).toBe(
      '5:15–6:00 PM, Natick',
    )
    expect(claimChanges({ ...c, approved_start_time: null, approved_end_time: null, approved_location: null })).toBeNull()
  })
})

describe('an approved off-schedule session in Payment Due', () => {
  it('is payable once, at the approved hours', () => {
    // The row approve_off_schedule_claim makes for 5:00–6:30.
    const approved = {
      id: 'e9',
      coach_id: 'pat',
      program_id: 'ap',
      event_id: null,
      entry_date: '2027-01-05',
      admin_entered: true,
      cutover_resolution: null,
      hours: 1.5,
      flat_amount: null,
      programs: { entry_mode: 'session' },
    }
    const range: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2027-01-01'), dayjs('2027-01-10')]
    const buckets = partitionPendingEntries([approved], range, '2027-01-01')
    expect(buckets.payable).toEqual([approved])
    expect(Object.values(buckets).flat()).toHaveLength(1)
    const programs = [{ id: 'ap', name: 'Annual Program', code: 'AP', entry_mode: 'session' }]
    const book = buildRateBook([{ coach_id: 'pat', program_id: 'ap', hourly_rate: 40 }], programs)
    // Annual Program adds no early minutes to typed times: 1.5 hrs, not 1.75.
    expect(computeAmount(buckets.payable[0], book, new Map())).toMatchObject({ amount: 60, rate: 40, basis: 'exact' })
  })
})
