/**
 * The ready skills (BLD-6) on the local stack, behind the switch of the library:
 *
 * - Found by the words of people, looked at, tried in a chat with an own example, taken into a project and used there: in less than two minutes. With axe in both themes.
 * - Into a branch (BLD-8), a protected one, and an agent that may call no tool.
 * - A newer version: named at the card, at the copy and above the project, compared, and taken with the own changes. Where both changed the same place, a person says whose words count.
 * - Into the library: it waits for a second person, a project takes it, and its newer versions come from there. A name that is taken. Two people at once.
 * - An agent that cannot do what the skill needs yet, a project with as many skills as it can have, a project without an agent, one that somebody changed meanwhile, a press twice.
 * - Slow answers, answers that fail, a line that is cut and a sign-in that ends.
 * - The keyboard alone. A phone, 320 px and a title of 200 characters. A viewer, another organisation, the switch off.
 * - 1,000 ready skills and 1,000 projects are there within a second (`@speed`).
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import { contentOfReadySkill, READY_SKILLS } from '@nexgile/agent-spec/skills/ready'
import type { StudioReadySkills } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectFocusInSight, expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { REAL_AREA, tryArea, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of ['lib', 'cht'] as const) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of ['lib', 'cht'] as const) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const MINUTES = await contentOfReadySkill('meeting-minutes')
const COUNT = READY_SKILLS.length
const NEWEST = READY_SKILLS.find(({ id }) => id === 'meeting-minutes')!.version
const OURS = 'Send them to the whole team on the same day.'
/** A copy of the first version, as a project has it that took it long ago. */
const oldCopy = (change: (text: string) => string = (text) => text, name = 'meeting-minutes'): TextFile[] =>
  Object.entries(MINUTES.before['1.0']!.en).map(([path, content]) => ({ path: `skills/${name}/${path}`, content: path === 'SKILL.md' ? change(content.replace('name: meeting-minutes', `name: ${name}`)) : content }))
/** The refund example with a word of its own at the end of the old copy, which its one agent reads. */
const withOldCopy = (change?: (text: string) => string): TextFile[] => [...example('refund'), ...oldCopy(change)]
const ownLine = (text: string) => `${text.trimEnd()}\n\n${OURS}\n`

// ── people and pages ─────────────────────────────────────────────────────────

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
const person = (kind: string, org: StudioOrg) => `${kind}-${org.slug}@acme.test`
async function member(org: TestOrg, addMember: (org: TestOrg, email: string, role: 'admin' | 'editor' | 'viewer') => Promise<unknown>, role: 'admin' | 'editor' | 'viewer'): Promise<string> {
  const email = person(role, org)
  await addMember(org, email, role)
  return email
}
const words = (key: string, values: Record<string, string | number> = {}): string => Object.entries(values).reduce((said, [name, value]) => said.replaceAll(`{{${name}}}`, String(value)), en(key as Parameters<typeof en>[0]))
const readyPath = (org: StudioOrg, rest = '') => `/o/${org.slug}/studio/skills/ready${rest}`
const detail = (page: Page, id: string): Locator => page.locator(`[data-ready-detail="${id}"]`)
const openReady = async (page: Page, org: StudioOrg, id: string | null = null, query = '') => {
  await page.goto(readyPath(org, `${id === null ? '' : `/${id}`}${query}`))
  await expect(page.locator(`[data-ready-skills="${COUNT}"][data-ready]`)).toBeVisible()
  if (id !== null) await expect(detail(page, id).and(page.locator('[data-ready]'))).toBeVisible()
}
const dialog = (page: Page): Locator => page.locator('[data-settings-dialog="studio-ready-take"]')
const chooseProject = async (page: Page, project: { id: string }) => {
  await dialog(page).locator(`[data-take-project="${project.id}"]`).check()
  await expect(dialog(page).locator('[data-take-send]')).toBeEnabled()
}
const refused = (page: Page): Locator => page.locator('[data-skill-refused]')
const folderIn = async (page: Page, org: StudioOrg, project: { id: string }, name = 'meeting-minutes'): Promise<Record<string, string>> =>
  Object.fromEntries((await filesNow(page.request, org, project)).filter(({ path }) => path.startsWith(`skills/${name}/`)).map(({ path, content }) => [path.slice(`skills/${name}/`.length), content]))
async function filesNow(request: APIRequestContext, org: StudioOrg, { id }: { id: string }): Promise<TextFile[]> {
  const client = platformClient(request)
  const { version } = await client.call('studio.projects.get', { params: { orgId: org.id, projectId: id } })
  return (await client.call('studio.versions.package', { params: { orgId: org.id, projectId: id, version } })).files.map(({ path, content }) => ({ path, content }))
}
const save = async (request: APIRequestContext, org: StudioOrg, { id }: { id: string }, files: TextFile[]) => {
  const client = platformClient(request)
  const { version: base } = await client.call('studio.projects.get', { params: { orgId: org.id, projectId: id } })
  await client.call('studio.versions.save', { params: { orgId: org.id, projectId: id }, body: { base, message: '', files } })
}
async function tabTo(page: Page, target: Locator, max = 60, key = 'Tab'): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return
    await page.keyboard.press(key)
  }
  throw new Error(`${max} presses of ${key} did not reach ${target}; the focus is on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160))}`)
}

