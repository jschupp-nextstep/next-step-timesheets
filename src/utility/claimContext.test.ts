import { describe, expect, it } from 'vitest'

import { claimContext, type SessionClaim } from './claimContext'

const claim = (coach: string, extra: Partial<SessionClaim> = {}): SessionClaim => ({
  id: `${coach}-claim`,
  coach_id: coach,
  event_id: 'e1',
  claim_type: 'unassigned_claim',
  status: 'pending',
  coaches: { name: coach },
  ...extra,
})
const mine = claim('Max')

describe('claimContext', () => {
  it('says when nobody is listed and another coach claimed the same session', () => {
    expect(claimContext(mine, [], [mine, claim('Pat')])).toEqual({ listed: 'Nobody listed', alsoClaimed: 'Also claimed by: Pat' })
  })
  it('lists who is on the session, and no other claims when there are none', () => {
    const listed = [{ coaches: { name: 'Taron' } }, { coaches: { name: 'Alex' } }]
    expect(claimContext(mine, listed, [mine])).toEqual({ listed: 'Listed: Alex, Taron', alsoClaimed: null })
  })
  it('marks an approved claim, once per coach', () => {
    const claims = [claim('Pat', { status: 'approved' }), claim('Pat', { claim_type: 'late_event' })]
    expect(claimContext(mine, [], claims).alsoClaimed).toBe('Also claimed by: Pat (approved)')
  })
  it('ignores other sessions, denied claims and hours corrections', () => {
    const claims = [
      claim('Pat', { event_id: 'e2' }),
      claim('Sam', { status: 'denied' }),
      claim('Kim', { claim_type: 'hours_correction' }),
    ]
    expect(claimContext(mine, [], claims).alsoClaimed).toBeNull()
    expect(claimContext({ coach_id: 'Max', event_id: null }, [], [claim('Pat', { event_id: null })]).alsoClaimed).toBeNull()
  })
})
