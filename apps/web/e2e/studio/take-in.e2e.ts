/**
 * A project as a file (FLW-8, #2069) on the local stack: saved, taken in by somebody else and in another project, looked at before anything is
 * stored, and refused in words when it is no project. How archives of all kinds are read is tested in packages/agent-spec/src/as-file.
 */
import type { Browser, Page } from '@playwright/test'
import { parse } from 'yaml'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { archive, bytesIn, dialog, DRAWING, fromMac, fromWindows, give, open, rawZip } from './support/as-file.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const [EDITOR, VIEWER] = ['editor@acme.test', 'viewer@acme.test']
const REFUND = example('refund')
const textsOf = (files: readonly TextFile[]) => new Map(files.map(({ path, content }) => [path, content]))
const changed = (files: readonly TextFile[], path: string, from: string, to: string) => files.map((file) => {
  if (file.path !== path) return file
  expect(file.content, `${path} has "${from}"`).toContain(from)
  return { path, content: file.content.replace(from, to) }
})
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const ready = (page: Page) => expect(page.locator('[data-taken-ready]')).toBeVisible()
const refused = (page: Page, why: string) => expect(page.locator(`[data-take-in-refused="${why}"]`)).toBeVisible()
const saveFile = async (page: Page, as: 'zip' | 'tar.gz') => {
  await dialog(page, 'studio-save-as-file').locator(`input[value="${as}"]`).check()
  const [download] = await Promise.all([page.waitForEvent('download'), dialog(page, 'studio-save-as-file').getByRole('button', { name: en('studio.asFile.save.button') }).click()])
  return download
}
async function asPerson(browser: Browser, email: string, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, '/unsubscribe')
    await use(page)
  } finally {
    await context.close()
  }
}
const newProject = async (page: Page, org: Pick<TestOrg, 'slug'>) => {
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-new]').first().click()
  await dialog(page, 'studio-new-project').locator('input[value="file"]').check()
}

test('a colleague gets a project as a file, begins with it, and every file is the same', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  await page.goto(projectPath(org, project))
  await open(page, 'saveAsFile')
  await expect(dialog(page, 'studio-save-as-file')).toContainText(en('studio.asFile.save.about', { version: 1 }))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  const [zip, tar] = [await saveFile(page, 'zip'), await saveFile(page, 'tar.gz')]
  expect([zip.suggestedFilename(), tar.suggestedFilename()]).toEqual(['refund-1.0.0-v1.zip', 'refund-1.0.0-v1.tar.gz'])
  await expect(page.locator('[data-saved-as]')).toContainText('refund-1.0.0-v1.tar.gz')
  await shot(page, 'save-as-file')

  const [zipBytes, tarBytes] = [await bytesIn(zip), await bytesIn(tar)]
  await asPerson(browser, EDITOR, async (theirs) => {
    for (const [name, bytes] of [['refund-1.0.0-v1.zip', zipBytes], ['refund-1.0.0-v1.tar.gz', tarBytes]] as const) {
      await newProject(theirs, org)
      await give(theirs, name, bytes)
      await ready(theirs)
      await expect(theirs.locator('[data-taken-check]')).toHaveAttribute('data-taken-check', /ok|warnings/)
      const title = theirs.locator('#studio-project-title')
      await expect(title).not.toHaveValue('')
      await shot(theirs, `new-from-${name}`)
      await title.fill(`From ${name}`)
      await dialog(theirs, 'studio-new-project').getByRole('button', { name: en('studio.projects.make') }).click()
      await expect(theirs).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}/)
      const id = /projects\/([0-9a-f-]{36})/.exec(theirs.url())![1]!
      expect(new Map((await filesOf(theirs, org, { id })).files)).toEqual(textsOf(REFUND))
    }
  })
})