// ── the tests ────────────────────────────────────────────────────────────────

test('found by the words of people, looked at, tried, taken into a project and used there, in less than two minutes', async ({ page, org }, testInfo) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1500 })
  const project = await makeProject(page.request, org, 'Office of the board', example('helpdesk'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 })
  await page.goto(`/o/${org.slug}/studio/skills`)
  const began = Date.now()
  await expect(page.locator('[data-skill-tab="ready"] [data-ready-count]')).toHaveText(String(COUNT))
  await page.locator('[data-skill-tab="ready"]').click()
  await expect(page.locator('[data-ready-skill]')).toHaveCount(COUNT)
  // like the picture of the task: the first one is open below its row
  await expect(detail(page, READY_SKILLS[0]!.id)).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'page')

  // somebody looks for it in German, and takes a word that does not stand in its title
  await page.locator('[data-find-ready]').fill('Besprechung mitschreiben')
  await expect(page.locator('[data-ready-found]')).toBeVisible()
  await expect(page.locator('[data-ready-skill]').first()).toHaveAttribute('data-ready-skill', 'meeting-minutes')
  await page.locator('[data-ready-skill="meeting-minutes"]').click()
  const open = detail(page, 'meeting-minutes')
  await expect(open.locator('[data-ready-files]')).toBeVisible()
  await expect(open.locator('[data-ready-row="needs"]')).toContainText(en('studio.skills.ready.needs.nothing'))
  await expect(open.locator('[data-ready-unmeasured], [data-ready-measured]')).toHaveCount(1)
  await expect(open.locator('[data-skill-words]')).toContainText('# Minutes of a meeting')
  await open.locator('[data-ready-language="de"]').click()
  await expect(open.locator('[data-skill-words]')).toContainText('nexgile-skill: meeting-minutes')
  await expect(open.locator('[data-skill-words]')).toHaveAttribute('lang', 'de')
  await expect(page).toHaveURL(/language=de/)
  await open.locator('[data-ready-language="en"]').click()
  await open.locator('[data-ready-cases] > summary').click()
  await expect(open.locator('[data-ready-cases] > ol > li')).toHaveCount(10)
  await expectAccessible(page)
  await shot(page, 'inside')

  // tried first, with an own example
  await open.locator('[data-ready-try]').click()
  await expect(page).toHaveURL(/\/try\?chat=new&agent=helper$/)
  await page.locator('[data-chat-text]').fill('Anna: we take the blue one. Ben orders it by Friday.')
  await page.keyboard.press('Enter')
  const [tried] = await runtime.take(1)
  expect(tried!.start).toEqual({ agent: 'helper' })
  await runtime.end(tried!.id, { result: { state: 'failed', output: null, problem: null, costUsd: '0', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:04.000Z' } })

  // then taken, and used by an agent of the project
  await openReady(page, org, 'meeting-minutes')
  await open.locator('[data-ready-take]').click()
  await chooseProject(page, project)
  // the only agent of the project gets it by itself
  await expect(dialog(page).locator('[data-text-reader]')).toHaveValue('when_needed')
  await expectAccessible(page)
  await shot(page, 'take')
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-ready-taken="project"]')).toContainText('Office of the board')
  await expectAccessible(page)
  await shot(page, 'taken')
  await dialog(page).locator('[data-taken-try]').click()
  await expect(page).toHaveURL(new RegExp(`projects/${project.id}/try\\?chat=new&agent=`))
  await page.locator('[data-chat-text]').fill('Write the minutes: Anna and Ben met. They take the blue one.')
  await page.keyboard.press('Enter')
  const [used] = await runtime.take(1)
  expect(used).toBeDefined()
  const took = Date.now() - began
  testInfo.annotations.push({ type: 'measured', description: `from the library to the first message with the skill, with a try before it: ${Math.round(took / 1_000)} s` })
  expect(took).toBeLessThan(120_000)

  // what the project has now is the skill as the page showed it, and the agent reads it
  expect(await folderIn(page, org, project)).toEqual({ ...MINUTES.files.en })
  const now = await filesNow(page.request, org, project)
  expect(now.filter(({ path, content }) => path.startsWith('agents/') && /\bskills:[^\n]*\n?[^\n]*meeting-minutes/.test(content))).toHaveLength(1)
  await openReady(page, org, 'meeting-minutes')
  await expect(page.locator('[data-ready-skill="meeting-minutes"] [data-ready-has="2"]')).toBeVisible()
  await expect(open.locator(`[data-ready-copy="${project.id}"]`)).toHaveAttribute('data-ready-copy-of', NEWEST)
})

