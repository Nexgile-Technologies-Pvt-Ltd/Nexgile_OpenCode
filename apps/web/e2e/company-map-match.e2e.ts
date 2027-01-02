/**
 * ONE-3 (#2443): two lists without a common number, on the local stack (docs/agents/matching.md): a match is written in its form, tried, approved by somebody else, kept, and made again.
 * The lists are made up, so each pair that the page shows can be looked up in their truth.
 */
import type { Page } from '@playwright/test'
import { setCompanyMap } from './support/company-map-ask.ts'
import { answerOf, approveEntry, connectLists, listObject, type Lists, writeEntry } from './support/company-map-match.ts'
import { closeShop, inShop, setDatabases } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.match.${key}`, values)
const TITLE = 'Clients of Support with Customers of the CRM'
const ENTRY = 'clients-of-support-with-customers-of-the-crm'
const pathOf = (org: TestOrg, query = '') => `/o/${org.slug}/map/entries${query && `?${query}`}`
const numberOf = async (page: Page, name: string): Promise<number> => Number((await page.locator(`[data-match-number="${name}"] dd`).textContent())!.replace(/\D/g, ''))
const isDone = (page: Page) => expect(page.locator('[data-match-state="done"]')).toBeVisible({ timeout: 90_000 })

let lists: Lists | undefined
test.beforeEach(() => test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not'))
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (lists) await closeShop(lists.shop)
  lists = undefined
})

async function pick(page: Page, side: 'from' | 'to', title: string): Promise<void> {
  const box = page.locator(`[data-entry-picker="${side}"]`)
  await box.getByRole('combobox').fill(title.slice(0, 10))
  await box.getByRole('option', { name: title }).click()
}

test('two lists are matched by name, address and phone: written, tried, approved by somebody else, kept, explained, and made again', async ({ page, org, addMember }) => {
  test.setTimeout(300_000)
  await addMember(org, 'editor@acme.test', 'editor')
  lists = await connectLists(page, org)
  await page.setViewportSize(WIDE)

  await signInAs(page, 'editor@acme.test', pathOf(org, 'page=new'))
  await writeEntry(page, org, 'object', listObject('client', 'Clients of Support', 'clients', 'support'))
  await writeEntry(page, org, 'object', listObject('customer', 'Customers of the CRM', 'customers', 'crm'))
  await page.locator('[data-make="match"]').click()
  const form = page.locator('[data-write-kind="match"]')
  await pick(page, 'from', 'Clients of Support')
  await pick(page, 'to', 'Customers of the CRM')
  await page.locator('[data-match-take]').click()
  await expect(form.locator('[data-match-line]')).toHaveCount(7)
  await page.locator('[data-write="title"]').fill(TITLE)
  await shot(page, 'form')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'the form of a match')
  await page.locator('[data-write-save="draft"]').click()

  // nobody has approved it yet: it can be tried, and no pair is kept
  await expect(page.locator(`[data-match-page="${ENTRY}"]`)).toBeVisible()
  await expect(page.locator('[data-match-state="none"]')).toBeVisible()
  await expect(page.locator('[data-match-keep]')).toBeDisabled()
  await page.locator('[data-match-run]').click()
  await isDone(page)
  expect(await numberOf(page, 'lefts')).toBe(120)
  const same = await numberOf(page, 'same')
  expect(same).toBeGreaterThan(70)
  await expect(page.locator('[data-match-pairs]')).toHaveCount(0)
  await shot(page, 'tried')
  await inBothThemes(page)

  // the owner approves, and wants its pairs kept
  await signInAs(page, org.owner.email, pathOf(org, `entry=match/${ENTRY}`))
  for (const id of ['client', 'customer']) await approveEntry(page, org, 'object', id)
  await page.reload()
  await page.locator('[data-decide="approve"]').click()
  await expect(page.getByText('You approved')).toBeVisible()
  await page.locator('[data-map-list]').getByRole('link', { name: TITLE }).click()
  await expect(page.locator('[data-match-keep]')).toBeEnabled()
  await page.locator('[data-match-keep]').click()
  await expect(page.locator('[data-match-kept="on"]')).toBeVisible()
  await expect(page.locator('[data-match-pairs]')).toBeVisible({ timeout: 90_000 })
  await shot(page, 'kept')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'a match')

  // what is shown of a pair is its two numbers and why, and it is right
  await page.locator('[data-match-pairs] summary').click()
  const rows = page.locator('[data-match-pairs-of="same"] tbody tr')
  await expect(rows.first()).toBeVisible()
  const shown = await rows.allInnerTexts()
  const wrong = shown.filter((row) => { const [left, right] = row.split(/\s+/); return lists!.lists.truth.get(left!) !== right })
  expect(wrong.length).toBeLessThanOrEqual(1)
  await page.locator('[data-match-show="look"]').click()
  await expect(page.locator('[data-match-pairs-of="look"]')).toBeVisible()
  await inBothThemes(page)
  for (const row of [...lists.lists.left, ...lists.lists.right]) for (const said of [row[1], row[2], row[6], row[7]]) if (said && said.length > 6) expect(shown.join('\n')).not.toContain(said)

  // one more client comes, and somebody makes it again
  await inShop(lists.shop, `insert into lists.clients (no, name, street, postal_code, town, country, phone, mail) select 'new-1', name, street, postal_code, town, country, phone, mail from lists.customers where no = ${`'${lists.lists.right[0]![0]}'`}`)
  await page.locator('[data-match-run]').click()
  await expect.poll(() => numberOf(page, 'lefts'), { timeout: 90_000 }).toBe(121)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'a match on a phone')
  await shot(page, 'phone')
  await inBothThemes(page)
})

test('with the switch off there is no map and no route, and whoever may not ask a source has no match over it', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/Failed to load resource: the server responded with a status of 40[34]/)
  const params = { orgId: org.id, entryId: 'clients' }
  const client = platformClient(page.request)
  const routes = (by = client): Array<Promise<string>> => [
    answerOf(by.call('companyMap.match.get', { params })), answerOf(by.call('companyMap.match.pairs', { params, query: {} as never })), answerOf(by.call('companyMap.match.run', { params, body: {} })),
    answerOf(by.call('companyMap.match.stop', { params, body: { run: '0190a0a0-0000-7000-8000-000000000001' } })), answerOf(by.call('companyMap.match.keep', { params, body: { keep: true } })),
    answerOf(by.call('companyMap.match.look', { params, body: {} as never })), answerOf(by.call('companyMap.match.answers', { params, query: {} as never })),
    answerOf(by.call('companyMap.match.answer', { params, body: { from: ['1'], to: ['1'], answer: 'same' } as never })), answerOf(by.call('companyMap.match.back', { params: { ...params, answerId: '0190a0a0-0000-7000-8000-000000000001' }, body: {} })),
  ]
  expect(await Promise.all(routes())).toEqual(Array.from({ length: 9 }, () => 'feature_disabled'))
  await page.goto(pathOf(org, 'entry=match/clients'))
  await expect(page.locator('[data-company-entries]')).toHaveCount(0)

  await addMember(org, 'viewer@acme.test', 'viewer')
  lists = await connectLists(page, org)
  await writeEntry(page, org, 'object', listObject('client', 'Clients of Support', 'clients', 'support'))
  await writeEntry(page, org, 'object', listObject('customer', 'Customers of the CRM', 'customers', 'crm'))
  await writeEntry(page, org, 'match', { id: 'clients', title: TITLE, from: { object: 'client' }, to: { object: 'customer' }, compare: [{ as: 'name', from: ['name'], to: ['name'] }, { as: 'phone', from: ['phone'], to: ['phone'] }], source: { kind: 'database', ref: 'support' }, owner: 'role:support-lead', valid: { from: '2026-12-01', until: null } })
  expect(await answerOf(client.call('companyMap.match.get', { params }))).toBe('ok')
  await signInAs(page, 'viewer@acme.test', pathOf(org, 'entry=match/clients'))
  expect((await Promise.all(routes(platformClient(page.request)))).filter((code) => code !== 'not_found' && code !== 'forbidden')).toEqual([])
  await expect(page.locator('[data-match-page]')).toHaveCount(0)
})
