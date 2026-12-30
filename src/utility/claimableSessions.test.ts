import { describe, expect, it } from 'vitest'

import { computeBands, type PayPeriod } from '../utils/payPeriods'
import {
  claimWindow,
  easternToday,
  matchesSearch,
  sessionListMessage,
  sessionsOn,
  splitSessions,
  timeLabel,
  type OwnClaim,
  type SessionOption,
} from './claimableSessions'

const period = (start_date: string, end_date: string): PayPeriod => ({ id: start_date, start_date, end_date })
const PERIODS = [
  period('2026-11-16', '2026-11-29'),
  period('2026-11-30', '2026-12-13'),
  period('2026-12-14', '2026-12-27'),
  period('2026-12-28', '2027-01-10'),
]
const TODAY = '2026-12-30'
const WINDOW = { start: '2026-12-14', end: TODAY }

const session = (id: string, event_date: string, extra: Partial<SessionOption> = {}): SessionOption => ({
  id,
  program_id: 'ap',
  location_id: 'franklin',
  event_date,
  start_time: '17:30:00',
  end_time: '18:30:00',
  session_name: 'Annual Program',
  is_cancelled: false,
  paid_early_minutes: null,
  locations: { name: 'Franklin', half_day_hours: null, full_day_hours: null },
  ...extra,
})

const split = (events: SessionOption[], assigned: string[] = [], logged: string[] = [], claims: OwnClaim[] = []) =>
  splitSessions(events, WINDOW, new Set(assigned), new Set(logged), claims)
const ids = (list: SessionOption[]) => list.map((s) => s.id)

describe('claimWindow', () => {
  it('runs from the previous pay period through today, not the period end', () => {
    expect(claimWindow(computeBands(PERIODS, TODAY), null, TODAY)).toEqual(WINDOW)
  })
  it('starts at cutover when that is later', () => {
    expect(claimWindow(computeBands(PERIODS, TODAY), '2026-12-20', TODAY)?.start).toBe('2026-12-20')
    expect(claimWindow(computeBands(PERIODS, TODAY), '2026-10-07', TODAY)?.start).toBe('2026-12-14')
  })
  it('is empty with no pay periods, or before cutover', () => {
    expect(claimWindow(computeBands([], TODAY), null, TODAY)).toBeNull()
    expect(claimWindow(computeBands(PERIODS, TODAY), '2027-01-04', TODAY)).toBeNull()
  })
})

describe('easternToday', () => {
  it('is still the same day in the evening, when UTC has moved on', () => {
    expect(easternToday(new Date('2026-12-31T03:00:00Z'))).toBe('2026-12-30')
    expect(easternToday(new Date('2026-12-31T06:00:00Z'))).toBe('2026-12-31')
  })
})

describe('splitSessions', () => {
  it('keeps only the window, both ends included', () => {
    const events = ['2026-12-13', '2026-12-14', '2026-12-30', '2026-12-31'].map((d) => session(d, d))
    expect(ids(split(events).unlisted)).toEqual(['2026-12-30', '2026-12-14'])
  })
  it('leaves out canceled sessions, and does not count them as done', () => {
    const result = split([session('a', '2026-12-20', { is_cancelled: true })], ['a'])
    expect(result).toEqual({ yours: [], unlisted: [], doneCount: 0 })
  })
  it('puts a session under Your sessions only when the coach is listed', () => {
    const result = split([session('mine', '2026-12-20'), session('theirs', '2026-12-20')], ['mine'])
    expect(ids(result.yours)).toEqual(['mine'])
    expect(ids(result.unlisted)).toEqual(['theirs'])
  })
  it('leaves out sessions already logged or paid, listed or not', () => {
    const result = split([session('a', '2026-12-20'), session('b', '2026-12-21')], ['a'], ['a', 'b'])
    expect(result).toEqual({ yours: [], unlisted: [], doneCount: 2 })
  })
  it('leaves out pending and approved claims, but brings back a denied one', () => {
    const events = [session('p', '2026-12-20'), session('a', '2026-12-20'), session('d', '2026-12-20')]
    const result = split(events, [], [], [
      { event_id: 'p', status: 'pending' },
      { event_id: 'a', status: 'approved' },
      { event_id: 'd', status: 'denied' },
    ])
    expect(ids(result.unlisted)).toEqual(['d'])
    expect(result.doneCount).toBe(2)
  })
  it('stays out when a denied claim was sent again', () => {
    const claims: OwnClaim[] = [{ event_id: 'a', status: 'denied' }, { event_id: 'a', status: 'pending' }]
    expect(split([session('a', '2026-12-20')], [], [], claims).unlisted).toEqual([])
  })
  it('sorts newest first, by date then start time', () => {
    const events = [
      session('early', '2026-12-20', { start_time: '09:00:00' }),
      session('old', '2026-12-15'),
      session('late', '2026-12-20', { start_time: '19:00:00' }),
      session('no time', '2026-12-20', { start_time: null }),
      session('new', '2026-12-29'),
    ]
    expect(ids(split(events).unlisted)).toEqual(['new', 'late', 'early', 'no time', 'old'])
  })
})

describe('sessionsOn ("Is it one of these?")', () => {
  it('finds that date in both groups', () => {
    const all = split([session('mine', '2026-12-20'), session('theirs', '2026-12-20'), session('x', '2026-12-21')], ['mine'])
    const found = sessionsOn(all, '2026-12-20')
    expect([ids(found.yours), ids(found.unlisted)]).toEqual([['mine'], ['theirs']])
  })
})

describe('sessionListMessage', () => {
  const say = (s: ReturnType<typeof split>) => sessionListMessage(s, 'Annual Program', WINDOW)
  it('points to the sessions the coach is not listed on rather than saying there are none', () => {
    const text = say(split([session('a', '2026-12-20')]))
    expect(text).toMatch(/not listed on any of these/)
    expect(text).not.toMatch(/no scheduled|no .* sessions/i)
  })
  it('says so when everything is already logged or claimed', () => {
    expect(say(split([session('a', '2026-12-20')], ['a'], ['a']))).toMatch(/already logged or claimed every Annual Program/)
  })
  it('only says there are none when the calendar is empty', () => {
    expect(say(split([]))).toBe('There are no Annual Program sessions on the calendar from Dec 14 through today.')
  })
  it('says nothing when the coach has sessions to pick', () => {
    expect(say(split([session('a', '2026-12-20')], ['a']))).toBeNull()
  })
})

describe('labels and search', () => {
  it('writes times once per half of the day', () => {
    expect(timeLabel('17:30:00', '18:30:00')).toBe('5:30–6:30 PM')
    expect(timeLabel('11:30:00', '13:00:00')).toBe('11:30 AM–1:00 PM')
    expect(timeLabel('17:30:00', null)).toBe('5:30 PM')
    expect(timeLabel(null, null)).toBe('Time not set')
  })
  it('matches on every word: place, name, day or date', () => {
    const s = session('a', '2026-12-29')
    for (const input of ['franklin', 'annual fran', 'tuesday', '12/29', 'dec 29', '5:30']) expect(matchesSearch(s, input)).toBe(true)
    expect(matchesSearch(s, 'franklin friday')).toBe(false)
  })
})
