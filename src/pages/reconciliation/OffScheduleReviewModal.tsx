import { useCallback, useEffect, useState } from 'react'
import { useInvalidate, useList } from '@refinedev/core'
import { Alert, App, Button, Descriptions, Form, Input, Modal, Popconfirm, Select, Space } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'

import { SessionTimePicker } from '../../components/SessionTimePicker'
import { dateLabel, timeLabel } from '../../utility/claimableSessions'
import { otherWork, scheduledLabel, type CoachClaim, type DayEntry, type OtherWork, type ScheduledSession } from '../../utility/offSchedule'
import { scheduleErrorMessage } from '../../utility/scheduleActions'
import { endTimeError } from '../../utility/sessionTimes'
import { supabaseClient } from '../../utility/supabaseClient'
import { timeSpanHours } from '../../utils/hours'

export type OffScheduleClaim = {
  id: string
  coach_id: string
  program_id: string
  location_id: string | null
  location_other: string | null
  approx_date: string | null
  start_time: string | null
  end_time: string | null
  session_name: string | null
  notes: string | null
  replaces_entry_id: string | null
  updated_at: string
  programs: { name: string } | null
  locations: { name: string } | null
}

const TYPED = '__typed__'

type Checks = { scheduled: ScheduledSession[]; entries: DayEntry[]; claims: CoachClaim[] }

async function loadChecks(claim: OffScheduleClaim): Promise<Checks> {
  const [scheduled, entries, claims] = await Promise.all([
    supabaseClient
      .from('events')
      .select(
        'id, start_time, end_time, session_name, locations(name), event_assignments(coach_id, coaches!event_assignments_coach_id_fkey(name))',
      )
      .eq('program_id', claim.program_id)
      .eq('event_date', claim.approx_date)
      .eq('is_cancelled', false)
      .order('start_time')
      .order('id'),
    supabaseClient
      .from('timesheet_entries')
      .select('id, start_time, end_time, session_name, status, admin_flag, programs(name, entry_mode)')
      .eq('coach_id', claim.coach_id)
      .eq('entry_date', claim.approx_date)
      .order('id'),
    supabaseClient
      .from('payment_claims')
      .select(
        'id, claim_type, entry_id, approx_date, start_time, end_time, session_name, programs(name), events(event_date, start_time, end_time, session_name)',
      )
      .eq('coach_id', claim.coach_id)
      .eq('status', 'pending')
      .order('id'),
  ])
  const error = scheduled.error ?? entries.error ?? claims.error
  if (error) throw new Error(error.message)
  return {
    scheduled: (scheduled.data ?? []) as unknown as ScheduledSession[],
    entries: (entries.data ?? []) as unknown as DayEntry[],
    claims: (claims.data ?? []) as unknown as CoachClaim[],
  }
}

const list = (items: { key: string; text: string }[]) => (
  <ul style={{ margin: 0, paddingInlineStart: 18 }}>
    {items.map((i) => (
      <li key={i.key}>{i.text}</li>
    ))}
  </ul>
)
const workItem = (w: OtherWork) => ({ key: w.key, text: w.span.start ? `${timeLabel(w.span.start, w.span.end)}: ${w.label}` : w.label })

