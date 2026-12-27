import { beforeEach, describe, expect, it, vi } from 'vitest'

const { auth, rpc, from } = vi.hoisted(() => ({
  auth: { getUser: vi.fn(), getSession: vi.fn(), signOut: vi.fn() },
  rpc: vi.fn(),
  from: vi.fn(),
}))
vi.mock('../utility/supabaseClient', () => ({ supabaseClient: { auth, rpc, from } }))

import { authProvider } from './authProvider'

const noUser = (error: object | null) => ({ data: { user: null }, error })
const sessionMissing = { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' }
const offline = { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }

const getIdentity = async () => {
  const result = authProvider.getIdentity!()
  result.catch(() => {})
  await vi.runAllTimersAsync()
  return result
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  auth.signOut.mockResolvedValue({ error: null })
  rpc.mockResolvedValue({ data: false, error: null })
  const row = (data: object | null) => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data, error: null }) }
    return query
  }
  from.mockImplementation((table: string) => row(table === 'coaches' ? { id: 'c1', name: 'Pat', is_active: true } : null))
})

describe('getIdentity', () => {
  it.each([
    ['the session is gone', sessionMissing],
    ['the refresh token was revoked', { name: 'AuthApiError', status: 400, message: 'Invalid Refresh Token' }],
    ['the account was deleted', { name: 'AuthApiError', status: 403, message: 'User not found' }],
  ])('returns null and clears this device when %s', async (_, error) => {
    auth.getUser.mockResolvedValue(noUser(error))
    expect(await getIdentity()).toBeNull()
    expect(auth.getUser).toHaveBeenCalledTimes(1)
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it.each([
    ['there is no connection', offline],
    ['Supabase has a server error', { name: 'AuthApiError', status: 500, message: 'oops' }],
    ['Supabase is rate limiting', { name: 'AuthApiError', status: 429, message: 'slow down' }],
  ])('keeps the person signed in and throws when %s', async (_, error) => {
    auth.getUser.mockResolvedValue(noUser(error))
    await expect(getIdentity()).rejects.toThrow("Couldn't check your sign-in")
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('recovers when a retry gets through', async () => {
    auth.getUser
      .mockResolvedValueOnce(noUser(offline))
      .mockResolvedValue({ data: { user: { id: 'u1', email: 'Pat@Example.com' } }, error: null })
    expect(await getIdentity()).toMatchObject({ role: 'coach', coachId: 'c1', email: 'pat@example.com' })
  })
})

describe('check', () => {
  const check = (session: object | null, error: object | null) => {
    auth.getSession.mockResolvedValue({ data: { session }, error })
    return authProvider.check()
  }

  it('sends an ended login to the login page, but not a lost connection', async () => {
    expect(await check({ access_token: 'x' }, null)).toEqual({ authenticated: true })
    expect(await check(null, null)).toEqual({ authenticated: false, redirectTo: '/login' })
    expect(await check(null, { name: 'AuthApiError', status: 400 })).toEqual({ authenticated: false, redirectTo: '/login' })
    expect(await check(null, offline)).toEqual({ authenticated: true })
  })
})

describe('logout', () => {
  it('ends the login on this device only', async () => {
    expect(await authProvider.logout({})).toEqual({ success: true, redirectTo: '/login' })
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })
})
