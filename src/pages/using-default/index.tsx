import { useState } from 'react'
import { Alert, Button, Table, Tag, Typography } from 'antd'
import dayjs from 'dayjs'
import { Link } from 'react-router'

import { SetRateModal, type SettingRate } from '../../components/SetRateModal'
import { describeDefault } from '../../utility/payroll'
import { useUsingDefault } from '../../utility/useUsingDefault'
import type { UsingDefaultRow } from '../../utility/usingDefault'

// Admin only: every coach + program with work coming up or not yet paid and
// no rate of its own, so the real rates can be filled in before payroll.
export const UsingDefault = () => {
  const { rows, error, refetch } = useUsingDefault()
  const [setting, setSetting] = useState<SettingRate | null>(null)
  const now = (r: UsingDefaultRow) => (r.defaultRate ? describeDefault(r.defaultRate) : 'no rate')

  return (
    <div style={{ maxWidth: 1000 }}>
      <Typography.Title level={3}>Using the default</Typography.Title>
      <Typography.Paragraph type="secondary">
        Coaches with an upcoming session or an unpaid entry in a program they have no rate for. They'd be paid their
        default rate; “No rate” can't be paid at all. Set the real rate here and the row goes away. Sessions covered by a
        weekly rate aren't listed.
      </Typography.Paragraph>
      {error && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={`Couldn't load the list: ${error}`}
          action={
            <Button size="small" onClick={refetch}>
              Try again
            </Button>
          }
        />
      )}
      <Table<UsingDefaultRow>
        size="small"
        rowKey="key"
        loading={!rows && !error}
        dataSource={rows ?? []}
        pagination={false}
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: error ? ' ' : 'Every upcoming session and unpaid entry has its own rate.' }}
        columns={[
          { title: 'Coach', render: (_, r) => <Link to={`/coaches/show/${r.coachId}`}>{r.coachName}</Link> },
          { title: 'Program', dataIndex: 'programName' },
          { title: 'Paid now', render: (_, r) => <Tag color={r.defaultRate ? 'orange' : 'red'}>{r.defaultRate ? now(r) : 'No rate'}</Tag> },
          { title: 'Upcoming', dataIndex: 'upcoming', align: 'right' },
          { title: 'Unpaid', dataIndex: 'unpaid', align: 'right' },
          { title: 'First session', render: (_, r) => dayjs(r.firstDate).format('ddd M/D/YYYY') },
          {
            title: '',
            render: (_, r) => (
              <Button
                size="small"
                onClick={() =>
                  setSetting({
                    coachId: r.coachId,
                    coachName: r.coachName,
                    programId: r.programId,
                    programName: r.programName,
                    from: r.firstDate,
                    now: now(r),
                  })
                }
              >
                Set rate…
              </Button>
            ),
          },
        ]}
      />
      <SetRateModal
        target={setting}
        onClose={() => setSetting(null)}
        onDone={() => {
          setSetting(null)
          refetch()
        }}
      />
    </div>
  )
}