test('two projects with one title say when each was changed last and by whom, in both windows that let somebody choose, and only they do', async ({ page, org }) => {
  // written differently, read alike
  const [first, second, other] = [await makeProject(page.request, org, 'Office of the board', example('helpdesk')), await makeProject(page.request, org, ' office of the BOARD', example('refund')), await makeProject(page.request, org, 'Bills to pay', example('bills'))]
  await openReady(page, org, 'meeting-minutes')
  await detail(page, 'meeting-minutes').locator('[data-ready-take]').click()
  const rowOf = ({ id }: { id: string }) => dialog(page).locator('label').filter({ has: page.locator(`[data-take-project="${id}"]`) })
  for (const project of [first, second]) await expect(rowOf(project).locator('[data-last-change]')).toContainText(project.updatedBy!.name!)
  await expect(rowOf(other)).toBeVisible()
  await expect(rowOf(other).locator('[data-last-change]')).toHaveCount(0)
  // whoever hears the page hears it with the name
  await expect(dialog(page).getByRole('radio', { name: /Office of the board.*changed/i })).toHaveCount(2)
  await expectAccessible(page)
  await shot(page, 'one-title')
  await chooseProject(page, second)
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-ready-taken="project"]')).toBeVisible()
  expect(await folderIn(page, org, second)).toEqual({ ...MINUTES.files.en })
  expect(await folderIn(page, org, first)).toEqual({})
})

test('into a branch: a protected one cannot be chosen, whoever comes out of one finds it chosen, and an agent that may call no tool gets some calls', async ({ page: owner, org, addMember, browser }) => {
  test.slow()
  const client = platformClient(owner.request)
  const main = await makeProject(owner.request, org, 'Bills to pay', example('bills'))
  const ofMain = { orgId: org.id, projectId: main.id }
  const make = (name: string) => client.call('studio.branches.make', { params: ofMain, body: { name } })
  const [autumn, spring] = [await make('team/autumn'), await make('team/spring')]
  const protect = (branchId: string) => client.call('studio.branches.rules', { params: { ...ofMain, branchId }, body: { protected: true, mayRelease: true, was: { protected: false, mayRelease: branchId === main.id } } })
  await protect(main.id)
  const limitOf = async (project: { id: string }) => /max_tool_calls: (\d+)/.exec((await filesNow(owner.request, org, project)).find(({ path }) => path === 'agents/bill-reader.yaml')!.content)![1]
  expect(await limitOf(autumn)).toBe('0')

  // whoever may release changes a protected branch too, so nothing is different for them
  await openReady(owner, org, 'meeting-minutes')
  await detail(owner, 'meeting-minutes').locator('[data-ready-take]').click()
  await chooseProject(owner, main)
  await expect(dialog(owner).getByLabel(en('studio.improve.into.branch'))).toHaveValue(main.id)

  const editor = await member(org, addMember, 'editor')
  await as(browser, editor, async (page) => {
    const branch = dialog(page).getByLabel(en('studio.improve.into.branch'))
    // from the list: the main branch is protected, so the first that the person may change stands there
    await openReady(page, org, 'meeting-minutes')
    await detail(page, 'meeting-minutes').locator('[data-ready-take]').click()
    await chooseProject(page, main)
    await expect(branch.locator('option').filter({ hasText: words('studio.skills.ready.take.branchProtected', { name: 'main' }) })).toBeDisabled()
    await expect(branch).not.toHaveValue(main.id)
    await branch.selectOption(autumn.id)
    await expect(dialog(page).locator('[data-text-reader]')).toHaveValue('when_needed')
    await expect(dialog(page).locator('[data-text-first-calls="1"]')).toBeVisible()
    // what an agent does not read needs no call
    await dialog(page).locator('[data-text-reader]').selectOption('')
    await expect(dialog(page).locator('[data-text-first-calls]')).toHaveCount(0)
    await dialog(page).locator('[data-text-reader]').selectOption('when_needed')
    await expectAccessible(page)
    await shot(page, 'branch')
    await dialog(page).locator('[data-take-send]').click()
    await expect(dialog(page).locator('[data-ready-taken="project"]')).toContainText('team/autumn')
    await expect(dialog(page).locator('[data-taken-open]')).toHaveAttribute('href', projectPath(org, autumn))
    expect(await folderIn(owner, org, autumn)).toEqual({ ...MINUTES.files.en })
    expect(await limitOf(autumn)).toBe('5')
    for (const other of [main, spring]) expect([await folderIn(owner, org, other), await limitOf(other)]).toEqual([{}, '0'])

    // out of a branch: it is chosen, and nobody has to look for its project
    await openReady(page, org, 'excel-files', `?project=${spring.id}`)
    await detail(page, 'excel-files').locator('[data-ready-take]').click()
    await expect(dialog(page).locator(`[data-take-project="${main.id}"]`)).toBeChecked()
    await expect(branch).toHaveValue(spring.id)
    // somebody protects it meanwhile: the dialog says so, reads the branches again, and what is still open stands there
    await protect(spring.id)
    await expect(dialog(page).locator('[data-take-send]')).toBeEnabled()
    await dialog(page).locator('[data-take-send]').click()
    await expect(branch).toHaveValue(autumn.id)
    await expect(branch.locator(`option[value="${spring.id}"]`)).toBeDisabled()
    expect(await folderIn(owner, org, spring, 'excel-files')).toEqual({})

    // when nobody may change any of them, the dialog says where a branch is made, and takes nothing
    await protect(autumn.id)
    await openReady(page, org, 'excel-files', `?project=${autumn.id}`)
    await detail(page, 'excel-files').locator('[data-ready-take]').click()
    await expect(dialog(page).locator('[data-protected-branch="main"]')).toBeVisible()
    await expect(branch).toHaveCount(0)
    await expect(dialog(page).locator('[data-take-send]')).toBeDisabled()
  })
})

