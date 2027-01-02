/**
 * The searches for slow places, code that nobody uses, behaviour without a test, and barriers (SCN-5, docs/cloud/code-searches.md) on the local stack:
 *
 * - The whole way, with real workspace containers, the fake GitHub and scripted agents: each of the four once, the code graph of the repository, what the page then
 *   says of each, and a slow place that an agent repairs: the program that counts runs before and after in the workspace, and the number stands with the finding.
 * - Without a container: the five kinds side by side, what each asks before it begins, the settings of the one that always looks at everything, the code graph that is
 *   switched off, the views of the list with their own numbers, 1,000 entries, who only reads, a phone, and both themes.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { CODE_SEARCHES, type CodeSearchKind } from '@nexgile/platform-client'
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories, sarifOf, SQL, takeIn } from './support/code-findings.ts'
import { DISCOUNT, LINES_IN_LOOP, OLD_PRICE, PAY, QUALITY_SHOP, searchAgents, setSearches, SLOW, VOUCHER } from './support/code-searches.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel, shareModels } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAGS = ['cloud.bitbucket', 'cloud.start_outside'] as const
/** On for everybody; a test takes it away from its own organisation. */
const GRAPH_FLAG = 'cloud.code_graph'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  for (const flag of FLAGS) await setFlag(flag, '--allow-org', org.slug)
  await setSearches(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setSearches(page.request, org, false)
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.searches.${key}`, values)
const security = (key: string, values?: Record<string, string | number>) => en(`web.security.${key}`, values)
const kind = (page: Page, search: CodeSearchKind) => page.locator(`[data-kind="${search}"]`)
const card = (page: Page) => page.locator('[data-search]')
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const rows = (page: Page) => page.locator('[data-finding]')
const row = (page: Page, title: string) => rows(page).filter({ hasText: title })
const detail = (page: Page) => page.locator('[data-finding-detail]')
const view = (page: Page, area: string) => page.locator(`[data-chip="view-${area}"]`)
async function open(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(`/o/${org.slug}/agents/searches${rest}`)
  await expect(page.locator('[data-searches-page][data-ready]')).toBeVisible()
}
async function openList(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(`/o/${org.slug}/agents/security${rest}`)
  await listReady(page)
}
const listReady = (page: Page) => expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
/** What a program is told that starts a search, or null when it began. */
const startAnswer = (page: Page, org: TestOrg, repositoryId: string, search: CodeSearchKind) =>
  platformClient(page.request).call('codeSearches.start', { params: { orgId: org.id }, body: { repositoryId, search, scope: 'all', limitUsd: 5 } }, { idempotencyKey: randomUUID() }).then(() => null, (error: unknown) => error)
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
/** What our own search writes to a file for outside, and reads from there. */
const ourFile = (area: string, kinds: ReadonlyArray<{ kind: string; title: string; path: string; line: number; counted?: { value: number; unit: string; of: string | null } }>) => {
  const file = sarifOf(kinds.map(({ kind, title, path, line }) => ({ rule: `${area}/${kind}`, title, path, line })), 'Nexgile') as ReturnType<typeof sarifOf>
  file.runs[0]!.results.forEach((result, n) => Object.assign(result, { properties: { counted: kinds[n]!.counted } }))
  return file
}
/** Where the skill stands that the task of a repair names, as the list of skills says it. */
const skillPath = (body: unknown): string => /[^\s"'\\<>]*find-slow-places\/SKILL\.md/.exec(JSON.stringify(body))?.[0] ?? 'no such skill is offered'
const MODEL = { inputPrice: 0.5, cachedInputPrice: 0.05, outputPrice: 1.5 }

test('@slow each of the four finds its place, and a slow one is repaired with a number that proves it', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(900_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  await page.setViewportSize({ width: 1440, height: 900 })
  const agents = searchAgents({ files: { ...QUALITY_SHOP }, known: [LINES_IN_LOOP, DISCOUNT, PAY, VOUCHER, OLD_PRICE] })
  const tasks: string[] = []
  const read: string[] = []
  const COUNT = 'node tools/count-questions.js'
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    if (!report) return agents.respond(body) ?? (offeredToolName(body, /start_thread$/) ? { content: 'NO_REPLY' } : undefined)
    const said = toolResultTexts(body)
    const [edit, bash, measure] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!, offeredToolName(body, /(^|_)measure$/)!]
    if (said.length === 0) tasks.push(lastUserText(body))
    if (said.length === 1) read.push(said[0]!)
    const all = "  const lines = await db.query('select * from lines where order_id = any($1)', [orders.map((order) => order.id)])\n  for (const order of orders) order.lines = lines.filter((line) => line.order === order.id)"
    const before = QUALITY_SHOP[SLOW]!.split('\n').slice(5, 8).join('\n')
    switch (said.length) {
      // the task says to read this skill first
      case 0: return { toolCalls: [{ name: offeredToolName(body, /(^|_)read$/)!, arguments: { path: skillPath(body) } }] }
      case 1: return { toolCalls: [{ name: bash, arguments: { command: COUNT } }] }
      case 2: return { toolCalls: [{ name: measure, arguments: { finding: 1, moment: 'before', way: 'command', of: 'one page of 50 orders' } }] }
      case 3: return { toolCalls: [{ name: edit, arguments: { path: SLOW, edits: [{ oldText: before, newText: all }] } }] }
      case 4: return { toolCalls: [{ name: bash, arguments: { command: COUNT } }] }
      case 5: return { toolCalls: [{ name: measure, arguments: { finding: 1, moment: 'after', way: 'command', of: 'one page of 50 orders' } }] }
      case 6: return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "One question for all lines" && ${SHOW_BRANCH}` } }] }
      case 7: return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
      case 8: return { toolCalls: [{ name: bash, arguments: { command: `printf 'A page of 50 orders asked 51 times. It asks twice now.\\n' | gh pr create --base main --head ${threadBranchIn(said)} --title 'One question for all lines' --body-file -` } }] }
      case 9: return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'A page of orders asks the database twice.', did: `Changed ${SLOW}.` } }] }
      default: return { content: 'Reported.' }
    }
  }, { reply: 'Ready.' })
  await shareModels(org, scripted, { [scripted.model]: MODEL }, scripted.model)
  const { installed } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
  const repository = installed.repositories[0]!
  await fakeGithub.pushCommit(repository.fullName, QUALITY_SHOP, 'A made-up shop', { replace: true })

  // all four, one after the other: each has its own card, its own steps and its own place in the list
  await open(page, org, `?repository=${repository.id}`)
  for (const search of ['slow_places', 'missing_tests', 'barriers', 'unused_code'] as const) {
    await kind(page, search).locator('[data-start]').click()
    await expect(dialog(page).locator('[data-estimate]')).toBeVisible()
    await save(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(card(page)).toHaveAttribute('data-search-status', 'completed', { timeout: 240_000 })
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText(words(`kind.${{ slow_places: 'slowPlacesIn', missing_tests: 'missingTestsIn', barriers: 'barriersIn', unused_code: 'unusedCodeIn' }[search]}`, { repository: repository.fullName.split('/')[1]! }))
    await expect(card(page).locator('[data-stage]')).toHaveCount(search === 'unused_code' ? 3 : 5)
    await expect(card(page).locator('[data-stage]:not([data-state="done"])')).toHaveCount(0)
    await shot(page, `quality-${search}`)
  }
  await expect(kind(page, 'slow_places').locator('[data-found]')).toHaveText(words('found.worst', { number: 1, amount: `about 51 questions for one page of 50 orders` }))
  await expect(kind(page, 'unused_code').locator('[data-found]')).toHaveText(words('found.lines_other', { number: 1, lines: 3 }))
  await expect(kind(page, 'missing_tests').locator('[data-found]')).toHaveAttribute('data-found', '1')
  await expect(kind(page, 'barriers').locator('[data-found]')).toHaveText(words('found.files_one', { number: 2, files: 1 }))
  await inBothThemes(page)
  await shot(page, 'quality-all')
  expect([...new Set(agents.asked.map(({ search }) => search))].sort()).toEqual(['barriers', 'missing_tests', 'slow_places', 'unused_code'])
  // none of them could write or call an address
  expect(agents.results.join('\n')).not.toMatch(/Example Domain/)

  // each kind stands in its own view, and none in the one about security
  await openList(page, org)
  await expect(rows(page)).toHaveCount(0)
  for (const [area, titles] of [['speed', [LINES_IN_LOOP]], ['unused', [OLD_PRICE]], ['tests', [DISCOUNT]], ['accessibility', [PAY, VOUCHER]]] as const) {
    await view(page, area).click()
    await listReady(page)
    await expect(view(page, area)).toHaveAttribute('aria-pressed', 'true')
    await expect(rows(page)).toHaveCount(titles.length)
    for (const { title } of titles) await expect(row(page, title)).toBeVisible()
  }

  // an agent repairs the slow place, and the number comes from the program that counted
  await openList(page, org, '?area=speed')
  await expect(detail(page).locator('[data-amount="51"]')).toBeVisible()
  await detail(page).locator('[data-step="repair"]').click()
  await expect(dialog(page)).toContainText(security('repair.aboutMeasured'))
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  const pull = detail(page).locator('[data-repair-pull-request]')
  await expect(pull).toBeVisible({ timeout: 240_000 })
  await expect(detail(page).locator('[data-proof="better"]')).toContainText(security('proof.pair', { before: 51, after: '2 questions for one page of 50 orders' }), { timeout: 60_000 })
  await expect(detail(page).locator('[data-proof="better"]')).toContainText(COUNT)
  expect(tasks[0]).toContain(LINES_IN_LOOP.title)
  expect(read[0]).toContain('MEASURED 51 questions')
  expect(read[0]).toContain('A count is a proof, a time is not')
  await inBothThemes(page)
  await detail(page).locator('[data-proof="better"]').scrollIntoViewIfNeeded()
  await shot(page, 'quality-proof')
  const number = Number(await pull.getAttribute('data-repair-pull-request'))
  expect((await fakeGithub.pullRequestFiles(repository.fullName, number)).map(({ filename }) => filename)).toEqual([SLOW])
  await fakeGithub.mergePullRequest(repository.fullName, number)
  const state = async () => (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { area: 'speed', state: 'all' } })).items[0]!.state
  await expect.poll(state, { timeout: 60_000 }).toBe('repaired')
  await openList(page, org, '?area=speed&state=repaired')
  await expect(page.locator('[data-number="repaired"] [data-count]')).toHaveText('1')
})

