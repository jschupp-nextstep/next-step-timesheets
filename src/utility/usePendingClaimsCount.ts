import { useEffect, useState } from 'react'

import { supabaseClient } from './supabaseClient'

// How many payment claims (any type) are waiting, for the admin Home tile.
// Counted fresh on every visit, not through Refine's cache.
export function usePendingClaimsCount() {
  const [state, setState] = useState<{ count: number | null; failed: boolean }>({ count: null, failed: false })
  useEffect(() => {
    let stale = false
    supabaseClient
      .from('payment_claims')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending')
      .then(({ count, error }) => {
        if (!stale) setState({ count, failed: !!error || count == null })
      })
    return () => {
      stale = true
    }
  }, [])
  return state
}
