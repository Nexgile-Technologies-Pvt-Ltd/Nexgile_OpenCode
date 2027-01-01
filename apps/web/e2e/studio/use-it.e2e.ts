/**
 * "Use it from a program" in Studio (TLK-3, docs/agents/ready-code.md#in-studio) on the local stack, with the switch `studio.gaps.opn` and made-up Runtimes that
 * sign their requests as the real one does:
 *
 * - The whole way: from the picture of a workflow to the example for the area in which it works, its copy, another way and another language, own values, the
 *   settings, and the same page of the Console, where the key is made. With axe in both themes, at every width, and once more with the keyboard alone.
 * - An agent with which people talk and one with which nobody talks, from the editor, its form and the list of the agents.
 * - A version that works nowhere yet, a Runtime that does not say its address, one that has nothing for programs, and a release without this workflow.
 * - Slow answers, an error and a lost line; names of any kind; a package with mistakes; who may see it; how fast it is; and with the switch off nothing of it.
 *
 * Each example runs against a real Runtime in `bun run test:ready-code`; where a package works is tested in apps/platform-api/src/studio/programs/__tests__.
 */
import { readFile } from 'node:fs/promises'
import type { APIRequestContext, Page } from '@playwright/test'
import type { StudioLinkAreaNow } from '@nexgile/agent-spec/studio-link'
import { savedAt } from '../support/downloads.ts'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { Hands } from './support/hands.ts'
import { example, makeProject, type TextFile, workflow } from './support/projects.ts'
import { agentFile, registryPath } from './support/registry.ts'
import { publishedRelease, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'opn', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['opn', 'lib'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const CONSOLE = 'https://agents.acme.test/console'
type Active = { package: string; version: string; digest: string }
class Program extends MadeUpRuntime {
  async now(areas: ReadonlyArray<Partial<StudioLinkAreaNow> & { id: string }>, console: string | null = CONSOLE): Promise<void> {
    const { status, body } = await this.send('POST', '/now', JSON.stringify({ keepsBack: [], ...(console && { console }), areas: areas.map((area) => ({ waiting: null, budget: null, ...area })) }))
    expect(status, JSON.stringify(body)).toBeLessThan(300)
  }
}
async function connect(request: APIRequestContext, org: StudioOrg, name: string, areas: ReadonlyArray<{ id: string; active?: Active[]; isTest?: boolean }>): Promise<Program> {
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const program = new Program({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  expect((await program.pair(pairing.code)).status).toBe(200)
  program.areas = areas.map(({ id, active = [], isTest = false }) => ({ id, isTest, open: 0, active, models: [] }))
  await program.news()
  return program
}
/** Two areas of one Runtime. Programs may ask for the workflow in the first one. */
async function atWork(request: APIRequestContext, org: StudioOrg, release: Active): Promise<Program> {
  const active = [{ package: release.package, version: release.version, digest: release.digest }]
  const program = await connect(request, org, 'Berlin', [{ id: 'finance-test', active, isTest: true }, { id: 'finance', active }])
  await program.now([
    { id: 'finance', programs: { has: ['chat', 'files', 'a2a'], open: [{ kind: 'workflow', package: release.package, name: 'refund', address: 'give-back' }] } },
    { id: 'finance-test', programs: { has: ['chat'], open: [] } },
  ])
  return program
}

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const pathOf = (org: StudioOrg, project: { id: string }, what: string, query = '') => `/o/${org.slug}/studio/projects/${project.id}/program/${what}${query}`
const picture = (org: StudioOrg, project: { id: string }, query = '') => `/o/${org.slug}/studio/projects/${project.id}/picture${query}`
const ready = (page: Page) => page.locator('[data-studio-use-it][data-ready]')
const code = (page: Page) => page.locator('[data-use-it-code]')
const shown = (page: Page, what: string) => page.locator(`[data-use-it-example="${what}"]`)
const way = (page: Page, name: string) => page.locator(`[data-use-it-way="${name}"]`)
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const link = (page: Page, what: string) => page.locator(`[data-use-it="${what}"]`)
// the button says "Copied." first where the browser lets a page write to the clipboard without a question, as Safari does
const copy = (page: Page) => page.getByRole('button', { name: /^(Copied\. )?Copy the example in / })
async function open(page: Page, org: StudioOrg, project: { id: string }, what: string, query = ''): Promise<void> {
  await page.goto(pathOf(org, project, what, query))
  await expect(ready(page)).toBeVisible()
}
const tooSmall = (page: Page) =>
  page.locator('[data-studio-use-it]').locator('a:visible, button:visible, input:visible, select:visible').evaluateAll((all) => all.flatMap((one) => {
    const { width, height } = (one.closest('label') ?? one).getBoundingClientRect()
    return width < 24 || height < 24 ? [`${one.textContent} ${Math.round(width)}x${Math.round(height)}`] : []
  }))
const AT_WORK = { output: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] }, budget: { money: { amount: '0.20', currency: 'EUR' } }, max_model_calls: 5 }
/** A project with an agent with which people talk, one that works in two workflows, and one that does nothing. */
const talks = (): TextFile[] => [
  ...example('helpdesk'), agentFile('sorter', 'Sorter', AT_WORK), agentFile('idle', 'Idle', AT_WORK), agentFile('half-done', 'Half done'),
  ...(['sort-letters', 'sort-parcels'] as const).map((id) => workflow(id, id === 'sort-letters' ? 'Sort letters' : 'Sort parcels', {
    input: { type: 'object', properties: { words: { type: 'string' } }, required: ['words'] }, time_zone: 'Europe/Berlin', deadline: '1d', case: { key: '${input.words}', keep: '30d' }, triggers: [{ id: 'by-program', kind: 'api' }],
    steps: [{ id: 'sort', title: 'Sort', kind: 'agent', agent: 'sorter', with: { words: '${input.words}' } }],
  })),
]

test('from the picture of a workflow to code that somebody copies, for the area in which it works', async ({ page, org, addMember, browserName, context }) => {
  test.slow()
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  const { project, release } = await publishedRelease(page, org, addMember)
  await atWork(page.request, org, release)
  await page.goto(picture(org, project))
  await link(page, 'workflow/refund').click()
  await expect(page).toHaveURL(`${stack.web}${pathOf(org, project, 'workflow/refund')}`)
  await expect(ready(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.useIt.title') })).toBeFocused()

  // the area with real work comes first
  const where = page.getByLabel(en('studio.useIt.where'), { exact: true })
  await expect(where.locator('option')).toHaveText(['Berlin, area finance, version 1.0.0', 'Berlin, area finance-test for tests, version 1.0.0', /^Not at work yet: change \d+/])
  await expect(where.locator('option:checked')).toHaveText('Berlin, area finance, version 1.0.0')
  await expect(shown(page, 'stream curl')).toBeVisible()
  await expect(code(page)).toContainText(`${CONSOLE}/api/v1/areas/finance/`)
  await expect(page.locator('[data-use-it-made-up], [data-use-it-expected]')).toHaveCount(0)

  // each way and each language is another example, and the address of the page says which
  await tab(page, 'Python').click()
  await way(page, 'wait').click()
  await expect(shown(page, 'wait python')).toBeVisible()
  await expect(page).toHaveURL(/[?&]way=wait/)
  await expect(page).toHaveURL(/[?&]in=python/)
  await expect(code(page)).toContainText('refund')
  if (browserName === 'chromium') {
    await copy(page).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await code(page).textContent())!.trimEnd())
  }
  await page.reload()
  await expect(shown(page, 'wait python')).toBeVisible()

  // over A2A it is at the address that somebody gave it
  await way(page, 'a2a').click()
  await expect(code(page)).toContainText('area.agent("give-back")')
  await tab(page, 'cURL').click()
  await expect(code(page)).toContainText(`${CONSOLE}/a2a/finance/give-back`)
  await tab(page, 'Python').click()

  // what somebody types stands in the example
  await way(page, 'wait').click()
  await page.locator('[data-use-it-own]').click()
  const own = page.getByRole('region', { name: en('studio.useIt.own') })
  const field = own.getByRole('textbox').first()
  await field.fill('Kim’s "own" words\\n $HOME')
  await expect(code(page)).toContainText('own')
  await page.locator('[data-use-it-own]').click()

  // the key and the try are in the Console of this Runtime, with the same choice
  const console = page.locator('[data-use-it-console]')
  const href = new URL((await console.getAttribute('href'))!)
  expect(href.origin).toBe(new URL(CONSOLE).origin)
  expect([href.pathname, href.searchParams.get('way'), href.searchParams.get('in')]).toEqual([`/console/areas/finance/starts/${release.package}.refund/code`, 'wait', 'python'])
  expect(await console.getAttribute('target')).toBe('_blank')
  await expect(page.locator('[data-use-it-key]')).toContainText('start “')

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: en('studio.useIt.settings.save'), exact: true }).click()])
  const settings = JSON.parse(await readFile(await savedAt(file), 'utf8'))
  expect(file.suggestedFilename()).toBe('refund.json')
  expect(JSON.stringify(settings)).toContain(`${CONSOLE}/a2a/finance/give-back`)
  expect(JSON.stringify(settings)).not.toMatch(/nxa_|ngp_/)

  // the other area has no A2A, and this workflow takes no file
  await where.selectOption({ index: 1 })
  await expect(page).toHaveURL(/[?&]at=[0-9a-f-]+\.finance-test/)
  await expect(ready(page)).toBeVisible()
  await way(page, 'a2a').click()
  await expect(shown(page, 'a2a_off')).toContainText(en('studio.useIt.cannot.a2aOff'))
  await way(page, 'file').click()
  await expect(shown(page, 'takes_no_file')).toContainText(en('studio.useIt.cannot.takesNoFile'))
  await page.goBack()
  await expect(page.locator('[data-workflow-canvas="refund"]')).toBeVisible()
})

