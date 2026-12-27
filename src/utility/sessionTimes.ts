import type { Dayjs } from 'dayjs'

// A session made in the app always has a start and an end (imported ones
// may not -- the importers don't use these). Compared by clock time only:
// the date part of a picked time is just the day it was picked.
const minuteOfDay = (t: Dayjs) => t.hour() * 60 + t.minute()

export function startTimeError(start: Dayjs | null | undefined): string | null {
  return start ? null : 'Pick a start time'
}

// A missing start is reported on the Start field, not here.
export function endTimeError(start: Dayjs | null | undefined, end: Dayjs | null | undefined): string | null {
  if (!end) return 'Pick an end time'
  if (!start) return null
  return minuteOfDay(end) > minuteOfDay(start) ? null : 'End has to be after start'
}
