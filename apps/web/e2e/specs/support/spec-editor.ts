/**
 * The spec editor's helpers for SPC-03's journeys (`specs-editor-*.e2e.ts`), on SPC-16's `specs-fixtures.ts`:
 *
 * - `editorSpec(team, roles)`: a project with the members in their project roles and a Requirements-First feature
 *   spec ("Dark mode toggle"), with its documents' ids by kind.
 * - `openDocument(page, team, spec, kind, query?)`: the spec's document, once the editor is ready (`synced`, or the
 *   offline copy shown).
 * - `storedMarkdown`, `untilStored`: what `GET …/documents/:id/markdown` answers (SPC-02 writes it 2 s after the last
 *   change, at most every 10 s), read as the organisation's owner.
 * - `seedDocument`, `lockDocument`: platform-api's `scripts/spec-document.ts` (no API writes a document's text, and
 *   SPC-07 approves documents): the text before anyone opened the document, and its stored lock.
 * - `remoteCarets`: that script's other people, whose carets move every 100 ms (AC8).
 * - `editorMarkdown(page, kind)`: what the page's editor shows, serialized with SPC-15's codec. TipTap keeps the
 *   editor on its element (`.editor`), which the page does not otherwise expose.
 * - `pasteHtml`, `dropFile`: a paste and a drop as the browser sends them (`ClipboardEvent`, `DragEvent` with a
 *   `DataTransfer`), which ProseMirror reads like the real ones.
 * - `databases`, `offlineCopySaved`: the page's offline copies in IndexedDB, and a wait until one holds what was typed.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Spec, SpecProjectDetail, SpecsRole } from '@nexgile/platform-client'
import { serializeSpecDoc, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { documentTexts, platformScript } from '../../support/admin.ts'
import { REPO_ROOT } from '../../support/people.ts'
import { stack } from '../../support/stack.ts'
import { steady } from '../../support/waits.ts'
import { commentsBeside } from './side-panel.ts'
import { addProjectMember, createProject, createSpec, expect, openShown, openSpec, type SpecsTeam } from './specs-fixtures.ts'

export const SPEC_NAME = 'Dark mode toggle'

export interface EditorSpec {
  project: SpecProjectDetail
  spec: Spec
  /** The documents' ids by kind. */
  documents: Record<string, string>
}

