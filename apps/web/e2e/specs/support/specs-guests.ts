/**
 * Guests of an organisation in the browser tests (SGN-2): each in a context of their own with a console guard, invited
 * through the API and signed in on the page their invitation leads to. A test file calls `closeGuests` after each test.
 */
import { randomBytes } from 'node:crypto'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import type { TestOrg } from '../../support/fixtures.ts'
import { ConsoleGuard, RequestGuard } from '../../support/guards.ts'
import { orgsGoneElsewhere, signInNew } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { expect } from './specs-fixtures.ts'

export const sharedPath = (orgSlug: string, documentId?: string) => `/shared/${orgSlug}${documentId ? `/${documentId}` : ''}`
export const newAddress = (label: string, domain = 'client.test') => `${label}-${randomBytes(4).toString('hex')}@${domain}`

export interface Guest {
  email: string
  context: BrowserContext
  page: Page
  consoleGuard: ConsoleGuard
  requestGuard: RequestGuard
  /** The answers of the API and the web app that refused something, with the page's address then. */
  refused: string[]
}

const opened: Guest[] = []

export async function newGuest(browser: Browser, email: string, options: { width?: number } = {}): Promise<Guest> {
  const context = await browser.newContext(options.width ? { viewport: { width: options.width, height: 640 } } : {})
  const requestGuard = new RequestGuard([]).attach(context)
  const page = await context.newPage()
  const guest: Guest = { email, context, page, consoleGuard: new ConsoleGuard(orgsGoneElsewhere).attach(page), requestGuard, refused: [] }
  context.on('response', response => {
    if (response.status() >= 400) guest.refused.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname} on ${new URL(page.url()).pathname}`)
  })
  opened.push(guest)
  return guest
}

/** The requests before the sign-in are refused as they should be: what a guest's own pages ask starts after it. */
export function signedInNow(guest: Guest): void {
  guest.refused.length = 0
}

/** Closes every guest's context, then fails for what their consoles said. */
export async function closeGuests(): Promise<void> {
  const guests = opened.splice(0)
  for (const guest of guests) await guest.context.close().catch(() => {})
  for (const guest of guests) guest.consoleGuard.check()
  for (const guest of guests) guest.requestGuard.checkSigns()
}

/** SGN-10: the same with a role on the whole project; the guest's page is `path` then. */
export async function letInProject(browser: Browser, owner: Page, org: Pick<TestOrg, 'id'>, projectId: string, role: 'viewer' | 'commenter' | 'editor', path: string): Promise<Guest> {
  const email = newAddress('guest')
  const endsOn = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
  const invited = await platformClient(owner.request).call('specs.guests.invite', { params: { orgId: org.id, projectId }, body: { email, wholeProject: true, role, endsOn } })
  if (invited.result !== 'invited') throw new Error(`${email} was a guest already`)
  const guest = await newGuest(browser, email)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(invited.acceptUrl)
  signedInNow(guest)
  await guest.page.locator('[data-guest-open]').click()
  // the page takes the secret out of its address at once; it is left when the invitation was accepted
  await expect(guest.page.locator('[data-guest-open]')).toHaveCount(0, { timeout: 30_000 })
  await guest.page.goto(path)
  return guest
}

/** Invites through the API and signs the guest in on the page the invitation leads to. */
export async function letIn(browser: Browser, owner: Page, org: Pick<TestOrg, 'id' | 'slug'>, projectId: string, documentId: string, options: { role?: 'approver' | 'commenter' | 'viewer'; email?: string; width?: number } = {}): Promise<Guest> {
  const email = options.email ?? newAddress('guest')
  const invited = await platformClient(owner.request).call('specs.guests.invite', { params: { orgId: org.id, projectId }, body: { email, documentIds: [documentId], role: options.role ?? 'approver' } })
  if (invited.result !== 'invited') throw new Error(`${email} was a guest already`)
  const guest = await newGuest(browser, email, options)
  await signInNew(guest.page, email, '/account')
  await guest.page.goto(invited.acceptUrl)
  signedInNow(guest)
  await guest.page.locator('[data-guest-open]').click()
  await expect(guest.page).toHaveURL(`${stack.web}${sharedPath(org.slug, documentId)}`)
  await expect(guest.page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  return guest
}