test('it looks right in both themes and at every width', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await atWork(page.request, org, release)
  await open(page, org, project, 'workflow/refund', '?way=wait&in=python')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await shot(page, `use-it-${colorScheme}`)
  }
  await page.locator('[data-use-it-own]').click()
  for (const width of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `Use it from a program at ${width} px`)
    await expectNoSeriousViolations(page)
    expect(await tooSmall(page)).toEqual([])
    await shot(page, `use-it-${width}`)
  }
  await page.goto(picture(org, project))
  await expect(link(page, 'workflow/refund')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the picture at 320 px')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'use-it-link')
})

test('the whole way with the keyboard alone', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await atWork(page.request, org, release)
  const hands = new Hands(page, false)
  await page.goto(picture(org, project))
  await hands.press(link(page, 'workflow/refund'))
  await expect(ready(page)).toBeVisible()
  await hands.reach(way(page, 'stream'))
  await page.keyboard.press('ArrowRight')
  await expect(way(page, 'wait')).toBeFocused()
  await expect(shown(page, 'wait curl')).toBeVisible()
  await hands.reach(tab(page, 'cURL'))
  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'Python')).toBeFocused()
  await expect(shown(page, 'wait python')).toBeVisible()
  await hands.press(copy(page))
  await expect(copy(page)).toBeFocused()
  await hands.press(page.locator('[data-use-it-own]'))
  await expect(page.locator('[data-use-it-own]')).toBeFocused()
  await hands.reach(page.locator('[data-use-it-console]'))
})

