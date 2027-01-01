/**
 * DPH-7: one page for each feature, with `specs.full_depth` on for the team's organisation (docs/specs/features.md#one-page-for-each-feature).
 *
 * A project from before has a feature and a second page of the same name: the card on Requirements, what would go where, joining all of them,
 * the old addresses, and taking it back; one first; stopped in the middle; slow answers, errors and a sign-in that ends; what keeps two apart; who is offered it; from the page of a feature.
 */
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/fixtures.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { manyFeatures, putFeatures } from './support/feature-rows.ts'
import { openStill, overflow } from './support/measure.ts'
import { projectWithPairs, type PairMade } from './support/pairs.ts'
import { editorContent, p95, seedDocument, storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`specs.onePage.pairs.${key}`, values as Record<string, string>)
const card = (page: Page) => page.locator('[data-pairs-card]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="feature-pairs"]')
const pairRow = (page: Page, name: string) => dialog(page).locator(`[data-pair="${name}"]`)
const joinedRow = (page: Page, name: string) => dialog(page).locator(`[data-joined="${name}"]`)
const said = (page: Page) => dialog(page).locator('[data-pairs-said]')
const joinAll = (page: Page) => dialog(page).locator('[data-pairs-join-all]')
const requirementsAt = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/requirements`
const featureAt = (team: SpecsTeam, key: string, name: string) => `${specsPaths.project(team.orgSlug, key)}/features/${name}`
const turnOn = (team: SpecsTeam) => setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
const shot = async (page: Page, name: string) => {
  if (process.env.NEXGILE_SHOTS) await page.screenshot({ path: `${process.env.NEXGILE_SHOTS}/${name}.png` })
}
const listOf = (team: SpecsTeam, projectId: string) => clientOf(team).call('specs.featurePairs.list', { params: { orgId: team.orgId, projectId } })

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const SUPPLIER = 'member@acme.test'
const SIX = ['Inbox', 'Reading an invoice', 'Matching', 'Approval', 'Payment run', 'Archive']

test('six features with a second page: joined with one press, the old addresses lead there, and one press takes all of it back', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  // an old address answers 404, with where it went
  consoleGuard.allow(/status of 404/)
  const { project, pairs } = await projectWithPairs(team, 'INV', SIX, { more: (title) => (title === 'Inbox' ? '\nIt hands over to [matching](../matching/requirements.md#requirement-2-say-what-is-wrong).\n' : '') })
  const [matching, inbox] = [pairs[2]!, pairs[0]!]
  const client = clientOf(team)
  const { id: thread } = await client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: matching.requirementsId }, body: { anchor: { type: 'quote', quote: { exact: 'say by how much', prefix: '', suffix: '' } }, body: 'Also when it is one cent?' } })
  const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Read the number', specId: matching.specId } })
  const before = await Promise.all(pairs.flatMap((p) => [p.featureId, p.requirementsId]).map((id) => storedMarkdown(team, id)))
  await page.setViewportSize({ width: 1440, height: 900 })

  await openShown(page, team, requirementsAt(team, 'INV'), card(page))
  await expect(card(page)).toContainText('6 features have a second page with the same name')
  await shot(page, 'pairs-card')
  await card(page).locator('[data-pairs-open]').click()
  await expect(dialog(page).locator('[data-pair]')).toHaveCount(6)
  await expect(pairRow(page, 'matching')).toContainText('2 requirements, 1 comment, and 1 work item')
  await shot(page, 'pairs-dialog')
  // nothing happens before somebody says so
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect((await listOf(team, project.id)).total).toBe(6)

  await card(page).locator('[data-pairs-open]').click()
  await joinAll(page).dblclick()
  await expect(said(page)).toHaveText(words('ended.joined_other', { done: '6' }), { timeout: 60_000 })
  await expect(dialog(page).locator('[data-joined]')).toHaveCount(6)
  await expect(dialog(page).locator('[data-pair]')).toHaveCount(0)
  await shot(page, 'pairs-joined')
  await dialog(page).locator('[data-pairs-close]').click()
  await expect(card(page)).toContainText('6 features were joined with their second pages')
  await expect(page.locator('[data-spec-row], [data-spec-link]')).toHaveCount(0)
  await shot(page, 'pairs-after')

  // the old address, with a place and with a comment; its design; the link of another page
  const old = (p: PairMade, doc = 'requirements') => specsPaths.spec(team.orgSlug, 'INV', p.slug, doc)
  await openShown(page, team, `${old(matching)}?thread=${thread}#2.1`, editorContent(page))
  await expect(page).toHaveURL(new RegExp(`/features/matching\\?thread=${thread}#AC-[A-Z0-9]+-002\\.1$`))
  await expect(editorContent(page)).toContainText('say by how much')
  await shot(page, 'pairs-feature')
  await openShown(page, team, old(inbox), editorContent(page))
  await expect(page).toHaveURL(/\/features\/inbox$/)
  await editorContent(page).getByText('matching', { exact: true }).click()
  await openShown(page, team, specsPaths.item(team.orgSlug, 'INV', item.key), page.locator('[data-item-context], [data-work-item]').first())

  // and back
  await openShown(page, team, requirementsAt(team, 'INV'), card(page))
  await card(page).locator('[data-pairs-open]').click()
  await dialog(page).locator('[data-pairs-back-all]').click()
  await expect(said(page)).toHaveText(words('ended.back_other', { done: '6' }), { timeout: 60_000 })
  await expect(dialog(page).locator('[data-pair]')).toHaveCount(6)
  expect(await Promise.all(pairs.flatMap((p) => [p.featureId, p.requirementsId]).map((id) => storedMarkdown(team, id)))).toEqual(before)
  await openShown(page, team, old(matching), page.locator('[data-spec-page="matching"]'))
})

