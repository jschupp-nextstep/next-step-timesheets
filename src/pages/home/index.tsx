import { Typography } from 'antd'
import {
  ApartmentOutlined,
  AuditOutlined,
  CalendarOutlined,
  CloudUploadOutlined,
  DollarOutlined,
  EnvironmentOutlined,
  ExportOutlined,
  FieldTimeOutlined,
  FileTextOutlined,
  ImportOutlined,
  LinkOutlined,
  ScheduleOutlined,
  SettingOutlined,
  TagsOutlined,
  TeamOutlined,
  UserSwitchOutlined,
  WalletOutlined,
  CarryOutOutlined,
  UserOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import { TileGrid, type TileSection } from '../../components/TileGrid'
import { usePendingClaimsCount } from '../../utility/usePendingClaimsCount'
import { useUsingDefault } from '../../utility/useUsingDefault'

// Admin landing page (Justin, 2026-10-16): one tile per screen, grouped by
// the job it's part of, instead of landing on the Coaches list.
const SECTIONS: TileSection[] = [
  {
    title: 'Payroll',
    tiles: [
      {
        to: '/payment-due',
        title: 'Payment Due',
        description: 'What each coach is owed for a date range. Mark entries paid, pay weekly coaches, add adjustments.',
        icon: <DollarOutlined />,
      },
      {
        to: '/reconciliation',
        title: 'Reconciliation',
        description: 'Review schedule changes, payment claims, swap requests, 1v1 oversight, and possible double pay.',
        icon: <AuditOutlined />,
      },
      {
        to: '/zoho-export',
        title: 'Zoho Export',
        description: 'Download the Zoho Books CSV for a payroll run.',
        icon: <ExportOutlined />,
      },
      {
        to: '/entries',
        title: 'Timesheet Entries',
        description: 'Every logged session. Edit, add one by hand, or put an entry on hold with a question.',
        icon: <FileTextOutlined />,
      },
    ],
  },
  {
    title: 'Schedule',
    tiles: [
      {
        to: '/schedule-board',
        title: 'Schedule Board',
        description: 'The week at a glance. Assign coaches, sub, change times, cancel a session or a whole day.',
        icon: <ScheduleOutlined />,
      },
      {
        to: '/events',
        title: 'Events',
        description: 'The list of every session. Create one (or a weekly series) and edit details.',
        icon: <CalendarOutlined />,
      },
      {
        to: '/sprocket-import',
        title: 'Import Calendar',
        description: "Upload a Sprocket export. New sessions are added; ones already imported update from Sprocket's changes.",
        icon: <CloudUploadOutlined />,
      },
      {
        to: '/sprocket-export',
        title: 'Export to Sprocket',
        description: "Download the sessions made here that aren't in Sprocket yet, ready for Sprocket's calendar import.",
        icon: <ExportOutlined />,
      },
      {
        to: '/sprocket-link',
        title: 'Link Sprocket IDs',
        description: 'After uploading an export, upload Sprocket’s calendar here so its new rows are tied to these sessions.',
        icon: <LinkOutlined />,
      },
      {
        to: '/sprocket-mappings',
        title: 'Sprocket Mappings',
        description: "Sprocket's IDs for programs, teams, locations and fields, and which teams a new session gets.",
        icon: <ApartmentOutlined />,
      },
      {
        to: '/bulk-import',
        title: 'Bulk Import Events',
        description: "Add many sessions at once from this app's own CSV format, coaches included.",
        icon: <ImportOutlined />,
      },
    ],
  },
  {
    title: 'People & rates',
    tiles: [
      {
        to: '/coaches',
        title: 'Coaches',
        description: 'The roster. Open a coach to see and edit all their rates; add one, or import a list with rates.',
        icon: <TeamOutlined />,
      },
      {
        to: '/rates',
        title: 'Rates',
        description: "Each coach's hourly rate per program, with history. Change a rate from a date forward.",
        icon: <WalletOutlined />,
      },
      {
        to: '/using-default',
        title: 'Using the default',
        description: 'Coaches with upcoming or unpaid sessions in a program they have no rate for. Set the real rate.',
        icon: <WarningOutlined />,
      },
      {
        to: '/weekly-rates',
        title: 'Weekly Rates',
        description: 'Coaches paid a set amount per week instead of by the hour.',
        icon: <CarryOutOutlined />,
      },
      {
        to: '/one-v-one-rates',
        title: '1v1 Rates',
        description: 'Per-session fees for 1v1 training, plus oversight coach and fee.',
        icon: <UserOutlined />,
      },
      {
        to: '/schedulers',
        title: 'Schedulers',
        description: 'People who manage part of the schedule, and which programs, locations, or coaches they cover.',
        icon: <UserSwitchOutlined />,
      },
    ],
  },
  {
    title: 'Setup',
    tiles: [
      {
        to: '/programs',
        title: 'Programs',
        description: 'Program types, how coaches log them, and paid time before the start (e.g. AP +15 min).',
        icon: <TagsOutlined />,
      },
      {
        to: '/locations',
        title: 'Locations',
        description: 'Fields and sites. Camp/Nurse locations carry their fixed half/full-day hours.',
        icon: <EnvironmentOutlined />,
      },
      {
        to: '/pay-periods',
        title: 'Pay Periods',
        description: 'Two-week periods that set how far back coaches can log on their own.',
        icon: <FieldTimeOutlined />,
      },
      {
        to: '/settings',
        title: 'Settings',
        description: 'Cutover date and the date payroll is paid through.',
        icon: <SettingOutlined />,
      },
    ],
  },
]

export const Home = () => {
  const { rows, error } = useUsingDefault()
  const badge = error ? "couldn't count" : rows?.length ? String(rows.length) : undefined
  const claims = usePendingClaimsCount()
  const claimsBadge = claims.failed ? "couldn't count claims" : claims.count ? `${claims.count} waiting` : undefined
  const badges: Record<string, string | undefined> = { '/using-default': badge, '/reconciliation': claimsBadge }
  const sections = SECTIONS.map((s) => ({
    ...s,
    tiles: s.tiles.map((t) => (t.to in badges ? { ...t, badge: badges[t.to] } : t)),
  }))
  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Next Step Timesheets
      </Typography.Title>
      <TileGrid sections={sections} />
    </div>
  )
}