test('agents: from their form, from the editor and from the list, one that people talk with and one that works in workflows', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', talks())
  await page.goto(picture(org, project))
  await expect(link(page, 'workflow/sort-letters')).toBeVisible()
  await page.locator('[data-parts-open]').click()
  await page.locator('[data-parts-of="agents"]').getByRole('button', { name: /^Refunds/ }).click()
  await page.locator('[data-thing="agents/refunds"]').locator('[data-use-it="agent/refunds"]').click()
  await expect(page).toHaveURL(`${stack.web}${pathOf(org, project, 'agent/refunds')}`)
  // nobody has said an address: the usual one stands there, and both what is made up and who opens it are said
  await expect(shown(page, 'stream curl')).toBeVisible()
  await expect(code(page)).toContainText('https://agents.example.com/a2a/finance/refunds')
  await expect(page.locator('[data-use-it-made-up]')).toBeVisible()
  await expect(page.locator('[data-use-it-expected]')).toBeVisible()
  await expect(page.locator('[data-use-it-console]')).toHaveCount(0)
  await expect(page.locator('[data-use-it-no-console]')).toBeVisible()

  // with which nobody talks: the workflows in which it works
  await open(page, org, project, 'agent/sorter')
  await expect(page.getByText(en('studio.useIt.noChat'))).toBeVisible()
  const choice = page.getByLabel(en('studio.useIt.workflow'), { exact: true })
  await expect(choice.locator('option')).toHaveText(['Sort letters', 'Sort parcels'])
  await expect(code(page)).toContainText('sort-letters')
  await choice.selectOption({ label: 'Sort parcels' })
  await expect(code(page)).toContainText('sort-parcels')
  await expect(page).toHaveURL(/[?&]workflow=sort-parcels/)
  await open(page, org, project, 'agent/idle')
  await expect(shown(page, 'no_chat')).toContainText(en('studio.useIt.cannot.noChat'))
  // somebody is still writing it
  await page.goto(pathOf(org, project, 'agent/half-done'))
  await expect(page.getByText(en('studio.useIt.broken'))).toBeVisible()

  await setGaps(page.request, org, 'lib', true)
  await page.goto(`${registryPath(org)}/${project.id}/refunds`)
  await link(page, 'agent/refunds').click()
  await expect(page).toHaveURL(`${stack.web}${pathOf(org, project, 'agent/refunds')}`)
})

