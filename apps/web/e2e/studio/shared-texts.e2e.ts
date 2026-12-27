/**
 * The shared texts (#1771) on the local stack:
 *
 * - Written once, taken into a project for one of its agents; a newer version changes no project before a person takes it there, and the page
 *   of the text says who has an older one. With the keyboard, with axe in both themes, on a phone and at 320 px. A viewer reads and changes nothing.
 * - What must not get lost: words that two people write at the same time, words that nobody has sent yet, and words of a project's own.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { makeProject, projectPath, type TextFile } from './support/projects.ts'
import { filesOf, save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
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