test('a newer version is named, compared and taken, and what people changed themselves stays', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/404 \(Not Found\)/)
  await page.setViewportSize({ width: 1440, height: 1500 })
  const project = await makeProject(page.request, org, 'Requests for refunds', withOldCopy(ownLine))
  await openReady(page, org, 'meeting-minutes')
  await expect(page.locator('[data-ready-skill="meeting-minutes"] [data-ready-older="1"]')).toBeVisible()
  const copy = page.locator(`[data-ready-copy="${project.id}"]`)
  await expect(copy).toHaveAttribute('data-ready-copy-newer', NEWEST)
  await expect(copy).toContainText(words('studio.skills.ready.copy.newer', { newer: NEWEST, version: '1.0' }))
  await expect(copy).toContainText(en('studio.skills.ready.own.some_one' as Parameters<typeof en>[0]))
  await expect(copy.locator('[data-ready-own-stays]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'copy-is-older')

  // the same above the project
  await page.goto(projectPath(org, project))
  await expect(page.locator('[data-ready-note="1"]')).toContainText('meeting-minutes')
  await expectAccessible(page)
  await shot(page, 'note')
  await page.locator('[data-ready-note-look]').click()
  const next = page.locator(`[data-newer="${NEWEST}"]`)
  await expect(next).toHaveAttribute('data-newer-own', 'apart')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(next).toContainText('When a program wrote the transcript')
  await expectAccessible(page)
  await shot(page, 'compare')
  await page.locator('[data-newer-take]').click()
  await expect(page).toHaveURL(new RegExp(`projects/${project.id}$`))
  const now = await folderIn(page, org, project)
  expect(now['SKILL.md']).toBe(ownLine(MINUTES.files.en['SKILL.md']!))
  expect(Object.keys(now).sort()).toEqual(Object.keys(MINUTES.files.en).sort())
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  await expect(page.locator('[data-ready-note]')).toHaveCount(0)
  // nothing newer is there any more
  await page.goto(readyPath(org, `/meeting-minutes/in/${project.id}/meeting-minutes`))
  await expect(refused(page)).toHaveText(en('studio.skills.refused.noNewer'))
})

test('where both changed the same place, a person says whose words count, and nothing is lost before that', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/409 \(Conflict\)/)
  await page.setViewportSize({ width: 1440, height: 1500 })
  // where the newer version has a new part, the project wrote the lines around it in its own words
  const ours = '- Half a page is enough for an hour.\n## What we leave out'
  const theirsHas = /- One page is enough for an hour\. Nobody reads three\.\n\n## What stays out/
  expect(MINUTES.before['1.0']!.en['SKILL.md']).toMatch(theirsHas)
  const both = (text: string) => text.replace(theirsHas, ours)
  const [mine, theirs] = [await makeProject(page.request, org, 'With ours', withOldCopy(both)), await makeProject(page.request, org, 'With theirs', withOldCopy(both))]
  for (const [project, side] of [[mine, 'own'], [theirs, 'new']] as const) {
    await page.goto(readyPath(org, `/meeting-minutes/in/${project.id}/meeting-minutes`))
    await expect(page.locator('[data-newer]')).toHaveAttribute('data-newer-own', 'against')
    await expect(page.locator('[data-newer-take]')).toBeDisabled()
    await expect(page.locator('[data-newer-open="1"]')).toBeVisible()
    if (side === 'own') await expectAccessible(page)
    await page.locator(`[data-newer-side="${side}"]`).check()
    await shot(page, `both-${side}`)
    if (side === 'own') {
      // somebody saves another version of the project meanwhile
      await page.locator('textarea').fill('With our half page')
      await save(page.request, org, project, [{ path: 'documents/meanwhile.md', content: '---\nid: meanwhile\ntitle: Meanwhile\n---\n\nSomebody was here.\n' }])
      await page.locator('[data-newer-take]').click()
      await expect(refused(page)).toHaveText(en('studio.texts.refused.newerProject'))
      await page.locator('[data-newer-again]').click()
      await expect(page.locator('[data-newer-open="1"]')).toBeVisible()
      await expect(page.locator('textarea')).toHaveValue('With our half page')
      await page.locator('[data-newer-side="own"]').check()
    }
    await page.locator('[data-newer-take]').click()
    await expect(page).toHaveURL(new RegExp(`projects/${project.id}$`))
    const text = (await folderIn(page, org, project))['SKILL.md']!
    expect([text.includes(ours), text.includes('When a program wrote the transcript'), text.includes(`meeting-minutes ${NEWEST} en`)]).toEqual([side === 'own', side === 'new', true])
  }
  // one project changed its copy, and the other one has its own
  expect((await folderIn(page, org, mine))['SKILL.md']).not.toBe((await folderIn(page, org, theirs))['SKILL.md'])
})

