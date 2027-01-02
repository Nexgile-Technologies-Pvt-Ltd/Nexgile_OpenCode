/**
 * The review of the business map (ONT-6) on the local stack:
 *
 * - The owner goes through a map without a mouse: approve, reject with a reason, change a value and approve it, give it to somebody else,
 *   later. The next entry opens each time, and the file and the audit log say what was decided.
 * - Who may not approve sees the entry with every word and no button, and the API refuses; another organisation gets 404.
 * - An entry that somebody changes while it is open cannot be approved, and the page shows what changed. Two people at the same moment.
 * - An action that cannot be taken back needs two people, also when it belongs to one of them. An entry of a person who left needs another
 *   owner first.
 * - A version from before an approval comes back, and one press approves the entry again.
 * - A variant of a decision table is an entry of its own: whoever answers for it approves it, and nothing else.
 * - Drafts from a file, up to 50 approved with one click, and a mark where somebody was very fast.
 * - The results of `map check` from a file: what passed is tested, and an entry that somebody changed since gets none.
 * - 5,000 entries and an entry with 60 fields.
 * - A phone (320 px), a browser at 200%, both themes with axe, and long, Arabic and emoji texts.
 * - A slow and a failed request, back and reload, a deleted project, and Studio turned off.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import type { StudioMapKey, StudioProject } from '@nexgile/platform-client'
import { FILE as VARIANTS, PATH as VARIANTS_PATH } from '../../src/studio/tables/variants/__tests__/made-up.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { actionDraft, mapPath, objectDraft, ruleDraft, sendDrafts, type Draft } from './support/map.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectFocusInSight, expectNoSidewaysScroll, leaveStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const row = (page: Page, key: string) => page.locator(`[data-map-row="${key}"]`)
const rows = (page: Page) => page.locator('[data-map-row]').evaluateAll(all => all.map(one => one.getAttribute('data-map-row')!))
const entry = (page: Page, key: string) => page.locator(`[data-map-entry="${key}"]`)
const decide = (page: Page, what: string) => page.locator(`[data-decide="${what}"]`)
const openForm = (page: Page, what: string) => page.locator(`[data-open="${what}"]`)
const done = (page: Page) => page.locator('[data-map-done]')
const total = (page: Page) => page.locator('[data-map-total]')
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const keyOf = (key: string) => ({ kind: key.split('/')[0] as StudioMapKey['kind'], id: key.split('/')[1]! })

/** What a map says about one entry, asked by a member. */
const now = (request: APIRequestContext, org: TestOrg, project: StudioProject, key: string) =>
  platformClient(request).call('studio.map.get', { params: { orgId: org.id, projectId: project.id, kind: keyOf(key).kind, entryId: keyOf(key).id } })
const send = (request: APIRequestContext, org: TestOrg, project: StudioProject, key: string, body: object) =>
  platformClient(request).call('studio.map.decide', { params: { orgId: org.id, projectId: project.id, kind: keyOf(key).kind, entryId: keyOf(key).id }, body: body as never })
const auditOf = async (request: APIRequestContext, org: TestOrg) => {
  const { items } = await platformClient(request).call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } })
  return items.filter(({ action }) => action.startsWith('studio.entry.') || action.startsWith('studio.map.')).reverse()
}

/** A page of its own for another person. */
async function pageOf(browser: Browser, email: string, path: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, email, path)
    await use(theirs)
  } finally {
    await context.close()
  }
}

/** Both themes, one after the other; the test goes on in the light one. */
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

