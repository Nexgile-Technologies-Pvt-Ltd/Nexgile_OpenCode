/**
 * Bringing one branch of a project into another one (BLD-9, docs/agents/bring-into.md), on the local stack with the made-up GitHub:
 *
 * - A row of a table that both changed is this row with both values. It is decided without the code, brought in, and brought back, by hand and with the keyboard alone.
 * - Sixty places over every kind of file, each decided in the browser: what comes in is what the person took.
 * - A protected branch waits for somebody who may say yes, and says so. Something newer asks again.
 * - A pull request on GitHub, from the page to the merge over there and back again.
 * - Slow answers, errors, a lost line, two windows, a sign-in that ends, long names, a phone, axe in both themes, 200 files and 1,000 entries.
 */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { StudioPromotionList, type StudioBranch, type StudioPromotion } from '@nexgile/platform-client'
import { FILES, inRounds } from '../../src/studio/promotions/__tests__/conflicts.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [ADMIN, EDITOR, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test']
/** The made-up GitHub tells of a merge at once; two pushes of a job have a minute on a machine with other tests beside it. */
const A_WHILE = { timeout: 60_000 }

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'lib', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'lib', false)
  await leaveStudio(page, org)
})

type Of = { id: string }
const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((words, [name, value]) => words.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

const RULE = 'ontology/rules/refund-percent.yaml'
const ROW = '{ id: damaged, when: { reason: damaged, days: { at_most: 60 } }, then: { percent: 100 } }'
const TABLE = `id: refund-percent
title: How much of the price goes back
input:
  type: object
  properties:
    reason: { type: string, enum: [damaged, late, other] }
    days: { type: integer }
  required: [reason, days]
output:
  type: object
  properties:
    percent: { type: integer }
  required: [percent]
table:
  fits: first
  rows:
    - ${ROW}
    - { id: late, when: { reason: late }, then: { percent: 10 } }
  otherwise: { percent: 0 }
state: approved
source: { kind: document, ref: refund-policy.pdf }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`
const [AGENT, FLOW] = ['agents/letter-reader.yaml', 'workflows/refund.yaml']
const files = [...example('refund'), { path: RULE, content: TABLE }]
const contentOf = (path: string): string => files.find((file) => file.path === path)!.content
const written = (path: string, was: string, now: string): TextFile => {
  const content = contentOf(path)
  expect(content).toContain(was)
  return { path, content: content.replace(was, () => now) }
}
const percent = (value: number): TextFile => written(RULE, ROW, ROW.replace('percent: 100', `percent: ${value}`))
const agentWith = (title: string): TextFile => written(AGENT, 'title: Reads the letter of the customer', `title: ${title}`)

const projectOf = (org: StudioOrg, of: Of) => ({ orgId: org.id, projectId: of.id })
const branchOf = (request: APIRequestContext, org: StudioOrg, project: Of, name: string): Promise<StudioBranch> =>
  platformClient(request).call('studio.branches.make', { params: projectOf(org, project), body: { name } })
const newest = async (request: APIRequestContext, org: StudioOrg, of: Of): Promise<number> => (await platformClient(request).call('studio.projects.get', { params: projectOf(org, of) })).version
const save = async (request: APIRequestContext, org: StudioOrg, of: Of, changed: TextFile[], deleted: string[] = []): Promise<void> => {
  await platformClient(request).call('studio.versions.save', { params: projectOf(org, of), body: { base: await newest(request, org, of), message: '', files: changed, deleted } })
}
const filesOf = async (request: APIRequestContext, org: StudioOrg, of: Of): Promise<Record<string, string>> => {
  const { files } = await platformClient(request).call('studio.versions.package', { params: { ...projectOf(org, of), version: await newest(request, org, of) } })
  return Object.fromEntries(files.map(({ path, content }) => [path, content]))
}
const bring = async (request: APIRequestContext, org: StudioOrg, from: Of, into: Of): Promise<StudioPromotion> =>
  platformClient(request).call('studio.promotions.bring', { params: projectOf(org, from), body: { into: into.id, way: 'direct', version: await newest(request, org, from), target: await newest(request, org, into), message: '', decisions: [] } })
const protect = (request: APIRequestContext, org: StudioOrg, project: Of) =>
  platformClient(request).call('studio.branches.rules', { params: { ...projectOf(org, project), branchId: project.id }, body: { protected: true, mayRelease: true, was: { protected: false, mayRelease: true } } })

const gitOf = (org: StudioOrg, of: Of, query: Record<string, string> = {}): string => `${projectPath(org, of)}/git?${new URLSearchParams(query).toString()}`
const panel = (page: Page): Locator => page.locator('[data-bring]')
const one = (page: Page): Locator => page.locator('[data-one][data-ready]')
const through = (page: Page): Locator => page.locator('[data-settings-dialog="go-through"]')
const bringIt = (page: Page): Locator => page.locator('[data-bring-it]')
const openBring = async (page: Page, org: StudioOrg, from: Of, into: Of) => {
  await page.goto(gitOf(org, from, { into: into.id }))
  await expect(page.locator(`[data-bring="${into.id}"][data-ready]`)).toBeVisible()
}

/** A project, a branch of it, and a row of a table that both of them changed. */
async function changedByBoth(request: APIRequestContext, org: StudioOrg, title = 'Refund a customer') {
  const main = await makeProject(request, org, title, files)
  const form = await branchOf(request, org, main, 'new-form')
  await save(request, org, main, [percent(90)])
  await save(request, org, form, [percent(70), agentWith('Reads the whole letter')])
  return { main, form }
}

test('a row that both changed is shown as this row, decided without the code, brought in and brought back', async ({ page, org }) => {
  test.slow()
  const { main, form } = await changedByBoth(page.request, org)
  await page.goto(gitOf(org, form))
  await expect(page.locator('[data-branches-part][data-ready]')).toBeVisible()
  await page.locator('tr[data-branch="new-form"]').getByRole('link', { name: say('studio.promotions.bringOf', { source: 'new-form', target: 'main' }) }).click()
  await expect(panel(page)).toHaveAttribute('data-ready', '')
  await expect(panel(page).locator('[data-open="1"]')).toContainText('damaged')
  await expect(bringIt(page)).toBeDisabled()
  await expect(page.locator('[data-why]')).toHaveText(en('studio.promotions.held.both'))
  await expectAccessible(page)
  await shot(page, 'bring')

  await page.locator('[data-go-through]').click()
  const place = through(page).locator('[data-place]')
  await expect(place).toHaveAttribute('data-chosen', '')
  const row = place.locator('[data-row-of-both="1"]')
  await expect(row.locator('[data-row-side="theirs"] [data-cell="then.percent"]')).toContainText('90')
  await expect(row.locator('[data-row-side="mine"] [data-cell="then.percent"]')).toContainText('70')
  await expect(row.locator('[data-row-side="mine"] [data-apart]')).toHaveCount(1)
  await expect(place.locator('[data-lines-of-both]')).toHaveCount(0)
  await expectAccessible(page)
  await shot(page, 'row')
  await row.locator('[data-row-side="mine"]').getByRole('radio').check()
  await expect(place).toHaveAttribute('data-chosen', 'mine')
  await through(page).locator('[data-through-next]').click()
  await expect(through(page)).toHaveCount(0)
  await expect(panel(page).locator('[data-open="0"][data-decided="1"]')).toBeVisible()
  // nothing is in the other branch before somebody presses
  expect((await filesOf(page.request, org, main))[RULE]).toBe(percent(90).content)

  await page.locator('[data-bring-message]').fill('Less for damaged goods')
  let sent = 0
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/promotions')) sent += 1 })
  await bringIt(page).dblclick()
  await expect(one(page)).toHaveAttribute('data-state', 'done')
  expect(sent).toBe(1)
  await expect(page.locator('[data-history] [data-promotion]')).toHaveCount(1)
  const after = await filesOf(page.request, org, main)
  expect([after[RULE], after[AGENT]]).toEqual([percent(70).content, agentWith('Reads the whole letter').content])
  await expectAccessible(page)
  await shot(page, 'done')

  // what others change since then stays, and the rest is as before
  await save(page.request, org, main, [{ path: 'documents/later.md', content: '---\nid: later\ntitle: Later\n---\nLater.\n' }])
  await page.reload()
  await page.locator('[data-bring-back]').click()
  await expectAccessible(page)
  await shot(page, 'undo')
  await page.locator('[data-undo-now]').click()
  await expect(one(page)).toHaveAttribute('data-state', 'undone')
  const back = await filesOf(page.request, org, main)
  expect([back[RULE], back[AGENT], back['documents/later.md'] !== undefined]).toEqual([percent(90).content, contentOf(AGENT), true])
})

test('the keyboard alone: from the list of branches to the decision, and in', async ({ page, org }) => {
  const { main, form } = await changedByBoth(page.request, org)
  await page.goto(gitOf(org, form))
  const press = async (target: Locator, key = 'Enter') => {
    await target.focus()
    await expect(target).toBeFocused()
    await page.keyboard.press(key)
  }
  await press(page.locator('tr[data-branch="new-form"]').getByRole('link', { name: say('studio.promotions.bringOf', { source: 'new-form', target: 'main' }) }))
  await expect(panel(page).getByRole('heading').first()).toBeFocused()
  await press(page.locator('[data-go-through]'))
  const radio = through(page).getByRole('radio')
  await radio.first().focus()
  await page.keyboard.press('Space')
  await expect(radio.first()).toBeChecked()
  await page.keyboard.press('ArrowDown')
  await expect(radio.nth(1)).toBeChecked()
  // a form: Enter goes on
  await page.keyboard.press('Enter')
  await expect(through(page)).toHaveCount(0)
  await expect(page.locator('[data-go-through-again]')).toBeFocused()
  await press(bringIt(page))
  await expect(one(page)).toHaveAttribute('data-state', 'done')
  await expect(one(page).getByRole('heading').first()).toBeFocused()
  expect((await filesOf(page.request, org, main))[RULE]).toBe(percent(70).content)
})

test('sixty places over every kind of file, each decided in the browser', async ({ page, org }) => {
  test.setTimeout(300_000)
  const main = await makeProject(page.request, org, 'Sixty places', [...FILES].map(([path, content]) => ({ path, content })))
  const [found, inCode]: [number[], string[]] = [[], []]
  // whoever goes through many places is faster than the service can work out the whole again after each: a choice asks for nothing, a place for its lines in both branches
  let asked = 0
  page.on('request', (request) => { if (/\/promotions\/(files|look|compare)$/.test(new URL(request.url()).pathname)) asked += 1 })
  for (const [nr, round] of inRounds().entries()) {
    const [theirs, mine] = [await branchOf(page.request, org, main, `one-${nr}`), await branchOf(page.request, org, main, `other-${nr}`)]
    for (const [branch, side] of [[theirs, round.theirs], [mine, round.mine]] as const) {
      await save(page.request, org, branch, [...side].flatMap(([path, content]) => (FILES.get(path) === content ? [] : [{ path, content }])), [...FILES.keys()].filter((path) => !side.has(path)))
    }
    await openBring(page, org, mine, theirs)
    await expect(panel(page)).toHaveAttribute('data-ready', '')
    await page.locator('[data-go-through]').click()
    asked = 0
    // the dialog keeps its height, so no press misses when the words of the file arrive, and "Next" stays where it is
    const stoodAt: number[] = []
    for (let at = 1; at <= round.places; at += 1) {
      await expect(through(page).locator(`[data-through-at="${at}"]`)).toBeVisible()
      const shown = await through(page).locator('[data-shown]').getAttribute('data-shown')
      // the lines of the file are the code: only a file that nobody can take apart needs them
      if (shown === 'files') inCode.push((await through(page).locator('[data-place]').getAttribute('data-place'))!)
      // the last radio is the branch that comes
      await through(page).getByRole('radio').last().check()
      stoodAt.push(Math.round((await through(page).locator('[data-through-next]').boundingBox())!.y))
      // at the next place it is "Decide later" until somebody has chosen: whoever presses twice out of habit still sees that place
      await through(page).locator('[data-through-next]').dblclick()
    }
    expect(stoodAt.filter((y) => Math.abs(y - stoodAt[0]!) > 4), `"Next" stays where it is: ${stoodAt.join(', ')}`).toEqual([])
    // and once more all of it, when the last place is decided
    expect(asked, `questions to the service for ${round.places} places`).toBeLessThanOrEqual(2 * round.places + 4)
    await expect(through(page)).toHaveCount(0)
    found.push(round.places)
    await expect(panel(page).locator(`[data-open="0"][data-decided="${round.places}"]`)).toBeVisible()
    await bringIt(page).click()
    await expect(one(page)).toHaveAttribute('data-state', 'done')
    expect(await filesOf(page.request, org, theirs)).toEqual(Object.fromEntries(round.mine))
  }
  const places = found.reduce((sum, count) => sum + count, 0)
  test.info().annotations.push({ type: 'places decided in the browser, and those in code', description: `${places}, ${inCode.length}: ${inCode.join(', ')}` })
  expect(places).toBeGreaterThanOrEqual(60)
  expect(inCode.length / places).toBeLessThanOrEqual(0.05)
})

test('a protected branch waits for a yes and says for whose; who may say it hears of it, and something newer asks again', async ({ page, org, addMember, signInAs }) => {
  test.slow()
  const { main, form } = await changedByBoth(page.request, org)
  await protect(page.request, org, main)
  for (const [email, role] of [[ADMIN, 'admin'], [EDITOR, 'editor'], [VIEWER, 'viewer']] as const) await addMember(org, email, role)
  // the editor decides and asks
  await signInAs(page, EDITOR)
  await openBring(page, org, form, main)
  await expect(panel(page).locator('[data-yes="needed"]')).toBeVisible()
  await page.locator('[data-go-through]').click()
  await through(page).getByRole('radio').last().check()
  await through(page).locator('[data-through-next]').click()
  await bringIt(page).click()
  await expect(one(page)).toHaveAttribute('data-state', 'asked')
  await expect(page.locator('[data-answer-it]')).toHaveCount(0)
  const address = page.url()
  expect((await filesOf(page.request, org, main))[RULE]).toBe(percent(90).content)

  // a viewer reads all of it and decides nothing
  await signInAs(page, VIEWER)
  await page.goto(address)
  await expect(one(page)).toHaveAttribute('data-state', 'asked')
  for (const name of ['answer-it', 'withdraw', 'renew']) await expect(page.locator(`[data-${name}]`)).toHaveCount(0)
  await openBring(page, org, form, main)
  await expect(page.locator('[data-no-right]')).toBeVisible()
  await expect(bringIt(page)).toHaveCount(0)

  // the admin comes from the notice, says no with a word, and the editor repairs it
  await signInAs(page, ADMIN)
  await page.goto(`/o/${org.slug}`)
  await page.goto(gitOf(org, main, { bring: new URL(address).searchParams.get('bring')! }))
  await expect(page.locator('[data-answer-it]')).toBeVisible()
  await expect(one(page).locator('[data-decided="1"]')).toContainText('damaged')
  await expectAccessible(page)
  await shot(page, 'waits')
  await page.locator('[data-answer-note]').fill('80 is enough')
  await page.locator('[data-say="no"]').click()
  await expect(one(page).locator('[data-answer="no"]')).toContainText('80 is enough')
  await signInAs(page, EDITOR)
  await save(page.request, org, form, [percent(80)])
  await page.goto(address)
  await page.locator('[data-stale="source"] [data-go-through]').click()
  await through(page).getByRole('radio').last().check()
  await through(page).locator('[data-through-next]').click()
  await page.locator('[data-renew]').click()
  await expect(one(page).locator('[data-answer]')).toHaveCount(0)

  await signInAs(page, ADMIN)
  await page.goto(address)
  await page.locator('[data-say="yes"]').click()
  await expect(one(page)).toHaveAttribute('data-state', 'done')
  expect((await filesOf(page.request, org, main))[RULE]).toBe(percent(80).content)
})

test('a pull request on GitHub: made on the page, merged over there, seen here, and brought back', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.slow()
  // before somebody presses "again", the job may still be at work
  consoleGuard.allow(/status of 409/)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const repo = repository!.fullName
  const { main, form } = await changedByBoth(page.request, org)
  await platformClient(page.request).call('studio.git.connect', { params: projectOf(org, main), body: { repositoryId: repository!.id, folder: 'agents/refund' } })
  const inStep = async (of: Of) => {
    await page.goto(gitOf(org, of))
    await expect(page.locator('[data-git-state]')).toHaveAttribute('data-git-state', 'in_step', A_WHILE)
  }
  for (const of of [main, form]) await inStep(of)

  await openBring(page, org, form, main)
  await expect(page.locator('[data-way="pull_request"]')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-go-through]').click()
  await through(page).getByRole('radio').last().check()
  await through(page).locator('[data-through-next]').click()
  await expect(bringIt(page)).toHaveText(en('studio.promotions.go.request'))
  await expectAccessible(page)
  await bringIt(page).click()
  await expect(one(page)).toHaveAttribute('data-state', 'open')
  await expect(page.locator('[data-at-host="open"]')).toBeVisible(A_WHILE)
  await expect(page.locator('[data-at-host][open]')).toBeVisible()
  // nobody has to say yes, so there is none to give
  await expect(page.locator('[data-say="yes"]')).toBeDisabled()
  await expect(page.locator('[data-no-yes]')).toHaveText(en('studio.promotions.answer.notNeeded'))
  await expectAccessible(page)
  await shot(page, 'request')

  const [request] = (await fakeGithub.pullRequests(repo)).filter(({ state }) => state === 'open')
  expect(request!.base.ref).toBe('main')
  const changed = await fakeGithub.pullRequestFiles(repo, request!.number)
  expect(changed.map(({ filename }) => filename).sort()).toEqual([`agents/refund/${AGENT}`, `agents/refund/${RULE}`].sort())
  // whoever merges there needs no page here
  const merged = Date.now()
  await fakeGithub.mergePullRequest(repo, request!.number)
  await expect(one(page)).toHaveAttribute('data-state', 'done', A_WHILE)
  test.info().annotations.push({ type: 'from the merge at the host to the page, ms', description: String(Date.now() - merged) })
  expect((await filesOf(page.request, org, main))[RULE]).toBe(percent(70).content)
  expect(await fakeGithub.readFile(repo, `agents/refund/${RULE}`, 'main')).toBe(percent(70).content)

  // brought back here, it is back over there too
  await page.locator('[data-bring-back]').click()
  await page.locator('[data-undo-now]').click()
  await expect(one(page)).toHaveAttribute('data-state', 'undone')
  await expect.poll(() => fakeGithub.readFile(repo, `agents/refund/${RULE}`, 'main'), A_WHILE).toBe(percent(90).content)

  // somebody closes the next one without merging it, and it can be brought in again
  await openBring(page, org, form, main)
  // all of it comes again, so what both changed is asked again too
  await page.locator('[data-go-through]').click()
  await through(page).getByRole('radio').last().check()
  await through(page).locator('[data-through-next]').click()
  await bringIt(page).click()
  await expect(page.locator('[data-at-host="open"]')).toBeVisible(A_WHILE)
  const [next] = (await fakeGithub.pullRequests(repo)).filter(({ state }) => state === 'open')
  await fakeGithub.changePullRequest(repo, next!.number, 'close')
  await expect(one(page)).toHaveAttribute('data-state', 'closed', A_WHILE)
  await page.locator('[data-bring-again]').click()
  await expect(page.locator(`[data-bring="${main.id}"][data-ready]`)).toBeVisible()
})

