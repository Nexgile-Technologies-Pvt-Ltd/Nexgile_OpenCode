/**
 * Supervised review of the agent's file changes (issue #34, gap-analysis row KR-36):
 * per-hunk and per-file Accept / Reject, Accept all / Reject all, rejecting
 * restores the file on disk, and an inline "Ask" on a hunk sends the change
 * to the agent.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'

const MODEL = 'fake-model'

/** Each prompt keyword makes the fake model call these tools once, then reply. */
type Script = Record<string, { toolCalls: FakeTurn['toolCalls']; done: string }>

function scriptedModel(script: Script) {
  return (body: any): FakeTurn | undefined => {
    if (!Array.isArray(body?.tools)) return undefined // title generation and other side calls
    const prompt = lastUserText(body)
    const entry = Object.entries(script).find(([keyword]) => prompt.includes(keyword))
    if (!entry) return undefined
    const [, step] = entry
    // After the tool results come back, finish the turn with a reply.
    if (lastMessageRole(body) === 'tool') return { content: step.done }
    return { toolCalls: step.toolCalls }
  }
}

async function allowTestFileChanges(window: Page) {
  await window.getByRole('button', { name: /^Permissions:/ }).click()
  await window.getByRole('option', { name: /^Bypass permissions/ }).click()
  await expect(window.getByRole('button', { name: 'Permissions: Bypass permissions' })).toBeVisible()
}

const transcriptMessage = (window: Page, text: string) =>
  window.getByRole('paragraph').filter({ hasText: text }).first()

let llm: FakeLlmServer

test.afterEach(async () => {
  await llm?.close()
})

