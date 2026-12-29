/**
 * SPC-14 AC7: a document result opens at its section. `?block=<n>` names the document's n-th top-level block, counted
 * as SPC-15's `splitSpecBlocks` and the index count them; the editor goes there once the text has arrived (it comes
 * after the editor is ready), highlights the block and the result's words for 3 s, and gives up after 30 s. A result
 * of the document already open is followed too (the address changes, the page does not). Nothing is written to the
 * document: the highlight is a decoration.
 */
import { describe, expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { EditorState, type Plugin, type PluginKey, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema, splitSpecBlocks } from '@nexgile/spec-editor'
import { blockOfSearch, onSearchJump, openSearchResult, takeSearchWords } from '../jump'
import { blockPosition, followSearchBlock, SEARCH_BLOCK_WAIT_MS, SEARCH_HIGHLIGHT_MS, searchHighlightKey, searchHighlightPlugin, wordRanges } from '../jump-in-text'
import { commentResult, documentResult, DOC_ID, marked, THREAD_ID } from './fixtures'

const schema = specSchema('requirements')
const docOf = (markdown: string) => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)

const DOC = [
  '# Requirements: Sign in',
  '',
  '## Requirement 1: Passwords',
  '',
  '**User Story:** As a member, I want to sign in.',
  '',
  '### Acceptance Criteria',
  '',
  '1. WHEN the password is wrong THEN THE SYSTEM SHALL say so.',
  '',
  '## Requirement 2',
  '',
  '**User Story:** As an admin, I want repeated failures to stop.',
  '',
  '### Acceptance Criteria',
  '',
  '1. WHEN five sign-ins fail THEN THE SYSTEM SHALL start a Lockout of 15 minutes.',
  '2. WHEN the lockout ends THEN THE SYSTEM SHALL email the member.',
  '',
  '## Requirement 3',
  '',
  'A lockout is logged.',
  '',
].join('\n')

/** Fake timers: `run(ms)` fires what is due. */
function fakeTimers() {
  let now = 0
  let next = 1
  const due = new Map<number, { at: number; fn: () => void }>()
  return {
    set(fn: () => void, ms: number) {
      const id = next++
      due.set(id, { at: now + ms, fn })
      return id
    },
    clear(handle: unknown) {
      due.delete(handle as number)
    },
    run(ms: number) {
      now += ms
      for (const [id, t] of [...due]) {
        if (t.at <= now) {
          due.delete(id)
          t.fn()
        }
      }
    },
  }
}

/**
 * An editor as far as the follower uses one: state, dispatch, plugins and update events. `own: true` is the spec
 * page's editor, which has the highlight's plugin from the start.
 */
