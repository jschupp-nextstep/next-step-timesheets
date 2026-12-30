import { useState } from 'react'
import { useList } from '@refinedev/core'
import { Alert, Button, Form, Select } from 'antd'
import { Link } from 'react-router'

import { useClaimableSessions } from '../../utility/useClaimableSessions'
import type { DateRange } from '../../utils/payPeriods'
import { SessionPicker } from './SessionPicker'
import { OTHER } from './sessionChoice'
import { UnlistedSessionClaim } from './UnlistedSessionClaim'

type ProgramRow = { id: string; name: string }

// "Don't see something you coached?" -- the same session list as Log a
// Session. A session the coach isn't listed on becomes an unassigned_claim;
// one they are listed on goes to Confirm hours instead.
export const EventClaimForm = ({
  coachId,
  window,
  onSubmitted,
}: {
  coachId: string
  window: DateRange
  onSubmitted: () => void
}) => {
  const [programId, setProgramId] = useState<string | null>(null)
  const [choice, setChoice] = useState<string | null>(null)

  const { result: programsResult } = useList<ProgramRow>({
    resource: 'programs',
    filters: [
      { field: 'is_active', operator: 'eq', value: true },
      { field: 'entry_mode', operator: 'eq', value: 'session' },
    ],
    sorters: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 100 },
  })
  const programs = programsResult?.data ?? []
  const programName = programs.find((p) => p.id === programId)?.name ?? ''

  const { sessions, isLoading, error, reload } = useClaimableSessions(coachId, programId, window)
  const mine = sessions?.yours.find((s) => s.id === choice)
  const unlisted = sessions?.unlisted.find((s) => s.id === choice)

  return (
    <Form layout="vertical">
      <Alert
        style={{ marginBottom: 16 }}
        type="info"
        showIcon
        message="Coached a session you weren't listed on? Pick it here. Next Step reviews it before it's paid."
      />

      <Form.Item label="Program" required>
        <Select
          aria-label="Program"
          placeholder="Select a program"
          value={programId ?? undefined}
          options={programs.map((p) => ({ label: p.name, value: p.id }))}
          onChange={(value) => {
            setProgramId(value)
            setChoice(null)
          }}
        />
      </Form.Item>

      {programId && (
        <SessionPicker
          sessions={sessions}
          isLoading={isLoading}
          error={error}
          onRetry={() => reload().catch(() => undefined)}
          programName={programName}
          window={window}
          value={choice}
          onChange={setChoice}
        />
      )}

      {mine && (
        <Alert
          type="success"
          showIcon
          message="You're listed on this session, so you can log it now."
          action={
            <Link to={`/log-session/confirm/${mine.id}`}>
              <Button type="primary">Confirm hours</Button>
            </Link>
          }
        />
      )}

      {unlisted && (
        <UnlistedSessionClaim
          key={unlisted.id}
          coachId={coachId}
          session={unlisted}
          programName={programName}
          reload={reload}
          onSent={onSubmitted}
          onGone={() => setChoice(null)}
        />
      )}

      {choice === OTHER && (
        <Alert
          type="info"
          showIcon
          message="Not on the calendar? Use Log a Session."
          description={`Pick ${programName}, then "Other (not on the calendar)".`}
          action={
            <Link to="/log-session">
              <Button type="primary">Log a Session</Button>
            </Link>
          }
        />
      )}
    </Form>
  )
}
