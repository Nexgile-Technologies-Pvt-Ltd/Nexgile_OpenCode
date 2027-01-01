/**
 * The walk over everything that looks for what is weak in the code (the epic SCN, #2300), on the local stack with real workspace containers, the fake GitHub and
 * scripted agents: our own search finds a hole in a small shop, the file of another scanner names the same one and stays one entry, an agent repairs it, a
 * person merges, and both look again. The list holds one entry from the first day to the last, and it is repaired.
 *
 * The parts by themselves are in cowork-{security,security-repair,searches,scanners,packages,public-code}.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { sarifOf, type MadeUp } from './support/code-findings.ts'
import { askedIn, ORDER_ID, ORDERS, ORDERS_CLOSED, PEOPLE_ORDER, searchAgents, setSearches, SHOP } from './support/code-searches.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.start_outside', '--allow-org', org.slug)
  await setSearches(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setSearches(page.request, org, false)
  await setFlag('cloud.start_outside', '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.${key}`, values)
const rows = (page: Page) => page.locator('[data-finding]')
const detail = (page: Page) => page.locator('[data-finding-detail]')
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const card = (page: Page) => page.locator('[data-search]')
const allOf = async (page: Page, org: TestOrg) =>
  (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { state: 'all' } })).items.map(({ title, state }) => `${state}: ${title}`)
async function open(page: Page, org: TestOrg, where: 'security' | 'searches', rest = ''): Promise<void> {
  await page.goto(`/o/${org.slug}/agents/${where}${rest}`)
  await expect(page.locator(`[data-${where}-page][data-ready]`)).toBeVisible()
}
/** For the closing comment: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}

const SCANNER = 'The scanner of the company'
/** What a scanner writes of the same line: its own words, and a few lines around it as they stand in the file. */
function asItSees(line: number): MadeUp {
  return { rule: 'js/sql-injection', title: 'Database query built from user-controlled sources', severity: 8.8, cwe: 89, path: ORDERS, line, code: SHOP[ORDERS]!.split('\n')[line - 1]! }
}
async function takeInFile(page: Page, repository: string, found: readonly MadeUp[]): Promise<void> {
  await page.locator('[data-take-in]').click()
  const choice = dialog(page).locator('[data-take-repository]')
  await expect(choice.locator('option', { hasText: repository })).toHaveCount(1)
  await choice.selectOption({ label: repository })
  await dialog(page).locator('[data-take-file]').setInputFiles({ name: 'found.sarif', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sarifOf(found, SCANNER))) })
  await save(page).click()
  await expect(dialog(page).locator('[data-taken]')).toBeVisible()
}