test('into the library: a second person approves it, a project takes it from there, and the next version waits again', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/409 \(Conflict\)/)
  await page.setViewportSize({ width: 1440, height: 1500 })
  const second = await member(org, addMember, 'admin')
  const project = await makeProject(page.request, org, 'Requests for refunds', example('refund'))
  await openReady(page, org, 'letters-to-customers')
  await detail(page, 'letters-to-customers').locator('[data-ready-take]').click()
  await dialog(page).locator('[data-take-where="library"]').check()
  await dialog(page).locator('[data-take-language]').selectOption('de')
  await shot(page, 'into-library')
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-ready-taken="library"]')).toBeVisible()
  await dialog(page).locator('[data-taken-open]').click()
  await expect(page.locator('[data-skill-part="ready"]')).toContainText(words('studio.skills.ready.part.newest', { version: '1.0' }))
  await expect(page.locator('[data-skill-version="1"]').first()).toHaveAttribute('data-version-state', 'waits')
  await expect(page.locator('[data-skill-source="ready"]')).toHaveText(words('studio.skills.source.ready'))
  await expect(page.locator('[data-skill-part="versions"]')).toContainText(words('studio.skills.source.readyDe', { id: 'letters-to-customers', version: '1.0' }))
  const id = /skills\/([0-9a-f-]{36})/.exec(page.url())![1]!
  await as(browser, second, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/studio/skills/${id}`)
    await expect(theirs.locator('[data-look-clean]')).toBeVisible()
    const client = platformClient(theirs.request)
    await client.call('studio.skills.decide', { params: { orgId: org.id, textId: id, version: 1 }, body: { decision: 'approve', seen: [], reason: '' } })
  })
  // the project takes it from the library, and what is newer comes from there too
  const client = platformClient(page.request)
  const { version: base } = await client.call('studio.texts.ofProject', { params: { orgId: org.id, projectId: project.id } })
  await client.call('studio.texts.take', { params: { orgId: org.id, projectId: project.id }, body: { textId: id, version: 1, base, agents: [], conflicts: 'ask', message: '' } })
  await openReady(page, org, 'letters-to-customers')
  await expect(page.locator('[data-ready-copy]')).toHaveCount(2)

  // a second one needs another name, and the dialog says so before and after the press
  await detail(page, 'letters-to-customers').locator('[data-ready-take]').click()
  await dialog(page).locator('[data-take-where="library"]').check()
  await expect(dialog(page).locator('[data-take-has="1.0"]')).toBeVisible()
  await dialog(page).locator('[data-take-send]').click()
  await expect(refused(page)).toHaveText(words('studio.skills.refused.nameTaken', { name: 'letters-to-customers' }))
  await expect(dialog(page).locator('[data-take-name]')).toHaveValue('letters-to-customers-2')
  await expectAccessible(page)
  await dialog(page).locator('[data-take-name]').fill('Not a name')
  await expect(dialog(page).locator('[data-take-send]')).toBeDisabled()
  await dialog(page).locator('[data-take-name]').fill('letters-of-the-shop')
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-ready-taken="library"]')).toBeVisible()

  // an old copy in the library: the list says that there is a newer one, and it waits for the second person again
  const old = await client.call('studio.skills.create', { params: { orgId: org.id }, body: { title: 'Our minutes', given: { kind: 'hand', files: oldCopy(ownLine).map(({ path, content }) => ({ path: path.slice('skills/meeting-minutes/'.length), content })) }, note: '' } })
  await page.goto(`/o/${org.slug}/studio/skills`)
  await page.locator('[data-skills-newer="1"]').click()
  await expect(page.locator('[data-studio-skill] [data-skill-ready-newer]')).toHaveAttribute('data-skill-ready-newer', NEWEST)
  await expectAccessible(page)
  await shot(page, 'library-newer')
  await page.locator('[data-skill-ready-look]').click()
  await expect(page.locator('[data-newer]')).toHaveAttribute('data-newer-own', 'apart')
  await page.locator('[data-newer-take]').click()
  await expect(page.locator(`[data-studio-skill="${old.skill.id}"][data-ready]`)).toBeVisible()
  await expect(page.locator('[data-skill-version="2"]').first()).toHaveAttribute('data-version-state', 'waits')
  await expect(page.locator('[data-skill-words]')).toContainText(OURS)
  await expect(page.locator('[data-skill-words]')).toContainText('When a program wrote the transcript')
})

test('what an agent lacks, a name that is taken, a project that is full, one without an agent, one that changed, and a press twice', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (409|422)/)
  await page.setViewportSize({ width: 1440, height: 1500 })
  const own = (at: number): TextFile => ({ path: `skills/own-${at}/SKILL.md`, content: `---\nname: own-${at}\ndescription: How part ${at} is done.\n---\n\nDo it well.\n` })
  const refund = await makeProject(page.request, org, 'Requests for refunds', [...example('refund'), own(1), { ...own(2), path: 'skills/excel-files/SKILL.md', content: own(2).content.replace('own-2', 'excel-files') }])
  const empty = await makeProject(page.request, org, 'Nobody works here yet', [{ path: 'agent-package.yaml', content: example('refund').find(({ path }) => path === 'agent-package.yaml')!.content }])
  await openReady(page, org, 'excel-files')
  await expect(detail(page, 'excel-files').locator('[data-ready-sealed]')).toBeVisible()
  await detail(page, 'excel-files').locator('[data-ready-take]').click()
  // nothing is sent before a project is chosen
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-take-missing]')).toBeVisible()
  await chooseProject(page, refund)
  await expect(dialog(page).locator('[data-take-name]')).toHaveValue('excel-files-2')
  await expect(dialog(page).locator('[data-take-lacks="1"]')).toContainText('Excel')
  await expectAccessible(page)
  await shot(page, 'lacks')
  // somebody saves the project meanwhile: the person hears it, and the next press is on the version of now
  await save(page.request, org, refund, [own(3)])
  await dialog(page).locator('[data-take-send]').click()
  await expect(refused(page)).toHaveText(en('studio.texts.refused.newerProject'))
  await expect(dialog(page).locator('[data-take-send]')).toBeEnabled()
  // a press twice takes one
  await dialog(page).locator('[data-take-send]').dblclick()
  await expect(dialog(page).locator('[data-ready-taken="project"]')).toBeVisible()
  const names = (files: TextFile[]) => files.flatMap(({ path }) => /^skills\/([^/]+)\/SKILL\.md$/.exec(path)?.[1] ?? []).sort()
  expect(names(await filesNow(page.request, org, refund))).toEqual(['excel-files', 'excel-files-2', 'own-1', 'own-3', 'refund-letters'])
  await page.keyboard.press('Escape')

  // a project without an agent gets it all the same, and the dialog says that nobody reads it
  await detail(page, 'excel-files').locator('[data-ready-take]').click()
  await chooseProject(page, empty)
  await expect(dialog(page)).toContainText(en('studio.skills.inProject.noAgents'))
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-ready-taken="project"]')).toContainText(en('studio.skills.ready.taken.nobody'))
  await expect(dialog(page).locator('[data-taken-try]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // as many as a project can have
  const there = names(await filesNow(page.request, org, refund)).length
  await save(page.request, org, refund, Array.from({ length: 200 - there }, (_, at) => own(at + 10)))
  await detail(page, 'excel-files').locator('[data-ready-take]').click()
  await chooseProject(page, refund)
  await dialog(page).locator('[data-take-send]').click()
  await expect(refused(page)).toHaveAttribute('data-skill-refused', 'studio.texts.refused.tooManySkills')
  await page.keyboard.press('Escape')

  // pressed twice, and once more tomorrow: one small project
  await detail(page, 'excel-files').locator('[data-ready-try]').dblclick()
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/try/)
  const first = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]
  await openReady(page, org, 'excel-files')
  await detail(page, 'excel-files').locator('[data-ready-try]').click()
  await expect(page).toHaveURL(new RegExp(`projects/${first}/try`))
  const { projects } = await platformClient(page.request).call('studio.projects.list', { params: { orgId: org.id } })
  expect(projects.filter(({ title }) => title.startsWith('Try: '))).toHaveLength(1)
})

test('slow answers, answers that fail, a line that is cut and a sign-in that ends', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|404|409|500|503)|ERR_FAILED/)
  const project = await makeProject(page.request, org, 'Requests for refunds', withOldCopy(ownLine))
  let answer: 'slow' | 'fails' | 'cut' | 'real' = 'slow'
  let go = Promise.withResolvers<void>()
  await page.route(/\/studio\/(ready-skills|projects\/[^/]+\/ready-)/, async (route) => {
    if (answer === 'fails') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', requestId: 'r' } }) })
    if (answer === 'cut') return route.abort()
    if (answer === 'slow') await go.promise
    return route.continue()
  })
  await page.goto(readyPath(org))
  await expect(page.locator('main').getByText(en('studio.skills.ready.loading'))).toBeAttached()
  await shot(page, 'slow')
  go.resolve()
  await expect(page.locator('[data-ready-skill]')).toHaveCount(COUNT)
  for (const wrong of ['fails', 'cut'] as const) {
    answer = wrong
    await page.goto(readyPath(org))
    await expect(page.locator('[data-studio-problem]').first()).toBeVisible()
    await expectAccessible(page)
    await shot(page, `list-${wrong}`)
    answer = 'real'
    await page.locator('[data-studio-problem]').first().getByRole('button').click()
    await expect(page.locator('[data-ready-skill]')).toHaveCount(COUNT)
  }

  // the skill itself cannot be read: its card and its words stay, and nobody can take what they have not seen
  answer = 'real'
  await openReady(page, org)
  answer = 'fails'
  await page.locator('[data-ready-skill="meeting-minutes"]').click()
  await expect(detail(page, 'meeting-minutes').locator('[data-studio-problem]')).toBeVisible()
  await expect(detail(page, 'meeting-minutes').locator('[data-ready-take]')).toBeDisabled()
  await detail(page, 'meeting-minutes').locator('[data-ready-try]').click()
  await expect(page.locator('.web-request-error')).toContainText(en('web.common.unexpected'))
  answer = 'real'
  await detail(page, 'meeting-minutes').locator('[data-studio-problem]').getByRole('button').click()
  await detail(page, 'meeting-minutes').locator('[data-ready-take]').click()
  await chooseProject(page, project)
  await dialog(page).locator('[data-take-name]').fill('minutes-of-the-board')
  for (const [wrong, said] of [['fails', 'web.common.unexpected'], ['cut', 'cloud.common.offline']] as const) {
    answer = wrong
    await dialog(page).locator('[data-take-send]').click()
    await expect(dialog(page).getByRole('alert')).toContainText(en(said))
    await expect(dialog(page).locator('[data-take-name]')).toHaveValue('minutes-of-the-board')
    await expect(dialog(page).locator('[data-take-send]')).toBeEnabled()
  }
  // the answer to a press that worked gets lost: the next one says that it is there, once
  answer = 'real'
  await dialog(page).locator('[data-take-send]').click()
  await expect(dialog(page).locator('[data-ready-taken="project"]')).toBeVisible()
  expect(Object.keys(await folderIn(page, org, project, 'minutes-of-the-board')).sort()).toEqual(Object.keys(MINUTES.files.en).sort())

  // the note above a project is not missed when it cannot be read, and the project works
  answer = 'fails'
  await page.goto(projectPath(org, project))
  await expect(page.locator('main h1')).toHaveText('Requests for refunds')
  await expect(page.locator('[data-ready-note]')).toHaveCount(0)

  // what was typed is there again after the sign-in ended
  answer = 'real'
  await page.goto(readyPath(org, `/meeting-minutes/in/${project.id}/meeting-minutes`))
  await page.locator('textarea').fill('With the part on transcripts')
  const here = new URL(page.url())
  await page.context().clearCookies()
  await page.locator('[data-newer-take]').click()
  await expect(page.locator('body')).toContainText(/sign/i)
  await signInAs(page, org.owner.email, `${here.pathname}${here.search}`, { fresh: true })
  await expect(page.locator('textarea')).toHaveValue('With the part on transcripts')
  go = Promise.withResolvers<void>()
  await page.locator('[data-newer-take]').click()
  await expect(page).toHaveURL(new RegExp(`projects/${project.id}$`))
})

test('with the keyboard alone: found, looked at, taken, and the newer version of a copy taken too', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1280, height: 800 })
  const project = await makeProject(page.request, org, 'Requests for refunds', withOldCopy(ownLine))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openReady(page, org)
  await tabTo(page, page.locator('[data-find-ready]'))
  await page.keyboard.type('translate')
  await expect(page.locator('[data-ready-found]')).toBeVisible()
  await expect(page.locator('[data-find-ready]')).toBeFocused()
  await tabTo(page, page.locator('[data-ready-skill="translation"] a'))
  await page.keyboard.press('Enter')
  await expect(detail(page, 'translation').and(page.locator('[data-ready]'))).toBeVisible()
  await tabTo(page, detail(page, 'translation').locator('[data-ready-file]').nth(1))
  await page.keyboard.press('Space')
  await expect(detail(page, 'translation').locator('[data-ready-file]').nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expectFocusInSight(page)
  await tabTo(page, detail(page, 'translation').locator('[data-ready-take]'), 30, 'Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await tabTo(page, dialog(page).locator(`[data-take-project="${project.id}"]`), 10)
  await page.keyboard.press('Space')
  await expect(dialog(page).locator('[data-text-reader]')).toBeVisible()
  await tabTo(page, dialog(page).locator('[data-take-send]'), 15)
  await expectFocusInSight(page)
  await page.keyboard.press('Enter')
  await expect(dialog(page).locator('[data-ready-taken] p').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(detail(page, 'translation').locator('[data-ready-take]')).toBeFocused()

  await page.goto(projectPath(org, project))
  await tabTo(page, page.locator('[data-ready-note-look]'))
  await expectFocusInSight(page)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await tabTo(page, page.locator('[data-newer-take]'))
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`projects/${project.id}$`))
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { message: 'where the focus is' }).not.toBe('BODY')
})

test('on a phone, at 320 px, and with a title of 200 characters', async ({ page, org }) => {
  test.slow()
  const long = `The ${'very '.repeat(38)}long`.padEnd(200, 'x').slice(0, 200)
  const project = await makeProject(page.request, org, long, withOldCopy(ownLine))
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await openReady(page, org)
    // nothing opens by itself where it would push the list away
    await expect(page.locator('[data-ready-detail]')).toHaveCount(0)
    await expectNoSidewaysScroll(page, `the ready skills at ${width} px`)
    await expectAccessible(page)
    await shot(page, `phone-${width}`)
    await page.locator('[data-ready-skill="meeting-minutes"]').click()
    await expect(detail(page, 'meeting-minutes').locator('[data-ready-files]')).toBeVisible()
    await expectNoSidewaysScroll(page, `one ready skill at ${width} px`)
    await expectAccessible(page)
    await shot(page, `phone-${width}-open`)
    await detail(page, 'meeting-minutes').locator('[data-ready-take]').click()
    await chooseProject(page, project)
    await expect(dialog(page).locator('[data-take-difference]')).toBeVisible()
    await expectNoSidewaysScroll(page, `the dialog at ${width} px`)
    await expectAccessible(page)
    await shot(page, `phone-${width}-take`)
    await dialog(page).locator('[data-take-difference]').click()
    await expect(page.locator('[data-newer]')).toBeVisible()
    await expectNoSidewaysScroll(page, `the comparison at ${width} px`)
    await expectAccessible(page)
    await shot(page, `phone-${width}-compare`)
  }
})

test('a viewer looks and takes nothing, another organisation finds nothing, and without the switch there is no such page', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/404 \(Not Found\)/)
  const viewer = await member(org, addMember, 'viewer')
  const project = await makeProject(page.request, org, 'Requests for refunds', withOldCopy(ownLine))
  const of = { orgId: org.id }
  // sent as the page sends it, so that a refusal is one of the right and not one of a missing header
  const tries = async (request: APIRequestContext) => {
    const client = platformClient(request)
    const id = 'meeting-minutes'
    const answers = [
      client.call('studio.readySkills.take', { params: { ...of, readyId: id }, body: { version: NEWEST, language: 'en' } }), client.call('studio.readySkills.try', { params: { ...of, readyId: id }, body: { language: 'en' } }),
      client.call('studio.readySkills.takeInto', { params: { ...of, projectId: project.id }, body: { readyId: id, version: NEWEST, language: 'en', base: 1, name: 'other' } }),
      client.call('studio.readySkills.takeNewerIn', { params: { ...of, projectId: project.id, name: id }, body: { newest: NEWEST, base: 1 } }),
    ]
    return Promise.all(answers.map((answer) => (answer as Promise<unknown>).then(() => 200, (error: { status?: number }) => error.status)))
  }
  await as(browser, viewer, async (theirs) => {
    await openReady(theirs, org, 'meeting-minutes')
    await expect(theirs.locator('[data-ready-view-only]')).toBeVisible()
    for (const name of ['take', 'try', 'difference']) await expect(theirs.locator(`[data-ready-${name}]`)).toHaveCount(0)
    await expect(theirs.locator('[data-skill-words]')).toContainText('# Minutes of a meeting')
    await expectAccessible(theirs)
    await shot(theirs, 'viewer')
    await theirs.goto(projectPath(org, project))
    await expect(theirs.locator('main h1')).toBeVisible()
    await expect(theirs.locator('[data-ready-note]')).toHaveCount(0)
    expect(await tries(theirs.request)).toEqual([403, 403, 403, 403])
  })
  await as(browser, 'owner@globex.test', async (theirs) => {
    expect(await tries(theirs.request)).toEqual([404, 404, 404, 404])
    expect((await theirs.request.get(`/api/v1/orgs/${org.id}/studio/ready-skills`)).status()).toBe(404)
  })
  for (const rest of ['/no-such-skill', '/Meeting', `/meeting-minutes/in/${project.id}/nothing`]) {
    await page.goto(readyPath(org, rest))
    await expect(page.locator('main h1, h1').first()).toBeVisible()
    await expect(page.locator('[data-ready-detail="no-such-skill"], [data-newer]')).toHaveCount(0)
  }
  await setGaps(page.request, org, 'lib', false)
  for (const rest of ['', '/meeting-minutes', `/meeting-minutes/in/${project.id}/meeting-minutes`]) {
    await page.goto(readyPath(org, rest))
    await expect(page.locator('main h1').first()).toBeVisible()
    await expect(page.locator('[data-ready-skills], [data-ready-newer-page]')).toHaveCount(0)
  }
  await page.goto(projectPath(org, project))
  await expect(page.locator('main h1')).toBeVisible()
  await expect(page.locator('[data-ready-note]')).toHaveCount(0)
  expect(await tries(page.request)).toEqual([403, 403, 403, 403])
})

test('@speed a thousand ready skills open within a second, and are found by words', async ({ page, org }, testInfo) => {
  test.slow()
  const { skills, library }: StudioReadySkills = await platformClient(page.request).call('studio.readySkills.list', { params: { orgId: org.id } })
  const many: StudioReadySkills = { library, skills: Array.from({ length: 1_000 }, (_, at) => { const one = skills[at % skills.length]!; return at < skills.length ? one : { ...one, id: `${one.id}-${at}`, words: { ...one.words, en: { ...one.words.en, title: `${one.words.en.title} ${at}` } } } }) }
  await page.route(/\/studio\/ready-skills$/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(many) }))
  // The first one found opens by itself, and the API does not know those made up here: it gives the one that each was made from
  await page.route(/\/studio\/ready-skills\/[a-z-]+-\d+$/, (route) => route.continue({ url: route.request().url().replace(/-\d+$/, '') }))
  const took: number[] = []
  for (let time = 0; time < 12; time++) {
    await page.goto(`/o/${org.slug}/studio/skills`)
    await expect(page.locator('[data-studio-skills][data-ready]')).toBeVisible()
    took.push(await page.locator('[data-skill-tab="ready"]').evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelectorAll('[data-ready-skill]').length >= 60 ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  const p95 = percentile(took, 0.95)
  console.log(`1,000 ready skills: from the press to the page p95 ${Math.round(p95)} ms, half of them ${Math.round(percentile(took, 0.5))} ms`)
  testInfo.annotations.push({ type: 'measured', description: `the page with 1,000 ready skills p95 ${Math.round(p95)} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await page.locator('[data-ready-more]').click()
  await expect(page.locator('[data-ready-skill]')).toHaveCount(120)
  await page.locator('[data-find-ready]').fill('translation 988')
  await expect(page.locator('[data-ready-skill]').first()).toBeVisible()
  await page.locator('[data-ready-area="finance"]').click()
  await expect(page).toHaveURL(/area=finance/)
})
