import { useMemo, useState } from 'react'
import { App, Button, Card, DatePicker, Modal, Space, Tag, Typography } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { Link } from 'react-router'

import { ChangeRateModal, type ChangingRate } from '../../components/ChangeRateModal'
import { SetRateModal, type SettingRate } from '../../components/SetRateModal'
import { currentRate, type RateRef } from '../../utility/coachRateImport'
import { buildRateBook, describeDefault, isDefaultRateProgram, type RateProgram } from '../../utility/payroll'
import { supabaseClient } from '../../utility/supabaseClient'
import { useRefreshRates } from '../../utility/useRefreshRates'

const day = (d: string) => dayjs(d).format('MMM D, YYYY')

// What this coach is paid for a program with no rate of its own: the default
// an admin set, or else their lowest hourly rate.
export const DefaultRateCard = ({
  coach,
  programs,
  rates,
  onChanged,
}: {
  coach: { id: string; name: string }
  programs: RateProgram[]
  rates: RateRef[]
  onChanged: () => void
}) => {
  const { message } = App.useApp()
  const refreshRates = useRefreshRates()
  const today = dayjs().format('YYYY-MM-DD')
  const [setting, setSetting] = useState<SettingRate | null>(null)
  const [changing, setChanging] = useState<ChangingRate | null>(null)
  const [clearing, setClearing] = useState(false)
  const [clearFrom, setClearFrom] = useState<Dayjs | null>(null)
  const [busy, setBusy] = useState(false)

  const book = useMemo(() => buildRateBook(rates, programs), [rates, programs])
  const program = programs.find(isDefaultRateProgram)
  const now = book.defaultFor(coach.id, today)
  const setRates = rates
    .filter((r) => r.program_id === program?.id)
    .sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''))
  const current = program ? currentRate(rates, coach.id, program.id, today) : null
  // Set now, or set to start later: either way there's something to clear.
  const clearable = setRates.filter((r) => r.is_active && (!r.effective_to || r.effective_to >= today))
  const others = setRates.filter((r) => r !== current)

  const clearDate = clearFrom?.format('YYYY-MM-DD')
  const after = clearDate ? book.lowestFor(coach.id, clearDate) : null

  // Ends the set default the day before; one that hadn't started by then is
  // turned off instead. Nothing is deleted.
  const goBack = async () => {
    if (!clearDate) return
    setBusy(true)
    try {
      for (const r of setRates.filter((s) => s.is_active && (!s.effective_to || s.effective_to >= clearDate))) {
        const { error } = await supabaseClient
          .from('rates')
          .update(
            r.effective_from && r.effective_from >= clearDate
              ? { is_active: false }
              : { effective_to: dayjs(clearDate).subtract(1, 'day').format('YYYY-MM-DD') },
          )
          .eq('id', r.id)
        if (error) {
          message.error({ content: `Couldn't clear the default: ${error.message}`, duration: 6 })
          return
        }
      }
      message.success(`${coach.name} uses their lowest rate from ${day(clearDate)}`)
      setClearing(false)
    } finally {
      setBusy(false)
      refreshRates()
      onChanged()
    }
  }

  return (
    <Card size="small" style={{ marginBottom: 16 }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
        <Typography.Text style={{ fontSize: 16 }}>
          Default rate: <strong>{now ? describeDefault(now) : 'none'}</strong>
        </Typography.Text>
        <Space wrap>
          {current ? (
            !current.effective_to && (
              <Button
                size="small"
                onClick={() =>
                  setChanging({ id: current.id, hourly_rate: current.hourly_rate, coachName: coach.name, programName: 'default' })
                }
              >
                Change from a date…
              </Button>
            )
          ) : (
            <Button
              size="small"
              disabled={!program}
              onClick={() =>
                setSetting({
                  coachId: coach.id,
                  coachName: coach.name,
                  programId: program!.id,
                  programName: 'Default rate',
                  from: today,
                  now: now ? describeDefault(now) : 'no rate',
                  isDefault: true,
                })
              }
            >
              Set a default…
            </Button>
          )}
          {clearable.length > 0 && (
            <Button
              size="small"
              onClick={() => {
                setClearFrom(dayjs(today))
                setClearing(true)
              }}
            >
              Go back to the lowest…
            </Button>
          )}
        </Space>
      </Space>
      <Typography.Paragraph type="secondary" style={{ margin: '4px 0 0', fontSize: 12 }}>
        Paid for any program without its own rate below.
        {!now && " This coach has no rate to use, so those sessions show “No rate” and can't be paid."}
      </Typography.Paragraph>
      {others.map((r) => (
        <div key={r.id} style={{ marginTop: 4, fontSize: 12 }}>
          <Typography.Text type="secondary">
            {r.effective_from && r.effective_from > today && r.is_active ? 'Set to start later' : 'Earlier default'}: ${r.hourly_rate} (
            {r.effective_from ? day(r.effective_from) : 'start'} to {r.effective_to ? day(r.effective_to) : 'now'})
          </Typography.Text>{' '}
          {!r.is_active && <Tag>inactive</Tag>}
          <Link to={`/rates/edit/${r.id}`}>Edit</Link>
        </div>
      ))}

      <SetRateModal
        target={setting}
        onClose={() => setSetting(null)}
        onDone={() => {
          setSetting(null)
          onChanged()
        }}
      />
      <ChangeRateModal
        rate={changing}
        onClose={() => setChanging(null)}
        onDone={() => {
          setChanging(null)
          onChanged()
        }}
      />
      <Modal
        open={clearing}
        title={`Go back to ${coach.name}'s lowest rate`}
        okText="Go back to the lowest"
        okButtonProps={{ loading: busy, disabled: !clearDate }}
        onOk={goBack}
        onCancel={() => setClearing(false)}
        destroyOnHidden
      >
        <Typography.Paragraph>
          The default you set stops applying from this date. Sessions before it keep it, and paid sessions never change.
        </Typography.Paragraph>
        <DatePicker format="ddd M/D/YYYY" value={clearFrom} onChange={setClearFrom} />
        {clearDate && (
          <Typography.Paragraph style={{ marginTop: 12, marginBottom: 0 }} type={after ? undefined : 'danger'}>
            {after
              ? `From then on: ${describeDefault(after)}.`
              : "They have no other rate on that date, so sessions without their own rate would show “No rate” and couldn't be paid."}
          </Typography.Paragraph>
        )}
      </Modal>
    </Card>
  )
}