function fakeEditor(markdown: string | null, options: { own?: boolean } = {}) {
  let state = EditorState.create({ schema, doc: markdown === null ? undefined : docOf(markdown), plugins: options.own ? [searchHighlightPlugin()] : [] })
  let registered = 0
  let focused = 0
  const listeners = new Set<() => void>()
  const scrolled: number[] = []
  const editor = {
    isDestroyed: false,
    get state() {
      return state
    },
    view: {
      dispatch(tr: Transaction) {
        if (tr.scrolledIntoView) scrolled.push(tr.selection.from)
        state = state.apply(tr)
      },
      domAtPos() {
        throw new Error('no view in this test')
      },
      focus() {
        focused++
      },
    },
    /** How often it got the focus. */
    get focused() {
      return focused
    },
    on(_event: string, fn: () => void) {
      listeners.add(fn)
    },
    off(_event: string, fn: () => void) {
      listeners.delete(fn)
    },
    registerPlugin(plugin: Plugin) {
      registered++
      state = state.reconfigure({ plugins: [...state.plugins, plugin] })
    },
    /** How many plugins were added after the start (each one makes the co-editing binding redraw the document). */
    get registered() {
      return registered
    },
    unregisterPlugin(key: PluginKey) {
      state = state.reconfigure({ plugins: state.plugins.filter(p => p.spec.key !== key) })
    },
    /** The collaboration server's text arriving. */
    load(next: string) {
      state = EditorState.create({ schema, doc: docOf(next), plugins: state.plugins })
      for (const fn of [...listeners]) fn()
    },
    /** What the highlight draws: the block's number and each marked word, in document order. */
    highlight() {
      const set = searchHighlightKey.getState(state)?.decorations
      if (!set) return null
      const found = set.find().sort((a, b) => a.from - b.from)
      // a decoration's attributes (prosemirror-view keeps them on its type)
      const attrs = (d: (typeof found)[number]) => (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs
      return {
        block: found.filter(d => attrs(d)['data-search-block'] !== undefined).map(d => attrs(d)['data-search-block']),
        words: found.filter(d => attrs(d)['data-search-hit'] !== undefined).map(d => state.doc.textBetween(d.from, d.to)),
      }
    },
    listeners,
    scrolled,
  }
  return editor
}

const asEditor = (e: ReturnType<typeof fakeEditor>) => e as unknown as Editor
const URL_7 = '/o/acme-dev/specs/NEX/s/sign-in/requirements?block=7'

describe('the block of a result', () => {
  test('?block= is a whole number, else nothing', () => {
    expect(blockOfSearch('?block=7')).toBe(7)
    expect(blockOfSearch('?thread=x&block=0')).toBe(0)
    for (const bad of ['', '?block=', '?block=-1', '?block=1.5', '?block=7x', '?block=99999999']) expect(blockOfSearch(bad)).toBeNull()
  })

  test("the n-th top-level block of the editor is splitSpecBlocks' n-th block (the index's count)", () => {
    const doc = docOf(DOC)
    const blocks = splitSpecBlocks(DOC, 'requirements')
    expect(doc.childCount).toBe(blocks.length)
    const at = blockPosition(doc, 7)!
    expect(blocks[7]).toStartWith('### Acceptance Criteria')
    expect(doc.nodeAt(at)?.textContent).toBe('Acceptance Criteria')
    expect(doc.textBetween(blockPosition(doc, 8)!, blockPosition(doc, 9)!)).toContain('Lockout of 15 minutes')
    expect(blockPosition(doc, doc.childCount)).toBeNull()
  })

  test("a result's words in its section, without case", () => {
    const doc = docOf(DOC)
    const ranges = wordRanges(doc, blockPosition(doc, 7)!, blockPosition(doc, 9)!, ['lockout'])
    expect(ranges.map(r => doc.textBetween(r.from, r.to))).toEqual(['Lockout', 'lockout'])
    expect(wordRanges(doc, 0, doc.content.size, [])).toEqual([])
  })
})

describe('following ?block=', () => {
  test('waits for the text, then goes to the first word of the section and highlights the block and the words for 3 s', () => {
    const timers = fakeTimers()
    const editor = fakeEditor(null)
    openSearchResult(documentResult({ url: URL_7, anchor: { block: 7 }, snippet: marked('start a [[lockout]] of 15 minutes') }), () => {})
    const stop = followSearchBlock(asEditor(editor), { documentId: DOC_ID, search: '?block=7', url: URL_7 }, timers)
    // the empty document of an editor still waiting for its text is not the document
    expect(editor.highlight()).toBeNull()
    expect(editor.scrolled).toEqual([])
    editor.load(DOC)
    const seen = editor.highlight()!
    expect(seen.block).toEqual(['7'])
    expect(seen.words).toEqual(['Lockout', 'lockout'])
    expect(editor.scrolled).toHaveLength(1)
    expect(editor.state.doc.textBetween(editor.scrolled[0]!, editor.scrolled[0]! + 7)).toBe('Lockout')
    // nothing was written to the document
    expect(editor.state.doc.eq(docOf(DOC))).toBe(true)
    timers.run(SEARCH_HIGHLIGHT_MS)
    expect(editor.highlight()).toBeNull()
    stop()
    expect(editor.listeners.size).toBe(0)
  })

  test('opened by a link (no words remembered): the start of the block, highlighted', () => {
    const timers = fakeTimers()
    const editor = fakeEditor(DOC)
    followSearchBlock(asEditor(editor), { documentId: DOC_ID, search: '?block=4', url: '/x?block=4' }, timers)
    expect(editor.highlight()).toEqual({ block: ['4'], words: [] })
    expect(editor.state.doc.resolve(editor.scrolled[0]!).parent.textContent).toBe('WHEN the password is wrong THEN THE SYSTEM SHALL say so.')
  })

  test('a block the document no longer has: nothing, and after 30 s it stops waiting', () => {
    const timers = fakeTimers()
    const editor = fakeEditor(null)
    followSearchBlock(asEditor(editor), { documentId: DOC_ID, search: '?block=40', url: '/x?block=40' }, timers)
    editor.load(DOC)
    expect(editor.highlight()).toBeNull()
    timers.run(SEARCH_BLOCK_WAIT_MS)
    editor.load(`${DOC}${'\nMore.\n'.repeat(40)}`)
    expect(editor.highlight()).toBeNull()
  })

  test("a result of the open document is followed: the address changed, the page did not; another document's is not", () => {
    const timers = fakeTimers()
    const editor = fakeEditor(DOC)
    followSearchBlock(asEditor(editor), { documentId: DOC_ID, search: '', url: '/x' }, timers)
    expect(editor.highlight()).toBeNull()
    const visited: string[] = []
    openSearchResult(documentResult({ documentId: '00000000-0000-4000-8000-0000000000d2', anchor: { block: 2 } }), url => visited.push(url))
    expect(editor.highlight()).toBeNull()
    openSearchResult(documentResult({ anchor: { block: 10 }, url: '/o/acme-dev/specs/NEX/s/sign-in/requirements?block=10', snippet: marked('A [[lockout]] is logged.') }), url => visited.push(url))
    expect(editor.highlight()).toEqual({ block: ['10'], words: ['lockout'] })
    expect(visited).toEqual(['/o/acme-dev/specs/NEX/s/sign-in/requirements?block=7', '/o/acme-dev/specs/NEX/s/sign-in/requirements?block=10'])
  })

  test('chosen with the keyboard, a result of the open document has the keyboard go on in the text; a press of the mouse does not', () => {
    const editor = fakeEditor(DOC)
    followSearchBlock(asEditor(editor), { documentId: DOC_ID, search: '', url: '/x' }, fakeTimers())
    openSearchResult(documentResult({ anchor: { block: 7 } }), () => {})
    openSearchResult(documentResult({ documentId: '00000000-0000-4000-8000-0000000000d2', anchor: { block: 2 } }), () => {}, true)
    expect(editor.focused).toBe(0)
    openSearchResult(documentResult({ anchor: { block: 10 } }), () => {}, true)
    expect(editor.focused).toBe(1)
  })

  test("the page's editor: its own plugin, no plugin added; the highlight survives the co-editing binding drawing the whole document again", () => {
    const timers = fakeTimers()
    const editor = fakeEditor(DOC, { own: true })
    const stop = followSearchBlock(asEditor(editor), { documentId: DOC_ID, search: '', url: '/x' }, timers)
    openSearchResult(documentResult({ anchor: { block: 7 }, snippet: marked('start a [[lockout]] of 15 minutes') }), () => {})
    expect(editor.highlight()).toEqual({ block: ['7'], words: ['Lockout', 'lockout'] })
    // y-tiptap's redraw: the whole document replaced by the same content
    editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, docOf(DOC).content))
    expect(editor.highlight()).toEqual({ block: ['7'], words: ['Lockout', 'lockout'] })
    // someone types above the section: the highlight follows the block and its words
    editor.view.dispatch(editor.state.tr.insertText('Early ', 1))
    expect(editor.highlight()).toEqual({ block: ['7'], words: ['Lockout', 'lockout'] })
    expect(editor.state.doc.textContent).toStartWith('Early ')
    expect(editor.registered).toBe(0)
    // a second result before the first's 3 s: the first's end does not take the second away
    timers.run(SEARCH_HIGHLIGHT_MS - 1_000)
    openSearchResult(documentResult({ anchor: { block: 10 }, url: '/o/acme-dev/specs/NEX/s/sign-in/requirements?block=10', snippet: marked('A [[lockout]] is logged.') }), () => {})
    expect(editor.highlight()).toEqual({ block: ['10'], words: ['lockout'] })
    timers.run(1_000)
    expect(editor.highlight()).toEqual({ block: ['10'], words: ['lockout'] })
    timers.run(SEARCH_HIGHLIGHT_MS)
    expect(editor.highlight()).toBeNull()
    stop()
  })
})

describe('opening a result', () => {
  test('goes to its address; the words are kept for that address once; listeners hear where it opens', () => {
    const heard: unknown[] = []
    const stop = onSearchJump(jump => heard.push(jump))
    const visited: string[] = []
    const result = commentResult()
    openSearchResult(result, url => visited.push(url))
    stop()
    expect(visited).toEqual([result.url])
    expect(heard).toEqual([{ documentId: DOC_ID, block: null, threadId: THREAD_ID, words: ['decided', 'lockout'] }])
    expect(takeSearchWords('/elsewhere')).toEqual([])
    expect(takeSearchWords(result.url)).toEqual(['decided', 'lockout'])
    expect(takeSearchWords(result.url)).toEqual([])
  })
})
