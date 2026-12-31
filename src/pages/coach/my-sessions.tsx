import { useMemo, useState } from 'react'
import { useGetIdentity, useList, useDelete, useUpdate } from '@refinedev/core'
import { App, Button, Card, Empty, Input, Modal, Popconfirm, Segmented, Space, Table, Tag, Typography } from 'antd'
import { Link } from 'react-router'
import dayjs from 'dayjs'

import { timeLabel } from '../../utility/claimableSessions'
import { claimChanges } from '../../utility/offSchedule'
import { supabaseClient } from '../../utility/supabaseClient'
import { coachIdOf, type Identity } from '../../providers/authProvider'
import { EntryThread } from '../../components/EntryThread'
import { ADMIN_FLAG_LABEL } from '../../utility/entryFlags'
import { CANCELLATION_TIMING_LABEL } from '../../utility/scheduleChanges'
import type { AdminFlag } from '../../utility/payrollFilters'
import { isBeforeCutover, useAppSettings } from '../../utility/appSettings'

type EventAssignmentRow = {
  id: string
  event_id: string
  coach_confirmed_at: string | null
  events: {
    id: string
    event_date: string
    start_time: string | null
    end_time: string | null
    session_name: string | null
    is_cancelled: boolean
    cancellation_timing: string | null
    programs: { name: string } | null
    locations: { name: string } | null
  } | null
}

type NotYetLoggedRow = NonNullable<EventAssignmentRow['events']>
type UpcomingRow = NotYetLoggedRow & { assignmentId: string; coachConfirmedAt: string | null }

type SwapRequestRow = {
  id: string
  event_id: string
  reason: string | null
  status: 'pending' | 'approved' | 'denied'
  requested_at: string
  events: {
    event_date: string
    session_name: string | null
    programs: { name: string } | null
    locations: { name: string } | null
  } | null
}

const SWAP_STATUS_META: Record<SwapRequestRow['status'], { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'gold' },
  approved: { label: 'Approved', color: 'green' },
  denied: { label: 'Denied', color: 'red' },
}

type PaymentClaimRow = {
  id: string
  event_id: string | null
  claim_type: 'late_event' | 'unassigned_claim' | 'unstructured' | 'hours_correction' | 'off_schedule'
  approx_date: string | null
  // off_schedule only (0047)
  session_name: string | null
  start_time: string | null
  end_time: string | null
  location_other: string | null
  notes: string | null
  approved_start_time: string | null
  approved_end_time: string | null
  approved_location: string | null
  replaces_entry_id: string | null
  reason: string | null
  status: 'pending' | 'approved' | 'denied'
  requested_at: string
  events: {
    event_date: string
    session_name: string | null
    programs: { name: string } | null
    locations: { name: string } | null
  } | null
  programs: { name: string } | null
  locations: { name: string } | null
}

const CLAIM_STATUS_META: Record<PaymentClaimRow['status'], { label: string; color: string }> = {
  pending: { label: 'Waiting for review', color: 'gold' },
  approved: { label: 'Approved', color: 'green' },
  denied: { label: 'Denied', color: 'red' },
}

const CLAIM_TYPE_LABELS: Record<PaymentClaimRow['claim_type'], string> = {
  late_event: 'Late request',
  unassigned_claim: 'Unassigned claim',
  unstructured: 'Unverified claim',
  hours_correction: 'Hours correction',
  off_schedule: 'Not on the schedule',
}

type TimesheetEntryRow = {
  id: string
  entry_date: string
  start_time: string | null
  end_time: string | null
  hours: number | null
  flat_amount: number | null
  paid_rate: number | null
  paid_amount: number | null
  admin_flag: AdminFlag | null
  admin_flag_reason: string | null
  paid_rate_basis: string | null
  weekly_payment_id: string | null
  session_name: string | null
  notes: string | null
  status: 'pending' | 'paid'
  paid_date: string | null
  cutover_resolution: string | null
  event_id: string | null
  programs: { name: string; entry_mode: string } | null
  locations: { name: string } | null
}

const formatTimeRange = (start: string | null, end: string | null) => {
  if (!start) return ''
  const startLabel = dayjs(`2000-01-01T${start}`).format('h:mm A')
  if (!end) return startLabel
  return `${startLabel} – ${dayjs(`2000-01-01T${end}`).format('h:mm A')}`
}