const JOIN = '**/feature-pairs/join'

test('one first, stopped in the middle, an answer that never comes: what is joined stays joined, and the others go on with the next press', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  const { project } = await projectWithPairs(team, 'INV', SIX)
  const counts = async () => {
    const { total, joinedTotal } = await listOf(team, project.id)
    return [total, joinedTotal]
  }
  await openShown(page, team, requirementsAt(team, 'INV'), card(page))
  await card(page).locator('[data-pairs-open]').click()

  // one first, with the keyboard; the focus stays in the dialog
  await pairRow(page, 'matching').locator('[data-pair-join]').focus()
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(words('ended.joined_one', { done: '1' }), { timeout: 20_000 })
  await expect(joinedRow(page, 'matching')).toBeVisible()
  expect(await dialog(page).evaluate((one) => one.contains(document.activeElement))).toBe(true)
  expect(await counts()).toEqual([5, 1])

  // each answer waits: how far it is, and Stop after the one that is on its way
  let letGo: Array<() => void> = []
  let holds = true
  await page.route(JOIN, async (route) => {
    if (holds) await new Promise<void>((resolve) => letGo.push(resolve))
    await route.continue()
  })
  const next = async () => {
    await expect.poll(() => letGo.length).toBe(1)
    letGo.splice(0).forEach((go) => go())
  }
  await joinAll(page).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText(words('progress.join', { done: '0', all: '5' }))
  await expect(dialog(page).locator('[data-pair-mark="now"]')).toHaveCount(1)
  await expect(dialog(page).locator('[data-pair-mark="waits"]')).toHaveCount(4)
  // Escape does not close what works
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  await next()
  await expect(said(page)).toHaveText(words('progress.join', { done: '1', all: '5' }))
  await dialog(page).locator('[data-pairs-stop]').click()
  await expect(dialog(page).locator('[data-pairs-stop]')).toHaveText(words('stopping'))
  await next()
  await expect(said(page)).toHaveText(words('ended.joinedSome', { done: '2', all: '5' }), { timeout: 20_000 })
  expect(await counts()).toEqual([3, 3])

  // the page is left in the middle: the one on its way is done, no other
  await joinAll(page).click()
  await expect.poll(() => letGo.length).toBe(1)
  holds = false
  letGo.splice(0).forEach((go) => go())
  letGo = []
  await page.waitForResponse(JOIN)
  await page.unroute(JOIN)
  await page.route(JOIN, (route) => route.abort())
  consoleGuard.allow(/ERR_FAILED|Failed to fetch|Failed to load/)
  await reloadShown(page, team, card(page))
  const [left, done] = await counts()
  expect(left! + done!).toBe(6)
  expect(left).toBeLessThanOrEqual(2)

  // no connection: one sentence and Try again, which goes on with those that are left
  if (left! > 0) {
    await card(page).locator('[data-pairs-open]').click()
    await joinAll(page).click()
    await expect(dialog(page).locator('[data-specs-problem]')).toContainText(en('specs.project.errors.offline'), { timeout: 20_000 })
    expect((await counts())[0]).toBe(left!)
    await shot(page, 'pairs-offline')
    await page.unroute(JOIN)
    await dialog(page).locator('[data-specs-problem]').getByRole('button').click()
    await expect(dialog(page).locator('[data-joined]')).toHaveCount(6, { timeout: 30_000 })
  }
  expect(await counts()).toEqual([0, 6])
})

