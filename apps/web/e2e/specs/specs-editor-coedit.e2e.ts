/**
 * SPC-03's co-editing journeys on the local stack, in a fresh organisation per test (SPC-16's `specsTeam`): the
 * organisation's owner (`page`) and `editor@acme.test` (a context of their own) edit the same spec document.
 *
 * - AC1: text one person types shows for the other within 500 ms at the 95th percentile, with the typist's caret and
 *   name in the paragraph they type in.
 * - AC2: after both type for 2 minutes in two places, the stored Markdown is what both editors show (SPC-15's codec),
 *   and every line of the starter document they did not type in is byte-identical.
 * - AC3, AC4: ticking task 2.1 changes only its state character; Enter at the end of 2.2 makes 2.3, Tab makes it
 *   2.2.1, and no other id changes.
 * - AC12: Enter at the end of 2.2 in both browsers at once keeps both new tasks, the duplicate shows "Duplicate id 2.3"
 *   within 1 s in both, and **Use next free id** makes it 2.4.
 * - AC10, AC17: `<script>` in a raw block is text and runs nothing (front matter, in steering documents only, has the
 *   same view); a pasted `javascript:` link and an image with `onerror` leave the text only, no dialog opens, and the
 *   page breaks no CSP rule (`cspGuard`).
 * - Input beyond the keyboard: a Japanese IME's composition, an emoji with joiners and right-to-left text reach the
 *   other person and the stored Markdown as typed; Google Docs' and Word's HTML pastes keep their text, not their
 *   styling (Chromium's CDP `Input.imeSetComposition`; dead keys are not simulated).
 * - AC11: extension points registered through the page's development hook (as SPC-04 to SPC-17 will register them).
 * - AC18: signed out, a document's address goes to sign-in and back to the document.
 *
 * The timing targets are for Chromium on the CI runner; Firefox and WebKit run the same steps and check the same
 * results, with the timings logged only.
 */