/** A project (key `key`) with each member in their role, and a feature spec with its starter documents. */
export async function editorSpec(team: SpecsTeam, roles: Record<string, SpecsRole>, key = 'ED'): Promise<EditorSpec> {
  const project = await createProject(team, { name: `Editor ${key}`, key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const spec = await createSpec(team, project.id, { name: SPEC_NAME, type: 'feature' })
  return { project, spec, documents: Object.fromEntries(spec.documents.map(d => [d.kind, d.id])) }
}

export const editorContent = (page: Page) => page.locator('[data-spec-editor-content]')
/**
 * The document's text as the editor shows it, without what the page draws beside the text: TST-1.3's "1 test" or
 * "No test" after an acceptance criterion, and TRC-1.3's marks of sources, arrive a moment after the document opens and
 * after each edit, so a test that compares the text before and after a step reads it here.
 */
export const documentText = (page: Page) => editorContent(page).evaluate((element) => {
  const copy = element.cloneNode(true) as HTMLElement
  for (const drawn of copy.querySelectorAll('[data-criterion-tests], [data-source-mark], [data-under-title]')) drawn.remove()
  return copy.textContent
})
export const collabStatus = (page: Page) => page.locator('[data-collab-status]')
export const editorArea = (page: Page) => page.locator('[data-editor-ready]')

/** Opens the document and waits until the editor is ready (`?perf=1` and others with `query`). */
export async function openDocument(page: Page, team: SpecsTeam, target: { project: Pick<EditorSpec['project'], 'key'>; spec: EditorSpec['spec'] }, kind: SpecDocumentKind, query = ''): Promise<void> {
  if (query) {
    await openShown(page, team, `/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}/${kind}${query}`, page.locator(`[data-spec-page="${target.spec.slug}"]`))
  } else {
    await openSpec(page, team, target.project.key, target.spec.slug, kind)
  }
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  if (query) await commentsBeside(page)
}

/** The stored Markdown, read as the organisation's owner. */
export async function storedMarkdown(team: SpecsTeam, documentId: string): Promise<string> {
  const response = await team.owner.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/documents/${documentId}/markdown`)
  expect(response.status(), 'GET …/markdown').toBe(200)
  return await response.text()
}

/** Waits until the stored Markdown passes `check` (materialised 2 s after the last change, at most every 10 s). */
export async function untilStored(team: SpecsTeam, documentId: string, check: (markdown: string) => boolean, what: string, timeout = 30_000): Promise<string> {
  let last = ''
  await expect.poll(async () => {
    last = await storedMarkdown(team, documentId)
    return check(last)
  }, { message: `the stored Markdown: ${what}`, timeout, intervals: [250, 500, 1000] }).toBe(true)
  return last
}

/** The document's text before anyone opened it (`scripts/spec-document.ts seed`). */
export async function seedDocument(team: SpecsTeam, documentId: string, markdown: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'spec-seed-'))
  try {
    const file = join(dir, 'document.md')
    writeFileSync(file, markdown)
    await documentTexts('seed', '--org', team.orgId, '--document', documentId, '--file', file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * `seedDocument` for many documents at once: a project's worth of texts in the time of one. With `links`, their links and the blocks in them
 * are read out too, as after a change of an opened document.
 */
export async function seedDocuments(team: Pick<SpecsTeam, 'orgId'>, texts: ReadonlyArray<{ document: string; markdown: string }>, { links = false } = {}): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'spec-seed-'))
  try {
    const file = join(dir, 'documents.json')
    writeFileSync(file, JSON.stringify(texts))
    await documentTexts('seed-all', '--org', team.orgId, '--file', file, ...(links ? ['--links', 'yes'] : []))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The document's stored lock (SPC-07 approves; until then the script sets it). Tickets asked for later carry it. */
export async function lockDocument(team: SpecsTeam, documentId: string, lock: 'approved' | 'none'): Promise<void> {
  await documentTexts('lock', '--org', team.orgId, '--document', documentId, '--lock', lock)
}

/** A paragraph appended by `email` over SPC-02's protocol from outside the page (a console could do the same). */
export async function writeFromOutside(team: SpecsTeam, target: EditorSpec, kind: SpecDocumentKind, email: string, text: string): Promise<{ status: string; sent: boolean; changed: boolean; stored: boolean }> {
  const out = await platformScript(['scripts/spec-document.ts', 'write', '--base', stack.web, '--as', email, '--org', team.orgSlug, '--project', target.project.key, '--spec', target.spec.slug, '--doc', kind, '--text', text])
  return JSON.parse(out.trim().split('\n').pop() ?? '{}') as { status: string; sent: boolean; changed: boolean; stored: boolean }
}

/** `count` other connections whose carets move every 100 ms, until `stop()`. */
export async function remoteCarets(team: SpecsTeam, target: EditorSpec, kind: SpecDocumentKind, emails: string[], count: number, seconds = 120): Promise<{ stop(): Promise<void> }> {
  const args = ['--env-file=../../infra/.env.local', 'scripts/spec-document.ts', 'carets', '--base', stack.web, '--as', emails.join(','), '--org', team.orgSlug, '--project', target.project.key, '--spec', target.spec.slug, '--doc', kind, '--count', String(count), '--seconds', String(seconds)]
  const child: ChildProcess = spawn('bun', args, { cwd: join(REPO_ROOT, 'apps', 'platform-api'), env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stderr!.on('data', (chunk: Buffer) => { output += chunk.toString() })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the remote carets were not ready after 60 s: ${output.slice(-500)}`)), 60_000)
    child.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes(`ready ${count}`)) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.on('exit', code => {
      clearTimeout(timer)
      reject(new Error(`the remote carets stopped (${code}): ${output.slice(-500)}`))
    })
  })
  return {
    async stop() {
      if (child.exitCode !== null) return
      const exited = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGTERM')
      await exited
    },
  }
}

