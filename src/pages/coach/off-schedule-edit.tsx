import { useEffect, useState } from 'react'
import { useGetIdentity, useList } from '@refinedev/core'
import { Alert, Button, Card, DatePicker, Form, Select, Typography } from 'antd'
import dayjs from 'dayjs'
import { Link, useNavigate, useParams } from 'react-router'

import { coachIdOf, isInactiveCoach, type Identity } from '../../providers/authProvider'
import { isBeforeCutover, useAppSettings } from '../../utility/appSettings'
import { easternToday } from '../../utility/claimableSessions'
import { supabaseClient } from '../../utility/supabaseClient'
import { OffScheduleForm, type OffScheduleValues } from './OffScheduleForm'

type Loaded = OffScheduleValues & { program_id: string; date: string }

// Two ways in from My Sessions, for a session that isn't on the schedule:
// - /my-sessions/claim/:claimId   fix one that's still waiting for review
// - /my-sessions/change/:entryId  change one that was approved: sends a new
//   claim, and approving it updates that entry instead of adding another
export const OffScheduleEdit = () => {
  const navigate = useNavigate()
  const { claimId, entryId } = useParams()
  const { data: identity } = useGetIdentity<Identity>()
  const coachId = coachIdOf(identity)
  const { cutoverDate } = useAppSettings()

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [programId, setProgramId] = useState('')
  const [date, setDate] = useState('')

  const { result: programsResult } = useList<{ id: string; name: string; is_active: boolean }>({
    resource: 'programs',
    filters: [{ field: 'entry_mode', operator: 'eq', value: 'session' }],
    sorters: [{ field: 'name', order: 'asc' }],
    pagination: { pageSize: 100 },
  })
  const programs = (programsResult?.data ?? []).filter((p) => p.is_active || p.id === loaded?.program_id)

  // Read straight from the database, not Refine's cache: it may have just
  // been reviewed.
  useEffect(() => {
    let stale = false
    const load = async (): Promise<Loaded | string> => {
      if (claimId) {
        const { data, error } = await supabaseClient
          .from('payment_claims')
          .select('claim_type, status, program_id, approx_date, location_id, location_other, start_time, end_time, session_name, notes')
          .eq('id', claimId)
          .maybeSingle()
        if (error) return `Couldn't load it: ${error.message}`
        if (!data || data.claim_type !== 'off_schedule') return "That claim can't be edited here."
        if (data.status !== 'pending') return `This was already ${data.status}, so it can't be edited.`
        return { ...data, date: data.approx_date }
      }
      const [entry, waiting] = await Promise.all([
        supabaseClient
          .from('timesheet_entries')
          .select('status, admin_flag, event_id, program_id, entry_date, location_id, start_time, end_time, session_name, notes, programs(entry_mode)')
          .eq('id', entryId)
          .maybeSingle(),
        supabaseClient.from('payment_claims').select('id').eq('replaces_entry_id', entryId).eq('status', 'pending').limit(1),
      ])
      const error = entry.error ?? waiting.error
      if (error) return `Couldn't load it: ${error.message}`
      const e = entry.data
      const mode = (e?.programs as unknown as { entry_mode: string } | null)?.entry_mode
      if (!e || e.event_id || mode !== 'session') return "That entry can't be changed here."
      if (e.status !== 'pending') return 'This has already been paid. Contact Next Step if something is wrong.'
      if (e.admin_flag) return "Next Step has put this entry on hold or marked it not paid, so it can't be changed."
      if (waiting.data?.length) return 'You already sent a change for this, and it’s waiting for review. Edit it in My Sessions.'
      // Approving put a typed-in location in the notes ("Location: …").
      const [, typed, rest] = /^Location: ([^\n]*)\n?([\s\S]*)$/.exec(e.location_id ? '' : (e.notes ?? '')) ?? []
      return { ...e, date: e.entry_date, location_other: typed ?? null, notes: typed ? rest : e.notes }
    }
    load().then((result) => {
      if (stale) return
      if (typeof result === 'string') {
        setProblem(result)
        return
      }
      setLoaded(result)
      setProgramId(result.program_id)
      setDate(result.date)
    })
    return () => {
      stale = true
    }
  }, [claimId, entryId])

  const back = () => navigate('/my-sessions')
  const today = easternToday()
  const blocked = problem ?? (isInactiveCoach(identity) ? "Your account is inactive, so this can't be changed." : null)

  return (
    <div style={{ maxWidth: 560 }}>
      <Typography.Title level={3}>{claimId ? 'Edit What You Sent' : 'Send a Change'}</Typography.Title>
      {blocked ? (
        <Alert
          type="warning"
          showIcon
          message={blocked}
          action={
            <Link to="/my-sessions">
              <Button>My Sessions</Button>
            </Link>
          }
        />
      ) : !loaded || !coachId ? (
        <Card loading />
      ) : (
        <Card>
          {entryId && (
            <Typography.Paragraph type="secondary">
              This session was already approved. Your change goes to Justin to review; until then the approved times stand.
            </Typography.Paragraph>
          )}
          <Form layout="vertical">
            <Form.Item label="Program" required>
              <Select
                aria-label="Program"
                value={programId}
                options={programs.map((p) => ({ label: p.name, value: p.id }))}
                onChange={setProgramId}
              />
            </Form.Item>
            <Form.Item label="Date" required>
              <DatePicker
                aria-label="Date"
                style={{ width: '100%' }}
                value={dayjs(date)}
                disabledDate={(d) => d.format('YYYY-MM-DD') > today || isBeforeCutover(d.format('YYYY-MM-DD'), cutoverDate)}
                onChange={(d) => d && setDate(d.format('YYYY-MM-DD'))}
                allowClear={false}
              />
            </Form.Item>
            <OffScheduleForm
              coachId={coachId}
              programId={programId}
              date={date}
              initial={loaded}
              claimId={claimId}
              replacesEntryId={entryId}
              onSent={back}
              onCancel={back}
            />
          </Form>
        </Card>
      )}
    </div>
  )
}
