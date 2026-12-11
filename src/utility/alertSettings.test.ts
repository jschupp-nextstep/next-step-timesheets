import { describe, expect, it } from 'vitest'

import { normalizeAlertEmails, parseAlertEmails } from './alertSettings'

describe('parseAlertEmails', () => {
  it('accepts one or several addresses', () => {
    expect(parseAlertEmails('jschupp@next-step-training.com').emails).toEqual(['jschupp@next-step-training.com'])
    expect(parseAlertEmails(' a@x.com , b@y.org ').emails).toEqual(['a@x.com', 'b@y.org'])
  })

  it('lists what is not an address', () => {
    expect(parseAlertEmails('a@x.com, nope, b@y').invalid).toEqual(['nope', 'b@y'])
  })

  it('treats blank as no addresses', () => {
    expect(parseAlertEmails('  ')).toEqual({ emails: [], invalid: [] })
    expect(parseAlertEmails(null)).toEqual({ emails: [], invalid: [] })
  })
})

describe('normalizeAlertEmails', () => {
  it('lowercases, removes repeats and joins', () => {
    expect(normalizeAlertEmails('JSchupp@Next-Step-Training.com, jschupp@next-step-training.com,b@y.org')).toBe(
      'jschupp@next-step-training.com, b@y.org',
    )
  })

  it('saves blank as null (alerts off)', () => {
    expect(normalizeAlertEmails('')).toBeNull()
  })
})