test('@slow two sources name the same hole once; an agent repairs it, a person merges, and both look again', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(480_000)
  allowFakeGithubFavicon(consoleGuard)
  await page.setViewportSize({ width: 1440, height: 900 })
  const agents = searchAgents({ files: { ...SHOP }, known: [ORDER_ID, PEOPLE_ORDER] })
  const repairs = (body: unknown): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    if (!report) return offeredToolName(body, /start_thread$/) ? { content: 'NO_REPLY' } : undefined
    const results = toolResultTexts(body)
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    const run = (command: string): FakeTurn => ({ toolCalls: [{ name: bash, arguments: { command } }] })
    switch (results.length) {
      case 0: return { toolCalls: [{ name: edit, arguments: { path: ORDERS, edits: [{ oldText: "where id = ' + wanted)", newText: "where id = $1', [wanted])" }] } }] }
      case 1: return run(`git add -A && git commit -m "Bind the number of the order" && ${SHOW_BRANCH}`)
      case 2: return run(landingPush(body))
      case 3: return run(`printf 'The number is bound now.\\n' | gh pr create --base main --head ${threadBranchIn(results)} --title 'Bind the number of the order' --body-file -`)
      case 4: return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The number is bound now.', did: `Changed ${ORDERS}.` } }] }
      default: return { content: 'Reported.' }
    }
  }
  const model = await scriptedModel((body) => (askedIn(body) ? agents.respond(body) : repairs(body)), { reply: 'Ready.' })
  await shareModel(org, model)
  const { installed: { repositories: [repository] } } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: { ...SHOP } })
  const name = repository!.fullName

  // our own search finds it
  await open(page, org, 'searches')
  await page.locator('[data-start-first]').click()
  await expect(dialog(page).locator('[data-estimate]')).toBeVisible()
  await save(page).click()
  await expect(card(page)).toHaveAttribute('data-search-status', 'completed', { timeout: 150_000 })
  const first = (await card(page).getAttribute('data-search'))!
  await shot(page, 'walk-1-search')
  await page.locator('[data-look-at-findings]').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(detail(page).getByRole('heading', { level: 2, name: ORDER_ID.title })).toBeVisible()
  await expect(rows(page)).toContainText(words('source.own_scan'))

  // the other scanner names the same line in its own words: one entry with both, and our words, because we say how somebody gets in
  await takeInFile(page, name, [asItSees(6)])
  await expect(dialog(page)).toContainText(words('take.nothingNew'))
  await dialog(page).locator('[data-close]').click()
  await expect(rows(page)).toHaveCount(1)
  for (const source of [words('source.own_scan'), SCANNER]) await expect(rows(page)).toContainText(source)
  await expect(detail(page).getByRole('heading', { level: 2, name: ORDER_ID.title })).toBeVisible()
  for (const line of [5, 6]) await expect(detail(page)).toContainText(`${ORDERS}:${line}`)
  await expectNoSeriousViolations(page)
  await shot(page, 'walk-2-both')

  // an agent repairs it, and nothing but the merge of a person makes it repaired
  await detail(page).locator('[data-step="repair"]').click()
  await save(page).click()
  await expect(rows(page)).toContainText(words('state.in_repair'))
  const pull = detail(page).locator('[data-repair-pull-request]')
  await expect(pull).toBeVisible({ timeout: 150_000 })
  const number = Number(await pull.getAttribute('data-repair-pull-request'))
  await expect(detail(page).locator('[data-repair]')).toHaveAttribute('data-repair', 'finished', { timeout: 60_000 })
  expect(await allOf(page, org)).toEqual([`in_repair: ${ORDER_ID.title}`])
  await shot(page, 'walk-3-pull-request')
  await fakeGithub.mergePullRequest(name, number)
  await expect.poll(() => allOf(page, org), { timeout: 60_000 }).toEqual([`repaired: ${ORDER_ID.title}`])

  // both look again: our search reads what changed, and the scanner has nothing to say
  Object.assign(agents.script.files, { [ORDERS]: ORDERS_CLOSED })
  await page.locator('[data-scan-now]').click()
  await expect(dialog(page).locator('input[value="changed"]')).toBeChecked()
  await expect(dialog(page).locator('[data-estimate]')).toBeVisible()
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page)).not.toHaveAttribute('data-search', first)
  await expect(card(page)).toHaveAttribute('data-search-status', 'completed', { timeout: 150_000 })
  await open(page, org, 'security')
  await takeInFile(page, name, [])
  await dialog(page).locator('[data-close]').click()
  expect(await allOf(page, org)).toEqual([`repaired: ${ORDER_ID.title}`])

  // the same on a phone
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, org, 'security', '?state=all')
  await expect(rows(page)).toHaveCount(1)
  await expectNoSidewaysScroll(page, 'the list on a phone')
  await shot(page, 'walk-4-phone')
  await rows(page).getByRole('link').click()
  await expect(detail(page)).toContainText(words('state.repaired'))
  await expectNoSidewaysScroll(page, 'a finding on a phone')
  await open(page, org, 'searches')
  await expectNoSidewaysScroll(page, 'the searches on a phone')
})