/** Names as people give them, each as long as the name of a spec may be. */
const NAMES = ['Prüfung überfälliger Rechnungen für Käufer in Österreich 🧾', '請求書の照合と承認', 'مطابقة الفواتير', 'Totals <b>in bold</b> & "quotes"']

test('slow answers, an error of the server, a sign-in that ends, two tabs and names of every kind', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  consoleGuard.allow(/status of (401|404|500)/)
  const { project, pairs } = await projectWithPairs(team, 'INV', NAMES, { featureName: (_, n) => `feature-${n}` })
  const counts = async () => {
    const { total, joinedTotal } = await listOf(team, project.id)
    return [total, joinedTotal]
  }
  const other = await page.context().newPage()
  await openShown(other, team, requirementsAt(team, 'INV'), card(other))
  await openShown(page, team, requirementsAt(team, 'INV'), card(page))
  await card(page).locator('[data-pairs-open]').click()
  // as they were written, whole, also at twice the size of everything
  for (const size of [{ width: 1280, height: 800 }, { width: 640, height: 400 }]) {
    await page.setViewportSize(size)
    for (const name of NAMES) await expect(dialog(page).getByText(name, { exact: true }).first()).toBeAttached()
    expect(await overflow(page), String(size.width)).toEqual([])
    await expect(joinAll(page)).toBeInViewport()
  }
  await shot(page, 'pairs-zoom')
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot(page, 'pairs-names')

  // the server fails: one sentence, nothing changed, and Try again
  await page.route(JOIN, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } }) }))
  await joinAll(page).click()
  const problem = dialog(page).locator('[data-specs-problem]')
  await expect(problem).toBeVisible({ timeout: 40_000 })
  await expect(problem.getByRole('button')).toHaveText(en('common.retry'))
  await shot(page, 'pairs-500')
  expect(await counts()).toEqual([4, 0])
  await page.unroute(JOIN)

  // each answer takes five seconds: it says how far it is
  await page.route(JOIN, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.continue().catch(() => {})
  })
  await problem.getByRole('button').click()
  await expect(said(page)).toHaveText(words('progress.join', { done: '0', all: '4' }))
  await expect(joinAll(page)).toHaveText(words('joining'))
  await expect(problem).toHaveCount(0)
  await expect(said(page)).toHaveText(words('ended.joined_other', { done: '4' }), { timeout: 60_000 })
  await page.unroute(JOIN)
  expect(await counts()).toEqual([0, 4])
  for (const [n, name] of NAMES.entries()) expect((await storedMarkdown(team, pairs[n]!.featureId)).match(/SHALL/g), name).toHaveLength(3)

  // the other tab says the same without a reload
  await expect(card(other)).toContainText('4 features were joined with their second pages', { timeout: 30_000 })
  await other.close()

  // Back and Forward, and a reload: it is said once
  await dialog(page).locator('[data-pairs-close]').click()
  await openShown(page, team, featureAt(team, 'INV', 'feature-1'), editorContent(page))
  await page.goBack()
  await expect(card(page)).toContainText('4 features were joined', { timeout: 30_000 })
  await page.goForward()
  await expect(editorContent(page)).toBeVisible({ timeout: 30_000 })
  await openShown(page, team, requirementsAt(team, 'INV'), card(page))

  // the sign-in ends: nothing is taken back, and signing in is asked for
  await card(page).locator('[data-pairs-open]').click()
  await page.context().clearCookies()
  await dialog(page).locator('[data-pairs-back-all]').click()
  await expect(page.getByRole('button', { name: /sign in|continue with/i }).or(page.getByRole('link', { name: /sign in/i })).first()).toBeVisible({ timeout: 30_000 })
  await shot(page, 'pairs-signed-out')
  const { request } = await signedInRequestContext(team.org.owner.email)
  expect((await platformClient(request).call('specs.featurePairs.list', { params: { orgId: team.orgId, projectId: project.id } })).joinedTotal).toBe(4)
  await request.dispose()
})

