import { useCallback, useEffect, useRef, useState } from 'react'

import type { DateRange } from '../utils/payPeriods'
import { splitSessions, type ClaimableSessions, type OwnClaim, type SessionOption } from './claimableSessions'
import { supabaseClient } from './supabaseClient'

// Supabase returns at most 1000 rows a request.
const PAGE = 1000

async function loadEvents(programId: string, window: DateRange): Promise<SessionOption[]> {
  const all: SessionOption[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseClient
      .from('events')
      // No notes or raw Sprocket rows: those can name the coaches.
      .select(
        'id, program_id, location_id, event_date, start_time, end_time, session_name, is_cancelled, paid_early_minutes, locations(name, half_day_hours, full_day_hours)',
      )
      .eq('program_id', programId)
      .eq('is_cancelled', false)
      .gte('event_date', window.start)
      .lte('event_date', window.end)
      .order('event_date', { ascending: false })
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    all.push(...((data ?? []) as unknown as SessionOption[]))
    if ((data ?? []).length < PAGE) return all
  }
}

export async function loadClaimableSessions(
  coachId: string,
  programId: string,
  window: DateRange,
): Promise<ClaimableSessions> {
  // This coach's own rows only (RLS allows nothing else).
  const own = <T,>(table: string, columns: string) =>
    supabaseClient
      .from(table)
      .select(`${columns}, events!inner(program_id, event_date)`)
      .eq('coach_id', coachId)
      .eq('events.program_id', programId)
      .gte('events.event_date', window.start)
      .lte('events.event_date', window.end)
      .then(({ data, error }) => {
        if (error) throw new Error(error.message)
        return (data ?? []) as unknown as T[]
      })

  const [events, assignments, entries, claims] = await Promise.all([
    loadEvents(programId, window),
    own<{ event_id: string }>('event_assignments', 'event_id'),
    own<{ event_id: string }>('timesheet_entries', 'event_id'),
    own<OwnClaim>('payment_claims', 'event_id, status'),
  ])
  return splitSessions(
    events,
    window,
    new Set(assignments.map((a) => a.event_id)),
    new Set(entries.map((e) => e.event_id)),
    claims,
  )
}

// Loaded fresh every time (not through Refine, which keeps lists for a few
// minutes), so a session just logged or claimed is gone from the list.
// Off while programId or window is null.
export function useClaimableSessions(
  coachId: string | undefined,
  programId: string | null,
  window: DateRange | null,
) {
  const [state, setState] = useState<{ key: string; sessions: ClaimableSessions | null; error: string | null } | null>(null)
  const start = window?.start
  const end = window?.end
  const key = coachId && programId && start && end ? `${coachId}|${programId}|${start}|${end}` : ''
  const latestKey = useRef(key)

  // Returns the fresh list; throws if it can't be loaded.
  const reload = useCallback(async () => {
    if (!coachId || !programId || !start || !end) throw new Error('No program picked')
    try {
      const sessions = await loadClaimableSessions(coachId, programId, { start, end })
      if (latestKey.current === key) setState({ key, sessions, error: null })
      return sessions
    } catch (e) {
      // A failed re-check keeps the list (and whatever the coach has typed).
      if (latestKey.current === key) {
        setState((prev) =>
          prev?.key === key && prev.sessions ? prev : { key, sessions: null, error: (e as Error).message },
        )
      }
      throw e
    }
  }, [coachId, programId, start, end, key])

  useEffect(() => {
    latestKey.current = key
    if (!key) return
    setState(null)
    reload().catch(() => undefined) // shown through `error`
  }, [key, reload])

  const current = key && state?.key === key ? state : null
  return {
    sessions: current?.sessions ?? null,
    error: current?.error ?? null,
    isLoading: !!key && !current,
    reload,
  }
}