import type { Page } from '@playwright/test'
import { atProvider, pressOnProvider } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { expectDocumentAction, expectNoDocumentAction } from './support/document-actions.ts'
import { expect, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorMarkdown, editorSpec, openDocument, p95, pasteHtml, REGISTRIES_GLOBAL, seedDocument, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'

const TASKS = [
  '# Implementation Plan',
  '',
  '- [ ] 1. Add the theme setting',
  '  - [ ] 1.1 Store the choice per person',
  '  - _Requirements: 1.1_',
  '- [ ] 2. Apply the theme',
  '  - [ ] 2.1 Read the choice at start',
  '  - [ ] 2.2 Switch without a reload',
  '  - _Requirements: 1.2, 2.1_',
  '- [ ] 3. Document the toggle',
  '',
].join('\n')

/** The lines of `after` that differ from `before` (same number of lines expected). */
function changedLines(before: string, after: string): Array<{ line: number; before: string; after: string }> {
  const a = before.split('\n')
  const b = after.split('\n')
  expect(b.length, 'the number of lines').toBe(a.length)
  return a.flatMap((line, i) => (line === b[i] ? [] : [{ line: i, before: line, after: b[i]! }]))
}

async function displayName(page: Page): Promise<string> {
  const me = (await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { user: { displayName: string | null } }
  return (me.user.displayName ?? '').slice(0, 100) || 'Someone'
}

async function twoPeople(page: Page, team: SpecsTeam, target: EditorSpec, kind: 'requirements' | 'tasks'): Promise<Page> {
  const other = team.people[EDITOR]!.page
  await openDocument(page, team, target, kind)
  await openDocument(other, team, target, kind)
  for (const p of [page, other]) {
    await expect(p.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
    await expect(p.locator('[data-editor-editable="true"]')).toBeVisible()
    await expect(p.locator('[data-presence]')).toHaveAttribute('data-presence', '2')
  }
  return other
}

test('AC1: what one person types shows for the other within 500 ms (p95), with their caret and name where they type', async ({ page, browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const other = await twoPeople(page, team, target, 'requirements')

  await other.evaluate(() => {
    const root = document.querySelector('[data-spec-editor-content]')!
    const seen: Record<string, number> = {}
    ;(window as unknown as { __seen: Record<string, number> }).__seen = seen
    // the document's text only: a remote caret's name label sits inside the paragraph and is not typed text
    const typedText = () => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: node => (node.parentElement?.closest('.collaboration-carets__caret') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      })
      let text = ''
      while (walker.nextNode()) text += walker.currentNode.nodeValue ?? ''
      return text
    }
    new MutationObserver(() => {
      for (const m of typedText().matchAll(/q(\d\d)z/g)) seen[m[1]!] ??= Date.now()
    }).observe(root, { subtree: true, childList: true, characterData: true })
  })
  await page.evaluate(() => {
    const typed: number[] = []
    ;(window as unknown as { __typed: number[] }).__typed = typed
    document.querySelector('[data-spec-editor-content]')!.addEventListener('beforeinput', (e) => {
      if ((e as InputEvent).data === 'z') typed.push(Date.now())
    })
  })
  await caretAtEndOf(page, 'so that <benefit>')
  const SAMPLES = 40
  for (let i = 0; i < SAMPLES; i++) {
    const sample = String(i).padStart(2, '0')
    // 25 keys a second, a fast typist's pace (SPC-02 closes a socket past 60 messages a second)
    await page.keyboard.type(` q${sample}z`, { delay: 40 })
    // the next sample once this one has arrived
    await other.waitForFunction(key => key in (window as unknown as { __seen: Record<string, number> }).__seen, sample, { polling: 'raf' })
  }
  await expect.poll(() => other.evaluate(() => Object.keys((window as unknown as { __seen: object }).__seen).length)).toBe(SAMPLES)
  const typed = await page.evaluate(() => (window as unknown as { __typed: number[] }).__typed)
  const seen = await other.evaluate(() => (window as unknown as { __seen: Record<string, number> }).__seen)
  expect(typed).toHaveLength(SAMPLES)
  const latencies = typed.map((at, i) => seen[String(i).padStart(2, '0')]! - at)
  console.log(`[spc-03] ${browserName} typed-to-shown: p50 ${[...latencies].sort((a, b) => a - b)[SAMPLES >> 1]} ms, p95 ${p95(latencies)} ms, max ${Math.max(...latencies)} ms (sample ${latencies.indexOf(Math.max(...latencies))} of ${SAMPLES})`)
  if (browserName === 'chromium') expect(p95(latencies), 'typed-to-shown p95 (ms)').toBeLessThan(500)

  // the typist's caret and name, in the paragraph they type in, after what they typed
  const name = await displayName(page)
  const caretOf = `.collaboration-carets__caret[data-caret-user="${team.owner.userId}"]`
  const caret = editorContent(other).locator(caretOf)
  await expect(caret).toBeVisible()
  await expect(caret.locator('.collaboration-carets__label')).toHaveText(name)
  const paragraph = editorContent(other).locator('p').filter({ has: other.locator(caretOf) })
  await expect(paragraph).toContainText('q39z')
  expect(await paragraph.evaluate((p, userId) => {
    const c = p.querySelector(`[data-caret-user="${userId}"]`)!
    const range = document.createRange()
    range.selectNodeContents(p)
    range.setEndBefore(c)
    return range.toString().endsWith('q39z')
  }, team.owner.userId), 'the caret is right after the last text typed').toBe(true)
  const face = other.locator(`[data-presence-person="${team.owner.userId}"]`)
  await expect(face.getByLabel(name, { exact: true }).or(face.getByText(name, { exact: true })).first()).toBeAttached()
})

test('AC2: after 2 minutes of typing by both, the stored Markdown is what both editors show and the untouched starter lines are byte-identical', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const original = await storedMarkdown(team, documentId)
  const other = await twoPeople(page, team, target, 'requirements')

  await caretAtEndOf(page, 'so that <benefit>')
  await caretAtEndOf(other, 'WHILE <state> THE <system>')
  const words = ['theme', 'dark', 'light', 'contrast', 'toggle', 'saved', 'per', 'person', 'at', 'once']
  const typeFor = async (p: Page, ms: number, seed: number) => {
    const end = Date.now() + ms
    let i = seed
    while (Date.now() < end) {
      await p.keyboard.type(` ${words[i++ % words.length]}`, { delay: 50 })
    }
  }
  await Promise.all([typeFor(page, 120_000, 0), typeFor(other, 120_000, 5)])

  // both editors converge, then the stored text follows (2 s after the last change)
  await expect.poll(async () => (await editorMarkdown(page, 'requirements')) === (await editorMarkdown(other, 'requirements')), { timeout: 15_000 }).toBe(true)
  const shown = await editorMarkdown(page, 'requirements')
  const stored = await untilStored(team, documentId, md => md === shown, 'equals what both editors show')
  expect(stored).toBe(await editorMarkdown(other, 'requirements'))

  const changed = changedLines(original, stored)
  expect(changed.map(c => c.before)).toEqual(['**User Story:** As a <role>, I want <capability>, so that <benefit>', '3. WHILE <state> THE <system> SHALL <response>'])
  for (const c of changed) {
    expect(c.after.startsWith(c.before), `line ${c.line + 1} keeps what was there`).toBe(true)
    expect(c.after.length).toBeGreaterThan(c.before.length + 100)
  }
})

test('AC3, AC4: ticking 2.1 changes only its state character; Enter after 2.2 makes 2.3, Tab makes it 2.2.1, no other id changes', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.tasks!
  await seedDocument(team, documentId, TASKS)
  const other = await twoPeople(page, team, target, 'tasks')

  // AC3: the box cycles [ ] → [-] → [x] (step 5); the stored Markdown changes in that one character
  const box = editorContent(page).locator('[data-task-id="2.1"] [data-task-box]')
  await expect(box).toHaveAttribute('aria-checked', 'false')
  await expect(box).toHaveAccessibleName(en('specs.editor.task.boxLabel', { id: '2.1', state: en('specs.editor.task.state.pending') }))
  await box.click()
  await expect(box).toHaveAttribute('aria-checked', 'mixed')
  await box.click()
  await expect(box).toHaveAttribute('aria-checked', 'true')
  await expect(editorContent(other).locator('[data-task-id="2.1"] [data-task-box]')).toHaveAttribute('aria-checked', 'true')
  const ticked = TASKS.replace('  - [ ] 2.1 Read', '  - [x] 2.1 Read')
  expect(await untilStored(team, documentId, md => md === ticked, 'only 2.1 ticked')).toBe(ticked)

  // AC4: Enter at the end of 2.2, a title, then Tab
  await caretAtEndOf(page, 'Switch without a reload')
  await page.keyboard.press('Enter')
  await expect(editorContent(page).locator('[data-task-id="2.3"]')).toBeVisible()
  await page.keyboard.type('Remember the system theme')
  await page.keyboard.press('Tab')
  await expect(editorContent(page).locator('[data-task-id="2.2.1"]')).toContainText('Remember the system theme')
  await expect(editorContent(page).locator('[data-task-id="2.3"]')).toHaveCount(0)
  await expect(editorContent(other).locator('[data-task-id="2.2.1"]')).toContainText('Remember the system theme')
  const expected = ticked.replace('  - [ ] 2.2 Switch without a reload\n', '  - [ ] 2.2 Switch without a reload\n    - [ ] 2.2.1 Remember the system theme\n')
  const stored = await untilStored(team, documentId, md => md === expected, '2.2.1 added under 2.2, nothing else changed')
  const ids = (md: string) => [...md.matchAll(/^\s*- \[.\]\*? ([\d.]+)/gm)].map(m => m[1])
  expect(ids(stored)).toEqual(['1.', '1.1', '2.', '2.1', '2.2', '2.2.1', '3.'])
})