test('a press while the file is still read is kept: the project is made when that is over, once and with the name of the file, and a file that is none makes nothing', async ({ page, org }) => {
  let go = () => {}
  await page.route(/reading-worker/, async (route) => {
    await new Promise<void>((resolve) => { go = resolve })
    await route.continue()
  })
  let made = 0
  page.on('request', (request) => { if (request.method() === 'POST' && /\/studio\/projects$/.test(request.url())) made += 1 })
  const box = dialog(page, 'studio-new-project')
  const make = box.getByRole('button', { name: en('studio.projects.make') })
  await newProject(page, org)
  // Refused: the words for it stand there, and the button can be pressed again
  await give(page, 'letter.docx', rawZip([{ name: '[Content_Types].xml', content: '<Types/>' }, { name: 'word/document.xml', content: '<w/>' }]))
  await make.click()
  await expect(box.locator('[data-file-kept]')).toHaveText(en('studio.asFile.kept'))
  await expect(make).toBeDisabled()
  await expect(box.locator('[data-file-problem]')).toHaveCount(0)
  go()
  await expect(box.locator('[data-take-in-refused]')).toContainText(en('studio.asFile.other.office'))
  await expect(box.locator('[data-file-kept]')).toHaveText('')
  await expect(make).toBeEnabled()
  expect(made).toBe(0)
  // The dialog anew has a worker of its own. No name is typed: it comes with the file
  await newProject(page, org)
  await give(page, 'refund.zip', archive(REFUND))
  await make.click()
  await expect(box.locator('[data-file-kept]')).toHaveText(en('studio.asFile.kept'))
  await shot(page, 'new-from-a-file-that-is-read')
  go()
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}/)
  const id = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!
  expect(new Map((await filesOf(page, org, { id })).files)).toEqual(textsOf(REFUND))
  expect(made).toBe(1)
})

test('a file goes into a project that is there: first what becomes different, then a new version', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  await page.goto(projectPath(org, project))
  await open(page, 'takeIn')
  const box = dialog(page, 'studio-take-in')
  const save = box.getByRole('button', { name: en('studio.asFile.take.save') })
  await expect(save).toBeDisabled()

  // the same files: nothing to save
  await give(page, 'same.zip', archive(REFUND))
  await expect(box.locator('[data-taken-same]')).toBeVisible()
  await expect(save).toBeDisabled()

  const workflow = REFUND.find(({ path }) => path.startsWith('workflows/'))!
  const gone = REFUND.find(({ path }) => path.startsWith('tests/'))!
  const next = changed(REFUND.filter((file) => file !== gone), workflow.path, 'title: ', 'title: New ')
  await give(page, 'next.zip', fromMac('refund-main', next))
  await ready(page)
  await expect(box.locator('[data-taken-name]')).toContainText('next.zip')
  await expect(box.locator('[data-taken-beside]')).toContainText('refund-main')
  await expect(box.locator('[data-taken="deleted"]')).toContainText(gone.path)
  await expect(box.locator('[data-taken-comparison]')).toHaveAttribute('data-taken-comparison', /[1-9]/)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await shot(page, 'take-in-comparison')
  expect((await filesOf(page, org, project)).version).toBe(1)
  await save.dblclick()
  await expect(box.locator('[data-taken-version="2"]')).toBeFocused()
  const now = await filesOf(page, org, project)
  expect(now.version).toBe(2)
  expect(new Map(now.files)).toEqual(textsOf(next))
  await box.locator('[data-taken-look]').click()
  await expect(page).toHaveURL(/from=1.*to=2|to=2.*from=1/)
})

test('an archive of Windows comes in, and what is no part of a project stays out and is named', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Empty', [])
  await page.goto(projectPath(org, project))
  await open(page, 'takeIn')
  await give(page, 'refund.zip', fromWindows('refund', [...REFUND, { path: 'node_modules/x/index.js', content: 'x' }, { path: 'agents/notes.docx', content: 'x' }]))
  await ready(page)
  await expect(page.locator('[data-taken="left"]')).toHaveAttribute('data-count', '2')
  await expect(page.locator('[data-taken-files]')).toHaveAttribute('data-taken-files', String(REFUND.length))
  await dialog(page, 'studio-take-in').getByRole('button', { name: en('studio.asFile.take.save') }).click()
  await expect(page.locator('[data-taken-version="2"]')).toBeVisible()
  expect(new Map((await filesOf(page, org, project)).files)).toEqual(textsOf(REFUND))
})

