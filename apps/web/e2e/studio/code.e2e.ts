/**
 * The files of a project as text (STU-6) on the local stack:
 *
 * - A step changed in the text is in the picture after saving, with the comment and the line ends that the file had. Two presses make one
 *   version, and what is typed while a save is on its way stays.
 * - Leaving with changes asks first: by a link, by Back, by signing out, and when the tab closes. A closed tab loses nothing: the same
 *   person is offered the changes in this browser, nobody else is, and signing out deletes them.
 * - A file that nobody can read stays a draft and is not saved. A save that fails keeps the text.
 * - Two people: changes of different files are put together, and those of the same place are refused without losing one.
 * - The keyboard, screen readers (axe) in both themes, a phone of 320 px; a viewer; a project that was deleted meanwhile.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email)
  await closeStudio(page.request, org)
})

const REFUND = 'workflows/refund.yaml'
const codePath = (org: StudioOrg, project: { id: string }, file?: string, line?: number) =>
  `${projectPath(org, project).split('?')[0]}/code${file ? `?${new URLSearchParams({ file, ...(line && { line: String(line) }) })}` : ''}`
const text = (page: Page, file: string) => page.locator(`[data-code-text="${file}"]`)
const bar = (page: Page) => page.locator('[data-save-bar]')
const saved = (page: Page, version: number) => expect(page.locator(`[data-code-saved="${version}"]`)).toBeVisible()
const leave = (page: Page) => page.locator('[data-settings-dialog="leave-code"]')
const filesOf = async (page: Page, org: StudioOrg, project: { id: string }): Promise<{ version: number; files: Map<string, string> }> => {
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await client.call('studio.projects.get', { params })
  const { files } = await client.call('studio.versions.package', { params: { ...params, version } })
  return { version, files: new Map(files.map(({ path, content }) => [path, content])) }
}
const colleagueSaves = async (page: Page, org: StudioOrg, project: { id: string }, base: number, files: TextFile[]) =>
  platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base, files, message: 'From another window' } })

/** Puts the cursor behind the first `words` of the open file. */
async function cursorBehind(page: Page, file: string, words: string): Promise<void> {
  const line = text(page, file).locator('.cm-line', { hasText: words }).first()
  await line.click()
  await page.keyboard.press('End')
}

/** Loads the page again although the browser asks. The answer is the kind of question. */
async function reloadAnyway(page: Page): Promise<string | null> {
  let asked: string | null = null
  page.once('dialog', (dialog) => {
    asked = dialog.type()
    void dialog.accept()
  })
  await page.reload()
  return asked
}

test('a step changed in the text is in the picture after saving, and nothing else of the file changes', async ({ page, org }) => {
  const files = example('refund')
  const before = files.find(({ path }) => path === REFUND)!.content.replaceAll('\n', '\r\n')
  const project = await makeProject(page.request, org, 'Refunds', files.map((file) => (file.path === REFUND ? { ...file, content: before } : file)))
  await page.goto(projectPath(org, project))
  await page.locator('[data-project-view="code"]').click()
  await expect(text(page, 'agent-package.yaml')).toBeVisible()
  await page.locator(`[data-code-file="${REFUND}"]`).click()
  await expect(page).toHaveURL(new RegExp(`file=${encodeURIComponent(REFUND)}$`))
  const title = /title: (.*)\r\n/.exec(before.slice(before.indexOf('steps:')))![1]!
  await cursorBehind(page, REFUND, title)
  await page.keyboard.type(' at once')
  await expect(bar(page)).toHaveAttribute('data-save-bar', '1')
  await expect(page.locator(`[data-code-file="${REFUND}"]`)).toHaveAttribute('data-mark', 'changed')

  // A second press is the same save, and a letter typed while it is on its way is a change of the new version
  let sent = 0
  await page.route('**/versions', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    sent++
    await new Promise((resolve) => setTimeout(resolve, 700))
    await route.continue()
  })
  await page.getByLabel(en('studio.code.message')).fill('The title says when')
  await page.locator('[data-save-code]').dblclick()
  await cursorBehind(page, REFUND, `${title} at once`)
  await page.keyboard.type('!')
  await saved(page, 2)
  expect(sent).toBe(1)
  await page.unroute('**/versions')
  const made = await filesOf(page, org, project)
  expect(made.version).toBe(2)
  expect(made.files.get(REFUND)).toBe(before.replace(`title: ${title}\r\n`, `title: ${title} at once\r\n`))
  await expect(bar(page)).toHaveAttribute('data-save-bar', '1')
  await expect(text(page, REFUND)).toContainText(`${title} at once!`)

  // Ctrl+S from inside the text. The picture has it, and the list of versions says why.
  await page.keyboard.press('Control+s')
  await saved(page, 3)
  await expect(bar(page)).toHaveCount(0)
  await page.locator('[data-project-view="picture"]').click()
  await expect(leave(page)).toHaveCount(0)
  await expect(page.locator('[data-step]', { hasText: `${title} at once!` })).toBeVisible()
  await page.locator('[data-project-view="versions"]').click()
  await expect(page.getByText('The title says when')).toBeVisible()

  // And the other way round: what the files say now is in the text
  await colleagueSaves(page, org, project, 3, [{ path: REFUND, content: before.replace(`title: ${title}\r\n`, 'title: Another way\r\n') }])
  await page.goto(codePath(org, project, REFUND))
  await expect(text(page, REFUND)).toContainText('title: Another way')
})

