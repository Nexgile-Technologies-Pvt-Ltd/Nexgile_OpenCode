/**
 * Markdown Review mode (issue #25): a .md file opened from the chat shows in a
 * review mode where the user comments on passages and sends all comments to
 * the agent in one message (KR-22), and can highlight a passage and have the
 * agent change it in place in the file ("Edit with Claude", CW-12).
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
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
      article.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      return
    }
    throw new Error(`text not found in the review document: ${needle}`)
  }, text)
}

async function useExecuteMode(window: Page) {
  await window.getByRole('button', { name: /^Permission Mode:/ }).click()
  await window.getByRole('option', { name: /^Execute/ }).click()
  await expect(window.getByRole('button', { name: 'Permission Mode: Execute' })).toBeVisible()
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

test('KR-22, CW-12: review a .md file, send all comments in one batch, and have the agent edit a passage in place', async ({ launch, profile }) => {
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const specPath = join(project, 'spec.md')
  writeFileSync(specPath, SPEC)

  llm = await startFakeLlmServer({
    reply: 'Noted.',
    model: MODEL,
    respond: (body): FakeTurn | undefined => {
      if (!Array.isArray(body?.tools)) return undefined
      const prompt = lastUserText(body)
      // The link as an agent writes it: a Windows path (C:\…) on Windows, a file:// URL elsewhere.
      // Neither can be a DOM href, so this checks the chat still offers it as a link that opens.
      if (prompt.includes('SHOW-SPEC')) return { content: `The spec is at [spec.md](${process.platform === 'win32' ? specPath : pathToFileURL(specPath).href}).` }
      if (prompt.includes('in place. Change only this passage') && prompt.includes('Instruction:')) {
        if (lastMessageRole(body) === 'tool') return { content: 'Edited the passage.' }
        return {
          toolCalls: [{
            name: 'edit',
            arguments: {
              _displayName: 'Edit spec', _intent: 'Edit spec', path: specPath,
              edits: [{ oldText: 'Show a generic error when sign-in fails.', newText: NEW_ERRORS_TEXT }],
            },
          }],
        }
      }
      return undefined
    },
  })

  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await useExecuteMode(window)

  // The agent points at a spec; opening it from the chat opens Review mode.
  await sendMessage(window, 'SHOW-SPEC please')
  await window.getByRole('link', { name: 'spec.md' }).first().click()
  const review = window.getByTestId('markdown-review')
  await expect(review.getByRole('heading', { name: 'Sign-in spec' })).toBeVisible()
  await expect(window.getByRole('article', { name: 'Review of spec.md' })).toBeVisible()

  // Comment on two passages (KR-22).
  await selectInDocument(window, 'email address')
  await window.getByRole('button', { name: 'Comment', exact: true }).click()
  await window.getByRole('textbox', { name: 'Comment on the selected passage' }).fill('Also allow single sign-on.')
  await window.keyboard.press('Enter')
  await selectInDocument(window, 'generic error')
  await window.getByRole('button', { name: 'Comment', exact: true }).click()
  await window.getByRole('textbox', { name: 'Comment on the selected passage' }).fill('Too vague.')
  await window.keyboard.press('Enter')

  const comments = window.getByRole('complementary', { name: 'Review comments' })
  await expect(comments.getByRole('article')).toHaveCount(2)
  // Both passages are highlighted in the document.
  expect(await window.evaluate(() => [...(CSS.highlights as unknown as Map<string, Highlight>).values()].reduce((n, h) => n + h.size, 0))).toBe(2)

  // Send all comments to the agent in one message.
  await comments.getByRole('button', { name: /Send 2 to agent/ }).click()
  await expect(window.getByRole('status')).toHaveText('Sent 2 comments to the current chat.')
  await expect(comments.getByRole('article')).toHaveCount(0)
  await expect.poll(() => llm.requests.filter(r => r.body?.stream === true && lastUserText(r.body).includes('Review comments on `')).length).toBe(1)
  const batch = lastUserText(llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes('Review comments on `'))!.body)
  expect(batch).toContain(`Review comments on \`${specPath}\` (2 comments):`)
  expect(batch).toContain('> email address')
  expect(batch).toContain('Also allow single sign-on.')
  expect(batch).toContain('> generic error')
  expect(batch).toContain('Too vague.')
  // QA 2026-11-10 (F4): a comment batch asks for edits; it must never be tagged a question
  // (that turn would only propose the change in Guarded or Execute mode).
  await expect(window.getByText('Noted.').first()).toBeVisible({ timeout: 60_000 })
  await expect(window.getByText('Question · answered without changes')).toHaveCount(0)

  // Edit with Claude (CW-12): select a passage, describe the change, and the agent rewrites it in the file.
  await selectInDocument(window, 'Show a generic error when sign-in fails.')
  await window.getByRole('button', { name: 'Edit with agent' }).click()
  await window.getByRole('textbox', { name: 'How should the agent change this passage?' }).fill('Say which field was wrong.')
  await window.keyboard.press('Enter')
  await expect(window.getByRole('status')).toContainText('Asked the agent to edit the passage')

  await expect.poll(() => readFileSync(specPath, 'utf-8'), { timeout: 90_000 }).toContain(NEW_ERRORS_TEXT)
  expect(readFileSync(specPath, 'utf-8')).toBe(SPEC.replace('Show a generic error when sign-in fails.', NEW_ERRORS_TEXT))
  // The open review shows the edited document.
  await expect(review.getByText(NEW_ERRORS_TEXT)).toBeVisible()
  await expect(review.getByText('Show a generic error')).toHaveCount(0)

  expect(pageErrors).toEqual([])
})

test('KR-22: a .md tab in the editor switches to Review and sends comments to the focused chat', async ({ launch, profile }) => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await startNewSession(window)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 60_000 })

  const [sessionDir] = findSessionDirs(profile.configDir)
  expect(sessionDir).toBeTruthy()
  const specPath = join(sessionDir!, 'notes.md')
  writeFileSync(specPath, SPEC)

  // Clicking a .md session file opens it in Review mode.
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('notes.md', { exact: true }).click()
  await expect(window.getByRole('article', { name: 'Review of notes.md' })).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByRole('article', { name: 'Review of notes.md' })).toHaveCount(0)

  // "Open in Editor" shows the source in the editor, with a Review toggle on the tab.
  await window.getByText('notes.md', { exact: true }).click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Open in Editor' }).click()
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect(workbench.getByRole('tab', { name: /notes\.md/ })).toHaveAttribute('aria-selected', 'true')

  // The Markdown tab offers Review; turning it on replaces the source editor.
  const toggle = workbench.getByRole('button', { name: 'Review', exact: true })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  const review = workbench.getByTestId('markdown-review')
  await expect(review.getByRole('heading', { name: 'Sign-in spec' })).toBeVisible()
  await expect(workbench.getByTestId('workbench-code-editor')).toHaveCount(0)

  await selectInDocument(window, 'a password')
  await window.getByRole('button', { name: 'Comment', exact: true }).click()
  await window.getByRole('textbox', { name: 'Comment on the selected passage' }).fill('Mention the length rule.')
  await window.keyboard.press('Enter')
  await review.getByRole('button', { name: /Send 1 to agent/ }).click()
  await expect(review.getByRole('status')).toHaveText('Sent 1 comment to the current chat.')

  await expect.poll(() => llm.requests.filter(r => r.body?.stream === true && lastUserText(r.body).includes(`Review comments on \`${specPath}\` (1 comment):`)).length).toBe(1)
  const batch = lastUserText(llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes('Review comments on `'))!.body)
  expect(batch).toContain('> a password')
  expect(batch).toContain('Mention the length rule.')

  // A change on disk shows in the open review.
  writeFileSync(specPath, SPEC.replace('a password', 'a passphrase'))
  await expect(review.getByText('The user signs in with an email address and a passphrase.')).toBeVisible()

  // Turning Review off shows the source again.
  await toggle.click()
  await expect(workbench.getByTestId('workbench-code-editor')).toBeVisible()

  expect(pageErrors).toEqual([])
})