/** What the page's editor shows, serialized with SPC-15's codec. */
export async function editorMarkdown(page: Page, kind: SpecDocumentKind): Promise<string> {
  const json = await page.evaluate(() => {
    const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { getJSON(): unknown } }) | null
    return element?.editor?.getJSON() ?? null
  })
  if (!json) throw new Error('the page has no editor')
  return serializeSpecDoc(specSchema(kind).nodeFromJSON(json))
}

/**
 * Puts the caret at the end of the text block that contains `text`, through the browser's selection (a click could land
 * on someone else's caret label, which sits over the text).
 */
export async function caretAtEndOf(page: Page, text: string): Promise<void> {
  await editorContent(page).focus()
  // ProseMirror's own focus handling can put its selection back on the browser after ours (seen once in nine runs:
  // both at the document's start): try again until the caret is in the block
  for (let attempt = 1; ; attempt++) {
    await placeCaretAtEndOf(page, text)
    const inBlock = await page.evaluate((text) => {
      const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { state: { selection: { $head: { parent: { textContent: string } } } } } }) | null
      return element?.editor?.state.selection.$head.parent.textContent.includes(text) ?? false
    }, text)
    if (inBlock) return
    if (attempt === 3) throw new Error(`the caret did not stay in the block with "${text}"`)
  }
}

/**
 * The caret goes, by the keys of a person, behind `before`, with which a line begins. Right after the page opened an arrow key can come while the
 * editor draws the marks beside the criteria, and is lost (seen once: a 1 was replaced instead of the 2 behind it): then
 * the way is gone again, before anything is typed.
 */
export async function caretBehind(page: Page, before: string): Promise<void> {
  await expect(async () => {
    await caretAtEndOf(page, before)
    await page.keyboard.press('Home')
    for (let i = 0; i < before.length; i++) await page.keyboard.press('ArrowRight')
    expect(await editorContent(page).evaluate((element) => {
      const { $head, empty } = (element as unknown as { editor: { state: { selection: { empty: boolean; $head: { parent: { textContent: string }; parentOffset: number } } } } }).editor.state.selection
      return empty ? $head.parent.textContent.slice(0, $head.parentOffset) : null
    })).toBe(before)
  }, `the caret stands behind "${before}"`).toPass({ timeout: 15_000 })
}

/**
 * Selects the whole text with the keys for it. Just after it got the focus the editor can put its own selection back, as above: then they are pressed
 * again. Playwright's WebKit with a finger is an iPad for Tiptap (its name says Mac, and it has a touch screen), where Ctrl+A goes to the start of the
 * line, and no Mac for ProseMirror, which waits for Ctrl and not for Cmd: no keys are left for it. There the editor's own command stands in for Cmd+A.
 */
export async function selectWholeText(page: Page): Promise<void> {
  await editorContent(page).focus()
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+a')
    const [chosen, all] = await editorContent(page).evaluate((element) => {
      const { editor } = element as unknown as { editor: { commands: { selectAll(): boolean }; state: { doc: { textContent: string; textBetween(from: number, to: number): string }; selection: { from: number; to: number } } } }
      if (navigator.userAgent.includes('Mac') && !/^(Mac|iP)/.test(navigator.platform) && 'ontouchend' in document) editor.commands.selectAll()
      const { doc, selection } = editor.state
      return [doc.textBetween(selection.from, selection.to), doc.textContent]
    })
    expect(chosen).toBe(all)
  }, 'the whole text is selected').toPass({ timeout: 15_000 })
}