// Review one claim for a session that isn't on the schedule: correct the
// times or location if needed, then approve (makes the timesheet entry) or
// deny. Mount with key={claim.id}.
export const OffScheduleReviewModal = ({
  claim,
  coachName,
  onClose,
  onDecided,
}: {
  claim: OffScheduleClaim
  coachName: string
  onClose: () => void
  onDecided: () => void
}) => {
  const { message } = App.useApp()
  const invalidate = useInvalidate()
  const [start, setStart] = useState<Dayjs | null>(claim.start_time ? dayjs(`2000-01-01T${claim.start_time}`) : null)
  const [end, setEnd] = useState<Dayjs | null>(claim.end_time ? dayjs(`2000-01-01T${claim.end_time}`) : null)
  const [place, setPlace] = useState<string>(claim.location_id ?? TYPED)
  const [placeOther, setPlaceOther] = useState(claim.location_other ?? '')
  const [checks, setChecks] = useState<Checks | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [saving, setSaving] = useState<'approve' | 'deny' | null>(null)

  const { result: locationsResult } = useList<{ id: string; name: string; is_active: boolean }>({
    resource: 'locations',
    sorters: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 500 },
  })
  const locationOptions = [
    { label: 'Not in the list (typed in)', value: TYPED },
    ...(claim.location_id && !(locationsResult?.data ?? []).some((l) => l.id === claim.location_id)
      ? [{ label: claim.locations?.name ?? 'The location sent', value: claim.location_id }]
      : []),
    ...(locationsResult?.data ?? [])
      .filter((l) => (l.is_active && l.name !== 'Location TBD') || l.id === claim.location_id)
      .map((l) => ({ label: l.name, value: l.id })),
  ]

  const check = useCallback(async () => {
    try {
      const fresh = await loadChecks(claim)
      setChecks(fresh)
      setCheckError(null)
      return fresh
    } catch (e) {
      setChecks(null)
      setCheckError((e as Error).message)
      return null
    }
  }, [claim])
  useEffect(() => {
    check()
  }, [check])

  const startTime = start?.format('HH:mm:00') ?? null
  const endTime = end?.format('HH:mm:00') ?? null
  const hours = timeSpanHours(startTime, endTime)
  const timeError = start && end ? endTimeError(start, end) : null
  const warningsFor = (c: Checks) => ({
    scheduled: c.scheduled.map((s) => ({ key: s.id, text: scheduledLabel(s) })),
    ...otherWork(
      { id: claim.id, date: claim.approx_date ?? '', replaces_entry_id: claim.replaces_entry_id },
      { start: startTime, end: endTime },
      c.entries,
      c.claims,
    ),
  })
  const warnings = checks ? warningsFor(checks) : null
  const canApprove = !!checks && hours != null && (place !== TYPED || !!placeOther.trim())

  const done = (text: string) => {
    message.success(text)
    invalidate({ resource: 'timesheet_entries', invalidates: ['all'] })
    onDecided()
  }

  const approve = async () => {
    if (!checks || !canApprove) return
    setSaving('approve')
    try {
      // Something may have been added since this was opened.
      const shown = JSON.stringify(warningsFor(checks))
      const fresh = await check()
      if (!fresh) return
      if (JSON.stringify(warningsFor(fresh)) !== shown) {
        message.warning('The warnings just changed. Check them, then approve again.')
        return
      }
      const { error } = await supabaseClient.rpc('approve_off_schedule_claim', {
        p_claim_id: claim.id,
        p_seen: claim.updated_at,
        p_start_time: startTime,
        p_end_time: endTime,
        p_location_id: place === TYPED ? null : place,
        p_location_other: place === TYPED ? placeOther.trim() : null,
      })
      if (error) {
        message.error({ content: scheduleErrorMessage(error), duration: 6 })
        return
      }
      done(claim.replaces_entry_id ? 'Approved. The entry was updated.' : 'Approved. The entry is ready to pay.')
    } finally {
      setSaving(null)
    }
  }

  const deny = async () => {
    setSaving('deny')
    try {
      const { data: auth } = await supabaseClient.auth.getUser()
      const { data, error } = await supabaseClient
        .from('payment_claims')
        .update({ status: 'denied', reviewed_by: auth.user?.id ?? null, reviewed_at: new Date().toISOString() })
        .eq('id', claim.id)
        .eq('status', 'pending')
        .eq('updated_at', claim.updated_at)
        .select('id')
      if (error) {
        message.error(`Couldn't save the decision: ${error.message}`)
        return
      }
      if (!data?.length) {
        message.warning('This claim changed after you opened it. Check it again.')
        onDecided()
        return
      }
      done('Claim denied')
    } finally {
      setSaving(null)
    }
  }

  return (
    <Modal
      open
      title={claim.replaces_entry_id ? 'Change to an approved session' : "Session that isn't on the schedule"}
      onCancel={onClose}
      footer={
        <Space wrap>
          <Button onClick={onClose}>Close</Button>
          <Popconfirm title="Deny this claim?" description="It won't be paid. The coach sees it as denied." okText="Deny" onConfirm={deny}>
            <Button danger loading={saving === 'deny'} disabled={saving === 'approve'}>
              Deny
            </Button>
          </Popconfirm>
          <Button type="primary" disabled={!canApprove || saving === 'deny'} loading={saving === 'approve'} onClick={approve}>
            Approve{hours != null ? ` ${hours.toFixed(2)} hrs` : ''}
          </Button>
        </Space>
      }
    >
      <Descriptions
        style={{ marginBottom: 16 }}
        size="small"
        bordered
        column={1}
        items={[
          { key: 'coach', label: 'Coach', children: coachName },
          { key: 'date', label: 'Date', children: claim.approx_date ? dateLabel(claim.approx_date) : '—' },
          { key: 'program', label: 'Program', children: claim.programs?.name ?? '—' },
          { key: 'session', label: 'Session', children: claim.session_name },
          {
            key: 'sent',
            label: 'Sent as',
            children: `${timeLabel(claim.start_time, claim.end_time)} at ${claim.locations?.name ?? claim.location_other ?? '—'}`,
          },
          { key: 'note', label: 'Note', children: claim.notes || '—' },
        ]}
      />

      {claim.replaces_entry_id && (
        <Alert
          style={{ marginBottom: 16 }}
          type="info"
          showIcon
          message="You approved this session before. Approving this updates that entry; it doesn't add a second one."
        />
      )}
      {checkError && (
        <Alert
          style={{ marginBottom: 16 }}
          type="error"
          showIcon
          message="Couldn't check the schedule and this coach's other work, so it can't be approved yet."
          description={checkError}
          action={<Button onClick={() => check()}>Try again</Button>}
        />
      )}
      {warnings && warnings.scheduled.length > 0 && (
        <Alert
          style={{ marginBottom: 16 }}
          type="warning"
          showIcon
          message={`${claim.programs?.name ?? 'This program'} is on the schedule that day. Is it one of these?`}
          description={list(warnings.scheduled)}
        />
      )}
      {warnings && warnings.overlapping.length > 0 && (
        <Alert
          style={{ marginBottom: 16 }}
          type="warning"
          showIcon
          message={`${coachName} already has something at this time`}
          description={list(warnings.overlapping.map(workItem))}
        />
      )}
      {warnings && warnings.untimed.length > 0 && (
        <Alert
          style={{ marginBottom: 16 }}
          type="info"
          showIcon
          message="Also that day, with no times to compare"
          description={list(warnings.untimed.map(workItem))}
        />
      )}

      <Form layout="vertical">
        <Form.Item label="Start time" required>
          <SessionTimePicker style={{ width: '100%' }} value={start} onChange={setStart} />
        </Form.Item>
        <Form.Item
          label="End time"
          required
          validateStatus={timeError ? 'error' : undefined}
          help={timeError ?? undefined}
          extra={hours != null ? `Pays ${hours.toFixed(2)} hrs, exactly these times (no early minutes added)` : undefined}
        >
          <SessionTimePicker style={{ width: '100%' }} value={end} onChange={setEnd} />
        </Form.Item>
        <Form.Item
          label="Location"
          required
          extra={place === TYPED ? 'Saved in the entry’s notes. A weekly rate set for one location only matches a location from the list.' : undefined}
        >
          <Select aria-label="Location" value={place} onChange={setPlace} options={locationOptions} showSearch optionFilterProp="label" />
        </Form.Item>
        {place === TYPED && (
          <Form.Item label="Where?" required>
            <Input aria-label="Where?" value={placeOther} onChange={(e) => setPlaceOther(e.target.value)} />
          </Form.Item>
        )}
      </Form>
    </Modal>
  )
}
