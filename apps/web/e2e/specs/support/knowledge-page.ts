/**
 * The Knowledge page of a project for the tests that hold on both: on the page of today every file is a row with everything in it; on the
 * new screens (KNW-1) the files are the rows of a tree, and everything about a file stands on its own page. A test says what it wants of a
 * file or of the search, and this says where that is.
 */
import type { Locator, Page } from '@playwright/test'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { showTab } from './side-panel.ts'
import { barTitle, dialogOf, giveName, homeOf, rowOf } from './knowledge-shop.ts'
import { collabStatus, editorContent, pasteHtml } from './spec-editor.ts'
import { expect, HAS_NEW_SCREENS, openShown, type SpecsTeam } from './specs-fixtures.ts'

/** Under this width the frame of a page shows one part at a time (`document-frame.ts`). */
const PHONE_UNDER_PX = 640

/** Whether the page is the one with the tree. The knowledge of the organisation, in its settings, is a list on both. */
const hasTree = (page: Page): boolean => HAS_NEW_SCREENS && !page.url().includes('/settings/')

/**
 * What the page asks for about a file, a page or a folder that was just deleted: it hears of the deletion, at times before the answer to its own request, and
 * looks once more. A test that deletes files lets the browser's note about the 404 through (`consoleGuard.allow`).
 */
export const GONE_FILE = /\/((knowledge|meetings|old-specs-of\/files)\/[0-9a-f-]{36}|documents\/[0-9a-f-]{36}\/restricted-sources|tree\?(of=ours&)?in=[0-9a-f-]{36})$/

/** Everything of the page: what is found, what is connected and what is said stand in here. */
export const panel = (page: Page): Locator => page.locator('[data-knowledge-panel], [data-document-frame]')

/** What is known of the file with this name and what can be done with it: its row, or its page once `openFile` opened it. */
export const row = (page: Page, name: string): Locator =>
  hasTree(page)
    ? panel(page).filter({ has: page.locator('[data-bar-part="title"]').getByText(name, { exact: true }) })
    : page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]').getByText(name, { exact: true }) })

/** The line of the file in the list, whatever is open beside it. */
export const listed = (page: Page, name: string): Locator => (hasTree(page) ? rowOf(page, name) : row(page, name))

/** Every file in the list; on the new screens those of the folders that are open. */
export const everyFile = (page: Page): Locator => page.locator(hasTree(page) ? '.document-tree > [data-kind="item"]' : '[data-knowledge-file]')

/** The tree has its first rows and what is connected, or says that there is nothing. */
const treeIsRead = (page: Page) => expect(page.locator('[data-knowledge-tree="ready"]')).toBeVisible()

/** Opens every folder of the tree, and what is connected. */
async function openFolders(page: Page): Promise<void> {
  await treeIsRead(page)
  const closed = page.locator('.document-tree > [aria-expanded="false"]')
  const waiting = page.locator('.document-tree > [data-kind="waiting"]')
  // what the person had left open is still being read after a reload
  await expect(waiting).toHaveCount(0)
  while ((await closed.count()) > 0) {
    await closed.first().locator('[data-tree-toggle]').click()
    await expect(waiting).toHaveCount(0)
  }
}

/** How many files the person sees in the list, with those of its folders and of what is connected. */
export async function filesHere(page: Page): Promise<number> {
  if (hasTree(page)) {
    await showList(page)
    await openFolders(page)
  } else await expect(everyFile(page).or(empty(page)).first()).toBeVisible()
  return everyFile(page).count()
}

/** What stands there while the place has no file. */
export const empty = (page: Page): Locator => page.locator(hasTree(page) ? '[data-knowledge-tree-empty]' : '[data-knowledge-empty]')

/** The button that adds files, for who may change them. */
export const chooseFiles = (page: Page): Locator => (hasTree(page) ? page.getByRole('button', { name: 'Add files', exact: true }) : page.locator('[data-knowledge-choose]'))

/** Opens the list where it is folded away, and takes the words out of its search. */
export async function showList(page: Page): Promise<void> {
  if (!hasTree(page)) return
  const open = page.locator('[data-frame-open-tree]')
  await expect(page.locator('[data-frame-open-tree]:visible, [data-frame-part="tree"]:visible').first()).toBeVisible()
  if (await open.isVisible()) await open.click()
  const words = page.locator('[data-tree-search]')
  if (await words.isVisible()) {
    await words.fill('')
    await page.locator('[data-tree-filter-button]').click()
    await expect(words).toHaveCount(0)
  }
}

