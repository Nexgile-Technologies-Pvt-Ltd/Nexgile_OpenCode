/**
 * SPC-04 step 4: Suggesting for people without write access, on `EditorState` with SPC-15's schema (no DOM). Their
 * edits are drafts, never changes of the shared document; a draft is sent 800 ms after typing stops, shows "Sending…"
 * until its marks arrive, and a refused one keeps its reason with Retry.
 */
import { describe, expect, test } from 'bun:test'
import { Slice } from '@tiptap/pm/model'
import { AllSelection, EditorState, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { initProseMirrorDoc, ySyncPlugin, ySyncPluginKey } from '@tiptap/y-tiptap'
import type { XmlElement, XmlText } from 'yjs'
import { PlatformApiError, type CreateSuggestionBody } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, proposeSuggestion, SPEC_COLLAB_FIELD, specSchema, suggestionsIn, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { BLUR_MS, collabAnchor, DRAFT_SEND_MS, draftBody, draftsOf, editDrafts, installSuggestRemote, mapDrafts, nextCharPos, NOT_SENT_YET, placeOf, previousCharPos, rangeOfPlace, SENT_DRAFT_MS, suggestsRemotely, type Draft } from '../suggest-remote'
import { decidesHere, isMine } from '../decided-here'
import { fakeEditor, fakeTimers, settle } from './fake-editor'

const KIND: SpecDocumentKind = 'design'
const MD = `# Design

The session expires after 15 minutes of inactivity. नमस्ते 😀 end.

\`\`\`ts
const minutes = 15
\`\`\`
`
const schema = specSchema(KIND)
const docOf = (md = MD) => schema.nodeFromJSON(parseSpecMarkdown(md, KIND).doc)
const stateOf = (md = MD) => EditorState.create({ schema, doc: docOf(md) })

function at(doc: ReturnType<typeof docOf>, text: string, after = false): number {
  let found = -1
  doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText) return found < 0
    const i = node.text!.indexOf(text)
    if (i >= 0) found = pos + i + (after ? text.length : 0)
    return false
  })
  if (found < 0) throw new Error(`"${text}" is not in the document`)
  return found
}

let n = 0
const key = () => `k${++n}`

describe('editDrafts', () => {
  const doc = docOf()
  const p = at(doc, ' of inactivity')

  test('letters struck one by one and then the whole word they are in are one deletion; written words are not taken with it', () => {
    const [from, to] = [at(doc, 'minutes'), p]
    let e = editDrafts([], doc, { type: 'backspace', from: to, to }, key)
    e = editDrafts(e.drafts, doc, { type: 'backspace', from: e.caret!, to: e.caret! }, key)
    expect(e.drafts).toMatchObject([{ from: to - 2, to, text: '' }])
    for (const action of ['backspace', 'type'] as const) {
      const whole = editDrafts(e.drafts, doc, action === 'type' ? { type: 'type', from, to, text: 'min' } : { type: 'backspace', from, to }, key)
      expect(whole.send).toEqual([])
      expect(whole.drafts).toMatchObject([{ from, to, text: action === 'type' ? 'min' : '', status: 'editing' }])
    }
    const written = editDrafts(e.drafts, doc, { type: 'type', from: to, to, text: 'es' }, key)
    expect(editDrafts(written.drafts, doc, { type: 'backspace', from, to }, key).send).toMatchObject([{ from: to - 2, to, text: 'es' }])
  })

  test('typing starts a draft and adds to it while the caret is in it; typing elsewhere sends it and starts another', () => {
    let e = editDrafts([], doc, { type: 'type', from: p, to: p, text: 'a' }, key)
    expect(e.drafts).toMatchObject([{ from: p, to: p, text: 'a', status: 'editing' }])
    expect(e.caret).toBe(p)
    e = editDrafts(e.drafts, doc, { type: 'type', from: p, to: p, text: 'b' }, key)
    expect(e.drafts).toMatchObject([{ text: 'ab', status: 'editing' }])
    expect(e.send).toEqual([])
    const elsewhere = at(doc, 'session')
    e = editDrafts(e.drafts, doc, { type: 'type', from: elsewhere, to: elsewhere, text: 'x' }, key)
    expect(e.send).toMatchObject([{ text: 'ab', status: 'sending' }])
    expect(e.drafts.map((d) => [d.text, d.status])).toEqual([
      ['ab', 'sending'],
      ['x', 'editing'],
    ])
  })

  test('typing over a selection is a replacement: the range is struck, the text goes after it', () => {
    const from = at(doc, '15 minutes')
    const to = at(doc, '15 minutes', true)
    const e = editDrafts([], doc, { type: 'type', from, to, text: '3' }, key)
    expect(e.drafts).toMatchObject([{ from, to, text: '3' }])
    expect(e.caret).toBe(to)
    expect(draftBody(e.drafts[0]!, { quote: { exact: '15 minutes' } })).toEqual({ kind: 'replace', anchor: { quote: { exact: '15 minutes' } }, text: '3', typed: true })
  })

  test('Backspace takes typed text back first, then strikes characters before the range; Delete strikes after it', () => {
    const from = at(doc, '15')
    const to = at(doc, '15', true)
    let e = editDrafts([], doc, { type: 'type', from, to, text: '30' }, key)
    e = editDrafts(e.drafts, doc, { type: 'backspace', from: to, to }, key)
    expect(e.drafts[0]).toMatchObject({ from, to, text: '3' })
    e = editDrafts(e.drafts, doc, { type: 'backspace', from: to, to }, key)
    e = editDrafts(e.drafts, doc, { type: 'backspace', from: to, to }, key)
    expect(e.drafts[0]).toMatchObject({ from: from - 1, to, text: '' })
    e = editDrafts(e.drafts, doc, { type: 'delete', from: to, to }, key)
    expect(e.drafts[0]).toMatchObject({ from: from - 1, to: to + 1 })
    expect(draftBody(e.drafts[0]!, { quote: { exact: 'x' } }).kind).toBe('delete')
    expect('text' in draftBody(e.drafts[0]!, { quote: { exact: 'x' } })).toBe(false)
  })

  test('Backspace with no draft strikes the character before the caret; at a block’s start it does nothing', () => {
    const e = editDrafts([], doc, { type: 'backspace', from: p, to: p }, key)
    expect(e.drafts).toMatchObject([{ from: p - 1, to: p, text: '' }])
    const start = at(doc, 'The session')
    expect(editDrafts([], doc, { type: 'backspace', from: start, to: start }, key).drafts).toEqual([])
    const end = at(doc, 'end.', true)
    expect(editDrafts([], doc, { type: 'delete', from: end, to: end }, key).drafts).toEqual([])
  })

  test('a draft that ends empty goes; Escape drops the draft being typed', () => {
    let e = editDrafts([], doc, { type: 'type', from: p, to: p, text: 'a' }, key)
    e = editDrafts(e.drafts, doc, { type: 'backspace', from: p, to: p }, key)
    expect(e.drafts).toEqual([])
    e = editDrafts([], doc, { type: 'type', from: p, to: p, text: 'a' }, key)
    expect(editDrafts(e.drafts, doc, { type: 'escape' }, key).drafts).toEqual([])
  })

  test('characters are whole: an emoji is one, a combining Devanagari text steps by code unit pairs only for surrogates', () => {
    const emojiEnd = at(doc, '😀', true)
    expect(previousCharPos(doc, emojiEnd)).toBe(emojiEnd - 2)
    expect(nextCharPos(doc, emojiEnd - 2)).toBe(emojiEnd)
    const hindiEnd = at(doc, 'नमस्ते', true)
    expect(previousCharPos(doc, hindiEnd)).toBe(hindiEnd - 1)
    // a code block takes no suggestion
    const code = at(doc, 'minutes = ', true)
    expect(previousCharPos(doc, code)).toBeNull()
    expect(nextCharPos(doc, code)).toBeNull()
  })
})