test('a project in which people only talk leads there from its first page', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', example('helpdesk'))
  await page.goto(picture(org, project))
  await link(page, 'agent/refunds').click()
  await expect(shown(page, 'stream curl')).toBeVisible()
})

test('a version that works nowhere yet, and a Runtime that keeps its address to itself', async ({ page, org, addMember }) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await open(page, org, project, 'workflow/refund', '?in=typescript')
  await expect(page.locator('[data-use-it-newest]')).toBeVisible()
  await expect(code(page)).toContainText('https://agents.example.com')
  const address = page.getByLabel(en('studio.useIt.address'), { exact: true })
  for (const wrong of ['agents.acme.test', 'javascript:alert(1)', 'https://kim:secret@acme.test', 'https://acme.test/?a=1']) {
    await address.fill(wrong)
    await expect(page.getByText(en('studio.useIt.address.wrong'))).toBeVisible()
    await expect(code(page)).toContainText('https://agents.example.com')
  }
  await address.fill('https://agents.globex.test/')
  await page.getByLabel(en('studio.useIt.area'), { exact: true }).fill('support')
  await expect(page.getByText(en('studio.useIt.address.wrong'))).toHaveCount(0)
  await expect(code(page)).toContainText('https://agents.globex.test')
  await expect(code(page)).toContainText('support')
  await expect(page.locator('[data-use-it-made-up]')).toHaveCount(0)
  // what was typed stays out of the address, so a link tells nobody
  expect(page.url()).not.toContain('globex.test')

  const program = await atWork(page.request, org, release)
  await program.now([{ id: 'finance' }, { id: 'finance-test' }], null)
  await page.reload()
  await expect(page.locator('[data-use-it-where$=".finance"]')).toBeVisible()
  await expect(page.getByText(en('studio.useIt.address.why'))).toBeVisible()
  await expect(page.getByLabel(en('studio.useIt.area'), { exact: true })).toHaveCount(0)
  await expect(page.locator('[data-use-it-console]')).toHaveCount(0)

  // now it says where it is, and that programs can use nothing there
  await program.now([{ id: 'finance' }, { id: 'finance-test' }])
  await page.reload()
  await expect(page.getByText(en('studio.useIt.where.noPart'))).toBeVisible()
  await expect(code(page)).toContainText(CONSOLE)

  // the example of an area is of the release that works there, whatever somebody has changed since
  await save(page.request, org, project, (files) => [...files.filter(({ path }) => path !== 'workflows/refund.yaml'), ...files.filter(({ path }) => path === 'workflows/refund.yaml').map(({ content }) => ({ path: 'workflows/refund.yaml', content: content.replace(/^title: .*$/m, 'title: "Give <b>back</b> right now"') })), workflow('brand-new', 'Brand new', { triggers: [{ id: 'by-program', kind: 'api' }], input: { type: 'object', properties: {} }, steps: [] })])
  await page.reload()
  await expect(ready(page)).not.toContainText('right now')
  await page.getByLabel(en('studio.useIt.where'), { exact: true }).selectOption('newest')
  await expect(ready(page)).toContainText('Give <b>back</b>')
  await page.goto(pathOf(org, project, 'workflow/brand-new'))
  await expect(page.getByText(en('studio.useIt.goneThere'))).toBeVisible()
  await page.goto(pathOf(org, project, 'workflow/not-there', '?at=newest'))
  await expect(page.getByText(en('studio.useIt.goneHere'))).toBeVisible()
})