test('leaving with changes asks first, and a closed tab loses nothing', async ({ page, org, addMember }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(projectPath(org, project))
  await page.locator('[data-project-view="code"]').click()
  await page.locator(`[data-code-file="${REFUND}"]`).click()
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # look here')
  await expect(bar(page)).toBeVisible()

  // Another file is no leaving
  await page.locator('[data-code-file="agent-package.yaml"]').click()
  await expect(text(page, 'agent-package.yaml')).toBeVisible()
  await expect(leave(page)).toHaveCount(0)

  // A link: stay
  await page.locator('[data-project-view="map"]').click()
  await expect(leave(page)).toBeVisible()
  await leave(page).getByRole('button', { name: en('studio.code.leave.stay') }).click()
  await expect(page).toHaveURL(/\/code\?file=agent-package/)
  // Back: asks too, and goes there without saving
  await page.goBack()
  await expect(leave(page)).toBeVisible()
  await expect(page).toHaveURL(/\/code\?file=agent-package/)
  await page.keyboard.press('Escape')
  await expect(leave(page)).toHaveCount(0)
  await page.goBack()
  await leave(page).getByRole('button', { name: en('studio.code.leave.go') }).click()
  await expect(page).toHaveURL(new RegExp(`${project.id}$`))
  await expect(page.locator('[data-step]').first()).toBeVisible()
  expect((await filesOf(page, org, project)).version).toBe(1)

  // The changes are offered again. Reloading the tab, with more of them, asks and keeps them too.
  await page.goto(codePath(org, project))
  await expect(page.locator('[data-kept-draft]')).toHaveCount(1)
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(text(page, REFUND)).toContainText('id: refund # look here')
  await expect(text(page, REFUND)).toBeFocused()
  await cursorBehind(page, REFUND, '# look here')
  await page.keyboard.type(', please')
  expect(await reloadAnyway(page)).toBe('beforeunload')
  await expect(page.locator('[data-kept-draft]')).toHaveCount(1)

  // Another person in this browser is not offered them
  await signInAs(page, 'editor@acme.test')
  await page.goto(codePath(org, project))
  await expect(text(page, 'agent-package.yaml')).toBeVisible()
  await expect(page.locator('[data-studio-code]')).toBeVisible()
  await expect(page.locator('[data-kept-draft]')).toHaveCount(0)

  // Back to the first person, in two tabs: what one goes on with is not offered by the other, and "save and leave" makes a version
  await signInAs(page, org.owner.email)
  await page.goto(codePath(org, project))
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(text(page, REFUND)).toContainText('# look here, please')
  const other = await page.context().newPage()
  await other.goto(codePath(org, project))
  await expect(text(other, 'agent-package.yaml')).toBeVisible()
  await expect(other.locator('[data-kept-draft]')).toHaveCount(0)
  await other.close()
  await page.locator('[data-project-view="picture"]').click()
  await leave(page).getByRole('button', { name: en('studio.code.leave.save') }).click()
  await expect(page).toHaveURL(new RegExp(`${project.id}$`))
  expect((await filesOf(page, org, project)).files.get(REFUND)).toContain('id: refund # look here, please\n')
  await page.goto(codePath(org, project))
  await expect(text(page, 'agent-package.yaml')).toBeVisible()
  await expect(page.locator('[data-kept-draft]')).toHaveCount(0)
})

