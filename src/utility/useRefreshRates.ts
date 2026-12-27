import { useCallback } from 'react'
import { useInvalidate } from '@refinedev/core'

// Refine keeps lists for a few minutes and only knows about its own saves.
// Call this after saving a rate any other way (rpc, import, the rate forms),
// or Payment Due and the rest keep pricing from the old rates.
export function useRefreshRates() {
  const invalidate = useInvalidate()
  return useCallback(() => invalidate({ resource: 'rates', invalidates: ['all'] }), [invalidate])
}