/** Presses Tab until the element that has the focus fits, as somebody without a mouse does. */
async function tabTo(page: Page, selector: string, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  // Somebody without a mouse waits for the page as well
  await page.locator(selector).first().waitFor()
  for (let press = 0; press < 80; press++) {
    if (await page.evaluate(wanted => document.activeElement?.matches(wanted) ?? false, selector)) return
    await page.keyboard.press(key)
  }
  throw new Error(`80 presses of ${key} did not reach ${selector}`)
}
const press = async (page: Page, selector: string) => { await tabTo(page, selector); await page.keyboard.press('Enter') }
const headingHasFocus = (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('H2')

const LINK: Draft = {
  kind: 'link',
  content: {
    id: 'order-invoice', title: 'The invoice of an order', from: { object: 'order', fields: ['orderId'] }, to: { object: 'invoice', fields: ['invoiceId'] }, many: 'one_to_one',
    owner: 'role:shop-lead', valid: { from: '2027-01-01', until: null }, source: { kind: 'database', ref: 'shop', found_by: { method: 'match', share: 98 } },
  },
}

test('the owner goes through the map without a mouse, and the file and the audit log say what was decided', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await sendDrafts(page.request, org, project, [objectDraft('order', 'Order'), ruleDraft('no-question', 'Refund without asking')])
  await page.goto(projectPath(org, project))
  await press(page, 'a[href$="/map"]')
  await expect(total(page)).toHaveAttribute('data-map-total', '7')
  // what can do the most harm first: the action, the rules about money, and then what only reads
  expect(await rows(page)).toEqual(['action/book-refund', 'rule/no-question', 'rule/refund-allowed', 'read/get-invoice', 'read/get-refund', 'object/invoice', 'object/order'])
  await press(page, '[data-map-begin]')
  await expect(entry(page, 'action/book-refund')).toBeVisible()
  await headingHasFocus(page)

  // the action needs two people, so it stays in the list; the next one opens
  await press(page, '[data-decide="approve"]')
  await expect(entry(page, 'rule/no-question')).toBeVisible()
  await expect(done(page)).toContainText(en('studio.map.done.needsMore', { title: 'Book a refund' }))
  await headingHasFocus(page)
  await expect(row(page, 'action/book-refund')).toContainText(en('studio.map.withOthers'))
  await expect(row(page, 'rule/no-question').locator('[data-with-others]')).toHaveCount(0)

  // one value is changed and approved in one go
  await press(page, '[data-open="change"]')
  await tabTo(page, '[data-change-value="description"]')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Up to 500 euros nobody is asked.')
  // a 31 February is not "no day", also for the button that does not send the form
  const from = page.locator('[data-change-value="valid.from"]')
  const day = await from.inputValue()
  await from.focus()
  await page.keyboard.type('0231')
  await press(page, '[data-decide="change-approve"]')
  await expect(from).toBeFocused()
  await expect(from).toHaveAttribute('aria-invalid', 'true')
  await from.fill(day)
  await press(page, '[data-decide="change-approve"]')
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Refund without asking' }))
  await expect(row(page, 'rule/no-question')).toHaveCount(0)

  // a rejection needs a reason; nothing uses this one yet, so nothing is said about agents that do
  await press(page, '[data-open="reject"]')
  await expect(page.locator('[data-in-use]')).toHaveCount(0)
  await press(page, '[data-decide="reject"]')
  await expect(page.getByText(en('studio.map.decide.reasonMissing'))).toBeVisible()
  await expect(page.locator('textarea[aria-invalid="true"]')).toBeFocused()
  await page.keyboard.type('It was a try.')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(entry(page, 'read/get-invoice')).toBeVisible()
  await expect(done(page)).toContainText(en('studio.map.done.reject', { title: 'When a refund is allowed' }))

  // later: nothing is decided, and it is not the next one again
  await press(page, '[data-later]')
  await expect(entry(page, 'read/get-refund')).toBeVisible()
  await press(page, '[data-open="give"]')
  await tabTo(page, 'input[list]')
  await page.keyboard.type('shop lead')
  await page.keyboard.press('Enter')
  await expect(page.getByText(en('studio.map.give.roleWrong')).first()).toBeVisible()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('shop-lead')
  await page.keyboard.press('Enter')
  await expect(entry(page, 'object/invoice')).toBeVisible()
  await press(page, '[data-decide="approve"]')
  await expect(entry(page, 'object/order')).toBeVisible()
  await press(page, '[data-decide="approve"]')
  // that was the last one that the person has not looked at
  await expect(page.locator('[data-map-start="3"]')).toBeVisible()
  await headingHasFocus(page)
  // the action has their approval already: it is not theirs to decide any more, and not the one to begin with (#2087)
  await expect(page.locator('[data-map-start]')).toContainText(en('studio.map.start.waiting_other', { number: '2' }))
  await expect(page.locator('[data-waiting-others="1"]')).toHaveText(en('studio.map.start.othersToo_one', { number: '1' }))
  await press(page, '[data-map-begin]')
  await expect(entry(page, 'read/get-invoice')).toBeVisible()
  await headingHasFocus(page)

  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { orgId: org.id, projectId: project.id, version: (await platformClient(page.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })).version } })
  const file = (path: string) => files.find(one => one.path === path)?.content
  expect(file('ontology/rules/no-question.yaml')).toMatch(/Up to 500 euros nobody is asked\.[\s\S]*state: approved/)
  expect(file('ontology/rules/refund-allowed.yaml')).toBeUndefined()
  expect(file('ontology/reads/get-refund.yaml')).toContain('owner: role:shop-lead')

  const audit = (await auditOf(page.request, org)).filter(({ action }) => action.startsWith('studio.entry.'))
  expect(audit.map(({ action, target }) => `${action} ${JSON.stringify(target)}`).length).toBe(7)
  for (const one of audit) {
    expect(one.actor, one.action).toMatchObject({ id: org.owner.userId })
    expect(JSON.stringify(one), one.action).toMatch(/book-refund|no-question|refund-allowed|get-refund|invoice|order/)
  }
  for (const one of audit.filter(({ action }) => action === 'studio.entry.approved')) expect(JSON.stringify(one)).toMatch(/sha256:[0-9a-f]{64}/)
})

