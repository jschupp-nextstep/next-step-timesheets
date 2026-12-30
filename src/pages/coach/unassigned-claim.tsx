import { useGetIdentity, useList } from '@refinedev/core'
import { Card, Typography } from 'antd'
import { useNavigate } from 'react-router'

import { coachIdOf, type Identity } from '../../providers/authProvider'
import { computeBands, type PayPeriod } from '../../utils/payPeriods'
import { useAppSettings } from '../../utility/appSettings'
import { claimWindow, easternToday } from '../../utility/claimableSessions'
import { EventClaimForm } from './EventClaimForm'

// Claim a session you coached but weren't listed on (or nobody was). Log a
// Session offers the same list; this page is the direct way in.
export const UnassignedClaim = () => {
  const navigate = useNavigate()
  const { data: identity } = useGetIdentity<Identity>()
  const coachId = coachIdOf(identity)

  const { result: periodsResult, query: periodsQuery } = useList<PayPeriod>({
    resource: 'pay_periods',
    sorters: [{ field: 'start_date', order: 'asc' }],
    pagination: { pageSize: 500 },
  })
  const { cutoverDate, isLoading: settingsLoading } = useAppSettings()
  const today = easternToday()
  const window = claimWindow(computeBands(periodsResult?.data ?? [], today), cutoverDate, today)

  if (periodsQuery.isLoading || settingsLoading) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Don't See Something You Coached?</Typography.Title>
        <Card loading />
      </div>
    )
  }

  if (!window || !coachId) {
    return (
      <div style={{ maxWidth: 560 }}>
        <Typography.Title level={3}>Don't See Something You Coached?</Typography.Title>
        <Card>
          <Typography.Paragraph>
            Pay periods haven't been configured for today — contact an admin.
          </Typography.Paragraph>
        </Card>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 560 }}>
      <Typography.Title level={3}>Don't See Something You Coached?</Typography.Title>
      <Card>
        <EventClaimForm coachId={coachId} window={window} onSubmitted={() => navigate('/my-sessions')} />
      </Card>
    </div>
  )
}
