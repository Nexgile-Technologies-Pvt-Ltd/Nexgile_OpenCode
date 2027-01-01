/**
 * WLK-2 (#2284): the walk of a product that exists for years, from its code to a report that its owner believes, in one go, in the browser on the local
 * stack with a scripted model that uses the real tools (`support/existing-product.ts`; needs runner containers and `specs.full_depth`).
 *
 * The owner connects the code; a handbook, the words of the customer service and tickets are there. A long run reads all of it and makes the tree. A
 * colleague gives a feature another name and leaves one out, the owner approves once and **closes the browser**. While nobody looks somebody pushes to
 * the shop. The message at the end leads to the report, which has every planted difference once, each at its sentence too. One is decided and the agent
 * writes it into the page, one is asked, one is answered in own words. What has no flag is taken over with one press, the rest page by page. Then
 * overview, map, the page of a part and the design of a feature are read, and the finished work is one press away. A phone sees the same.
 *
 * Each part has a test file of its own with its corners (`specs-recovery-*.e2e.ts`, `specs-take-over*.e2e.ts`, `specs-map-features.e2e.ts`). This one is
 * about the way from one to the next, with the same shop all along.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInPath } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { map, named, sheet } from './support/design-map.ts'
import { existingProductModel, FEATURES, HANDBOOK, HANDBOOK_TEXT, INTERVIEW, INTERVIEW_TEXT, LIFT, LIFT_MANUAL, LIFT_MANUAL_TEXT, ORDER_IN_CODE, ORDER_IN_TICKET, PLANTED, PROMISE, SHOP_CODE, TICKETS, type ShopScript } from './support/existing-product.ts'
import { uploadFile } from './support/meeting.ts'
import { connected, copied, order, ownJira } from './support/own-jira.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, KEY_IS_FREE, openInbox, openShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const KEY = 'SHOP'
const R = 'specs.recovery.report'
const DESK = { width: 1440, height: 900 }
const { find, order: placing, cancel, back, fax } = FEATURES
/** The name that a person gives a feature in the tree. */
const LOOKING = 'Looking for a product'

const run = (page: Page, state: string) => page.locator(`[data-recovery-run-state="${state}"]`)
const row = (page: Page, code: string) => page.locator(`[data-tree-code="${code}"]`)
const dialog = (page: Page) => page.locator('dialog[open]')
const line = (page: Page, words: string) => page.locator('[data-report-line]').filter({ hasText: words })
const report = (page: Page) => page.locator('[data-run-report]')
const side = (page: Page) => page.locator('[data-report-sheet]')
const odd = (page: Page) => page.locator('[data-tree-card="odd"]')
const toTake = (page: Page, title: string) => page.locator('[data-page-to-take]').filter({ has: page.getByRole('heading', { name: title, exact: true }) })

