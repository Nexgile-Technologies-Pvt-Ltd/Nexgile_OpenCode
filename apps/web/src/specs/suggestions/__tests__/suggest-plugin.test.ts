/**
 * SPC-04 step 3: a writer's Suggesting mode, on `EditorState` with SPC-15's schema (no DOM). A person's change is
 * rewritten into marks; the Markdown of the result is the document as it was until the suggestion is accepted.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Slice } from '@tiptap/pm/model'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { decideSuggestion, N, parseSpecMarkdown, serializeSpecDoc, specSchema, suggestionMark, suggestionsIn, type SpecDocumentKind } from '@nexgile/spec-editor'
import { fakeEditor } from './fake-editor'
import { flattenSlice, installSuggestWriter, isPersonEdit, lineBreakIn, losesForm, pickSuggestionId, quoteOf, SUGGEST_TRACKED_META, SUGGESTION_MERGE_MS, trackTransaction, type NewSuggestion, type SuggestRefusal } from '../suggest-plugin'

const KIND: SpecDocumentKind = 'design'
const MD = `# Design

## Session

The session expires after 15 minutes of inactivity.

Captions: नमस्ते, こんにちは 😀 and more.

\`\`\`ts
const minutes = 15
\`\`\`
`
const schema = specSchema(KIND)
const stateOf = (md = MD) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(md, KIND).doc) })

/** The position of `text` (its first character) in the document; `after` for the end of it. */
function at(state: EditorState, text: string, after = false): number {
  let found = -1
  state.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText) return found < 0
    const i = node.text!.indexOf(text)
    if (i >= 0) found = pos + i + (after ? text.length : 0)
    return false
  })
  if (found < 0) throw new Error(`"${text}" is not in the document`)
  return found
}

const mine = new Set<string>()
function track(state: EditorState, tr: Transaction, id = 's1', own: ReadonlySet<string> = mine): EditorState {
  const out = trackTransaction(state, tr, { id, mine: own })
  if ('refused' in out) throw new Error(`refused: ${out.refused}`)
  return state.apply(out.tr)
}
const md = (state: EditorState) => serializeSpecDoc(state.doc)
const accepted = (state: EditorState, id: string) => {
  const tr = state.tr
  decideSuggestion(tr, id, 'accept')
  return serializeSpecDoc(tr.doc)
}
const rejected = (state: EditorState, id: string) => {
  const tr = state.tr
  decideSuggestion(tr, id, 'reject')
  return serializeSpecDoc(tr.doc)
}