test('what keeps two pages apart stands at them, the others are joined; two people press at the same moment', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  await turnOn(team)
  const LONG = `Größe & <b>Kasse</b> 💳 ${'sehr lang '.repeat(17)}`.trim()
  const { project, pairs } = await projectWithPairs(team, 'INV', ['Inbox', 'Matching', 'Approval', 'Archive', LONG], { specTitle: (title) => (title === 'Archive' ? 'ARCHIVE' : title) })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const [inbox, matching, approval] = pairs as [PairMade, PairMade, PairMade]
  const at = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  await seedDocument(team, inbox.tasksId, '# Implementation Plan\n\n- [ ] 1. Open the mailbox\n- [ ] 2. Read a mail\n')
  await client.call('specs.workItems.create', { params: at, body: { title: 'Match', specId: matching.specId, status: 'in_progress' } })
  await client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: approval.requirementsId }, body: { anchor: { type: 'document' }, body: 'Who approves?' } })
  await page.setViewportSize({ width: 1280, height: 900 })
  await openShown(page, team, requirementsAt(team, 'INV'), card(page))
  await expect(card(page)).toContainText('5 features have')
  await card(page).locator('[data-pairs-open]').click()
  await expect(pairRow(page, 'inbox')).toContainText(words('reason.tasks_other', { formatted: '2' }))
  await expect(pairRow(page, 'matching')).toContainText('1 work item is being built.')
  await expect(dialog(page).locator('[data-pair-state="apart"] [data-pair-join]')).toHaveCount(0)
  await expect(joinAll(page)).toHaveText(words('joinAll_other', { formatted: '3' }))
  await expect(dialog(page)).toContainText('Größe & <b>Kasse</b> 💳')
  await shot(page, 'pairs-apart')
  for (const width of [1280, 720]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await overflow(page)).toEqual([])
  }

  const eddie = team.people[EDITOR]!.page
  await openShown(eddie, team, requirementsAt(team, 'INV'), card(eddie))
  await card(eddie).locator('[data-pairs-open]').click()
  await Promise.all([joinAll(page).click(), joinAll(eddie).click()])
  for (const one of [page, eddie]) {
    await expect(one.locator('[data-pairs-stop]')).toHaveCount(0, { timeout: 60_000 })
    await expect(dialog(one).locator('[data-joined]')).toHaveCount(3, { timeout: 20_000 })
    await expect(dialog(one).locator('[data-pair]')).toHaveCount(2)
  }
  const list = await listOf(team, project.id)
  expect([list.total, list.joinedTotal]).toEqual([2, 3])
  // joined once: the page has each requirement once
  const text = await storedMarkdown(team, approval.featureId)
  expect(text.match(/Read an invoice/g)).toHaveLength(1)
})

