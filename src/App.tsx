import { Suspense, lazy, useEffect, useState } from 'react'
import { Authenticated, Refine, useGetIdentity, useInvalidateAuthStore, useLogout } from '@refinedev/core'
import { ErrorComponent, ThemedLayout, useNotificationProvider } from '@refinedev/antd'
import { dataProvider } from '@refinedev/supabase'
import routerBindings, { DocumentTitleHandler } from '@refinedev/react-router'
import { HashRouter, Navigate, Outlet, Route, Routes } from 'react-router'
import { Alert, App as AntdApp, Button, ConfigProvider, Spin } from 'antd'

import '@refinedev/antd/dist/reset.css'

import { supabaseClient } from './utility/supabaseClient'
import { authProvider, type Identity } from './providers/authProvider'
import { decodeJwtPayload } from './utility/decodeJwt'
import { useVersionCheck } from './utility/useVersionCheck'
import { ErrorBoundary } from './ErrorBoundary'
import { CoachLayout } from './components/CoachLayout'

import { Login } from './pages/auth/Login'
import { UpdatePassword } from './pages/auth/UpdatePassword'
import { ForgotPassword } from './pages/auth/ForgotPassword'

const Home = lazy(() => import('./pages/home').then((m) => ({ default: m.Home })))
const RoleHome = lazy(() => import('./pages/home/RoleHome').then((m) => ({ default: m.RoleHome })))
const CoachList = lazy(() => import('./pages/coaches/list').then((m) => ({ default: m.CoachList })))
const CoachCreate = lazy(() => import('./pages/coaches/create').then((m) => ({ default: m.CoachCreate })))
const CoachEdit = lazy(() => import('./pages/coaches/edit').then((m) => ({ default: m.CoachEdit })))
const CoachShow = lazy(() => import('./pages/coaches/show').then((m) => ({ default: m.CoachShow })))
const CoachImport = lazy(() => import('./pages/coaches/import').then((m) => ({ default: m.CoachImport })))
const ProgramList = lazy(() => import('./pages/programs/list').then((m) => ({ default: m.ProgramList })))
const ProgramCreate = lazy(() => import('./pages/programs/create').then((m) => ({ default: m.ProgramCreate })))
const ProgramEdit = lazy(() => import('./pages/programs/edit').then((m) => ({ default: m.ProgramEdit })))
const LocationList = lazy(() => import('./pages/locations/list').then((m) => ({ default: m.LocationList })))
const LocationCreate = lazy(() =>
  import('./pages/locations/create').then((m) => ({ default: m.LocationCreate })),
)
const LocationEdit = lazy(() => import('./pages/locations/edit').then((m) => ({ default: m.LocationEdit })))
const PayPeriodList = lazy(() => import('./pages/pay-periods/list').then((m) => ({ default: m.PayPeriodList })))
const PayPeriodCreate = lazy(() =>
  import('./pages/pay-periods/create').then((m) => ({ default: m.PayPeriodCreate })),
)
const PayPeriodEdit = lazy(() => import('./pages/pay-periods/edit').then((m) => ({ default: m.PayPeriodEdit })))
const RateList = lazy(() => import('./pages/rates/list').then((m) => ({ default: m.RateList })))
const RateCreate = lazy(() => import('./pages/rates/create').then((m) => ({ default: m.RateCreate })))
const RateEdit = lazy(() => import('./pages/rates/edit').then((m) => ({ default: m.RateEdit })))
const OneVOneRateList = lazy(() =>
  import('./pages/one-v-one-rates/list').then((m) => ({ default: m.OneVOneRateList })),
)
const OneVOneRateCreate = lazy(() =>
  import('./pages/one-v-one-rates/create').then((m) => ({ default: m.OneVOneRateCreate })),
)
const OneVOneRateEdit = lazy(() =>
  import('./pages/one-v-one-rates/edit').then((m) => ({ default: m.OneVOneRateEdit })),
)
const EventList = lazy(() => import('./pages/events/list').then((m) => ({ default: m.EventList })))
const EventCreate = lazy(() => import('./pages/events/create').then((m) => ({ default: m.EventCreate })))
const EventEdit = lazy(() => import('./pages/events/edit').then((m) => ({ default: m.EventEdit })))
const ScheduleBoard = lazy(() =>
  import('./pages/schedule-board').then((m) => ({ default: m.ScheduleBoard })),
)
const EntryList = lazy(() => import('./pages/entries/list').then((m) => ({ default: m.EntryList })))
const EntryCreate = lazy(() => import('./pages/entries/create').then((m) => ({ default: m.EntryCreate })))
const EntryEdit = lazy(() => import('./pages/entries/edit').then((m) => ({ default: m.EntryEdit })))
const SchedulerList = lazy(() => import('./pages/schedulers/list').then((m) => ({ default: m.SchedulerList })))
const SchedulerCreate = lazy(() =>
  import('./pages/schedulers/create').then((m) => ({ default: m.SchedulerCreate })),
)
const SchedulerEdit = lazy(() => import('./pages/schedulers/edit').then((m) => ({ default: m.SchedulerEdit })))
const ScheduleEvent = lazy(() =>
  import('./pages/schedule-event').then((m) => ({ default: m.ScheduleEvent })),
)
const Schedule = lazy(() => import('./pages/scheduler/schedule').then((m) => ({ default: m.Schedule })))
const UsingDefault = lazy(() => import('./pages/using-default').then((m) => ({ default: m.UsingDefault })))
const WeeklyRateList = lazy(() => import('./pages/weekly-rates/list').then((m) => ({ default: m.WeeklyRateList })))
const WeeklyRateCreate = lazy(() =>
  import('./pages/weekly-rates/create').then((m) => ({ default: m.WeeklyRateCreate })),
)
const WeeklyRateEdit = lazy(() => import('./pages/weekly-rates/edit').then((m) => ({ default: m.WeeklyRateEdit })))
const Settings = lazy(() => import('./pages/settings').then((m) => ({ default: m.Settings })))

