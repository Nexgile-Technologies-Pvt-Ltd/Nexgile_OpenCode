/**
 * Global Markdown review reuses Plan's compact review and inline comments:
 * selected edits update the same file, can be repeated or undone, and appear in chat.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'

const MODEL = 'fake-model'
const SPEC = [
  '# Sign-in spec',
  '',
  'The user signs in with an email address and a password.',
  '',
  '## Errors',
  '',
  'Show a generic error when sign-in fails.',
  '',
].join('\n')
const NEW_ERRORS_TEXT = 'Tell the user whether the email or the password was wrong.'

/** Select `text` inside the review document, the way a mouse selection would end. */
async function selectInDocument(window: Page, text: string) {
  await window.evaluate((needle) => {
    const article = document.querySelector('[data-testid="markdown-review"] article')
    if (!article) throw new Error('review document not found')
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const index = node.data.indexOf(needle)
      if (index < 0) continue
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, index + needle.length)
      const selection = document.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      node.parentElement!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      return
    }
    throw new Error(`text not found in the review document: ${needle}`)
  }, text)
}

async function useExecuteMode(window: Page) {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

/** Session data folders under the profile's config dir (each has a session.jsonl). */
function findSessionDirs(root: string): string[] {
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { return }
    if (entries.includes('session.jsonl')) found.push(dir)
    for (const entry of entries) {
      const full = join(dir, entry)
      try { if (statSync(full).isDirectory()) walk(full, depth + 1) } catch { /* ignore */ }
    }
  }
  walk(root, 0)
  return found
}

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('global Markdown preview: side dock, repeated comments, same-file edits, Undo and retry', async ({ launch, profile }) => {
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const specPath = join(project, 'spec.md')
  const gonePath = join(project, 'gone.md')
  writeFileSync(specPath, SPEC)
  let releaseFirstEdit: (() => void) | undefined
  let editCount = 0
  llm = await startFakeLlmServer({
    reply: 'Noted.', model: MODEL,
    respond: body => {
      const prompt = lastUserText(body)
      if (prompt.startsWith('<plan_preview_edit>')) {
        const request = JSON.parse(prompt.replace('<plan_preview_edit>', '').replace('</plan_preview_edit>', ''))
        return { ...(editCount++ === 0 ? { holdUntil: new Promise<void>(resolve => {
          releaseFirstEdit = resolve
          setTimeout(resolve, 30_000).unref()
        }) } : {}), content: JSON.stringify({
          find: request.instruction === 'Invalid edit' ? request.markdown : request.selection,
          replace: request.instruction === 'Shorten again' ? 'Show a sign-in error.' : NEW_ERRORS_TEXT,
        }) }
      }
      if (prompt.includes('SHOW-SPEC')) return { content: `The spec is at [spec.md](${process.platform === 'win32' ? specPath : pathToFileURL(specPath).href}).` }
      if (prompt.includes('SHOW-GONE')) return { content: `It is at [gone.md](${process.platform === 'win32' ? gonePath : pathToFileURL(gonePath).href}).` }
      return undefined
    },
  })
  const { window, pageErrors } = await launch()
  const consoleErrors: string[] = []
  const failedRequests: string[] = []
  window.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  window.on('requestfailed', request => failedRequests.push(`${request.url()}: ${request.failure()?.errorText}`))
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await useExecuteMode(window)
  await sendMessage(window, 'SHOW-SPEC please')
  await window.getByRole('link', { name: 'spec.md', exact: true }).first().click()
  const dock = window.locator('[data-markdown-preview-dock]')
  const review = dock.getByTestId('markdown-review')
  await expect(dock).toBeVisible()
  await expect(window.getByRole('dialog')).toHaveCount(0)
  await expect(review.getByRole('heading', { name: 'Sign-in spec' })).toBeVisible()
  const addComment = async (quote: string, instruction: string) => {
    // The selection's Comment button follows the page: one that moves or is drawn again (the review card just
    // closed) is chosen again with a new selection
    await expect(async () => {
      await selectInDocument(window, quote)
      await window.getByRole('button', { name: 'Comment', exact: true }).click({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    await window.getByPlaceholder('Add a comment…').fill(instruction)
    await window.getByRole('button', { name: 'Save', exact: true }).click()
  }
  const card = review.locator('[data-plan-review-card]')
  const submit = card.getByRole('button', { name: 'Submit', exact: true })
  await addComment('Show a generic error when sign-in fails.', 'Explain the error')
  expect((await card.boundingBox())!.width).toBeLessThanOrEqual(362)
  expect((await card.boundingBox())!.height).toBeLessThanOrEqual(362)
  await expect(submit).toBeInViewport({ ratio: 1 })
  await submit.click()
  await expect(card).toBeHidden()
  await expect.poll(() => !!releaseFirstEdit).toBe(true)
  await dock.getByRole('button', { name: 'Close', exact: true }).click()
  await window.getByRole('link', { name: 'spec.md', exact: true }).first().click()
  await expect(dock).toBeVisible()
  releaseFirstEdit!()
  await expect.poll(() => readFileSync(specPath, 'utf8')).toBe(SPEC.replace('Show a generic error when sign-in fails.', NEW_ERRORS_TEXT))
  await expect(review.locator('[data-markdown-review-document]')).toContainText(NEW_ERRORS_TEXT)
  await expect(window.getByText('All text outside the selected passage is unchanged.', { exact: false }).first()).toBeVisible()
  // Reopen the existing applied comment, rather than creating a new comment on the new text.
  await review.getByRole('button', { name: 'View comment', exact: true }).click()
  await window.getByRole('button', { name: 'Edit', exact: true }).click()
  // The editor gets the comment's text and puts the caret at its end just after it opens: a fill in between went in
  // after the old text ("Explain the errorShorten again", so nothing was edited; Tests run 48791788024 and locally,
  // now and then), so fill until the box holds only the new text
  const editor = window.getByPlaceholder('Add a comment…')
  await expect(editor).toHaveValue('Explain the error')
  await expect(async () => {
    await editor.fill('Shorten again')
    await expect(editor).toHaveValue('Shorten again', { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(card).toContainText('1 comment waiting')
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect.poll(() => readFileSync(specPath, 'utf8')).toBe(SPEC.replace('Show a generic error when sign-in fails.', 'Show a sign-in error.'))
  await review.getByRole('button', { name: 'Undo edit', exact: true }).click()
  await expect.poll(() => readFileSync(specPath, 'utf8')).toBe(SPEC.replace('Show a generic error when sign-in fails.', NEW_ERRORS_TEXT))
  await review.getByRole('button', { name: /^Review/ }).click()
  await expect(card).toContainText('1 comment waiting')
  await card.getByRole('button', { name: 'Delete comment 1' }).click()
  await review.getByRole('button', { name: 'Close review', exact: true }).click()
  await expect(card).toBeHidden()
  await addComment('email address', 'Invalid edit')
  await submit.click()
  await review.getByRole('button', { name: /^Review/ }).click()
  await expect(card.getByRole('alert')).toContainText('selected passage')
  await expect(card.getByRole('button', { name: 'Retry comment' })).toBeVisible()
  expect(readFileSync(specPath, 'utf8')).toBe(SPEC.replace('Show a generic error when sign-in fails.', NEW_ERRORS_TEXT))
  await window.setViewportSize({ width: 780, height: 800 })
  await expect(submit).toBeInViewport({ ratio: 1 })
  await window.screenshot({ path: test.info().outputPath('global-markdown-review.png') })
  expect(llm.requests.filter(request => lastUserText(request.body).startsWith('<plan_preview_edit>')).every(request => !request.body.tools?.length)).toBe(true)
  expect(consoleErrors).toEqual([])
  expect(failedRequests).toEqual([])
  // A document that is not there any more is said in words, not as Node's own error
  await window.setViewportSize({ width: 1280, height: 800 })
  await dock.getByRole('button', { name: 'Close', exact: true }).click()
  await sendMessage(window, 'SHOW-GONE please')
  await window.getByRole('link', { name: 'gone.md', exact: true }).first().click()
  await expect(dock.getByRole('alert')).toHaveText(`There is no file at ${gonePath}. It may have been moved, renamed or deleted.`)
  expect(pageErrors).toEqual([])
})

test('global Markdown preview: workbench uses the same review and edits the file in place', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: body => {
    const prompt = lastUserText(body)
    if (!prompt.startsWith('<plan_preview_edit>')) return undefined
    return { content: JSON.stringify({ find: 'a password', replace: 'a passphrase' }) }
  } })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  // The chat's own folder: the one whose transcript holds the message. On Windows (run 48791788024) Session info
  // listed no notes.md after it was written to the newest session folder, so the newest is not always the chat's.
  let sessionDir: string | undefined
  await expect.poll(() => {
    sessionDir = findSessionDirs(profile.configDir).find(dir => {
      try { return readFileSync(join(dir, 'session.jsonl'), 'utf8').includes('Hello there') } catch { return false }
    })
    return sessionDir
  }, { timeout: 15_000 }).toBeTruthy()
  const specPath = join(sessionDir!, 'notes.md')
  writeFileSync(specPath, SPEC)

  // Clicking a .md session file opens it in Review mode.
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('notes.md', { exact: true }).click()
  await expect(window.getByRole('article', { name: 'Review of notes.md' })).toBeVisible()
  // Escape dismisses Session info first; the preview has its own Close control.
  await window.keyboard.press('Escape')
  const dock = window.locator('[data-markdown-preview-dock]')
  const headingSizes = await dock.evaluate(element => ['h1', 'h2'].map(tag => parseFloat(getComputedStyle(element.querySelector(tag)!).fontSize)))
  expect(headingSizes[0]).toBeGreaterThan(headingSizes[1]!)
  await dock.getByRole('button', { name: 'Copy Markdown', exact: true }).click()
  // The button copies with navigator.clipboard.writeText, which is asynchronous: the click returns a
  // few milliseconds before the text reaches the clipboard. Wait for it, as the other Copy tests do
  await expect.poll(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n')).toBe(SPEC)
  const exported = join(profile.home, 'exported-notes.md')
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog }, exported)
  await dock.getByRole('button', { name: 'Download Markdown', exact: true }).click()
  await expect.poll(() => { try { return readFileSync(exported, 'utf8') } catch { return '' } }).toBe(SPEC)
  await dock.getByRole('button', { name: 'Proceed', exact: true }).click()
  await expect(dock.getByRole('status')).toContainText('no plan approval')
  await dock.getByRole('button', { name: 'Edit file', exact: true }).click()
  const source = dock.getByRole('textbox', { name: 'Markdown source' })
  await source.fill(SPEC.replace('Sign-in spec', 'Edited heading'))
  await dock.getByRole('button', { name: 'Save file', exact: true }).click()
  await expect.poll(() => readFileSync(specPath, 'utf8')).toBe(SPEC.replace('Sign-in spec', 'Edited heading'))
  await expect(dock.getByRole('heading', { name: 'Edited heading' })).toBeVisible()
  await dock.getByRole('button', { name: 'Undo edit', exact: true }).click()
  await expect.poll(() => readFileSync(specPath, 'utf8')).toBe(SPEC)
  await dock.getByRole('button', { name: 'Edit file', exact: true }).click()
  await source.fill('An unsaved edit')
  writeFileSync(specPath, SPEC + '\nChanged externally.\n')
  await dock.getByRole('button', { name: 'Save file', exact: true }).click()
  await expect(dock.getByRole('alert')).toContainText('file changed')
  expect(readFileSync(specPath, 'utf8')).toContain('Changed externally.')
  await dock.getByRole('button', { name: 'Cancel edit' }).click()
  writeFileSync(specPath, SPEC)
  await dock.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(dock.getByRole('heading', { name: 'Sign-in spec' })).toBeVisible()

  // "Open in Editor" shows the source in the editor, with a Review toggle on the tab.
  await dock.getByRole('button', { name: 'Open in editor', exact: true }).click()
  await dock.getByRole('button', { name: 'Close', exact: true }).click()
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /notes\.md/ })).toHaveAttribute('aria-selected', 'true')

  // The Markdown tab offers Review; turning it on replaces the source editor.
  const toggle = workbench.getByRole('button', { name: 'Review', exact: true }).and(workbench.locator('[aria-pressed]'))
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  const review = workbench.getByTestId('markdown-review')
  await expect(review.getByRole('heading', { name: 'Sign-in spec' })).toBeVisible()
  await expect(workbench.getByTestId('workbench-code-editor')).toHaveCount(0)

  await selectInDocument(window, 'a password')
  await window.getByRole('button', { name: 'Comment', exact: true }).click()
  await window.getByPlaceholder('Add a comment…').fill('Mention the length rule.')
  await window.getByRole('button', { name: 'Save', exact: true }).click()
  await review.locator('[data-plan-exit-submit]').click()
  await expect.poll(() => readFileSync(specPath, 'utf8')).toBe(SPEC.replace('a password', 'a passphrase'))
  await expect(review.getByText('The user signs in with an email address and a passphrase.')).toBeVisible()

  // A change on disk shows in the open review.
  writeFileSync(specPath, SPEC.replace('a password', 'a passphrase'))
  await expect(review.getByText('The user signs in with an email address and a passphrase.')).toBeVisible()

  // Turning Review off shows the source again.
  await toggle.click()
  await expect(workbench.getByTestId('workbench-code-editor')).toBeVisible()

  expect(pageErrors).toEqual([])
})

test('global Markdown preview: generated Write output and imported attachment open the same side dock', async ({ launch, profile }) => {
  const generated = join(profile.home, 'generated.md')
  const external = join(profile.home, 'external-document.md')
  writeFileSync(external, '# Imported external document\n\nA paragraph to review.\n')
  llm = await startFakeLlmServer({ reply: 'Attached document received.', model: MODEL, respond: body => {
    if (!lastUserText(body).includes('CREATE-DOC')) return undefined
    if (lastMessageRole(body) === 'tool') return { content: 'The document is ready.' }
    return { toolCalls: [{ name: 'write', arguments: { path: generated, content: SPEC, _displayName: 'Write generated', _intent: 'Create the test document' } }] }
  } })
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await useExecuteMode(window)
  await sendMessage(window, 'CREATE-DOC')
  await expect.poll(() => { try { return readFileSync(generated, 'utf8') } catch { return '' } }).toBe(SPEC)
  await expect(window.getByText('The document is ready.', { exact: true }).first()).toBeVisible()
  await window.getByRole('button', { name: /Wrote generated.md/ }).first().click()
  const dock = window.locator('[data-markdown-preview-dock]')
  if (!await dock.count()) await window.getByRole('button', { name: /Wrote generated.md/ }).last().click()
  await expect(dock.getByRole('heading', { name: 'Sign-in spec' })).toBeVisible()
  await dock.getByRole('button', { name: 'Close', exact: true }).click()
  const chooser = window.waitForEvent('filechooser')
  await window.getByRole('button', { name: 'Attach Files', exact: true }).click()
  await (await chooser).setFiles(external)
  await expect(window.getByText('external-document.md', { exact: true }).first()).toBeVisible()
  await sendMessage(window, 'Keep this imported Markdown for review.')
  await window.getByText('external-document.md', { exact: true }).first().click()
  await expect(dock.getByRole('heading', { name: 'Imported external document' })).toBeVisible()
  await dock.getByText('A paragraph to review.', { exact: true }).hover()
  await expect(dock.getByRole('button', { name: 'Comment this line', exact: true })).toBeVisible()
  await expect(dock.getByRole('button', { name: 'Undo edit', exact: true })).toBeVisible()
  expect(readFileSync(external, 'utf8')).toBe('# Imported external document\n\nA paragraph to review.\n')
  expect(pageErrors).toEqual([])
})
