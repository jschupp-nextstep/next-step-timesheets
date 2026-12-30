import dayjs from 'dayjs'

import type { Bands, DateRange } from '../utils/payPeriods'

// The session list coaches pick from in Log a Session and "Don't see
// something you coached?". Pure rules here (tested); loading is in
// useClaimableSessions.ts.

export type SessionOption = {
  id: string
  program_id: string
  location_id: string
  event_date: string
  start_time: string | null
  end_time: string | null
  session_name: string | null
  is_cancelled: boolean
  paid_early_minutes: number | null
  locations: { name: string; half_day_hours: number | null; full_day_hours: number | null } | null
}

export type OwnClaim = { event_id: string | null; status: 'pending' | 'approved' | 'denied' }

export type ClaimableSessions = {
  // On the schedule for this coach: logged directly.
  yours: SessionOption[]
  // Everyone else's (or nobody's): only ever a claim for review.
  unlisted: SessionOption[]
  // In the window, but this coach already logged or claimed them.
  doneCount: number
}

// Today in Eastern time -- the same "today" the database checks
// (coach_date_allowed, 0015), whatever the phone's clock is set to.
export function easternToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

// Dates a coach can pick a session from: this pay period and the one before
// (Band A), never before cutover, never after today. Null when there are none.
export function claimWindow(bands: Bands, cutoverDate: string | null, today: string): DateRange | null {
  if (!bands.bandA) return null
  const start = cutoverDate && cutoverDate > bands.bandA.start ? cutoverDate : bands.bandA.start
  const end = bands.bandA.end < today ? bands.bandA.end : today
  return start <= end ? { start, end } : null
}

const newestFirst = (a: SessionOption, b: SessionOption) =>
  b.event_date.localeCompare(a.event_date) ||
  (b.start_time ?? '').localeCompare(a.start_time ?? '') ||
  (a.locations?.name ?? '').localeCompare(b.locations?.name ?? '') ||
  (a.session_name ?? '').localeCompare(b.session_name ?? '')

// `loggedEventIds` = every session this coach has an entry for, pending or
// paid. A denied claim doesn't count: the coach can send it again.
export function splitSessions(
  events: SessionOption[],
  window: DateRange,
  assignedEventIds: Set<string>,
  loggedEventIds: Set<string>,
  claims: OwnClaim[],
): ClaimableSessions {
  const claimed = new Set(claims.filter((c) => c.status !== 'denied').map((c) => c.event_id))
  const inWindow = events.filter(
    (e) => !e.is_cancelled && e.event_date >= window.start && e.event_date <= window.end,
  )
  const open = inWindow.filter((e) => !loggedEventIds.has(e.id) && !claimed.has(e.id)).sort(newestFirst)
  return {
    yours: open.filter((e) => assignedEventIds.has(e.id)),
    unlisted: open.filter((e) => !assignedEventIds.has(e.id)),
    doneCount: inWindow.length - open.length,
  }
}

export function sessionsOn(sessions: ClaimableSessions, date: string) {
  return {
    yours: sessions.yours.filter((s) => s.event_date === date),
    unlisted: sessions.unlisted.filter((s) => s.event_date === date),
  }
}

// What to say above the list. Must never read as "nothing scheduled" when
// there are sessions the coach isn't listed on, or has already logged.
export function sessionListMessage(sessions: ClaimableSessions, programName: string, window: DateRange): string | null {
  const since = dayjs(window.start).format('MMM D')
  const { yours, unlisted, doneCount } = sessions
  if (yours.length > 0) return null
  if (unlisted.length > 0) {
    return "You're not listed on any of these. If you coached one, pick it and say why. Next Step will review it."
  }
  if (doneCount > 0) {
    return `You've already logged or claimed every ${programName} session since ${since}. See My Sessions.`
  }
  return `There are no ${programName} sessions on the calendar from ${since} through today.`
}

const clock = (t: string) => dayjs(`2000-01-01T${t}`)

// "5:30–6:30 PM", "11:30 AM–1:00 PM"
export function timeLabel(start: string | null, end: string | null): string {
  if (!start) return 'Time not set'
  const s = clock(start)
  if (!end) return s.format('h:mm A')
  const e = clock(end)
  return `${s.format(s.format('A') === e.format('A') ? 'h:mm' : 'h:mm A')}–${e.format('h:mm A')}`
}

export const dateLabel = (date: string) => dayjs(date).format('ddd, MMM D')
export const whenLabel = (s: SessionOption) => `${dateLabel(s.event_date)} · ${timeLabel(s.start_time, s.end_time)}`
export const whereLabel = (s: SessionOption) =>
  `${s.locations?.name ?? 'Location not set'} · ${s.session_name || 'Untitled session'}`

// Every typed word has to appear somewhere in the session's label.
export function matchesSearch(session: SessionOption, input: string): boolean {
  const text = `${whenLabel(session)} ${dayjs(session.event_date).format('M/D dddd MMMM')} ${whereLabel(session)}`.toLowerCase()
  return input.toLowerCase().split(/\s+/).every((word) => text.includes(word))
}