/** Goes to the page's beginning, where what needs somebody stands: on the page of today everything stands on one page. */
export async function openStart(page: Page): Promise<void> {
  if (!hasTree(page)) return
  await page.getByRole('link', { name: 'Knowledge', exact: true }).click()
  await expect(barTitle(page)).toHaveText('Knowledge')
}

/** On a phone the list lies over the page of the project: closes it, so that what stands below it can be used. */
export async function showMiddle(page: Page): Promise<void> {
  if (!hasTree(page)) return
  const close = page.locator('[data-frame-close-tree]')
  // a tree that turns out to be empty goes by itself, perhaps just before the press
  await expect(async () => {
    if (await close.isVisible()) await close.click({ timeout: 2_000 })
    await expect(close).toBeHidden({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
}

/** What is known of a file stands in the tab Connections beside it, which in a narrow window lies folded away: opens it. */
export async function showFacts(page: Page): Promise<void> {
  if (!hasTree(page)) return
  // the frame follows a window that has just been made narrow a moment later
  if ((page.viewportSize()?.width ?? PHONE_UNDER_PX) < PHONE_UNDER_PX) await expect(page.locator('[data-document-frame][data-phone]')).toBeVisible()
  await showTab(page, 'connections')
}

/** The same where the panel stands beside the page, which it covers nowhere then. */
async function factsBeside(page: Page): Promise<void> {
  if (await page.locator('[data-frame-tab="connections"]').isVisible()) await showTab(page, 'connections')
}

/** Shows the file: its row is there, or its page is open. The list of today has the files of every folder, so the folders of the tree are opened for it. */
export async function openFile(page: Page, name: string, timeout = 60_000): Promise<Locator> {
  if (hasTree(page) && !(await row(page, name).isVisible())) {
    const its = rowOf(page, name).getByRole('link')
    await expect(async () => {
      await showList(page)
      if (!(await its.isVisible())) await openFolders(page)
      await its.click({ timeout: 1_000 })
    }).toPass({ timeout })
    await expect(barTitle(page)).toHaveText(name)
  }
  await expect(row(page, name)).toBeVisible({ timeout })
  if (hasTree(page)) await factsBeside(page)
  return row(page, name)
}

/** Waits until the file was read, or until it says why it was not. */
export async function expectStatus(page: Page, name: string, status: KnowledgeFile['status'], timeout = 60_000): Promise<Locator> {
  const file = await openFile(page, name, timeout)
  if (hasTree(page)) await expect(file.locator('[data-knowledge-file-status]')).toHaveAttribute('data-knowledge-file-status', status, { timeout })
  else await expect(file).toHaveAttribute('data-knowledge-file-status', status, { timeout })
  return file
}

/** Waits until this version of the file is the newest. */
export async function expectVersion(page: Page, name: string, version: number, timeout = 60_000): Promise<void> {
  const file = await openFile(page, name)
  if (hasTree(page)) await expect(file.locator('[data-knowledge-fact="version"] dd')).toHaveText(String(version), { timeout })
  else await expect(file.locator('[data-knowledge-meta]')).toContainText(`version ${version}`, { timeout })
}

/** Opens the text of the file as agents read it: behind a link of its row, or on its page at once. */
export async function readText(page: Page, name: string): Promise<void> {
  const file = await openFile(page, name)
  if (!hasTree(page)) await file.getByRole('link', { name: /^Read the text of/ }).click()
}

/** The id of the file, which its address has too. */
export async function idOf(page: Page, name: string): Promise<string> {
  const file = await openFile(page, name)
  return (await (hasTree(page) ? file.locator('[data-knowledge-file-page]').getAttribute('data-knowledge-file-page') : file.getAttribute('data-knowledge-file')))!
}

/** Writes a note: in the form above the list, or in the editor of its own page. */
export async function writeNote(page: Page, name: string, markdown: string): Promise<void> {
  if (!hasTree(page)) {
    // the form of the note before closes once that is saved
    await expect(page.locator('[data-knowledge-note-name]')).toHaveCount(0)
    await page.locator('[data-knowledge-note-toggle]').click()
    await page.locator('[data-knowledge-note-name]').fill(name)
    await page.locator('[data-knowledge-note-text]').fill(markdown)
    return page.locator('[data-knowledge-note-save]').click()
  }
  await showList(page)
  await page.locator('[data-tree-add-button]').click()
  await page.locator('[data-tree-add="page"]').click()
  await giveName(page, name)
  await expect(barTitle(page)).toHaveText(name)
  // the note begins with its name as a heading: what is pasted takes its place
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
  await editorContent(page).click()
  await page.keyboard.press('ControlOrMeta+A')
  await pasteHtml(page, '', markdown)
  await expect(editorContent(page)).toContainText(/\S+\s*$/.exec(markdown.trim())![0])
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')
}

/** Makes a folder and opens it: what is added now goes into it. */
export async function newFolder(page: Page, name: string): Promise<void> {
  if (!hasTree(page)) {
    await page.locator('[data-knowledge-folder-new]').click()
    await page.locator('[data-knowledge-folder-name-input]').fill(name)
    await page.locator('[data-knowledge-folder-save]').click()
    await folder(page, name).click()
    return expect(page.locator('[data-knowledge-files-title]')).toHaveText(`Files in ${name}`)
  }
  await showList(page)
  await page.locator('[data-tree-add-button]').click()
  await page.locator('[data-tree-add="folder"]').click()
  await giveName(page, name)
  await expect(barTitle(page)).toHaveText(name)
}

/** The folder in the list. */
export const folder = (page: Page, name: string): Locator => (hasTree(page) ? rowOf(page, name) : page.locator('[data-knowledge-folder]').filter({ hasText: name }))

/** The page went to this file by itself: its row has the focus, or the heading of its page, which is what a screen reader reads next. */
export async function expectBroughtTo(page: Page, name: string): Promise<void> {
  await expect(hasTree(page) ? page.getByRole('heading', { level: 1, name, exact: true }) : row(page, name)).toBeFocused()
  await expect(row(page, name)).toBeInViewport()
}

/** What the page said last to a screen reader. */
export const announced = (page: Page): Locator => page.locator(hasTree(page) ? 'p[data-knowledge-said]' : '[data-knowledge-announcement]')

/** What a file offers as a button in its row, and as a line in the menu of its page. */
const ACTIONS = {
  retry: { row: '[data-knowledge-retry]', menu: 'Read it again' },
  move: { row: '[data-knowledge-file-move]', menu: 'Move…' },
  delete: { row: '[data-knowledge-delete]', menu: /^Delete$/ },
  describe: { row: '[data-knowledge-describe]', menu: /descri/i },
  pictures: { row: '[data-knowledge-pictures]', menu: /pictures?/ },
} as const
export type FileAction = keyof typeof ACTIONS

/** The way to one of the actions of a file that is open: in its row, or in the menu of its page. */
export async function pressAction(page: Page, name: string, action: FileAction): Promise<void> {
  const file = await openFile(page, name)
  if (!hasTree(page)) return file.locator(ACTIONS[action].row).click()
  await file.locator('[data-bar-part="menu"]').click()
  await page.getByRole('menuitem', { name: ACTIONS[action].menu }).click()
  // a menu that is still closing takes the next Escape for itself
  await expect(page.locator('[data-page-bar-entries]')).toHaveCount(0)
}

/** Shows the versions of the file: behind a button of its row, or in the tab History beside its page. */
export async function showVersions(page: Page, name: string): Promise<Locator> {
  const file = await openFile(page, name)
  if (hasTree(page)) await showTab(page, 'history')
  else await file.locator('[data-knowledge-versions-toggle]').click()
  return file
}

/** Shows the file as it looks. On its own page a PDF and a picture are shown so at once, and a text when somebody asks for it. */
export async function showPreview(page: Page, name: string): Promise<Locator> {
  const file = await openFile(page, name)
  if (!hasTree(page)) await file.locator('[data-knowledge-preview-toggle]').click()
  else if (/\.(md|txt|html?)$/i.test(name)) await file.locator('[data-knowledge-look-toggle]').click()
  return file
}

/** Hides again what `showPreview` showed. */
export const hidePreview = async (page: Page, name: string): Promise<void> => (await openFile(page, name)).locator('[data-knowledge-preview-toggle], [data-knowledge-look-toggle]').click()

/** What the form that describes a picture says of a picture with none. */
export const undescribed = (file: Locator): Locator => file.locator('[data-knowledge-description-none], [data-knowledge-description="none"]')

/** Puts the file into another folder; null: into none. */
export async function moveFile(page: Page, name: string, into: string | null): Promise<void> {
  await pressAction(page, name, 'move')
  if (hasTree(page)) {
    await dialogOf(page, 'knowledge-move').getByText(into ?? 'The top level', { exact: true }).click()
    await page.locator('[data-knowledge-move-save]').click()
    return expect(dialogOf(page, 'knowledge-move')).toHaveCount(0)
  }
  await page.locator('[data-knowledge-file-move-to]').selectOption(into === null ? 'none' : { label: into })
  await page.locator('[data-knowledge-file-move-save]').click()
}

/** Deletes the file, with the question before it. */
export async function deleteFile(page: Page, name: string): Promise<void> {
  await pressAction(page, name, 'delete')
  await page.locator('[data-knowledge-delete-confirm]').click()
  await expect(listed(page, name)).toHaveCount(0)
}

/** Where a place of another system is connected: the page of today has the button for it, the new screens a page of its own. */
export const connectPath = (knowledge: string): string => (HAS_NEW_SCREENS && !knowledge.includes('/settings/') ? `${knowledge}?source=new` : knowledge)

/** What the organisation shares with the project, as the page names it: in the tree, which shows what was found while words stand in its search. */
export async function sharedSources(page: Page): Promise<Locator> {
  if (!hasTree(page)) return page.locator('[data-knowledge-shared-source]')
  await showList(page)
  await treeIsRead(page)
  return page.locator('.document-tree > [data-kind="source"]')
}

/** The link to a source in the page's own list of what is connected, beside the one in the tree. */
export const listedSource = (page: Page, name: string): Locator => page.locator('[data-knowledge-home]').getByRole('link', { name })

/** Opens what the page says of a source that is connected: its row among the others, or its own page. */
export async function openSource(page: Page, team: SpecsTeam, knowledge: string, name: string): Promise<Locator> {
  const source = page.locator('[data-knowledge-connected], [data-knowledge-shared-source], [data-knowledge-script-source]').filter({ has: page.getByText(name, { exact: true }) })
  if (!HAS_NEW_SCREENS || knowledge.includes('/settings/')) {
    await openShown(page, team, knowledge, source)
    return source
  }
  await openShown(page, team, knowledge, panel(page))
  // the start page has every source; the tree has those that are copied by a connection, and on a phone it lies over the start page
  await showList(page)
  const inTree = rowOf(page, name).getByRole('link')
  const onStart = homeOf(page).getByRole('link', { name })
  await expect(inTree.or(onStart).first()).toBeAttached()
  if (await inTree.isVisible()) await inTree.click()
  else {
    await showMiddle(page)
    await onStart.click()
  }
  await expect(source).toBeVisible()
  return source
}

/** What stands where the hits would, when nothing has the words. */
export const noHits = (page: Page): Locator => panel(page).locator('[data-knowledge-no-hits], [data-knowledge-search-page] [data-nothing-found]')

/** Searches the text of the files. */
export async function searchFor(page: Page, words: string): Promise<Locator> {
  if (hasTree(page)) {
    const field = page.locator('[data-tree-search]')
    const open = page.locator('[data-frame-open-tree]')
    await expect(page.locator('[data-tree-filter-button]:visible, [data-frame-open-tree]:visible').first()).toBeVisible()
    if (await open.isVisible()) await open.click()
    if (!(await field.isVisible())) await page.locator('[data-tree-filter-button]').click()
    const answered = page.waitForResponse((answer) => answer.url().includes('/knowledge/search?'))
    await field.fill(words)
    await field.press('Enter')
    await answered
    await expect(page.locator('[data-knowledge-search-page="done"]')).toBeVisible()
  } else {
    const answered = page.waitForResponse((answer) => answer.url().includes('/knowledge/search?'))
    await panel(page).locator('[data-knowledge-search]').fill(words)
    await panel(page).locator('[data-knowledge-search-submit]').click()
    await answered
  }
  await expect(panel(page).locator('[data-knowledge-hits]').or(noHits(page)).first()).toBeVisible()
  return panel(page).locator('[data-knowledge-hit]')
}
