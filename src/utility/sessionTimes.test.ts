import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'

import { endTimeError, startTimeError } from './sessionTimes'

const at = (time: string, date = '2026-12-27') => dayjs(`${date}T${time}`)

describe('session times', () => {
  it('refuses a session with no times (the Round 2 bug: both blank used to pass)', () => {
    expect(startTimeError(undefined)).toBe('Pick a start time')
    expect(endTimeError(undefined, undefined)).toBe('Pick an end time')
    expect(startTimeError(null)).toBe('Pick a start time')
    expect(endTimeError(null, null)).toBe('Pick an end time')
  })

  it('refuses either one missing', () => {
    expect(endTimeError(at('18:00'), null)).toBe('Pick an end time')
    expect(startTimeError(undefined)).toBe('Pick a start time')
    // Reported once, on Start.
    expect(endTimeError(undefined, at('19:00'))).toBeNull()
  })

  it('needs the end after the start', () => {
    expect(endTimeError(at('18:00'), at('19:00'))).toBeNull()
    expect(endTimeError(at('18:00'), at('17:00'))).toBe('End has to be after start')
    expect(endTimeError(at('18:00:00'), at('18:00:40'))).toBe('End has to be after start')
  })

  it('compares clock times, not the day each was picked', () => {
    expect(endTimeError(at('18:00', '2026-12-28'), at('19:00', '2026-12-27'))).toBeNull()
    expect(endTimeError(at('18:00', '2026-12-27'), at('17:00', '2026-12-28'))).toBe('End has to be after start')
  })
})