test('signing out asks, and deletes what is not saved from this browser', async ({ page, org }) => {
  // A session of its own: this test ends it
  await signInAs(page, org.owner.email, '/', { fresh: true })
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # secret plan')
  await expect(bar(page)).toBeVisible()
  const kept = () => page.evaluate(async () => {
    const databases = await indexedDB.databases()
    return databases.map(({ name }) => name)
  })
  await expect.poll(kept).toContain('nexgile-studio-drafts')
  await page.locator('[data-org-switcher]').click()
  await page.getByRole('menuitem', { name: en('web.signOut.action') }).click()
  await expect(leave(page)).toContainText(en('studio.code.leave.signsOut_one', { count: 1 }))
  await leave(page).getByRole('button', { name: en('studio.code.leave.go') }).click()
  await page.waitForURL(/\/sign-in/)
  await expect(page.locator('h1')).toBeVisible()
  expect(await kept()).not.toContain('nexgile-studio-drafts')
})

test('a file that nobody can read stays a draft; a save that fails keeps the text', async ({ page, org, consoleGuard }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  // A tab cannot indent YAML: the line and the reason are named, and lead there
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('\tnote: x')
  await page.locator('[data-save-code]').click()
  await expect(page.locator('[data-unreadable="1"]')).toBeVisible()
  await page.locator('[data-code-file="agent-package.yaml"]').click()
  await page.locator('[data-unreadable] button').click()
  await expect(text(page, REFUND)).toBeFocused()
  expect(Number(/Line (\d+)/.exec((await page.locator('[data-code-place]').textContent())!)![1])).toBeGreaterThan(1)
  expect((await filesOf(page, org, project)).version).toBe(1)
  expect(await reloadAnyway(page)).toBe('beforeunload')
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(text(page, REFUND)).toContainText('note: x')
  await page.locator('[data-take-back]').click()
  await expect(bar(page)).toHaveCount(0)
  // Taken back with the keyboard: it was typed like any other text
  await page.keyboard.press('Control+z')
  await expect(text(page, REFUND)).toContainText('note: x')
  await page.keyboard.press('Control+Shift+z')
  await expect(bar(page)).toHaveCount(0)

  consoleGuard.allow(/Failed to load resource/)
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # ok')
  await page.route('**/versions', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()))
  await page.locator('[data-save-code]').click()
  await expect(page.locator('[data-studio-code] [data-studio-problem]')).toBeVisible()
  await page.unroute('**/versions')
  await page.route('**/versions', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()))
  await page.locator('[data-save-code]').click()
  await expect(page.locator('[data-studio-problem="cloud.common.offline"]')).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/versions')
  await page.locator('[data-save-code]').click()
  await saved(page, 2)
  await expect(page.locator('[data-studio-code] [data-studio-problem]')).toHaveCount(0)

  // Somebody deletes the project: the page says so, and the text is still there when it is brought back
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(', too')
  await platformClient(page.request).call('studio.projects.delete', { params: { orgId: org.id, projectId: project.id } })
  await page.locator('[data-save-code]').click()
  await expect(page.locator('[data-project-deleted]')).toBeVisible()
  await page.locator('[data-project-deleted]').getByRole('button').click()
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(text(page, REFUND)).toContainText('# ok, too')
})

