/**
 * PGE-4: an address leads to a part of the document: a requirement or a criterion by its number, or a heading by its slug (as an
 * answer of the agent names it, SAG-09). The text goes there once it has arrived, once, and the place is marked for two seconds; a
 * part that never comes is given up.
 */
import { describe, expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { searchHighlightKey, searchHighlightPlugin } from '../../search/jump-in-text'
import { followPlace, GONE_AFTER_MS, PLACE_MARK_MS, PLACE_WAIT_MS, placeOfHash, tellGonePlace } from '../follow-place'

const schema = specSchema('requirements')
const docOf = (markdown: string) => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
const DOC = `# Requirements Document

## Words we use

Basket: what somebody wants to buy.

### REQ-SAV-001: Survives sign-in

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep the basket.

### REQ-SAV-002: Old baskets

#### Acceptance Criteria

1. WHEN 83 days pass THE SYSTEM SHALL send a reminder.
2. WHEN 90 days pass THE SYSTEM SHALL empty the basket.
`
const NUMBERED = '# R\n\n### Requirement 1: Twice\n\n1. WHEN a THE SYSTEM SHALL b\n\n### Requirement 1: Twice\n\n1. WHEN c THE SYSTEM SHALL d\n\n### Requirement 2: Lockout timer\n\nLocks for 10 minutes.\n'

/** An editor on a page that scrolls, as far as these functions use one; `run` lets the time go on. */
function anEditor(markdown: string) {
  let state = EditorState.create({ schema, doc: docOf(markdown), plugins: [searchHighlightPlugin()] })
  const listeners = new Set<() => void>()
  const calls: string[] = []
  let timers: Array<{ id: number; at: number; fn: () => void }> = []
  let [now, ids] = [0, 0]
  const document = { defaultView: null, addEventListener() {}, removeEventListener() {} }
  const editor = {
    isDestroyed: false,
    get state() {
      return state
    },
    view: {
      editable: true,
      dom: { ownerDocument: document },
      dispatch(tr: Transaction) {
        if (tr.selectionSet) calls.push('select')
        state = state.apply(tr)
      },
      focus: () => calls.push('focus'),
      coordsAtPos: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
      domAtPos: () => ({ node: { nodeType: 1, parentElement: null }, offset: 0 }),
    },
    on: (_event: string, fn: () => void) => listeners.add(fn),
    off: (_event: string, fn: () => void) => listeners.delete(fn),
    registerPlugin() {},
  }
  return {
    editor: editor as unknown as Editor,
    calls,
    listeners,
    timers: {
      set(fn: () => void, ms: number) {
        timers.push({ id: ++ids, at: now + ms, fn })
        return ids
      },
      clear(id: unknown) {
        timers = timers.filter((t) => t.id !== id)
      },
    },
    waiting: () => timers.map((t) => t.at - now).sort((a, b) => a - b),
    run(ms: number) {
      now += ms
      const due = timers.filter((t) => t.at <= now)
      timers = timers.filter((t) => t.at > now)
      for (const t of due) t.fn()
    },
    load(next: string) {
      state = EditorState.create({ schema, doc: docOf(next), plugins: [searchHighlightPlugin()] })
      for (const fn of [...listeners]) fn()
    },
    /** The block with the caret, and the one that is marked. */
    at: () => state.selection.$from.node(1)?.textContent,
    marked: () => {
      const mark = searchHighlightKey.getState(state)
      return mark ? state.doc.child(mark.block).textContent : null
    },
  }
}
const from = { kind: 'requirements', isOpening: false, takesFocus: true }

describe('the part that an address names', () => {
  const wordsAt = (markdown: string, hash: string) => {
    const { editor } = anEditor(markdown)
    const at = placeOfHash(editor, 'requirements', hash)
    return at === null ? null : editor.state.doc.resolve(at).parent.textContent
  }

  test('a requirement, a criterion, a heading', () => {
    expect(wordsAt(DOC, '#REQ-SAV-002')).toContain('Old baskets')
    expect(wordsAt(DOC, '#AC-SAV-002.2')).toContain('90 days')
    expect(wordsAt(DOC, '#words-we-use')).toBe('Words we use')
    expect(wordsAt(NUMBERED, '#2')).toContain('Lockout timer')
    expect(wordsAt(NUMBERED, '#requirement-2-lockout-timer')).toContain('Lockout timer')
  })

  test('two requirements of the same number: each has its own address', () => {
    const { editor } = anEditor(NUMBERED)
    const [first, second] = ['#1', '#1~2'].map((hash) => placeOfHash(editor, 'requirements', hash)!)
    expect(first).toBeLessThan(second!)
    expect(placeOfHash(editor, 'requirements', '#1%7E2')).toBe(second!)
  })

  test('nothing of that name, no name, or no address at all', () => {
    for (const hash of ['#REQ-SAV-009', '#', '', 'REQ-SAV-001', '#%E0%A4%A', `#${'a'.repeat(1_001)}`]) expect([hash, wordsAt(DOC, hash)]).toEqual([hash, null])
  })
})

describe('a requirement that was taken out since the link was made', () => {
  const saidOf = (markdown: string, hash: string, { kind = 'requirements', then = '', isStopped = false } = {}) => {
    const page = anEditor(markdown)
    const said: Array<[string, boolean]> = []
    const stop = tellGonePlace(page.editor, { kind, hash, onGone: (p) => said.push([p.number, p.isCriterion]) }, page.timers)
    page.run(GONE_AFTER_MS - 1)
    expect(said).toEqual([])
    if (then) page.load(then)
    if (isStopped) stop()
    page.run(1)
    return said
  }

  test('its number is said, once the text had the time to arrive', () => {
    expect(saidOf(DOC, '#REQ-SAV-009')).toEqual([['REQ-SAV-009', false]])
    expect(saidOf(DOC, '#AC-SAV-002.7')).toEqual([['AC-SAV-002.7', true]])
    expect(saidOf(NUMBERED, '#9')).toEqual([['9', false]])
    expect(saidOf(NUMBERED, '#2.5')).toEqual([['2.5', true]])
    expect(saidOf(NUMBERED, '#1%7E3')).toEqual([['1', false]])
  })

  test('nothing is said of one that is there, or has arrived meanwhile, after the stop, or of anything else that an address can name', () => {
    expect(saidOf(DOC, '#REQ-SAV-002')).toEqual([])
    expect(saidOf(NUMBERED, '#1~2')).toEqual([])
    expect(saidOf(DOC, '#REQ-SAV-009', { then: DOC.replace('REQ-SAV-002', 'REQ-SAV-009') })).toEqual([])
    expect(saidOf(DOC, '#REQ-SAV-009', { isStopped: true })).toEqual([])
    for (const hash of ['', '#', '#words-we-had', '#new-code', '#2-lockout', '#%E0%A4%A']) expect([hash, saidOf(DOC, hash)]).toEqual([hash, []])
    // the third task of a list is no requirement 3
    expect(saidOf(DOC, '#9', { kind: 'tasks' })).toEqual([])
  })
})

describe('following it', () => {
  test('a part that is there is gone to at once, with the focus, and marked for two seconds', () => {
    const page = anEditor(DOC)
    followPlace(page.editor, { ...from, hash: '#REQ-SAV-002' }, page.timers)
    expect([page.at(), page.marked()]).toEqual([expect.stringContaining('Old baskets'), expect.stringContaining('Old baskets')])
    expect(page.calls).toEqual(['focus', 'select'])
    expect([page.listeners.size, page.waiting()]).toEqual([0, [PLACE_MARK_MS]])
    page.run(PLACE_MARK_MS - 1)
    expect(page.marked()).toContain('Old baskets')
    page.run(1)
    expect([page.marked(), PLACE_MARK_MS]).toEqual([null, 2_000])
  })

  test('a page that is opened waits for its text, takes no focus, and goes there once', () => {
    const page = anEditor('# Requirements Document\n')
    followPlace(page.editor, { ...from, hash: '#REQ-SAV-002', takesFocus: false }, page.timers)
    expect([page.calls, page.listeners.size]).toEqual([[], 1])
    // the text comes in pieces: it is looked through once for all of them
    page.load(`${DOC.slice(0, DOC.indexOf('### REQ-SAV-002'))}`)
    page.load(DOC)
    expect(page.calls).toEqual([])
    page.run(100)
    expect([page.at(), page.calls, page.listeners.size]).toEqual([expect.stringContaining('Old baskets'), ['select'], 0])
    // later changes of the text never move the caret again
    page.load(DOC)
    page.run(100)
    expect(page.calls).toEqual(['select'])
  })

  test('without a part in the address nothing waits; one that never comes is given up', () => {
    const none = anEditor(DOC)
    followPlace(none.editor, { ...from, hash: '' }, none.timers)
    expect([none.listeners.size, none.waiting()]).toEqual([0, []])

    const never = anEditor(DOC)
    followPlace(never.editor, { ...from, hash: '#REQ-SAV-009' }, never.timers)
    expect([never.listeners.size, never.waiting()]).toEqual([1, [PLACE_WAIT_MS]])
    never.run(PLACE_WAIT_MS)
    expect(never.listeners.size).toBe(0)
    never.load(DOC.replace('REQ-SAV-002', 'REQ-SAV-009'))
    never.run(100)
    expect([never.calls, never.marked()]).toEqual([[], null])
  })

  test('the stop that it returns ends the wait, and the mark', () => {
    const waits = anEditor('# Requirements Document\n')
    followPlace(waits.editor, { ...from, hash: '#REQ-SAV-002' }, waits.timers)()
    waits.load(DOC)
    waits.run(100)
    expect([waits.calls, waits.waiting()]).toEqual([[], []])

    const there = anEditor(DOC)
    const stop = followPlace(there.editor, { ...from, hash: '#REQ-SAV-002' }, there.timers)
    stop()
    expect([there.marked(), there.waiting()]).toEqual([null, []])
  })
})
