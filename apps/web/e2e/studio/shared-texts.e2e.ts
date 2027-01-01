/**
 * The shared texts (#1771) on the local stack:
 *
 * - Written once, taken into a project for one of its agents; a newer version changes no project before a person takes it there, and the page
 *   of the text says who has an older one. With the keyboard, with axe in both themes, on a phone and at 320 px. A viewer reads and changes nothing.
 * - What must not get lost: words that two people write at the same time, words that nobody has sent yet, and words of a project's own.
 * - With the library (LIB-3): two texts that an agent always reads, in an order, and one that it opens when it needs it: at the agent, in the file, and
 *   in what a model was told. The same text in both lists, and too much together. Texts that the organisation proposes for new projects. With the
 *   keyboard, on a phone, for a viewer, with 1,000 texts (`@speed`), and without the switch.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { alwaysReadWords } from '@nexgile/agent-spec/always-read'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { TRY_TOLD } from '@nexgile/agent-spec/studio-link'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { pickWithArrow } from '../support/select.ts'
import { en } from '../support/session-checks.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { filesOf, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { REAL_AREA, triesPath, tryArea, TryRuntime, value } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // with the library the texts are its skills, and their page is another one
  await openStudio(page.request, org, { without: ['lib'] })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const decoder = new TextDecoder()
const leave = async (): Promise<TextFile[]> => [...(await filesOfReady('leave-request'))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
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
const BODY = 'Write short sentences.\n\nEnd with the name of the person.'
const makeText = (request: APIRequestContext, org: StudioOrg, title = 'How we write', body = BODY) =>
  platformClient(request).call('studio.texts.create', { params: { orgId: org.id }, body: { title, description: 'How we write to customers. Read it before you write a letter.', body } })
const writeText = async (request: APIRequestContext, org: StudioOrg, textId: string, body: string, note = '') => {
  const client = platformClient(request)
  const { text } = await client.call('studio.texts.get', { params: { orgId: org.id, textId } })
  return client.call('studio.texts.write', { params: { orgId: org.id, textId }, body: { base: text.version, title: text.title, description: text.description, body, note } })
}
const openText = async (page: Page, org: StudioOrg, id: string) => {
  await page.goto(`/o/${org.slug}/studio/texts/${id}`)
  await expect(page.locator(`[data-studio-text="${id}"][data-ready]`)).toBeVisible()
}
const dialog = (page: Page) => page.getByRole('dialog', { name: en('studio.texts.title') })
const openTexts = async (page: Page) => {
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await page.locator('[data-project-action="texts"]').click()
  await expect(dialog(page)).toBeVisible()
}
const skillOf = async (page: Page, org: StudioOrg, project: { id: string }, name = 'how-we-write') => (await filesOf(page.request, org, project)).files.find(({ path }) => path === `skills/${name}/SKILL.md`)?.content

test('written once, taken into a project, and a newer version only when a person takes it', async ({ page, org, addMember, browser }) => {
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-texts-link]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.texts.title') })).toBeFocused()
  await expect(page.locator('[data-texts-none]')).toBeVisible()
  await shot(page, 'none')
  await expectAccessible(page)

  // The form says what is missing, at the first field
  await page.locator('[data-text-new]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.texts.new') })).toBeFocused()
  await page.locator('[data-text-save]').click()
  const title = page.getByLabel(en('studio.texts.form.title'), { exact: true })
  await expect(title).toBeFocused()
  await expect(title).toHaveAttribute('aria-invalid', 'true')
  await shot(page, 'missing')
  await expectAccessible(page)
  await title.fill('How we write')
  await page.locator('[data-release-words="text-description"]').fill('How we write to customers. Read it before you write a letter.')
  await page.locator('[data-text-body]').fill(BODY)
  await page.locator('[data-text-save]').click()
  await expect(page).toHaveURL(/\/studio\/texts\/[0-9a-f-]{36}$/)
  const id = /texts\/([0-9a-f-]{36})$/.exec(page.url())![1]!
  await expect(page.getByRole('heading', { level: 1, name: 'How we write' })).toBeVisible()
  await expect(page.locator('[data-text-uses="0"]')).toBeVisible()

  // Into a project, for one of its agents
  const project = await makeProject(page.request, org, 'Leave', await leave())
  await page.goto(projectPath(org, project))
  await openTexts(page)
  await expect(page.locator('[data-project-texts="1"]')).toBeVisible()
  await shot(page, 'dialog')
  await expectAccessible(page)
  await page.locator('[data-text-choose="how-we-write"]').click()
  await expect(dialog(page).getByRole('heading', { level: 3, name: 'How we write' })).toBeFocused()
  await page.locator('[data-text-reader="request-reader"]').check()
  await shot(page, 'agents')
  await expectAccessible(page)
  await page.locator('[data-text-take="ask"]').click()
  await expect(page.locator('[data-text-said]')).toHaveText(en('studio.texts.choose.done').replace('{{version}}', '1').replace('{{name}}', 'How we write'))
  await expect(page.locator('[data-project-text="how-we-write"] [data-text-version="1"]')).toBeVisible()
  await expect(page.locator('[data-project-version="2"]')).toBeAttached()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  expect(await skillOf(page, org, project)).toContain('End with the name of the person.')
  expect((await filesOf(page.request, org, project)).files.find(({ path }) => path === 'agents/request-reader.yaml')!.content).toContain('how-we-write')
  await expect(page.locator('[data-texts-newer]')).toHaveCount(0)

  // A newer version: the text says who has the older one, and the project stays as it is
  await openText(page, org, id)
  await expect(page.locator(`[data-text-use="${project.id}"] [data-text-version="1"]`)).toBeVisible()
  await page.locator('[data-text-save]').click()
  await expect(page.locator('[data-text-said]')).toHaveText(en('studio.texts.nothingNew'))
  await page.locator('[data-text-body]').fill(`${BODY}\n\nNever promise a date.`)
  await page.getByLabel(en('studio.texts.form.note'), { exact: true }).fill('No promises about dates')
  await page.locator('[data-text-save]').click()
  await expect(page.locator('[data-text-said]')).toHaveText(en('studio.texts.saved').replace('{{version}}', '2'))
  await expect(page.locator(`[data-text-use="${project.id}"] [data-text-old]`)).toBeVisible()
  await page.locator('[data-text-show="1"]').click()
  await expect(page.locator('[data-text-shown="1"] [data-text-words]')).toHaveText(BODY)
  await shot(page, 'text')
  await expectAccessible(page)
  await page.goto(`/o/${org.slug}/studio/texts`)
  await expect(page.locator(`[data-text-row="${id}"] [data-text-older="1"]`)).toBeVisible()
  await shot(page, 'list')
  await expectAccessible(page)
  expect(await skillOf(page, org, project)).not.toContain('Never promise a date.')

  await page.goto(projectPath(org, project))
  await expect(page.locator('[data-texts-newer="1"]')).toBeVisible()
  await shot(page, 'newer')
  await expectAccessible(page)
  await page.locator('[data-texts-look]').click()
  await page.locator('[data-text-choose="how-we-write"]').click()
  await expect(page.locator('[data-text-taking]')).toContainText('No promises about dates')
  await expect(page.locator('[data-text-reader="request-reader"]')).toBeDisabled()
  await page.locator('[data-text-take="ask"]').click()
  await expect(page.locator('[data-project-text="how-we-write"] [data-text-version="2"]')).toBeVisible()
  // The note is gone, and the dialog that it opened is still there
  await expect(page.locator('[data-texts-newer]')).toHaveCount(0)
  await dialog(page).getByRole('button', { name: en('common.close') }).click()
  expect(await skillOf(page, org, project)).toContain('Never promise a date.')

  // A viewer reads everything and changes nothing
  await addMember(org, 'viewer@acme.test', 'viewer')
  await as(browser, 'viewer@acme.test', async (looks) => {
    await looks.setViewportSize({ width: 320, height: 640 })
    await looks.goto(`/o/${org.slug}/studio/texts`)
    await looks.locator(`[data-text-row="${id}"]`).getByRole('link').click()
    await expect(looks.locator('[data-text-words]')).toContainText('Never promise a date.')
    await expect(looks.locator('[data-text-form], [data-text-delete], [data-text-new]')).toHaveCount(0)
    await expectNoSidewaysScroll(looks, 'a text at 320 px')
    await shot(looks, 'viewer')
    await expectAccessible(looks)
    await looks.goto(`/o/${org.slug}/studio/texts/new`)
    await expect(looks.getByText(en('studio.errors.notAllowed'))).toBeVisible()
    await expect(looks.locator('[data-text-form]')).toHaveCount(0)
  })
})

test('answers get lost: a text that the project has by then is taken, once, and so is its newer version', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  const { text: { id } } = await makeText(page.request, org)
  const project = await makeProject(page.request, org, 'Leave', await leave())
  const taken = async () => (await filesOf(page.request, org, project)).version
  await page.goto(projectPath(org, project))
  await openTexts(page)
  // the browser asks twice more by itself
  const line = await loseAnswers(page, /\/texts\/take$/)
  await page.locator('[data-text-choose="how-we-write"]').click()
  await page.locator('[data-text-take="ask"]').click()
  await expect(page.locator('[data-text-said]')).toHaveText(en('studio.texts.choose.done').replace('{{name}}', 'How we write').replace('{{version}}', '1'))
  await expect(page.locator('[data-project-text="how-we-write"]')).toBeVisible()
  expect([line.lost(), await taken()]).toEqual([3, 2])

  await writeText(page.request, org, id, 'Write sentences of ten words.')
  await page.reload()
  await openTexts(page)
  await page.locator('[data-text-choose="how-we-write"]').click()
  await page.locator('[data-text-take="ask"]').click()
  await expect(page.locator('[data-text-said]')).toContainText('2')
  await expect(page.locator('[data-project-text="how-we-write"] [data-text-old]')).toHaveCount(0)
  expect([line.lost(), await taken()]).toEqual([6, 3])
})

test('nothing gets lost: two people, a page that is loaded again, words of a project’s own, a password, and deleting', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/40[049] \(/)
  const { text: { id } } = await makeText(page.request, org)
  await openText(page, org, id)
  const body = page.locator('[data-text-body]')
  await body.fill(`${BODY}\n\nMine.`)
  await page.reload()
  await expect(body).toHaveValue(`${BODY}\n\nMine.`)

  // Somebody else is faster: both texts are there, and the person decides
  await writeText(page.request, org, id, `${BODY}\n\nTheirs.`)
  await page.locator('[data-text-save]').click()
  await expect(page.locator('[data-text-behind="2"]')).toBeVisible()
  await expect(body).toHaveValue(`${BODY}\n\nMine.`)
  await page.getByText(en('studio.texts.behindShow').replace('{{version}}', '2')).click()
  await expect(page.locator('[data-text-form] [data-text-words]')).toContainText('Theirs.')
  await shot(page, 'behind')
  await expectAccessible(page)
  await page.locator('[data-text-save]').click()
  await expect(page.locator('[data-text-said]')).toHaveText(en('studio.texts.saved').replace('{{version}}', '3'))
  await expect(page.locator('[data-text-behind]')).toHaveCount(0)

  // A password would go into every project
  await body.fill(`${BODY}\n\nMine.\npassword: ${'hunter2'}-Correct-Horse-9`)
  await page.locator('[data-text-save]').click()
  await expect(page.locator('[data-text-refused="studio.texts.refused.secretInLine"]')).toContainText('6')
  await page.locator('[data-text-undo]').click()
  await expect(body).toHaveValue(`${BODY}\n\nMine.`)

  // Words of the project's own in the same paragraph
  const project = await makeProject(page.request, org, 'Leave', await leave())
  await platformClient(page.request).call('studio.texts.take', { params: { orgId: org.id, projectId: project.id }, body: { textId: id, version: 3, base: 1, agents: ['request-reader'] } })
  const here = 'Write very short sentences here.'
  await save(page.request, org, project, (files) => files.map((file) => file.path === 'skills/how-we-write/SKILL.md' ? { ...file, content: file.content.replace('Write short sentences.', here) } : file))
  await writeText(page.request, org, id, 'Write sentences of ten words.\n\nEnd with the name of the person.\n\nSay thank you.')
  await page.goto(projectPath(org, project))
  await page.locator('[data-texts-look]').click()
  await expect(page.locator('[data-project-text="how-we-write"] [data-text-changed][data-text-old]')).toBeVisible()
  await page.locator('[data-text-choose="how-we-write"]').click()
  await page.locator('[data-text-take="ask"]').click()
  await expect(page.locator('[data-text-question="both"]')).toBeVisible()
  await expect(page.locator('[data-text-both] [data-side="theirs"]')).toContainText(here)
  await expect(page.locator('[data-text-both] [data-side="mine"]')).toContainText('Write sentences of ten words.')
  await shot(page, 'both')
  await expectAccessible(page)
  expect(await skillOf(page, org, project)).not.toContain('Say thank you.')
  await page.locator('[data-text-take="keep"]').click()
  await expect(page.locator('[data-text-said]')).toBeVisible()
  expect(await skillOf(page, org, project)).toContain(`${here}\n\nEnd with the name of the person.`)
  expect(await skillOf(page, org, project)).toContain('Say thank you.')

  // It has the newest one with words of its own now, and can take the shared words after all
  await page.locator('[data-text-choose="how-we-write"]').click()
  await expect(page.locator('[data-text-question="own"]')).toBeVisible()
  await expect(page.locator('[data-text-take="ask"]')).toBeDisabled()
  await page.locator('[data-text-take="replace"]').click()
  await expect(page.locator('[data-text-said]')).toBeVisible()
  expect(await skillOf(page, org, project)).toContain('Write sentences of ten words.')
  await page.keyboard.press('Escape')

  // A skill of a project's own that has the name of a text
  await makeText(page.request, org, 'Opening hours', 'We are open from 9 to 5.')
  await save(page.request, org, project, (files) => [...files, { path: 'skills/opening-hours/SKILL.md', content: '---\nname: opening-hours\ndescription: Hours\n---\nOnly on Mondays.\n' }])
  await page.reload()
  await openTexts(page)
  await page.locator('[data-text-choose="opening-hours"]').click()
  await expect(page.locator('[data-text-question="skill"]')).toBeVisible()
  await expect(page.locator('[data-text-take="ask"]')).toHaveCount(0)
  expect(await skillOf(page, org, project, 'opening-hours')).toContain('Only on Mondays.')
  await page.locator('[data-text-take="replace"]').click()
  await expect(page.locator('[data-text-said]')).toBeVisible()
  expect(await skillOf(page, org, project, 'opening-hours')).toContain('from 9 to 5')

  // Deleted: the project keeps the words
  await openText(page, org, id)
  await page.locator('[data-text-delete]').click()
  const sure = page.getByRole('dialog')
  await expect(sure).toContainText('1 project')
  await shot(page, 'delete')
  await expectAccessible(page)
  await sure.getByRole('button', { name: en('studio.texts.removeButton') }).click()
  await expect(page).toHaveURL(/\/studio\/texts$/)
  await expect(page.locator('[data-text-row]')).toHaveCount(1)
  expect(await skillOf(page, org, project)).toContain('Say thank you.')
  await page.goto(`/o/${org.slug}/studio/texts/${id}`)
  await expect(page.locator('[data-text-refused="studio.texts.refused.gone"]')).toBeVisible()
})

test('strange words and a phone', async ({ page, org }) => {
  const strange = `<img src=x onerror=alert(1)> \u0645\u0631\u062d\u0628\u0627 ${'x'.repeat(120)}`
  const { text: { id, name } } = await makeText(page.request, org, strange, `<script>alert(1)</script>\n\n${'y'.repeat(3_000)}`)
  const project = await makeProject(page.request, org, 'Leave', await leave())
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(`/o/${org.slug}/studio/texts`)
  await expect(page.locator('[data-text-row]')).toContainText('<img src=x onerror=alert(1)>')
  await expectNoSidewaysScroll(page, 'the list at 320 px')
  await openText(page, org, id)
  await expectNoSidewaysScroll(page, 'a text at 320 px')
  await shot(page, 'phone')
  await expectAccessible(page)
  await page.goto(projectPath(org, project))
  await openTexts(page)
  await page.locator(`[data-text-choose="${name}"]`).click()
  await expect(page.locator('[data-text-taking]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the dialog at 320 px')
  await shot(page, 'phone-dialog')
  await expectAccessible(page)
})

test.describe('with the library, an agent reads some texts always', () => {
  test.beforeEach(({ page, org }) => setGaps(page.request, org, 'lib', true))
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    await setGaps(page.request, org, 'lib', false)
  })

  const AGENT = 'agents/refunds.yaml'
  const WORDS = {
    'how-we-write': { title: 'How we write', body: '# How we write\n\nWrite short sentences.\nSay what happens next.' },
    'what-we-never-say': { title: 'What we never say', body: '# What we never say\n\nNever promise a date.\nNever name another customer.' },
    'our-returns': { title: 'Our returns', body: '# Our returns\n\nA lamp comes back within 30 days, a bulb never.' },
  } as const
  type Name = keyof typeof WORDS
  const NAMES = Object.keys(WORDS) as Name[]
  const fileOf = (name: string, body: string): TextFile => ({ path: `skills/${name}/SKILL.md`, content: `---\nname: ${name}\ndescription: Read it when ${name} counts.\n---\n\n${body}\n` })
  const helpdesk = (more = '', files: TextFile[] = []): TextFile[] => [...example('helpdesk').map((file) => (file.path === AGENT ? { ...file, content: `${file.content.trimEnd()}\n${more}` } : file)), ...files]

  type AddMember = (org: TestOrg, email: string, role: 'admin' | 'editor' | 'viewer') => Promise<unknown>
  /** In the library, approved by an admin who did not write them. */
  async function library(page: Page, org: TestOrg, addMember: AddMember, browser: Browser, names: readonly Name[] = NAMES): Promise<Record<string, string>> {
    const client = platformClient(page.request)
    const ids: Record<string, string> = {}
    for (const name of names) {
      const { skill } = await client.call('studio.skills.create', { params: { orgId: org.id }, body: { title: WORDS[name].title, name, given: { kind: 'hand', files: [{ path: 'SKILL.md', content: fileOf(name, WORDS[name].body).content }], deleted: [] }, note: '' } })
      ids[name] = skill.id
    }
    const email = `admin-${org.slug}@acme.test`
    await addMember(org, email, 'admin')
    await as(browser, email, async (theirs) => { for (const id of Object.values(ids)) await approve(theirs, org, id, 1) })
    return ids
  }
  const approve = (page: Page, org: StudioOrg, id: string, version: number) =>
    platformClient(page.request).call('studio.skills.decide', { params: { orgId: org.id, textId: id, version }, body: { decision: 'approve', seen: [], reason: '' } })
  const skills = (page: Page) => page.getByRole('dialog', { name: en('studio.skills.title') })
  const known = (page: Page) => page.locator('[data-texts-known]')
  const when = (page: Page, name: string) => known(page).locator(`[data-text-known="${name}"]`).getByRole('combobox')
  /** Each text of the agent, with its place or `opened`. */
  const order = (page: Page) => known(page).locator('[data-text-known]').evaluateAll((rows) => rows.map((row) => `${row.getAttribute('data-text-read')} ${row.getAttribute('data-text-known')}`))
  const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
  const openAgent = async (page: Page, org: StudioOrg, project: { id: string }) => {
    await page.goto(projectPath(org, project, { thing: 'agents/refunds' }))
    await expect(known(page)).toBeVisible()
  }
  const agentFile = async (page: Page, org: StudioOrg, project: { id: string }) => (await filesOf(page.request, org, project)).files.find(({ path }) => path === AGENT)!.content
  async function tabTo(page: Page, target: ReturnType<Page['locator']>, max = 80): Promise<void> {
    for (let i = 0; i < max; i++) {
      if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`${max} presses of Tab did not reach ${target}`)
  }

  test('two always and one when it needs it: chosen when they are taken, put in another order, and so a model is told', async ({ page, org, addMember, browser }) => {
    test.slow()
    await library(page, org, addMember, browser)
    const project = await makeProject(page.request, org, 'Help desk', helpdesk())
    await page.goto(projectPath(org, project))
    await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
    await page.locator('[data-project-action="texts"]').click()
    for (const [name, way] of [['how-we-write', 'always'], ['what-we-never-say', 'always'], ['our-returns', 'when_needed']] as const) {
      await page.locator(`[data-text-choose="${name}"]`).click()
      // the only agent of a project is chosen already
      await expect(page.locator('[data-text-reader="refunds"]')).toHaveValue('when_needed')
      await page.locator('[data-text-reader="refunds"]').selectOption(way)
      await expect(page.locator('[data-text-unread]')).toHaveCount(0)
      if (name === 'how-we-write') {
        await shot(page, 'take')
        await expectAccessible(page)
      }
      await page.locator('[data-text-take="ask"]').click()
      await expect(page.locator('[data-text-said]')).toContainText(WORDS[name].title)
    }
    // one that is read always stays so here: the place to change it is the agent
    await page.locator('[data-text-choose="how-we-write"]').click()
    await expect(page.locator('[data-text-reader="refunds"]')).toBeDisabled()
    await expect(page.locator('[data-text-reader="refunds"]')).toHaveValue('always')
    await page.locator('[data-text-back]').click()
    await skills(page).getByRole('button', { name: en('common.close') }).click()
    expect(await agentFile(page, org, project)).toContain('always_read: [how-we-write, what-we-never-say]')

    await openAgent(page, org, project)
    expect(await order(page)).toEqual(['1 how-we-write', '2 what-we-never-say', 'opened our-returns'])
    const tokens = Number(await page.locator('[data-texts-room="fits"]').getAttribute('data-texts-tokens'))
    expect(tokens).toBeGreaterThan(20)
    await expect(page.locator('[data-texts-room]')).toContainText('of 60,000 characters')
    await known(page).scrollIntoViewIfNeeded()
    await shot(page, 'agent')
    await expectAccessible(page)

    // The second one first: the one that moved keeps the focus, and one step back takes it back
    await when(page, 'what-we-never-say').selectOption({ label: 'Always, first' })
    await expect.poll(() => order(page)).toEqual(['1 what-we-never-say', '2 how-we-write', 'opened our-returns'])
    await expect(when(page, 'what-we-never-say')).toBeFocused()
    await isSaved(page)
    await page.keyboard.press('Control+z')
    await expect.poll(() => order(page)).toEqual(['1 how-we-write', '2 what-we-never-say', 'opened our-returns'])
    await when(page, 'what-we-never-say').selectOption({ label: 'Always, first' })
    await isSaved(page)
    await page.reload()
    await expect.poll(() => order(page)).toEqual(['1 what-we-never-say', '2 how-we-write', 'opened our-returns'])

    // What a model is told: first what stands in the package, and then what the Runtime says that it sent
    const always = alwaysReadWords(['what-we-never-say', 'how-we-write'].map((name) => ({ name, body: WORDS[name as Name].body })))
    await setGaps(page.request, org, 'cht', true)
    try {
      const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [REAL_AREA, tryArea({ chat: true })], link: 7 })
      await page.goto(triesPath(org, project, { chat: 'new' }))
      const told = page.locator('[data-chat-instructions]')
      await expect(told).toHaveAttribute('data-chat-instructions', 'package')
      const words = (await told.textContent())!
      expect(words.startsWith(`${always}\n\nHelp the person with questions`)).toBe(true)
      expect(words).not.toContain(WORDS['our-returns'].body)
      await page.locator('[data-chat-text]').fill('Can a lamp come back?')
      await page.keyboard.press('Enter')
      const [asked] = await runtime.take()
      const instructions = `${always}\n\n# What you do\n\nHelp the person with questions about invoices.`
      await runtime.tell(asked!.id, {
        steps: [
          { key: TRY_TOLD, id: 'answer', kind: 'told', state: 'done', startedAt: null, endedAt: null, input: value({ role: 'main', call: 1, instructions, messages: [{ by: 'person', text: 'Can a lamp come back?' }], tools: [{ name: 'read-skill', description: 'Opens a text', input: { type: 'object' } }] }) },
          { key: 'answer', kind: 'agent', state: 'done', endedAt: '2026-12-25T10:00:04.000Z', talk: { text: 'Yes, within 30 days.', by: 'agent', sources: [], firstWordMs: 420, waitedMs: 0 } },
        ],
        costUsd: '0.0121',
      })
      await runtime.end(asked!.id, { result: { state: 'done', output: null, problem: null, costUsd: '0.0121', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:00:04.000Z' } })
      await expect(told).toHaveAttribute('data-chat-instructions', 'told')
      expect(await told.textContent()).toBe(instructions)
      await page.locator('[data-show-told]').click()
      await expect(page.getByRole('dialog').locator('[data-told-instructions]')).toContainText('Never promise a date.')
      await shot(page, 'told')
      await expectAccessible(page)
    } finally {
      await setGaps(page.request, org, 'cht', false)
    }
  })

  test('the same text in both lists, one that is gone, and too much together: said where it stands, with what to do', async ({ page, org }) => {
    const long = (length: number) => 'Be kind to everybody who writes. '.repeat(Math.ceil(length / 33)).slice(0, length - 1) + '.'
    const files = helpdesk('always_read: [tone, law, prices]\nskills: [tone]\n', [fileOf('tone', long(12_000)), fileOf('law', long(14_000)), fileOf('prices', long(36_000))])
    const project = await makeProject(page.request, org, 'Help desk', files)
    await openAgent(page, org, project)
    // 62,000 together, and the end of the last line of each: which one is the longest, and what to do
    await expect(page.locator('[data-texts-room="too_much"]')).toBeVisible()
    await expect(known(page)).toContainText('62,003')
    await expect(known(page)).toContainText('"prices" has 36,001')
    await expect(known(page).locator('[data-text-known="tone"]')).toContainText('and it stands among those that it opens when it needs them too')
    await expect(when(page, 'tone')).toHaveAttribute('aria-invalid', 'true')
    await known(page).scrollIntoViewIfNeeded()
    await shot(page, 'too-much')
    await expectAccessible(page)
    // One choice repairs the double one, and the longest is opened when it is needed: under half of what is possible
    await when(page, 'tone').selectOption('0')
    await expect(known(page).locator('[data-text-known="tone"]')).toHaveAttribute('data-text-read', '1')
    await expect(when(page, 'tone')).not.toHaveAttribute('aria-invalid', 'true')
    await when(page, 'prices').selectOption('opened')
    await expect(page.locator('[data-texts-room="fits"]')).toBeVisible()
    await isSaved(page)
    const file = await agentFile(page, org, project)
    for (const line of ['always_read: [tone, law]\n', 'skills: [prices]\n']) expect(file).toContain(line)
    // From half on, a warning and no mistake
    await save(page.request, org, project, (now) => now.map((file) => (file.path === 'skills/law/SKILL.md' ? fileOf('law', long(20_000)) : file)))
    await page.reload()
    await expect(page.locator('[data-texts-room="much"]')).toContainText(en('studio.edit.texts.much'))
    await known(page).scrollIntoViewIfNeeded()
    await shot(page, 'half')
    await expectAccessible(page)
  })

  test('with the keyboard and on a phone; a viewer looks, another organisation finds nothing, and without the switch nothing of it is offered', async ({ page, org, addMember, browser }) => {
    test.slow()
    const strange = `<b>حسن</b> ${'ü'.repeat(100)} 🙂`
    const files = helpdesk('skills: [tone, law]\n', [{ ...fileOf('tone', `# ${strange}\n\nShort.`) }, fileOf('law', '# The law\n\nNever promise.')])
    const project = await makeProject(page.request, org, 'Help desk', files)
    await openAgent(page, org, project)
    await tabTo(page, when(page, 'law'))
    await pickWithArrow(when(page, 'law'), 'ArrowUp')
    await expect.poll(() => order(page)).toEqual(['1 law', 'opened tone'])
    await expect(when(page, 'law')).toBeFocused()
    await tabTo(page, when(page, 'tone'))
    await pickWithArrow(when(page, 'tone'), 'ArrowUp')
    await expect.poll(() => order(page)).toEqual(['1 law', '2 tone'])
    await expect(when(page, 'tone')).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect.poll(() => order(page)).toEqual(['1 law'])
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('SELECT')
    await isSaved(page)
    await known(page).locator('[data-text-add]').selectOption('tone')
    await expect.poll(() => order(page)).toEqual(['1 law', 'opened tone'])
    await isSaved(page)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await known(page).scrollIntoViewIfNeeded()
      await expectNoSidewaysScroll(page, `the texts of an agent at ${width} px`)
      await shot(page, `phone-${width}`)
    }
    await expectAccessible(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    await addMember(org, 'viewer@acme.test', 'viewer')
    await as(browser, 'viewer@acme.test', async (looks) => {
      // whoever only looks gets the files and no form
      await looks.goto(projectPath(org, project, { thing: 'agents/refunds' }))
      await expect(looks.getByRole('heading', { name: 'Help desk' })).toBeVisible()
      await expect(known(looks)).toHaveCount(0)
      expect(await agentFile(looks, org, project)).toContain('always_read: [law]')
      const base = (await platformClient(looks.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })).version
      await expect(platformClient(looks.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, message: '', files: [{ path: AGENT, content: 'id: refunds\n' }], deleted: [] } })).rejects.toMatchObject({ status: 403 })
    })
    await as(browser, 'owner@globex.test', async (stranger) => {
      await expect(platformClient(stranger.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })).rejects.toMatchObject({ status: 404 })
    })

    // A package that has such texts keeps the row; one that has none is as it was before
    await setGaps(page.request, org, 'lib', false)
    await openAgent(page, org, project)
    expect(await order(page)).toEqual(['1 law', 'opened tone'])
    const before = await makeProject(page.request, org, 'As before', helpdesk('skills: [tone]\n', [fileOf('tone', 'Short.')]))
    await page.goto(projectPath(org, before, { thing: 'agents/refunds' }))
    await expect(page.locator('[data-field="skills"]')).toBeVisible()
    await expect(known(page)).toHaveCount(0)
    await expect(page.locator('[data-more-field="always_read"]')).toHaveCount(0)
  })

  test('a slow answer, a broken one, two people at once, and a sign-in that ended: nothing of the order is lost or there twice', async ({ page, org, consoleGuard, context }) => {
    test.slow()
    consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|status of (401|409|500)/)
    const project = await makeProject(page.request, org, 'Help desk', helpdesk('always_read: [how-we-write, what-we-never-say]\nskills: [our-returns]\n', NAMES.map((name) => fileOf(name, WORDS[name].body))))
    const isSave = (url: URL) => /^\/api\/.*\/studio\/projects\/[^/]+\/(versions|files)/.test(url.pathname)
    const state = page.locator('[data-save-state]')
    let writes = 0
    page.on('request', (request) => { if (request.method() !== 'GET' && isSave(new URL(request.url()))) writes++ })
    await openAgent(page, org, project)

    // Five seconds until the answer comes: the page says that it is not saved yet, and goes on
    await page.route(isSave, async (route) => {
      if (route.request().method() !== 'GET') await new Promise((done) => setTimeout(done, 5_000))
      await route.continue()
    })
    await when(page, 'what-we-never-say').selectOption({ label: 'Always, first' })
    await expect(state).not.toHaveAttribute('data-save-state', 'saved')
    await expect.poll(() => order(page)).toEqual(['1 what-we-never-say', '2 how-we-write', 'opened our-returns'])
    await isSaved(page)
    await page.unroute(isSave)
    expect(writes).toBe(1)
    expect((await filesOf(page.request, org, project)).version).toBe(2)

    // The service fails: it is kept here, and goes there by itself or with the next press
    await page.route(isSave, (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })))
    await when(page, 'our-returns').selectOption({ label: 'Always, third' })
    await expect(state).toHaveAttribute('data-save-state', 'waiting')
    await expect(page.locator('[data-waiting]')).toBeVisible()
    await shot(page, 'broken')
    await expectAccessible(page)

    // Meanwhile somebody else changes the same line. This person decides, and nothing is overwritten in silence
    await save(page.request, org, project, (now) => now.map((file) => (file.path === AGENT ? { ...file, content: file.content.replace(/always_read: .*/, 'always_read: [how-we-write]') } : file)))
    await page.unroute(isSave)
    await page.reload()
    const goOn = page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn'), exact: true })
    await goOn.click()
    const choice = page.locator('[data-to-decide]')
    await expect(choice).toBeVisible({ timeout: 30_000 })
    await shot(page, 'decide')
    expect((await filesOf(page.request, org, project)).version).toBe(3)
    await choice.locator('[data-keep-mine]').first().click()
    await expect(choice).toHaveCount(0)
    await isSaved(page)
    await expect.poll(() => order(page)).toEqual(['1 what-we-never-say', '2 how-we-write', '3 our-returns'])

    // The same page in a second tab shows it, and a change there comes here
    const second = await context.newPage()
    await openAgent(second, org, project)
    await when(second, 'our-returns').selectOption('opened')
    await isSaved(second)
    await expect.poll(() => order(page), { timeout: 30_000 }).toEqual(['1 what-we-never-say', '2 how-we-write', 'opened our-returns'])
    await second.close()

    // The sign-in ends while a change waits: it is still there after signing in again
    await page.route(isSave, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort('internetdisconnected')))
    await when(page, 'how-we-write').selectOption('opened')
    await expect(state).toHaveAttribute('data-save-state', 'waiting')
    await context.clearCookies()
    await page.unroute(isSave)
    await page.reload()
    await page.waitForURL(/sign-in/)
    await signInAs(page, org.owner.email, projectPath(org, project, { thing: 'agents/refunds' }), { fresh: true })
    await goOn.click()
    await expect.poll(() => order(page), { timeout: 30_000 }).toContain('opened how-we-write')
    await isSaved(page)
    const file = await agentFile(page, org, project)
    expect(file).toContain('always_read: [what-we-never-say]')
    expect(file.match(/how-we-write/g)).toHaveLength(1)

    for (const [width, height] of [[1440, 900], [1280, 800], [720, 450]] as const) {
      await page.setViewportSize({ width, height })
      await known(page).scrollIntoViewIfNeeded()
      await expectNoSidewaysScroll(page, `${width} px`)
    }
  })

  test('proposed for new projects: whoever makes one sees them, leaves one out, and hears of a newer version', async ({ page, org, addMember, browser, consoleGuard }) => {
    test.slow()
    const ids = await library(page, org, addMember, browser)
    for (const [name, way] of [['how-we-write', 'always'], ['our-returns', 'when_needed']] as const) {
      await page.goto(`/o/${org.slug}/studio/skills/${ids[name]}`)
      await expect(page.locator('[data-skill-proposed]')).toHaveCount(0)
      await page.locator('[data-skill-share]').click()
      await page.locator('[data-share-proposed]').selectOption(way)
      if (way === 'always') {
        await shot(page, 'propose')
        await expectAccessible(page)
      }
      await page.locator('[data-share-save]').click()
      await expect(page.locator(`[data-skill-proposed="${way}"]`)).toBeVisible()
    }
    await platformClient(page.request).call('studio.skills.change', { params: { orgId: org.id, textId: ids['what-we-never-say']! }, body: { proposed: 'always' } })

    const isTexts = (url: URL) => url.pathname.endsWith('/studio/texts') && url.pathname.startsWith('/api/')
    await page.goto(`/o/${org.slug}/studio`)
    consoleGuard.allow(/status of (409|500)/)
    await page.route(isTexts, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }))
    await page.locator('[data-studio-new]').first().click()
    const dialog = page.getByRole('dialog', { name: en('studio.projects.new') })
    // The list does not come: said, and there with the next try. The project could be made without it too
    await expect(dialog.getByRole('button', { name: en('common.retry'), exact: true })).toBeVisible()
    await expect(dialog.locator('[data-proposed-texts]')).toHaveCount(0)
    await page.unroute(isTexts)
    await dialog.getByRole('button', { name: en('common.retry'), exact: true }).click()
    await expect(dialog.locator('[data-proposed-texts="3"]')).toBeVisible()
    await expect(dialog.locator('[data-proposed-texts]')).toContainText(en('studio.texts.proposed.always'))
    await dialog.getByLabel(en('studio.projects.title'), { exact: true }).fill('Lamps')
    await dialog.locator('[data-proposed-text="our-returns"]').uncheck()
    await dialog.locator('[data-studio-beginning] input:not([value="empty"], [value="file"])').first().check()
    await shot(page, 'new-project')
    await expectAccessible(page)

    // Somebody approves a newer version while the page is open: said, and the next press takes that one
    const client = platformClient(page.request)
    await client.call('studio.skills.write', { params: { orgId: org.id, textId: ids['how-we-write']! }, body: { base: 1, given: { kind: 'hand', files: [{ path: 'SKILL.md', content: fileOf('how-we-write', 'Write very short sentences.').content }], deleted: [] }, note: '' } })
    await as(browser, `admin-${org.slug}@acme.test`, (theirs) => approve(theirs, org, ids['how-we-write']!, 2))
    const again = page.waitForResponse((response) => response.request().method() === 'GET' && /\/studio\/texts$/.test(new URL(response.url()).pathname))
    await dialog.getByRole('button', { name: en('studio.projects.make'), exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText(en('studio.texts.refused.newerText'))
    await again
    await expect(dialog.locator('[data-proposed-text="our-returns"]')).not.toBeChecked()
    await dialog.getByRole('button', { name: en('studio.projects.make'), exact: true }).click()
    await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}/)
    const id = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!
    const { files, version } = await filesOf(page.request, org, { id })
    expect(version).toBe(1)
    expect(files.filter(({ path }) => path.startsWith('skills/')).map(({ path }) => path).sort()).toEqual(expect.arrayContaining(['skills/how-we-write/SKILL.md', 'skills/what-we-never-say/SKILL.md']))
    expect(files.some(({ path }) => path === 'skills/our-returns/SKILL.md')).toBe(false)
    expect(files.find(({ path }) => path === 'skills/how-we-write/SKILL.md')!.content).toContain('very short')
    for (const { path, content } of files) if (/^agents\/[^/]+\.yaml$/.test(path)) expect([path, /how-we-write/.test(content) && /what-we-never-say/.test(content)]).toEqual([path, true])
    // the project knows from where it has them, and the one that was left out is still offered there
    await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
    await page.locator('[data-project-action="texts"]').click()
    await expect(page.locator('[data-project-text="how-we-write"]')).toHaveAttribute('data-text-has', '2')
    await expect(page.locator('[data-project-text="our-returns"] [data-text-proposed]')).toBeVisible()
    await shot(page, 'project-texts')
  })

  test('@speed a hundred proposed texts of a thousand, and an agent that knows a hundred: there within a second', async ({ page, org, addMember, browser }, testInfo) => {
    test.setTimeout(600_000)
    const client = platformClient(page.request)
    const ids: string[] = []
    for (let from = 0; from < 1_000; from += 20) {
      const made = await Promise.all(Array.from({ length: 20 }, (_, n) => client.call('studio.skills.create', { params: { orgId: org.id }, body: { title: `Rule ${from + n}`, name: `rule-${from + n}`, given: { kind: 'hand', files: [{ path: 'SKILL.md', content: fileOf(`rule-${from + n}`, 'Short.').content }], deleted: [] }, note: '' } })))
      ids.push(...made.map(({ skill }) => skill.id))
    }
    const email = `admin-${org.slug}@acme.test`
    await addMember(org, email, 'admin')
    await as(browser, email, async (theirs) => {
      for (let from = 0; from < 100; from += 20) await Promise.all(ids.slice(from, from + 20).map((id) => approve(theirs, org, id, 1)))
    })
    for (const [at, id] of ids.slice(0, 100).entries()) await client.call('studio.skills.change', { params: { orgId: org.id, textId: id }, body: { proposed: at < 20 ? 'always' : 'when_needed' } })
    const measure = async (what: string, start: () => Promise<ReturnType<Page['locator']>>, selector: string, count: number) => {
      const took: number[] = []
      for (let time = 0; time < 12; time++) {
        const button = await start()
        took.push(await button.evaluate((element: HTMLElement, { selector, count }) => new Promise<number>((done) => {
          const began = performance.now()
          const look = () => (document.querySelectorAll(selector).length === count ? done(performance.now() - began) : requestAnimationFrame(look))
          element.click()
          look()
        }), { selector, count }))
      }
      const p95 = percentile(took, 0.95)
      console.log(`${what}: p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
      testInfo.annotations.push({ type: 'measured', description: `${what} p95 ${p95} ms` })
      if (await budgetCounts(page)) expect([what, p95 < 1_000]).toEqual([what, true])
    }
    await measure('the dialog of a new project with 100 proposed texts of 1,000', async () => {
      await page.goto(`/o/${org.slug}/studio`)
      const button = page.locator('[data-studio-new]').first()
      await button.waitFor()
      return button
    }, '[data-proposed-text]', 100)
    await shot(page, 'hundred')
    await expectAccessible(page)

    const names = Array.from({ length: 100 }, (_, at) => `rule-${at}`)
    const project = await makeProject(page.request, org, 'Help desk', helpdesk(`always_read: [${names.slice(0, 20).join(', ')}]\nskills: [${names.slice(20).join(', ')}]\n`, names.map((name) => fileOf(name, 'Short.'))))
    await measure('the form of an agent that knows 100 texts', async () => {
      await page.goto(projectPath(org, project))
      await page.locator('[data-parts-open]').click()
      return page.locator('[data-open-part="agents/refunds"]')
    }, '[data-text-known]', 100)
    await shot(page, 'agent-hundred')
  })
})