test('two people: different files are put together, the same place is refused, and nobody loses a word', async ({ page, org, consoleGuard }) => {
  const files = example('refund')
  const project = await makeProject(page.request, org, 'Refunds', files)
  const manifest = files.find(({ path }) => path === 'agent-package.yaml')!.content
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # mine')
  await colleagueSaves(page, org, project, 1, [{ path: 'agent-package.yaml', content: `# theirs\n${manifest}` }])
  // Back in the window, the page knows that there is a newer version, and the person stays on theirs
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('[data-newer-version="2"]')).toBeVisible()
  await expect(page.locator('[data-studio-code="1"]')).toBeVisible()
  await page.locator('[data-save-code]').click()
  await saved(page, 3)
  await expect(page.locator('[data-code-saved]')).toHaveText(en('studio.code.savedJoined', { version: 3 }))
  await page.locator('[data-code-file="agent-package.yaml"]').click()
  await expect(text(page, 'agent-package.yaml')).toContainText('# theirs')
  await expect(page.locator('[data-newer-version]')).toHaveCount(0)

  consoleGuard.allow(/Failed to load resource/)
  const title = /title: (.*)\n/.exec(manifest)![1]!
  await cursorBehind(page, 'agent-package.yaml', `title: ${title}`)
  await page.keyboard.type(' of mine')
  await colleagueSaves(page, org, project, 3, [{ path: 'agent-package.yaml', content: manifest.replace(`title: ${title}\n`, `title: ${title} of theirs\n`) }])
  await page.keyboard.press('Control+s')
  await expect(page.locator('[data-code-conflict]')).toBeVisible()
  await expect(text(page, 'agent-package.yaml')).toContainText(`${title} of mine`)
  const now = await filesOf(page, org, project)
  expect(now.version).toBe(4)
  expect(now.files.get('agent-package.yaml')).toContain(`${title} of theirs`)
})

test('with the keyboard only, on a phone, for a screen reader, and as a viewer', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND, 3))
  await expect(page.locator('[data-code-place]')).toHaveText(en('studio.code.place', { line: 3, column: 1 }))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.reload()
    await expect(text(page, REFUND)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(colorScheme === 'dark')
    await expectNoSeriousViolations(page)
  }
  // Tab indents, Escape leaves, and Tab goes on from there
  await text(page, REFUND).focus()
  await page.keyboard.press('Tab')
  await expect(bar(page)).toBeVisible()
  await expect(text(page, REFUND)).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Control+z')
  await expect(bar(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-tab-moves]')).toBeFocused()
  await page.keyboard.press('Space')
  await page.keyboard.press('Shift+Tab')
  await expect(text(page, REFUND)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-tab-moves]')).toBeFocused()
  await expect(bar(page)).toHaveCount(0)
  // Escape closes the search first
  await text(page, REFUND).focus()
  await page.keyboard.press('Control+f')
  await expect(page.locator('.cm-search')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-search')).toHaveCount(0)
  await expect(text(page, REFUND)).toBeFocused()
  // Saving from the bar: the focus goes to what it says
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # العربية 中文 😀')
  await page.locator('[data-save-code]').focus()
  await page.keyboard.press('Enter')
  await saved(page, 2)
  await expect(page.locator('[data-code-saved]')).toBeFocused()
  expect((await filesOf(page, org, project)).files.get(REFUND)).toContain('id: refund # العربية 中文 😀\n')

  await page.setViewportSize({ width: 320, height: 640 })
  await expect(page.locator('[data-choose-file]')).toBeVisible()
  await page.locator('[data-choose-file]').selectOption('agent-package.yaml')
  await expect(text(page, 'agent-package.yaml')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the code at 320 px')
  await page.screenshot({ path: test.info().outputPath('phone.png') })
  await page.setViewportSize({ width: 1280, height: 800 })

  await signInAs(page, 'viewer@acme.test')
  await page.goto(codePath(org, project, REFUND))
  await expect(page.locator('[data-only-read]')).toBeVisible()
  await text(page, REFUND).focus()
  await page.keyboard.type('x')
  await page.keyboard.press('Control+s')
  await expect(text(page, REFUND)).not.toContainText('xid')
  await expect(bar(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
})