describe('mapDrafts', () => {
  test('a range shrinks rather than taking in text typed at its edges; a sent draft goes once its marks arrive', () => {
    const s0 = stateOf()
    const from = at(s0.doc, '15')
    const to = at(s0.doc, '15', true)
    const drafts: Draft[] = [{ key: 'a', from, to, text: '', status: 'editing' }]
    const tr = s0.tr.insertText('X', from).insertText('Y', to + 1)
    expect(mapDrafts(drafts, tr.mapping, tr.doc)).toMatchObject([{ from: from + 1, to: to + 1 }])
    // the sent draft's suggestion arrives as marks
    const sent: Draft[] = [{ key: 's', from, to, text: '30', status: 'sent', id: 'sug1' }]
    const marks = s0.tr
    proposeSuggestion(marks, { id: 'sug1', kind: 'replace', from, to, text: '30' })
    expect(mapDrafts(sent, marks.mapping, marks.doc)).toEqual([])
    const other = s0.tr.insertText('Z', 1)
    expect(mapDrafts(sent, other.mapping, other.doc)).toHaveLength(1)
  })

  test('a range whose text is all gone: a typed text stays, refused with anchorNotFound; a pure deletion goes', () => {
    const s0 = stateOf()
    const from = at(s0.doc, '15')
    const to = at(s0.doc, '15', true)
    const gone = s0.tr.delete(from - 1, to + 1)
    expect(mapDrafts([{ key: 'a', from, to, text: '30', status: 'editing' }], gone.mapping, gone.doc)).toMatchObject([{ status: 'refused', reason: 'specs.suggestions.errors.anchorNotFound', text: '30' }])
    expect(mapDrafts([{ key: 'a', from, to, text: '', status: 'editing' }], gone.mapping, gone.doc)).toEqual([])
    expect(mapDrafts([{ key: 'a', from: 5, to: 5, text: 'x', status: 'editing' }], new Mapping(), s0.doc)).toMatchObject([{ from: 5, to: 5 }])
  })
})

describe('collabAnchor', () => {
  test('relative positions of the shared document with the quote; the server finds the same range', () => {
    const ydoc = yjsAdapter.fromMarkdown(MD, KIND)
    const fragment = ydoc.getXmlFragment(SPEC_COLLAB_FIELD)
    const state = EditorState.create({ schema, doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(fragment)] })
    expect((ySyncPluginKey.getState(state) as { doc: unknown }).doc).toBe(ydoc)
    const from = at(state.doc, '15 minutes')
    const to = at(state.doc, '15 minutes', true)
    const anchor = collabAnchor(KIND, state, from, to)
    if (!('relative' in anchor) || !anchor.quote) throw new Error('no relative positions or quote')
    expect(anchor.quote.exact).toBe('15 minutes')
    expect(anchor.quote.prefix?.endsWith('The session expires after ')).toBe(true)
    expect(yjsAdapter.resolveAnchor(ydoc, KIND, { start: anchor.relative.start, end: anchor.relative.end, quote: { exact: anchor.quote.exact, prefix: anchor.quote.prefix ?? '', suffix: anchor.quote.suffix ?? '' } })).toEqual({ from, to })
    // an insertion point has no quote
    const insert = collabAnchor(KIND, state, to, to)
    expect('quote' in insert).toBe(false)
    // a range longer than a quote holds: its two ends only
    const long = `# Design\n\n${'word '.repeat(1000)}end\n`
    const ylong = yjsAdapter.fromMarkdown(long, KIND)
    const sLong = EditorState.create({ schema, doc: yjsAdapter.read(ylong, KIND), plugins: [ySyncPlugin(ylong.getXmlFragment(SPEC_COLLAB_FIELD))] })
    const big = collabAnchor(KIND, sLong, at(sLong.doc, 'word'), at(sLong.doc, 'end'))
    expect('quote' in big).toBe(false)
    expect(() => collabAnchor(KIND, stateOf(), 1, 2)).toThrow('not bound')
  })
})