test('slow answers, errors, a lost line, another window and a sign-in that ends: what was decided is still there', async ({ page, org, consoleGuard, signInAs }) => {
  test.slow()
  consoleGuard.allow(/500 \(Internal Server Error\)|net::ERR_FAILED|401 \(Unauthorized\)|status of 409/)
  const { main, form } = await changedByBoth(page.request, org)
  const failure = { status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }
  await page.route('**/promotions/look', async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(gitOf(org, form, { into: main.id }))
  await expect(page.getByText(en('studio.promotions.reading')).first()).toBeAttached()
  await expect(panel(page)).toHaveAttribute('data-ready', '', { timeout: 20_000 })
  await page.unroute('**/promotions/look')
  await page.route('**/promotions/look', (route) => route.fulfill(failure))
  await page.reload()
  const again = panel(page).getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expect(page.locator('main')).not.toContainText('a word of the service')
  await expect(bringIt(page)).toHaveCount(0)
  await page.unroute('**/promotions/look')
  await again.click()
  await expect(panel(page).locator('[data-open="1"]')).toBeVisible()

  await page.locator('[data-go-through]').click()
  await through(page).getByRole('radio').last().check()
  await through(page).locator('[data-through-next]').click()
  await page.locator('[data-bring-message]').fill('Less for damaged goods')
  await page.reload()
  await expect(panel(page).locator('[data-open="0"][data-decided="1"]')).toBeVisible()
  await expect(page.locator('[data-bring-message]')).toHaveValue('Less for damaged goods')

  // meanwhile somebody changes the other branch in another window: nothing goes in that the person has not seen
  await save(page.request, org, main, [{ path: 'documents/beside.md', content: '---\nid: beside\ntitle: Beside\n---\nBeside.\n' }])
  await bringIt(page).click()
  await expect(page.locator('[data-bring-refused="studio.promotions.refused.newer"]')).toBeVisible()
  await expect(panel(page).locator('[data-open="0"][data-decided="1"]')).toBeVisible()
  // and the row itself: what was decided was about other words, so it is asked again
  await save(page.request, org, main, [percent(85)])
  await bringIt(page).click()
  await expect(panel(page).locator('[data-open="1"][data-decided="0"]')).toBeVisible()
  await page.locator('[data-go-through]').click()
  await expect(through(page).locator('[data-row-side="theirs"] [data-cell="then.percent"]')).toContainText('85')
  await through(page).getByRole('radio').last().check()
  await through(page).locator('[data-through-next]').click()

  await page.route('**/promotions', (route) => (route.request().method() === 'POST' ? route.fulfill(failure) : route.fallback()))
  await bringIt(page).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await expect(page.locator('body')).not.toContainText('a word of the service')
  await page.unroute('**/promotions')
  await signInEnds(page, bringIt(page))
  await signInAs(page, org.owner.email, gitOf(org, form, { into: main.id }), { fresh: true })
  await openBring(page, org, form, main)
  await expect(panel(page).locator('[data-open="0"][data-decided="1"]')).toBeVisible()
  await expect(page.locator('[data-bring-message]')).toHaveValue('Less for damaged goods')

  // the line is lost after the press: it is in once
  await page.route('**/promotions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await route.fetch()
    await route.abort()
  })
  await bringIt(page).click()
  await expect(page.locator('[data-sonner-toast][data-type="error"]').last()).toBeVisible()
  await page.unroute('**/promotions')
  await bringIt(page).click()
  await expect(one(page)).toHaveAttribute('data-state', 'done')
  const { promotions } = await platformClient(page.request).call('studio.promotions.list', { params: projectOf(org, main), query: {} })
  expect(promotions).toHaveLength(1)
  expect((await filesOf(page.request, org, main))[RULE]).toBe(percent(70).content)
})