describe('trackTransaction', () => {
  test('a replacement: the selected words are struck through, the typed ones inserted after them, both under one id', () => {
    const s0 = stateOf()
    const from = at(s0, '15 minutes')
    const to = at(s0, '15 minutes', true)
    const s1 = track(s0, s0.tr.setSelection(TextSelection.create(s0.doc, from, to)).insertText('30 minutes'))
    expect(suggestionsIn(s1.doc).get('s1')).toMatchObject({ kind: 'replace', deleted: '15 minutes', inserted: '30 minutes' })
    expect(md(s1)).toBe(MD)
    expect(accepted(s1, 's1')).toBe(MD.replace('15 minutes', '30 minutes'))
    expect(rejected(s1, 's1')).toBe(MD)
    // the caret is after the typed text
    expect(s1.selection.empty && s1.selection.head).toBe(at(s1, '30 minutes', true))
  })

  test('typing adds an insertion; the inserted text takes no deletion mark from struck text around it', () => {
    const s0 = stateOf()
    const struck = s0.tr.addMark(at(s0, 'expires'), at(s0, 'expires', true), suggestionMark(schema, 'delete', 'other'))
    const s1 = s0.apply(struck)
    const pos = at(s1, 'pires') // inside the struck word
    const s2 = track(s1, s1.tr.insertText('X', pos))
    const marks = s2.doc.nodeAt(pos)!.marks.map((m) => `${m.type.name}:${m.attrs.suggestionId}`)
    expect(marks).toEqual([`${N.suggestionInsert}:s1`])
    expect(md(s2)).toBe(MD)
  })

  test('Backspace marks the character before the caret and leaves the caret before it; Delete leaves it after', () => {
    const s0 = stateOf()
    const end = at(s0, '15', true)
    const back = track(s0.apply(s0.tr.setSelection(TextSelection.create(s0.doc, end))), stateAt(s0, end).tr.delete(end - 1, end))
    expect(suggestionsIn(back.doc).get('s1')).toMatchObject({ kind: 'delete', deleted: '5' })
    expect(back.selection.head).toBe(end - 1)
    const start = at(s0, '15')
    const fwd = track(stateAt(s0, start), stateAt(s0, start).tr.delete(start, start + 1))
    expect(suggestionsIn(fwd.doc).get('s1')).toMatchObject({ kind: 'delete', deleted: '1' })
    expect(fwd.selection.head).toBe(start + 1)
    expect(md(back)).toBe(MD)
    expect(accepted(back, 's1')).toBe(MD.replace('15 minutes', '1 minutes'))
  })

  test('deleting your own pending insertion removes it; someone else’s is marked for deletion', () => {
    const s0 = stateOf()
    const pos = at(s0, ' of inactivity')
    const typed = track(s0, s0.tr.insertText(' idle', pos), 'mine1', new Set(['mine1']))
    const removed = track(typed, typed.tr.delete(pos, pos + 5), 'mine1', new Set(['mine1']))
    expect(removed.doc.eq(s0.doc)).toBe(true)
    // the same text from another person is struck through by this one
    const theirs = track(typed, typed.tr.delete(pos, pos + 5), 'me', new Set(['me']))
    expect(suggestionsIn(theirs.doc).get('me')).toMatchObject({ kind: 'delete', deleted: ' idle' })
    expect(suggestionsIn(theirs.doc).get('mine1')).toMatchObject({ inserted: ' idle' })
  })

  test('text already proposed for deletion stays as it was when deleted again', () => {
    const s0 = stateOf()
    const from = at(s0, 'expires')
    const to = at(s0, 'expires', true)
    const s1 = s0.apply(s0.tr.addMark(from, to, suggestionMark(schema, 'delete', 'other')))
    const s2 = track(s1, s1.tr.delete(from, to))
    expect(s2.doc.eq(s1.doc)).toBe(true)
  })

  test('a deletion across paragraphs keeps both paragraphs and marks their text', () => {
    const s0 = stateOf()
    const from = at(s0, 'of inactivity.')
    const to = at(s0, 'Captions: ', true)
    const s1 = track(s0, s0.tr.delete(from, to))
    expect(s1.doc.childCount).toBe(s0.doc.childCount)
    expect(suggestionsIn(s1.doc).get('s1')).toMatchObject({ kind: 'delete', deleted: 'of inactivity.\nCaptions: ' })
    expect(md(s1)).toBe(MD)
  })

  test('typing over a selection across paragraphs keeps the paragraphs; the text goes after the struck part', () => {
    const s0 = stateOf()
    const from = at(s0, 'inactivity')
    const to = at(s0, 'Captions', true)
    const s1 = track(s0, s0.tr.insertText('X', from, to))
    expect(s1.doc.childCount).toBe(s0.doc.childCount)
    expect(suggestionsIn(s1.doc).get('s1')).toMatchObject({ kind: 'replace', inserted: 'X', deleted: 'inactivity.\nCaptions' })
    expect(md(s1)).toBe(MD)
  })

  test('unicode: a Hindi, Japanese and emoji replacement accepts and rejects byte for byte', () => {
    const s0 = stateOf()
    const from = at(s0, 'こんにちは')
    const to = at(s0, '😀', true)
    const s1 = track(s0, s0.tr.insertText('שלום 🎉', from, to))
    expect(md(s1)).toBe(MD)
    expect(accepted(s1, 's1')).toBe(MD.replace('こんにちは 😀', 'שלום 🎉'))
    expect(rejected(s1, 's1')).toBe(MD)
  })

  test('refused: formatting, a new block, text in a code block; a deletion in a code block is put back', () => {
    const s0 = stateOf()
    const from = at(s0, 'session expires')
    const bold = s0.tr.addMark(from, from + 7, schema.marks[N.bold]!.create())
    expect(trackTransaction(s0, bold, { id: 's1', mine })).toEqual({ refused: 'formatting' })
    expect(trackTransaction(s0, s0.tr.split(from), { id: 's1', mine })).toEqual({ refused: 'structure' })
    expect(trackTransaction(s0, s0.tr.insert(from, schema.nodes[N.hardBreak]!.create()), { id: 's1', mine })).toEqual({ refused: 'structure' })
    const code = at(s0, 'const minutes')
    expect(trackTransaction(s0, s0.tr.insertText('x', code), { id: 's1', mine })).toEqual({ refused: 'code' })
    const out = trackTransaction(s0, s0.tr.delete(code, code + 5), { id: 's1', mine })
    expect('refused' in out).toBe(false)
    if (!('refused' in out)) {
      expect(out.refusedDeletion).toBe(true)
      expect(s0.apply(out.tr).doc.eq(s0.doc)).toBe(true)
    }
  })

  test('the result is marked as written here, keeps the change’s meta and leaves stored marks of suggestions out', () => {
    const s0 = stateOf()
    const pos = at(s0, 'session')
    const tr = s0.tr.insertText('x', pos).setMeta('uiEvent', 'paste').setStoredMarks([suggestionMark(schema, 'insert', 'z'), schema.marks[N.bold]!.create()])
    const out = trackTransaction(s0, tr, { id: 's1', mine })
    if ('refused' in out) throw new Error('refused')
    expect(out.tr.getMeta(SUGGEST_TRACKED_META)).toBe('s1')
    expect(out.tr.getMeta('uiEvent')).toBe('paste')
    expect(out.tr.storedMarks?.map((m) => m.type.name)).toEqual([N.bold])
    expect(isPersonEdit(out.tr)).toBe(false)
    expect(isPersonEdit(s0.tr.insertText('y', pos))).toBe(true)
    expect(isPersonEdit(s0.tr.insertText('y', pos).setMeta(ySyncPluginKey, { isChangeOrigin: true }))).toBe(false)
    expect(isPersonEdit(s0.tr.setSelection(TextSelection.create(s0.doc, pos)))).toBe(false)
  })
})