test('AC12: Enter after 2.2 in both browsers at once keeps both tasks, the duplicate is named within 1 s in both, and Use next free id makes it 2.4', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.tasks!
  await seedDocument(team, documentId, TASKS)
  const other = await twoPeople(page, team, target, 'tasks')

  await caretAtEndOf(page, 'Switch without a reload')
  await caretAtEndOf(other, 'Switch without a reload')
  await Promise.all([page.keyboard.press('Enter'), other.keyboard.press('Enter')])
  await Promise.all([page.keyboard.type('Owner task'), other.keyboard.type('Editor task')])
  const started = Date.now()
  for (const p of [page, other]) {
    await expect(editorContent(p).locator('[data-task-id="2.3"]')).toHaveCount(2, { timeout: 5_000 })
    await expect(editorContent(p).locator('[data-duplicate-chip="2.3"]')).toHaveCount(1, { timeout: 5_000 })
  }
  const chipAfter = Date.now() - started
  console.log(`[spc-03] duplicate chip in both browsers after ${chipAfter} ms`)
  expect(chipAfter, 'the chip shows within 1 s').toBeLessThan(1_000)
  for (const p of [page, other]) {
    await expect(editorContent(p)).toContainText('Owner task')
    await expect(editorContent(p)).toContainText('Editor task')
    await expect(editorContent(p).locator('[data-duplicate-chip="2.3"]')).toContainText(en('specs.editor.duplicateTaskId', { id: '2.3' }))
  }

  await editorContent(page).locator('[data-duplicate-fix]').click()
  for (const p of [page, other]) {
    await expect(editorContent(p).locator('[data-task-id="2.4"]')).toHaveCount(1)
    await expect(editorContent(p).locator('[data-task-id="2.3"]')).toHaveCount(1)
    await expect(editorContent(p).locator('[data-duplicate-chip]')).toHaveCount(0)
  }
  const stored = await untilStored(team, documentId, md => /- \[ \] 2\.4 /.test(md) && /- \[ \] 2\.3 /.test(md), '2.3 and 2.4')
  const before = TASKS.split('\n')
  const lines = stored.split('\n')
  // the two new lines come after 2.2, everything else is as it was
  expect(lines.filter(l => !/ 2\.[34] (Owner|Editor) task$/.test(l))).toEqual(before)
  expect(lines.filter(l => /^ {2}- \[ \] 2\.[34] (Owner|Editor) task$/.test(l))).toHaveLength(2)
})