test('five kinds side by side: what each asks, what is planned, and the one that needs the code graph', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shareModel(org, fakeModel)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  await fakeGithub.pushCommit(repository!.fullName, QUALITY_SHOP, 'A made-up shop', { replace: true })
  await setFlag(GRAPH_FLAG, '--deny-org', org.slug)
  const notReady = async () => (await platformClient(page.request).call('codeSearches.of', { params: { orgId: org.id, repositoryId: repository!.id } })).searches[2]!.notReady
  await expect.poll(notReady, { timeout: 30_000 }).not.toBeNull()
  await open(page, org, `?repository=${repository!.id}`)
  await expect(page.locator('[data-kind]')).toHaveCount(CODE_SEARCHES.length)

  // without the graph one of them cannot begin, and the page says why; also when somebody asks without the page
  const unused = kind(page, 'unused_code')
  await expect(unused.locator('[data-not-ready="no_code_graph"]')).toHaveText(words('notReady.noCodeGraph'))
  await expect(unused.locator('[data-start]')).toBeDisabled()
  await expect(unused.getByRole('switch')).toBeDisabled()
  await expect(kind(page, 'slow_places').locator('[data-start]')).toBeEnabled()
  expect(await startAnswer(page, org, repository!.id, 'unused_code')).toMatchObject({ code: 'conflict', details: { reason: 'no_code_graph' } })
  await setFlag(GRAPH_FLAG, '--remove-deny-org', org.slug)
  await expect.poll(notReady, { timeout: 30_000 }).toBeNull()
  await page.reload()
  await expect(unused.locator('[data-start]')).toBeEnabled()

  // each says what it looks for and what it will probably cost
  for (const [search, about] of [['slow_places', 'aboutSlowPlaces'], ['missing_tests', 'aboutMissingTests'], ['barriers', 'aboutBarriers'], ['unused_code', 'aboutUnusedCode']] as const) {
    await kind(page, search).locator('[data-start]').click()
    await expect(dialog(page)).toContainText(words(`start.${about}`))
    await expect(dialog(page).locator('[data-estimate]')).toBeVisible()
    // the one that lists all of the default branch lets nobody choose
    await expect(dialog(page).locator('[name="scope"], [data-start-branch]')).toHaveCount(search === 'unused_code' ? 0 : 3)
    if (search === 'unused_code') await expect(dialog(page).locator('[data-estimate]')).toContainText('The code graph looks through')
    await inBothThemes(page)
    await shot(page, `quality-start-${search}`)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  }

  // its switch plans the night alone, and its settings know no version
  await unused.getByRole('switch').click()
  await expect(unused).toContainText(words('planned.nightAll'))
  await expect(unused.locator('[data-next-at]')).toBeVisible()
  await unused.locator('[data-search-settings]').click()
  await expect(dialog(page).getByRole('switch')).toHaveCount(2)
  await expect(dialog(page).getByText(words('settings.notesHintUnused'))).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'quality-settings-unused')
  await dialog(page).locator('[data-notes]').fill('Another company uses the pages under /partner.')
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await kind(page, 'slow_places').getByRole('switch').click()
  await expect(kind(page, 'slow_places')).toContainText(words('planned.month'))
  const { searches } = await platformClient(page.request).call('codeSearches.of', { params: { orgId: org.id, repositoryId: repository!.id } })
  expect(searches.map(({ search, settings }) => [search, settings.atNight, settings.eachMonth, settings.notes])).toEqual([
    ['weaknesses', false, false, ''], ['slow_places', true, true, ''], ['unused_code', true, false, 'Another company uses the pages under /partner.'], ['missing_tests', false, false, ''], ['barriers', false, false, ''],
  ])
  await shot(page, 'quality-planned')

  // a link asks for one kind, and a word that nobody knows for the first
  await open(page, org, `?repository=${repository!.id}&start=barriers`)
  await expect(dialog(page)).toContainText(words('start.aboutBarriers'))
  await expect(page).not.toHaveURL(/start=/)
  await open(page, org, `?repository=${repository!.id}&start=everything`)
  await expect(dialog(page)).toContainText(words('start.aboutWeaknesses'))
})