describe('the place of a draft in the shared document', () => {
  /** A state on a shared document as the page has it, and what the binding does with each change of someone else: all blocks anew. */
  function shared(create: (body: CreateSuggestionBody) => Promise<{ id: string }> = () => Promise.reject(new PlatformApiError({ status: 0, code: 'network', message: 'x' }))) {
    const ydoc = yjsAdapter.fromMarkdown(MD, KIND)
    const fragment = ydoc.getXmlFragment(SPEC_COLLAB_FIELD)
    const mapping = new Map<unknown, unknown>()
    const read = () => {
      const fresh = initProseMirrorDoc(fragment, schema)
      mapping.clear()
      for (const [k, v] of fresh.mapping) mapping.set(k, v)
      return fresh.doc
    }
    const { editor, view } = fakeEditor(EditorState.create({ schema, doc: read(), plugins: [new Plugin({ key: ySyncPluginKey, state: { init: () => ({ doc: ydoc, type: fragment, binding: { doc: ydoc, type: fragment, mapping } }), apply: (_tr, value: object) => value } })] }))
    const drawAnew = () => view.dispatch(view.state.tr.replace(0, view.state.doc.content.size, new Slice(read().content, 0, 0)).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    const textOf = (block: number) => (fragment.get(block) as XmlElement).get(0) as XmlText
    const timers = fakeTimers()
    installSuggestRemote(editor as never, { api: { create, withdraw: () => Promise.resolve() }, anchor: (_s, from, to) => ({ quote: { exact: `${from}-${to}` } }), t: (k) => k, onRefused: () => undefined, setTimer: timers.setTimer, clearTimer: timers.clearTimer })
    const type = (from: number, to: number, text: string) => (view.state.plugins[0]!.props as { handleTextInput: (...a: unknown[]) => boolean }).handleTextInput(view, from, to, text)
    const place = () => draftsOf(view.state).map((d) => ({ before: view.state.doc.textBetween(Math.max(0, d.from - 6), d.from), over: view.state.doc.textBetween(d.from, d.to), status: d.status }))
    /** What the server or somebody else does, as the binding brings it: the text anew, the caret at its place in the shared document. */
    const arrives = (change: (tr: Transaction) => void) => {
      const caret = view.state.selection.from
      const kept = placeOf(view.state, caret, caret)!
      yjsAdapter.edit(ydoc, KIND, change, 'server')
      const tr = view.state.tr.replace(0, view.state.doc.content.size, new Slice(read().content, 0, 0))
      const now = rangeOfPlace(view.state, kept)
      if (now) tr.setSelection(TextSelection.create(tr.doc, now.from))
      view.dispatch(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    }
    const caretAt = (pos: number) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)))
    return { ydoc, view, drawAnew, textOf, type, place, arrives, caretAt, timers }
  }

  test('the whole text drawn anew, as when a panel opens: words stay where they were typed', () => {
    const { view, drawAnew, type, place } = shared()
    const p = at(view.state.doc, 'inactivity', true)
    type(p, p, ' or')
    type(p, p, '!')
    drawAnew()
    expect(place()).toEqual([{ before: 'tivity', over: '', status: 'editing' }])
    expect(draftsOf(view.state)[0]).toMatchObject({ from: p, to: p })
  })

  test('others change the same sentence, before and behind, in one go: the words stay between the same words', () => {
    const { ydoc, view, drawAnew, textOf, type, place } = shared()
    const p = at(view.state.doc, ' of inactivity')
    type(p, p, ' (Berlin)')
    ydoc.transact(() => {
      textOf(1).insert(0, 'Note: ')
      textOf(1).insert(textOf(1).length, ' More.')
      textOf(0).insert(0, 'The ')
    })
    drawAnew()
    expect(place()).toEqual([{ before: 'inutes', over: '', status: 'editing' }])
  })

  test('a replaced range: text at its edges stays outside, text in it is taken along, and it is refused once its text is gone', () => {
    const { ydoc, view, drawAnew, textOf, type, place } = shared()
    type(at(view.state.doc, '15 minutes'), at(view.state.doc, '15 minutes', true), '30 minutes')
    const start = 'The session expires after '.length
    ydoc.transact(() => {
      textOf(1).insert(start + '15 minutes'.length, ' sharp')
      textOf(1).insert(start + 2, ' long')
      textOf(1).insert(start, 'about ')
    })
    drawAnew()
    expect(place()).toEqual([{ before: 'about ', over: '15 long minutes', status: 'editing' }])
    textOf(1).delete(start + 'about '.length, '15 long minutes'.length)
    drawAnew()
    expect(place()).toEqual([{ before: 'about ', over: '', status: 'refused' }])
    expect(draftsOf(view.state)[0]!.reason).toBe('specs.suggestions.errors.anchorNotFound')
  })

  test('typed on while the first words are on their way: the rest goes on after them, and so does the next letter', async () => {
    const sent: CreateSuggestionBody[] = []
    let answer: (made: { id: string }) => void = () => undefined
    const { view, type, arrives, caretAt, timers } = shared((body) => (sent.push(body), new Promise((resolve) => (answer = resolve))))
    const from = at(view.state.doc, '15 minutes')
    const to = from + '15 minutes'.length
    const typed = (text: string) => type(view.state.selection.from, view.state.selection.to, text)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
    for (const ch of '30 minut') typed(ch)
    timers.run()
    typed('e')
    expect(draftsOf(view.state).map((d) => [d.text, d.status])).toEqual([['30 minut', 'sending'], ['e', 'editing']])
    expect(view.state.selection.from).toBe(to)
    arrives((tr) => proposeSuggestion(tr, { id: 'mine', kind: 'replace', from, to, text: '30 minut' }))
    const end = to + '30 minut'.length
    expect(draftsOf(view.state).find((d) => d.status === 'editing')).toMatchObject({ from: end, to: end, text: 'e' })
    expect(view.state.selection.from).toBe(end)
    typed('s')
    expect(draftsOf(view.state).filter((d) => d.status === 'editing')).toMatchObject([{ from: end, to: end, text: 'es' }])
    timers.run()
    // the server answers when it knows the first words as this person's: only then the rest belongs to them
    expect(sent).toHaveLength(1)
    answer({ id: 'mine' })
    await settle()
    expect(sent.map((body) => [body.kind, (body as { text?: string }).text, (body.anchor as { quote: { exact: string } }).quote.exact])).toEqual([['replace', '30 minut', `${from}-${to}`], ['insert', 'es', `${end}-${end}`]])
    // a caret that the person has put elsewhere meanwhile stays there
    caretAt(2)
    arrives((tr) => proposeSuggestion(tr, { id: 'mine2', kind: 'insert', from: end, to: end, text: 'es' }))
    expect(view.state.selection.from).toBe(2)
  })

  test('words chosen right after a text that is on its way stay chosen when it arrives, also where both begin alike', () => {
    const { view, type, arrives, timers } = shared(() => new Promise(() => undefined))
    const p = at(view.state.doc, ' of inactivity')
    for (const ch of ' or') type(p, p, ch)
    timers.run()
    // " of", which begins like " or", is replaced meanwhile
    type(p, p + 3, ' without')
    arrives((tr) => proposeSuggestion(tr, { id: 'mine', kind: 'insert', from: p, to: p, text: ' or' }))
    const draft = draftsOf(view.state).find((d) => d.status === 'editing')!
    expect([draft.from, draft.to, view.state.doc.textBetween(draft.from, draft.to)]).toEqual([p + 3, p + 6, ' of'])
  })

  test('somebody else writes in the same line, and at the caret: the draft and the caret stay together', () => {
    const { view, type, arrives, caretAt } = shared()
    const p = at(view.state.doc, ' of inactivity')
    caretAt(p)
    type(p, p, 'a')
    arrives((tr) => tr.insertText('XY', p).insertText('Now: ', at(tr.doc, 'The session')))
    const [draft] = draftsOf(view.state)
    expect(draft).toMatchObject({ text: 'a', status: 'editing' })
    expect(view.state.selection.from).toBe(draft!.from)
    type(draft!.from, draft!.from, 'b')
    expect(draftsOf(view.state)).toMatchObject([{ text: 'ab', status: 'editing' }])
  })

  test('the line goes in which somebody types, or was waiting to be sent: the words say so, and stand where it was', () => {
    const { view, type, arrives, caretAt } = shared()
    const line = at(view.state.doc, 'The session') - 1
    caretAt(line + 5)
    type(line + 5, line + 5, 'long ')
    arrives((tr) => tr.delete(line, line + tr.doc.nodeAt(line)!.nodeSize))
    expect(draftsOf(view.state)).toMatchObject([{ text: 'long ', status: 'refused', reason: 'specs.suggestions.errors.anchorNotFound', waits: false }])
    const [draft] = draftsOf(view.state)
    expect([draft!.from, draft!.to].every((pos) => pos >= 0 && pos <= view.state.doc.content.size)).toBe(true)
  })

  test('no shared document, or a place that it does not have: no answer, and the mapping says it', () => {
    expect(placeOf(stateOf(), 1, 1)).toBeUndefined()
    const { view } = shared()
    const place = placeOf(view.state, 1, 3)!
    expect(rangeOfPlace(view.state, place)).toEqual({ from: 1, to: 3 })
    expect(rangeOfPlace(stateOf(), place)).toBeNull()
    expect(rangeOfPlace(shared().view.state, place)).toBeNull()
  })
})