test('AC10, AC17: script in a raw block is text and runs nothing; a pasted javascript: link and onerror image leave the text only', async ({ page, browser, specsTeam, consoleGuard, cspGuard }) => {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  // front matter belongs to steering and product documents, which this page does not open: it is drawn by the same
  // text-block view as a raw block (nodes/RawBlockView.ts)
  const markdown = [
    '# Requirements Document: Raw',
    '',
    '<script>window.__specsPwned = "raw block"</script>',
    '<img src=x onerror="window.__specsPwned = \'raw image\'">',
    '',
    '## Introduction',
    '',
    'Paste here.',
    '',
  ].join('\n')
  await seedDocument(team, documentId, markdown)
  await openDocument(page, team, target, 'requirements')

  // two HTML blocks (the script, then the image): each a raw block of text
  const raw = editorContent(page).locator('[data-type="raw-block"]')
  await expect(raw.locator('code')).toHaveText(['<script>window.__specsPwned = "raw block"</script>', '<img src=x onerror="window.__specsPwned = \'raw image\'">'])
  await expect(raw.locator('.spec-text-block-label')).toHaveText([en('specs.editor.rawBlock.label'), en('specs.editor.rawBlock.label')])
  expect(await editorContent(page).locator('script, img, iframe').count()).toBe(0)

  await caretAtEndOf(page, 'Paste here.')
  await pasteHtml(page, '<a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)>', 'x')
  await expect(editorContent(page).locator('p').filter({ hasText: 'Paste here.' })).toHaveText('Paste here.x')
  expect(await editorContent(page).locator('a[href^="javascript"], img').count()).toBe(0)
  // the link mark refuses the address (SPC-15): no link at all
  expect(await editorContent(page).locator('a').count()).toBe(0)
  await holds(async () => [await page.evaluate(() => (window as unknown as { __specsPwned?: string }).__specsPwned ?? null), dialogs.length], [null, 0], 500, 'a script run or a dialog')
  const stored = await untilStored(team, documentId, md => md.includes('Paste here.x'), 'the paste is stored')
  expect(stored).not.toContain('javascript:')
  expect(stored).not.toContain('onerror=alert')
  expect(consoleGuard.problems()).toEqual([])
  expect(cspGuard.problems()).toEqual([])
})

