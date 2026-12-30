// What an admin should know about a session before approving a claim on it
// (Reconciliation -> Payment claims). Admin-only: coaches never see this.
export type SessionClaim = {
  id: string
  coach_id: string
  event_id: string | null
  claim_type: string
  status: 'pending' | 'approved' | 'denied'
  coaches: { name: string } | null
}

export function claimContext(
  claim: { coach_id: string; event_id: string | null },
  assignments: { coaches: { name: string } | null }[],
  claims: SessionClaim[],
): { listed: string; alsoClaimed: string | null } {
  const names = assignments.map((a) => a.coaches?.name ?? 'Unknown coach').sort()
  // One mention per coach; approved wins over pending. An hours correction
  // isn't someone claiming the session.
  const others = new Map<string, string>()
  for (const c of claims) {
    if (!claim.event_id || c.event_id !== claim.event_id || c.coach_id === claim.coach_id) continue
    if (c.status === 'denied' || c.claim_type === 'hours_correction') continue
    const name = c.coaches?.name ?? 'Unknown coach'
    if (c.status === 'approved') others.set(c.coach_id, `${name} (approved)`)
    else if (!others.has(c.coach_id)) others.set(c.coach_id, name)
  }
  return {
    listed: names.length > 0 ? `Listed: ${names.join(', ')}` : 'Nobody listed',
    alsoClaimed: others.size > 0 ? `Also claimed by: ${[...others.values()].sort().join(', ')}` : null,
  }
}