async function placeCaretAtEndOf(page: Page, text: string): Promise<void> {
  const found = await page.evaluate((text) => {
    const root = document.querySelector('[data-spec-editor-content]')!
    // the document's own texts of a block, not a caret label or another widget (ProseMirror makes widgets
    // contenteditable="false"): a remote caret inside the block would otherwise split `text` with its name
    const ownTexts = (block: Element): Node[] => {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement?.closest('[contenteditable="false"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
      const texts: Node[] = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n)
      return texts
    }
    // EDT-4: a table's cells hold their text directly
    // not what stands under the name: no cursor goes there, and its date has numbers ("Dec 30, 2026")
    const blocks = [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, .spec-task-title, .spec-line-text, pre code, th, td')].filter(b => !b.closest('[data-under-title]'))
    const block = blocks.find(b => b.textContent?.includes(text) || ownTexts(b).map(n => n.textContent ?? '').join('').includes(text))
    if (!block) return false
    const last = ownTexts(block).at(-1) ?? null
    const range = document.createRange()
    if (last) range.setStart(last, last.textContent?.length ?? 0)
    else range.setStart(block, 0)
    range.collapse(true)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    return true
  }, text)
  if (!found) throw new Error(`the editor has no block with "${text}"`)
  // ProseMirror reads the browser's selection on selectionchange: wait until its selection is the browser's
  await page.waitForFunction(() => {
    type View = { posAtDOM(node: Node, offset: number): number }
    const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { view: View; state: { selection: { head: number } } } }) | null
    const selection = window.getSelection()
    if (!element?.editor || !selection?.focusNode) return false
    try {
      return element.editor.view.posAtDOM(selection.focusNode, selection.focusOffset) === element.editor.state.selection.head
    } catch {
      return false
    }
  }, null, { polling: 'raf', timeout: 5_000 })
}

/**
 * Selects the first `text` in the editor as a mouse selection would (the browser's selection; ProseMirror follows it). An editor that has just
 * got the focus puts the browser's selection back to its own a moment later, on a busy machine before it has read the new one: so it selects
 * again until the editor has this selection.
 */
export async function selectText(page: Page, text: string): Promise<void> {
  await editorContent(page).focus()
  await expect(async () => {
    const found = await page.evaluate((text) => {
      const root = document.querySelector('[data-spec-editor-content]')!
      // who may only read has no text that takes the focus: a press in it takes the focus from the page's title. With the focus still there, the
      // selection goes when the paragraph is drawn again (a comment at it comes a moment after the text): in Firefox the bar goes with it
      const focused = document.activeElement
      if (focused instanceof HTMLElement && !root.contains(focused)) focused.blur()
      // not what stands under the name: who made the page and when is no text of the document, and its date has numbers ("Dec 30, 2026")
      const ofTheDocument = (node: Node) => (node.parentElement?.closest('[data-under-title]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: ofTheDocument })
      const nodes: Text[] = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
      const range = document.createRange()
      const whole = nodes.find((node) => node.data.includes(text))
      if (whole) {
        range.setStart(whole, whole.data.indexOf(text))
        range.setEnd(whole, whole.data.indexOf(text) + text.length)
      } else {
        // a mark of the checks (a blank to fill in, a word of the list of terms) comes a moment after the typing and divides the text of its paragraph
        const blocks = Map.groupBy(nodes.filter((node) => !node.parentElement?.closest('[contenteditable="false"]')), (node) => node.parentElement?.closest('p, h1, h2, h3, h4, h5, h6, td, th, pre') ?? node)
        const parts = [...blocks.values()].find((each) => each.map((node) => node.data).join('').includes(text))
        if (!parts) return false
        const start = parts.map((node) => node.data).join('').indexOf(text)
        let before = 0
        for (const node of parts) {
          const after = before + node.data.length
          if (start >= before && start < after) range.setStart(node, start - before)
          if (start + text.length > before && start + text.length <= after) range.setEnd(node, start + text.length - before)
          before = after
        }
      }
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      return true
    }, text)
    expect(found, `the editor has the text "${text}"`).toBe(true)
    await page.waitForFunction(
      () => {
        type Editor = { view: { posAtDOM(node: Node, offset: number): number }; state: { selection: { anchor: number; head: number } } }
        const editor = (document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: Editor }) | null)?.editor
        const selection = window.getSelection()
        if (!selection?.anchorNode || !selection.focusNode || selection.isCollapsed) return false
        if (!editor) return true
        const { anchor, head } = editor.state.selection
        return editor.view.posAtDOM(selection.anchorNode, selection.anchorOffset) === anchor && editor.view.posAtDOM(selection.focusNode, selection.focusOffset) === head
      },
      null,
      { polling: 'raf', timeout: 1_000 },
    )
  }).toPass({ timeout: 10_000 })
}

