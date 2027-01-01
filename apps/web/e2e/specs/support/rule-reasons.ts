/**
 * A shop whose rules were compared with its tickets and change requests, for the tests of the browser (SOU-5): features with rules, a Jira
 * project of the made-up Jira, a file of change requests in Knowledge, and the numbers as a comparison leaves them, without an agent
 * (`apps/platform-api/scripts/seed-rule-reasons.ts`).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { PlatformClient, SpecsRole } from '@nexgile/platform-client'
import type { SeedReason, SeedRuleReasons, SeedWish } from '../../../../platform-api/src/specs/rule-reasons/seed-form.ts'
import { platformScript, setFlag } from '../../support/admin.ts'
import { uploadFile } from './meeting.ts'
import { connected, copied, order, ownJira } from './own-jira.ts'
import { seedDocuments } from './spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, type SpecsTeam } from './specs-fixtures.ts'

export type { SeedReason, SeedRuleReasons, SeedWish }

/** The rules of the shop, by the feature that they stand in. */
export const RULES: Record<string, readonly string[]> = {
  Accounts: ['REQ-ACC-002: Password of 12 signs'],
  Basket: ['REQ-BSK-004: At most 20 of one product'],
  Catalogue: ['REQ-CAT-009: Hidden when out of stock'],
  Orders: ['REQ-ORD-014: A paid order cannot be cancelled', 'REQ-ORD-016: Grace period of one minute'],
  Payments: ['REQ-PAY-007: Pay again within 30 minutes'],
}
/** What people of the shop asked for in Jira. */
export const TICKETS = {
  money: { title: 'Money back took nine days by hand', text: 'Two people in accounting give money back by hand. Until that is built, refuse it once it is paid.' },
  minute: { title: 'Test value was never taken out', text: 'The grace period stayed at one minute after the test.' },
  basket: { title: 'Basket empty after refused card', text: 'A card is refused, and the basket is empty. Let people pay again for half an hour.' },
  card: { title: 'A gift card for schools', text: 'Schools ask for a card that a class can share.' },
} as const
type TicketName = keyof typeof TICKETS
export const REQUESTS_FILE = 'change-requests.md'
export const REQUESTS = [
  '# Change requests', '',
  '## CR-19: Resellers bought everything', '', 'Resellers bought the whole stock in one night. Nobody may buy more than 20 of one product.', '',
  '## Audit 2024, finding 3', '', 'Passwords of eight signs are too short. Take at least 12 signs.', '',
].join('\n')

export interface ReasonShop {
  client: PlatformClient
  params: { orgId: string; projectId: string }
  key: string
  /** The features' documents, by title. */
  documents: Record<string, string>
  /** The keys that the tickets got in Jira. */
  tickets: Record<TicketName, string>
  /** The addresses of the page and of the features. */
  page: string
  features: string
}

interface Options {
  key?: string
  members?: ReadonlyArray<[email: string, role: SpecsRole]>
  /** The switch is on for the organisation, unless told otherwise. */
  isOn?: boolean
  rules?: Record<string, readonly string[]>
}

const markdownOf = (title: string, rules: readonly string[]) => [`# ${title}`, '', '## Requirements', '', ...rules.map((r) => `- ${r}`), ''].join('\n')

/** The shop before anything was compared. */
export async function shopWithTickets(team: SpecsTeam, { key = 'SHOP', members = [], isOn = true, rules = RULES }: Options = {}): Promise<ReasonShop> {
  await setFlag('specs.full_depth', '--enabled', 'true', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Alpine Outfitters', key, visibility: 'private' })
  for (const [email, role] of members) await addProjectMember(team, project.id, email, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const documents: Record<string, string> = {}
  for (const [i, title] of Object.keys(rules).entries()) documents[title] = (await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: `feature-${i + 1}`, title } })).id
  await seedDocuments(team, Object.entries(rules).map(([title, some]) => ({ document: documents[title]!, markdown: markdownOf(title, some) })))
  const jira = await ownJira(0, ['Story', 'Bug'])
  const tickets = {} as Record<TicketName, string>
  for (const [name, ticket] of Object.entries(TICKETS)) tickets[name as TicketName] = (await order<{ key: string }>('ticket', { product: 'cloud', project: jira.key, type: 'Story', status: 'Done', ...ticket })).key
  await copied(team, project.id, await connected(team, jira), jira, Object.keys(TICKETS).length)
  await uploadFile({ team, params }, REQUESTS_FILE, Buffer.from(REQUESTS), 'text/markdown')
  const home = specsPaths.project(team.orgSlug, key)
  return { client, params, key, documents, tickets, page: `${home}/requirements/reasons`, features: `${home}/features` }
}