describe('installSuggestRemote', () => {
  function setup(create: (body: CreateSuggestionBody, key: string) => Promise<{ id: string }>, target: EventTarget | null = null, md = MD, state = stateOf(md)) {
    const { editor, view, plugins } = fakeEditor(state)
    const timers = fakeTimers()
    const calls: Array<{ body: CreateSuggestionBody; key: string }> = []
    const refused: string[] = []
    const withdrawn: string[] = []
    const answers: { withdraw: (id: string) => Promise<unknown> } = { withdraw: () => Promise.resolve() }
    let k = 0
    const off = installSuggestRemote(editor as never, {
      api: {
        create: (body, idempotencyKey) => {
          calls.push({ body, key: idempotencyKey })
          return create(body, idempotencyKey)
        },
        withdraw: (id) => {
          withdrawn.push(id)
          return answers.withdraw(id)
        },
      },
      anchor: (_state, from, to) => ({ quote: { exact: `${from}-${to}` } }),
      t: (k) => k,
      onRefused: (r) => refused.push(r),
      onNotUndone: (r) => refused.push(r),
      newKey: () => `key${++k}`,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
      target: target as never,
    })
    const plugin = view.state.plugins[0] as unknown as {
      props: {
        handleTextInput: (v: unknown, f: number, t: number, x: string) => boolean
        handleKeyDown: (v: unknown, e: Partial<KeyboardEvent>) => boolean
        handlePaste: (v: unknown, e: { clipboardData: { getData: (type: string) => string } | null }, s: unknown) => boolean
        handleDrop: () => boolean
        handleDOMEvents: { blur: (v: unknown) => boolean; beforeinput: (v: unknown, e: Partial<InputEvent>) => boolean }
      }
    }
    return { editor, view, timers, calls, refused, withdrawn, answers, off, plugin, plugins }
  }

  test('the shared document never changes; the draft is sent 800 ms after typing stops and goes once its marks arrive', async () => {
    const { view, timers, calls, plugin, off } = setup(async () => ({ id: 'sug1' }))
    const doc = view.state.doc
    const p = at(doc, ' of inactivity')
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, p)))
    expect(plugin.props.handleTextInput(view, p, p, 'a')).toBe(true)
    expect(plugin.props.handleTextInput(view, p, p, 'b')).toBe(true)
    expect(view.state.doc.eq(doc)).toBe(true)
    expect(draftsOf(view.state)).toMatchObject([{ text: 'ab', status: 'editing' }])
    expect(timers.pending()).toEqual([DRAFT_SEND_MS])
    // a change made some other way (a command, a cut) is refused
    view.dispatch(view.state.tr.insertText('nope', p))
    expect(view.state.doc.eq(doc)).toBe(true)
    timers.run()
    expect(calls).toEqual([{ body: { kind: 'insert', anchor: { quote: { exact: `${p}-${p}` } }, text: 'ab', typed: true }, key: 'key2' }])
    expect(draftsOf(view.state)).toMatchObject([{ status: 'sending' }])
    await settle()
    expect(draftsOf(view.state)).toMatchObject([{ status: 'sent', id: 'sug1' }])
    expect(timers.pending()).toEqual([SENT_DRAFT_MS])
    // the server's marks arrive through the shared document
    const marks = view.state.tr.setMeta(ySyncPluginKey, { isChangeOrigin: true })
    proposeSuggestion(marks, { id: 'sug1', kind: 'insert', from: p, to: p, text: 'ab' })
    view.dispatch(marks)
    expect(suggestionsIn(view.state.doc).has('sug1')).toBe(true)
    expect(draftsOf(view.state)).toEqual([])
    off()
    expect(view.state.plugins).toHaveLength(0)
  })

  test('a draft is not sent while a word is put together in it, and a look away that comes back at once ends nothing', async () => {
    const { view, timers, calls, plugin, off } = setup(async () => ({ id: 'sug1' }))
    const p = at(view.state.doc, ' of inactivity')
    plugin.props.handleTextInput(view, p, p, 'a')
    Object.assign(view, { composing: true })
    timers.run()
    expect(calls).toEqual([])
    expect(timers.pending()).toEqual([DRAFT_SEND_MS])
    Object.assign(view, { composing: false, hasFocus: () => true })
    plugin.props.handleDOMEvents.blur(view)
    timers.run(BLUR_MS)
    expect(calls).toEqual([])
    timers.run()
    expect(calls).toHaveLength(1)
    await settle()
    off()
  })

  test('Enter in an API contract begins the next line under this one, in the draft too', () => {
    const contract = specSchema('contract')
    const { view, plugin, off } = setup(async () => ({ id: 'sug1' }), null, '', EditorState.create({ schema: contract, doc: contract.nodeFromJSON(parseSpecMarkdown('info:\n  title: Pay\n', 'contract').doc) }))
    const p = at(view.state.doc, 'Pay', true)
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, p)))
    const enter = () => plugin.props.handleKeyDown(view, { key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })
    expect(enter()).toBe(true)
    plugin.props.handleTextInput(view, p, p, 'x-note:')
    enter()
    plugin.props.handleTextInput(view, p, p, '  a: 1')
    enter()
    expect(draftsOf(view.state)).toMatchObject([{ text: '\n  x-note:\n    a: 1\n    ' }])
    off()
  })

  test("the caret goes after the person's text when its marks arrive, so typing on continues after it (sent or still sending)", async () => {
    for (const answerFirst of [true, false]) {
      let answer: (v: { id: string }) => void = () => undefined
      const { view, timers, plugin } = setup(() => new Promise((resolve) => (answer = resolve)))
      const doc = view.state.doc
      const p = at(doc, ' of inactivity')
      view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, p)))
      for (const ch of ' and') plugin.props.handleTextInput(view, view.state.selection.from, view.state.selection.from, ch)
      timers.run()
      if (answerFirst) {
        answer({ id: 'sugA' })
        await settle()
        expect(draftsOf(view.state)).toMatchObject([{ status: 'sent', id: 'sugA' }])
      }
      // the marks arrive as the shared document's change, its selection restore leaving the caret before the text
      const marks = view.state.tr.setMeta(ySyncPluginKey, { isChangeOrigin: true })
      proposeSuggestion(marks, { id: 'sugA', kind: 'insert', from: p, to: p, text: ' and' })
      marks.setSelection(TextSelection.create(marks.doc, p))
      view.dispatch(marks)
      expect(view.state.selection.from).toBe(p + ' and'.length)
      // the next keystroke starts a draft after the text, not before it; Backspace there takes back the new text only
      plugin.props.handleTextInput(view, view.state.selection.from, view.state.selection.from, 'x')
      expect(draftsOf(view.state).find((d) => d.status === 'editing')).toMatchObject({ from: p + 4, to: p + 4, text: 'x' })
      if (!answerFirst) {
        answer({ id: 'sugA' })
        await settle()
      }
    }
  })

  test('a caret the person moved elsewhere, and marks of someone else at the caret, are left where they are', () => {
    const { view, timers, plugin } = setup(() => new Promise(() => undefined))
    const doc = view.state.doc
    const p = at(doc, ' of inactivity')
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, p)))
    for (const ch of ' and') plugin.props.handleTextInput(view, view.state.selection.from, view.state.selection.from, ch)
    timers.run()
    // someone else's insertion lands at the caret: not this person's text
    const other = view.state.tr.setMeta(ySyncPluginKey, { isChangeOrigin: true })
    proposeSuggestion(other, { id: 'other', kind: 'insert', from: p, to: p, text: ' but' })
    other.setSelection(TextSelection.create(other.doc, p))
    view.dispatch(other)
    expect(view.state.selection.from).toBe(p)
    // the person's own text arrives while their caret is elsewhere
    const q = at(view.state.doc, 'The session')
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, q)))
    const mine = view.state.tr.setMeta(ySyncPluginKey, { isChangeOrigin: true })
    proposeSuggestion(mine, { id: 'mine', kind: 'insert', from: p, to: p, text: ' and' })
    mine.setSelection(TextSelection.create(mine.doc, q))
    view.dispatch(mine)
    expect(view.state.selection.from).toBe(q)
  })

  test('a refused draft keeps its reason; Retry sends the same body with the same key; a lost one goes after 15 s', async () => {
    let answer: () => Promise<{ id: string }> = () => Promise.reject(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' }))
    const { view, timers, calls, plugin, off } = setup(() => answer())
    const doc = view.state.doc
    const from = at(doc, '15 minutes')
    const to = at(doc, '15 minutes', true)
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, from, to)))
    plugin.props.handleTextInput(view, from, to, '30 minutes')
    plugin.props.handleDOMEvents.blur(view)
    timers.run(BLUR_MS)
    await settle()
    expect(draftsOf(view.state)).toMatchObject([{ status: 'refused', reason: 'specs.suggestions.errors.notSentYet', text: '30 minutes', from, to }])
    expect(calls[0]!.body).toMatchObject({ kind: 'replace', text: '30 minutes' })
    // Retry: the same body and key
    answer = () => Promise.reject(new PlatformApiError({ status: 409, code: 'anchor_ambiguous', message: 'x', details: { count: 2 } }))
    const draft = draftsOf(view.state)[0]!
    expect(draft.request?.idempotencyKey).toBe(calls[0]!.key)
    off.retry(draft.key)
    await settle()
    expect(calls[1]).toEqual(calls[0])
    expect(draftsOf(view.state)).toMatchObject([{ status: 'refused', reason: 'specs.suggestions.errors.anchorAmbiguous' }])
    // the document moved: the body changes, and so does the key
    view.dispatch(view.state.tr.insertText('Z', 1).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    answer = async () => ({ id: 'late' })
    off.retry(draft.key)
    await settle()
    expect(calls[2]!.key).not.toBe(calls[0]!.key)
    expect(calls[2]!.body.anchor).toEqual({ quote: { exact: `${from + 1}-${to + 1}` } })
    expect(draftsOf(view.state)).toMatchObject([{ status: 'sent', id: 'late' }])
    timers.run()
    expect(draftsOf(view.state)).toEqual([])
  })

  test('a draft nobody answered goes by itself, after 1, 2, 4 seconds and at once when the browser is back online; the page asks before it closes', async () => {
    const page = new EventTarget()
    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true })
      page.dispatchEvent(event)
      return event.defaultPrevented
    }
    let online = false
    const { view, timers, calls, plugin, off } = setup(() => (online ? Promise.resolve({ id: 'made' }) : Promise.reject(new PlatformApiError({ status: 0, code: 'network', message: 'x' }))), page)
    expect(closing()).toBe(false)
    const p = at(view.state.doc, ' of inactivity')
    plugin.props.handleTextInput(view, p, p, ' (Berlin)')
    expect(closing()).toBe(true)
    plugin.props.handleDOMEvents.blur(view)
    timers.run(BLUR_MS)
    await settle()
    expect(draftsOf(view.state)).toMatchObject([{ status: 'refused', reason: 'specs.suggestions.errors.notSentYet', text: ' (Berlin)' }])
    const waited: number[] = []
    for (let i = 0; i < 3; i++) {
      waited.push(...timers.pending().filter((ms) => ms !== DRAFT_SEND_MS))
      timers.run()
      await settle()
    }
    expect(waited).toEqual([1000, 2000, 4000])
    expect(calls).toHaveLength(4)
    // the same request each time, so an answer that was lost makes no second suggestion
    expect(new Set(calls.map((c) => c.key)).size).toBe(1)
    online = true
    page.dispatchEvent(new Event('online'))
    await settle()
    expect(draftsOf(view.state)).toMatchObject([{ status: 'sent', id: 'made' }])
    expect([calls.length, closing()]).toEqual([5, false])
    off()
    page.dispatchEvent(new Event('online'))
    await settle()
    expect(calls).toHaveLength(5)
  })

  describe('typed on with a pause, at the same place, while the first words are on their way', () => {
    /** The server's answers, each given when the test says so, and its marks. */
    function slow() {
      const answers: Array<{ made: (id: string) => Promise<void>; fails: (status: number) => Promise<void> }> = []
      const all = setup(
        () =>
          new Promise((resolve, reject) => {
            answers.push({
              made: async (id) => (resolve({ id }), settle()),
              fails: async (status) => (reject(new PlatformApiError({ status, code: status === 0 ? 'network' : 'forbidden', message: 'x' })), settle()),
            })
          }),
      )
      const { view, plugin, calls } = all
      const p = at(view.state.doc, ' of inactivity')
      const type = (text: string, pos = view.state.selection.from) => plugin.props.handleTextInput(view, pos, pos, text)
      const marks = async (id: string, pos: number, text: string) => {
        const tr = view.state.tr.setMeta(ySyncPluginKey, { isChangeOrigin: true })
        proposeSuggestion(tr, { id, kind: 'insert', from: pos, to: pos, text })
        view.dispatch(tr)
        await settle()
      }
      const asked = () => calls.map((c) => [(c.body as { text?: string }).text, (c.body.anchor as { quote: { exact: string } }).quote.exact])
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p)))
      return { ...all, answers, p, type, marks, asked, drafts: () => draftsOf(view.state).map((d) => [d.text, d.status]) }
    }

    test('the rest is one text, asked for behind the first once that stands in the document and is answered', async () => {
      const { answers, p, type, marks, asked, drafts, timers } = slow()
      type('30 minut')
      timers.run()
      type('e')
      timers.run()
      await settle()
      type('s')
      timers.run()
      await settle()
      expect(asked()).toEqual([['30 minut', `${p}-${p}`]])
      expect(drafts()).toEqual([['30 minut', 'sending'], ['es', 'editing']])
      await answers[0]!.made('one')
      expect(drafts()).toEqual([['30 minut', 'sent'], ['es', 'editing']])
      expect(asked()).toHaveLength(1)
      await marks('one', p, '30 minut')
      const end = p + '30 minut'.length
      expect(asked()).toEqual([['30 minut', `${p}-${p}`], ['es', `${end}-${end}`]])
      expect(drafts()).toEqual([['es', 'sending']])
    })

    test('finished before the first is there, because the person goes on elsewhere or leaves the text: it waits too, and other places do not', async () => {
      const { answers, p, type, marks, asked, drafts, timers, plugin, view } = slow()
      type('one')
      timers.run()
      type(' two')
      type('else', 2)
      expect(drafts()).toEqual([['one', 'sending'], [' two', 'sending'], ['else', 'editing']])
      timers.run()
      expect(asked().map(([text]) => text)).toEqual(['one', 'else'])
      type(' three', p)
      plugin.props.handleDOMEvents.blur(view)
      timers.run(BLUR_MS)
      await settle()
      expect(asked()).toHaveLength(2)
      // the marks may be here before the answer
      await marks('m1', p, 'one')
      expect(asked()).toHaveLength(2)
      await answers[0]!.made('m1')
      expect(asked()[2]).toEqual([' two', `${p + 3}-${p + 3}`])
      expect(asked()).toHaveLength(3)
      await answers[2]!.made('m2')
      await marks('m2', p + 3, ' two')
      expect(asked()[3]).toEqual([' three', `${p + 7}-${p + 7}`])
      await answers[1]!.made('m3')
      await answers[3]!.made('m4')
      expect(asked()).toHaveLength(4)
    })

    test('without a connection only the first is tried again, and the rest goes behind it', async () => {
      const { answers, p, type, marks, asked, drafts, timers } = slow()
      type('one')
      timers.run()
      await answers[0]!.fails(0)
      type(' two')
      timers.run()
      await settle()
      expect(asked().map(([text]) => text)).toEqual(['one', 'one'])
      expect(drafts()).toEqual([['one', 'sending'], [' two', 'editing']])
      await answers[1]!.made('m1')
      await marks('m1', p, 'one')
      expect(asked()[2]).toEqual([' two', `${p + 3}-${p + 3}`])
    })

    test('refused, taken away, or answered without its marks for 15 seconds: the rest does not wait any longer', async () => {
      for (const end of ['refused', 'discarded', 'lost'] as const) {
        const { answers, p, type, asked, drafts, timers, off, view } = slow()
        type('one')
        timers.run()
        type(' two')
        timers.run()
        if (end === 'refused') await answers[0]!.fails(403)
        if (end === 'discarded') off.discard(draftsOf(view.state)[0]!.key)
        if (end === 'lost') {
          await answers[0]!.made('m1')
          expect(asked()).toHaveLength(1)
          expect(timers.pending()).toEqual([SENT_DRAFT_MS])
          timers.run()
        }
        await settle()
        expect(asked()).toEqual([['one', `${p}-${p}`], [' two', `${p}-${p}`]])
        expect(drafts()).toEqual([...(end === 'refused' ? [['one', 'refused']] : []), [' two', 'sending']])
      }
    })

    test('the page is left: what waited is sent all the same, once', async () => {
      const { answers, type, asked, timers, off, editor } = slow()
      type('one')
      timers.run()
      type(' two')
      off()
      editor.isDestroyed = true
      await settle()
      expect(asked()).toHaveLength(1)
      await answers[0]!.made('m1')
      expect(asked().map(([text]) => text)).toEqual(['one', ' two'])
      await answers[1]!.made('m2')
      expect(asked()).toHaveLength(2)
    })
  })

  describe('turned off with words that the server does not have yet', () => {
    const away = () => new PlatformApiError({ status: 0, code: 'network', message: 'x' })
    const asks = (page: EventTarget) => {
      const event = new Event('beforeunload', { cancelable: true })
      page.dispatchEvent(event)
      return event.defaultPrevented
    }

    test('they stay, go on being sent, and are gone once the server has them; the text is no longer guarded', async () => {
      const page = new EventTarget()
      let online = false
      const { view, timers, calls, refused, plugin, off, plugins } = setup(() => (online ? Promise.resolve({ id: 'made' }) : Promise.reject(away())), page)
      const p = at(view.state.doc, ' of inactivity')
      plugin.props.handleTextInput(view, p, p, ' (Berlin)')
      off()
      expect(suggestsRemotely(view.state)).toBe(false)
      expect(draftsOf(view.state)).toMatchObject([{ status: 'sending', text: ' (Berlin)' }])
      await settle()
      expect(draftsOf(view.state)).toMatchObject([{ status: 'refused', reason: NOT_SENT_YET, text: ' (Berlin)' }])
      expect(asks(page)).toBe(true)
      // keys, a paste and a drop are the editor's own again, and a change of the text is no longer refused
      expect(plugin.props.handleTextInput(view, p, p, 'x')).toBe(false)
      expect(plugin.props.handleKeyDown(view, { key: 'Backspace' })).toBe(false)
      expect(plugin.props.handlePaste(view, { clipboardData: { getData: () => 'x' } }, null)).toBe(false)
      expect(plugin.props.handleDrop()).toBe(false)
      const before = view.state.doc
      view.dispatch(view.state.tr.insertText('!', 1))
      expect(view.state.doc.eq(before)).toBe(false)
      expect(refused).toEqual([])
      timers.run()
      await settle()
      expect(calls).toHaveLength(2)
      online = true
      page.dispatchEvent(new Event('online'))
      await settle()
      expect(draftsOf(view.state)).toMatchObject([{ status: 'sent', id: 'made' }])
      expect(asks(page)).toBe(false)
      timers.run()
      expect([draftsOf(view.state).length, plugins().length, timers.pending().length]).toEqual([0, 0, 0])
      page.dispatchEvent(new Event('online'))
      await settle()
      expect(calls).toHaveLength(3)
    })

    test('turned on again it goes on with them: same words, same request, and typing makes drafts again', async () => {
      const { view, calls, plugin, off, plugins } = setup(() => Promise.reject(away()))
      const p = at(view.state.doc, ' of inactivity')
      plugin.props.handleTextInput(view, p, p, ' (Berlin)')
      off()
      const again: string[] = []
      const options = { api: { create: (body: CreateSuggestionBody, key: string) => (again.push(`${body.text} ${key}`), Promise.resolve({ id: 'made' })), withdraw: () => Promise.resolve() }, anchor: () => ({ quote: { exact: 'x' } }), t: (k: string) => k, onRefused: () => undefined }
      expect(off.resume(options)).toBe(true)
      await settle()
      expect([suggestsRemotely(view.state), plugins().length]).toEqual([true, 1])
      const [waiting] = draftsOf(view.state)
      expect(waiting).toMatchObject({ status: 'refused', reason: NOT_SENT_YET })
      off.retry(waiting!.key)
      await settle()
      expect([calls.length, again.length]).toEqual([1, 1])
      expect(again[0]).toStartWith(' (Berlin) ')
      const q = at(view.state.doc, 'session')
      expect(plugin.props.handleTextInput(view, q, q, 'y')).toBe(true)
      expect(draftsOf(view.state).map((d) => d.text)).toContain('y')
    })

    test('nothing left to send: it is gone at once, and has to be installed anew', () => {
      const { off, plugins } = setup(() => Promise.reject(away()))
      off()
      expect(plugins()).toEqual([])
      expect(off.resume({ api: { create: () => Promise.reject(away()), withdraw: () => Promise.resolve() }, anchor: () => ({ quote: { exact: 'x' } }), t: (k) => k, onRefused: () => undefined })).toBe(false)
    })

    test('Discard takes them away, and the plugin with them', async () => {
      const { view, plugin, off, plugins, timers } = setup(() => Promise.reject(away()))
      const p = at(view.state.doc, ' of inactivity')
      plugin.props.handleTextInput(view, p, p, ' (Berlin)')
      off()
      await settle()
      off.discard(draftsOf(view.state)[0]!.key)
      expect([plugins().length, timers.pending().length]).toEqual([0, 0])
    })

    test('on another page of the app what waits is sent with the same request; a refusal ends it', async () => {
      for (const last of [async () => ({ id: 'made' }), async () => Promise.reject(new PlatformApiError({ status: 403, code: 'forbidden', message: 'x' }))]) {
        const page = new EventTarget()
        let online = false
        const { editor, view, calls, plugin, off, timers } = setup(() => (online ? last() : Promise.reject(away())), page)
        const p = at(view.state.doc, ' of inactivity')
        plugin.props.handleTextInput(view, p, p, ' (Berlin)')
        off()
        editor.isDestroyed = true
        await settle()
        expect(asks(page)).toBe(true)
        timers.run()
        await settle()
        expect(calls).toHaveLength(2)
        online = true
        page.dispatchEvent(new Event('online'))
        await settle()
        expect(calls).toHaveLength(3)
        expect(new Set(calls.map((c) => `${c.key} ${JSON.stringify(c.body)}`)).size).toBe(1)
        expect([asks(page), timers.pending().length]).toEqual([false, 0])
      }
    })
  })

  describe('Undo and Redo', () => {
    const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({ key, code: '', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, isComposing: false, ...more })
    function started(create: (body: CreateSuggestionBody, key: string) => Promise<{ id: string }>) {
      const s = setup(create)
      const p = at(s.view.state.doc, ' of inactivity')
      const write = async (text: string) => {
        s.plugin.props.handleTextInput(s.view, p, p, text)
        s.timers.run(DRAFT_SEND_MS)
        await settle()
      }
      const key = async (event: ReturnType<typeof press>) => {
        const taken = s.plugin.props.handleKeyDown(s.view, event)
        await settle()
        return taken
      }
      return { ...s, p, write, key }
    }
    const texts = (s: { calls: Array<{ body: CreateSuggestionBody }> }) => s.calls.map(({ body }) => body.text)

    test('one Undo takes back the last text, the next one the one before it; Redo makes it again, until something else is written', async () => {
      let made = 0
      const s = started(() => Promise.resolve({ id: `s${++made}` }))
      await s.write(' one')
      s.timers.run(SENT_DRAFT_MS)
      await s.write(' two')
      expect(draftsOf(s.view.state)).toMatchObject([{ status: 'sent', id: 's2' }])
      expect(await s.key(press('z'))).toBe(true)
      expect(s.withdrawn).toEqual(['s2'])
      expect(draftsOf(s.view.state)).toEqual([])
      expect(isMine('s2')).toBe(true)
      // by the place of the key where the letters are not Latin, and with Cmd
      await s.key(press('я', { code: 'KeyZ', ctrlKey: false, metaKey: true }))
      expect(s.withdrawn).toEqual(['s2', 's1'])
      // nothing is left: the key does nothing, and the shared history is not asked
      expect(await s.key(press('z'))).toBe(true)
      expect(s.withdrawn).toHaveLength(2)

      await s.key(press('Z', { shiftKey: true }))
      await s.key(press('y'))
      await s.key(press('y'))
      expect(texts(s)).toEqual([' one', ' two', ' one', ' two'])
      expect(new Set(s.calls.map(({ key }) => key)).size).toBe(4)
      await s.key(press('z'))
      expect(s.withdrawn).toEqual(['s2', 's1', 's4'])
      await s.write(' three')
      await s.key(press('y'))
      expect(texts(s)).toEqual([' one', ' two', ' one', ' two', ' three'])
    })

    test('what is not sent yet goes without a request, and comes back with Redo', async () => {
      const s = started(() => Promise.resolve({ id: 'a' }))
      s.plugin.props.handleTextInput(s.view, s.p, s.p, ' typed')
      await s.key(press('z'))
      expect(draftsOf(s.view.state)).toEqual([])
      s.timers.run(DRAFT_SEND_MS)
      expect(s.calls).toEqual([])
      await s.key(press('y'))
      expect(texts(s)).toEqual([' typed'])
      await s.key(press('z'))
      expect(s.withdrawn).toEqual(['a'])
    })

    test('on its way to the server: it is taken back as soon as the server has it; refused or lost there, it does not come back', async () => {
      let answer: { resolve(value: { id: string }): void; reject(error: unknown): void } | undefined
      const s = started(() => new Promise((resolve, reject) => (answer = { resolve, reject })))
      await s.write(' slow')
      await s.key(press('z'))
      expect(draftsOf(s.view.state)).toEqual([])
      expect(s.withdrawn).toEqual([])
      answer!.resolve({ id: 'slow' })
      await settle()
      expect(s.withdrawn).toEqual(['slow'])
      expect(draftsOf(s.view.state)).toEqual([])
      await s.write(' lost')
      await s.key(press('z'))
      answer!.reject(new Error('offline'))
      await settle()
      expect(draftsOf(s.view.state)).toEqual([])
    })

    test('the menu of the browser and the gesture of a phone do what the keys do', async () => {
      let made = 0
      const s = started(() => Promise.resolve({ id: `m${++made}` }))
      await s.write(' one')
      const prevented: string[] = []
      const ask = (inputType: string) => s.plugin.props.handleDOMEvents.beforeinput(s.view, { inputType, target: null, preventDefault: () => void prevented.push(inputType) })
      expect(ask('historyUndo')).toBe(true)
      expect(s.withdrawn).toEqual(['m1'])
      expect(ask('historyRedo')).toBe(true)
      // once the one before it is done
      await settle()
      expect(texts(s)).toEqual([' one', ' one'])
      expect(ask('insertText')).toBe(false)
      expect(prevented).toEqual(['historyUndo', 'historyRedo'])
    })

    test('one taken back in the panel meanwhile is passed over', async () => {
      let made = 0
      const s = started(() => Promise.resolve({ id: `p${++made}` }))
      await s.write(' one')
      s.timers.run(SENT_DRAFT_MS)
      await s.write(' two')
      decidesHere(['p2'])
      await s.key(press('z'))
      expect(s.withdrawn).toEqual(['p1'])
    })

    test('one that somebody decided stays, and that is said; without an answer Undo can be pressed again', async () => {
      const s = started(() => Promise.resolve({ id: 'x' }))
      await s.write(' decided')
      s.answers.withdraw = () => Promise.reject(new PlatformApiError({ status: 409, code: 'already_decided', message: 'x' } as never))
      await s.key(press('z'))
      expect(s.refused).toEqual(['specs.suggestions.errors.alreadyDecided'])
      expect(isMine('x')).toBe(false)
      await s.key(press('y'))
      await s.key(press('z'))
      expect(texts(s)).toEqual([' decided'])
      s.timers.run(SENT_DRAFT_MS)
      await s.write(' again')
      s.answers.withdraw = () => Promise.reject(new Error('offline'))
      await s.key(press('z'))
      expect(s.refused.at(-1)).toBe('specs.suggestions.errors.notApplied')
      s.answers.withdraw = () => Promise.resolve()
      await s.key(press('z'))
      expect(s.withdrawn).toEqual(['x', 'x', 'x'])
    })
  })

  test('Enter is a line break in a paragraph; paste is text; a drop and formatting are refused; Escape drops the draft', () => {
    const { view, plugin, refused } = setup(async () => ({ id: 'x' }))
    const doc = view.state.doc
    const p = at(doc, ' of inactivity')
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, p)))
    const key = (k: string) => plugin.props.handleKeyDown(view, { key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })
    expect(key('Enter')).toBe(true)
    expect(draftsOf(view.state)).toMatchObject([{ text: '\n' }])
    const clipboard = (data: Record<string, string>) => ({ clipboardData: { getData: (type: string) => data[type] ?? '' } })
    expect(plugin.props.handlePaste(view, clipboard({ 'text/plain': 'one\r\ntwo' }), Slice.empty)).toBe(true)
    expect(draftsOf(view.state)).toMatchObject([{ text: '\none\ntwo' }])
    expect(key('Escape')).toBe(true)
    // a page is what the editor read of it, not the plain text beside it, which can hold what the program hides
    const table = new Slice(schema.nodeFromJSON(parseSpecMarkdown('| Field | Rule |\n| --- | --- |\n| Amount | more than 0 |\n', KIND).doc).content, 0, 0)
    expect(plugin.props.handlePaste(view, clipboard({ 'text/plain': 'Field\tSalary\tRule\nAmount\t90000\tmore than 0', 'text/html': '<table>' }), table)).toBe(true)
    expect(draftsOf(view.state)).toMatchObject([{ text: 'Field | Rule\nAmount | more than 0' }])
    expect(refused.splice(0)).toEqual(['pasted'])
    expect(key('Escape')).toBe(true)
    expect(draftsOf(view.state)).toEqual([])
    expect(key('a')).toBe(false)
    expect(plugin.props.handleDrop()).toBe(true)
    view.dispatch(view.state.tr.addMark(p - 3, p, schema.marks[N.bold]!.create()))
    expect(refused).toEqual(['drop', 'formatting'])
    expect(view.state.doc.eq(doc)).toBe(true)
    // in a heading, Enter is refused
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, 3)))
    expect(key('Enter')).toBe(true)
    expect(refused).toEqual(['drop', 'formatting', 'structure'])
    // a block that a command puts in is refused aloud too, words are not (the browser's own typing is drafted)
    view.dispatch(view.state.tr.insert(doc.content.size, schema.nodes[N.paragraph]!.create(null, schema.text('new'))))
    expect(refused).toEqual(['drop', 'formatting', 'structure', 'structure'])
    view.dispatch(view.state.tr.insertText('word', p))
    expect(refused).toHaveLength(4)
    expect(view.state.doc.eq(doc)).toBe(true)
  })

  test('nothing is drafted in a code block, or over one: the server would refuse it, and Retry with it', () => {
    const { view, plugin, refused, calls, timers } = setup(async () => ({ id: 'x' }))
    const inCode = at(view.state.doc, 'minutes = 15')
    expect(plugin.props.handleTextInput(view, inCode, inCode, 'x')).toBe(true)
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, at(view.state.doc, ' of inactivity'), inCode)))
    expect(plugin.props.handleKeyDown(view, { key: 'Delete', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBe(true)
    timers.run()
    expect({ refused, drafts: draftsOf(view.state), calls }).toEqual({ refused: ['code', 'code'], drafts: [], calls: [] })
  })

  // #1116: "Code blocks can't be changed by a suggestion." in a document that has none
  test('with everything chosen, a deletion is about the text from the first letter to the last', async () => {
    const { view, plugin, refused, calls, timers } = setup(async () => ({ id: 'x' }), null, '# Plan\n\nOne line here.\n\nThe last line.\n')
    view.state = view.state.apply(view.state.tr.setSelection(new AllSelection(view.state.doc)))
    expect(plugin.props.handleKeyDown(view, { key: 'Delete', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toBe(true)
    timers.run()
    await settle()
    const range = `${at(view.state.doc, 'Plan')}-${at(view.state.doc, 'The last line.', true)}`
    expect({ refused, bodies: calls.map((c) => c.body) }).toEqual({ refused: [], bodies: [{ kind: 'delete', anchor: { quote: { exact: range } }, typed: true }] })
  })

  test('an input method’s text is taken when it is done', () => {
    const { view, plugin } = setup(async () => ({ id: 'x' }))
    const p = at(view.state.doc, ' of inactivity')
    view.composing = true
    expect(plugin.props.handleTextInput(view, p, p, 'こ')).toBe(true)
    expect(draftsOf(view.state)).toEqual([])
    view.composing = false
    expect(plugin.props.handleTextInput(view, p, p, 'こんにちは')).toBe(true)
    expect(draftsOf(view.state)).toMatchObject([{ text: 'こんにちは' }])
  })

  test('a text over 64 KB is refused before it is sent; turning Suggesting off sends what was being typed', async () => {
    const { view, plugin, calls, off, timers } = setup(async () => ({ id: 'x' }))
    const p = at(view.state.doc, ' of inactivity')
    plugin.props.handleTextInput(view, p, p, 'x'.repeat(64 * 1024 + 1))
    timers.run()
    expect(calls).toEqual([])
    expect(draftsOf(view.state)).toMatchObject([{ status: 'refused', reason: 'specs.suggestions.errors.tooLong' }])
    const q = at(view.state.doc, 'session')
    plugin.props.handleTextInput(view, q, q, 'y')
    off()
    await settle()
    expect(calls.map((c) => c.body.text)).toEqual(['y'])
  })
})