const formatAmount = (row: TimesheetEntryRow) => {
  if (row.flat_amount != null) return `$${row.flat_amount.toFixed(2)}`
  return '—'
}

// Assignment data only exists where Sprocket actually tracks staff (Camp
// sessions) -- an Annual Program event never shows up here even when a
// coach worked it, since there's nothing to compare against. This view is
// a floor, not a full audit -- it can only surface gaps where we actually
// have something to check.
const ASSIGNMENT_LOOKBACK_DAYS = 90
const ASSIGNMENT_LOOKAHEAD_DAYS = 30

export const MySessions = () => {
  const { message } = App.useApp()
  const { data: identity } = useGetIdentity<Identity>()
  const coachId = coachIdOf(identity)
  const [tab, setTab] = useState<'current' | 'paid'>('current')
  const { mutate: deleteEntry } = useDelete()
  const { mutate: updateAssignment } = useUpdate()

  const [swapModalEvent, setSwapModalEvent] = useState<{ id: string; label: string } | null>(null)
  const [swapReason, setSwapReason] = useState('')
  const [submittingSwap, setSubmittingSwap] = useState(false)

  const minAssignmentDate = dayjs().subtract(ASSIGNMENT_LOOKBACK_DAYS, 'day').format('YYYY-MM-DD')
  const maxAssignmentDate = dayjs().add(ASSIGNMENT_LOOKAHEAD_DAYS, 'day').format('YYYY-MM-DD')
  const today = dayjs().format('YYYY-MM-DD')
  const { cutoverDate } = useAppSettings()

  const { result: assignmentsResult, query: assignmentsQuery } = useList<EventAssignmentRow>({
    resource: 'event_assignments',
    meta: {
      select:
        'id, event_id, coach_confirmed_at, events!inner(id, event_date, start_time, end_time, session_name, is_cancelled, cancellation_timing, programs(name), locations(name))',
    },
    filters: [
      { field: 'coach_id', operator: 'eq', value: coachId },
      { field: 'events.event_date', operator: 'gte', value: minAssignmentDate },
      { field: 'events.event_date', operator: 'lte', value: maxAssignmentDate },
    ],
    pagination: { pageSize: 200 },
    queryOptions: { enabled: !!coachId },
  })

  const { result: entriesResult, query: entriesQuery } = useList<TimesheetEntryRow>({
    resource: 'timesheet_entries',
    meta: { select: '*, programs(name, entry_mode), locations(name)' },
    filters: [{ field: 'coach_id', operator: 'eq', value: coachId }],
    sorters: [{ field: 'entry_date', order: 'desc' }],
    pagination: { pageSize: 500 },
    queryOptions: { enabled: !!coachId },
  })

  const {
    result: swapRequestsResult,
    query: swapRequestsQuery,
  } = useList<SwapRequestRow>({
    resource: 'swap_requests',
    meta: { select: '*, events(event_date, session_name, programs(name), locations(name))' },
    filters: [{ field: 'coach_id', operator: 'eq', value: coachId }],
    sorters: [{ field: 'requested_at', order: 'desc' }],
    pagination: { pageSize: 200 },
    queryOptions: { enabled: !!coachId },
  })

  const { result: paymentClaimsResult, query: paymentClaimsQuery } = useList<PaymentClaimRow>({
    resource: 'payment_claims',
    meta: {
      select: '*, events(event_date, session_name, programs(name), locations(name)), programs(name), locations(name)',
    },
    filters: [{ field: 'coach_id', operator: 'eq', value: coachId }],
    sorters: [{ field: 'requested_at', order: 'desc' }],
    pagination: { pageSize: 200 },
    queryOptions: { enabled: !!coachId },
  })

  const assignments = assignmentsResult?.data ?? []
  const entries = entriesResult?.data ?? []
  const swapRequests = swapRequestsResult?.data ?? []
  const paymentClaims = paymentClaimsResult?.data ?? []

  const pendingCorrectionEventIds = useMemo(
    () =>
      new Set(
        paymentClaims
          .filter((c) => c.claim_type === 'hours_correction' && c.status === 'pending')
          .map((c) => c.event_id),
      ),
    [paymentClaims],
  )

  // Changes sent for an approved session that wasn't on the schedule.
  const pendingChangeEntryIds = useMemo(
    () => new Set(paymentClaims.filter((c) => c.status === 'pending' && c.replaces_entry_id).map((c) => c.replaces_entry_id)),
    [paymentClaims],
  )

  const pendingSwapEventIds = useMemo(
    () => new Set(swapRequests.filter((r) => r.status === 'pending').map((r) => r.event_id)),
    [swapRequests],
  )

  const loggedEventIds = useMemo(
    () => new Set(entries.filter((e) => e.event_id).map((e) => e.event_id)),
    [entries],
  )

  const notYetLogged = useMemo(
    () =>
      assignments
        .filter(
          (a) => a.events && !a.events.is_cancelled && a.events.event_date <= today &&
            !isBeforeCutover(a.events.event_date, cutoverDate) &&
            !loggedEventIds.has(a.event_id),
        )
        .map((a) => a.events!)
        .sort((a, b) => b.event_date.localeCompare(a.event_date)),
    [assignments, loggedEventIds, today, cutoverDate],
  )

  const upcoming = useMemo(
    () =>
      assignments
        .filter(
          // R6: cancelled sessions stay listed (shown as cancelled) so a coach
          // can see a session was called off rather than it just vanishing.
          (a) => a.events && a.events.event_date > today && !loggedEventIds.has(a.event_id),
        )
        .map((a) => ({ ...a.events!, assignmentId: a.id, coachConfirmedAt: a.coach_confirmed_at }))
        .sort((a, b) => a.event_date.localeCompare(b.event_date)),
    [assignments, loggedEventIds, today],
  )

  const pendingEntries = useMemo(() => entries.filter((e) => e.status === 'pending'), [entries])
  // R4: entries Next Step put on hold with a question for this coach.
  const heldEntries = useMemo(() => pendingEntries.filter((e) => e.admin_flag === 'hold'), [pendingEntries])
  const paidEntries = useMemo(() => entries.filter((e) => e.status === 'paid'), [entries])
  // R7: sessions paid as part of a weekly rate carry $0 themselves; show the
  // week's payment instead (coaches can read their own weekly_payments).
  const { result: weeklyPaymentsResult } = useList<{ id: string; week_start: string; week_end: string; amount: number }>({
    resource: 'weekly_payments',
    pagination: { pageSize: 500 },
    queryOptions: { enabled: !!coachId },
  })
  const weeklyPaymentById = useMemo(
    () => new Map((weeklyPaymentsResult?.data ?? []).map((p) => [p.id, p])),
    [weeklyPaymentsResult?.data],
  )

  const isLoading = assignmentsQuery.isLoading || entriesQuery.isLoading

  const handleDelete = (id: string) => {
    deleteEntry({ resource: 'timesheet_entries', id })
  }

  const handleConfirmAttendance = (assignmentId: string) => {
    updateAssignment({
      resource: 'event_assignments',
      id: assignmentId,
      values: { coach_confirmed_at: new Date().toISOString() },
    })
  }

  const handleSubmitSwap = async () => {
    if (!coachId || !swapModalEvent || !swapReason.trim()) return
    setSubmittingSwap(true)
    try {
      const { error } = await supabaseClient.from('swap_requests').insert({
        coach_id: coachId,
        event_id: swapModalEvent.id,
        reason: swapReason.trim(),
      })
      if (error) {
        message.error(`Couldn't submit swap request: ${error.message}`)
        return
      }
      message.success('Swap request sent to an admin for review.')
      setSwapModalEvent(null)
      setSwapReason('')
      swapRequestsQuery.refetch()
    } finally {
      setSubmittingSwap(false)
    }
  }

  return (
    <div>
      <Typography.Title level={3}>My Sessions</Typography.Title>

      <Segmented
        style={{ marginBottom: 16 }}
        value={tab}
        onChange={(value) => setTab(value as 'current' | 'paid')}
        options={[
          { label: 'Current', value: 'current' },
          { label: 'Paid history', value: 'paid' },
        ]}
      />

      {tab === 'current' && (
        <>
          <Card title="Upcoming" style={{ marginBottom: 16 }} size="small" loading={isLoading}>
            {upcoming.length === 0 ? (
              <Empty
                description={`No upcoming assigned sessions in the next ${ASSIGNMENT_LOOKAHEAD_DAYS} days.`}
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            ) : (
              <Table<UpcomingRow> dataSource={upcoming} rowKey="assignmentId" pagination={false} size="small">
                <Table.Column dataIndex="event_date" title="Date" width={110} />
                <Table.Column title="Program" render={(_, row) => row.programs?.name ?? '—'} />
                <Table.Column title="Location" render={(_, row) => row.locations?.name ?? '—'} />
                <Table.Column dataIndex="session_name" title="Session" />
                <Table.Column
                  title="Time"
                  render={(_, row) => formatTimeRange(row.start_time, row.end_time)}
                />
                <Table.Column
                  title="Actions"
                  render={(_, row: UpcomingRow) =>
                    row.is_cancelled ? (
                      <Tag color="red">{CANCELLATION_TIMING_LABEL[row.cancellation_timing ?? ''] ?? 'Cancelled'}</Tag>
                    ) : (
                    <Space>
                      {row.coachConfirmedAt ? (
                        <Tag color="green">Confirmed</Tag>
                      ) : (
                        <Button size="small" onClick={() => handleConfirmAttendance(row.assignmentId)}>
                          I'll be there
                        </Button>
                      )}
                      {pendingSwapEventIds.has(row.id) ? (
                        <Tag color="gold">Swap requested</Tag>
                      ) : (
                        <Button
                          size="small"
                          onClick={() =>
                            setSwapModalEvent({ id: row.id, label: `${row.event_date} — ${row.programs?.name ?? 'session'}` })
                          }
                        >
                          Request swap
                        </Button>
                      )}
                    </Space>
                    )
                  }
                />
              </Table>
            )}
          </Card>

          <Card title="Not yet logged" style={{ marginBottom: 16 }} size="small" loading={isLoading}>
            {notYetLogged.length === 0 ? (
              <Empty
                description="Nothing outstanding -- every session you're scheduled for in the last 90 days has been logged."
                image={Empty.PRESENTED_IMAGE_SIMPLE}
              />
            ) : (
              <Table<NotYetLoggedRow>
                dataSource={notYetLogged}
                rowKey="id"
                pagination={false}
                size="small"
              >
                <Table.Column dataIndex="event_date" title="Date" width={110} />
                <Table.Column title="Program" render={(_, row) => row.programs?.name ?? '—'} />
                <Table.Column title="Location" render={(_, row) => row.locations?.name ?? '—'} />
                <Table.Column dataIndex="session_name" title="Session" />
                <Table.Column
                  title="Time"
                  render={(_, row) => formatTimeRange(row.start_time, row.end_time)}
                />
                <Table.Column
                  title="Actions"
                  render={(_, row: NotYetLoggedRow) => (
                    <Space>
                      {pendingCorrectionEventIds.has(row.id) ? (
                        <Tag color="gold">Correction pending</Tag>
                      ) : (
                        <>
                          <Link to={`/log-session/confirm/${row.id}`}>Confirm hours</Link>
                          <Link to={`/log-session/correct/${row.id}`}>Request a correction</Link>
                        </>
                      )}
                      {pendingSwapEventIds.has(row.id) ? (
                        <Tag color="gold">Swap requested</Tag>
                      ) : (
                        <Button
                          size="small"
                          onClick={() =>
                            setSwapModalEvent({ id: row.id, label: `${row.event_date} — ${row.programs?.name ?? 'session'}` })
                          }
                        >
                          Request swap
                        </Button>
                      )}
                    </Space>
                  )}
                />
              </Table>
            )}
          </Card>

          <Typography.Paragraph>
            <Link to="/my-sessions/unassigned-claim">Don't see something you coached?</Link>
          </Typography.Paragraph>

          {swapRequests.length > 0 && (
            <Card title="Swap requests" style={{ marginBottom: 16 }} size="small" loading={isLoading}>
              <Table<SwapRequestRow> dataSource={swapRequests} rowKey="id" pagination={false} size="small">
                <Table.Column
                  title="Date"
                  width={110}
                  render={(_, row) => row.events?.event_date ?? '—'}
                />
                <Table.Column title="Program" render={(_, row) => row.events?.programs?.name ?? '—'} />
                <Table.Column title="Location" render={(_, row) => row.events?.locations?.name ?? '—'} />
                <Table.Column title="Session" render={(_, row) => row.events?.session_name ?? '—'} />
                <Table.Column dataIndex="reason" title="Reason" render={(v) => v || '—'} />
                <Table.Column
                  title="Status"
                  render={(_, row: SwapRequestRow) => {
                    const meta = SWAP_STATUS_META[row.status]
                    return <Tag color={meta.color}>{meta.label}</Tag>
                  }}
                />
              </Table>
            </Card>
          )}

          {paymentClaims.length > 0 && (
            <Card title="Payment claims" style={{ marginBottom: 16 }} size="small" loading={paymentClaimsQuery.isLoading}>
              <Table<PaymentClaimRow> dataSource={paymentClaims} rowKey="id" pagination={false} size="small">
                <Table.Column
                  title="Date"
                  width={110}
                  render={(_, row: PaymentClaimRow) => row.events?.event_date ?? row.approx_date ?? '—'}
                />
                <Table.Column title="Type" render={(_, row: PaymentClaimRow) => CLAIM_TYPE_LABELS[row.claim_type]} />
                <Table.Column
                  title="Program"
                  render={(_, row: PaymentClaimRow) => row.events?.programs?.name ?? row.programs?.name ?? '—'}
                />
                <Table.Column
                  title="Location"
                  render={(_, row: PaymentClaimRow) => row.events?.locations?.name ?? row.locations?.name ?? row.location_other ?? '—'}
                />
                <Table.Column
                  title="Time"
                  render={(_, row: PaymentClaimRow) => (row.start_time ? timeLabel(row.start_time, row.end_time) : '—')}
                />
                <Table.Column
                  title="Details"
                  render={(_, row: PaymentClaimRow) =>
                    row.claim_type === 'off_schedule' ? (
                      <>
                        <div>{row.session_name}</div>
                        {row.notes && <Typography.Text type="secondary">{row.notes}</Typography.Text>}
                      </>
                    ) : (
                      row.reason || '—'
                    )
                  }
                />
                <Table.Column
                  title="Status"
                  render={(_, row: PaymentClaimRow) => {
                    const meta = CLAIM_STATUS_META[row.status]
                    const changes = claimChanges({ ...row, location: row.locations?.name ?? row.location_other })
                    return (
                      <Space direction="vertical" size={0}>
                        <Tag color={meta.color}>{meta.label}</Tag>
                        {changes && <Typography.Text type="secondary">Changed to {changes}</Typography.Text>}
                        {row.claim_type === 'off_schedule' && row.status === 'pending' && (
                          <Link to={`/my-sessions/claim/${row.id}`}>Edit</Link>
                        )}
                      </Space>
                    )
                  }}
                />
              </Table>
            </Card>
          )}

          {heldEntries.length > 0 && (
            <Card
              title={`Questions from Next Step (${heldEntries.length})`}
              style={{ marginBottom: 16, borderColor: '#faad14' }}
              size="small"
            >
              <Typography.Paragraph type="secondary">
                Next Step has a question about these sessions before paying them. Reply below -- they'll be paid once
                it's sorted out.
              </Typography.Paragraph>
              {heldEntries.map((e) => (
                <Card key={e.id} type="inner" size="small" style={{ marginBottom: 8 }} title={
                  <span>
                    {e.entry_date} · {e.programs?.name ?? '—'}
                    {e.session_name ? ` · ${e.session_name}` : ''} ·{' '}
                    {e.hours != null ? `${e.hours.toFixed(2)} hrs` : formatAmount(e)}
                  </span>
                }>
                  <EntryThread entryId={e.id} as="coach" canReply />
                </Card>
              ))}
            </Card>
          )}

          <Card
            title="Logged, pending payment"
            size="small"
            loading={isLoading}
            extra={
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Editable until paid
              </Typography.Text>
            }
          >
            {pendingEntries.length === 0 ? (
              <Empty description="No pending entries yet." image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Table dataSource={pendingEntries} rowKey="id" pagination={false} size="small">
                <Table.Column dataIndex="entry_date" title="Date" width={110} />
                <Table.Column
                  title="Program"
                  render={(_, row: TimesheetEntryRow) => row.programs?.name ?? '—'}
                />
                <Table.Column
                  title="Location"
                  render={(_, row: TimesheetEntryRow) => row.locations?.name ?? '—'}
                />
                <Table.Column dataIndex="session_name" title="Session" render={(v) => v || '—'} />
                <Table.Column
                  title="Hours"
                  render={(_, row: TimesheetEntryRow) => (row.hours != null ? row.hours.toFixed(2) : '—')}
                />
                <Table.Column title="Amount" render={(_, row: TimesheetEntryRow) => formatAmount(row)} />
                <Table.Column
                  title="Actions"
                  render={(_, row: TimesheetEntryRow) =>
                    // Flagged entries are locked (RLS refuses edits/deletes, 0025):
                    // show why instead of actions that would fail.
                    row.admin_flag === 'hold' ? (
                      <Tag color="gold">On hold -- see question above</Tag>
                    ) : row.admin_flag ? (
                      <Space direction="vertical" size={0}>
                        <Tag>Not paid: {ADMIN_FLAG_LABEL[row.admin_flag].toLowerCase()}</Tag>
                        {row.admin_flag_reason && (
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {row.admin_flag_reason}
                          </Typography.Text>
                        )}
                      </Space>
                    ) : (
                    <Space>
                      {row.event_id ? (
                        pendingCorrectionEventIds.has(row.event_id) ? (
                          <Tag color="gold">Correction pending</Tag>
                        ) : (
                          <Link to={`/log-session/correct/${row.event_id}`}>Request a correction</Link>
                        )
                      ) : row.programs?.entry_mode === 'session' ? (
                        // Approved after review: only a new claim can change it.
                        pendingChangeEntryIds.has(row.id) ? (
                          <Tag color="gold">Change waiting for review</Tag>
                        ) : (
                          <Link to={`/my-sessions/change/${row.id}`}>Send a change</Link>
                        )
                      ) : (
                        <Link to={`/log-session/edit/${row.id}`}>Edit</Link>
                      )}
                      <Popconfirm
                        title="Delete this entry?"
                        okText="Delete"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => handleDelete(row.id)}
                      >
                        <Button type="link" danger size="small" style={{ padding: 0 }}>
                          Delete
                        </Button>
                      </Popconfirm>
                    </Space>
                    )
                  }
                />
              </Table>
            )}
          </Card>
        </>
      )}

      {tab === 'paid' && (
        <Card title="Paid history" size="small" loading={isLoading}>
          {paidEntries.length === 0 ? (
            <Empty description="No paid entries yet." image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            <Table dataSource={paidEntries} rowKey="id" pagination={false} size="small">
              <Table.Column dataIndex="entry_date" title="Date" width={110} />
              <Table.Column
                title="Program"
                render={(_, row: TimesheetEntryRow) => row.programs?.name ?? '—'}
              />
              <Table.Column
                title="Location"
                render={(_, row: TimesheetEntryRow) => row.locations?.name ?? '—'}
              />
              <Table.Column dataIndex="session_name" title="Session" render={(v) => v || '—'} />
              <Table.Column
                title="Hours"
                render={(_, row: TimesheetEntryRow) => (row.hours != null ? row.hours.toFixed(2) : '—')}
              />
              <Table.Column
                title="Rate"
                render={(_, row: TimesheetEntryRow) => (row.paid_rate != null ? `$${row.paid_rate.toFixed(2)}/hr` : '—')}
              />
              <Table.Column
                title="Amount"
                render={(_, row: TimesheetEntryRow) => {
                  if (row.paid_rate_basis === 'weekly') {
                    const week = row.weekly_payment_id ? weeklyPaymentById.get(row.weekly_payment_id) : undefined
                    return week
                      ? `Weekly pay: $${week.amount.toFixed(2)} for ${dayjs(week.week_start).format('M/D')}–${dayjs(week.week_end).format('M/D')}`
                      : 'Weekly pay'
                  }
                  // What was actually paid, saved at payment (R8); older
                  // entries fall back to the flat amount, if any.
                  return row.paid_amount != null ? `$${row.paid_amount.toFixed(2)}` : formatAmount(row)
                }}
              />
              <Table.Column
                title="Paid"
                width={110}
                render={(_, row: TimesheetEntryRow) =>
                  row.cutover_resolution === 'paid_in_sheets' ? 'Old system' : row.paid_date || '—'
                }
              />
            </Table>
          )}
        </Card>
      )}

      <Modal
        title="Request a swap"
        open={!!swapModalEvent}
        onCancel={() => {
          setSwapModalEvent(null)
          setSwapReason('')
        }}
        onOk={handleSubmitSwap}
        okText="Send request"
        okButtonProps={{ disabled: !swapReason.trim(), loading: submittingSwap }}
      >
        <Typography.Paragraph type="secondary">
          {swapModalEvent?.label} -- an admin will review this and, if approved, remove you from the
          assignment.
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          placeholder="Why do you need to swap this session?"
          value={swapReason}
          onChange={(e) => setSwapReason(e.target.value)}
        />
      </Modal>
    </div>
  )
}
