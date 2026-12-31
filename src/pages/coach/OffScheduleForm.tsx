import { useState } from 'react'
import { useInvalidate, useList } from '@refinedev/core'
import { Alert, App, Button, Form, Input, Select, Space } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'

import { SessionTimePicker } from '../../components/SessionTimePicker'
import { endTimeError } from '../../utility/sessionTimes'
import { supabaseClient } from '../../utility/supabaseClient'
import { timeSpanHours } from '../../utils/hours'

const ELSEWHERE = '__elsewhere__'

export type OffScheduleValues = {
  location_id: string | null
  location_other: string | null
  start_time: string | null
  end_time: string | null
  session_name: string | null
  notes: string | null
}

const toTime = (t: string | null | undefined): Dayjs | null => (t ? dayjs(`2000-01-01T${t}`) : null)

// A session that isn't on the schedule. Always a payment_claims row for
// review ('off_schedule', 0047), never a timesheet entry -- the database
// refuses that from a coach (0048). Program and date come from the page.
export const OffScheduleForm = ({
  coachId,
  programId,
  date,
  initial,
  claimId,
  replacesEntryId,
  onSent,
  onCancel,
}: {
  coachId: string
  programId: string
  date: string
  initial?: OffScheduleValues
  // Fixing a claim that's still waiting.
  claimId?: string
  // Changing a session that was already approved.
  replacesEntryId?: string
  onSent: () => void
  onCancel?: () => void
}) => {
  const { message } = App.useApp()
  const invalidate = useInvalidate()
  const [place, setPlace] = useState<string | null>(initial?.location_id ?? (initial?.location_other ? ELSEWHERE : null))
  const [placeOther, setPlaceOther] = useState(initial?.location_other ?? '')
  const [start, setStart] = useState<Dayjs | null>(toTime(initial?.start_time))
  const [end, setEnd] = useState<Dayjs | null>(toTime(initial?.end_time))
  const [name, setName] = useState(initial?.session_name ?? '')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [submitting, setSubmitting] = useState(false)

  const { result: locationsResult, query: locationsQuery } = useList<{ id: string; name: string; is_active: boolean }>({
    resource: 'locations',
    sorters: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 500 },
  })
  const locations = (locationsResult?.data ?? []).filter(
    (l) => (l.is_active && l.name !== 'Location TBD') || l.id === initial?.location_id,
  )

  const startTime = start?.format('HH:mm:00') ?? null
  const endTime = end?.format('HH:mm:00') ?? null
  const hours = timeSpanHours(startTime, endTime)
  const timeError = start && end ? endTimeError(start, end) : null
  const canSubmit = !!place && (place !== ELSEWHERE || !!placeOther.trim()) && hours != null && !!name.trim()

  const handleSubmit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      const values = {
        program_id: programId,
        approx_date: date,
        location_id: place === ELSEWHERE ? null : place,
        location_other: place === ELSEWHERE ? placeOther.trim() : null,
        start_time: startTime,
        end_time: endTime,
        session_name: name.trim(),
        notes: notes.trim() || null,
      }
      // .select() so an edit that changed nothing (just approved or denied)
      // isn't reported as sent.
      const { data, error } = claimId
        ? await supabaseClient.from('payment_claims').update(values).eq('id', claimId).eq('status', 'pending').select('id')
        : await supabaseClient
            .from('payment_claims')
            .insert({
              ...values,
              coach_id: coachId,
              claim_type: 'off_schedule',
              event_id: null,
              replaces_entry_id: replacesEntryId ?? null,
              status: 'pending',
            })
            .select('id')
      if (error) {
        message.error(
          error.code === '23505'
            ? 'You already sent this one, and it’s waiting for review. You can edit it in My Sessions.'
            : `Couldn't send: ${error.message}`,
        )
        return
      }
      invalidate({ resource: 'payment_claims', invalidates: ['all'] })
      if (!data?.length) {
        message.warning('This was just reviewed, so it can’t be edited any more. See My Sessions.')
        return
      }
      message.success('Sent to Justin to review.')
      onSent()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Form.Item label="Location" required>
        <Select
          aria-label="Location"
          placeholder={locationsQuery.isLoading ? 'Loading locations…' : 'Where was it?'}
          value={place ?? undefined}
          onChange={setPlace}
          showSearch
          // "Somewhere else" stays in the list whatever is typed.
          filterOption={(input, option) =>
            option?.value === ELSEWHERE || !!option?.label.toLowerCase().includes(input.toLowerCase())
          }
          options={[...locations.map((l) => ({ label: l.name, value: l.id })), { label: 'Somewhere else', value: ELSEWHERE }]}
        />
        {locationsQuery.isError && (
          <Alert
            style={{ marginTop: 8 }}
            type="error"
            showIcon
            message="Couldn't load the locations."
            action={<Button onClick={() => locationsQuery.refetch()}>Try again</Button>}
          />
        )}
      </Form.Item>
      {place === ELSEWHERE && (
        <Form.Item label="Where?" required>
          <Input
            aria-label="Where?"
            placeholder="Name of the field or town"
            value={placeOther}
            onChange={(e) => setPlaceOther(e.target.value)}
          />
        </Form.Item>
      )}
      <Form.Item label="Start time" required>
        <SessionTimePicker style={{ width: '100%' }} value={start} onChange={setStart} />
      </Form.Item>
      <Form.Item
        label="End time"
        required
        validateStatus={timeError ? 'error' : undefined}
        help={timeError ?? undefined}
        extra={hours != null ? `${hours.toFixed(2)} hrs` : undefined}
      >
        <SessionTimePicker style={{ width: '100%' }} value={end} onChange={setEnd} />
      </Form.Item>
      <Form.Item label="What was the session?" required>
        <Input
          aria-label="What was the session?"
          placeholder='e.g. "Extra U12 practice"'
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Form.Item>
      <Form.Item label="Note (optional)">
        <Input.TextArea aria-label="Note" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Form.Item>
      <Space>
        <Button type="primary" disabled={!canSubmit} loading={submitting} onClick={handleSubmit}>
          Send for review
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </Space>
    </>
  )
}
