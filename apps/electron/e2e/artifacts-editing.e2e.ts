/**
 * The person edits an artifact directly (ART-39, #272), end to end with a scripted agent:
 *
 * - A doc opens beside the chat; Edit, change the intro. While the edit is unsaved the agent
 *   changes another paragraph and adds a section: the banner says "The agent saved v2 while you
 *   were editing"; Merge keeps both changes; Save writes v3 by the person, with the table, the
 *   Mermaid fence and the code block byte for byte as they were.
 * - The agent's next read_artifact returns the person's version.
 * - Keep mine saves the person's text on top of the agent's version (which stays in history);
 *   Discard mine drops the draft and shows the agent's version.
 * - A draft survives a restart: the viewer opens on it; saved, the version survives a restart.
 * - html: what the person typed into the page survives the agent's update (by id or name), and the
 *   fields the new version no longer has are named in a warning; the source editor's text shows
 *   in the live preview and saves as the person's version.
 */
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { currentWorkspace, openArtifactPage, seedArtifact } from './support/artifacts'
import { enterWithoutConnection } from './support/setup'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI
const T = (name: string) => `mcp__session__${name}`

const TABLE = '| Step | Owner | Due |\n|:-----|------:|:---:|\n| Freeze   | Ana | Mon |\n| Ship | Raj |   Fri |'
const MERMAID = '```mermaid\nflowchart LR\n  A[Plan] --> B[Ship]\n```'
const CODE = '```ts\nconst ship = (day: string) => `Ship on ${day}`\n```'
const PLAN = [
  '# Launch plan',
  '',
  'Intro paragraph about the beta.',
  '',
  'Second paragraph on timing.',
  '',
  TABLE,
  '',
  MERMAID,
  '',
  CODE,
  '',
  '* [Release notes](https://example.com/notes)',
  '* Second item',
  '',
].join('\n')

const FORM_V1 = `<!doctype html><html><body>
<h1>Sign-up</h1>
<form>
<label>Name <input id="name"></label>
<label>City <input name="city"></label>
<label>Note <input placeholder="no key"></label>
</form>
</body></html>`
const FORM_V2 = `<!doctype html><html><body>
<h1>Sign-up, version 2</h1>
<form>
<label>Name <input id="name"></label>
</form>
</body></html>`

let llm: FakeLlmServer
let planId = ''
let pageId = ''
let base = 0

function chatTurn(text: string): FakeToolCall[] | undefined {
  if (text.includes('EDIT_PLAN')) {
    return [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The launch plan for the beta.', icon: 'list', content: PLAN } }]
  }
  if (text.includes('EDIT_TIMING')) {
    return [{
      name: T('update_artifact'),
      arguments: {
        id: planId,
        base,
        changeNote: 'Timing and risks',
        edits: [
          { old: 'Second paragraph on timing.', new: 'Second paragraph on timing, moved to Friday by the agent.' },
          { old: '* Second item\n', new: '* Second item\n\n## Risks\n\nThe payment provider may slip.\n' },
        ],
      },
    }]
  }
  if (text.includes('EDIT_INTRO')) {
    return [{ name: T('update_artifact'), arguments: { id: planId, base, changeNote: 'A new intro', edits: [{ old: 'Intro paragraph about the beta.', new: `Agent intro ${base}.` }] } }]
  }
  if (text.includes('EDIT_READ')) return [{ name: T('read_artifact'), arguments: { id: planId } }]
  if (text.includes('FORM_PAGE')) {
    return [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Sign-up form', description: 'A sign-up form.', icon: 'form', content: FORM_V1 } }]
  }
  if (text.includes('FORM_UPDATE')) return [{ name: T('update_artifact'), arguments: { id: pageId, base: 1, content: FORM_V2, changeNote: 'Fewer fields' } }]
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done with the artifact.' }
  if (last?.role !== 'user') return undefined
  const calls = chatTurn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

const composer = (window: Page) => window.locator('form[data-composer-mode] [contenteditable="true"]').first()
const panel = (window: Page) => window.getByTestId('artifact-side-panel')

async function send(window: Page, prompt: string): Promise<void> {
  await composer(window).click()
  await window.keyboard.type(prompt)
  await window.keyboard.press('Enter')
  await expect(transcriptMessage(window, prompt)).toBeVisible()
}

function api<R>(window: Page, fn: keyof Api, ...args: unknown[]): Promise<R> {
  return window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn: fn as string, args }) as Promise<R>
}

async function versionText(window: Page, ws: string, id: string, n: number): Promise<string> {
  const result = await api<{ content?: string }>(window, 'getArtifactVersion', ws, id, n)
  return result.content ?? ''
}

async function versions(window: Page, ws: string, id: string): Promise<Array<{ n: number; author: string }>> {
  return (await api<Array<{ n: number; author: string }>>(window, 'listArtifactVersions', ws, id)).map(v => ({ n: v.n, author: v.author }))
}

async function setTheme(app: ElectronApplication, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
}

async function openViewer(window: Page, id: string): Promise<Locator> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  const view = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
  await expect(view).toHaveAttribute('data-artifact-id', id)
  return view
}