test('KR-36: accept and reject agent edits per hunk, per file and for the whole turn; ask about a hunk', async ({ launch, profile }) => {
  const project = join(profile.home, 'project')
  mkdirSync(project, { recursive: true })
  const notes = join(project, 'notes.txt')
  const created = join(project, 'created.txt')
  const a = join(project, 'a.txt')
  const b = join(project, 'b.txt')
  writeFileSync(notes, 'one\ntwo\nthree\nfour\nfive\n')
  writeFileSync(a, 'alpha\n')
  writeFileSync(b, 'bravo\n')
  const read = (path: string) => readFileSync(path, 'utf-8')

  llm = await startFakeLlmServer({
    reply: 'Happy to explain.',
    model: MODEL,
    respond: scriptedModel({
      'FIRST-TURN': {
        toolCalls: [
          { name: 'edit', arguments: { _displayName: 'Edit notes', _intent: 'Edit notes', path: notes, edits: [{ oldText: 'two\n', newText: 'TWO\n' }, { oldText: 'five\n', newText: 'FIVE\nsix\n' }] } },
          { name: 'write', arguments: { _displayName: 'Create file', _intent: 'Create file', path: created, content: 'hello\nworld\n' } },
        ],
        done: 'First turn done.',
      },
      'SECOND-TURN': {
        toolCalls: [
          { name: 'write', arguments: { _displayName: 'Rewrite a', _intent: 'Rewrite a', path: a, content: 'ALPHA\n' } },
          { name: 'write', arguments: { _displayName: 'Rewrite b', _intent: 'Rewrite b', path: b, content: 'BRAVO\n' } },
        ],
        done: 'Second turn done.',
      },
    }),
  })

  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llm.baseUrl, MODEL)
  await allowTestFileChanges(window)

  // ── Turn 1: the agent edits notes.txt in two places and creates created.txt ──
  await sendMessage(window, 'Please do the FIRST-TURN edits')
  await expect(transcriptMessage(window, 'First turn done.')).toBeVisible({ timeout: 90_000 })
  expect(read(notes)).toBe('one\nTWO\nthree\nfour\nFIVE\nsix\n')
  expect(read(created)).toBe('hello\nworld\n')

  await window.getByRole('button', { name: /^See all/ }).first().click()
  await expect(window.getByText('Review changes in 2 files')).toBeVisible()
  await expect(window.getByText('3 changes to review')).toBeVisible()
  await window.screenshot({ path: test.info().outputPath('review-overlay.png') })

  const nativeWindow = await app.browserWindow(window)
  const closePreview = window.getByRole('button', { name: 'Close (Esc)', exact: true })
  const captions = window.locator('[data-window-caption]')
  for (const zoom of [1, 1.75, 2.5]) {
    await nativeWindow.evaluate((win, factor) => win.webContents.setZoomFactor(factor), zoom)
    await expect(window.locator('[data-file-preview]')).toBeVisible()
    await expect(captions).toBeHidden()
    await expect.poll(() => closePreview.evaluate(button => {
      const rect = button.getBoundingClientRect()
      return Math.abs(window.innerWidth - rect.right - 12)
    }), { message: 'Close keeps the 12px right gutter at ' + zoom * 100 + '% zoom' }).toBeLessThan(1)
    // Each button must receive the click at its own center, including after the header wraps.
    for (const control of [closePreview, window.getByRole('button', { name: 'Accept all changes', exact: true }),
      window.getByRole('button', { name: 'Reject all changes', exact: true })]) {
      await control.click({ trial: true })
    }
    const title = window.getByText('Review changes in 2 files', { exact: true })
    await expect.poll(() => title.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return rect.width > 0 && el.contains(target)
    })).toBe(true)
  }
  await closePreview.click()
  await expect(closePreview).toBeHidden()
  if (process.platform === 'win32') {
    await expect(captions).toBeVisible()
    await expect(captions.getByRole('button')).toHaveCount(3)
    // Playwright clicks bypass Electron's native drag regions. Check the same points with Windows.
    const handle = await nativeWindow.evaluate(win => win.getNativeWindowHandle().readUInt32LE(0))
    const centers = await captions.getByRole('button').evaluateAll(buttons => buttons.map(button => {
      const rect = button.getBoundingClientRect()
      const x = Math.round((rect.left + rect.width / 2) * devicePixelRatio)
      const y = Math.round((rect.top + rect.height / 2) * devicePixelRatio)
      return [x, y].join(',')
    }).join(';'))
    const probe = fileURLToPath(new URL('./support/caption-hit-test.ps1', import.meta.url))
    const hits = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', probe,
      '-WindowHandle', String(handle), '-Points', centers], { encoding: 'utf8', windowsHide: true })
    expect(hits.trim().split(/\s+/)).toEqual(['1', '1', '1'])
    const maximized = await nativeWindow.evaluate(win => win.isMaximized())
    const toggleSize = captions.getByRole('button', { name: /^(Maximize|Restore window)$/ })
    await toggleSize.click()
    await expect.poll(() => nativeWindow.evaluate(win => win.isMaximized())).toBe(!maximized)
    await toggleSize.click()
    await expect.poll(() => nativeWindow.evaluate(win => win.isMaximized())).toBe(maximized)
    await captions.getByRole('button', { name: 'Minimize' }).click()
    await expect.poll(() => nativeWindow.evaluate(win => win.isMinimized())).toBe(true)
    await nativeWindow.evaluate(win => win.restore())
  }
  await nativeWindow.evaluate(win => win.webContents.setZoomFactor(1))
  await window.getByRole('button', { name: /^See all/ }).first().click()

  // Reject one hunk: only that part of the file is restored on disk.
  await window.getByRole('button', { name: 'Reject change at line 2' }).click()
  await expect(window.getByText('2 changes to review')).toBeVisible()
  expect(read(notes)).toBe('one\ntwo\nthree\nfour\nFIVE\nsix\n')

  // Accept the other hunk: the file keeps it and it leaves the pending list.
  await window.getByRole('button', { name: 'Accept change at lines 5–6' }).click()
  await expect(window.getByText('1 change to review')).toBeVisible()
  expect(read(notes)).toBe('one\ntwo\nthree\nfour\nFIVE\nsix\n')
  await expect(window.getByRole('region', { name: 'Changes in notes.txt' }).getByText('All changes in this file have been reviewed.')).toBeVisible()

  // Ask about the remaining hunk: the question goes to the agent with the change.
  await window.getByRole('button', { name: 'Ask about change at lines 1–2' }).click()
  await window.getByRole('textbox', { name: 'Question about change at lines 1–2' }).fill('Why create this file?')
  await window.keyboard.press('Enter')
  await expect(transcriptMessage(window, 'Happy to explain.')).toBeVisible({ timeout: 90_000 })
  const askRequest = llm.requests.find(r => r.body?.stream === true && lastUserText(r.body).includes('Why create this file?'))
  expect(lastUserText(askRequest?.body)).toContain('created.txt')
  expect(lastUserText(askRequest?.body)).toContain('+hello')

  // Reopen the first turn's review: what was reviewed stays reviewed.
  await window.getByRole('button', { name: /^See all/ }).first().click()
  await expect(window.getByText('1 change to review')).toBeVisible()
  await window.getByRole('button', { name: 'Reject all changes', exact: true }).click()
  await expect(window.getByText('All changes reviewed')).toBeVisible()
  expect(existsSync(created)).toBe(false) // the turn created it, so rejecting removes it
  expect(read(notes)).toBe('one\ntwo\nthree\nfour\nFIVE\nsix\n')
  await window.keyboard.press('Escape')

  // ── Turn 2: per-file Reject, then Accept all ──
  await sendMessage(window, 'Now the SECOND-TURN edits')
  await expect(transcriptMessage(window, 'Second turn done.')).toBeVisible({ timeout: 90_000 })
  expect([read(a), read(b)]).toEqual(['ALPHA\n', 'BRAVO\n'])

  await window.getByRole('button', { name: /^See all/ }).last().click()
  await expect(window.getByText('Review changes in 2 files')).toBeVisible()
  await window.getByRole('button', { name: 'Reject all changes in a.txt' }).click()
  await expect(window.getByText('1 change to review')).toBeVisible()
  expect(read(a)).toBe('alpha\n')
  await window.getByRole('button', { name: 'Accept all changes', exact: true }).click()
  await expect(window.getByText('All changes reviewed')).toBeVisible()
  expect(read(b)).toBe('BRAVO\n')

  expect(pageErrors).toEqual([])
  if (process.platform === 'win32') {
    await closePreview.click()
    const closeWindow = captions.getByRole('button', { name: 'Close window' })
    await closeWindow.hover()
    await expect(closeWindow).toHaveCSS('background-color', 'rgb(232, 17, 35)')
    const closed = window.waitForEvent('close')
    await closeWindow.click()
    await closed
  }
})
