/**
 * The files of a project as text (STU-6) on the local stack:
 *
 * - A step changed in the text is in the picture after saving, with the comment and the line ends that the file had. Two presses make one
 *   version, and what is typed while a save is on its way stays. The same for each kind of step, and the other way round.
 * - Leaving with changes asks first: by a link, by Back, by signing out, and when the tab closes. A closed tab loses nothing: the same
 *   person is offered the changes in this browser, nobody else is, and signing out deletes them.
 * - Letters that arrive after the text: the numbers stay beside their lines, and a click is in the line that was clicked.
 * - A file that nobody can read stays a draft and is not saved. A save that fails keeps the text.
 * - Two people: changes of different files are put together, and those of the same place are refused without losing one.
 * - The keyboard, screen readers (axe) in both themes, a phone of 320 px; a viewer; a project that was deleted meanwhile.
 */
import type { Locator, Page } from '@playwright/test'
import { edit } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { STEP_KINDS, type StepKind } from '@nexgile/agent-spec/schema'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { bar, codePath, colleagueSaves, cursorBehind, filesOf, REFUND, saved, text } from './support/code.ts'
import { deletedBeforePress, example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const HEAD = 'agent-package.yaml'
const leave = (page: Page) => page.locator('[data-settings-dialog="leave-code"]')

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
  let goOn = () => {}
  const isTyped = new Promise<void>((resolve) => (goOn = resolve))
  await page.route('**/versions', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    sent++
    await isTyped
    await route.continue()
  })
  await page.getByLabel(en('studio.code.message')).fill('The title says when')
  await page.locator('[data-save-code]').dblclick()
  // what is typed before that is still part of the save: the check looks at the text first
  await expect.poll(() => sent).toBe(1)
  await cursorBehind(page, REFUND, `${title} at once`)
  await page.keyboard.type('!')
  goOn()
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

/** Of each kind of step one, with words of its text, what is written instead, and what its card says then. */
const EACH_KIND: readonly (readonly [kind: StepKind, step: string, words: string, instead: string, card: string])[] = [
  ['agent', 'think', 'title: Think', 'title: Think twice', 'Think twice'],
  ['read', 'look', 'title: Look, description', 'title: Look it up, description', 'Look it up'],
  ['rule', 'judge', 'title: Judge', 'title: Judge it', 'Judge it'],
  ['action', 'close', 'title: Close', 'title: Close it', 'Close it'],
  ['ask', 'ask', 'deadline: 1h', 'deadline: 2h', 'After 2 hours (only working hours count) without an answer'],
  ['choose', 'fork', 'title: Fork', 'title: Two ways', 'Two ways'],
  ['parallel', 'both', 'title: Both', 'title: Side by side', 'Side by side'],
  ['each', 'every', 'max: 10', 'max: 12', 'at most 12'],
  ['repeat', 'again', 'max: 2\n', 'max: 3\n', 'at most 3 times'],
  ['wait', 'rest', 'for: 1h', 'for: 3h', '3 hours'],
  ['data', 'reshape', 'base64_encode', 'url_encode', 'texts for addresses'],
  ['script', 'counted', 'title: Count again', 'title: Count it once more', 'Count it once more'],
  ['write-file', 'table', 'as: csv', 'as: xlsx', 'an Excel workbook'],
  ['code', 'compute', 'function: sum', 'function: add', 'add in own'],
  ['classify', 'sort', 'title: Near', 'title: Close by', 'Close by or Far'],
  ['rank', 'best', 'by: The shortest one', 'by: The longest one', 'The longest one first.'],
  ['improve', 'better', 'good_from: "4.5"', 'good_from: "4.25"', 'good from 4.25'],
  ['plan', 'shared', 'max: 6', 'max: 7', 'at most 7 in all'],
  ['computer', 'office', 'timeout: 5m, on_failure: stop }', 'timeout: 6m, on_failure: stop }', '2 sites · 6 minutes'],
  ['workbench', 'bench', 'image: node', 'image: java', 'Java · 1 site · 10 minutes'],
  ['remember', 'one-more', 'add: 1', 'add: 2', 'Adds 2 to “rounds”'],
  ['keep-in-knowledge', 'kept', 'key: "order-${input.orderId}", name', 'key: "letter-${input.orderId}", name', 'shop-rules · key: letter-'],
  ['protect', 'locked', 'key: order-box', 'key: letter-box', 'encrypt · key “letter-box”'],
  ['workflow', 'more', 'title: More', 'title: More of it', 'More of it'],
  ['end', 'over', 'result: closed', 'result: shut', 'Result: shut'],
]
/** Kinds that are younger than the example, whose digest stays as it is. They stand before its last step. */
const YOUNGER = '  - { id: reshape, title: Reshape, kind: data, after: [compute], results: { number: "base64_encode(${input.orderId})" } }\n  - { id: one-more, title: One more, kind: remember, name: rounds, add: 1 }\n  - { id: locked, title: Lock it, kind: protect, do: encrypt, way: aes-256-gcm, key: order-box, value: "${input.orderId}" }\n'
const KEPT = 'kept: { rounds: { schema: { type: integer }, begin: 0, keep: 30d } }\n'

