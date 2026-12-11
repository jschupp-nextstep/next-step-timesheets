import { useEffect, useState } from 'react'
import { Card, Table, Tag, Typography } from 'antd'
import dayjs from 'dayjs'

import { supabaseClient } from '../../utility/supabaseClient'

// The last urgent schedule-change alerts (0044), so a send can be checked
// without the database. Status: pending (waiting 2 minutes for more changes),
// sending, sent (Resend accepted it), failed, skipped (no key or address).

type Alert = {
  id: string
  first_change_at: string
  scheduler_name: string | null
  scheduler_email: string
  subject: string | null
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped'
  sent_to: string | null
  error: string | null
  changes: { what: string }[]
}

const COLOR = { pending: 'blue', sending: 'gold', sent: 'green', failed: 'red', skipped: 'default' } as const

export const RecentAlerts = () => {
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void supabaseClient
      .from('schedule_alerts')
      .select('id, first_change_at, scheduler_name, scheduler_email, subject, status, sent_to, error, changes')
      .order('first_change_at', { ascending: false })
      .limit(20)
      .then(({ data, error: e }) => {
        setError(e ? e.message : null)
        setAlerts((data ?? []) as Alert[])
      })
  }, [])

  return (
    <Card title="Recent schedule alerts" size="small" style={{ marginTop: 16, maxWidth: 900 }}>
      {error ? (
        <Typography.Text type="danger">{error} -- has migration 0044 been run?</Typography.Text>
      ) : (
        <Table dataSource={alerts} rowKey="id" size="small" pagination={false} scroll={{ x: true }} locale={{ emptyText: 'No alerts yet' }}>
          <Table.Column title="When" render={(_, a: Alert) => dayjs(a.first_change_at).format('MMM D, h:mm A')} />
          <Table.Column title="Scheduler" render={(_, a: Alert) => a.scheduler_name ?? a.scheduler_email} />
          <Table.Column
            title="What changed"
            render={(_, a: Alert) => (
              <>
                {a.subject && <div>{a.subject}</div>}
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {a.changes.map((c) => c.what).join(' · ')}
                </Typography.Text>
              </>
            )}
          />
          <Table.Column
            title="Status"
            render={(_, a: Alert) => (
              <>
                <Tag color={COLOR[a.status]}>{a.status}</Tag>
                {a.sent_to && a.status === 'sent' && <div style={{ fontSize: 12 }}>to {a.sent_to}</div>}
                {a.error && (
                  <Typography.Text type="danger" style={{ fontSize: 12 }}>
                    {a.error}
                  </Typography.Text>
                )}
              </>
            )}
          />
        </Table>
      )}
    </Card>
  )
}