test('what is no project is refused in words, and nothing is stored', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  await page.goto(projectPath(org, project))
  await open(page, 'takeIn')
  const box = dialog(page, 'studio-take-in')
  const says = (key: string, values = {}) => expect(box.locator('[data-take-in-refused]')).toContainText(en(key, values))
  await give(page, 'empty.zip', '')
  await says('studio.asFile.refused.empty')
  await give(page, 'half.zip', archive(REFUND).slice(0, 900))
  await says('studio.asFile.refused.damaged')
  await give(page, 'letter.docx', rawZip([{ name: '[Content_Types].xml', content: '<Types/>' }, { name: 'word/document.xml', content: '<w/>' }]))
  await says('studio.asFile.other.office')
  await give(page, 'flow.json', '{"nodes":[],"connections":{}}')
  await says('studio.asFile.other.json')
  await give(page, 'photos.zip', rawZip([{ name: 'a.jpg' }, { name: 'b.jpg' }]))
  await refused(page, 'no_package')
  await give(page, 'locked.zip', rawZip([{ name: 'agent-package.yaml', content: 'x', flags: 1 }]))
  await says('studio.asFile.refused.locked')
  // a file that nobody can read, with its place
  const withHead = (more: string) => archive(REFUND.map((file) => (file.path === 'agent-package.yaml' ? { ...file, content: `${file.content}\n${more}\n` } : file)))
  await give(page, 'twice.zip', withHead('format: 1'))
  await refused(page, 'files')
  await expect(box.locator('[data-taken-problems="1"]')).toContainText('agent-package.yaml')
  await expect(box.getByRole('button', { name: en('studio.asFile.take.save') })).toBeDisabled()
  // a mistake that a draft may have: it is named too, and the file may come in
  await give(page, 'field.zip', withHead('no_such_field: 1'))
  await ready(page)
  await expect(box.locator('[data-taken-check="errors"]')).toContainText('agent-package.yaml')
  await shot(page, 'take-in-mistakes')
  // 500 MB: said by its size, before anything of it is read
  await page.evaluate(() => {
    const file = new File([''], 'huge.zip')
    Object.defineProperty(file, 'size', { value: 500 * 1024 * 1024 })
    const input = document.querySelector<HTMLInputElement>('[data-take-in-file]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await refused(page, 'too_large')
  expect((await filesOf(page, org, project)).version).toBe(1)
})

test('a drawing of a procedure comes in as a draft, with a note at each step that says more than a workflow can', async ({ page, org }) => {
  await newProject(page, org)
  await give(page, 'goods.bpmn', DRAWING)
  await ready(page)
  await expect(page.locator('[data-taken-flow="goods-come-back"]')).toBeVisible()
  await expect(page.locator('#studio-project-title')).toHaveValue('Goods come back')
  await shot(page, 'new-from-bpmn')
  await dialog(page, 'studio-new-project').getByRole('button', { name: en('studio.projects.make') }).click()
  await expect(page.locator('[data-canvas-picture]')).toBeVisible()
  await shot(page, 'bpmn-on-the-canvas')
  const id = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!
  const { files } = await filesOf(page, org, { id })
  expect([...files.keys()].filter((path) => path.startsWith('workflows/'))).toEqual(['workflows/goods-come-back.yaml'])
  // What stood beside the drawing is a text, whatever signs are in it
  expect(parse(files.get('notes/goods-come-back-look-at-the-goods.yaml')!)).toMatchObject({ at: { step: 'look-at-the-goods' }, text: expect.stringContaining('Ask \\*\\*Ben\\*\\* what "whole" means for \\<b\\>shoes') })
})

test('somebody else saves the same place meanwhile: nothing is written over, and the comparison is made again', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/409 \(Conflict\)/)
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  const { path } = REFUND.find((file) => file.path.startsWith('workflows/'))!
  await page.goto(projectPath(org, project))
  await open(page, 'takeIn')
  await give(page, 'mine.zip', archive(changed(REFUND, path, 'title: ', 'title: Mine ')))
  await ready(page)
  await colleagueSaves(page, org, project, 1, changed(REFUND, path, 'title: ', 'title: Theirs ').filter((file) => file.path === path))
  // the page behind the dialog has it already, and the person still reads the comparison with what was there before
  await expect(page.getByText(/Version 2 by /)).toHaveCount(1)
  await expect(page.locator('[data-taken-comparison]')).not.toContainText('Theirs')
  const save = dialog(page, 'studio-take-in').getByRole('button', { name: en('studio.asFile.take.save') })
  await save.click()
  await expect(page.locator('[data-take-in-newer]')).toBeVisible()
  expect((await filesOf(page, org, project)).files.get(path)).toContain('title: Theirs ')
  await ready(page)
  await expect(page.locator('[data-taken-comparison]')).toContainText('Theirs')
  await shot(page, 'take-in-newer')
  await save.click()
  await expect(page.locator('[data-taken-version="3"]')).toBeVisible()
  expect((await filesOf(page, org, project)).files.get(path)).toContain('title: Mine ')
})

