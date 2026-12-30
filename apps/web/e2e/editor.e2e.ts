/**
 * The editor beside a chat of a cloud workspace, on the local stack with runner containers
 * (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them):
 *
 * - the editor's panel ends at the window's edge and starts where the chat ends (#1161);
 * - in a long file the bar at its right shows the scroll thumb on the editor's own background, and the lines kept in
 *   view at the top cover the line beneath them (#1161); a long line ends where the overview begins (#1190);
 * - a change saved with Ctrl+S is in the runner's file, every character of it, and Source Control's diff of it has
 *   the file's path in its title from the first slash to the last letter (#1162);
 * - words typed right after a save stay, and only somebody else's change of the file is reported;
 * - who may only view the workspace reads the file, cannot type into it, and is not offered to replace in files;
 * - a part of the app whose code does not arrive says so in its own place, and the rest of the window goes on (#1185);
 * - Source Control says that a change must be staged before a commit, and a picture chosen in Quick Open opens in its
 *   preview.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/** A module long enough to scroll, whose functions Monaco keeps in view at the top. */
const LONG_FILE = Array.from({ length: 120 }, (_, i) => [
  `export function refund${i}(amount: number): number {`,
  ...Array.from({ length: 48 }, (_, line) => `  amount += ${line}`),
  '  return amount',
  '}',
  '',
].join('\n')).join('\n')

