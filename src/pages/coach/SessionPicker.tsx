import { Alert, Button, Card, Form, Select, Typography } from 'antd'

import {
  matchesSearch,
  sessionListMessage,
  whenLabel,
  whereLabel,
  type ClaimableSessions,
  type SessionOption,
} from '../../utility/claimableSessions'
import type { DateRange } from '../../utils/payPeriods'
import { OTHER } from './sessionChoice'

type Option = { value: string; label: string; session?: SessionOption }

// On a phone a search box opens the keyboard over the list, so only offer it
// once the list is long enough to need it.
const SEARCH_FROM = 10

const toOption = (s: SessionOption): Option => ({ value: s.id, label: `${whenLabel(s)} · ${whereLabel(s)}`, session: s })

// One program's sessions, newest first: the coach's own, then the ones they
// aren't listed on, then "Other". Used by Log a Session and "Don't see
// something you coached?".
export const SessionPicker = ({
  sessions,
  isLoading,
  error,
  onRetry,
  programName,
  window,
  value,
  onChange,
  yoursOnly,
}: {
  sessions: ClaimableSessions | null
  isLoading: boolean
  error: string | null
  onRetry: () => void
  programName: string
  window: DateRange
  value: string | null
  onChange: (value: string) => void
  // Editing an entry: it can't be turned into a claim from there.
  yoursOnly?: boolean
}) => {
  if (error) {
    return (
      <Alert
        style={{ marginBottom: 16 }}
        type="error"
        showIcon
        message="Couldn't load the sessions."
        description={error}
        action={<Button onClick={onRetry}>Try again</Button>}
      />
    )
  }
  if (isLoading || !sessions) return <Card loading style={{ marginBottom: 16 }} />

  const unlisted = yoursOnly ? [] : sessions.unlisted
  const options = [
    ...(sessions.yours.length > 0 ? [{ label: 'Your sessions', options: sessions.yours.map(toOption) }] : []),
    ...(unlisted.length > 0 ? [{ label: "Sessions you're not listed on", options: unlisted.map(toOption) }] : []),
    ...(yoursOnly ? [] : [{ value: OTHER, label: 'Other (not on the calendar)' }]),
  ]
  const message = yoursOnly
    ? "If it's not one of your sessions here, delete this entry in My Sessions, then use Log a Session."
    : sessionListMessage(sessions, programName, window)

  return (
    <Form.Item label="Session" required extra={message}>
      <Select<string, Option | { label: string; options: Option[] }>
        aria-label="Session"
        placeholder="Pick the session you coached"
        value={value ?? undefined}
        options={options}
        onChange={onChange}
        listHeight={400}
        showSearch={sessions.yours.length + unlisted.length >= SEARCH_FROM}
        filterOption={(input, option) => {
          if (!option || 'options' in option) return false // a heading: its sessions are checked one by one
          return !option.session || matchesSearch(option.session, input)
        }}
        optionRender={(option) => {
          const session = (option.data as Option).session
          if (!session) return option.label
          return (
            <div style={{ whiteSpace: 'normal' }}>
              <div>{whenLabel(session)}</div>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                {whereLabel(session)}
              </Typography.Text>
            </div>
          )
        }}
      />
    </Form.Item>
  )
}