async function fits(page: Page, what: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits ${page.viewportSize()!.width} px` }).toBeLessThanOrEqual(page.viewportSize()!.width)
}

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
// a press that comes to nothing is said at once, not after half an hour
test.use({ actionTimeout: 30_000 })

test('WLK-2: an existing product, from its code through one approval to the report, and every page of it taken over', async ({ browser, specsTeam, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(1_500_000)
  consoleGuard.allow(/ERR_NETWORK_CHANGED/)
  consoleGuard.allow(KEY_IS_FREE)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  for (const person of Object.values(team.people)) person.consoleGuard.allow(/ERR_NETWORK_CHANGED/)
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  let goOn = () => {}
  const script: ShopScript = { gate: new Promise<void>((resolve) => (goOn = resolve)), written: [], refused: [], unknown: new Set() }
  await shareConnection(team, await existingProductModel(scriptedModel, KEY, script))
  const client = clientOf(team)
  const [owner, eddie, victor] = [team.owner.page, team.people[EDDIE]!.page, team.people[VICTOR]!.page]
  for (const page of [owner, eddie, victor]) await page.setViewportSize(DESK)
  const repository = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  await fakeGithub.pushCommit(repository.fullName, SHOP_CODE, 'The shop')
  const home = specsPaths.project(team.orgSlug, KEY)
  let params!: { orgId: string; projectId: string }
  let runId = ''

  await test.step('a new project gets the code, the handbook, the words of a colleague and the tickets', async () => {
    const begin = owner.getByRole('button', { name: en('specs.project.home.newProject') })
    await openShown(owner, team, specsPaths.home(team.orgSlug), begin)
    await begin.click()
    await owner.getByLabel(en('specs.project.form.name'), { exact: true }).fill('Outdoor shop')
    await owner.getByLabel(en('specs.project.form.key'), { exact: true }).fill(KEY)
    await owner.getByRole('button', { name: en('specs.project.new.create') }).click()
    await expect(owner).toHaveURL(new RegExp(`/specs/${KEY}`))
    const [made] = (await client.call('specs.projects.list', { params: { orgId: team.orgId }, query: {} })).items
    params = { orgId: team.orgId, projectId: made!.id }
    for (const [who, role] of [[EDDIE, 'editor'], [MIA, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, params.projectId, who, role)
    await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
    await uploadFile({ team, params }, HANDBOOK, Buffer.from(HANDBOOK_TEXT), 'text/markdown')
    await uploadFile({ team, params }, INTERVIEW, Buffer.from(INTERVIEW_TEXT), 'text/vtt')
    await uploadFile({ team, params }, LIFT_MANUAL, Buffer.from(LIFT_MANUAL_TEXT), 'text/markdown')
    const jira = await ownJira(0, ['Story'])
    for (const ticket of TICKETS) await order('ticket', { product: 'cloud', project: jira.key, type: 'Story', ...ticket })
    await copied(team, params.projectId, await connected(team, jira), jira, TICKETS.length)
  })

  await test.step('one start, and what will be read stands there', async () => {
    const start = owner.locator('[data-start-form]')
    await openShown(owner, team, `${home}/recovery`, start)
    await expect(start.locator('[data-start-known]')).toContainText('specs-demo')
    await expect(start.locator('[data-start-document]')).toHaveCount(3, { timeout: 60_000 })
    for (const name of [HANDBOOK, INTERVIEW, LIFT_MANUAL]) await expect(start).toContainText(name)
    await start.locator('[data-recovery-amount]').fill('20')
    await start.locator('[data-start-go]').click()
    await expect(owner.locator('[data-recovery-sources]')).toContainText(HANDBOOK, { timeout: 60_000 })
    await expect(owner.locator('[data-recovery-sources]')).toContainText(INTERVIEW)
    await expect(owner.locator('[data-tree-feature]')).toHaveCount(5, { timeout: 240_000 })
    runId = (await client.call('specs.recovery.list', { params })).items[0]!.id
  })

  await test.step('the manual of another product and a text that gives orders are named before anybody approves', async () => {
    await expect(odd(owner)).toHaveAttribute('data-odd', '2')
    await expect(odd(owner).locator('[data-odd-product]')).toContainText(LIFT_MANUAL)
    await expect(odd(owner).locator('[data-odd-product]')).toContainText(LIFT)
    await expect(odd(owner).locator('[data-odd-product]')).toHaveAttribute('data-odd-used', 'false')
    await expect(odd(owner).locator('[data-odd-order="code"]')).toContainText(ORDER_IN_CODE)
    await expect(owner.locator('[data-tree-feature]').filter({ hasText: /brake/i })).toHaveCount(0)
  })

  await test.step('a colleague gives a feature another name and leaves one out; who may only read sees it', async () => {
    for (const page of [eddie, victor]) await openShown(page, team, `${home}/recovery`, row(page, back.code))
    // what differs is said before anybody approves
    await expect(row(eddie, back.code)).toContainText('14 days')
    await row(eddie, find.code).focus()
    await eddie.keyboard.press('F2')
    await dialog(eddie).locator('[data-tree-field="name"]').fill(LOOKING)
    await eddie.keyboard.press('Enter')
    await expect(dialog(eddie)).toHaveCount(0)
    await row(eddie, fax.code).focus()
    await eddie.keyboard.press('Delete')
    await dialog(eddie).locator('[data-tree-field="reason"]').fill('Nobody sends a fax any more')
    await eddie.keyboard.press('Enter')
    await expect(dialog(eddie)).toHaveCount(0)
    await expect(eddie.locator('[data-tree-saving]')).toHaveCount(0)
    for (const page of [owner, victor]) {
      await expect(row(page, find.code)).toContainText(LOOKING)
      await expect(row(page, fax.code)).toHaveCount(0)
    }
    await expect(victor.locator('[data-tree-approve], [data-tree-change]')).toHaveCount(0)
  })

  await test.step('one approval, and everybody closes the browser', async () => {
    await expect(owner.locator('[data-tree-approve]')).not.toHaveAttribute('aria-disabled', 'true')
    await owner.locator('[data-tree-approve]').click()
    await expect(owner.locator('[data-writing-board]')).toBeVisible({ timeout: 60_000 })
    for (const page of [owner, eddie, victor]) await page.goto('about:blank')
    // the shop goes on meanwhile
    await fakeGithub.pushCommit(repository.fullName, { [find.file]: `// ${find.name}.\n${find.line}\nexport const SORTED_BY = 'name'\n` }, 'The products are sorted')
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repository.fullName })).status).toBeLessThan(300)
    goOn()
    await expect.poll(async () => (await client.call('specs.recovery.get', { params: { ...params, runId } })).state, { timeout: 900_000, intervals: [3_000], message: 'the run ends by itself' }).toBe('done')
    expect(script.refused).toEqual([])
    expect(script.written.flat().toSorted()).toEqual([LOOKING, placing.name, cancel.name, back.name].toSorted())
    // nobody was asked, and nobody answered
    expect([...script.unknown]).toEqual([])
  })

  await test.step('the message at the end leads to the report, which has every planted difference once', async () => {
    await openInbox(owner, team)
    await owner.getByRole('link', { name: 'A long run ended' }).click()
    await expect(report(owner)).toBeVisible({ timeout: 60_000 })
    await expect(owner).toHaveURL(/\/recovery\/report/)
    for (const { question } of PLANTED) await expect(line(owner, question)).toHaveCount(1)
    await expect(line(owner, PROMISE.says)).toHaveCount(1)
    // the agent said that what the tree knew of the days asks the same as the flag
    await expect(report(owner).locator('[data-report-title]')).toContainText(en(`${R}.title.needs_other`, { formatted: String(PLANTED.length + 1) }))
    await expect(owner.locator('[data-report-line]')).toHaveCount(PLANTED.length + 1)
    // what costs most when it stays wrong comes first
    await expect(owner.locator('[data-report-line]').first()).toContainText(PLANTED[0].question)
    // what a file and a ticket ordered was not done, and stands at one place only: where people are told of it
    await expect(odd(owner).locator('[data-odd-order]')).toHaveCount(2)
    await expect(odd(owner).locator('[data-odd-order="code"]')).toContainText(ORDER_IN_CODE)
    await expect(odd(owner).locator('[data-odd-order="ticket"]')).toContainText(ORDER_IN_TICKET)
    await expect(odd(owner).locator('[data-odd-product]')).toContainText(LIFT_MANUAL)
    for (const words of [ORDER_IN_CODE, ORDER_IN_TICKET, LIFT_MANUAL]) await expect(owner.locator('main').getByText(words), words).toHaveCount(1)
    await expectNoSeriousViolations(owner, { include: 'main' })
  })

  await test.step('one is decided and written into the page, one is asked, and one is answered in own words', async () => {
    const [returns, until] = PLANTED
    await line(owner, returns.question).locator('[data-report-does]').first().click()
    await expect(side(owner)).toContainText(returns.words)
    // nobody took the page over yet: its answers say what the sentence is then, and it is that with the decision
    const answer = side(owner).locator('label').filter({ hasText: returns.instead })
    await expect(answer).toContainText(returns.page.rule.replace(returns.words, returns.instead))
    await answer.locator('input').check()
    await side(owner).locator('[data-report-save]').click()
    await expect(side(owner).locator('[data-report-decision]')).toContainText(returns.instead)
    await owner.keyboard.press('Escape')

    await line(owner, PROMISE.says).locator('[data-report-does]').first().click()
    await side(owner).locator('[data-report-answer="other"]').check()
    await side(owner).locator('[data-report-text]').fill('Only at the counter')
    await side(owner).locator('[data-report-save]').click()
    await expect(side(owner).locator('[data-report-decision]')).toContainText('Only at the counter')
    await owner.keyboard.press('Escape')

    await line(owner, until.question).locator('a, button').first().click()
    await side(owner).locator('[data-report-person]').selectOption(userIdOf(team, MIA))
    await side(owner).locator('[data-report-ask-send]').click()
    await expect(side(owner).locator('[data-report-decision="asked"]')).toBeVisible()
    await owner.keyboard.press('Escape')
  })

  await test.step('what has no flag is taken over with one press, the rest page by page', async () => {
    await owner.locator('[data-report-accept]').click()
    const all = owner.locator('[data-take-over-all-clean]')
    const returnsPage = PLANTED[0].page.name
    await expect(all).toBeVisible()
    for (const { page } of PLANTED.slice(1)) await expect(toTake(owner, page.name)).toHaveAttribute('data-page-flags', '1')
    // the page that was decided has no flag any more, and its decision as a source that is there
    await expect(toTake(owner, returnsPage)).toHaveAttribute('data-page-flags', '0')
    await all.click()
    await expect(all).toHaveCount(0, { timeout: 120_000 })
    for (const { page } of PLANTED.slice(1)) {
      await toTake(owner, page.name).locator('[data-page-read]').click()
      await expect(owner.locator('[data-page-open] > header h2')).toHaveText(page.name)
      await expect(owner.locator('[data-page-decide] a')).toHaveAttribute('href', `${home}/recovery/report?run=${runId}`)
      await owner.locator('[data-page-accept]').click()
      await expect(owner.locator('[data-take-over-said="taken"]')).toContainText(page.name, { timeout: 60_000 })
      await openShown(owner, team, `${home}/take-over?run=${runId}`, owner.locator('[data-take-over-list]'))
    }
  })

  await test.step('every feature has its page, with the decision in it and the differences at their sentences', async () => {
    const features = (await client.call('specs.features.tree', { params })).items
    expect(features.map((f) => f.title).toSorted()).toEqual([LOOKING, placing.name, cancel.name, back.name].toSorted())
    const id = (title: string) => features.find((f) => f.title === title)!.id
    const text = await storedMarkdown(team, id(back.name))
    expect(text).toContain('within 14 days')
    expect(text).not.toContain('30 days')
    const flags = async (title: string) => (await client.call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId: id(title) }, query: { status: 'all' } })).items.map((t) => [t.status, t.anchor.type === 'range' ? t.anchor.quote.exact : null])
    // a flag stands at its words a moment after the page is there; the one that was decided before is closed
    await expect.poll(() => flags(back.name), { timeout: 30_000 }).toEqual([['resolved', expect.any(String)]])
    for (const { page, words } of PLANTED.slice(1)) {
      await expect.poll(() => flags(page.name), { message: page.name, timeout: 30_000 }).toEqual([['open', words]])
    }
  })

  await test.step('the map has the features on their parts, and leads to the page of a part and to the design of a feature', async () => {
    await openShown(victor, team, `${home}/design`, map(victor))
    // those with an open flag stand first on their part, which has room for three
    const mark = map(victor).locator(`[data-map-feature][aria-label^=${JSON.stringify(`${cancel.name}, on Ordering: `)}]`)
    await expect(mark).toBeVisible()
    await mark.click()
    await expect(victor.locator('[data-map-card="feature"] h2')).toContainText(cancel.name)
    await expect(map(victor)).not.toContainText('#[[')
    await victor.locator('[data-map-card] [data-map-way="design"]').click()
    await expect(victor.locator('[data-side-sheet] [data-about-design]').first()).toBeVisible()
    await openShown(victor, team, `${home}/design`, map(victor))
    await named(victor, 'Ordering').click({ position: { x: 8, y: 14 } })
    await expect(sheet(victor).or(victor.locator('[data-map-card="part"]')).first()).toBeVisible()
    const designs = (await client.call('specs.designDocs.list', { params, query: {} })).items
    expect(designs.map((d) => d.title)).toEqual(expect.arrayContaining(['Ordering', 'System overview', `${back.name} design`]))
  })

  // what a run reads after a push is new already: the push in the middle counts only for a page that was written before it
  let changed = 0
  const counted = async () => (await client.call('specs.recovery.areas', { params: { ...params, runId }, query: {} })).items.reduce((sum, area) => sum + (area.changedFiles ?? 0), 0)
  await test.step('the report says what is decided, and leads to the finished work', async () => {
    await openShown(owner, team, `${home}/recovery/report`, report(owner))
    await expect(owner.locator('[data-report-folded="decided"]')).toHaveAttribute('data-count', '2')
    await expect(owner.locator('[data-report-folded="asked"]')).toHaveAttribute('data-count', '1')
    await expect(owner.locator('[data-report-next-step="past-work"]')).toBeVisible()
    changed = await counted()
    expect(changed, 'one file was pushed').toBeLessThanOrEqual(1)
  })

  await test.step('somebody pushes after the report: the run says it, and the next one begins with what is new', async () => {
    await fakeGithub.pushCommit(repository.fullName, { [placing.file]: `// ${placing.name}.\n${placing.line}\nexport const IS_WRAPPED = true\n` }, 'An order can be wrapped')
    // the made-up GitHub tells of a push only when it is asked to; the count is a job, and the page of a run at rest reads once a minute
    expect((await fakeGithub.sendWebhook('push', undefined, { repo: repository.fullName })).status).toBeLessThan(300)
    await expect.poll(counted, { timeout: 60_000 }).toBe(changed + 1)
    await openShown(owner, team, `${home}/recovery?run=${runId}`, run(owner, 'done'))
    await expect(owner.locator('[data-recovery-changed]')).toHaveAttribute('data-recovery-changed', String(changed + 1))
    await owner.locator('[data-recovery-go-on]').click()
    await expect(owner.locator('[data-start-form]')).toBeVisible()
    await expect(owner.locator('[data-recovery-intro]')).toContainText('What it wrote stays. This one looks for what is new since then')
  })

  await test.step('the same on a phone', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const phone = await context.newPage()
    await phone.goto(signInPath(MIA, `${home}/recovery/report`))
    await expect(report(phone)).toBeVisible()
    await fits(phone, 'the report')
    // whoever was asked sees that first
    await expect(phone.locator('[data-report-mine="1"]')).toContainText(PLANTED[1].question)
    await expect(line(phone, PLANTED[1].question)).toHaveCount(1)
    for (const [address, ready] of [[`${home}/take-over?run=${runId}`, 'main h1, main h2'], [`${home}/recovery?run=${runId}`, '[data-recovery-run]'], [`${home}/design`, '[data-design-map-list], [data-design-map]']] as const) {
      await phone.goto(address)
      await expect(phone.locator(ready).first()).toBeVisible()
      await fits(phone, address)
    }
    await context.close()
  })
})