/** Clicks at the end of the editor paragraph holding `text` and types `typed`. */
async function typeAfter(window: Page, editor: Locator, text: string, typed: string): Promise<void> {
  await editor.locator('p', { hasText: text }).first().click()
  // The line's end: End, on macOS Cmd+Right (End scrolls there and leaves the caret where it was)
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
  await window.keyboard.type(typed)
}

test.beforeEach(async () => {
  planId = ''
  pageId = ''
  base = 0
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

test('editing a doc: merge with the agent\'s version, keep mine, discard mine, drafts and saves survive a restart (ART-39)', async ({ launch }, testInfo) => {
  test.setTimeout(420_000)
  let running = await launch()
  let { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setTheme(app, 'light')
  await setUpFakeModel(window, llm)
  const ws = (await api<Array<{ id: string }>>(window, 'getWorkspaces'))[0]!.id
  const toolResults = () => llm.requests.flatMap(r => toolResultTexts(r.body))

  // The doc opens beside the chat
  await send(window, 'Write the launch plan EDIT_PLAN')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  planId = (await panel(window).getAttribute('data-artifact-id'))!
  await expect(transcriptMessage(window, 'Done with the artifact.')).toBeVisible({ timeout: 30_000 })
  const view = panel(window).getByTestId('artifact-view')
  await expect(view).toContainText('Intro paragraph about the beta.')

  // Edit: the rich editor, the intro changed
  await view.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  const editor = view.getByTestId('artifact-doc-editor')
  await expect(editor).toBeVisible()
  await expect(view.getByTestId('artifact-edit-status')).toHaveText('Editing version 1')
  await typeAfter(window, editor, 'Intro paragraph about the beta.', ' Edited by me.')
  await expect(view.getByTestId('artifact-edit-bar')).toHaveAttribute('data-dirty', 'true')
  // Autosaved as a draft within a few seconds, not as a version
  await expect.poll(async () => (await api<{ draft: { content: string } } | null>(window, 'getArtifactDraft', ws, planId))?.draft.content ?? '', { timeout: 15_000 }).toContain('Edited by me.')
  await expect(view.getByTestId('artifact-edit-status')).toHaveText('Draft saved')
  expect(await versions(window, ws, planId)).toEqual([{ n: 1, author: 'agent' }])

  // While the edit is unsaved, the agent changes another paragraph and adds a section
  base = 1
  await send(window, 'Move the timing to Friday and add risks EDIT_TIMING')
  const conflict = view.getByTestId('artifact-edit-conflict')
  await expect(conflict).toBeVisible({ timeout: 60_000 })
  await expect(conflict).toContainText('The agent saved v2 while you were editing.')
  await expect(view.getByTestId('artifact-edit-save')).toBeDisabled()
  await expect(editor).toContainText('Edited by me.')
  await window.screenshot({ path: testInfo.outputPath('editing-conflict-light.png') })

  // Merge keeps both changes, with no conflict
  await conflict.getByRole('button', { name: 'Merge' }).click()
  await expect(conflict).toHaveCount(0)
  const merged = view.getByTestId('artifact-doc-editor')
  await expect(merged).toContainText('Intro paragraph about the beta. Edited by me.')
  await expect(merged).toContainText('moved to Friday by the agent')
  await expect(merged).toContainText('The payment provider may slip.')
  await expect(view.getByTestId('artifact-editor')).toHaveAttribute('data-edit-base', '2')
  await view.getByTestId('artifact-edit-save').click()
  await expect(view.getByTestId('artifact-edit-bar')).toHaveCount(0)
  await expect.poll(() => versions(window, ws, planId)).toEqual([{ n: 1, author: 'agent' }, { n: 2, author: 'agent' }, { n: 3, author: 'user' }])
  const v3 = await versionText(window, ws, planId, 3)
  expect(v3).toContain('Intro paragraph about the beta. Edited by me.')
  expect(v3).toContain('Second paragraph on timing, moved to Friday by the agent.')
  expect(v3).toContain('## Risks\n\nThe payment provider may slip.')
  expect(v3).not.toContain('<<<<<<<')
  // Untouched blocks, byte for byte
  for (const block of [TABLE, MERMAID, CODE, '# Launch plan', '* [Release notes](https://example.com/notes)\n* Second item']) expect(v3).toContain(block)
  expect(v3).toBe((await versionText(window, ws, planId, 2)).replace('Intro paragraph about the beta.', 'Intro paragraph about the beta. Edited by me.'))
  expect(await api(window, 'getArtifactDraft', ws, planId)).toBeNull()

  // The agent's next read returns the person's version
  await send(window, 'What does the plan say now? EDIT_READ')
  await expect.poll(() => toolResults().find(t => t.includes('content of version 3')) ?? '', { timeout: 60_000 }).toContain('Edited by me.')

  // Keep mine: the person's text saved on top; the agent's version stays in history
  await view.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  await typeAfter(window, view.getByTestId('artifact-doc-editor'), 'Edited by me.', ' Mine wins.')
  base = 3
  await send(window, 'Rewrite the intro EDIT_INTRO')
  await expect(view.getByTestId('artifact-edit-conflict')).toContainText('The agent saved v4 while you were editing.', { timeout: 60_000 })
  await view.getByTestId('artifact-edit-keep-mine').click()
  await expect.poll(async () => (await versions(window, ws, planId)).length).toBe(5)
  expect((await versions(window, ws, planId))[4]).toEqual({ n: 5, author: 'user' })
  expect(await versionText(window, ws, planId, 5)).toContain('Edited by me. Mine wins.')
  expect(await versionText(window, ws, planId, 4)).toContain('Agent intro 3.')
  await expect(view.getByTestId('artifact-edit-bar')).toHaveCount(0)

  // Discard mine: the agent's version is shown, and the draft is gone
  await view.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  await typeAfter(window, view.getByTestId('artifact-doc-editor'), 'Mine wins.', ' Throwaway.')
  await expect.poll(async () => (await api<{ draft: { content: string } } | null>(window, 'getArtifactDraft', ws, planId))?.draft.content ?? '', { timeout: 15_000 }).toContain('Throwaway.')
  base = 5
  await send(window, 'Rewrite the intro again EDIT_INTRO')
  await expect(view.getByTestId('artifact-edit-conflict')).toContainText('The agent saved v6 while you were editing.', { timeout: 60_000 })
  await view.getByTestId('artifact-edit-discard-mine').click()
  await expect(view.getByTestId('artifact-edit-bar')).toHaveCount(0)
  await expect(view.getByTestId('artifact-content')).toContainText('Agent intro 5.')
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v6 of 6')
  expect(await api(window, 'getArtifactDraft', ws, planId)).toBeNull()

  // A draft survives a restart: the full page viewer opens on it
  const page = await openViewer(window, planId)
  await page.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  await typeAfter(window, page.getByTestId('artifact-doc-editor'), 'Agent intro 5.', ' Kept across a restart.')
  await expect.poll(async () => (await api<{ draft: { content: string } } | null>(window, 'getArtifactDraft', ws, planId))?.draft.content ?? '', { timeout: 15_000 }).toContain('Kept across a restart.')
  await window.screenshot({ path: testInfo.outputPath('editing-doc-light.png') })
  await setTheme(app, 'dark')
  await expect(window.locator('html')).toHaveClass(/dark/)
  await window.waitForTimeout(300)
  await window.screenshot({ path: testInfo.outputPath('editing-doc-dark.png') })
  expect(running.pageErrors).toEqual([])
  await running.app.close()

  running = await launch()
  ;({ app, window } = running)
  await expect(window.getByRole('navigation', { name: 'Navigation' })).toBeVisible({ timeout: 60_000 })
  await setTheme(app, 'light')
  let reopened = await openViewer(window, planId)
  await expect(reopened.getByTestId('artifact-edit-bar')).toBeVisible({ timeout: 20_000 })
  await expect(reopened.getByTestId('artifact-doc-editor')).toContainText('Mine wins. Kept across a restart.')
  // Reloaded right after typing, before the next write of the draft: the last words are in it too
  await typeAfter(window, reopened.getByTestId('artifact-doc-editor'), 'Kept across a restart.', ' And the last words.')
  await window.reload()
  await expect(window.getByRole('navigation', { name: 'Navigation' })).toBeVisible({ timeout: 60_000 })
  reopened = await openViewer(window, planId)
  await expect(reopened.getByTestId('artifact-doc-editor')).toContainText('Kept across a restart. And the last words.', { timeout: 20_000 })
  await reopened.getByTestId('artifact-edit-save').click()
  await expect.poll(async () => (await versions(window, ws, planId)).length).toBe(7)
  expect(await api(window, 'getArtifactDraft', ws, planId)).toBeNull()
  await running.app.close()

  // Saved, the version survives a restart
  running = await launch()
  ;({ window } = running)
  await expect(window.getByRole('navigation', { name: 'Navigation' })).toBeVisible({ timeout: 60_000 })
  const after = await openViewer(window, planId)
  await expect(after.getByTestId('artifact-version-label')).toHaveText('v7 of 7')
  await expect(after.getByTestId('artifact-content')).toContainText('Mine wins. Kept across a restart.')
  await expect(after.getByTestId('artifact-edit-bar')).toHaveCount(0)
  expect((await versions(window, ws, planId))[6]).toEqual({ n: 7, author: 'user' })
})

test('editing html: typed form state survives the agent\'s update, the source editor previews and saves (ART-39)', async ({ launch }, testInfo) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setTheme(app, 'light')
  await setUpFakeModel(window, llm)
  const ws = (await api<Array<{ id: string }>>(window, 'getWorkspaces'))[0]!.id

  await send(window, 'Make a sign-up form FORM_PAGE')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  pageId = (await panel(window).getAttribute('data-artifact-id'))!
  await expect(transcriptMessage(window, 'Done with the artifact.')).toBeVisible({ timeout: 30_000 })
  const view = panel(window).getByTestId('artifact-view')
  const frame = view.frameLocator('iframe[name^="nexgile-artifact-"]')
  await expect(frame.locator('h1')).toHaveText('Sign-up')

  // The person fills the form in; the agent updates the page
  await frame.locator('#name').fill('Ada Lovelace')
  await frame.locator('[name=city]').fill('Pune')
  await frame.locator('input[placeholder="no key"]').fill('Has no id')
  await send(window, 'Make the form shorter FORM_UPDATE')
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
  await expect(frame.locator('h1')).toHaveText('Sign-up, version 2')
  await expect(frame.locator('#name')).toHaveValue('Ada Lovelace')
  // The city field is gone and the note had no id or name: both named in a warning
  await expect(window.getByText('2 fields you filled in could not be kept')).toBeVisible()
  await window.screenshot({ path: testInfo.outputPath('editing-html-form-light.png') })

  // The source editor: syntax highlighted, with the page drawn beside it as it is typed
  await view.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  const source = view.getByTestId('artifact-source-editor')
  await expect(source.locator('.monaco-editor')).toBeVisible({ timeout: 30_000 })
  await expect(source.locator('.view-lines')).toContainText('Sign-up, version 2')
  await source.locator('.view-lines').click()
  // The document's end: Ctrl+End, on macOS Cmd+Down
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await window.keyboard.press('Enter')
  await window.keyboard.insertText('<p id="added">Added by hand</p>')
  const preview = view.getByTestId('artifact-edit-preview').frameLocator('iframe')
  await expect(preview.locator('#added')).toHaveText('Added by hand', { timeout: 10_000 })
  await window.screenshot({ path: testInfo.outputPath('editing-html-source-light.png') })
  await view.getByTestId('artifact-edit-save').click()
  await expect.poll(() => versions(window, ws, pageId)).toEqual([{ n: 1, author: 'agent' }, { n: 2, author: 'agent' }, { n: 3, author: 'user' }])
  expect(await versionText(window, ws, pageId, 3)).toContain('<p id="added">Added by hand</p>')
  await expect(frame.locator('#added')).toHaveText('Added by hand')
  expect(pageErrors).toEqual([])
})

test('a line that two windows changed: both texts are kept as they are, between marks that change nothing beside them', async ({ launch }) => {
  test.setTimeout(120_000)
  const { window } = await launch()
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const text = '# Depot notes\n\nThe first train.\n\nThe second train.\n'
  const { config } = await seedArtifact(window, ws, { type: 'doc', name: 'Depot notes', description: 'Notes of the depot.', icon: 'doc', file: '', content: text })
  const view = await openArtifactPage(window, config.id)
  await view.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  const editor = view.getByTestId('artifact-doc-editor')
  await typeAfter(window, editor, 'The first train.', ' It was late.')
  await api(window, 'updateArtifact', ws.id, config.id, { base: 1, content: text.replace('The first train.', 'The first train. It was early.') })

  const conflict = view.getByTestId('artifact-edit-conflict')
  await expect(conflict).toContainText('v2 was saved in another window while you were editing.')
  await conflict.getByRole('button', { name: 'Merge' }).click()
  await expect(conflict).toHaveCount(0)
  // The person's line is still a paragraph (it became a heading above git's `=======`), and nothing is a quote
  await expect(editor.locator('h1, h2')).toHaveText(['Depot notes'])
  await expect(editor.locator('blockquote')).toHaveCount(0)
  await expect(editor.locator('p')).toHaveText(['▼ Your edits', 'The first train. It was late.', '▼ Version 2', 'The first train. It was early.', '▲ Your edits / Version 2', 'The second train.'])
  await view.getByTestId('artifact-edit-save').click()
  await expect(view.getByTestId('artifact-edit-bar')).toHaveCount(0)

  // Rename in the same menu: the first key goes into the name, not to the menu's button
  await view.getByTestId('artifact-more-actions').click()
  await window.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(view.getByRole('textbox', { name: 'Rename' })).toBeFocused()
  await window.keyboard.press('ControlOrMeta+a')
  await window.keyboard.type('Depot diary')
  await window.keyboard.press('Enter')
  await expect(view.getByTestId('artifact-name')).toHaveText('Depot diary')
})
