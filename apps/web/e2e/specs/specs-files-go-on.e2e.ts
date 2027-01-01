/**
 * A file that is still on its way when the person goes on to something else (the second walk of the 159 functions, #2231).
 *
 * - A picture that goes into a page needs its editor: the page asks before it is left, for a link, for Back and for the end of the tab.
 *   Who stays gets the picture; who goes on leaves nothing behind. Once it is there, or has failed, nobody is asked.
 * - A file of a work item or of a message goes on while its person reads the next item or another page. Its row stands there again when
 *   they come back, and what is refused meanwhile is said where they are. The tab asks before it goes.
 * - Two people write the words of one picture: who typed nothing takes nothing away.
 */
import type { Page } from '@playwright/test'
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, untilStored } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** A made-up token, which no file may hold. */
const SECRET = Buffer.from(`token = ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}\n`)
const REFUSED = en('specs.editor.attachments.ofFile', { name: 'keys.txt', reason: en('specs.editor.attachments.secretFound') })
const PAGE = ['# Requirements Document', '', '## Introduction', '', 'Screenshots go here.', ''].join('\n')

const question = (page: Page) => page.locator('[data-settings-dialog="leave-page"]')
const menu = (page: Page, place: string) => page.locator(`[data-project-menu] a[data-place="${place}"]`)
const stay = (page: Page) => question(page).getByRole('button', { name: en('specs.sheet.leave.stay') }).click()

/** What goes to the storage waits until `open`; `sent` counts what was let through. */
async function heldStorage(page: Page): Promise<{ waiting(): number; open(): Promise<void> }> {
  const held: Array<() => void> = []
  let isOpen = false
  const storage = `${new URL(stack.objectStorage).origin}/**`
  await page.route(storage, async (route) => {
    if (route.request().method() === 'PUT' && !isOpen) await new Promise<void>((resolve) => held.push(resolve))
    // the page may have let go of it meanwhile
    await route.continue().catch(() => {})
  })
  return {
    waiting: () => held.length,
    open: async () => {
      isOpen = true
      for (const go of held.splice(0)) go()
    },
  }
}

/** What the browser says when the tab is closed or loaded anew: true when it asks. The person stays. */
async function tabAsks(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)
    return leaving.defaultPrevented
  })
}

test('a picture on its way into a page: a link, Back and the tab ask first; who stays gets it, who goes on leaves nothing behind', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'FG')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, PAGE)
  const { page } = team.people[EDITOR]!
  const storage = await heldStorage(page)
  const insert = async (name: string) => {
    const chooser = page.waitForEvent('filechooser')
    await runDocumentAction(page, 'attachments.insert-image')
    await (await chooser).setFiles([{ name, mimeType: 'image/png', buffer: PNG }])
    await expect(page.locator('[data-image-upload]')).toHaveCount(1)
  }
  await openDocument(page, team, target, 'requirements')
  // from another page of the app to this one, so that Back stays in the app
  const address = page.url()
  await menu(page, 'tests').click()
  await expect(page).toHaveURL(/\/tests$/)
  await page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate', { state: {} })) }, address)
  await caretAtEndOf(page, 'Screenshots go here.')
  expect(await tabAsks(page)).toBe(false)
  await insert('kitchen.png')
  await expect.poll(storage.waiting).toBe(1)
  const here = page.url()

  await test.step('a link of the menu and Back ask, Enter and Escape stay', async () => {
    expect(await tabAsks(page)).toBe(true)
    await menu(page, 'tests').click()
    await expect(question(page)).toContainText(en('specs.uploads.leaving'))
    await page.keyboard.press('Escape')
    await expect(question(page)).toHaveCount(0)
    await page.goBack()
    await expect(question(page)).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(question(page)).toHaveCount(0)
    expect(page.url()).toBe(here)
    await expect(page.locator('[data-image-upload]')).toHaveCount(1)
  })

  await test.step('it arrives while the question stands: the question goes by itself, and the picture is in the page', async () => {
    await menu(page, 'tests').click()
    await expect(question(page)).toBeVisible()
    await storage.open()
    await expect(editorContent(page).locator('[data-spec-image="image"] img')).toHaveCount(1, { timeout: 30_000 })
    await expect(question(page)).toHaveCount(0)
    expect(page.url()).toBe(here)
    await untilStored(team, documentId, (md) => md.includes('/attachments/'), 'the picture')
    expect(await tabAsks(page)).toBe(false)
    await menu(page, 'tests').click()
    await expect(page).toHaveURL(/\/tests$/)
  })

  await test.step('who goes on leaves the page as it was', async () => {
    const again = await heldStorage(page)
    await openDocument(page, team, target, 'requirements')
    await caretAtEndOf(page, 'Screenshots go here.')
    await insert('cellar.png')
    await expect.poll(again.waiting).toBe(1)
    await menu(page, 'tests').click()
    await question(page).getByRole('button', { name: en('specs.sheet.leave.go') }).click()
    await expect(page).toHaveURL(/\/tests$/)
    await again.open()
    await openDocument(page, team, target, 'requirements')
    await expect(editorContent(page).locator('[data-spec-image]')).toHaveCount(1)
    await expect(page.locator('[data-image-upload]')).toHaveCount(0)
  })
})

