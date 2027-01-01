/**
 * New files, files that go, and words in all files (STU-6) on the local stack:
 *
 * - A new file of each kind lands in its folder and names what the package has. The check reads it, and it is saved with the rest.
 * - The questions before it with the keyboard only: a name that cannot be, one that is there already, the longest one and one letter more.
 * - A saved file that is deleted can be taken back until the next save. One that was never saved asks first.
 * - Words are found in what is saved and in what is not, in any script. A place selects its words. A viewer finds them too, and gets no
 *   button that changes something.
 * - axe in both themes, and a phone of 320 px.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { bar, codePath, cursorBehind, filesOf, REFUND, saved, text } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, noGaps, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const MANIFEST = 'agent-package.yaml'
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const listed = (page: Page, file: string) => page.locator(`[data-code-file="${file}"]`)
const newButton = (page: Page) => page.locator('[data-new-file]')
const find = (page: Page) => page.locator('[data-find-in-files]')
const found = (page: Page) => page.locator('[data-found]')

async function makeFile(page: Page, kind: string, name?: string | ((suggested: string) => string)): Promise<void> {
  await newButton(page).click()
  await page.locator('[data-new-kind]').selectOption(kind)
  const field = page.locator('[data-new-name]')
  if (name !== undefined) await field.fill(typeof name === 'string' ? name : name(await field.inputValue()))
  await dialog(page, 'new-file').getByRole('button', { name: en('studio.code.newFile.make') }).click()
  await expect(dialog(page, 'new-file')).toHaveCount(0)
}
const typed = (page: Page) => page.evaluate(() => window.getSelection()?.toString())

test('a new file of each kind lands in its folder, names what the package has, and is saved with the others', async ({ page, org }) => {
  await noGaps(page.request, org)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND))
  await expect(text(page, REFUND)).toBeVisible()
  // The kind of the open file is the first choice, and what a package has once is offered only when it is missing
  await newButton(page).click()
  await expect(page.locator('[data-new-kind]')).toHaveValue('workflows')
  const offered = () => page.locator('[data-new-kind] option').evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value))
  // Kinds that came with a group of new parts are not offered while its switch is off
  expect((await offered()).sort()).toEqual(['actions', 'agents', 'documents', 'facts', 'links', 'objects', 'policies', 'reads', 'rules', 'skills', 'tests', 'workflows'])
  for (const group of ['dat', 'lib', 'qua'] as const) await setGaps(page.request, org, group, true)
  await page.reload()
  await expect(text(page, REFUND)).toBeVisible()
  await newButton(page).click()
  const kinds = await offered()
  expect(kinds.sort()).toEqual(['actions', 'agents', 'documents', 'examples', 'facts', 'judges', 'links', 'numbers', 'objects', 'personas', 'policies', 'reads', 'rules', 'skillFiles', 'skills', 'tables', 'tests', 'wishes', 'workflows'])
  await page.keyboard.press('Escape')

  const places: Record<string, string> = {}
  for (const kind of kinds) {
    // A file of a skill is named by its path in the folder of a skill, which stands there already
    await makeFile(page, kind, kind === 'skillFiles' ? (folder) => `${folder}prices.csv` : () => `new-${kind}`)
    await expect(newButton(page)).toBeVisible()
    const file = new URL(page.url()).searchParams.get('file')!
    places[kind] = file
    await expect(text(page, file)).toBeFocused()
    await expect(listed(page, file)).toHaveAttribute('data-mark', 'new')
  }
  expect(places).toEqual({
    actions: 'ontology/actions/new-actions.yaml', agents: 'agents/new-agents.yaml', documents: 'documents/new-documents.md', examples: 'ontology/examples/new-examples.yaml', facts: 'facts/new-facts.yaml', judges: 'judges/new-judges.yaml', links: 'ontology/links/new-links.yaml', numbers: 'ontology/numbers/new-numbers.yaml', objects: 'ontology/objects/new-objects.yaml', personas: 'personas/new-personas.yaml', policies: 'policies/new-policies.cedar',
    reads: 'ontology/reads/new-reads.yaml', rules: 'ontology/rules/new-rules.yaml', skillFiles: expect.stringMatching(/^skills\/[a-z-]+\/references\/prices\.csv$/), skills: 'skills/new-skills/SKILL.md', tables: 'tables/new-tables.csv', tests: 'tests/new-tests.yaml', wishes: 'wishes/new-wishes.yaml', workflows: 'workflows/new-workflows.yaml',
  })
  await expect(bar(page)).toHaveAttribute('data-save-bar', String(kinds.length))
  await bar(page).locator('[data-save-code]').click()
  await saved(page, 2)
  const { files } = await filesOf(page, org, project)
  for (const file of Object.values(places)) expect(files.has(file), file).toBe(true)
  expect(files.get('agents/new-agents.yaml')).toContain('id: new-agents\ntitle: New agents\n')
  // The first object, connection and owner of the package
  const firstObject = [...files.keys()].filter((file) => file.startsWith('ontology/objects/')).sort()[0]!.slice('ontology/objects/'.length, -'.yaml'.length)
  expect(files.get('ontology/reads/new-reads.yaml')).toMatch(new RegExp(`\\nobject: ${firstObject}\\nconnection: ledgerly\\n[^]*\\nowner: role:finance-head\\n`))
  // It is a file like any other after a reload
  await page.reload()
  await expect(listed(page, 'agents/new-agents.yaml')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
})

test('the questions before a new file: names that cannot be, the longest one, and the keyboard only', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, 'agents/letter-reader.yaml'))
  await expect(text(page, 'agents/letter-reader.yaml')).toBeVisible()
  await newButton(page).focus()
  await page.keyboard.press('Enter')
  const name = page.locator('[data-new-name]')
  const error = dialog(page, 'new-file').locator('p[id$="-name-error"]')
  await expect(page.locator('[data-new-kind]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(name).toBeFocused()
  // Nothing is wrong before anything was asked for
  await expect(error).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(error).toBeVisible()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  for (const wrong of ['Refund Letters', 'رد المبلغ', '退款', '🙂', '../../etc', 'letter-reader']) {
    await name.fill(wrong)
    await expect(error, wrong).toBeVisible()
    await expect(page.locator('[data-new-path]')).toHaveCount(0)
  }
  await expect(error).toHaveText(en('studio.code.newFile.exists'))
  await name.fill('Refund Letters')
  await expect(error).toContainText('"refund-letters"')
  await expectNoSeriousViolations(page)
  await name.fill('a'.repeat(65))
  await expect(error).toBeVisible()
  await name.fill('a'.repeat(64))
  await expect(page.locator('[data-new-path]')).toHaveAttribute('data-new-path', `agents/${'a'.repeat(64)}.yaml`)
  // Escape makes nothing, and the focus is where it was
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'new-file')).toHaveCount(0)
  await expect(newButton(page)).toBeFocused()
  await expect(bar(page)).toHaveCount(0)
  await page.keyboard.press('Enter')
  // a moment later the long name of before stands in it again (`shell/left-typing.ts`)
  await expect(name).toBeVisible()
  await name.fill('second-reader')
  // The keys of the page do nothing behind a question
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(name).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(text(page, 'agents/second-reader.yaml')).toBeFocused()

  await page.setViewportSize({ width: 320, height: 640 })
  await newButton(page).click()
  await name.fill('a'.repeat(64))
  await expectNoSidewaysScroll(page, 'the questions before a new file at 320 px')
  const box = await dialog(page, 'new-file').evaluate((one) => ({ scroll: one.scrollWidth, client: one.clientWidth }))
  expect(box.scroll).toBeLessThanOrEqual(box.client + 1)
})

test('a deleted file can be taken back until the next save, and one that was never saved asks first', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const reader = 'agents/letter-reader.yaml'
  await page.goto(codePath(org, project, reader))
  await expect(text(page, reader)).toBeVisible()
  const remove = page.locator('[data-delete-file]')
  await remove.click()
  await expect(page.locator('[data-take-back]')).toBeFocused()
  await expect(page.locator('[data-no-file]')).toHaveText(en('studio.code.isDeleted', { file: reader }))
  await expect(listed(page, reader)).toHaveAttribute('data-mark', 'deleted')
  await expect(remove).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Enter')
  await expect(text(page, reader)).toBeFocused()
  await expect(bar(page)).toHaveCount(0)
  // The first new file of this kind takes the name that has become free
  await remove.click()
  await makeFile(page, 'agents', 'letter-reader')
  await expect(listed(page, reader)).toHaveAttribute('data-mark', 'changed')
  await expect(text(page, reader)).toContainText('Write here who the agent is')

  await makeFile(page, 'agents', 'not-saved')
  await cursorBehind(page, 'agents/not-saved.yaml', 'title: Not saved')
  await page.keyboard.type(' yet')
  await remove.click()
  await dialog(page, 'drop-file').getByRole('button', { name: en('studio.code.drop.keep') }).click()
  await expect(text(page, 'agents/not-saved.yaml')).toContainText('title: Not saved yet')
  await remove.click()
  await dialog(page, 'drop-file').getByRole('button', { name: en('studio.code.drop.go') }).click()
  await expect(listed(page, 'agents/not-saved.yaml')).toHaveCount(0)
  // The one beside it is open, with the focus
  await expect(page.locator('[data-code-text]')).toBeFocused()
  await expect(bar(page)).toHaveAttribute('data-save-bar', '1')
  // The same name again begins anew
  await makeFile(page, 'agents', 'not-saved')
  await expect(text(page, 'agents/not-saved.yaml')).not.toContainText('Not saved yet')
  await remove.click()
  await dialog(page, 'drop-file').getByRole('button', { name: en('studio.code.drop.go') }).click()

  await listed(page, 'connections.yaml').click()
  await remove.click()
  await bar(page).locator('[data-save-code]').click()
  await saved(page, 2)
  expect((await filesOf(page, org, project)).files.has('connections.yaml')).toBe(false)
  // Now that it is missing, it is offered
  await makeFile(page, 'connections')
  await expect(text(page, 'connections.yaml')).toBeFocused()
  await expect(text(page, 'connections.yaml')).toContainText('my-system:')
})

test('words are found in all files, saved or not, and a place selects them', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', [
    ...example('refund'),
    { path: 'skills/letters/SKILL.md', content: '---\nname: letters\ndescription: Letters.\n---\n\nاسترداد المبلغ\n退款 is a refund 🙂\n' },
    { path: 'skills/long/SKILL.md', content: `---\nname: long\ndescription: Long.\n---\n${'many\n'.repeat(700)}` },
  ])
  await page.goto(codePath(org, project, REFUND))
  await expect(text(page, REFUND)).toBeVisible()
  await cursorBehind(page, REFUND, 'title:')
  await page.keyboard.type(' ZEBRA')
  // From the text with the keyboard, before the letters are saved
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await expect(find(page)).toBeFocused()
  await page.keyboard.type('zebra')
  await expect(found(page)).toHaveAttribute('data-found', '1')
  await expect(found(page)).toHaveText('One place in one file')
  await expect(listed(page, REFUND)).toBeHidden()
  await expectNoSeriousViolations(page)
  // The editor does not open its own search for the same keys
  await expect(page.locator('.cm-search')).toHaveCount(0)
  await page.getByRole('checkbox', { name: en('studio.code.words.matchCase') }).check()
  await expect(found(page)).toHaveText(en('studio.code.find.none'))
  await find(page).press('Escape')
  await expect(find(page)).toHaveValue('')
  await expect(listed(page, REFUND)).toBeVisible()

  // From one file to another one, with the keyboard
  for (const [words, place] of [['المبلغ', '6:8'], ['退款', '7:0'], ['🙂', '7:15']] as const) {
    await find(page).fill(words)
    await expect(found(page)).toHaveAttribute('data-found', '1')
    await page.locator(`[data-found-file="skills/letters/SKILL.md"] [data-found-line="${place}"]`).press('Enter')
    await expect(text(page, 'skills/letters/SKILL.md')).toBeFocused()
    await expect.poll(() => typed(page)).toBe(words)
  }
  // The words are still there, and all of them are selected, so that the next ones replace them
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await page.keyboard.type('many')
  await expect(found(page)).toHaveAttribute('data-found', '700')
  await expect(page.locator('[data-found-line]')).toHaveCount(500)
  await expect(page.locator('[data-found-more]')).toHaveText('200 more places are not listed. Write more of the word.')
  await page.locator('[data-found-line="504:0"]').click()
  await expect(page).toHaveURL(/file=skills%2Flong%2FSKILL\.md&line=504$/)
  await expect(page.locator('[data-code-place]')).toHaveText('Line 504, column 5')
})

test('a viewer finds words and changes nothing, in the dark and on a phone', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.goto(codePath(org, project, MANIFEST))
  await expect(text(page, MANIFEST)).toBeVisible()
  await expect(newButton(page)).toHaveCount(0)
  await expect(page.locator('[data-delete-file]')).toHaveCount(0)
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await find(page).fill('refund')
  await expect(page.locator('[data-found-line]').first()).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(page.locator('[data-choose-file]')).toBeVisible()
  await find(page).fill('refund')
  await expect(page.locator('[data-found-line]').first()).toBeVisible()
  await expectNoSidewaysScroll(page, 'words in all files at 320 px')
  await expectNoSeriousViolations(page)
  await page.locator('[data-found-line]').nth(3).click()
  await expect(page.locator('[data-code-text]')).toBeFocused()
  await expect.poll(async () => (await typed(page))?.toLowerCase()).toBe('refund')
})
