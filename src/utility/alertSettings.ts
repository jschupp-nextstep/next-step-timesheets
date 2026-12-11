// Urgent schedule-change alerts (0044): the alert address(es) on Settings.
// One address or several separated by commas; blank turns alerts off.

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/

export function parseAlertEmails(value: string | null | undefined): { emails: string[]; invalid: string[] } {
  const parts = (value ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  return { emails: parts.filter((p) => EMAIL.test(p)), invalid: parts.filter((p) => !EMAIL.test(p)) }
}

// What's saved: lowercased, de-duplicated, ", "-joined; null when blank.
export function normalizeAlertEmails(value: string | null | undefined): string | null {
  const { emails } = parseAlertEmails(value)
  const unique = [...new Set(emails.map((e) => e.toLowerCase()))]
  return unique.length ? unique.join(', ') : null
}

export const ALERT_HOURS_MIN = 1
export const ALERT_HOURS_MAX = 336