test.describe('the editor in the web app', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('a long file: the panel ends at the window\'s edge, the bar and the kept lines are readable, and a change is saved as typed', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, { files: { 'src/refunds.ts': LONG_FILE, 'src/refund-logo.png': 'not a real picture' } })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()

    // The list of chats has no width beside a chat of the history: Tab goes from the sidebar to the chat, past its rows
    await expect.poll(async () => (await page.locator('[data-panel-role="navigator"]').boundingBox())?.width).toBe(0)
    await page.locator('[data-panel-role="sidebar"]').getByRole('button').last().focus()
    const panelOfFocus = () => page.evaluate(() => document.activeElement?.closest('[data-panel-role]')?.getAttribute('data-panel-role') ?? null)
    expect(await panelOfFocus()).toBe('sidebar')
    const passed: (string | null)[] = []
    while (passed.at(-1) !== 'content' && passed.length < 20) {
      await page.keyboard.press('Tab')
      passed.push(await panelOfFocus())
    }
    expect(passed.at(-1), 'Tab reaches the chat').toBe('content')
    expect(passed, 'Tab stops on nothing that is not to be seen').not.toContain('navigator')

    await page.getByRole('button', { name: en('workbench.toggle') }).click()
    const editor = page.getByRole('complementary', { name: en('workbench.title'), exact: true })
    await expect(editor).toBeVisible()
    const chat = page.locator('[data-panel-role="content"]').last()
    await expect.poll(async () => {
      const box = (await editor.boundingBox())!
      return Math.round(box.x + box.width)
    }, { message: 'the editor ends at the window\'s edge' }).toBe(1440)
    const [editorBox, chatBox] = [(await editor.boundingBox())!, (await chat.boundingBox())!]
    expect(Math.round(chatBox.x + chatBox.width), 'the editor covers nothing of the chat').toBeLessThanOrEqual(Math.round(editorBox.x))

    await page.keyboard.press('Control+p')
    const quickOpen = page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
    await quickOpen.getByRole('combobox').fill('refunds.ts')
    await expect(quickOpen.getByRole('option', { name: /refunds\.ts/ }).first()).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(editor.locator('.view-line').first()).toBeVisible({ timeout: 30_000 })

    // The middle of a function: its first line stays in view, on a background of its own
    await page.keyboard.press('Control+p')
    await quickOpen.getByRole('combobox').fill(':3000')
    await page.keyboard.press('Enter')
    const kept = editor.locator('.sticky-widget')
    await expect(kept).toContainText('refund')
    const alphaOf = (color: string) => (/^rgba\(.*,\s*([\d.]+)\)$/.exec(color) ? Number(/([\d.]+)\)$/.exec(color)![1]) : 1)
    expect(alphaOf(await kept.evaluate(el => getComputedStyle(el).backgroundColor)), 'the kept lines cover the line beneath').toBe(1)
    // A line that is longer than the editor is wide ends where the overview of the file and the scroll bar begin
    const overview = editor.locator('.minimap').first()
    expect(alphaOf(await overview.evaluate(el => getComputedStyle(el).backgroundColor)), 'the overview covers the end of a long line').toBe(1)
    expect(alphaOf(await editor.locator('.editor-scrollable').first().evaluate(el => getComputedStyle(el, '::after').backgroundColor)), 'so does the scroll bar').toBe(1)
    // Where the bar has no mark it is clear: the scroll thumb behind it can be seen
    const clear = await editor.locator('canvas.decorationsOverviewRuler').evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), 0, 1, canvas.height)
      let count = 0
      for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) count++
      return count / canvas.height
    })
    expect(clear, 'the bar at the right is not painted over').toBeGreaterThan(0.9)
    await shot(page, 'long-file')

    await page.keyboard.press('Control+End')
    await page.keyboard.type('// R\u00fcckgabe \u{1f4b3} "why"')
    await page.keyboard.press('Control+s')
    await expect.poll(async () => {
      const path = (await editor.getByTestId('workbench-code-editor').getAttribute('data-path'))!
      const { content } = await page.evaluate(file => (globalThis as unknown as { electronAPI: { workbenchReadTextFile(path: string): Promise<{ content: string }> } }).electronAPI.workbenchReadTextFile(file), path)
      return content.slice(-200)
    }, { timeout: 15_000, message: 'the runner\'s file has the change' }).toContain('// R\u00fcckgabe \u{1f4b3} "why"')

    // Who types on right after a save keeps every letter, and is not told that their own save changed the file
    const path = (await editor.getByTestId('workbench-code-editor').getAttribute('data-path'))!
    const notice = editor.getByText(en('workbench.changedOnDisk'))
    const lastLine = async () => (await editor.locator('.view-line').allInnerTexts()).join('\n').replaceAll('\u00a0', ' ')
    for (const word of ['first', 'second', 'third']) {
      await page.keyboard.type(` ${word}`)
      await page.keyboard.press('Control+s')
      await page.keyboard.type(' and on', { delay: 40 })
    }
    const typed = '"why" first and on second and on third and on'
    await holds(async () => [(await lastLine()).includes(typed), await notice.count()], [true, 0], 2_000, 'the typed words, and no notice')
    // The agent writes the file: that change is said, and the words stay until the person decides
    await page.evaluate(file => (globalThis as unknown as { electronAPI: { workbenchWriteTextFile(path: string, content: string): Promise<unknown> } }).electronAPI.workbenchWriteTextFile(file, 'export const agent = 1\n'), path)
    await expect(notice).toBeVisible()
    expect(await lastLine()).toContain(typed)
    await editor.getByRole('button', { name: en('workbench.keepMine') }).click()
    await expect(notice).toHaveCount(0)
    await expect(editor.getByTestId('tab-dirty')).toHaveCount(0)

    // The diff of the change: the path's first slash is drawn before its folders, not after the file's name
    await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
    // Nothing is staged yet: the grey Commit button says what is missing
    await expect(page.getByText(en('sourceControl.commitNeedsStaged'))).toBeVisible()
    await page.getByRole('button', { name: /^refunds\.ts/ }).click()
    const title = page.locator('diffs-container [data-title]')
    await expect(title).toHaveText(/^\/.*\/src\/refunds\.ts$/)
    const [first, last] = await title.evaluate((el) => {
      const text = [...el.childNodes].find(node => node.nodeType === Node.TEXT_NODE) as Text
      return [0, text.data.length - 1].map((at) => {
        const range = document.createRange()
        range.setStart(text, at)
        range.setEnd(text, at + 1)
        return range.getBoundingClientRect().left
      })
    })
    expect(first, 'the first slash is left of the last letter').toBeLessThan(last!)
    await shot(page, 'diff-title')

    // A viewer of the workspace opens the same file
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: viewerId }, body: { role: 'viewer' } }))
    const context = await browser.newContext()
    try {
      const viewer = await context.newPage()
      await signInAs(viewer, 'viewer@acme.test', new URL(page.url()).pathname + new URL(page.url()).search)
      await expect(viewer.locator('[data-view-only]')).toBeVisible({ timeout: 60_000 })
      await viewer.getByRole('button', { name: en('workbench.toggle') }).click()
      await viewer.keyboard.press('Control+p')
      const find = viewer.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
      await find.getByRole('combobox').fill('refunds.ts')
      await find.getByRole('option', { name: /refunds\.ts/ }).first().click()
      const theirs = viewer.getByRole('complementary', { name: en('workbench.title'), exact: true })
      const firstLine = theirs.locator('.view-line').first()
      await expect(firstLine).toContainText('refund0')
      await firstLine.click()
      await viewer.keyboard.type('mine')
      await expect(firstLine, 'nothing they could not save').not.toContainText('mine')
      await theirs.getByRole('button', { name: en('search.title'), exact: true }).click()
      await expect(theirs.getByTestId('search-query')).toBeVisible()
      await expect(theirs.getByRole('button', { name: en('search.toggleReplace') })).toHaveCount(0)
      await shot(viewer, 'viewer')
    } finally {
      await context.close()
    }

    // A picture chosen in Quick Open opens in its preview: the editor could only say that the file is binary
    await page.keyboard.press('Escape')
    await expect(title).toBeHidden()
    await page.keyboard.press('Control+p')
    await quickOpen.getByRole('combobox').fill('refund-logo.png')
    await expect(quickOpen.getByRole('option', { name: /refund-logo\.png/ }).first()).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog').getByText('refund-logo.png').first()).toBeVisible()
    await expect(editor.getByRole('tab', { name: /refund-logo\.png/ })).toHaveCount(0)
  })

  test('a part of the app whose code does not arrive says so in its place, and the rest goes on (#1185)', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(240_000)
    // The files of the app that this test takes away
    consoleGuard.allow(/status of 404 \(Not Found\)/)
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel }, { files: { 'docs/prices.pdf': 'not a real PDF' } })
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
    const message = page.getByRole('textbox').last()
    await message.fill('a message that is not sent yet')

    // As after a release: the files that this page still asks for are not there any more
    await page.route('**/assets/**', route => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
    await page.keyboard.press('Control+p')
    const quickOpen = page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
    await quickOpen.getByRole('combobox').fill('prices.pdf')
    await expect(quickOpen.getByRole('option', { name: /prices\.pdf/ }).first()).toBeVisible()
    await page.keyboard.press('Enter')
    const missing = page.getByRole('dialog', { name: en('crash.partNotLoadedTitle') })
    await expect(missing.getByRole('button', { name: en('crash.reload') })).toBeVisible()
    await shot(page, 'part-not-loaded')
    await missing.getByRole('button', { name: en('common.close') }).click()
    await expect(missing).toBeHidden()

    // A part inside the page: the editor's pane says it in its own place
    await page.getByRole('button', { name: en('workbench.toggle') }).click()
    await expect(page.getByRole('alert').filter({ hasText: en('crash.partNotLoadedTitle') })).toBeVisible()
    await expect(message, 'what was written is still there').toHaveText('a message that is not sent yet')
    await shot(page, 'pane-not-loaded')

    // A reload right after a word was typed keeps that word too (#1113)
    await message.press('End')
    await page.keyboard.type(', and a last word')
    await page.unroute('**/assets/**')
    await page.reload()
    await expect(message).toHaveText('a message that is not sent yet, and a last word', { timeout: 90_000 })
  })
})