test('each kind of step: what is written in the text is in the picture, and what the picture changes is in the text', async ({ page, org }) => {
  // Every kind once in the text, and a page for each: 100 seconds in Firefox on a machine with nothing else to do
  test.setTimeout(300_000)
  expect(EACH_KIND.map(([kind]) => kind)).toEqual([...STEP_KINDS])
  const EVERYTHING = 'workflows/everything.yaml'
  const files = example('everything').map((file) => (file.path === EVERYTHING ? { ...file, content: file.content.replace('\nsteps:\n', `\n${KEPT}steps:\n`).replace('  - { id: over,', `${YOUNGER}  - { id: over,`) } : file))
  const before = files.find(({ path }) => path === EVERYTHING)!.content
  const project = await makeProject(page.request, org, 'Everything', files)
  await page.goto(codePath(org, project, EVERYTHING))
  await expect(text(page, EVERYTHING)).toBeVisible()
  let after = before
  for (const [, step, words, instead] of EACH_KIND) {
    const at = after.indexOf(words, after.search(new RegExp(`id: ${step}\\b`)))
    const line = after.slice(0, at).split('\n').length
    after = after.slice(0, at) + instead + after.slice(at + words.length)
    // Found among all files, selected, and written over
    await page.keyboard.press('ControlOrMeta+Shift+f')
    await page.keyboard.insertText(words.trim())
    await page.locator(`[data-found-file="${EVERYTHING}"] [data-found-line^="${line}:"]`).click()
    await expect(text(page, EVERYTHING)).toBeFocused()
    await page.keyboard.insertText(instead.trim())
  }
  await bar(page).locator('[data-save-code]').click()
  await saved(page, 2)
  expect((await filesOf(page, org, project)).files.get(EVERYTHING)).toBe(after)
  await page.locator('[data-show-in-picture]').click()
  for (const [kind, step, , , card] of EACH_KIND) await expect(page.locator(`[data-step="${step}"]`), kind).toContainText(card)

  // The other way round: each step is changed by the command with which the picture changes one, and saved as a version. Its text is at the step
  let changed: PackageFiles = new Map([[EVERYTHING, new TextEncoder().encode(after)]])
  for (const [kind, step] of EACH_KIND) {
    const done = edit(changed, { do: 'setField', file: EVERYTHING, step, path: ['title'], value: `From the picture, ${kind}` })
    if (!done.ok) throw new Error(`${kind}: ${done.problem.message}`)
    changed = done.files
  }
  await colleagueSaves(page, org, project, 2, [{ path: EVERYTHING, content: new TextDecoder().decode(changed.get(EVERYTHING)) }])
  await page.reload()
  for (const [kind, step] of EACH_KIND) {
    await page.goto(projectPath(org, project, { workflow: 'everything', step }))
    const details = page.locator(`[data-step-details="${step}"]`)
    await expect(details, kind).toBeVisible()
    await expect(page.locator(`[data-step="${step}"]`), kind).toContainText(`From the picture, ${kind}`)
    await details.locator(`[data-show-in-code="${EVERYTHING}"]`).click()
    await expect(text(page, EVERYTHING)).toBeVisible()
    await expect(page.locator('.cm-activeLine'), kind).toContainText(`id: ${step}`)
    await expect(text(page, EVERYTHING), kind).toContainText(`From the picture, ${kind}`)
  }
})