function stateAt(state: EditorState, pos: number): EditorState {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)))
}

describe('one suggestion per run of typing', () => {
  test('the same id while the caret stays in it and under 30 s; a new one after 30 s or elsewhere', () => {
    const s0 = stateOf()
    const pos = at(s0, ' of inactivity')
    const s1 = track(s0, s0.tr.insertText('a', pos), 'cur')
    let n = 0
    const fresh = () => `new${++n}`
    expect(pickSuggestionId(s1.doc, pos + 1, pos + 1, { id: 'cur', at: 0 }, SUGGESTION_MERGE_MS - 1, fresh)).toBe('cur')
    expect(pickSuggestionId(s1.doc, pos + 1, pos + 1, { id: 'cur', at: 0 }, SUGGESTION_MERGE_MS, fresh)).toBe('new1')
    expect(pickSuggestionId(s1.doc, 3, 3, { id: 'cur', at: 0 }, 10, fresh)).toBe('new2')
    expect(pickSuggestionId(s1.doc, pos + 1, pos + 1, null, 10, fresh)).toBe('new3')
  })

  test('between the letters of an own suggestion, or over them, it is a correction of that one, however old it is; at its edge it is not', () => {
    const s0 = stateOf()
    const [from, to] = [at(s0, '15 minutes'), at(s0, '15 minutes', true)]
    // "15 minutes" is struck, "30 minuts" stands behind it
    const { doc } = track(s0, s0.tr.insertText('30 minuts', from, to), 'old')
    const end = to + '30 minuts'.length
    const pick = (a: number, b: number, mine = new Set(['old'])) => pickSuggestionId(doc, a, b, null, 0, () => 'new', mine)
    expect([pick(end - 1, end - 1), pick(to, end), pick(end - 2, end), pick(to, to), pick(from + 2, from + 2)]).toEqual(['old', 'old', 'old', 'old', 'old'])
    expect([pick(end, end), pick(from, from), pick(to, end + 1), pick(from - 2, to)]).toEqual(['new', 'new', 'new', 'new'])
    // somebody else's
    expect([pick(end - 1, end - 1, new Set()), pick(to, end, new Set(['other']))]).toEqual(['new', 'new'])
  })
})