test('a Viewer saves a file and takes none in, and with the switch off nobody sees either', async ({ page, org, addMember, browser }) => {
  await addMember(org, VIEWER, 'viewer')
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  await asPerson(browser, VIEWER, async (theirs) => {
    await theirs.goto(projectPath(org, project))
    await theirs.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
    await expect(theirs.locator('[data-project-action="takeIn"]')).toHaveCount(0)
    await theirs.locator('[data-project-action="saveAsFile"]').click()
    expect((await saveFile(theirs, 'zip')).suggestedFilename()).toBe('refund-1.0.0-v1.zip')
  })
  await setGaps(page.request, org, 'flw', false)
  await page.goto(projectPath(org, project))
  await page.getByRole('button', { name: en('studio.project.menu'), exact: true }).click()
  await expect(page.locator('[data-project-action="copy"]')).toBeVisible()
  await expect(page.locator('[data-project-action="takeIn"], [data-project-action="saveAsFile"]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/studio`)
  await page.getByRole('button', { name: en('studio.projects.new') }).first().click()
  await expect(dialog(page, 'studio-new-project').locator('input[value="empty"]')).toBeVisible()
  await expect(dialog(page, 'studio-new-project').locator('input[value="file"]')).toHaveCount(0)
})

test('on a phone, with the keyboard: a file is chosen and taken in, and nothing is wider than the window', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', REFUND)
  const { path } = REFUND.find((file) => file.path.startsWith('workflows/'))!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    await page.goto(projectPath(org, project))
    // asked for before the key: the browser takes a moment to hand a chooser over, and a single key is faster than that
    const chosen = page.waitForEvent('filechooser')
    await open(page, 'takeIn')
    const choose = page.locator('[data-take-in-choose]')
    await choose.focus()
    await expect(choose).toBeFocused()
    await page.keyboard.press('Enter')
    const chooser = await chosen
    await chooser.setFiles({ name: 'next.zip', mimeType: 'application/zip', buffer: Buffer.from(archive(changed(REFUND, path, 'title: ', `title: On ${width} `))) })
    await ready(page)
    await expectNoSidewaysScroll(page, `take in at ${width}`)
    const wide = await dialog(page, 'studio-take-in').evaluate((box) => [...box.querySelectorAll('*')].filter((one) => one.getBoundingClientRect().right > box.getBoundingClientRect().right + 1).length)
    expect(wide).toBe(0)
    await shot(page, `take-in-${width}`)
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'studio-take-in')).toHaveCount(0)
  }
})
