import { useEffect, useMemo, useRef, useState } from 'react'
import { useGetIdentity, useInvalidate, useList, useOne } from '@refinedev/core'
import { Alert, App, Button, Card, DatePicker, Form, Input, InputNumber, Select, Space, Typography } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { Link, useNavigate, useParams } from 'react-router'

import { SessionTimePicker } from '../../components/SessionTimePicker'
import { supabaseClient } from '../../utility/supabaseClient'
import { coachIdOf, isInactiveCoach, type Identity } from '../../providers/authProvider'
import { FIXED_HOURS_HALF, FIXED_HOURS_FULL, paidWindow, timeSpanHours, resolveEventHours } from '../../utils/hours'
import { useCoachPreviousEnd } from '../../utility/coachPreviousSession'
import { computeBands, classifyDate, type PayPeriod } from '../../utils/payPeriods'
import { isBeforeCutover, useAppSettings } from '../../utility/appSettings'
import {
  claimWindow,
  dateLabel,
  easternToday,
  sessionsOn,
  timeLabel,
  type ClaimableSessions,
  type SessionOption,
} from '../../utility/claimableSessions'
import { useClaimableSessions } from '../../utility/useClaimableSessions'
import { BandCUnstructuredClaimForm } from './BandCUnstructuredClaimForm'
import { IsItOneOfThese } from './IsItOneOfThese'
import { EARLIER, OTHER } from './sessionChoice'
import { SessionPicker } from './SessionPicker'
import { UnlistedSessionClaim } from './UnlistedSessionClaim'

type ProgramRow = { id: string; name: string; entry_mode: string; paid_early_minutes: number | null }
type LocationRow = { id: string; name: string; half_day_hours: number | null; full_day_hours: number | null }
type EventRow = {
  id: string
  program_id: string
  location_id: string
  event_date: string
  start_time: string | null
  end_time: string | null
  session_name: string | null
  paid_early_minutes: number | null
  locations?: LocationRow | null
}
type TimesheetEntryDetail = {
  id: string
  program_id: string
  event_id: string | null
  location_id: string | null
  entry_date: string
  start_time: string | null
  end_time: string | null
  hours: number | null
  flat_amount: number | null
  session_name: string | null
  notes: string | null
  status: 'pending' | 'paid'
}

// 1v1 / Private Training pay is a flat fee looked up by coach (not
// calculated from these hours) -- but the session length still needs
// tracking, both for the coach's own record and because a future payroll
// pass may end up keying the flat fee off which length was worked.
const DIRECT_FLAT_DURATIONS = [
  { label: '60 minutes', value: 60 },
  { label: '90 minutes', value: 90 },
  { label: '120 minutes', value: 120 },
]