/** A paste of `html` (and `text`) into the editor, as the browser sends it. */
export async function pasteHtml(page: Page, html: string, text = ''): Promise<void> {
  await page.evaluate(({ html, text }) => {
    const target = document.querySelector('[data-spec-editor-content]')!
    const data = new DataTransfer()
    data.setData('text/html', html)
    data.setData('text/plain', text)
    // Firefox's ClipboardEvent drops the clipboardData it is given (the page reads null): set it on the event, which
    // ProseMirror and the editor read in every browser
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
    target.dispatchEvent(event)
  }, { html, text })
}

/** A drop of a text file and of text onto the editor, as the browser sends it. */
export async function dropOnEditor(page: Page, text: string): Promise<void> {
  await page.evaluate((text) => {
    const target = document.querySelector('[data-spec-editor-content] p') ?? document.querySelector('[data-spec-editor-content]')!
    const box = target.getBoundingClientRect()
    const data = new DataTransfer()
    data.setData('text/plain', text)
    data.items.add(new File([text], 'dropped.md', { type: 'text/markdown' }))
    const at = { clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true, dataTransfer: data }
    target.dispatchEvent(new DragEvent('dragenter', at))
    target.dispatchEvent(new DragEvent('dragover', at))
    target.dispatchEvent(new DragEvent('drop', at))
  }, text)
}

/** The 95th percentile (nearest rank). */
export function p95(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!
}

/** The page's IndexedDB databases whose names start with `prefix`. */
export async function databases(page: Page, prefix: string): Promise<string[]> {
  return page.evaluate(async (prefix) => (await indexedDB.databases()).map(d => d.name ?? '').filter(n => n.startsWith(prefix)), prefix)
}

/**
 * Resolves once the offline copy `name` holds what the page wrote to it so far: a read of its updates comes after every
 * write queued before it (IndexedDB runs the transactions of one store in order), and the number of records has stayed
 * the same for 200 ms. Throws when there is no such copy (opening it would make an empty one).
 */
export async function offlineCopySaved(page: Page, name: string): Promise<number> {
  const records = await steady(() => page.evaluate(async (name) => {
    if (!(await indexedDB.databases()).some(d => d.name === name)) return -1
    return await new Promise<number>((resolve, reject) => {
      const open = indexedDB.open(name)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const count = db.transaction('updates', 'readonly').objectStore('updates').count()
        count.onsuccess = () => {
          db.close()
          resolve(count.result)
        }
        count.onerror = () => {
          db.close()
          reject(count.error)
        }
      }
    })
  }, name), 200, { what: `the offline copy ${name}` })
  if (records < 0) throw new Error(`there is no offline copy ${name}`)
  return records
}

/** Registers extension points through the page's development hook (`registries.ts`), as SPC-04 to SPC-17 will. */
export const REGISTRIES_GLOBAL = '__nexgileSpecRegistries'
