/**
 * An agent repairs security findings (SCN-1, docs/cloud/security-findings.md) on the local stack:
 *
 * - The whole way, with a real workspace container, the fake GitHub and a scripted model: the button, what the agent should know, its thread, the pull
 *   request into the branch, and the merge that makes the finding repaired. The next agent finds that nothing is wrong, and its finding is open again.
 * - One thread for many findings of a repository and one more for another repository; what is closed is left out; the button in each row.
 * - Who gets no button: a Viewer, and everybody while `cloud.start_outside` is off. It is refused in words when it goes off after the page was read.
 *
 * The second and third need no container: a thread that waits for its workspace is a repair already.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories, COOKIE, LENGTH, sarifOf, setFindings, SQL, takeIn, type MadeUp } from './support/code-findings.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { gate, landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAGS = ['cloud.start_outside', 'cloud.bitbucket'] as const

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  for (const flag of FLAGS) await setFlag(flag, '--allow-org', org.slug)
  await setFindings(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.${key}`, values)
const row = (page: Page, title: string) => page.locator('[data-finding]').filter({ hasText: title })
const detail = (page: Page) => page.locator('[data-finding-detail]')
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).locator('[data-save]')
const said = (page: Page) => page.locator('[data-said]')
const repairs = (page: Page) => detail(page).locator('[data-repair]')
async function open(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(`/o/${org.slug}/agents/security${rest}`)
  await expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` })
}
const findingsOf = async (page: Page, org: TestOrg, query: string) => (await platformClient(page.request).call('security.findings.list', { params: { orgId: org.id }, query: { query, state: 'all' } })).items

const PATH = 'src/greet.ts'
const BEFORE = 'return `Hello, ${name}!`'
const AFTER = "return `Hello, ${name.replaceAll('<', '&lt;')}!`"
const NAME: MadeUp = { rule: 'html-from-outside', title: 'A name is put into the page as it is', severity: 8.8, cwe: 79, path: PATH, line: 3, code: `  ${BEFORE}`, why: 'Whoever chooses the name chooses what the page does.' }
const NOTE = 'Names with a sign like < in them are real. Keep them readable.'

test('@slow an agent repairs a finding, from the button to the merge of its pull request', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  const tasks: string[] = []
  const mayPush = gate()
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    if (!report) return offeredToolName(body, /start_thread$/) ? { content: 'NO_REPLY' } : undefined
    const results = toolResultTexts(body)
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    if (results.length === 0) tasks.push(lastUserText(body))
    if (tasks.length > 1) return results.length === 0 ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'It does not hold: nobody but us gives a name.', did: 'Changed nothing.' } }] } : { content: 'Reported.' }
    switch (results.length) {
      case 0: return { toolCalls: [{ name: edit, arguments: { path: PATH, edits: [{ oldText: BEFORE, newText: AFTER }] } }] }
      case 1: return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "Names are written, not run" && ${SHOW_BRANCH}` } }] }
      case 2: return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }], holdUntil: mayPush.promise }
      case 3: return { toolCalls: [{ name: bash, arguments: { command: `printf 'A name could bring its own page. It is written as it is now.\\n' | gh pr create --base main --head ${threadBranchIn(results)} --title 'Names are written, not run' --body-file -` } }] }
      case 4: return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'A name can no longer bring its own page.', did: `Changed ${PATH}.` } }] }
      default: return { content: 'Reported.' }
    }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { installed, workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
  const repository = installed.repositories[0]!
  await takeIn(page.request, org, repository.id, sarifOf([NAME, { ...LENGTH, path: PATH, line: 2 }]))

  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org)
  await expect(detail(page).getByRole('heading', { level: 2, name: NAME.title })).toBeVisible()
  await detail(page).locator('[data-step="repair"]').click()
  await expect(dialog(page)).toContainText(words('repair.about'))
  await dialog(page).locator('[data-repair-note]').fill(NOTE)
  await expectNoSeriousViolations(page)
  await shot(page, 'repair-dialog')
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText(words('repair.done_one', { number: 1 }))
  await expect(row(page, NAME.title)).toContainText(words('state.in_repair'))
  await expect(repairs(page)).toHaveAttribute('data-repair', 'working', { timeout: 90_000 })
  await expect(detail(page).locator('[data-step="repair"]')).toHaveCount(0)

  // the thread of a workspace of theirs, which knows what was found and what the person said, each in its place
  const link = detail(page).locator('[data-repair-thread]')
  await expect(link).toHaveAttribute('href', new RegExp(`/agents/w/${workspace.id}[/?]`))
  await expect.poll(() => tasks.length, { timeout: 60_000 }).toBe(1)
  const [task] = tasks
  const context = task!.slice(task!.indexOf('<outside_context'), task!.lastIndexOf('</outside_context'))
  expect(context).toContain(NAME.title)
  expect(context).toContain(`${PATH}, line 3`)
  expect(context).toContain(BEFORE)
  expect(task!.replace(context, '')).not.toContain(NAME.title)
  expect(task!.replace(context, '')).toContain(NOTE)
  await shot(page, 'repair-works')

  // nobody pressed anything: the page follows the thread to its pull request
  mayPush.open()
  const pull = detail(page).locator('[data-repair-pull-request]')
  await expect(pull).toBeVisible({ timeout: 120_000 })
  const number = Number(await pull.getAttribute('data-repair-pull-request'))
  await expect(pull).toHaveAttribute('href', new RegExp(`/${repository.fullName}/pull/${number}$`))
  await expect(repairs(page)).toHaveAttribute('data-repair', 'finished', { timeout: 60_000 })
  await expect(repairs(page)).toContainText(words('repair.stands.waits'))
  await expect(row(page, NAME.title)).toContainText(`#${number}`)
  const [made] = (await fakeGithub.pullRequests(repository.fullName)).filter((one) => one.number === number)
  expect((await fakeGithub.openPullRequestsFrom(repository.fullName, made!.head.ref)).map(({ base }) => base.ref)).toEqual(['main'])
  expect((await fakeGithub.pullRequestFiles(repository.fullName, number)).map(({ filename }) => filename)).toEqual([PATH])
  await expectNoSeriousViolations(page)
  await shot(page, 'repair-pull-request')
  await link.click()
  await expect(page).toHaveURL(new RegExp(`/agents/w/${workspace.id}[/?]`))
  await expect(page.getByText('A name can no longer bring its own page.').first()).toBeVisible({ timeout: 60_000 })

  // only the merge of a person makes it repaired
  await fakeGithub.mergePullRequest(repository.fullName, number)
  await expect.poll(async () => (await findingsOf(page, org, NAME.title))[0]!.state, { timeout: 60_000 }).toBe('repaired')
  await open(page, org, `/${(await findingsOf(page, org, NAME.title))[0]!.id}`)
  await expect(repairs(page)).toHaveAttribute('data-repair', 'merged')
  await expect(repairs(page)).toContainText(words('repair.stands.merged', { branch: 'main' }))
  await shot(page, 'repair-merged')

  // the next one does not hold, says the agent: it is open again, a person decides
  await open(page, org)
  await row(page, LENGTH.title).locator('[data-repair-row]').click()
  await save(page).click()
  await expect(row(page, LENGTH.title)).toContainText(words('state.in_repair'))
  await expect(repairs(page)).toHaveAttribute('data-repair', 'no_change', { timeout: 120_000 })
  await expect(repairs(page)).toContainText(words('repair.stands.noChange'))
  await expect(row(page, LENGTH.title)).not.toContainText(words('state.in_repair'))
  await expect(detail(page).locator('[data-step="repair"]')).toBeVisible()
})

test('one thread for the findings of a repository, one more for another, and what is closed is left out', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web', 'order-service'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL, COOKIE, LENGTH]))
  await takeIn(page.request, org, ids[1]!, sarifOf([{ ...SQL, title: 'The order is put together from the address' }]))
  const [cookie] = await findingsOf(page, org, COOKIE.title)
  await platformClient(page.request).call('security.findings.state', { params: { orgId: org.id }, body: { findings: [{ id: cookie!.id, version: cookie!.version }], state: 'accepted', reason: 'Until the new sign-in.', until: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) } })
  await open(page, org, '?state=all')
  await expect(page.locator('[data-finding]')).toHaveCount(4)
  // a closed one has no button to repair it, in its row and beside it
  await expect(page.locator('[data-repair-row]')).toHaveCount(3)
  await expect(row(page, COOKIE.title).locator('[data-repair-row]')).toHaveCount(0)
  for (const title of [SQL.title, COOKIE.title, LENGTH.title, 'The order is put together']) await row(page, title).getByRole('checkbox').check()
  await page.locator('[data-chosen-step="repair"]').click()
  await expect(dialog(page)).toContainText(words('repair.title_other', { number: 3 }))
  await expect(dialog(page)).toContainText(words('repair.aboutMany_other', { number: 2 }))
  await expect(dialog(page).locator('[data-left-out="1"]')).toHaveText(words('repair.leftOut_one', { number: 1 }))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await save(page).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(said(page)).toHaveText(words('repair.done_other', { number: 3 }))
  await expect(page.locator('[data-repair-row]')).toHaveCount(0)
  await row(page, SQL.title).getByRole('link').click()
  await expect(repairs(page)).toContainText(words('repair.together_one', { number: 1 }))
  const thread = async (title: string) => {
    const [one] = await findingsOf(page, org, title)
    return (await platformClient(page.request).call('security.findings.get', { params: { orgId: org.id, findingId: one!.id } })).repair?.thread?.id
  }
  const [sql, length, order] = [await thread(SQL.title), await thread(LENGTH.title), await thread('The order is put together')]
  expect(sql).toBeTruthy()
  expect(length).toBe(sql)
  expect(order).toBeTruthy()
  expect(order).not.toBe(sql)

  // on a phone the way in and the dialog fit
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'a finding in repair on a phone')
  await expect(repairs(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  await shot(page, 'repair-phone')
})

test('who may start an agent, and what it says when the switch goes off meanwhile', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 40[39]/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const { ids } = await connectRepositories(page.request, org, ['web'])
  await takeIn(page.request, org, ids[0]!, sarifOf([SQL, LENGTH]))
  await open(page, org)
  await detail(page).locator('[data-step="repair"]').click()
  await dialog(page).locator('[data-repair-note]').fill(NOTE)
  await setFlag('cloud.start_outside', '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(page.request).call('security.numbers.get', { params: { orgId: org.id } })).mayRepair, { timeout: 30_000 }).toBe(false)
  await save(page).click()
  await expect(dialog(page)).toContainText(words('problem.noThreads'))
  // what was written stays for the next time
  await expect(dialog(page).locator('[data-repair-note]')).toHaveValue(NOTE)
  await page.keyboard.press('Escape')
  await open(page, org)
  await expect(detail(page)).toBeVisible()
  await expect(page.locator('[data-step="repair"], [data-repair-row]')).toHaveCount(0)
  await expect(detail(page).locator('[data-step="confirmed"]')).toBeVisible()

  await setFlag('cloud.start_outside', '--allow-org', org.slug)
  await expect.poll(async () => (await platformClient(page.request).call('security.numbers.get', { params: { orgId: org.id } })).mayRepair, { timeout: 30_000 }).toBe(true)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', `/o/${org.slug}/agents/security`)
  await expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
  await expect(detail(page)).toBeVisible()
  await expect(page.locator('[data-step="repair"], [data-repair-row], [data-chosen-step]')).toHaveCount(0)
})
