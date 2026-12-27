import type { CSSProperties } from 'react'
import { TimePicker } from 'antd'
import type { Dayjs } from 'dayjs'

// Start/end time for scheduling and for coaches logging hours. antd's TimePicker throws away a picked time
// unless OK is pressed, so tapping elsewhere (or straight on Create) left it
// blank. This one has no OK: every pick counts right away, via
// onCalendarChange rather than onChange, which only fires once the popup has
// closed -- too late if the next tap is already the save button.
// Works on its own or inside a Form.Item (which passes id/value/onChange).
export const SessionTimePicker = ({
  id,
  value,
  onChange,
  style,
}: {
  id?: string
  value?: Dayjs | null
  onChange?: (time: Dayjs | null) => void
  style?: CSSProperties
}) => {
  const set = (time: Dayjs | Dayjs[] | null | undefined) => onChange?.((Array.isArray(time) ? time[0] : time) ?? null)
  return (
    <TimePicker
      id={id}
      style={style}
      format="h:mm A"
      minuteStep={5}
      use12Hours
      needConfirm={false}
      value={value ?? null}
      onCalendarChange={set}
      onChange={set}
    />
  )
}
