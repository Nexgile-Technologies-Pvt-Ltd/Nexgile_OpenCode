/**
 * WEB-15's journeys (the inbox, notification preferences, unsubscribe, API tokens):
 *
 * - `devNotify(org, email, type, data)`: one notification of a catalogue type through platform-api's development
 *   script (`apps/platform-api/scripts/dev-notify.ts`, WEB-15 step 12), which calls PLT-12's `notify()` in the
 *   organisation's transaction, so it reaches the inbox, the live stream and the email outbox as a product's would.
 * - `freshOwner(label)`: an `orgOwner` of the test's own (`web15-<label>-<hex>@example.test`, signed in through the
 *   development sign-in's `loginHint`), for a journey that changes person-wide settings (preferences for every
 *   organisation, the person's tokens) and must never meet another test's or another browser's.
 * - Mailpit (`stack.mail`), through its API v1 (https://mailpit.axllent.org/docs/api-v1/, checked against the
 *   stack's Mailpit v1.34): `GET /api/v1/search?query=to:"<address>"` lists the messages sent to an address, newest
 *   first, and `GET /api/v1/message/<ID>` has one message with its text. A test reads only its own person's mail.
 *
 * Neither the script nor Mailpit is on staging: a test that needs them skips there (`NEEDS_LOCAL_STACK`).
 */
import { randomBytes } from 'node:crypto'
import { expect } from '@playwright/test'
import { platformScript } from './admin.ts'
import { STAGING_DIR } from './people.ts'
import { stack } from './stack.ts'

export const NEEDS_LOCAL_STACK = 'needs the local stack: platform-api\'s development notification script and Mailpit'

/** Whether this run has the local stack's script and Mailpit (not staging). */
export function localStack(): boolean {
  return !STAGING_DIR()
}

export interface DevNotified {
  type: string
  orgId: string
  userId: string
  /** In-app notifications created (0 when the person turned the type off in the app). */
  created: number
  /** Emails queued in the outbox (0 when the person turned its email off). */
  queuedEmails: number
  payload: Record<string, unknown>
}

/**
 * One notification of `type` to `email` in `org`: the type's defaults (a `thread.*` type names the person's first
 * workspace in the organisation) with `data` on top.
 */
export async function devNotify(org: { id: string }, email: string, type: string, data?: Record<string, unknown>): Promise<DevNotified> {
  const args = ['scripts/dev-notify.ts', '--org', org.id, '--user', email, '--type', type]
  if (data) args.push('--data', JSON.stringify(data))
  const out = await platformScript(args)
  const line = out.trim().split('\n').pop() ?? ''
  try {
    return JSON.parse(line) as DevNotified
  } catch {
    throw new Error(`dev-notify.ts printed no result: ${out.slice(0, 300)}`)
  }
}

/** An `orgOwner` fixture value: a new person for each test (see the file header). */
export function freshOwner(label: string) {
  return async ({}, use: (email: string) => Promise<void>) => {
    await use(`web15-${label}-${randomBytes(4).toString('hex')}@example.test`)
  }
}

export interface MailSummary {
  ID: string
  Subject: string
  Created: string
  To: Array<{ Address: string }>
}

export interface MailMessage {
  ID: string
  From: { Name: string; Address: string }
  Subject: string
  Text: string
  HTML: string
}

async function mailJson<T>(path: string): Promise<T> {
  const response = await fetch(`${stack.mail}${path}`)
  if (!response.ok) throw new Error(`Mailpit answered ${response.status} to ${path.replace(/query=[^&]*/, 'query=…')}`)
  return (await response.json()) as T
}

/** The messages sent to `address`, newest first. */
export async function mailTo(address: string): Promise<MailSummary[]> {
  const { messages } = await mailJson<{ messages: MailSummary[] | null }>(`/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}&limit=50`)
  return messages ?? []
}

/** One message with its text and HTML. */
export function mailMessage(id: string): Promise<MailMessage> {
  return mailJson<MailMessage>(`/api/v1/message/${encodeURIComponent(id)}`)
}

/**
 * Waits for a message to `address` whose subject matches `subject` (the outbox job sends within seconds). With `says`, the
 * one whose text has it: a person of the seed has the emails of earlier runs on the same stack too.
 */
export async function waitForMail(address: string, subject: RegExp, timeout = 30_000, says?: string): Promise<MailMessage> {
  let found: MailMessage | undefined
  await expect.poll(async () => {
    for (const m of (await mailTo(address)).filter(m => subject.test(m.Subject))) {
      const message = await mailMessage(m.ID)
      if (says === undefined || message.Text.includes(says)) return !!(found = message)
    }
    return false
  }, { timeout, message: `an email to ${address} about ${subject}` }).toBe(true)
  return found!
}

/** The two unsubscribe links of an email's text: from this type's emails, and from all of the organisation's. */
export function unsubscribeLinks(message: MailMessage): { type: string; all: string } {
  const type = /Unsubscribe from these emails: (\S+)/.exec(message.Text)?.[1]
  const all = /Unsubscribe from all emails: (\S+)/.exec(message.Text)?.[1]
  if (!type || !all) throw new Error(`the email "${message.Subject}" has no unsubscribe links in its text`)
  return { type, all }
}
