import { Alert, Button, Space, Typography } from 'antd'

import { dateLabel, timeLabel, whereLabel, type SessionOption } from '../../utility/claimableSessions'

// "Other (not on the calendar)": before the coach types a session in, show
// what is on the calendar for that program and date.
export const IsItOneOfThese = ({
  date,
  yours,
  unlisted,
  isEdit,
  onPick,
  onNone,
}: {
  date: string
  yours: SessionOption[]
  unlisted: SessionOption[]
  // Editing a typed-in entry: it can be switched to one of the coach's own
  // sessions, but not into a claim (the entry would stay behind and pay too).
  isEdit: boolean
  onPick: (session: SessionOption) => void
  onNone: () => void
}) => {
  const row = (s: SessionOption, listed: boolean) => (
    <Button
      key={s.id}
      block
      disabled={isEdit && !listed}
      style={{ height: 'auto', padding: '8px 12px', textAlign: 'left', whiteSpace: 'normal', justifyContent: 'flex-start' }}
      onClick={() => onPick(s)}
    >
      <span>
        <strong>{timeLabel(s.start_time, s.end_time)}</strong> · {whereLabel(s)}
        {!listed && (
          <>
            <br />
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              You're not listed on this one
            </Typography.Text>
          </>
        )}
      </span>
    </Button>
  )

  return (
    <Alert
      style={{ marginBottom: 16 }}
      type="info"
      message={<strong>Is it one of these?</strong>}
      description={
        <Space direction="vertical" style={{ width: '100%' }}>
          <span>These are on the calendar for {dateLabel(date)}:</span>
          {yours.map((s) => row(s, true))}
          {unlisted.map((s) => row(s, false))}
          {isEdit && unlisted.length > 0 && (
            <span>
              If it's one you're not listed on, delete this entry in My Sessions, then use "Don't see something you
              coached?".
            </span>
          )}
          <Button type="link" style={{ padding: 0 }} onClick={onNone}>
            No, it's something else
          </Button>
        </Space>
      }
    />
  )
}
