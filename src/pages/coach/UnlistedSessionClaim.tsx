import { useState } from 'react'
import { useInvalidate } from '@refinedev/core'
import { Alert, App, Button, Descriptions, Form, Input } from 'antd'

import { dateLabel, timeLabel, type ClaimableSessions, type SessionOption } from '../../utility/claimableSessions'
import { supabaseClient } from '../../utility/supabaseClient'

// A session on the calendar that this coach isn't listed on. The details come
// from the schedule and can't be changed; it always goes to payment_claims
// for review, never straight into timesheet_entries.
export const UnlistedSessionClaim = ({
  coachId,
  session,
  programName,
  reload,
  onSent,
  onGone,
}: {
  coachId: string
  session: SessionOption
  programName: string
  reload: () => Promise<ClaimableSessions>
  onSent: () => void
  // The schedule changed while the page was open: pick again.
  onGone: () => void
}) => {
  const { message } = App.useApp()
  const invalidate = useInvalidate()
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async () => {
    if (!reason.trim()) return
    setSubmitting(true)
    try {
      let fresh: ClaimableSessions
      try {
        fresh = await reload()
      } catch (e) {
        message.error(`Couldn't submit: ${(e as Error).message}`)
        return
      }
      if (!fresh.unlisted.some((s) => s.id === session.id)) {
        message.warning(
          fresh.yours.some((s) => s.id === session.id)
            ? "You've just been added to this session. Pick it again under Your sessions."
            : 'This session was just canceled, logged or claimed. Pick again.',
        )
        onGone()
        return
      }
      const { error } = await supabaseClient.from('payment_claims').insert({
        coach_id: coachId,
        claim_type: 'unassigned_claim',
        event_id: session.id,
        program_id: session.program_id,
        location_id: session.location_id,
        reason: reason.trim(),
        status: 'pending',
      })
      if (error) {
        message.error(
          error.code === '23505' ? 'You already have a pending claim for this session.' : `Couldn't submit: ${error.message}`,
        )
        return
      }
      message.success('Sent to an admin for review.')
      invalidate({ resource: 'payment_claims', invalidates: ['all'] })
      onSent()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Alert
        style={{ marginBottom: 16 }}
        type="info"
        showIcon
        message="You're not listed on this session, so Next Step reviews it before it's paid."
      />
      <Descriptions
        style={{ marginBottom: 16 }}
        size="small"
        bordered
        column={1}
        items={[
          { key: 'date', label: 'Date', children: dateLabel(session.event_date) },
          { key: 'time', label: 'Time', children: timeLabel(session.start_time, session.end_time) },
          { key: 'program', label: 'Program', children: programName },
          { key: 'location', label: 'Location', children: session.locations?.name ?? 'Not set' },
          { key: 'session', label: 'Session', children: session.session_name || 'Untitled session' },
        ]}
      />
      <Form.Item label="Reason" required>
        <Input.TextArea
          aria-label="Reason"
          rows={3}
          placeholder='Why did you coach it? (e.g. "Covered for Pat")'
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Form.Item>
      <Button type="primary" disabled={!reason.trim()} loading={submitting} onClick={handleSubmit}>
        Send for review
      </Button>
    </>
  )
}