test('who is offered it: people who edit the whole project; not a Viewer, not with a part, not without the switch', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: SUPPLIER, orgRole: 'editor' }])
  await setFlag('specs.full_depth', '--deny-org', team.orgSlug)
  const { project, pairs } = await projectWithPairs(team, 'INV', ['Inbox', 'Matching'])
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const at = { orgId: team.orgId, projectId: project.id }
  await clientOf(team).call('specs.areas.put', { params: { ...at, userId: team.people[SUPPLIER]!.userId }, body: { role: 'editor', documentIds: [pairs[1]!.featureId], expectedUpdatedAt: null } })
  const list = (who: Page) => who.locator('[data-spec-list-section]')
  const asked: string[] = []
  for (const who of [page, ...Object.values(team.people).map((one) => one.page)]) who.on('request', (request) => request.url().includes('/feature-pairs') && asked.push(request.url()))
  // without the switch nothing is read, and nothing is new
  await openShown(page, team, requirementsAt(team, 'INV'), list(page))
  await expect(page.locator('[data-spec-row]')).toHaveCount(2)
  await expect(card(page)).toHaveCount(0)
  expect(asked).toEqual([])

  await turnOn(team)
  const eddie = team.people[EDITOR]!.page
  await openShown(eddie, team, requirementsAt(team, 'INV'), card(eddie))
  asked.length = 0
  for (const email of [VIEWER, SUPPLIER]) {
    const who = team.people[email]!
    await openShown(who.page, team, requirementsAt(team, 'INV'), list(who.page))
    await expect(who.page.locator('[data-spec-list-section] a').first()).toBeVisible()
    await expect(card(who.page)).toHaveCount(0)
    await expect(who.page.locator('[data-pairs-entry]')).toHaveCount(0)
    who.consoleGuard.allow(/status of (403|404)/)
    for (const [method, path, data] of [['GET', '', undefined], ['POST', '/join', { featureId: pairs[1]!.featureId, specId: pairs[1]!.specId }], ['POST', '/take-back', { joinId: pairs[1]!.featureId }]] as const) {
      const status = await who.page.evaluate(async ([m, url, body]) => (await fetch(url, { method: m, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).status, [method, `/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/feature-pairs${path}`, data] as const)
      expect([403, 404]).toContain(status)
    }
  }
  expect((await listOf(team, project.id)).total).toBe(2)

  // the page of the feature: a Viewer opens the second page, an Editor joins the two there
  const victor = team.people[VIEWER]!.page
  await openShown(victor, team, featureAt(team, 'INV', 'matching'), victor.locator('[data-next-pair="matching"]'))
  await expect(victor.locator('[data-next-pair-join]')).toHaveCount(0)
  await openShown(eddie, team, featureAt(team, 'INV', 'matching'), eddie.locator('[data-next-pair-join]'))
  await shot(eddie, 'pair-on-feature')
  await eddie.locator('[data-next-pair-join]').click()
  await expect(dialog(eddie).locator('[data-pair]')).toHaveCount(1)
  await joinAll(eddie).click()
  await expect(joinedRow(eddie, 'matching')).toBeVisible({ timeout: 20_000 })
  await dialog(eddie).locator('[data-pairs-close]').click()
  await expect(editorContent(eddie)).toContainText('Read an invoice')
  await expect(eddie.locator('[data-next-pair-join]')).toHaveCount(0)
  // Victor has the page open: it is there without a reload, and his old link leads there
  await expect(editorContent(victor)).toContainText('Read an invoice', { timeout: 20_000 })
  await openShown(victor, team, specsPaths.spec(team.orgSlug, 'INV', 'matching', 'tasks'), editorContent(victor))
  await expect(victor).toHaveURL(/\/features\/matching$/)
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('the card and the dialog at 390 and 320 px, light and dark', async ({ page, browser, specsTeam }) => {
    test.setTimeout(150_000)
    const team = await specsTeam(browser, [])
    await turnOn(team)
    await projectWithPairs(team, 'INV', SIX.slice(0, 3))
    await openShown(page, team, requirementsAt(team, 'INV'), card(page))
    await shot(page, 'pairs-phone-card')
    await expectNoSeriousViolations(page)
    await card(page).locator('[data-pairs-open]').tap()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await overflow(page)).toEqual([])
        const small = await dialog(page).locator('button').evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => [Math.round(one.getBoundingClientRect().height), one.textContent] as const).filter(([height]) => height < 35))
        expect(small).toEqual([])
      }
      await expectNoSeriousViolations(page)
    }
    await shot(page, 'pairs-phone-dark')
    await joinAll(page).tap()
    await expect(dialog(page).locator('[data-joined]')).toHaveCount(3, { timeout: 30_000 })
    await expectNoSeriousViolations(page)
    expect(await overflow(page)).toEqual([])
  })
})

test('@speed 1,000 features, six of them with a second page: the page is there within a second, and the card with it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  await turnOn(team)
  const project = await createProject(team, { name: 'A large product', key: 'BIG' })
  await putFeatures(team, project, manyFeatures(1_000))
  for (let i = 0; i < 6; i++) await createSpec(team, project.id, { name: `Feature ${501 + i}`, type: 'feature' })
  await openShown(page, team, requirementsAt(team, 'BIG'), card(page))
  await expect(card(page)).toContainText('6 features have a second page with the same name')
  const took: number[] = []
  for (let i = 0; i < 12; i++) {
    await openStill(page, `${specsPaths.project(team.orgSlug, 'BIG')}/tools`, { inApp: true })
    took.push(await page.evaluate(async (to) => {
      const from = performance.now()
      window.history.pushState(null, '', to)
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
      while (!document.querySelector('[data-pairs-card]') || !document.querySelector('[data-spec-row], [data-contents-view]')) await new Promise(requestAnimationFrame)
      return performance.now() - from
    }, requirementsAt(team, 'BIG')))
  }
  console.log(`[dph-7] 1,000 features and 6 pairs: p50 ${took.toSorted((a, b) => a - b)[6]!.toFixed(0)} ms, p95 ${p95(took).toFixed(0)} ms`)
  if (await budgetCounts(page)) expect(p95(took)).toBeLessThan(1_000)
})