test('@speed 200 changed files in two seconds, 1,000 entries in one, names of 200 letters, and a phone', async ({ page, org }) => {
  test.setTimeout(240_000)
  const letter = (at: number, text: string): TextFile => ({ path: `documents/letter-${at}.md`, content: `---\nid: letter-${at}\ntitle: Letter ${at}\n---\n${`${text} ${at}. `.repeat(40)}\n` })
  const letters = (text: string) => Array.from({ length: 200 }, (_, at) => letter(at, text))
  const main = await makeProject(page.request, org, `${'Donaudampfschifffahrt '.repeat(8)}größer <b>🚢 שלום`, [...files, ...letters('Before')])
  const long = `größer/${'x'.repeat(180)}שלום`
  const form = await branchOf(page.request, org, main, long)
  await save(page.request, org, form, letters('After'))
  const took: number[] = []
  for (let look = 0; look < 6; look += 1) {
    await page.goto(gitOf(org, form))
    await expect(page.locator('[data-branches-part][data-ready]')).toBeVisible()
    const from = Date.now()
    await page.locator('tr[data-branch][data-here="true"]').getByRole('link', { name: say('studio.promotions.bringOf', { source: long, target: 'main' }) }).click()
    // with the words and the picture, which come after the files
    await page.waitForFunction((reading) => !(document.querySelector('[data-bring][data-ready]')?.textContent ?? reading).includes(reading), en('studio.changes.reading'))
    took.push(Date.now() - from)
  }
  test.info().annotations.push({ type: 'what changes for 200 files, ms', description: took.join(', ') })
  if (await budgetCounts(page)) expect(took.toSorted((a, b) => a - b)[4]!).toBeLessThan(2_000)
  for (const width of [1440, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `what comes, in ${width} px`)
    await shot(page, `long-${width}`)
  }
  await expectAccessible(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await bringIt(page).click()
  await expect(one(page)).toHaveAttribute('data-state', 'done')

  // the history of years, as the service would send it
  const { promotions: [real] } = await platformClient(page.request).call('studio.promotions.list', { params: projectOf(org, main), query: {} })
  await page.route('**/promotions?**', (route) => {
    const from = Number(new URL(route.request().url()).searchParams.get('before') ?? 0)
    const shown = Array.from({ length: 50 }, (_, at) => ({ ...real!, id: at + from === 0 ? real!.id : crypto.randomUUID() }))
    return route.fulfill({ json: StudioPromotionList.parse({ promotions: shown, total: 1_000, next: from + 50 < 1_000 ? String(from + 50) : null }) })
  })
  const opened: number[] = []
  for (let look = 0; look < 10; look += 1) {
    await page.goto(projectPath(org, main))
    await expect(page.getByRole('link', { name: en('studio.project.views.git'), exact: true })).toBeVisible()
    // the page before it is there: what is measured is the way to the history alone
    await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
    opened.push(await pressToShown(page, `a[href="${projectPath(org, main)}/git"]`, '[data-history="1000"] [data-promotion]', 50))
  }
  test.info().annotations.push({ type: 'the page with 1,000 entries, ms', description: opened.join(', ') })
  console.log(`bring-into: 200 files ${took.join(', ')} ms, 1,000 entries ${opened.join(', ')} ms`)
  if (await budgetCounts(page)) expect(opened.toSorted((a, b) => a - b)[8]!).toBeLessThan(1_000)
  await page.locator('[data-more-promotions]').click()
  await expect(page.locator('[data-promotion]')).toHaveCount(100)
  await page.setViewportSize({ width: 320, height: 900 })
  await expectNoSidewaysScroll(page, 'the history in 320 px')
  await expectAccessible(page)
})
