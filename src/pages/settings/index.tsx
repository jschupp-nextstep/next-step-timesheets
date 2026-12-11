import type { BaseRecord, GetOneResponse } from '@refinedev/core'
import { Edit, useForm } from '@refinedev/antd'
import { DatePicker, Form, Input, InputNumber, Typography } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'

import { ALERT_HOURS_MAX, ALERT_HOURS_MIN, normalizeAlertEmails, parseAlertEmails } from '../../utility/alertSettings'
import { RecentAlerts } from './RecentAlerts'

type SettingsFormValues = {
  cutover_date: Dayjs | null
  paid_through_date: Dayjs | null
  schedule_source_from: Dayjs | null
  urgent_alert_email: string | null
  urgent_alert_hours: number | null
}

// Defined once, outside the component: an inline `select` is re-run by
// react-query on every render, handing Refine a "new" record each time and
// making it reset the form mid-edit (see entries/edit.tsx).
const toFormValues = (data: GetOneResponse<BaseRecord>) => ({
  ...data,
  data: {
    ...data.data,
    cutover_date: data.data.cutover_date ? dayjs(data.data.cutover_date) : null,
    paid_through_date: data.data.paid_through_date ? dayjs(data.data.paid_through_date) : null,
    schedule_source_from: data.data.schedule_source_from ? dayjs(data.data.schedule_source_from) : null,
  },
})

// Single-row app_settings (id = 1) -- see 0015_cutover.sql.
export const Settings = () => {
  const { formProps, saveButtonProps } = useForm({
    resource: 'app_settings',
    action: 'edit',
    id: 1,
    redirect: false,
    queryOptions: { select: toFormValues },
  })

  return (
    <Edit
      title="Settings"
      saveButtonProps={saveButtonProps}
      headerButtons={() => null}
      breadcrumb={false}
      goBack={false}
    >
      <Form
        {...formProps}
        layout="vertical"
        style={{ maxWidth: 480 }}
        onFinish={(rawValues) => {
          const values = rawValues as SettingsFormValues
          formProps.onFinish?.({
            cutover_date: values.cutover_date?.format('YYYY-MM-DD') ?? null,
            paid_through_date: values.paid_through_date?.format('YYYY-MM-DD') ?? null,
            schedule_source_from: values.schedule_source_from?.format('YYYY-MM-DD') ?? null,
            urgent_alert_email: normalizeAlertEmails(values.urgent_alert_email),
            urgent_alert_hours: values.urgent_alert_hours ?? 48,
            updated_at: new Date().toISOString(),
          })
        }}
      >
        <Form.Item
          label="Cutover from the old system"
          name="cutover_date"
          extra="Sessions before this date were paid in Sheets. Coaches can't log or claim them, and Payment Due and the Zoho export leave them out unless an admin entered them."
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label="Paid through"
          name="paid_through_date"
          extra="Payment Due opens on the day after this. It moves forward on its own once every entry in a payroll range is marked paid -- only change it to correct a mistake."
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          label="Schedule kept in this app from"
          name="schedule_source_from"
          extra="The switch to the app as the schedule's source (Phase 9). Sessions on or after this date are scheduled here, and Export to Sprocket sends any change to them. Leave blank until the switch -- until then only sessions made here are exported."
        >
          <DatePicker style={{ width: '100%' }} />
        </Form.Item>
        <Typography.Title level={5} style={{ marginTop: 24 }}>
          Urgent schedule changes
        </Typography.Title>
        <Form.Item
          label="Email me when a scheduler changes a session soon"
          name="urgent_alert_email"
          extra="When a scheduler (not an admin) adds, subs, removes, changes the time of, cancels, restores or creates a session in the window below, an email goes here. Several addresses: separate with commas. Leave blank to turn alerts off."
          rules={[
            {
              validator: (_, v: string | null) => {
                const { invalid } = parseAlertEmails(v)
                return invalid.length ? Promise.reject(new Error(`Not an email address: ${invalid.join(', ')}`)) : Promise.resolve()
              },
            },
          ]}
        >
          <Input placeholder="jschupp@next-step-training.com" />
        </Form.Item>
        <Form.Item
          label="Window (hours ahead)"
          name="urgent_alert_hours"
          extra="Sessions today through this many hours from now count as urgent. Changes to the same session within 2 minutes come in one email."
          rules={[{ required: true, type: 'number', min: ALERT_HOURS_MIN, max: ALERT_HOURS_MAX }]}
        >
          <InputNumber min={ALERT_HOURS_MIN} max={ALERT_HOURS_MAX} addonAfter="hours" style={{ width: 200 }} />
        </Form.Item>
      </Form>
      <RecentAlerts />
      <Typography.Paragraph type="secondary">
        Changing the cutover takes effect immediately for every coach, in the app and in the database's access rules.
      </Typography.Paragraph>
    </Edit>
  )
}