test('an IME, emoji and right-to-left text reach the other person and the stored Markdown as typed; Docs and Word pastes keep only their text', async ({ page, browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  const other = await twoPeople(page, team, target, 'requirements')
  await caretAtEndOf(page, 'so that <benefit>')
  await page.keyboard.type(' ')
  if (browserName === 'chromium') {
    // what a Japanese IME sends: にほん composed, then 日本 committed
    const cdp = await page.context().newCDPSession(page)
    for (const text of ['に', 'にほ', 'にほん']) await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await cdp.send('Input.insertText', { text: '日本' })
  } else {
    await page.keyboard.insertText('日本')
  }
  await page.keyboard.insertText(' 👩‍💻 שלום עולם')
  const typed = ' 日本 👩‍💻 שלום עולם'
  await expect(editorContent(other)).toContainText(`so that <benefit>${typed}`)
  await expect(editorContent(page)).not.toContainText('にほ')
  const stored = await untilStored(team, documentId, md => md.includes('שלום עולם'), 'the text typed')
  expect(stored).toContain(`so that <benefit>${typed}\n`)
  expect(stored.split('日本')).toHaveLength(2)

  // Google Docs wraps its HTML in <b style="font-weight:normal" id="docs-internal-guid-…"> with inline styles
  await caretAtEndOf(page, 'שלום עולם')
  await pasteHtml(page, '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-5a1b"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:#ffff00;font-weight:700;"> Docs bold</span><span style="font-size:11pt;font-family:Arial,sans-serif;color:#ff0000;"> docs plain</span></b>', ' Docs bold docs plain')
  // Word: MsoNormal paragraphs, mso- styles and <o:p>
  await caretAtEndOf(page, 'docs plain')
  await pasteHtml(page, '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><p class=MsoNormal><span style=\'font-family:"Calibri",sans-serif;mso-bidi-font-family:Arial\'>Word line<o:p></o:p></span></p></body></html>', 'Word line')
  await expect(editorContent(other)).toContainText('docs plain')
  await expect(editorContent(other)).toContainText('Word line')
  for (const p of [page, other]) {
    // the pasted styles, classes and ids are gone (a remote caret and its label keep their own colour)
    const leftovers = await editorContent(p).locator('[style*="font"], [style*="color"], [style*="mso"], [class*="Mso"], [id^="docs-internal"]').evaluateAll(els =>
      els.filter(e => !e.closest('.collaboration-carets__caret, .collaboration-carets__selection')).map(e => e.outerHTML.slice(0, 120)),
    )
    expect(leftovers).toEqual([])
  }
  const pasted = await untilStored(team, documentId, md => md.includes('Word line'), 'the pastes')
  expect(pasted).toMatch(/Docs bold/)
  expect(pasted).toContain('docs plain')
  for (const leftover of ['font-family', 'docs-internal', 'Mso', 'o:p', 'mso-', '<span', '<b ']) expect(pasted).not.toContain(leftover)
  expect(await editorMarkdown(other, 'requirements')).toBe(await editorMarkdown(page, 'requirements'))
})

test('AC11: actions registered for the selection and the toolbar show where they belong; run gets the selected text; an id twice throws', { tag: '@development' }, async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await openDocument(page, team, target, 'requirements')

  const thrown = await page.evaluate((name) => {
    type Registries = { registerSpecDocumentAction(a: unknown): () => void }
    const r = (window as unknown as Record<string, Registries>)[name]!
    const w = window as unknown as { __ran: string[]; __hide: boolean }
    w.__ran = []
    w.__hide = false
    r.registerSpecDocumentAction({
      id: 'e2e.selection',
      labelKey: 'specs.editor.mode.suggesting',
      placement: 'selection',
      place: 'selection',
      visible: () => !w.__hide,
      run: (ctx: { selection: { text: string } | null }) => void w.__ran.push(ctx.selection?.text ?? ''),
    })
    r.registerSpecDocumentAction({ id: 'e2e.toolbar', labelKey: 'specs.editor.mode.viewing', placement: 'toolbar', visible: () => true, run: () => undefined })
    try {
      r.registerSpecDocumentAction({ id: 'e2e.toolbar', labelKey: 'specs.editor.mode.viewing', placement: 'toolbar', visible: () => true, run: () => undefined })
      return null
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  }, REGISTRIES_GLOBAL)
  expect(thrown).toContain('already registered')

  await expectDocumentAction(page, 'e2e.toolbar', en('specs.editor.mode.viewing'))
  await expectNoDocumentAction(page, 'e2e.selection')
  const menuAction = page.locator('[data-selection-menu] [data-document-action="e2e.selection"]')
  await expect(menuAction).toHaveCount(0)

  await selectText(page, 'Dark mode')
  await expect(menuAction).toBeVisible()
  await menuAction.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __ran: string[] }).__ran)).toEqual(['Dark mode'])

  // with the keyboard: a selection made with Shift+Arrow shows it too; without a selection it goes
  await caretAtEndOf(page, 'Requirements Document: Dark mode toggle')
  await expect(menuAction).toHaveCount(0)
  for (let i = 0; i < 'toggle'.length; i++) await page.keyboard.press('Shift+ArrowLeft')
  await expect(menuAction).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(menuAction).toHaveCount(0)

  // hidden while its visible says no
  await page.evaluate(() => { (window as unknown as { __hide: boolean }).__hide = true })
  await selectText(page, 'Introduction')
  // (the menu itself stays for SPC-05's Comment)
  await expect(menuAction).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __ran: string[] }).__ran)).toEqual(['Dark mode'])
})

test('AC18: signed out, a document\'s address goes to sign-in and back to the document', async ({ page }) => {
  const path = '/o/acme-dev/specs/NEX/s/demo/requirements'
  await page.goto(path)
  await expect(page).toHaveURL(`${stack.web}/sign-in?returnTo=${encodeURIComponent(path)}`)
  await page.getByRole('button', { name: en('web.signIn.continue') }).click()
  await atProvider(page)
  await pressOnProvider(page, page.getByRole('button', { name: /owner@acme\.test/ }))
  await expect(page).toHaveURL(`${stack.web}${path}`)
  await expect(page.locator('[data-document-tab="requirements"]')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', /synced|saving/)
})