test('answers that take five seconds, an error, a lost line, and a package with mistakes', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 50\d|ERR_FAILED|ERR_INTERNET/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const PLACES = /\/studio\/projects\/[^/]+\/places$/
  await page.route(PLACES, async (route) => {
    await new Promise((done) => setTimeout(done, 5_000))
    await route.continue().catch(() => {})
  })
  await page.goto(pathOf(org, project, 'workflow/refund'))
  await expect(page.getByText(en('studio.useIt.loading'))).toBeVisible()
  await expect(ready(page)).toBeVisible({ timeout: 15_000 })
  await page.unroute(PLACES)

  for (const [fail, name] of [[(route: import('@playwright/test').Route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }), 'an error'], [(route: import('@playwright/test').Route) => route.abort(), 'a lost line']] as const) {
    await page.route(PLACES, fail)
    await page.goto(pathOf(org, project, 'workflow/refund'))
    const again = page.locator('[data-studio-use-it]').getByRole('button', { name: en('common.retry'), exact: true })
    await expect(again, name).toBeVisible({ timeout: 30_000 })
    await expect(ready(page)).toHaveCount(0)
    await page.unroute(PLACES)
    await again.click()
    await expect(ready(page)).toBeVisible()
  }

  const broken = await makeProject(page.request, org, 'Broken', example('refund').map((file) => (file.path === 'agent-package.yaml' ? { ...file, content: 'format: [' } : file))).catch(() => null)
  if (broken) {
    await page.goto(pathOf(org, broken, 'workflow/refund'))
    await expect(page.getByText(en('studio.useIt.broken'))).toBeVisible()
  }
})

test('who may see it: a Viewer reads the code, another organisation finds nothing, and a made-up address leads nowhere', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 40[34]/)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await addMember(org, 'viewer@acme.test', 'viewer')
  const viewer = await browser.newContext()
  const theirs = await viewer.newPage()
  await signInAs(theirs, 'viewer@acme.test', picture(org, project), { fresh: true })
  await link(theirs, 'workflow/refund').click()
  await expect(shown(theirs, 'stream curl')).toBeVisible()
  await viewer.close()

  const stranger = await browser.newContext()
  const other = await stranger.newPage()
  await signInAs(other, 'owner@globex.test', '/', { fresh: true })
  await other.goto(pathOf(org, project, 'workflow/refund'))
  await expect(other.locator('[data-studio-use-it]')).toHaveCount(0)
  await expect(other.getByText('Refund a customer')).toHaveCount(0)
  await stranger.close()

  for (const wrong of ['workflow/Refund', 'skill/refund', 'workflow', 'workflow/refund/more']) {
    await page.goto(pathOf(org, project, wrong))
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('[data-studio-use-it]'), wrong).toHaveCount(0)
  }
})

test('@speed from the press to the code', async ({ page, org, addMember }, testInfo) => {
  test.slow()
  const { project, release } = await publishedRelease(page, org, addMember)
  await atWork(page.request, org, release)
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await page.goto(picture(org, project))
    await link(page, 'workflow/refund').waitFor()
    took.push(await link(page, 'workflow/refund').evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelector('[data-studio-use-it][data-ready] [data-use-it-code]') ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  const p95 = percentile(took, 0.95)
  console.log(`Use it from a program: from the press to the code p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
  testInfo.annotations.push({ type: 'measured', description: `open p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('with the switch off neither a link nor the page shows', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  const project = await makeProject(page.request, org, 'Help desk', talks())
  await setGaps(page.request, org, 'opn', false)
  await setGaps(page.request, org, 'lib', true)
  for (const path of [picture(org, project), `${registryPath(org)}/${project.id}/refunds`]) {
    await page.goto(path)
    await expect(page.locator('[data-workflow-canvas], [data-studio-agent][data-ready]')).toBeVisible()
    await expect(page.locator('[data-use-it]')).toHaveCount(0)
  }
  await page.goto(pathOf(org, project, 'workflow/sort-letters'))
  await expect(page.locator('[data-feature-flag="studio.gaps.opn"]')).toBeVisible()
  await expect(page.locator('[data-studio-use-it]')).toHaveCount(0)
})