test('who may not approve sees every word and no button, and the API refuses; another organisation gets 404', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const key = 'rule/refund-allowed'
  const { digest, revision } = await now(page.request, org, project, key)
  for (const [email, role] of [['viewer@acme.test', 'viewer'], ['editor@acme.test', 'editor']] as const) {
    await addMember(org, email, role)
    await pageOf(browser, email, mapPath(org, project, { entry: keyOf(key) }), async (theirs) => {
      await expect(entry(theirs, key)).toBeVisible()
      await expect(theirs.locator('[data-entry-field="table"]')).toContainText('Finance decides about more than 5000 euros.')
      await expect(theirs.locator('blockquote')).toBeVisible()
      await expect(theirs.locator('[data-entry-read-only]')).toHaveText(en('studio.map.refused.no_right'))
      await expect(theirs.locator('[data-decide], [data-open], [data-map-decisions], input[type="checkbox"]')).toHaveCount(0)
      // an editor brings drafts in; a viewer only reads
      await expect(theirs.locator('[data-open-page="drafts"]')).toHaveCount(role === 'editor' ? 1 : 0)
      await expectNoSeriousViolations(theirs)
      const refused = await send(theirs.request, org, project, key, { decision: 'approve', seen: digest, revision }).then(() => null, (error: { status: number }) => error.status)
      expect([role, refused]).toEqual([role, 403])
    })
  }
  const outside = await signedInRequestContext('owner@globex.test')
  try {
    for (const path of ['', '/reviewers', `/entries/${key}`]) expect([path, (await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/projects/${project.id}/map${path}`)).status()]).toEqual([path, 404])
  } finally {
    await outside.request.dispose()
  }
  expect((await now(page.request, org, project, key)).state).toBe('draft')
})

test('an entry that somebody changes while it is open is not approved, and the page shows what changed', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await addMember(org, 'admin@acme.test', 'admin')
  const key = 'action/book-refund'
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await expect(entry(page, key)).toBeVisible()
  await expect(page.locator('[data-entry-field="limit"]')).toContainText(/EUR\s5,000\.00/)

  const theirs = await signedInRequestContext('admin@acme.test')
  try {
    const { revision, content } = await now(theirs.request, org, project, key)
    await send(theirs.request, org, project, key, { decision: 'change', revision, content: { ...content, limit: { ...(content.limit as object), max: '9000.00' } } })
    await decide(page, 'approve').click()
    await expect(page.locator('[data-entry-news="changed"]')).toBeVisible()
    await headingHasFocus(page)
    await expect(page.locator('[data-entry-news]')).toContainText(/because Adam Admin was faster \(changed, /)
    // the sentence of the comparison has both limits
    await expect(page.locator('[data-entry-news] [data-map-changes="1"]')).toContainText(/9,000\.00[\s\S]*5,000\.00/)
    await expect(page.locator('[data-entry-field="limit"]')).toContainText(/EUR\s9,000\.00/)
    await shot(page, 'changed-while-open')
    await expectAccessible(page)
    expect((await now(page.request, org, project, key)).approvals.given).toEqual([])

    // seen, and approved as it is now; the other person finishes it
    await page.locator('[data-entry-seen]').click()
    await expect(page.locator('[data-entry-news]')).toHaveCount(0)
    await decide(page, 'approve').click()
    await expect(done(page)).toContainText(en('studio.map.done.needsMore', { title: 'Book a refund' }))
    await pageOf(browser, 'admin@acme.test', mapPath(org, project, { entry: keyOf(key) }), async (admin) => {
      await expect(admin.getByText(en('studio.map.approvedSoFar', { at: 1, of: 2, names: 'Olivia Owner' }))).toBeVisible()
      await expect(decide(admin, 'approve')).toHaveText(en('studio.map.decide.approveOf', { at: 2, of: 2 }))
      await decide(admin, 'approve').click()
      await expect(done(admin)).toContainText(en('studio.map.done.approve', { title: 'Book a refund' }))
    })
    expect((await now(page.request, org, project, key)).state).toBe('approved')

    // two people at the same moment: the one who was slower is told who decided, and what
    const second = 'object/invoice'
    await page.goto(mapPath(org, project, { entry: keyOf(second) }))
    await expect(entry(page, second)).toBeVisible()
    const seen = await now(theirs.request, org, project, second)
    await send(theirs.request, org, project, second, { decision: 'approve', seen: seen.digest, revision: seen.revision })
    await decide(page, 'approve').click()
    await expect(page.locator('[data-entry-news]')).toContainText(/because Adam Admin was faster \(approved, /)
    await expect(page.locator('[data-entry-news]')).toContainText(en('studio.map.changed.decided', { state: 'Approved' }))
    await expect(decide(page, 'approve')).toHaveCount(0)
  } finally {
    await theirs.request.dispose()
  }
})

test('an entry that belongs to one person, who then leaves the organisation', async ({ page, org, addMember }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const admin = await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const key = 'object/invoice'
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await openForm(page, 'give').click()
  await page.getByLabel(en('studio.map.give.person')).check()
  await decide(page, 'give').click()
  await expect(page.getByText(en('studio.map.give.personMissing'))).toBeVisible()
  const people = page.getByLabel(en('studio.map.give.personName'), { exact: true })
  // only who may approve can get an entry
  await expect(people.locator('option')).toHaveText([en('studio.map.give.choose'), /Olivia Owner/, /Adam Admin/])
  await people.selectOption('admin@acme.test')
  await decide(page, 'give').click()
  await expect(done(page)).toContainText(en('studio.map.done.give', { title: 'Invoice' }))
  await page.locator('[data-map-done] a').click()
  await expect(page.locator('[data-entry-blocks="other_owner"]')).toContainText(en('studio.map.refused.other_owner', { name: 'Adam Admin' }))
  await expect(decide(page, 'approve')).toHaveCount(0)

  await platformClient(page.request).call('orgs.members.remove', { params: { orgId: org.id, userId: admin } })
  await page.reload()
  await expect(page.locator('[data-entry-blocks="owner_left"]')).toContainText(en('studio.map.refused.owner_left'))
  await openForm(page, 'give').click()
  await page.getByLabel(en('studio.map.give.roleName')).fill('role:finance-head')
  await decide(page, 'give').click()
  await page.locator('[data-map-done] a').click()
  await decide(page, 'approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Invoice' }))
})

test('an action of two people that belongs to one of them: anybody with the right is the other one', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await addMember(org, 'admin@acme.test', 'admin')
  const key = 'action/book-refund'
  const { revision } = await now(page.request, org, project, key)
  await send(page.request, org, project, key, { decision: 'give', revision, owner: 'person:admin@acme.test' })
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await expect(page.locator('[data-entry-blocks]')).toHaveCount(0)
  await decide(page, 'approve').click()
  await expect(done(page)).toBeVisible()
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await expect(entry(page, key)).toContainText(en('studio.map.approvedSoFar', { at: 1, of: 2, names: 'Olivia Owner' }))
  await pageOf(browser, 'admin@acme.test', mapPath(org, project, { entry: keyOf(key) }), async (theirs) => {
    await decide(theirs, 'approve').click()
    await expect(done(theirs)).toContainText(en('studio.map.done.approve', { title: 'Book a refund' }))
  })
  // the file names its owner, and beside them who else approved it
  expect(await now(page.request, org, project, key)).toMatchObject({ state: 'approved', approved: { by: { name: 'Adam Admin' }, others: [{ name: 'Olivia Owner' }], note: null } })
})

test('a version from before an approval comes back: the page says what happened, and one press approves the entry again', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund').map(({ path, content }) => ({ path, content: content.replace(/^state: approved$/m, 'state: draft') })))
  const key = 'object/invoice'
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await decide(page, 'approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Invoice' }))
  await platformClient(page.request).call('studio.versions.restore', { params: { orgId: org.id, projectId: project.id, version: 1 }, body: { base: 2 } })

  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await expect(entry(page, key)).toContainText(en('studio.map.approvalNotInFile'))
  await expectAccessible(page)
  await decide(page, 'approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Invoice' }))
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await expect(entry(page, key)).toBeVisible()
  await expect(entry(page, key)).not.toContainText(en('studio.map.approvalNotInFile'))
  expect(await now(page.request, org, project, key)).toMatchObject({ state: 'approved' })
})

test('whoever answers for one variant of a table approves it after the basis, sees what is different in it, and decides about nothing else', async ({ page, org, addMember, browser }) => {
  const table = VARIANTS.replace('owner: role:head-of-austria', 'owner: person:editor@acme.test')
  const project = await makeProject(page.request, org, 'Refunds', [{ path: VARIANTS_PATH, content: table }])
  await addMember(org, 'editor@acme.test', 'editor')
  const [rule, austria, france] = ['rule/refund-needs-person', 'variant/refund-needs-person.austria', 'variant/refund-needs-person.france']
  // what the file says about its own approvals counts for nothing
  expect(await Promise.all([rule, austria, france].map(async (key) => (await now(page.request, org, project, key!)).state))).toEqual(['draft', 'draft', 'draft'])
  await pageOf(browser, 'editor@acme.test', mapPath(org, project, { entry: keyOf(austria!) }), async (theirs) => {
    await expect(theirs.locator('[data-entry-blocks="rule_first"]')).toBeVisible()
    await expect(decide(theirs, 'approve')).toHaveCount(0)

    await page.goto(mapPath(org, project, { entry: keyOf(austria!) }))
    await expect(page.locator('[data-entry-blocks]')).toHaveAttribute('data-entry-blocks', 'other_owner rule_first')
    await page.goto(mapPath(org, project, { entry: keyOf(rule!) }))
    await expect(page.locator('[data-entry-variant]')).toHaveText(['Austria', 'Switzerland', 'France'])
    await decide(page, 'approve').click()
    await expect(done(page)).toBeVisible()

    await theirs.reload()
    await expect(theirs.locator('[data-variant-table="2"]')).toBeVisible()
    await expect(theirs.locator('[data-variant-row="small"]')).toContainText('<= 300.00')
    await expect(theirs.locator('[data-variant-row="small"]')).toContainText('<= 500.00')
    await expectAccessible(theirs)
    await theirs.setViewportSize({ width: 320, height: 720 })
    await expectNoSidewaysScroll(theirs, 'the entry of a variant')
    await theirs.setViewportSize({ width: 1280, height: 800 })
    await decide(theirs, 'approve').click()
    await expect(done(theirs)).toContainText(en('studio.map.done.approve', { title: 'Austria' }))
    // the others are there to read
    for (const key of [rule, france]) {
      await theirs.goto(mapPath(org, project, { entry: keyOf(key!) }))
      await expect(entry(theirs, key!)).toBeVisible()
      await expect(theirs.locator('[data-decide], [data-open]')).toHaveCount(0)
    }
  })
  expect(await Promise.all([rule, austria, france].map(async (key) => (await now(page.request, org, project, key!)).state))).toEqual(['approved', 'approved', 'draft'])
  expect(await now(page.request, org, project, austria!)).toMatchObject({ approved: { by: { name: 'Eddie Editor' } } })
  await page.goto(mapPath(org, project, { entry: keyOf(france!) }))
  await expect(page.locator('[data-variant-table]')).toContainText(/whole/)
  await decide(page, 'approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'France' }))
})

test('drafts of a database: the owner and the days are said once for all of them', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Shop', [])
  // what a database can say, and one that somebody has completed in the file
  const found = Array.from({ length: 12 }, (_, index) => objectDraft(`table-${index}`, `Table ${index}`, 3, { owner: undefined, valid: undefined }))
  const asFile = (entries: Draft[]) => ({ name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ entries: entries.map(one => ({ ...one, writtenBy: { kind: 'program', name: 'from-sql' } })) })) })
  await page.goto(mapPath(org, project))
  await page.locator('[data-open-page="drafts"]').click()
  const file = page.locator('input[type="file"]')
  const standing = page.locator('[data-drafts-standing]')
  // a file in which every draft says both is not asked about
  await file.setInputFiles(asFile([objectDraft('whole', 'Whole')]))
  await expect(page.locator('[data-send-file]')).toBeVisible()
  await expect(standing).toHaveCount(0)
  await file.setInputFiles(asFile([...found, objectDraft('whole', 'Whole')]))
  await expect(standing.locator('[data-drafts-without="owner"]')).toHaveText(en('studio.map.drafts.standing.noOwner_other', { number: 12 }))
  await expect(standing.locator('[data-drafts-without="days"]')).toHaveText(en('studio.map.drafts.standing.noDays_other', { number: 12 }))
  await expectAccessible(page)

  // half of it is not sent, and the page says what is wrong
  const [from, until, role] = [standing.locator('[data-drafts-day="from"]'), standing.locator('[data-drafts-day="until"]'), page.getByLabel(en('studio.map.give.roleName'))]
  await role.fill('Shop Lead')
  await until.fill('2027-12-31')
  await page.locator('[data-send-file]').click()
  await expect(page.getByText(en('studio.map.give.roleWrong'))).toBeVisible()
  await expect(page.getByText(en('studio.map.drafts.standing.firstMissing'))).toBeVisible()
  await expectAccessible(page)
  await from.fill('2028-01-01')
  await role.fill('shop-lead')
  await page.locator('[data-send-file]').click()
  await expect(page.getByText(en('studio.map.drafts.standing.lastBeforeFirst'))).toBeVisible()
  expect((await platformClient(page.request).call('studio.map.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).total).toBe(0)

  // a person who lost the right in the meantime: the service refuses, and another choice is another request
  await page.getByLabel(en('studio.map.give.person')).check()
  const people = page.getByLabel(en('studio.map.give.personName'), { exact: true })
  await expect(people.locator('option')).toHaveCount(3)
  await people.selectOption('admin@acme.test')
  await from.fill('2026-01-01')
  await until.fill('')
  await page.route('**/map/drafts', async route => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'owner_may_not', requestId: '00000000-0000-4000-8000-000000000000', details: { reason: 'owner_may_not' } } } }), { times: 1 })
  await page.locator('[data-send-file]').click()
  await expect(page.getByText(en('studio.map.refused.owner_may_not_unnamed'))).toBeVisible()
  await page.getByLabel(en('studio.map.give.role'), { exact: true }).check()
  await shot(page, 'drafts-standing')
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 360, height: 780 })
  await expectNoSidewaysScroll(page, 'the owner and the days of all drafts')
  await shot(page, 'drafts-standing-phone')
  await page.setViewportSize(size)
  await role.press('Enter')
  await expect(page.locator('[data-file-count="added"]')).toHaveText(en('studio.map.drafts.count.added_other', { number: 13 }))
  await expectAccessible(page)

  // so all of them can be approved with one click. The button changes its words and keeps the focus (#1655)
  await page.locator('[data-choose-all]').press('Enter')
  await expect(page.locator('[data-choose-none]')).toBeFocused()
  await page.locator('[data-look-at-chosen]').click()
  await expect(page.locator('[data-together-entry]')).toHaveCount(13)
  await expect(page.locator('[data-together-blocked]')).toHaveCount(0)
  await page.locator('[data-approve-together]').click()
  await expect(total(page)).toHaveAttribute('data-map-total', '0')
  const { owner, content } = await now(page.request, org, project, 'object/table-3')
  expect([owner, content.valid]).toEqual(['role:shop-lead', { from: '2026-01-01', until: null }])
  expect((await now(page.request, org, project, 'object/whole')).owner).toBe('role:finance-lead')
})

test('drafts from a file, several approved with one click, and who was very fast', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const project = await makeProject(page.request, org, 'Shop', [])
  await page.goto(mapPath(org, project))
  await expect(page.getByText(en('studio.map.empty.map'))).toBeVisible()
  await expectAccessible(page)
  await page.locator('[data-open-page="drafts"]').click()
  const file = page.locator('input[type="file"]')
  await file.setInputFiles({ name: 'holiday.json', mimeType: 'application/json', buffer: Buffer.from('{"entries":[{"kind":"dream"}]}') })
  await expect(page.getByText(en('studio.map.file.notReadable', { name: 'holiday.json' }))).toBeVisible()
  await expect(page.locator('[data-send-file]')).toHaveCount(0)

  const many = Array.from({ length: 52 }, (_, index) => objectDraft(`thing-${String(index).padStart(2, '0')}`, `Thing ${String(index).padStart(2, '0')}`))
  // nobody is responsible for this one, so it cannot be approved yet
  many[3]!.content.owner = undefined
  const asFile = (entries: Draft[]) => ({ name: 'map.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ madeAt: '2026-12-20T08:00:00Z', entries: entries.map(one => ({ ...one, sources: [], writtenBy: { kind: 'program', name: 'from-sql' } })) })) })
  await file.setInputFiles(asFile([...many, actionDraft('pay-back', 'Pay money back')]))
  await expect(page.getByText(en('studio.map.drafts.found_other', { number: 53 }))).toBeVisible()
  await page.locator('[data-send-file]').click()
  await expect(page.locator('[data-file-count="added"]')).toHaveText(en('studio.map.drafts.count.added_other', { number: 53 }))
  await expect(total(page)).toHaveAttribute('data-map-total', '53')
  await expectAccessible(page)
  await shot(page, 'drafts')
  // the same file again changes nothing
  await file.setInputFiles(asFile([...many, actionDraft('pay-back', 'Pay money back')]))
  await page.locator('[data-send-file]').click()
  await expect(page.locator('[data-file-count="unchanged"]')).toHaveText(en('studio.map.drafts.count.unchanged_other', { number: 53 }))

  // on a phone the bar for the chosen ones stays at the bottom, and never lies over what the keyboard is on
  const wide = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('[data-map-back]').click()
  await row(page, 'object/thing-00').getByRole('checkbox').focus()
  for (let index = 0; index < 16; index++) {
    await page.keyboard.press('Tab')
    await expectFocusInSight(page)
  }
  await page.setViewportSize(wide)

  // 50 at most, and never the action
  await page.locator('[data-choose-all]').click()
  await expect(page.locator('[data-map-chosen]')).toHaveAttribute('data-map-chosen', '49')
  await page.locator('[data-map-more]').click()
  await row(page, 'object/thing-50').getByRole('checkbox').check()
  await expect(row(page, 'object/thing-51').getByRole('checkbox')).toBeDisabled()
  await expect(row(page, 'action/pay-back').getByRole('checkbox')).toHaveCount(0)
  await page.locator('[data-look-at-chosen]').click()
  await expect(page.locator('[data-together-blocked="1"]')).toBeVisible()
  await expect(page.locator('[data-together-entry="object/thing-03"]')).toContainText(en('studio.map.refused.no_owner'))
  await expect(page.locator('[data-approve-together]')).toBeDisabled()
  await expectAccessible(page)
  await page.locator('[data-take-out-blocked]').click()
  // the list is beside it, so another one can be added now
  await row(page, 'object/thing-51').getByRole('checkbox').check()
  await expect(page.locator('[data-map-together="50"]')).toBeVisible()
  await expect(page.locator('[data-together-entry="object/thing-51"] [data-entry-field="fields"]')).toBeVisible()
  // one of them changes meanwhile: then none is approved, and the page shows what it says now
  const seen = await now(page.request, org, project, 'object/thing-10')
  await send(page.request, org, project, 'object/thing-10', { decision: 'change', revision: seen.revision, content: { ...seen.content, title: 'Another thing' } })
  await page.locator('[data-approve-together]').click()
  await expect(page.locator('[data-together-entry="object/thing-10"]')).toContainText(en('studio.map.refused.decided'))
  await expect(page.locator('[data-together-entry="object/thing-10"] h3')).toHaveText('Another thing')
  expect((await now(page.request, org, project, 'object/thing-11')).state).toBe('draft')
  await page.locator('[data-approve-together]').click()
  await expect(page.locator('[data-map-start="3"]')).toContainText(en('studio.map.done.together_other', { count: 50 }))
  await expect(total(page)).toHaveAttribute('data-map-total', '3')

  await page.locator('[data-open-page="people"]').click()
  await expect(page.locator('[data-map-person]')).toContainText(en('studio.map.people.approved_other', { count: 50 }))
  await expect(page.locator('[data-map-fast="50"]')).toBeVisible()
  await expect(page.locator('[data-too-few]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'people')
  await page.getByLabel(en('studio.map.people.final')).selectOption('1')
  await expect(page.locator('[data-too-few]')).toHaveCount(0)
  const audit = await auditOf(page.request, org)
  expect(audit.filter(({ action }) => action === 'studio.map.approved_fast').length).toBe(1)
  expect(audit.filter(({ action }) => action === 'studio.entry.approved').length).toBe(50)
})

test('the results of the checks stand beside their entries, and one for an older text is not taken', async ({ page, org, addMember, browser }) => {
  const project = await makeProject(page.request, org, 'Shop', [])
  await sendDrafts(page.request, org, project, [objectDraft('customer', 'Customer'), objectDraft('order', 'Order'), objectDraft('invoice', 'Invoice')])
  const digests = Object.fromEntries(await Promise.all(['customer', 'order', 'invoice'].map(async id => [id, (await now(page.request, org, project, `object/${id}`)).digest])))
  const twice = '"id" is not different in each row: 2 of 300 rows share theirs with another one.'
  const results = (failing: string) => ({
    name: 'results.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      format: 'nexgile.map-checks/1', from: 'map-check', at: new Date().toISOString(),
      entries: ['customer', 'order', 'invoice', 'left-over'].map(id => ({
        kind: 'object', id, digest: digests[id] ?? digests.order, results: [{ name: 'table', outcome: 'passed' }, id === failing ? { name: 'key', outcome: 'failed', note: twice } : { name: 'key', outcome: 'passed' }],
      })),
    })),
  })
  // somebody changes one of them after the checks
  const seen = await now(page.request, org, project, 'object/invoice')
  await send(page.request, org, project, 'object/invoice', { decision: 'change', revision: seen.revision, content: { ...seen.content, title: 'What a customer owes' } })

  // whoever may edit takes the file in, also when they may not approve
  const editor = 'editor@acme.test'
  await addMember(org, editor, 'editor')
  await pageOf(browser, editor, mapPath(org, project), async (theirs) => {
    await theirs.locator('[data-open-page="drafts"]').click()
    // the place of the message is there before the file
    const said = theirs.locator('[data-map-drafts] [role="status"]').first()
    await expect(said).toBeEmpty()
    await theirs.locator('input[type="file"]').setInputFiles(results('order'))
    await expect(said).toContainText('4 entries, checked on')
    await theirs.locator('[data-send-file="checks"]').click()
    const report = theirs.locator('[data-file-report="checks"]')
    await expect(report.locator('[data-file-count="passed"]')).toHaveText(en('studio.map.results.count.passed_one', { number: 1 }))
    await expect(report.locator('[data-file-count="failed"]')).toHaveText(en('studio.map.results.count.failed_one', { number: 1 }))
    await expect(report.locator('[data-file-left-out="changed"] li')).toHaveText(`${en('studio.map.kind.object')} invoice`)
    await expect(report.locator('[data-file-left-out="not_there"] li')).toHaveText(`${en('studio.map.kind.object')} left-over`)
    await expect(row(theirs, 'object/customer').locator('[data-map-state="tested"]')).toBeVisible()
    await expectAccessible(theirs)
    await shot(theirs, 'results')
  })

  // the owner sees them beside the entries
  await page.goto(mapPath(org, project, { entry: keyOf('object/order') }))
  const checks = page.locator('[data-entry-part="checks"]')
  await expect(checks.locator('[data-check="failed"]')).toHaveText(`${en('studio.map.check.failed')} ${en('studio.map.checked.key')}${twice}`)
  await expect(checks.locator('[data-check="passed"]')).toHaveText(`${en('studio.map.check.passed')} ${en('studio.map.checked.table')}`)
  await expect(checks.locator('[data-checked-at]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'result-of-an-entry')
  // and who approves several at once sees what speaks against one of them
  await page.locator('[data-choose-all]').click()
  await page.locator('[data-look-at-chosen]').click()
  await expect(page.locator('[data-together-entry="object/order"] [data-check="failed"]')).toContainText(twice)
  await expect(page.locator('[data-together-entry] [data-check]')).toHaveCount(1)
  await shot(page, 'together')
  await row(page, 'object/invoice').getByRole('link').click()
  await expect(entry(page, 'object/invoice').locator('[data-entry-part="checks"]')).toContainText(en('studio.map.check.none'))

  // while one is open, the same results come again: it can still be approved, and the approval stays when the next check fails
  await row(page, 'object/customer').getByRole('link').click()
  await expect(entry(page, 'object/customer').locator('[data-check="passed"]')).toHaveCount(2)
  await pageOf(browser, editor, mapPath(org, project, { page: 'drafts' }), async (theirs) => {
    await theirs.locator('input[type="file"]').setInputFiles(results('order'))
    await theirs.locator('[data-send-file="checks"]').click()
    await expect(theirs.locator('[data-file-report="checks"]')).toBeVisible()
  })
  await decide(page, 'approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Customer' }))
  await page.goto(mapPath(org, project, { page: 'drafts' }))
  await page.locator('input[type="file"]').setInputFiles(results('customer'))
  await page.locator('[data-send-file="checks"]').click()
  await expect(page.locator('[data-file-report="checks"]')).toBeVisible()
  const customer = await now(page.request, org, project, 'object/customer')
  expect([customer.state, customer.checks?.results.map(({ outcome }) => outcome)]).toEqual(['approved', ['passed', 'failed']])
})

test('a question that the procedure does not answer leads to its field, and the answer is approved in one go', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const asked = 'How much in a day, for all cases together?'
  await sendDrafts(page.request, org, project, [{ ...ruleDraft('small', 'Pay small refunds at once'), open: [{ kind: 'question', code: 'limit', field: 'expressions', risk: 'high', text: asked }] }])
  await page.goto(mapPath(org, project, { entry: keyOf('rule/small') }))
  const says = entry(page, 'rule/small').locator('[data-entry-part="says"]')
  const source = entry(page, 'rule/small').locator('[data-entry-part="source"]')
  await expect(source).toContainText('refund-policy.pdf, page 4')
  await expect(says.locator('[data-entry-point="question"]')).toContainText(asked)
  // beside each other where there is room, and one below the other on a phone
  const places = async () => [(await source.boundingBox())!, (await says.boundingBox())!] as const
  const [left, right] = await places()
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width)
  await shot(page, 'question')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => { const [above, below] = await places(); return below.y >= above.y + above.height }).toBe(true)
  await expectNoSidewaysScroll(page, 'a rule beside its sentence, on a phone')
  await page.setViewportSize({ width: 1280, height: 800 })

  await says.locator('[data-answer-point]').click()
  const field = page.locator('[data-change-value="expressions.allowed"]')
  await expect(field).toBeFocused()
  await field.fill('decimal(${input.amount}) <= 100')
  await decide(page, 'change-approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Pay small refunds at once' }))
  const { state, content } = await now(page.request, org, project, 'rule/small')
  expect([state, (content.expressions as { allowed: string }).allowed]).toEqual(['approved', 'decimal(${input.amount}) <= 100'])
})

test('5,000 entries, and one with 60 fields', async ({ page, org }) => {
  test.setTimeout(180_000)
  const project = await makeProject(page.request, org, 'A large company', [])
  const entries = Array.from({ length: 5_000 }, (_, index) => objectDraft(`table-${String(index).padStart(4, '0')}`, `Table ${String(index).padStart(4, '0')}`, index === 0 ? 60 : 5, index % 2 ? { source: { kind: 'database', ref: 'billing', place: `table t${index}`, found_by: { method: 'key' } } } : {}))
  await sendDrafts(page.request, org, project, entries)
  const timed = async (what: string, limit: number, act: () => Promise<unknown>) => {
    const start = performance.now()
    await act()
    const ms = Math.round(performance.now() - start)
    console.log(`${what}: ${ms} ms`)
    expect(ms, what).toBeLessThan(limit)
  }
  await timed('the page with the first 50', 8_000, async () => {
    await page.goto(mapPath(org, project))
    await expect(row(page, 'object/table-0049')).toBeAttached()
  })
  await expect(total(page)).toHaveText(en('studio.map.total_other', { number: '5,000' }))
  await timed('one with 60 fields', 2_000, async () => {
    await row(page, 'object/table-0000').getByRole('link').click()
    await expect(page.locator('[data-show-all="fields"]')).toBeVisible()
  })
  await expect(page.locator('[data-entry-field="fields"] li')).toHaveCount(15)
  await page.locator('[data-show-all="fields"]').press('Enter')
  await expect(page.locator('[data-entry-field="fields"] li')).toHaveCount(60)
  // where the person goes on reading (#1655)
  await expect(page.locator('[data-entry-field="fields"] li').nth(15)).toBeFocused()
  await openForm(page, 'change').click()
  // the form has the fields too, folded in
  await expect(page.locator('[data-change-group="fields"]')).not.toHaveAttribute('open')
  await page.locator('[data-change-group="fields"] summary').click()
  await expect(page.locator('[data-change-value^="fields."]').last()).toBeVisible()
  await page.getByRole('button', { name: en('common.cancel') }).click()
  await timed('a search in all of them', 3_000, async () => {
    await page.getByLabel(en('studio.map.filter.search')).fill('Table 4321')
    await expect(total(page)).toHaveAttribute('data-map-total', '1')
  })
  await expect(row(page, 'object/table-4321')).toBeVisible()
  await page.getByLabel(en('studio.map.filter.search')).fill('')
  await expect(total(page)).toHaveAttribute('data-map-total', '5000')
  await page.getByText(en('studio.map.filter.more'), { exact: true }).click()
  await timed('a filter', 3_000, async () => {
    await page.locator('[data-map-filters]').getByLabel(en('studio.map.filter.source')).selectOption('database billing')
    await expect(total(page)).toHaveAttribute('data-map-total', '2500')
  })
  // an approval does not wait for the list
  await timed('an approval, and the next one', 3_000, async () => {
    await row(page, 'object/table-0001').getByRole('link').click()
    await decide(page, 'approve').click()
    await expect(entry(page, 'object/table-0003')).toBeVisible()
  })
  await expect(total(page)).toHaveAttribute('data-map-total', '2499')
})

test('on a phone, at 200%, and with long, Arabic and emoji texts', async ({ page, org }) => {
  await closeMessages(page)
  const long = 'A title that somebody made as long as the format allows, with a word like Donaudampfschifffahrtsgesellschaftskapitänswitwe in it, '.repeat(3).slice(0, 200)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await sendDrafts(page.request, org, project, [
    ruleDraft('long', long, { description: `${'x'.repeat(300)} ${'words '.repeat(200)}` }), ruleDraft('arabic', 'متى يُسمح برد المبلغ', { description: 'حتى هذا المبلغ لا يُسأل أحد.' }), objectDraft('emoji', '退款 🙂👩‍👩‍👧 Größe'), LINK, actionDraft('pay-back', 'Pay money back'),
  ])
  for (const [width, height, name] of [[320, 640, 'phone'], [640, 400, 'at 200%']] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(mapPath(org, project))
    await expect(row(page, 'rule/long')).toBeAttached()
    await expect(page.locator('[data-map-pane]')).toBeHidden()
    await expectNoSidewaysScroll(page, `${name}: the list`)
    await expectNoSeriousViolations(page)
    for (const key of ['rule/long', 'rule/arabic', 'object/emoji', 'action/pay-back', 'link/order-invoice']) {
      // the entry takes the place of the list
      await row(page, key).getByRole('link').click()
      await expect(entry(page, key)).toBeVisible()
      await expect(page.locator('[data-map-list]')).toBeHidden()
      await expectNoSidewaysScroll(page, `${name}: ${key}`)
      await page.goBack()
      await expect(row(page, key)).toBeVisible()
    }
    await row(page, 'action/pay-back').getByRole('link').click()
    for (const form of ['change', 'reject', 'give', 'note']) {
      await openForm(page, form).click()
      await expect(page.locator(`[data-map-decisions="${form}"]`)).toBeVisible()
      await expectNoSidewaysScroll(page, `${name}: ${form}`)
      await expectNoSeriousViolations(page)
      await page.getByRole('button', { name: en('common.cancel') }).click()
      // the button that opened it has the focus again
      await expect(openForm(page, form)).toBeFocused()
    }
    for (const view of ['drafts', 'people']) {
      await page.goto(mapPath(org, project, { page: view }))
      await expect(page.locator(`[data-map-${view}]`)).toBeVisible()
      await expectNoSidewaysScroll(page, `${name}: ${view}`)
      await expectNoSeriousViolations(page)
    }
    await shot(page, `${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(mapPath(org, project, { entry: keyOf('action/pay-back') }))
  await expect(page.locator('[data-map-list]')).toBeVisible()
  await expect(entry(page, 'action/pay-back')).toBeVisible()
  await expectNoSidewaysScroll(page, 'wide')
  for (const form of ['change', 'reject', 'give', 'note']) {
    await openForm(page, form).click()
    await expect(page.locator(`[data-map-decisions="${form}"]`)).toBeVisible()
    await expectAccessible(page)
    await page.getByRole('button', { name: en('common.cancel') }).click()
  }
  await shot(page, 'wide')
})

test('a change as text, a wrong one, and a rule that nobody may use any more', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const key = 'rule/refund-allowed'
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await openForm(page, 'change').click()
  await page.locator('[data-change-as-text]').click()
  const text = page.getByLabel(en('studio.map.change.text'))
  await expect(text).toBeFocused()
  const before = await text.inputValue()
  await text.fill(`${before}\n  - : [`)
  await decide(page, 'change').click()
  await expect(text).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText(/^Line \d+: /).first()).toBeVisible()
  await text.fill(before.replace('When a refund is allowed', 'When money goes back'))
  await page.locator('[data-change-as-form]').click()
  await expect(page.locator('[data-change-value="title"]')).toHaveValue('When money goes back')
  await decide(page, 'change-approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'When money goes back' }))

  // the approval is taken back: it says that running agents keep it until a new release
  await page.locator('[data-map-done] a').click()
  await expect(entry(page, key)).toBeVisible()
  await openForm(page, 'stop').click()
  await expect(page.locator('[data-in-use]')).toHaveText(en('studio.map.decide.inUse'))
  await page.getByLabel(en('studio.map.decide.reason')).fill('The new handbook says something else.')
  await decide(page, 'stop').click()
  await expect(done(page)).toContainText(en('studio.map.done.stop', { title: 'When money goes back' }))
  await page.locator('[data-map-done] a').click()
  await expect(page.locator('[data-entry-part="history"] li')).toHaveCount(3)
  await expect(entry(page, key)).toContainText('The new handbook says something else.')
  // rejected while agents may still use it, and brought back from the list of what was taken out
  await openForm(page, 'reject').click()
  await expect(page.locator('[data-in-use]')).toHaveText(en('studio.map.decide.inUse'))
  await page.getByLabel(en('studio.map.decide.reason')).fill('We do not need it.')
  await decide(page, 'reject').click()
  await expect(done(page)).toBeVisible()
  await page.getByLabel(en('studio.map.filter.state'), { exact: true }).selectOption('removed')
  await row(page, key).getByRole('link').click()
  await decide(page, 'bring_back').click()
  await expect(done(page)).toContainText(en('studio.map.done.bring_back', { title: 'When money goes back' }))

  // a change of an approved entry that is rejected goes, and what was approved stands again
  await decide(page, 'approve').click()
  await expect(page.locator('[data-map-start="4"]')).toContainText(en('studio.map.done.approve', { title: 'When money goes back' }))
  await page.goto(mapPath(org, project, { entry: keyOf(key) }))
  await openForm(page, 'change').click()
  await page.locator('[data-change-value="title"]').fill('Never')
  await decide(page, 'change').click()
  await expect(done(page)).toContainText(en('studio.map.done.change', { title: 'Never' }))
  await page.locator('[data-map-done] a').click()
  await openForm(page, 'reject').click()
  await expect(page.locator('[data-in-use]')).toHaveText(en('studio.map.decide.inUseBack'))
  await page.getByLabel(en('studio.map.decide.reason')).fill('The old title is right.')
  await decide(page, 'reject').click()
  await expect(done(page)).toBeVisible()
  expect(await now(page.request, org, project, key)).toMatchObject({ state: 'approved', title: 'When money goes back' })
})

test('a slow and a failed request, a double press, back and reload, a deleted project, and Studio turned off', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404|500|503)|net::ERR_FAILED/)
  const client = platformClient(page.request)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const params = { orgId: org.id, projectId: project.id }
  const entries = (path: string) => (url: URL) => url.pathname.startsWith('/api/') && url.pathname.endsWith(`/map${path}`)

  // the list does not come, and comes with the next try
  await page.route(entries(''), route => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up', requestId: 'r' } } }))
  await page.goto(mapPath(org, project))
  const retry = page.locator('[data-map-list]').getByRole('button', { name: en('common.retry') })
  await expect(retry).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.unrouteAll()
  await retry.click()
  await expect(total(page)).toHaveAttribute('data-map-total', '5')

  // two presses while the answer is on its way are one decision
  let posts = 0
  await page.route(entries('/entries/object/invoice'), async (route) => {
    if (route.request().method() === 'POST') { posts++; await new Promise(resolve => setTimeout(resolve, 800)) }
    await route.continue()
  })
  await row(page, 'object/invoice').getByRole('link').click()
  await decide(page, 'approve').dblclick()
  await expect(decide(page, 'approve')).toBeDisabled()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Invoice' }))
  expect(posts).toBe(1)
  expect((await now(page.request, org, project, 'object/invoice')).history.length).toBe(1)

  // the answer of a decision is lost: nothing is said to be done, and the same press again is not a second decision
  await page.goto(mapPath(org, project, { entry: keyOf('read/get-invoice') }))
  await expect(entry(page, 'read/get-invoice')).toBeVisible()
  await page.route(entries('/entries/read/get-invoice'), async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fetch()
    await route.abort()
  })
  await decide(page, 'approve').click()
  await expect(page.locator('[data-entry-news="refused"]')).toBeVisible()
  await expect(done(page)).toHaveCount(0)
  await page.unrouteAll()
  await decide(page, 'approve').click()
  await expect(done(page)).toContainText(en('studio.map.done.approve', { title: 'Read an invoice' }))
  expect((await now(page.request, org, project, 'read/get-invoice')).history.length).toBe(1)

  // back, forward and reload show what the address says
  await page.goto(mapPath(org, project, { state: 'all' }))
  await row(page, 'rule/refund-allowed').getByRole('link').click()
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  await page.reload()
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  await expect(page.getByLabel(en('studio.map.filter.state'), { exact: true })).toHaveValue('all')
  await page.goBack()
  await expect(page.locator('[data-map-entry]')).toHaveCount(0)
  await page.goForward()
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  // an address of an entry that is not there, and one that somebody typed
  await page.goto(mapPath(org, project, { entry: { kind: 'rule', id: 'nothing-here' } }))
  await expect(page.locator('[data-entry-problem]')).toBeVisible()
  await page.goto(mapPath(org, project, { entry: { kind: 'dream' as never, id: 'x' }, state: 'y' }))
  await expect(total(page)).toHaveAttribute('data-map-total', '3')

  // the lost answer of several approvals at once: the same press again brings it
  await row(page, 'read/get-refund').getByRole('checkbox').check()
  await page.locator('[data-look-at-chosen]').click()
  await page.route(entries('/approvals'), async (route) => {
    await route.fetch()
    await route.abort()
  })
  await page.locator('[data-approve-together]').click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  await expect(done(page)).toHaveCount(0)
  await page.unrouteAll()
  await page.locator('[data-approve-together]').click()
  await expect(page.locator('[data-map-start="2"]')).toContainText(en('studio.map.done.together_one', { count: 1 }))

  await page.goto(mapPath(org, project, { entry: keyOf('rule/refund-allowed') }))
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  await client.call('studio.projects.delete', { params })
  await comeBack(page)
  await expect(page.locator('[data-project-deleted]')).toBeVisible()
  await page.getByRole('button', { name: en('studio.project.deleted.bringBack') }).click()
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  await closeStudio(page.request, org)
  await comeBack(page)
  await expect(page.locator('[data-feature-flag="studio.enabled"]')).toBeVisible()
})