const SprocketImport = lazy(() =>
  import('./pages/sprocket-import').then((m) => ({ default: m.SprocketImport })),
)
const SprocketLink = lazy(() =>
  import('./pages/sprocket-link').then((m) => ({ default: m.SprocketLink })),
)
const SprocketExport = lazy(() =>
  import('./pages/sprocket-export').then((m) => ({ default: m.SprocketExport })),
)
const SprocketMappings = lazy(() =>
  import('./pages/sprocket-mappings').then((m) => ({ default: m.SprocketMappings })),
)
const BulkImport = lazy(() =>
  import('./pages/bulk-import').then((m) => ({ default: m.BulkImport })),
)
const Reconciliation = lazy(() =>
  import('./pages/reconciliation').then((m) => ({ default: m.Reconciliation })),
)
const PaymentDue = lazy(() =>
  import('./pages/payment-due').then((m) => ({ default: m.PaymentDue })),
)
const ZohoExport = lazy(() =>
  import('./pages/zoho-export').then((m) => ({ default: m.ZohoExport })),
)

const LogSession = lazy(() =>
  import('./pages/coach/log-session').then((m) => ({ default: m.LogSession })),
)
const MySessions = lazy(() =>
  import('./pages/coach/my-sessions').then((m) => ({ default: m.MySessions })),
)
const OffScheduleEdit = lazy(() =>
  import('./pages/coach/off-schedule-edit').then((m) => ({ default: m.OffScheduleEdit })),
)
const UnassignedClaim = lazy(() =>
  import('./pages/coach/unassigned-claim').then((m) => ({ default: m.UnassignedClaim })),
)

const PageLoading = () => (
  <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
    <Spin size="large" />
  </div>
)