export const LogSession = () => {
  const { message } = App.useApp()
  const invalidate = useInvalidate()
  const { data: identity } = useGetIdentity<Identity>()
  const coachId = coachIdOf(identity)
  const navigate = useNavigate()
  const { id: editId, eventId: confirmEventId, correctEventId } = useParams()
  const isEditMode = !!editId
  const isConfirmMode = !!confirmEventId
  const isCorrectionMode = !!correctEventId

  const { result: editEntryResult, query: editEntryQuery } = useOne<TimesheetEntryDetail>({
    resource: 'timesheet_entries',
    id: editId,
    queryOptions: { enabled: isEditMode },
  })
  const editEntry = editEntryResult
  const { result: confirmEventResult, query: confirmEventQuery } = useOne<EventRow>({
    resource: 'events',
    id: confirmEventId,
    queryOptions: { enabled: isConfirmMode },
  })
  const { result: correctionEventResult, query: correctionEventQuery } = useOne<EventRow>({
    resource: 'events',
    id: correctEventId,
    queryOptions: { enabled: isCorrectionMode },
  })
  const { result: correctionProgramResult, query: correctionProgramQuery } = useOne<ProgramRow>({
    resource: 'programs',
    id: correctionEventResult?.program_id,
    queryOptions: { enabled: isCorrectionMode && !!correctionEventResult },
  })
  const { result: existingEntryResult, query: existingEntryQuery } = useList<TimesheetEntryDetail>({
    resource: 'timesheet_entries',
    filters: [
      { field: 'coach_id', operator: 'eq', value: coachId },
      { field: 'event_id', operator: 'eq', value: correctEventId },
      { field: 'status', operator: 'eq', value: 'pending' },
    ],
    queryOptions: { enabled: isCorrectionMode && !!coachId },
  })
  const existingEntry = existingEntryResult?.data?.[0]
  // A coach re-opening this page after already submitting a correction for
  // the same session shouldn't hit the partial-unique-index violation on
  // resubmit -- find any still-pending claim so submit can update it in
  // place instead of trying (and failing) to insert a second one.
  const { result: existingClaimResult, query: existingClaimQuery } = useList<{ id: string }>({
    resource: 'payment_claims',
    filters: [
      { field: 'coach_id', operator: 'eq', value: coachId },
      { field: 'event_id', operator: 'eq', value: correctEventId },
      { field: 'claim_type', operator: 'eq', value: 'hours_correction' },
      { field: 'status', operator: 'eq', value: 'pending' },
    ],
    queryOptions: { enabled: isCorrectionMode && !!coachId },
  })
  const existingClaim = existingClaimResult?.data?.[0]
  const populatedRef = useRef(false)

  const [entryDate, setEntryDate] = useState<Dayjs>(dayjs())
  const [programId, setProgramId] = useState<string | null>(null)
  const [locationId, setLocationId] = useState<string | null>(null)
  const [eventId, setEventId] = useState<string | null>(null)
  // Session programs (except on Confirm hours) pick from a list: a session's
  // ID, OTHER, or EARLIER. eventId/locationId follow it for the coach's own
  // sessions and Other; a session they aren't listed on only sets this.
  const [choice, setChoice] = useState<string | null>(null)
  // Other / Earlier ask for the date; false until it's been given.
  const [dateEntered, setDateEntered] = useState(false)
  // "Is it one of these?" -> "No, it's something else"
  const [notOnCalendar, setNotOnCalendar] = useState(false)
  const [otherSessionName, setOtherSessionName] = useState('')
  const [otherStart, setOtherStart] = useState<Dayjs | null>(null)
  const [otherEnd, setOtherEnd] = useState<Dayjs | null>(null)
  const [directStart, setDirectStart] = useState<Dayjs | null>(null)
  const [directEnd, setDirectEnd] = useState<Dayjs | null>(null)
  const [directFlatMinutes, setDirectFlatMinutes] = useState<number | null>(null)
  const [reimbursementAmount, setReimbursementAmount] = useState<number | null>(null)
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [bandBReason, setBandBReason] = useState('')
  const [bandBSubmitting, setBandBSubmitting] = useState(false)

  const [correctionStart, setCorrectionStart] = useState<Dayjs | null>(null)
  const [correctionEnd, setCorrectionEnd] = useState<Dayjs | null>(null)
  const [correctionHoursInput, setCorrectionHoursInput] = useState<number | null>(null)
  const [correctionReason, setCorrectionReason] = useState('')
  const [correctionSubmitting, setCorrectionSubmitting] = useState(false)

  const { result: programsResult } = useList<ProgramRow>({
    resource: 'programs',
    filters: [
      { field: 'is_active', operator: 'eq', value: true },
      { field: 'entry_mode', operator: 'in', value: ['session', 'direct_time', 'direct_flat', 'reimbursement'] },
    ],
    sorters: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 100 },
  })
  const { result: locationsResult } = useList<LocationRow>({
    resource: 'locations',
    filters: [{ field: 'is_active', operator: 'eq', value: true }],
    pagination: { pageSize: 200 },
  })
  const { result: periodsResult, query: periodsQuery } = useList<PayPeriod>({
    resource: 'pay_periods',
    sorters: [{ field: 'start_date', order: 'asc' }],
    pagination: { pageSize: 500 },
  })

  const { cutoverDate, isLoading: settingsLoading } = useAppSettings()

  const programs = programsResult?.data ?? []
  const locations = locationsResult?.data ?? []
  const locationsById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  const today = easternToday()
  const bands = useMemo(() => computeBands(periodsResult?.data ?? [], today), [periodsResult?.data, today])
  const band = useMemo(() => classifyDate(bands, entryDate.format('YYYY-MM-DD')), [bands, entryDate])

  useEffect(() => {
    if (!isConfirmMode || populatedRef.current || !confirmEventResult) return
    populatedRef.current = true

    setEntryDate(dayjs(confirmEventResult.event_date))
    setProgramId(confirmEventResult.program_id)
    setLocationId(confirmEventResult.location_id)
    setEventId(confirmEventResult.id)
  }, [isConfirmMode, confirmEventResult])

  useEffect(() => {
    if (!isEditMode || populatedRef.current || !editEntry || programs.length === 0) return
    populatedRef.current = true

    const program = programs.find((p) => p.id === editEntry.program_id)
    setEntryDate(dayjs(editEntry.entry_date))
    setProgramId(editEntry.program_id)
    setNotes(editEntry.notes ?? '')

    if (program?.entry_mode === 'reimbursement') {
      setReimbursementAmount(editEntry.flat_amount)
    } else if (program?.entry_mode === 'direct_flat') {
      const minutes = editEntry.hours != null ? Math.round(editEntry.hours * 60) : null
      setDirectFlatMinutes(minutes)
    } else if (program?.entry_mode === 'direct_time') {
      setDirectStart(editEntry.start_time ? dayjs(`2000-01-01T${editEntry.start_time}`) : null)
      setDirectEnd(editEntry.end_time ? dayjs(`2000-01-01T${editEntry.end_time}`) : null)
    } else if (program?.entry_mode === 'session') {
      if (editEntry.event_id) {
        setLocationId(editEntry.location_id)
        setEventId(editEntry.event_id)
      } else {
        setLocationId(OTHER)
        setChoice(OTHER)
        setDateEntered(true)
        setNotOnCalendar(true) // already said so when logging it
        setOtherSessionName(editEntry.session_name ?? '')
        setOtherStart(editEntry.start_time ? dayjs(`2000-01-01T${editEntry.start_time}`) : null)
        setOtherEnd(editEntry.end_time ? dayjs(`2000-01-01T${editEntry.end_time}`) : null)
      }
    }
  }, [isEditMode, editEntry, programs])

  // AP back-to-back: the early minutes stop at this coach's previous session
  // there that day (src/utils/hours.ts).
  const correctionPrevious = useCoachPreviousEnd(coachId, isCorrectionMode ? correctionEventResult : null)
  const correctionEvent = correctionEventResult
    ? { ...correctionEventResult, coach_previous_end: correctionPrevious.previousEnd }
    : undefined

  useEffect(() => {
    if (!isCorrectionMode || populatedRef.current || !correctionEvent || !correctionProgramResult || !correctionPrevious.ready) return
    populatedRef.current = true

    // Default the proposal to the paid window (e.g. AP from 15 min early),
    // so an unchanged proposal matches what the session is already worth.
    const window = paidWindow(correctionProgramResult, correctionEvent)
    setCorrectionStart(window.start ? dayjs(`2000-01-01T${window.start}`) : null)
    setCorrectionEnd(window.end ? dayjs(`2000-01-01T${window.end}`) : null)
  }, [isCorrectionMode, correctionEvent, correctionProgramResult, correctionPrevious.ready])

  const selectedProgram = programs.find((p) => p.id === programId)
  const isSessionMode = selectedProgram?.entry_mode === 'session'
  const isDirectTime = selectedProgram?.entry_mode === 'direct_time'
  const isDirectFlat = selectedProgram?.entry_mode === 'direct_flat'
  const isReimbursement = selectedProgram?.entry_mode === 'reimbursement'

  // Everything but Confirm hours: pick from this program's sessions.
  const isListMode = isSessionMode && !isConfirmMode
  const window = claimWindow(bands, cutoverDate, today)
  const listReady = !periodsQuery.isLoading && !settingsLoading
  const list = useClaimableSessions(coachId, isListMode && listReady ? programId : null, window)
  // No pay period to list sessions from: only the dated forms are left.
  const listChoice = window ? choice : EARLIER
  const askDate = isListMode && listReady && (listChoice === OTHER || listChoice === EARLIER)
  // Older dates keep their own forms: the date picks which.
  const datedBand = isListMode ? (askDate && dateEntered ? band : null) : band
  const ownSession = isListMode ? list.sessions?.yours.find((s) => s.id === listChoice) : undefined
  const unlistedSession = isListMode ? list.sessions?.unlisted.find((s) => s.id === listChoice) : undefined
  const sameDay =
    datedBand === 'A' && isListMode && list.sessions
      ? sessionsOn(list.sessions, entryDate.format('YYYY-MM-DD'))
      : { yours: [], unlisted: [] }
  const hasSameDay = sameDay.yours.length + sameDay.unlisted.length > 0
  const showOtherForm = isListMode
    ? listChoice === OTHER && datedBand === 'A' && !!list.sessions && (!hasSameDay || notOnCalendar)
    : locationId === OTHER

  // Confirm hours, and late requests (Band B), browse one date's sessions.
  const { result: eventsResult, query: eventsQuery } = useList<EventRow>({
    resource: 'events',
    meta: { select: '*, locations(id, name, half_day_hours, full_day_hours)' },
    filters: [
      { field: 'event_date', operator: 'eq', value: entryDate.format('YYYY-MM-DD') },
      { field: 'program_id', operator: 'eq', value: programId },
      { field: 'is_cancelled', operator: 'eq', value: false },
    ],
    pagination: { pageSize: 200 },
    queryOptions: { enabled: isSessionMode && !!programId && (isConfirmMode || datedBand === 'B') },
  })
  const events = eventsResult?.data ?? []

  // Band A gets two extra filters beyond date/program/not-cancelled: only
  // events this coach is actually assigned to, and never one they've
  // already been paid for. Band B deliberately skips both -- "not filtered
  // to the coach's own assignments" is the whole point of a late request.
  const { result: myAssignmentsResult } = useList<{ event_id: string }>({
    resource: 'event_assignments',
    meta: { select: 'event_id, events!inner(event_date)' },
    filters: [
      { field: 'coach_id', operator: 'eq', value: coachId },
      { field: 'events.event_date', operator: 'eq', value: entryDate.format('YYYY-MM-DD') },
    ],
    queryOptions: { enabled: isConfirmMode && isSessionMode && band === 'A' && !!programId && !!coachId },
  })
  const myAssignedEventIds = useMemo(
    () => new Set((myAssignmentsResult?.data ?? []).map((a) => a.event_id)),
    [myAssignmentsResult?.data],
  )
  const { result: paidEventsResult } = useList<{ event_id: string | null }>({
    resource: 'timesheet_entries',
    meta: { select: 'event_id' },
    filters: [
      { field: 'coach_id', operator: 'eq', value: coachId },
      { field: 'status', operator: 'eq', value: 'paid' },
      // value must be null: Refine's supabase provider turns nnull + true into
      // `IS TRUE`, which errors on a uuid column (the query then fails silently).
      { field: 'event_id', operator: 'nnull', value: null },
    ],
    queryOptions: { enabled: isConfirmMode && isSessionMode && band === 'A' && !!coachId },
  })
  const paidEventIds = useMemo(
    () => new Set((paidEventsResult?.data ?? []).map((e) => e.event_id).filter((id): id is string => !!id)),
    [paidEventsResult?.data],
  )

  const bandAEvents = useMemo(
    () => events.filter((e) => myAssignedEventIds.has(e.id) && !paidEventIds.has(e.id)),
    [events, myAssignedEventIds, paidEventIds],
  )

  // Band A uses the doubly-filtered list; Band B (a late/unverified claim)
  // deliberately browses every event for the date/program, unfiltered.
  const pickerEvents = band === 'A' ? bandAEvents : events

  const locationOptions = useMemo(() => {
    const distinctIds = Array.from(new Set(pickerEvents.map((e) => e.location_id)))
    return distinctIds
      // The event's own copy covers a location that's since been deactivated.
      .map((id) => locationsById.get(id) ?? pickerEvents.find((e) => e.location_id === id)?.locations)
      .filter((l): l is LocationRow => !!l)
      .map((l) => ({ label: l.name, value: l.id }))
  }, [pickerEvents, locationsById])

  const eventOptions = useMemo(
    () =>
      pickerEvents
        .filter((e) => e.location_id === locationId)
        .map((e) => ({
          label: `${e.session_name || 'Untitled session'}${e.start_time ? ` (${dayjs(`2000-01-01T${e.start_time}`).format('h:mm A')}${e.end_time ? ` – ${dayjs(`2000-01-01T${e.end_time}`).format('h:mm A')}` : ''})` : ''}`,
          value: e.id,
        })),
    [pickerEvents, locationId],
  )

  const locationPlaceholder =
    locationOptions.length > 0
      ? 'Select a location'
      : eventsQuery.isLoading
        ? 'Loading sessions…'
        : eventsQuery.isError
          ? "Couldn't load the sessions"
          : events.length > 0
            ? 'None of the sessions this day are yours to log'
            : 'Nothing on the calendar for this date and program'

  const pickedEvent: EventRow | SessionOption | undefined =
    ownSession ?? pickerEvents.find((e) => e.id === eventId)
  // AP back-to-back: early minutes stop at the coach's previous session there.
  const pickedPrevious = useCoachPreviousEnd(coachId, pickedEvent)
  const selectedEvent = pickedEvent ? { ...pickedEvent, coach_previous_end: pickedPrevious.previousEnd } : undefined
  const selectedLocation = pickedEvent?.locations ?? (locationId ? locationsById.get(locationId) : undefined)
  const resolvedHours =
    selectedProgram && selectedEvent && pickedPrevious.ready
      ? resolveEventHours(selectedProgram, selectedEvent, selectedLocation)
      : null
  // Entries record the paid window (R3), so start/end agree with hours.
  const selectedWindow =
    selectedProgram && selectedEvent && pickedPrevious.ready ? paidWindow(selectedProgram, selectedEvent) : null
  const otherHours = timeSpanHours(
    otherStart?.format('HH:mm:ss') ?? null,
    otherEnd?.format('HH:mm:ss') ?? null,
  )
  const directHours = timeSpanHours(
    directStart?.format('HH:mm:ss') ?? null,
    directEnd?.format('HH:mm:ss') ?? null,
  )
  const directFlatHours = directFlatMinutes != null ? directFlatMinutes / 60 : null

  const pickSession = (session: SessionOption) => {
    const own = !!list.sessions?.yours.some((s) => s.id === session.id)
    setChoice(session.id)
    setEntryDate(dayjs(session.event_date))
    setLocationId(own ? session.location_id : null)
    setEventId(own ? session.id : null)
    setDateEntered(false)
    setNotOnCalendar(false)
  }

  const pickFromList = (value: string) => {
    const session = [...(list.sessions?.yours ?? []), ...(list.sessions?.unlisted ?? [])].find((s) => s.id === value)
    if (session) {
      pickSession(session)
      return
    }
    setChoice(value) // OTHER or EARLIER: ask for the date
    setLocationId(null)
    setEventId(null)
    setDateEntered(false)
    setNotOnCalendar(false)
  }

  const enterDate = (value: Dayjs) => {
    setEntryDate(value)
    setDateEntered(true)
    setNotOnCalendar(false)
    // Other is only for dates that can still be logged directly.
    setLocationId(classifyDate(bands, value.format('YYYY-MM-DD')) === 'A' ? OTHER : null)
    setEventId(null)
    setBandBReason('')
  }

  const pickProgram = (value: string) => {
    const isSession = programs.find((p) => p.id === value)?.entry_mode === 'session'
    // A date that came from the session list doesn't carry over.
    if (isListMode && !isEditMode) setEntryDate(dayjs())
    setProgramId(value)
    setEventId(null)
    setBandBReason('')
    if (isEditMode && isSession) {
      // Still a typed-in entry on the same date, now under another program.
      setChoice(OTHER)
      enterDate(entryDate)
    } else {
      setChoice(null)
      setLocationId(null)
      setDateEntered(false)
      setNotOnCalendar(false)
    }
  }

  const resetForm = () => {
    setEntryDate(dayjs())
    setChoice(null)
    setDateEntered(false)
    setNotOnCalendar(false)
    setProgramId(null)
    setLocationId(null)
    setEventId(null)
    setOtherSessionName('')
    setOtherStart(null)
    setOtherEnd(null)
    setDirectStart(null)
    setDirectEnd(null)
    setDirectFlatMinutes(null)
    setReimbursementAmount(null)
    setNotes('')
    setBandBReason('')
  }

  const canSubmit = (() => {
    if (!coachId || !programId) return false
    if (isReimbursement) return !!notes.trim() && reimbursementAmount != null && reimbursementAmount > 0
    if (isDirectFlat) return !!notes.trim() && directFlatMinutes != null
    if (isDirectTime) return !!directStart && !!directEnd && directHours != null
    if (isListMode && !ownSession && !showOtherForm) return false
    if (isSessionMode && band === 'A') {
      if (locationId === OTHER) return !!otherSessionName.trim() && !!otherStart && !!otherEnd && otherHours != null
      return !!locationId && !!eventId && resolvedHours != null
    }
    return false
  })()

  const handleSubmit = async () => {
    if (!coachId || !programId || !selectedProgram) return
    setSubmitting(true)
    try {
      // The schedule may have changed since the list was loaded. Only a
      // session this coach is still listed on can be logged directly.
      if (ownSession) {
        let fresh: ClaimableSessions
        try {
          fresh = await list.reload()
        } catch (e) {
          message.error(`Couldn't save: ${(e as Error).message}`)
          return
        }
        if (!fresh.yours.some((s) => s.id === ownSession.id)) {
          message.warning(
            fresh.unlisted.some((s) => s.id === ownSession.id)
              ? "You're no longer listed on this session. Pick it again to send it for review."
              : 'This session was just canceled, logged or claimed. Pick again.',
          )
          setChoice(null)
          setEventId(null)
          setLocationId(null)
          return
        }
      }

      let payload: Record<string, unknown>
      if (isReimbursement) {
        payload = {
          coach_id: coachId,
          program_id: programId,
          event_id: null,
          location_id: null,
          entry_date: entryDate.format('YYYY-MM-DD'),
          start_time: null,
          end_time: null,
          hours: null,
          flat_amount: reimbursementAmount,
          session_name: selectedProgram.name,
          notes: notes || null,
          status: 'pending',
        }
      } else if (isDirectFlat) {
        payload = {
          coach_id: coachId,
          program_id: programId,
          event_id: null,
          location_id: null,
          entry_date: entryDate.format('YYYY-MM-DD'),
          start_time: null,
          end_time: null,
          hours: directFlatHours,
          flat_amount: null,
          session_name: directFlatMinutes != null ? `${directFlatMinutes} minute session` : null,
          notes: notes || null,
          status: 'pending',
        }
      } else if (isDirectTime) {
        payload = {
          coach_id: coachId,
          program_id: programId,
          event_id: null,
          location_id: null,
          entry_date: entryDate.format('YYYY-MM-DD'),
          start_time: directStart?.format('HH:mm:ss'),
          end_time: directEnd?.format('HH:mm:ss'),
          hours: directHours,
          flat_amount: null,
          session_name: selectedProgram.name,
          notes: notes || null,
          status: 'pending',
        }
      } else if (locationId === OTHER) {
        payload = {
          coach_id: coachId,
          program_id: programId,
          event_id: null,
          location_id: null,
          entry_date: entryDate.format('YYYY-MM-DD'),
          start_time: otherStart?.format('HH:mm:ss'),
          end_time: otherEnd?.format('HH:mm:ss'),
          hours: otherHours,
          flat_amount: null,
          session_name: otherSessionName.trim(),
          notes: notes || null,
          status: 'pending',
        }
      } else {
        payload = {
          coach_id: coachId,
          program_id: programId,
          event_id: eventId,
          location_id: locationId,
          entry_date: entryDate.format('YYYY-MM-DD'),
          start_time: selectedWindow?.start ?? null,
          end_time: selectedEvent?.end_time ?? null,
          hours: resolvedHours,
          flat_amount: null,
          session_name: selectedEvent?.session_name ?? null,
          notes: notes || null,
          status: 'pending',
        }
      }

      const { error } = isEditMode
        ? await supabaseClient.from('timesheet_entries').update(payload).eq('id', editId)
        : await supabaseClient.from('timesheet_entries').insert(payload)
      if (error) {
        message.error(`Couldn't save: ${error.message}`)
        return
      }
      message.success(isEditMode ? 'Entry updated' : 'Session logged')
      invalidate({ resource: 'timesheet_entries', invalidates: ['all'] })
      if (isEditMode || isConfirmMode) {
        navigate('/my-sessions')
      } else {
        resetForm()
      }
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmitBandB = !!programId && !!locationId && !!eventId && !!bandBReason.trim()

  const handleBandBSubmit = async () => {
    if (!coachId || !canSubmitBandB) return
    setBandBSubmitting(true)
    try {
      const { error } = await supabaseClient.from('payment_claims').insert({
        coach_id: coachId,
        claim_type: 'late_event',
        event_id: eventId,
        program_id: programId,
        location_id: locationId,
        reason: bandBReason.trim(),
        status: 'pending',
      })
      if (error) {
        message.error(
          error.code === '23505' ? "You already have a pending claim for this event." : `Couldn't submit: ${error.message}`,
        )
        return
      }
      message.success('Sent to an admin for review.')
      resetForm()
    } finally {
      setBandBSubmitting(false)
    }
  }

  const isFixedHoursCorrection = correctionProgramResult
    ? FIXED_HOURS_HALF.has(correctionProgramResult.name) || FIXED_HOURS_FULL.has(correctionProgramResult.name)
    : false
  const correctionScheduledHours =
    correctionEvent && correctionProgramResult && correctionPrevious.ready
      ? resolveEventHours(correctionProgramResult, correctionEvent, locationsById.get(correctionEvent.location_id))
      : null
  const correctionRequestedHours = isFixedHoursCorrection
    ? correctionHoursInput
    : timeSpanHours(correctionStart?.format('HH:mm:ss') ?? null, correctionEnd?.format('HH:mm:ss') ?? null)
  const canSubmitCorrection =
    !!correctionReason.trim() && correctionRequestedHours != null && correctionRequestedHours > 0

  const handleSubmitCorrection = async () => {
    if (!coachId || !correctionEventResult || !canSubmitCorrection) return
    setCorrectionSubmitting(true)
    try {
      const payload = {
        coach_id: coachId,
        claim_type: 'hours_correction',
        event_id: correctionEventResult.id,
        entry_id: existingEntry?.id ?? null,
        program_id: correctionEventResult.program_id,
        location_id: correctionEventResult.location_id,
        scheduled_hours: correctionScheduledHours,
        requested_hours: correctionRequestedHours,
        reason: correctionReason.trim(),
        status: 'pending',
      }
      // Resubmitting while a correction is already pending updates it in
      // place rather than inserting a second row -- there's nothing useful
      // about keeping the coach's first, since-revised attempt around, and
      // the partial unique index would reject a second insert anyway.
      const { error } = existingClaim
        ? await supabaseClient.from('payment_claims').update(payload).eq('id', existingClaim.id)
        : await supabaseClient.from('payment_claims').insert(payload)
      if (error) {
        message.error(`Couldn't submit: ${error.message}`)
        return
      }
      message.success(
        existingClaim ? 'Correction request updated.' : 'Correction request sent to an admin for review.',
      )
      navigate('/my-sessions')
    } finally {
      setCorrectionSubmitting(false)
    }
  }

  // Deactivated coaches are read-only (RLS refuses the write anyway, 0023);
  // say so up front instead of letting them fill out a form that can't save.
  if (isInactiveCoach(identity)) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Log a Session</Typography.Title>
        <Typography.Paragraph type="secondary">Your account is inactive, so new sessions can't be logged.</Typography.Paragraph>
      </div>
    )
  }

  if (isEditMode && editEntryQuery.isLoading) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Edit Entry</Typography.Title>
        <Card loading />
      </div>
    )
  }

  if (isConfirmMode && confirmEventQuery.isLoading) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Confirm Hours</Typography.Title>
        <Card loading />
      </div>
    )
  }

  if (
    isCorrectionMode &&
    (correctionEventQuery.isLoading ||
      correctionProgramQuery.isLoading ||
      existingEntryQuery.isLoading ||
      existingClaimQuery.isLoading)
  ) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Request a Correction</Typography.Title>
        <Card loading />
      </div>
    )
  }

  // Sessions before cutover were handled in the old Sheets system -- RLS
  // rejects any coach write dated before it, so say so up front rather than
  // letting the coach fill out a form that can only fail on submit.
  const lockedDate = isEditMode
    ? editEntry?.entry_date
    : isConfirmMode
      ? confirmEventResult?.event_date
      : isCorrectionMode
        ? correctionEventResult?.event_date
        : undefined
  if (!settingsLoading && lockedDate && isBeforeCutover(lockedDate, cutoverDate)) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>
          {isEditMode ? 'Edit Entry' : isConfirmMode ? 'Confirm Hours' : 'Request a Correction'}
        </Typography.Title>
        <Alert
          type="info"
          showIcon
          message={`This session is from before ${dayjs(cutoverDate).format('MMM D, YYYY')}, when payroll still ran in the old timesheet system.`}
          description="It can't be logged or changed here. If something about it is wrong, contact an admin."
        />
      </div>
    )
  }

  if (isEditMode && editEntry?.status === 'paid') {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Edit Entry</Typography.Title>
        <Alert
          type="warning"
          showIcon
          message="This entry has already been paid and can no longer be edited."
        />
      </div>
    )
  }

  // The real self-service bypass this closes: switching Location to "Other"
  // mid-edit used to let a coach unlink a session-linked entry from its
  // event and substitute arbitrary hours with zero review. Blocking the
  // whole interactive form for event-linked entries makes that switch
  // unreachable, rather than only patching the fields that happen not to
  // exist for this path today. "Request a correction" is the only way to
  // change hours on an event-linked entry from here on.
  if (isEditMode && editEntry && editEntry.event_id) {
    const program = programs.find((p) => p.id === editEntry.program_id)
    const location = editEntry.location_id ? locationsById.get(editEntry.location_id) : undefined
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Edit Entry</Typography.Title>
        <Card>
          <Typography.Paragraph type="secondary">
            This entry is linked to a scheduled event, so its date, program, location, and hours
            can't be edited directly here. Use "Request a correction" if the scheduled hours are
            wrong.
          </Typography.Paragraph>
          <p>
            <strong>Date:</strong> {editEntry.entry_date}
          </p>
          <p>
            <strong>Program:</strong> {program?.name ?? '—'}
          </p>
          <p>
            <strong>Location:</strong> {location?.name ?? '—'}
          </p>
          <p>
            <strong>Session:</strong> {editEntry.session_name ?? '—'}
          </p>
          <p>
            <strong>Hours:</strong> {editEntry.hours != null ? editEntry.hours.toFixed(2) : '—'}
          </p>
          <Space>
            <Link to={`/log-session/correct/${editEntry.event_id}`}>
              <Button type="primary">Request a correction</Button>
            </Link>
            <Button onClick={() => navigate('/my-sessions')}>Back</Button>
          </Space>
        </Card>
      </div>
    )
  }

  if (isCorrectionMode) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Request a Correction</Typography.Title>
        <Card>
          <Typography.Paragraph type="secondary">
            {correctionEventResult?.event_date} — {correctionProgramResult?.name}
            {correctionEventResult?.session_name ? ` — ${correctionEventResult.session_name}` : ''}. Scheduled
            hours: {correctionScheduledHours != null ? correctionScheduledHours.toFixed(2) : 'unknown'}. Every
            correction request is reviewed by an admin before it changes anything.
          </Typography.Paragraph>
          {existingClaim && (
            <Alert
              style={{ marginBottom: 16 }}
              type="info"
              showIcon
              message="You already have a pending correction request for this session. Submitting will update it, not create a second one."
            />
          )}
          <Form layout="vertical">
            {isFixedHoursCorrection ? (
              <Form.Item label="Proposed hours" required>
                <InputNumber
                  min={0}
                  step={0.25}
                  style={{ width: '100%' }}
                  value={correctionHoursInput ?? undefined}
                  onChange={(value) => setCorrectionHoursInput(value)}
                />
              </Form.Item>
            ) : (
              <>
                <Form.Item label="Proposed start time" required>
                  <SessionTimePicker
                    style={{ width: '100%' }}
                    value={correctionStart}
                    onChange={setCorrectionStart}
                  />
                </Form.Item>
                <Form.Item label="Proposed end time" required>
                  <SessionTimePicker
                    style={{ width: '100%' }}
                    value={correctionEnd}
                    onChange={setCorrectionEnd}
                  />
                </Form.Item>
                {correctionRequestedHours != null && (
                  <Form.Item label="Proposed hours">
                    <Input readOnly value={`${correctionRequestedHours.toFixed(2)} hrs`} />
                  </Form.Item>
                )}
              </>
            )}
            <Form.Item label="Reason" required>
              <Input.TextArea
                rows={3}
                placeholder="Why are the scheduled hours wrong?"
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
              />
            </Form.Item>
            <Space>
              <Button
                type="primary"
                disabled={!canSubmitCorrection}
                loading={correctionSubmitting}
                onClick={handleSubmitCorrection}
              >
                Send for review
              </Button>
              <Button onClick={() => navigate('/my-sessions')}>Cancel</Button>
            </Space>
          </Form>
        </Card>
      </div>
    )
  }

  const showSharedNotesAndSubmit = isListMode
    ? !!ownSession || showOtherForm
    : !isSessionMode || band === 'A'
  // Dates before the list starts, if cutover allows any.
  const hasEarlierDates = !!window && (!cutoverDate || cutoverDate < window.start)

  const hoursField = (
    <Form.Item label="Hours">
      <Input readOnly value={resolvedHours != null ? `${resolvedHours.toFixed(2)} hrs` : 'Unable to calculate'} />
      {resolvedHours == null && (
        <Alert
          style={{ marginTop: 8 }}
          type="warning"
          showIcon
          message="This location is missing hour data -- contact an admin before submitting."
        />
      )}
      {selectedWindow && selectedWindow.earlyMinutes > 0 && selectedWindow.start && selectedWindow.end && (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 4 }}>
          Paid {dayjs(`2000-01-01T${selectedWindow.start}`).format('h:mm A')} –{' '}
          {dayjs(`2000-01-01T${selectedWindow.end}`).format('h:mm A')} (includes {selectedWindow.earlyMinutes} min before
          the start)
        </Typography.Text>
      )}
    </Form.Item>
  )

  const programField = (
    <Form.Item label="Program" required>
      <Select
        aria-label="Program"
        placeholder="Select a program"
        value={programId ?? undefined}
        options={programs.map((p) => ({ label: p.name, value: p.id }))}
        onChange={pickProgram}
      />
    </Form.Item>
  )

  return (
    <div style={{ maxWidth: 560 }}>
      <Typography.Title level={3}>
        {isEditMode ? 'Edit Entry' : isConfirmMode ? 'Confirm Hours' : 'Log a Session'}
      </Typography.Title>

      <Card>
        <Form layout="vertical">
          {!isConfirmMode && programField}

          {(isConfirmMode || (!!programId && !isSessionMode)) && (
            <Form.Item label={isSessionMode && band === 'C' ? 'Approximate date' : 'Date'} required>
              <DatePicker
                aria-label="Date"
                style={{ width: '100%' }}
                value={entryDate}
                disabledDate={(d) => d.isAfter(dayjs(), 'day') || isBeforeCutover(d.format('YYYY-MM-DD'), cutoverDate)}
                onChange={(value) => {
                  setEntryDate(value ?? dayjs())
                  if (!isConfirmMode) return
                  setProgramId(null)
                  setLocationId(null)
                  setEventId(null)
                  setBandBReason('')
                }}
                allowClear={false}
              />
            </Form.Item>
          )}

          {isConfirmMode && programField}

          {isSessionMode && (periodsQuery.isLoading || (isListMode && !listReady)) && (
            <Card loading style={{ marginBottom: 16 }} />
          )}

          {isListMode && listReady && window && (
            <SessionPicker
              sessions={list.sessions}
              isLoading={list.isLoading}
              error={list.error}
              onRetry={() => list.reload().catch(() => undefined)}
              programName={selectedProgram?.name ?? ''}
              window={window}
              value={listChoice === EARLIER ? null : listChoice}
              onChange={pickFromList}
              yoursOnly={isEditMode}
            />
          )}

          {isListMode && listReady && window && hasEarlierDates && !isEditMode && !askDate && (
            <Typography.Paragraph>
              <Button type="link" style={{ padding: 0, height: 'auto', whiteSpace: 'normal' }} onClick={() => pickFromList(EARLIER)}>
                Coached it before {dayjs(window.start).format('MMM D')}? Enter the date
              </Button>
            </Typography.Paragraph>
          )}

          {askDate && (
            <Form.Item label={datedBand === 'C' ? 'Approximate date' : 'Date'} required>
              <DatePicker
                aria-label="Date"
                style={{ width: '100%' }}
                placeholder="When was it?"
                value={dateEntered ? entryDate : null}
                disabledDate={(d) => {
                  const date = d.format('YYYY-MM-DD')
                  return (
                    date > today ||
                    isBeforeCutover(date, cutoverDate) ||
                    (listChoice === EARLIER && !!window && date >= window.start)
                  )
                }}
                onChange={(value) => value && enterDate(value)}
                allowClear={false}
              />
            </Form.Item>
          )}

          {hasSameDay && !notOnCalendar && (
            <IsItOneOfThese
              date={entryDate.format('YYYY-MM-DD')}
              yours={sameDay.yours}
              unlisted={sameDay.unlisted}
              isEdit={isEditMode}
              onPick={pickSession}
              onNone={() => setNotOnCalendar(true)}
            />
          )}

          {ownSession && (
            <>
              <Typography.Paragraph type="secondary">
                {dateLabel(ownSession.event_date)}, {timeLabel(ownSession.start_time, ownSession.end_time)} at{' '}
                {ownSession.locations?.name ?? 'a location not set yet'}: {ownSession.session_name || 'Untitled session'}
              </Typography.Paragraph>
              {hoursField}
            </>
          )}

          {unlistedSession && coachId && !isEditMode && (
            <UnlistedSessionClaim
              key={unlistedSession.id}
              coachId={coachId}
              session={unlistedSession}
              programName={selectedProgram?.name ?? ''}
              reload={list.reload}
              onSent={resetForm}
              onGone={() => setChoice(null)}
            />
          )}

          {isConfirmMode && isSessionMode && !periodsQuery.isLoading && band === 'A' && (
            <>
              <Form.Item label="Location" required>
                <Select
                  placeholder={locationPlaceholder}
                  value={locationId ?? undefined}
                  options={[...locationOptions, { label: 'Other (not on the calendar)', value: OTHER }]}
                  onChange={(value) => {
                    setLocationId(value)
                    setEventId(null)
                  }}
                />
              </Form.Item>

              {locationId && locationId !== OTHER && (
                <Form.Item label="Session / Team" required>
                  <Select
                    placeholder="Select a session"
                    value={eventId ?? undefined}
                    options={eventOptions}
                    onChange={(value) => setEventId(value)}
                  />
                </Form.Item>
              )}

              {locationId && locationId !== OTHER && eventId && hoursField}
            </>
          )}

          {isSessionMode && band === 'A' && showOtherForm && (
            <>
              <Form.Item label="Session name" required>
                <Input
                  placeholder="What was this session?"
                  value={otherSessionName}
                  onChange={(e) => setOtherSessionName(e.target.value)}
                />
              </Form.Item>
              <Form.Item label="Start time" required>
                <SessionTimePicker
                  style={{ width: '100%' }}
                  value={otherStart}
                  onChange={setOtherStart}
                />
              </Form.Item>
              <Form.Item label="End time" required>
                <SessionTimePicker
                  style={{ width: '100%' }}
                  value={otherEnd}
                  onChange={setOtherEnd}
                />
              </Form.Item>
              {otherStart && otherEnd && (
                <Form.Item label="Hours">
                  <Input readOnly value={otherHours != null ? `${otherHours.toFixed(2)} hrs` : 'Invalid range'} />
                </Form.Item>
              )}
            </>
          )}

          {isSessionMode && !periodsQuery.isLoading && datedBand === 'B' && (
            <>
              <Alert
                style={{ marginBottom: 16 }}
                type="info"
                showIcon
                message="This date is outside the current logging window. Submitting here sends it to an admin for review before it's payable."
              />
              <Form.Item label="Location" required>
                <Select
                  placeholder={locationPlaceholder}
                  value={locationId ?? undefined}
                  options={locationOptions}
                  onChange={(value) => {
                    setLocationId(value)
                    setEventId(null)
                  }}
                />
              </Form.Item>
              {locationId && (
                <Form.Item label="Session / Team" required>
                  <Select
                    placeholder="Select a session"
                    value={eventId ?? undefined}
                    options={eventOptions}
                    onChange={(value) => setEventId(value)}
                  />
                </Form.Item>
              )}
              <Form.Item label="Reason" required>
                <Input.TextArea
                  rows={3}
                  placeholder="Why are you logging this late?"
                  aria-label="Reason"
                  value={bandBReason}
                  onChange={(e) => setBandBReason(e.target.value)}
                />
              </Form.Item>
              <Space>
                <Button
                  type="primary"
                  disabled={!canSubmitBandB}
                  loading={bandBSubmitting}
                  onClick={handleBandBSubmit}
                >
                  Send for review
                </Button>
              </Space>
            </>
          )}

          {isSessionMode && !periodsQuery.isLoading && datedBand === 'C' && coachId && (
            <BandCUnstructuredClaimForm
              coachId={coachId}
              programId={programId!}
              date={entryDate}
              onSubmitted={resetForm}
            />
          )}

          {isDirectTime && (
            <>
              <Form.Item label="Start time" required>
                <SessionTimePicker
                  style={{ width: '100%' }}
                  value={directStart}
                  onChange={setDirectStart}
                />
              </Form.Item>
              <Form.Item label="End time" required>
                <SessionTimePicker
                  style={{ width: '100%' }}
                  value={directEnd}
                  onChange={setDirectEnd}
                />
              </Form.Item>
              {directStart && directEnd && (
                <Form.Item label="Hours">
                  <Input readOnly value={directHours != null ? `${directHours.toFixed(2)} hrs` : 'Invalid range'} />
                </Form.Item>
              )}
            </>
          )}

          {isDirectFlat && (
            <>
              <Form.Item label="Session length" required>
                <Select
                  placeholder="Select session length"
                  value={directFlatMinutes ?? undefined}
                  options={DIRECT_FLAT_DURATIONS}
                  onChange={(value) => setDirectFlatMinutes(value)}
                />
              </Form.Item>
              {directFlatMinutes != null && (
                <Form.Item label="Hours">
                  <Input readOnly value={`${directFlatHours!.toFixed(2)} hrs`} />
                </Form.Item>
              )}
            </>
          )}

          {isReimbursement && (
            <Form.Item label="Amount" required>
              <InputNumber
                min={0.01}
                step={0.01}
                style={{ width: '100%' }}
                addonBefore="$"
                value={reimbursementAmount ?? undefined}
                onChange={(value) => setReimbursementAmount(value)}
              />
            </Form.Item>
          )}

          {programId && showSharedNotesAndSubmit && (
            <Form.Item label="Notes" required={isDirectFlat || isReimbursement}>
              <Input.TextArea
                rows={3}
                placeholder={
                  isReimbursement
                    ? 'What did you buy? (e.g. "Ice for camp, 3 bags")'
                    : isDirectFlat
                      ? 'Who was this session for?'
                      : 'Optional'
                }
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Form.Item>
          )}

          {showSharedNotesAndSubmit && (
            <Space>
              <Button type="primary" disabled={!canSubmit} loading={submitting} onClick={handleSubmit}>
                {isEditMode ? 'Save changes' : isConfirmMode ? 'Confirm' : 'Submit'}
              </Button>
              {(isEditMode || isConfirmMode) && (
                <Button onClick={() => navigate('/my-sessions')}>Cancel</Button>
              )}
            </Space>
          )}
        </Form>
      </Card>
    </div>
  )
}
