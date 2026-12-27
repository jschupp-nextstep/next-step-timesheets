import { useEffect, useState } from 'react'
import { App, DatePicker, Form, InputNumber, Modal, Typography } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'

import { supabaseClient } from '../utility/supabaseClient'
import { useRefreshRates } from '../utility/useRefreshRates'

export type SettingRate = {
  coachId: string
  coachName: string
  programId: string
  programName: string
  // Filled in as the start date: the earliest session that needs the rate.
  from?: string
  // What applies without it, e.g. "$30 (lowest rate, from Annual Program)".
  now?: string
  // Setting the coach's default rather than a program's rate. A default has
  // to be more than $0; a program rate can be $0 on purpose.
  isDefault?: boolean
}

// Adds a coach's rate for one program from a date on. Opened from Payment
// Due's default / No rate tags, the Using the default list, and the coach page.
export const SetRateModal = ({ target, onClose, onDone }: { target: SettingRate | null; onClose: () => void; onDone: () => void }) => {
  const { message } = App.useApp()
  const refreshRates = useRefreshRates()
  const [rate, setRate] = useState<number | null>(null)
  const [from, setFrom] = useState<Dayjs | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setRate(null)
    setFrom(target?.from ? dayjs(target.from) : null)
  }, [target])

  const valid = rate != null && !!from && (!target?.isDefault || rate > 0)

  const submit = async () => {
    if (!target || !valid || !from) return
    setBusy(true)
    try {
      const start = from.format('YYYY-MM-DD')
      // A rate already set to start later stays: this one runs up to it.
      const { data: later, error: laterError } = await supabaseClient
        .from('rates')
        .select('effective_from')
        .eq('coach_id', target.coachId)
        .eq('program_id', target.programId)
        .eq('is_active', true)
        .gt('effective_from', start)
        .order('effective_from')
        .limit(1)
      const next = later?.[0]?.effective_from as string | undefined
      const { error } = laterError
        ? { error: laterError }
        : await supabaseClient.from('rates').insert({
            coach_id: target.coachId,
            program_id: target.programId,
            hourly_rate: rate,
            is_active: true,
            effective_from: start,
            effective_to: next ? dayjs(next).subtract(1, 'day').format('YYYY-MM-DD') : null,
          })
      if (error) {
        message.error({ content: `Couldn't save the rate: ${error.message}`, duration: 6 })
        return
      }
      message.success(
        `${target.coachName}, ${target.programName}: $${rate}/hr from ${from.format('MMM D, YYYY')}${next ? ` until ${dayjs(next).format('MMM D, YYYY')}, when the next rate starts` : ''}`,
      )
      refreshRates()
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={!!target}
      title={target?.isDefault ? 'Set a default rate' : 'Set the rate'}
      okText="Save rate"
      okButtonProps={{ loading: busy, disabled: !valid }}
      onOk={submit}
      onCancel={onClose}
      destroyOnHidden
    >
      <Form layout="vertical">
        <Form.Item label="Coach" style={{ marginBottom: 8 }}>
          <Typography.Text strong>{target?.coachName}</Typography.Text>
        </Form.Item>
        <Form.Item label="Program" style={{ marginBottom: 8 }}>
          <Typography.Text strong>{target?.programName}</Typography.Text>
          {target?.now && (
            <div>
              <Typography.Text type="secondary">Now: {target.now}</Typography.Text>
            </div>
          )}
        </Form.Item>
        <Form.Item label="Hourly rate" required>
          <InputNumber autoFocus min={0} step={0.5} addonBefore="$" addonAfter="/hr" value={rate} onChange={setRate} />
        </Form.Item>
        <Form.Item label="Starts" required extra={`Sessions on or after this date use it.${target?.isDefault ? ' For unpaid sessions before today, pick an earlier date.' : ''} Paid sessions never change.`}>
          <DatePicker format="ddd M/D/YYYY" value={from} onChange={setFrom} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