test('each view has its own numbers, and what is slow is no weakness', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 40[03]/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids: [web, other] } = await connectRepositories(page.request, org, ['web', 'order-service'])
  await takeIn(page.request, org, web!, sarifOf([SQL]))
  await openList(page, org)
  // nothing but security: there is nothing to choose
  await expect(page.locator('[data-views]')).toHaveCount(0)
  await openList(page, org, '?area=tests')
  await expect(page.locator('[data-findings-never="tests"]')).toContainText(security('never.ofView'))
  await expect(page.locator('[data-take-in]')).toBeVisible()
  await inBothThemes(page)
  await shot(page, 'quality-view-nothing')

  await takeIn(page.request, org, web!, ourFile('speed', [
    { kind: 'query_in_loop', title: 'Each order asks for its lines', path: 'src/orders.ts', line: 7, counted: { value: 214, unit: 'questions', of: 'one page of 50 orders' } },
    { kind: 'large_answer', title: 'All columns of all pictures', path: 'src/pictures.ts', line: 3, counted: { value: 900, unit: 'kilobytes', of: null } },
  ]))
  await takeIn(page.request, org, other!, ourFile('accessibility', [{ kind: 'no_name', title: '<b>A button</b> without a name \u202Eevil', path: 'web/cart.html', line: 8 }]))
  await openList(page, org)
  await expect(rows(page)).toHaveCount(1)
  await expect(page.locator('[data-number="open"] [data-count]')).toHaveText('1')
  await expect(view(page, 'speed')).toContainText('2')
  await view(page, 'speed').click()
  await expect(page).toHaveURL(/area=speed/)
  await listReady(page)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(words('kind.slowPlaces'))
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('[data-number="open"] [data-count]')).toHaveText('2')
  await expect(row(page, 'Each order asks')).toContainText('about 214 questions for one page of 50 orders')
  await inBothThemes(page)
  await shot(page, 'quality-view-speed')
  // the numbers lead to the list of the same view
  await page.locator('[data-number="open"]').getByRole('link').click()
  await expect(page).toHaveURL(/area=speed/)
  // a search in it, and a link that names only the finding
  await page.locator('[data-find]').fill('pictures')
  await expect(rows(page)).toHaveCount(1)
  const { items } = await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { area: 'accessibility' } })
  await page.goto(`/o/${org.slug}/agents/security/${items[0]!.id}`)
  await expect(page).toHaveURL(/area=accessibility/)
  await expect(detail(page)).toContainText('<b>A button</b> without a name')
  await expect(rows(page)).toHaveCount(1)
  await page.goBack()
  await expect(page).toHaveURL(/area=speed/)

  // Scan now asks for the search that fills this view
  await listReady(page)
  await page.locator('[data-scan-now]').click()
  await expect(page.locator('[data-searches-page][data-ready]')).toBeVisible()

  // several of one kind go into small pull requests, and the page says so before it starts
  await openList(page, org, '?area=speed')
  for (const title of ['Each order asks', 'All columns']) await row(page, title).getByRole('checkbox').check()
  await page.locator('[data-chosen-step="repair"]').click()
  await expect(dialog(page)).toContainText(security('repair.aboutManyMeasured_one'))
  await page.keyboard.press('Escape')

  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', `/o/${org.slug}/agents/security?area=speed`)
  await listReady(page)
  await expect(rows(page)).toHaveCount(2)
  await expect(page.locator('[data-step], [data-repair-row], [data-chosen-step], [data-scan-now]')).toHaveCount(0)
  expect(await startAnswer(page, org, web!, 'slow_places')).toMatchObject({ code: 'forbidden' })
})

