import { useState } from 'react'
import { useList } from '@refinedev/core'
import { Alert, Button, DatePicker, Form, Select } from 'antd'
import dayjs from 'dayjs'
import { Link } from 'react-router'

import { sessionsOn, type SessionOption } from '../../utility/claimableSessions'
import { useClaimableSessions } from '../../utility/useClaimableSessions'
import type { DateRange } from '../../utils/payPeriods'
import { IsItOneOfThese } from './IsItOneOfThese'
import { OffScheduleForm } from './OffScheduleForm'
import { SessionPicker } from './SessionPicker'
import { OTHER } from './sessionChoice'
import { UnlistedSessionClaim } from './UnlistedSessionClaim'

type ProgramRow = { id: string; name: string }

// "Don't see something you coached?" -- the same session list as Log a
// Session. A session the coach isn't listed on becomes an unassigned_claim;
// one they are listed on goes to Confirm hours instead; Other (not on the
// calendar) is typed in and sent for review.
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
  // Only for Other: the date, and "No, it's something else".
  const [date, setDate] = useState<string | null>(null)
  const [notOnCalendar, setNotOnCalendar] = useState(false)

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

  const pick = (value: string | null) => {
    setChoice(value)
    setDate(null)
    setNotOnCalendar(false)
  }
  const sameDay = choice === OTHER && date && sessions ? sessionsOn(sessions, date) : { yours: [], unlisted: [] }
  const askWhich = sameDay.yours.length + sameDay.unlisted.length > 0 && !notOnCalendar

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
            pick(null)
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
          onChange={pick}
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
          onGone={() => pick(null)}
        />
      )}

      {choice === OTHER && (
        <Form.Item
          label="Date"
          required
          extra={
            <>
              Before {dayjs(window.start).format('MMM D')}? Use <Link to="/log-session">Log a Session</Link>.
            </>
          }
        >
          <DatePicker
            aria-label="Date"
            style={{ width: '100%' }}
            placeholder="When was it?"
            value={date ? dayjs(date) : null}
            disabledDate={(d) => d.format('YYYY-MM-DD') < window.start || d.format('YYYY-MM-DD') > window.end}
            onChange={(d) => {
              if (!d) return
              setDate(d.format('YYYY-MM-DD'))
              setNotOnCalendar(false)
            }}
            allowClear={false}
          />
        </Form.Item>
      )}

      {askWhich && date && (
        <IsItOneOfThese
          date={date}
          yours={sameDay.yours}
          unlisted={sameDay.unlisted}
          onPick={(s: SessionOption) => pick(s.id)}
          onNone={() => setNotOnCalendar(true)}
        />
      )}

      {choice === OTHER && programId && date && sessions && !askWhich && (
        <OffScheduleForm coachId={coachId} programId={programId} date={date} onSent={onSubmitted} />
      )}
    </Form>
  )
}
