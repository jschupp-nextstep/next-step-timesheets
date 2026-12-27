import { useCallback, useEffect, useState } from 'react'
import dayjs from 'dayjs'

import { buildRateBook, type RateProgram, type RateRow } from './payroll'
import { isPreCutoverExcluded, type PayrollFilterEntry } from './payrollFilters'
import { supabaseClient } from './supabaseClient'
import { findUsingDefault, type UsingDefaultRow, type WorkItem } from './usingDefault'
import type { WeeklyRate } from './weeklyPay'

const PAGE = 1000

// Supabase returns at most 1,000 rows a request, and a season's assignments
// can pass that -- a cut-off list would look complete.
async function loadAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = []
  for (;;) {
    const { data, error } = await page(all.length, all.length + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    all.push(...rows)
    if (rows.length < PAGE) return all
  }
}

type Named = { name: string } | null
type AssignmentRow = {
  id: string
  coach_id: string
  coaches: Named
  events: { id: string; event_date: string; program_id: string; location_id: string | null; programs: { name: string; entry_mode: string } | null }
}
type EntryRow = PayrollFilterEntry & {
  id: string
  coach_id: string
  program_id: string
  location_id: string | null
  event_id: string | null
  hours: number | null
  flat_amount: number | null
  coaches: Named
  programs: { name: string; entry_mode: string } | null
  events: { is_cancelled: boolean } | null
}

async function load(): Promise<UsingDefaultRow[]> {
  const db = supabaseClient
  const today = dayjs().format('YYYY-MM-DD')
  const [assignments, entries, rates, programs, weekly, settings] = await Promise.all([
    loadAll<AssignmentRow>((a, b) =>
      db
        .from('event_assignments')
        .select('id, coach_id, coaches!event_assignments_coach_id_fkey(name), events!inner(id, event_date, program_id, location_id, is_cancelled, programs(name, entry_mode))')
        .gte('events.event_date', today)
        .eq('events.is_cancelled', false)
        .order('id')
        .range(a, b),
    ),
    loadAll<EntryRow>((a, b) =>
      db
        .from('timesheet_entries')
        .select(
          'id, coach_id, program_id, location_id, event_id, entry_date, hours, flat_amount, admin_entered, cutover_resolution, admin_flag, canceled_event_pay_approved, coaches(name), programs(name, entry_mode), events(is_cancelled)',
        )
        .eq('status', 'pending')
        .order('id')
        .range(a, b),
    ),
    loadAll<RateRow>((a, b) => db.from('rates').select('*').eq('is_active', true).order('id').range(a, b)),
    loadAll<RateProgram>((a, b) => db.from('programs').select('id, name, code, entry_mode').order('id').range(a, b)),
    loadAll<WeeklyRate>((a, b) => db.from('weekly_rates').select('*').order('id').range(a, b)),
    db.from('app_settings').select('cutover_date').eq('id', 1).single(),
  ])
  if (settings.error) throw new Error(settings.error.message)
  const cutover = settings.data.cutover_date as string | null

  const items: WorkItem[] = [
    ...assignments.map((a) => ({
      kind: 'upcoming' as const,
      id: a.id,
      coach_id: a.coach_id,
      coachName: a.coaches?.name ?? 'Unknown',
      program_id: a.events.program_id,
      programName: a.events.programs?.name ?? '—',
      entry_mode: a.events.programs?.entry_mode ?? 'session',
      location_id: a.events.location_id,
      event_id: a.events.id,
      date: a.events.event_date,
      flat_amount: null,
      hours: 1,
    })),
    // Only entries that could still be paid.
    ...entries
      .filter(
        (e) =>
          !isPreCutoverExcluded(e, cutover) &&
          (!e.admin_flag || e.admin_flag === 'hold') &&
          !(e.events?.is_cancelled && !e.canceled_event_pay_approved),
      )
      .map((e) => ({
        kind: 'unpaid' as const,
        id: e.id,
        coach_id: e.coach_id,
        coachName: e.coaches?.name ?? 'Unknown',
        program_id: e.program_id,
        programName: e.programs?.name ?? '—',
        entry_mode: e.programs?.entry_mode ?? 'session',
        location_id: e.location_id,
        event_id: e.event_id,
        date: e.entry_date,
        flat_amount: e.flat_amount,
        hours: e.hours,
      })),
  ]
  return findUsingDefault(items, buildRateBook(rates, programs), weekly)
}

// Admin only: rates can't be read by anyone else (RLS), and only admin
// screens use this.
export function useUsingDefault() {
  const [rows, setRows] = useState<UsingDefaultRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refetch = useCallback(async () => {
    try {
      setRows(await load())
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    refetch()
  }, [refetch])
  return { rows, error, refetch }
}