test('the words of one picture by two people: who opens the line and types nothing takes nothing away', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'FW')
  await seedDocument(team, target.documents.requirements!, PAGE)
  const [page, owner] = [team.people[EDITOR]!.page, team.owner.page]
  await openDocument(page, team, target, 'requirements')
  await openDocument(owner, team, target, 'requirements')
  await caretAtEndOf(page, 'Screenshots go here.')
  const chooser = page.waitForEvent('filechooser')
  await runDocumentAction(page, 'attachments.insert-image')
  await (await chooser).setFiles([{ name: 'a.png', mimeType: 'image/png', buffer: PNG }])
  const words = (at: Page) => at.locator('[data-image-words]')
  await owner.locator('[data-image-describe-open]').click({ timeout: 30_000 })
  await page.locator('[data-image-describe-open]').click()
  await words(owner).fill('A grey square')
  await words(owner).press('Enter')
  await expect(page.locator('[data-spec-image] img')).toHaveAttribute('alt', 'A grey square')
  // the line stays open with what stood there when it was opened
  await expect(words(page)).toHaveValue('')
  await words(page).press('Enter')
  await expect(page.locator('[data-image-describe-open]')).toContainText('A grey square')
  await untilStored(team, target.documents.requirements!, (md) => md.includes('![A grey square]('), 'the words of the picture')
  // who does type has the last word
  await page.locator('[data-image-describe-open]').click()
  await words(page).fill('A grey square on the shelf')
  await words(page).press('Enter')
  await expect(owner.locator('[data-spec-image] img')).toHaveAttribute('alt', 'A grey square on the shelf')
})

test('a file of a comment that is refused after its person went on is said where they are; the comment and its other file stay', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'FC')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, PAGE)
  const params = { orgId: team.orgId, documentId }
  const thread = await clientOf(team).call('specs.comments.createThread', { params, body: { anchor: { type: 'quote', quote: { exact: 'Screenshots go here.', prefix: '', suffix: '' } }, body: 'Which kitchen?' } })
  const { page, consoleGuard } = team.people[EDITOR]!
  // the platform refuses the file with the made-up token
  consoleGuard.allow(/\/attachments\/[0-9a-f-]+\/info$/)
  const storage = await heldStorage(page)
  await openDocument(page, team, target, 'requirements', `?thread=${thread.id}`)
  const view = page.locator(`[data-comment-thread-view="${thread.id}"]`)
  await view.locator('[data-comment-attach-input]').setInputFiles([
    { name: 'kitchen.png', mimeType: 'image/png', buffer: PNG },
    { name: 'keys.txt', mimeType: 'text/plain', buffer: SECRET },
  ])
  await view.locator('[data-comment-input]').last().fill('This one.')
  await view.locator('[data-comment-input]').last().press('Control+Enter')
  await expect.poll(storage.waiting).toBe(1)
  expect(await tabAsks(page)).toBe(true)
  await menu(page, 'tests').click()
  await expect(page).toHaveURL(/\/tests$/)
  await storage.open()
  await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 30_000 })
  const { items } = await clientOf(team).call('specs.comments.listThreads', { params, query: {} })
  expect(items[0]!.comments.at(-1)).toMatchObject({ body: 'This one.', attachments: [{ name: 'kitchen.png' }] })
})

