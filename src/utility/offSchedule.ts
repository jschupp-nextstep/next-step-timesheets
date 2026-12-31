import { timeLabel } from './claimableSessions'

// Claims for a session that isn't on the schedule ('off_schedule', 0047).
// Pure rules here (tested); loading is in OffScheduleReviewModal.

export type ScheduledSession = {
  id: string
  start_time: string | null
  end_time: string | null
  session_name: string | null
  locations: { name: string } | null
  event_assignments: { coach_id: string; coaches: { name: string } | null }[]
}

export type DayEntry = {
  id: string
  start_time: string | null
  end_time: string | null
  session_name: string | null
  status: 'pending' | 'paid'
  admin_flag: string | null
  programs: { name: string; entry_mode: string } | null
}

export type CoachClaim = {
  id: string
  claim_type: string
  entry_id: string | null
  approx_date: string | null
  start_time: string | null
  end_time: string | null
  session_name: string | null
  programs: { name: string } | null
  events: { event_date: string; start_time: string | null; end_time: string | null; session_name: string | null } | null
}

type Span = { start: string | null; end: string | null }

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

// Back-to-back (one ends as the other starts) isn't an overlap.
export function overlaps(a: Span, b: Span): boolean {
  if (!a.start || !a.end || !b.start || !b.end) return false
  return minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end)
}

export type OtherWork = { key: string; label: string; span: Span }

// Everything else this coach has for that day: their entries (paid or not)
// and claims still waiting. `overlapping` clashes with the given times;
// `untimed` has no times to compare (a 1v1, a camp day), so a person looks.
export function otherWork(
  claim: { id: string; date: string; replaces_entry_id: string | null },
  times: Span,
  entries: DayEntry[],
  claims: CoachClaim[],
): { overlapping: OtherWork[]; untimed: OtherWork[] } {
  const all: OtherWork[] = []
  const name = (program: string | undefined, session: string | null) => [program ?? 'Unknown program', session].filter(Boolean).join(': ')

  for (const e of entries) {
    // The entry this claim changes isn't a second session.
    if (e.id === claim.replaces_entry_id) continue
    // Never paid, or not time worked.
    if (e.admin_flag === 'canceled' || e.admin_flag === 'not_next_step' || e.programs?.entry_mode === 'reimbursement') continue
    all.push({
      key: `entry-${e.id}`,
      label: `${name(e.programs?.name, e.session_name)} (${e.status === 'paid' ? 'paid entry' : 'entry'})`,
      span: { start: e.start_time, end: e.end_time },
    })
  }
  for (const c of claims) {
    if (c.id === claim.id) continue
    // A correction to something already logged: its entry is counted above.
    if (c.claim_type === 'hours_correction' && c.entry_id) continue
    if ((c.events?.event_date ?? c.approx_date) !== claim.date) continue
    all.push({
      key: `claim-${c.id}`,
      label: `${name(c.programs?.name, c.events?.session_name ?? c.session_name)} (claim waiting)`,
      span: c.events ? { start: c.events.start_time, end: c.events.end_time } : { start: c.start_time, end: c.end_time },
    })
  }
  return {
    overlapping: all.filter((w) => overlaps(times, w.span)),
    untimed: all.filter((w) => !w.span.start || !w.span.end),
  }
}

export function scheduledLabel(s: ScheduledSession): string {
  const names = s.event_assignments.map((a) => a.coaches?.name ?? 'Unknown coach').sort()
  return `${timeLabel(s.start_time, s.end_time)} at ${s.locations?.name ?? 'no location'}: ${s.session_name || 'Untitled session'} (${
    names.length ? `listed: ${names.join(', ')}` : 'nobody listed'
  })`
}

// For My Sessions: what was approved, when it isn't what the coach sent.
export function claimChanges(c: {
  start_time: string | null
  end_time: string | null
  location: string | null
  approved_start_time: string | null
  approved_end_time: string | null
  approved_location: string | null
}): string | null {
  if (!c.approved_start_time) return null
  const parts = [
    c.approved_start_time !== c.start_time || c.approved_end_time !== c.end_time
      ? timeLabel(c.approved_start_time, c.approved_end_time)
      : null,
    c.approved_location !== c.location ? c.approved_location : null,
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}