test('letters that come later than the text: a click is still in the line that a person sees', async ({ page, org }) => {
  // With other letters some of these lines need a second line on the page
  const long = Array.from({ length: 12 }, (_, index) => `# ${'x'.repeat(118 + index)}\n`).join('')
  const files = example('refund').map((file) => (file.path === HEAD ? { ...file, content: `${long}${file.content}` } : file))
  const project = await makeProject(page.request, org, 'Refunds', files)
  let come = () => {}
  const areThere = new Promise<void>((resolve) => { come = resolve })
  await page.route(/jetbrains-mono[^/]*\.woff2/, async (route) => {
    await areThere
    await route.continue()
  })
  // Until then every machine takes letters of another width
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--font-mono', '"JetBrains Mono", serif')))
  await page.goto(codePath(org, project, HEAD), { waitUntil: 'commit' })
  await expect(text(page, HEAD)).toBeVisible()
  const named = text(page, HEAD).locator('.cm-line', { hasText: /^name:/ })
  const top = async (one: Locator) => (await one.boundingBox())!.y
  const before = await top(named)
  come()
  await expect.poll(() => top(named)).toBeGreaterThan(before + 100)
  const line = files.find(({ path }) => path === HEAD)!.content.split('\n').findIndex((one) => one.startsWith('name:')) + 1
  // Its number stands beside it, and the cursor goes there
  const number = page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: new RegExp(`^${line}$`) })
  await expect.poll(async () => Math.abs(await top(named) - await top(number))).toBeLessThan(3)
  await named.click()
  await expect(page.locator('[data-code-place]')).toContainText(en('studio.code.place', { line, column: 1 }).split(',')[0]!)
})

test('the text that is opened again and again leaves no rules behind in the page, which may stay open all day', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(projectPath(org, project))
  const open = async () => {
    await page.locator('[data-project-view="code"]').click()
    await expect(text(page, HEAD)).toBeVisible()
    await page.locator(`[data-code-file="${REFUND}"]`).click()
    await expect(text(page, REFUND)).toBeVisible()
    await page.locator('[data-project-view="documents"]').click()
    await expect(text(page, REFUND)).toHaveCount(0)
  }
  // The editor puts the rules of each theme into the document, with a name of its own that begins with ͼ, and never takes them away
  const rules = () => page.evaluate(() => [...document.styleSheets].flatMap(({ cssRules }) => [...cssRules]).filter(({ cssText }) => cssText.includes('\u037c')).length)
  for (let times = 0; times < 2; times++) await open()
  const before = await rules()
  expect(before).toBeGreaterThan(0)
  for (let times = 0; times < 4; times++) await open()
  expect(await rules()).toBe(before)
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
  await signInAs(page, 'editor@acme.test', '/unsubscribe')
  await page.goto(codePath(org, project))
  await expect(text(page, 'agent-package.yaml')).toBeVisible()
  await expect(page.locator('[data-studio-code]')).toBeVisible()
  await expect(page.locator('[data-kept-draft]')).toHaveCount(0)

  // Back to the first person, in two tabs: what one goes on with is not offered by the other, and "save and leave" makes a version
  await signInAs(page, org.owner.email, '/unsubscribe')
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
  // the page can still be loaded once more, which ends a question to the one before
  await expect(async () => expect(await kept()).not.toContain('nexgile-studio-drafts')).toPass({ timeout: 10_000 })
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
  await deletedBeforePress(page.locator('[data-save-code]'), org, project)
  await expect(page.locator('[data-project-deleted]')).toBeVisible()
  await page.locator('[data-project-deleted]').getByRole('button').click()
  await page.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
  await expect(text(page, REFUND)).toContainText('# ok, too')
})

test('two people: different files are put together, the same place is asked about, and nobody loses a word', async ({ page, org, consoleGuard }) => {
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
  // The same place: a question, and more of it in `code-together.e2e.ts`
  await expect(page.locator('[data-to-decide="1"]')).toBeVisible()
  await expect(page.locator('[data-their-text]')).toContainText(`${title} of theirs`)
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
  // Back in the text, the cursor is where it was: also when the lines were made anew meanwhile, and the browser left its own behind the last one
  await text(page, REFUND).evaluate((lines) => {
    const here = document.activeElement as HTMLElement
    getSelection()!.collapse(lines, lines.childNodes.length)
    // Chromium goes on with Tab from where its cursor was put last
    here.blur()
    here.focus()
  })
  await page.keyboard.press('Shift+Tab')
  await expect(text(page, REFUND)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-code-place]')).toHaveText(en('studio.code.place', { line: 3, column: 2 }))
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('[data-code-place]')).toHaveText(en('studio.code.place', { line: 3, column: 1 }))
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

  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.goto(codePath(org, project, REFUND))
  await expect(page.locator('[data-only-read]')).toBeVisible()
  await text(page, REFUND).focus()
  await page.keyboard.type('x')
  await page.keyboard.press('Control+s')
  await expect(text(page, REFUND)).not.toContainText('xid')
  await expect(bar(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
})