test('@speed a thousand of them, on a phone and with the keyboard', async ({ page, org }) => {
  const { ids: [web] } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, web!, ourFile('unused', Array.from({ length: 1_000 }, (_, n) => ({ kind: 'unused_code', title: `Nobody uses made-up piece ${n + 1}`, path: `src/part-${n % 37}/file-${n}.ts`, line: n + 1, counted: { value: n + 1, unit: 'lines', of: null } }))))
  await page.setViewportSize({ width: 1440, height: 900 })
  await openList(page, org, '?area=unused')
  const times: number[] = []
  for (let n = 0; n < 5; n++) {
    await openList(page, org)
    const from = Date.now()
    await view(page, 'unused').click()
    await expect(rows(page).first()).toBeVisible()
    await listReady(page)
    times.push(Date.now() - from)
  }
  test.info().annotations.push({ type: 'view of 1,000', description: times.join(', ') })
  if (await budgetCounts(page)) expect(times.sort((a, b) => a - b)[2]).toBeLessThan(1_500)
  await expect(page.locator('[data-found="1000"]')).toBeVisible()
  // each word counts for itself, in the name and in the path: piece 777, and the one after it, which lies in file-777.ts
  await page.locator('[data-find]').fill('piece 777')
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-find]').fill('piece 777 file-776')
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('made-up piece 777')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await openList(page, org, '?area=unused')
    await expectNoSidewaysScroll(page, `the view of unused code at ${width} px`)
  }
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, 'quality-phone')
  await view(page, 'unused').focus()
  await page.keyboard.press('Shift+Tab')
  await expect(view(page, 'security')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(/area=/)
  await open(page, org, `?repository=${web}`)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `five kinds of search at ${width} px`)
  }
  await expectNoSeriousViolations(page)
  await expect(page.locator('[data-kind]')).toHaveCount(5)
  await shot(page, 'quality-phone-searches')
})