describe('the register quote', () => {
  test('the deleted text, else the inserted text, with up to 64 characters around it in its block', () => {
    const s0 = stateOf()
    const s1 = track(s0, s0.tr.insertText('30 minutes', at(s0, '15 minutes'), at(s0, '15 minutes', true)))
    const s = suggestionsIn(s1.doc).get('s1')!
    expect(quoteOf(s1.doc, s)).toEqual({ exact: '15 minutes', prefix: 'The session expires after ', suffix: ' of inactivity.' })
    const s2 = track(s0, s0.tr.insertText(' idle', at(s0, ' of inactivity')))
    expect(quoteOf(s2.doc, suggestionsIn(s2.doc).get('s1')!)).toMatchObject({ exact: ' idle', prefix: 'The session expires after 15 minutes' })
  })
})

describe('paste', () => {
  test('several paragraphs become text with line breaks (or spaces in a heading); images are left out', () => {
    const doc = schema.nodeFromJSON(parseSpecMarkdown('First\n\nSecond ![x](https://example.com/x.png)\n', KIND).doc)
    const slice = new Slice(doc.content, 0, 0)
    expect(flattenSlice(slice, '\n').content.textBetween(0, flattenSlice(slice, '\n').content.size)).toBe('First\nSecond ')
    expect(flattenSlice(slice, ' ').content.firstChild?.text).toBe('First Second ')
    expect(flattenSlice(Slice.empty, '\n')).toBe(Slice.empty)
  })

  test('a list keeps its bullets and numbers, a table its rows; the line ends behind the last one go', () => {
    const sliceOf = (markdown: string) => new Slice(schema.nodeFromJSON(parseSpecMarkdown(markdown, KIND).doc).content, 0, 0)
    const lines = (markdown: string, lineBreak = '\n') => flattenSlice(sliceOf(markdown), lineBreak).content.firstChild?.text
    const text = '## Rules\n\n3. First\n   - Inside one\n   - Inside two\n4. Second\n\n| Field | Rule |\n| --- | --- |\n| Amount |  |\n'
    expect(lines(text)).toBe('Rules\n3. First\n   • Inside one\n   • Inside two\n4. Second\nField | Rule\nAmount | ')
    // one item alone is its words, and so is all of it in a heading
    expect(lines('- One\n')).toBe('One')
    expect(lines('- One\n- Two\n', ' ')).toBe('One Two')
    expect([text, '- One\n- Two\n', '| A | B |\n| --- | --- |\n', 'One\n\n## Two\n'].map((markdown) => losesForm(sliceOf(markdown)))).toEqual([true, true, true, true])
    expect(['- One\n', '## Two\n', 'One\n\nTwo\n', 'One **bold** word\n'].map((markdown) => losesForm(sliceOf(markdown)))).toEqual([false, false, false, false])
  })
})