test('files of a work item go on while the person reads the next item and another page; the row is there again, and a refusal is said', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  for (const title of ['Save the basket', 'Print the invoice']) await client.call('specs.workItems.create', { params, body: { title } })
  const { page, consoleGuard } = team.people[EDITOR]!
  // the platform refuses the file with the made-up token
  consoleGuard.allow(/\/attachments\/[0-9a-f-]+\/info$/)
  await page.setViewportSize({ width: 1440, height: 900 })
  const list = `${specsPaths.project(team.orgSlug, 'SHOP')}/items`
  const shows = (key: string) => page.locator(`[data-side-sheet="item:${key}"] [data-item-sheet-text="ready"]`)
  const files = page.locator('[data-side-sheet] [data-item-attachments]')
  const storage = await heldStorage(page)
  await openShown(page, team, `${list}?sheet=item:SHOP-1`, shows('SHOP-1'))
  await page.locator('[data-item-attach-input]').setInputFiles([
    { name: 'basket.log', mimeType: 'text/plain', buffer: Buffer.from('basket kept\n') },
    { name: 'shelf.png', mimeType: 'image/png', buffer: PNG },
  ])
  await expect(files.locator('[data-item-upload]')).toHaveCount(2)
  await expect.poll(storage.waiting).toBe(2)
  expect(await tabAsks(page)).toBe(true)

  await test.step('the next item has its own list; back at the first both rows are there again', async () => {
    await page.locator('[data-side-sheet] [data-sheet-neighbour="after"]').click()
    await expect(shows('SHOP-2')).toBeVisible()
    await expect(page.locator('[data-item-upload]')).toHaveCount(0)
    await page.locator('[data-side-sheet] [data-sheet-neighbour="before"]').click()
    await expect(shows('SHOP-1')).toBeVisible()
    await expect(files.locator('[data-item-upload="uploading"]')).toHaveText([/basket\.log/, /shelf\.png/])
  })

  await test.step('they arrive while the person reads another page, without a question', async () => {
    await page.locator('[data-sheet-close]').click()
    await menu(page, 'tests').click()
    await expect(page).toHaveURL(/\/tests$/)
    await expect(question(page)).toHaveCount(0)
    await storage.open()
    await expect.poll(async () => (await client.call('specs.attachments.listForItem', { params: { orgId: team.orgId, key: 'SHOP-1' } })).items.map((a) => `${a.name} ${a.status}`).sort(), { timeout: 30_000 }).toEqual(['basket.log ready', 'shelf.png ready'])
    await expect.poll(() => tabAsks(page)).toBe(false)
    await openShown(page, team, `${list}?sheet=item:SHOP-1`, shows('SHOP-1'))
    await page.locator('[data-side-sheet]').getByRole('button', { name: en('specs.workItems.attachments.heading') }).first().click()
    await expect(files.locator('[data-item-attachment]')).toHaveCount(2)
    await expect(files.locator('[data-item-upload]')).toHaveCount(0)
  })

  await test.step('one that is refused is said on the page where the person is, and its row waits at the item', async () => {
    const again = await heldStorage(page)
    await page.locator('[data-item-attach-input]').setInputFiles({ name: 'keys.txt', mimeType: 'text/plain', buffer: SECRET })
    await expect.poll(again.waiting).toBe(1)
    await page.locator('[data-sheet-close]').click()
    await menu(page, 'tests').click()
    await expect(page).toHaveURL(/\/tests$/)
    await again.open()
    await expect(page.getByText(REFUSED)).toBeVisible({ timeout: 30_000 })
    await page.goBack()
    await expect(page.locator('[data-work-item-row="SHOP-1"]')).toBeVisible()
    await page.locator('[data-work-item-row="SHOP-1"] [data-work-item-title]').click()
    await expect(files.locator('[data-item-upload="failed"]')).toContainText('keys.txt')
    await files.locator('[data-item-upload-remove]').click()
    await expect(files.locator('[data-item-upload]')).toHaveCount(0)
  })
})