/** What a comparison of the shop found: four reasons that fit, one that may, one rule without any, and a ticket that fits none. */
export function found(shop: Pick<ReasonShop, 'tickets'>): SeedRuleReasons {
  const t = shop.tickets
  const wishes: SeedWish[] = [
    { ticket: t.money, on: '2023-06-02', done: '2023-06-14' },
    { ticket: t.minute, on: '2023-10-02', done: '2023-10-04' },
    { ticket: t.basket, on: '2025-01-08', done: '2025-01-20' },
    { ticket: t.card, on: '2025-03-03', done: '2025-04-01' },
    { file: REQUESTS_FILE, name: 'CR-19', title: 'Resellers bought everything', on: '2024-03-04', done: '2024-03-09' },
    { file: REQUESTS_FILE, name: 'Audit 2024, finding 3', on: '2024-09-01', done: '2024-09-12' },
  ]
  const reasons: SeedReason[] = [
    { rule: 'REQ-ORD-014', wish: 0, fit: 94, words: ['cancel', 'paid', 'money back'], files: ['src/orders/cancel-order.ts'], lines: true, days: 2, quote: 'Two people in accounting give money back by hand. Until that is built, refuse it once it is paid.' },
    { rule: 'REQ-ORD-014', wish: 1, fit: 55, words: ['one minute'] },
    { rule: 'REQ-ORD-016', wish: 1, fit: 88, words: ['grace period', 'one minute'], files: ['src/orders/grace.ts'], days: 0, quote: 'The grace period stayed at one minute after the test.' },
    { rule: 'REQ-BSK-004', wish: 4, fit: 91, words: ['20', 'one product'], quote: 'Nobody may buy more than 20 of one product.' },
    { rule: 'REQ-PAY-007', wish: 2, fit: 63, words: ['pay again'], quote: 'Let people pay again for half an hour.' },
    { rule: 'REQ-ACC-002', wish: 5, fit: 97, words: ['12 signs'], quote: 'Take at least 12 signs.' },
    { rule: 'REQ-CAT-009', wish: 3, fit: 22 },
  ]
  return { wishes, reasons }
}

/** Writes what a comparison would have found. */
export async function seedReasons(team: SpecsTeam, key: string, reasons: SeedRuleReasons): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'rule-reasons-'))
  try {
    writeFileSync(join(dir, 'reasons.json'), JSON.stringify(reasons))
    await platformScript(['scripts/seed-rule-reasons.ts', '--org', team.orgId, '--project', key, '--file', join(dir, 'reasons.json')])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---- the page ----

export const reasonsPage = (page: Page, state = 'done') => page.locator(`[data-reasons-page="${state}"]`)
/** The row of a rule, by its id or a part of its words. */
export const ruleRow = (page: Page, words: string) => page.locator('[data-reason-row]').filter({ hasText: words })
export const card = (page: Page) => page.locator('[data-reason-card]')
export const numberOf = (page: Page, which: 'fits' | 'maybe' | 'none' | 'wishes') => page.locator(`[data-reasons-number="${which}"]`)
/** What the foot of the page says was done. */
export const said = (page: Page) => page.locator('[data-reasons-said]')

export async function openReasons(page: Page, team: SpecsTeam, shop: Pick<ReasonShop, 'page'>): Promise<void> {
  await openShown(page, team, shop.page, reasonsPage(page))
  await expect(page.locator('[data-reason-row]').first()).toBeVisible()
}
export const counts = (page: Page) => page.locator('[data-reasons-number]').evaluateAll((all) => all.map((one) => Number((one as HTMLElement).dataset.count)))