test('a ticked box is refused as one, not as "formatting"', () => {
  const tasks = specSchema('tasks')
  const s0 = EditorState.create({ schema: tasks, doc: tasks.nodeFromJSON(parseSpecMarkdown('# Implementation Plan\n\n- [ ] 1. Add the timer\n- [x] 2. Warn the person\n', 'tasks').doc) })
  const boxes: number[] = []
  s0.doc.descendants((node, pos) => void (node.type.name === N.specTaskItem && boxes.push(pos)))
  expect(boxes).toHaveLength(2)
  for (const [at, state] of [[boxes[0]!, 'x'], [boxes[1]!, ' ']] as const) {
    const tick = s0.tr.setNodeMarkup(at, null, { ...s0.doc.nodeAt(at)!.attrs, state })
    expect(trackTransaction(s0, tick, { id: 's1', mine: new Set() })).toEqual({ refused: 'tick' })
  }
  const bold = s0.tr.addMark(boxes[0]! + 2, boxes[0]! + 5, tasks.marks[N.bold]!.create())
  expect(trackTransaction(s0, bold, { id: 's1', mine: new Set() })).toEqual({ refused: 'formatting' })
})

describe('installSuggestWriter', () => {
  test('typing goes into one suggestion, registered once with its first mark; changes from the shared document pass; removal gives the dispatch back', () => {
    const { editor, view, plugins } = fakeEditor(stateOf())
    const before = view.props.dispatchTransaction
    const made: NewSuggestion[] = []
    const refused: SuggestRefusal[] = []
    let n = 0
    let clock = 1000
    const own = new Set<string>()
    const off = installSuggestWriter(editor as never, { mine: own, onNew: (s) => made.push(s), onRefused: (r) => refused.push(r), newId: () => `id${++n}`, now: () => clock })
    expect(plugins()).toHaveLength(1)
    const pos = at(view.state, ' of inactivity')
    view.dispatch(view.state.tr.insertText('a', pos))
    view.dispatch(view.state.tr.insertText('b', pos + 1))
    expect(made).toEqual([{ id: 'id1', kind: 'insert', anchor: { quote: { exact: 'a', prefix: 'The session expires after 15 minutes', suffix: ' of inactivity.' } } }])
    expect(suggestionsIn(view.state.doc).get('id1')).toMatchObject({ inserted: 'ab' })
    expect([...own]).toEqual(['id1'])
    // 30 s later the next keystroke starts another suggestion
    clock += SUGGESTION_MERGE_MS
    view.dispatch(view.state.tr.insertText('c', pos + 2))
    expect(made.map((s) => s.id)).toEqual(['id1', 'id2'])
    // but a letter in the words of the first one is a correction of it, and it is registered already
    view.dispatch(view.state.tr.insertText('x', pos + 1))
    expect(suggestionsIn(view.state.doc).get('id1')).toMatchObject({ inserted: 'axb' })
    expect(made).toHaveLength(2)
    // a change from the shared document is not tracked
    view.dispatch(view.state.tr.insertText('Z', 1).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    expect(view.state.doc.textBetween(1, 2)).toBe('Z')
    expect(suggestionsIn(view.state.doc).size).toBe(2)
    // a formatting change is refused and the document is drawn again as it was
    const doc = view.state.doc
    view.dispatch(view.state.tr.addMark(pos, pos + 1, schema.marks[N.bold]!.create()))
    expect(refused).toEqual(['formatting'])
    expect(view.state.doc.eq(doc)).toBe(true)
    off()
    expect(view.props.dispatchTransaction).toBe(before)
    expect(plugins()).toHaveLength(0)
  })

  test('a word of an input method over marked text: the text is struck before the word begins, which stands in front of it', () => {
    const { editor, view, plugins } = fakeEditor(stateOf())
    const off = installSuggestWriter(editor as never, { mine: new Set(), onNew: () => undefined, onRefused: () => undefined, newId: () => 'w1' })
    const plugin = plugins()[0] as unknown as { props: { handleDOMEvents: { compositionstart(v: unknown): boolean } } }
    const begins = () => plugin.props.handleDOMEvents.compositionstart(Object.assign(view, { editable: true, dom: { ownerDocument: { getSelection: () => ({ isCollapsed: true }) }, contains: () => false } }))
    const from = at(view.state, ' of inactivity')
    const to = from + ' of inactivity'.length
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
    expect(begins()).toBe(false)
    expect(suggestionsIn(view.state.doc).get('w1')).toMatchObject({ deleted: ' of inactivity', inserted: '' })
    expect([view.state.selection.empty, view.state.selection.from]).toEqual([true, from])
    // the word goes into the same suggestion, and without marked text nothing is struck
    expect(begins()).toBe(false)
    view.dispatch(view.state.tr.insertText('分'))
    expect(suggestionsIn(view.state.doc).size).toBe(1)
    expect(suggestionsIn(view.state.doc).get('w1')).toMatchObject({ deleted: ' of inactivity', inserted: '分' })
    off()
  })

  test('Enter in a paragraph is a line break in the text; in a heading it is refused; Backspace at a block’s start does nothing', () => {
    const { editor, view, plugins } = fakeEditor(stateOf())
    const refused: SuggestRefusal[] = []
    const off = installSuggestWriter(editor as never, { mine: new Set(), onNew: () => undefined, onRefused: (r) => refused.push(r), newId: () => 'e1' })
    const plugin = plugins()[0] as unknown as { props: { handleKeyDown: (v: unknown, e: Partial<KeyboardEvent>) => boolean; handleTextInput: (v: unknown, f: number, t: number, x: string) => boolean } }
    const key = (k: string) => plugin.props.handleKeyDown(view, { key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })
    const pos = at(view.state, ' of inactivity')
    view.state = stateAt(view.state, pos)
    expect(key('Enter')).toBe(true)
    expect(suggestionsIn(view.state.doc).get('e1')).toMatchObject({ inserted: '\n' })
    view.state = stateAt(view.state, at(view.state, 'Session'))
    expect(key('Enter')).toBe(true)
    expect(refused).toEqual(['structure'])
    expect(key('Backspace')).toBe(true)
    expect(key('a')).toBe(false)
    // typing goes through the wrapper, before the editor's input rules
    view.state = stateAt(view.state, pos)
    expect(plugin.props.handleTextInput(view, pos, pos, 'q')).toBe(true)
    expect(suggestionsIn(view.state.doc).get('e1')?.inserted).toContain('q')
    view.composing = true
    expect(plugin.props.handleTextInput(view, pos, pos, 'k')).toBe(false)
    off()
  })

  test.each([
    ['a criterion with a quality target below it', 'requirements', ['1. WHEN it rings THE SYSTEM SHALL open', '   - _Quality target: 95 percent within 2 seconds_'], 'SHALL open', '\n'],
    ['a step of a task', 'tasks', ['- [ ] 1. Build it', '  - Take the plan'], 'the plan', '\n'],
    ['a line of a task without a bullet', 'tasks', ['- [ ] 1. Build it', '  Take the plan'], 'the plan', null],
    ['the title of a task', 'tasks', ['- [ ] 1. Build it'], 'Build it', null],
    ['a cell', 'requirements', ['| Field | Rule |', '| --- | --- |', '| Amount | more than 0 |'], 'more than 0', null],
  ] as const)('Enter at the end of %s', (_what, kind, lines, words, written) => {
    const { doc } = parseSpecMarkdown(`# A document\n\n${lines.join('\n')}\n`, kind)
    const own = specSchema(kind)
    const state = EditorState.create({ schema: own, doc: own.nodeFromJSON(doc) })
    expect(lineBreakIn(stateAt(state, at(state, words) + words.length))).toBe(written)
  })
})