const UpdateBanner = () => {
  const updateAvailable = useVersionCheck()
  if (!updateAvailable) return null
  return (
    <Alert
      banner
      type="info"
      showIcon
      message="A new version of this app is available."
      action={
        <Button size="small" type="primary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      }
      style={{ position: 'sticky', top: 0, zIndex: 1000 }}
    />
  )
}

const AdminRoutes = () => (
  <ThemedLayout>
    <Routes>
      <Route index element={<Home />} />
      <Route path="/coaches">
        <Route index element={<CoachList />} />
        <Route path="create" element={<CoachCreate />} />
        <Route path="edit/:id" element={<CoachEdit />} />
        <Route path="show/:id" element={<CoachShow />} />
        <Route path="import" element={<CoachImport />} />
      </Route>
      <Route path="/programs">
        <Route index element={<ProgramList />} />
        <Route path="create" element={<ProgramCreate />} />
        <Route path="edit/:id" element={<ProgramEdit />} />
      </Route>
      <Route path="/locations">
        <Route index element={<LocationList />} />
        <Route path="create" element={<LocationCreate />} />
        <Route path="edit/:id" element={<LocationEdit />} />
      </Route>
      <Route path="/pay-periods">
        <Route index element={<PayPeriodList />} />
        <Route path="create" element={<PayPeriodCreate />} />
        <Route path="edit/:id" element={<PayPeriodEdit />} />
      </Route>
      <Route path="/rates">
        <Route index element={<RateList />} />
        <Route path="create" element={<RateCreate />} />
        <Route path="edit/:id" element={<RateEdit />} />
      </Route>
      <Route path="/using-default" element={<UsingDefault />} />
      <Route path="/weekly-rates">
        <Route index element={<WeeklyRateList />} />
        <Route path="create" element={<WeeklyRateCreate />} />
        <Route path="edit/:id" element={<WeeklyRateEdit />} />
      </Route>
      <Route path="/one-v-one-rates">
        <Route index element={<OneVOneRateList />} />
        <Route path="create" element={<OneVOneRateCreate />} />
        <Route path="edit/:id" element={<OneVOneRateEdit />} />
      </Route>
      <Route path="/events">
        <Route index element={<EventList />} />
        <Route path="create" element={<EventCreate />} />
        <Route path="edit/:id" element={<EventEdit />} />
      </Route>
      <Route path="/schedule-board" element={<ScheduleBoard />} />
      <Route path="/schedule-board/event/:id" element={<ScheduleEvent />} />
      <Route path="/entries">
        <Route index element={<EntryList />} />
        <Route path="create" element={<EntryCreate />} />
        <Route path="edit/:id" element={<EntryEdit />} />
      </Route>
      <Route path="/sprocket-import" element={<SprocketImport />} />
      <Route path="/sprocket-mappings" element={<SprocketMappings />} />
      <Route path="/sprocket-export" element={<SprocketExport />} />
      <Route path="/sprocket-link" element={<SprocketLink />} />
      <Route path="/bulk-import" element={<BulkImport />} />
      <Route path="/reconciliation" element={<Reconciliation />} />
      <Route path="/payment-due" element={<PaymentDue />} />
      <Route path="/zoho-export" element={<ZohoExport />} />
      <Route path="/schedulers">
        <Route index element={<SchedulerList />} />
        <Route path="create" element={<SchedulerCreate />} />
        <Route path="edit/:id" element={<SchedulerEdit />} />
      </Route>
      <Route path="/settings" element={<Settings />} />
      <Route path="*" element={<ErrorComponent />} />
    </Routes>
  </ThemedLayout>
)

const CoachRoutes = () => (
  <CoachLayout>
    <Routes>
      <Route index element={<RoleHome />} />
      <Route path="/log-session" element={<LogSession />} />
      <Route path="/log-session/edit/:id" element={<LogSession />} />
      <Route path="/log-session/confirm/:eventId" element={<LogSession />} />
      <Route path="/log-session/correct/:correctEventId" element={<LogSession />} />
      <Route path="/my-sessions" element={<MySessions />} />
      <Route path="/my-sessions/unassigned-claim" element={<UnassignedClaim />} />
      <Route path="/my-sessions/claim/:claimId" element={<OffScheduleEdit key="claim" />} />
      <Route path="/my-sessions/change/:entryId" element={<OffScheduleEdit key="change" />} />
      <Route path="*" element={<ErrorComponent />} />
    </Routes>
  </CoachLayout>
)

// Schedulers share the coach layout; one who also coaches (coachId set)
// gets the coach screens too. Nothing admin-side is routed here at all.
const SchedulerRoutes = ({ isCoach }: { isCoach: boolean }) => (
  <CoachLayout>
    <Routes>
      <Route index element={<RoleHome />} />
      <Route path="/schedule" element={<Schedule />} />
      <Route path="/schedule/event/:id" element={<ScheduleEvent />} />
      {isCoach && (
        <>
          <Route path="/log-session" element={<LogSession />} />
          <Route path="/log-session/edit/:id" element={<LogSession />} />
          <Route path="/log-session/confirm/:eventId" element={<LogSession />} />
          <Route path="/log-session/correct/:correctEventId" element={<LogSession />} />
          <Route path="/my-sessions" element={<MySessions />} />
          <Route path="/my-sessions/unassigned-claim" element={<UnassignedClaim />} />
          <Route path="/my-sessions/claim/:claimId" element={<OffScheduleEdit key="claim" />} />
          <Route path="/my-sessions/change/:entryId" element={<OffScheduleEdit key="change" />} />
        </>
      )}
      <Route path="*" element={<ErrorComponent />} />
    </Routes>
  </CoachLayout>
)

// Signed in, but not an admin, scheduler, or coach on the roster.
const NoAccess = ({ email }: { email: string }) => {
  const { mutate: logout } = useLogout()
  return (
    <div style={{ maxWidth: 480, margin: '96px auto', padding: 16 }}>
      <Alert
        type="warning"
        showIcon
        message="This account doesn't have access yet"
        description={`${email} isn't set up as a coach, scheduler, or admin. Ask Next Step to add you, then sign in again.`}
        action={<Button onClick={() => logout()}>Log out</Button>}
      />
    </div>
  )
}

// Couldn't reach the server to look up who this is. Not "no access", and not
// signed out either. Try again reloads, because Supabase keeps answering with
// its last failure for a minute -- but only once this site answers, or the
// home-screen app would be left on the browser's own error page.
const CouldNotCheck = () => {
  const [checking, setChecking] = useState(false)
  const retry = async () => {
    setChecking(true)
    try {
      await fetch(`${import.meta.env.BASE_URL}version.json`, { cache: 'no-store' })
      window.location.reload()
    } catch {
      setChecking(false)
    }
  }
  return (
    <div style={{ maxWidth: 480, margin: '96px auto', padding: 16 }}>
      <Alert
        type="warning"
        showIcon
        message="Couldn't connect"
        description="You're still signed in. Check your connection and try again."
        action={
          <Button loading={checking} onClick={retry}>
            Try again
          </Button>
        }
      />
    </div>
  )
}

// The login ended (getIdentity returned null and cleared it from this
// device). Re-running the sign-in check makes <Authenticated> go to /login.
// Deliberately not useLogout(): right after signing back in, the old null can
// still be cached for a moment, and that must not sign the person out again.
const LoginEnded = () => {
  const invalidateAuthStore = useInvalidateAuthStore()
  useEffect(() => {
    invalidateAuthStore()
  }, [])
  return <PageLoading />
}

// Supabase's JWT records how the *current* session was actually established
// (amr = authentication method reference) -- password, otp (magic link and
// recovery links both verify as otp), etc. That's a far more reliable signal
// than sniffing the landing URL: it doesn't depend on which route the
// post-login redirect chain happened to pass through, so there's nothing to
// race against Refine's own "already authenticated, leave /login" redirect.
// Anyone who got in without a password sees the set-password prompt inline,
// with "Skip for now" just dismissing it for the rest of this tab session.
const useNeedsPassword = () => {
  const [needsPassword, setNeedsPassword] = useState<boolean | null>(null)

  useEffect(() => {
    let cancelled = false
    supabaseClient.auth.getSession().then(({ data }) => {
      if (cancelled) return
      const token = data.session?.access_token
      const payload = token ? decodeJwtPayload(token) : null
      const amr = payload?.amr as Array<{ method?: string }> | undefined
      const method = amr?.[0]?.method
      setNeedsPassword(!!method && method !== 'password')
    })
    return () => {
      cancelled = true
    }
  }, [])

  return needsPassword
}

// Plain component state for "skipped" doesn't survive a page reload -- and
// since the underlying session's amr doesn't change just because someone
// skipped, a refresh would bring the prompt right back every time. Back it
// with sessionStorage instead, so skipping actually sticks until either
// they set a password (a real password-based login) or close the tab.
const SKIP_PASSWORD_PROMPT_KEY = 'skip-password-prompt'

const AuthenticatedShell = () => {
  const { data: identity, isLoading } = useGetIdentity<Identity | null>()
  const invalidateAuthStore = useInvalidateAuthStore()
  const needsPassword = useNeedsPassword()
  const [skipped, setSkipped] = useState(() => sessionStorage.getItem(SKIP_PASSWORD_PROMPT_KEY) === 'true')

  const dismissPasswordPrompt = () => {
    sessionStorage.setItem(SKIP_PASSWORD_PROMPT_KEY, 'true')
    setSkipped(true)
  }

  // The login can also end while the app is open (or in another tab): Supabase
  // reports SIGNED_OUT, and re-checking goes to /login instead of leaving
  // screens that quietly load nothing. The timeout is because Supabase's
  // callback must finish before its own functions are called again.
  useEffect(() => {
    const { data } = supabaseClient.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') setTimeout(() => invalidateAuthStore(), 0)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  if (isLoading || needsPassword === null) return <PageLoading />
  if (identity === undefined) return <CouldNotCheck />
  if (identity === null) return <LoginEnded />
  if (needsPassword && !skipped) {
    return <UpdatePassword onSkip={dismissPasswordPrompt} onSuccess={dismissPasswordPrompt} />
  }

  switch (identity.role) {
    case 'admin':
      return <AdminRoutes />
    case 'scheduler':
      return <SchedulerRoutes isCoach={!!identity.coachId} />
    case 'coach':
      return <CoachRoutes />
    default:
      return <NoAccess email={identity.email} />
  }
}

function App() {
  return (
    <HashRouter>
      <ConfigProvider>
        <AntdApp>
          <UpdateBanner />
          <ErrorBoundary>
            <Refine
              dataProvider={dataProvider(supabaseClient)}
              routerProvider={routerBindings}
              authProvider={authProvider}
              notificationProvider={useNotificationProvider}
              resources={[
                {
                  name: 'home',
                  list: '/',
                  meta: { label: 'Home' },
                },
                {
                  name: 'coaches',
                  list: '/coaches',
                  create: '/coaches/create',
                  edit: '/coaches/edit/:id',
                  show: '/coaches/show/:id',
                  meta: { label: 'Coaches' },
                },
                {
                  name: 'programs',
                  list: '/programs',
                  create: '/programs/create',
                  edit: '/programs/edit/:id',
                  meta: { label: 'Programs' },
                },
                {
                  name: 'locations',
                  list: '/locations',
                  create: '/locations/create',
                  edit: '/locations/edit/:id',
                  meta: { label: 'Locations' },
                },
                {
                  name: 'pay_periods',
                  list: '/pay-periods',
                  create: '/pay-periods/create',
                  edit: '/pay-periods/edit/:id',
                  meta: { label: 'Pay Periods' },
                },
                {
                  name: 'rates',
                  list: '/rates',
                  create: '/rates/create',
                  edit: '/rates/edit/:id',
                  meta: { label: 'Rates' },
                },
                {
                  name: 'using-default',
                  list: '/using-default',
                  meta: { label: 'Using the default' },
                },
                {
                  name: 'weekly_rates',
                  list: '/weekly-rates',
                  create: '/weekly-rates/create',
                  edit: '/weekly-rates/edit/:id',
                  meta: { label: 'Weekly Rates' },
                },
                {
                  name: 'one_v_one_rates',
                  list: '/one-v-one-rates',
                  create: '/one-v-one-rates/create',
                  edit: '/one-v-one-rates/edit/:id',
                  meta: { label: '1v1 Rates' },
                },
                {
                  name: 'events',
                  list: '/events',
                  create: '/events/create',
                  edit: '/events/edit/:id',
                  meta: { label: 'Events' },
                },
                {
                  name: 'schedule-board',
                  list: '/schedule-board',
                  meta: { label: 'Schedule Board' },
                },
                {
                  name: 'timesheet_entries',
                  list: '/entries',
                  create: '/entries/create',
                  edit: '/entries/edit/:id',
                  meta: { label: 'Timesheet Entries' },
                },
                {
                  name: 'bulk-import',
                  list: '/bulk-import',
                  meta: { label: 'Bulk Import Events' },
                },
                {
                  name: 'sprocket-import',
                  list: '/sprocket-import',
                  meta: { label: 'Import Calendar' },
                },
                {
                  name: 'sprocket-export',
                  list: '/sprocket-export',
                  meta: { label: 'Export to Sprocket' },
                },
                {
                  name: 'sprocket-link',
                  list: '/sprocket-link',
                  meta: { label: 'Link Sprocket IDs' },
                },
                {
                  name: 'sprocket-mappings',
                  list: '/sprocket-mappings',
                  meta: { label: 'Sprocket Mappings' },
                },
                {
                  name: 'reconciliation',
                  list: '/reconciliation',
                  meta: { label: 'Reconciliation' },
                },
                {
                  name: 'payment-due',
                  list: '/payment-due',
                  meta: { label: 'Payment Due' },
                },
                {
                  name: 'zoho-export',
                  list: '/zoho-export',
                  meta: { label: 'Zoho Export' },
                },
                {
                  name: 'schedulers',
                  list: '/schedulers',
                  create: '/schedulers/create',
                  edit: '/schedulers/edit/:id',
                  meta: { label: 'Schedulers' },
                },
                {
                  name: 'app_settings',
                  list: '/settings',
                  meta: { label: 'Settings' },
                },
              ]}
              options={{
                syncWithLocation: true,
              }}
            >
              <Suspense fallback={<PageLoading />}>
                <Routes>
                  <Route
                    path="/*"
                    element={
                      <Authenticated key="authenticated-routes" redirectOnFail="/login" appendCurrentPathToQuery={false}>
                        <AuthenticatedShell />
                      </Authenticated>
                    }
                  />
                  <Route
                    element={
                      <Authenticated key="auth-pages" fallback={<Outlet />}>
                        <Navigate to="/" />
                      </Authenticated>
                    }
                  >
                    <Route path="/login" element={<Login />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                  </Route>
                  <Route path="/update-password" element={<UpdatePassword />} />
                </Routes>
              </Suspense>
              <DocumentTitleHandler />
            </Refine>
          </ErrorBoundary>
        </AntdApp>
      </ConfigProvider>
    </HashRouter>
  )
}

export default App
