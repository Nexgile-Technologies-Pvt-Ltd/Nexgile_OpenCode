/**
 * SPC-04's Suggesting controller as SPC-03's page uses it: a writer's marks are registered with
 * `specs.suggestions.register`, a commenter's draft is created with `specs.suggestions.create` and an
 * Idempotency-Key, refusals are said through `ctx.notify`, and turning it off gives the editor back.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { ySyncPlugin } from '@tiptap/y-tiptap'
import { PlatformApiError } from '@nexgile/platform-client'
import { N, SPEC_COLLAB_FIELD, specSchema, suggestionsIn, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { createSuggestModeController, REFUSAL_KEYS, REFUSAL_KEYS_HERE, UNREGISTERED_STORAGE_PREFIX } from '../controller'
import { BLUR_MS, draftsOf, isSuggesting, suggestsRemotely } from '../suggest-remote'
import { fakeEditor, settle } from './fake-editor'

const KIND: SpecDocumentKind = 'design'
const ORG = '01a2273d-97a2-7000-9e62-0000000000b1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000b2'
const USER = '01a2273d-97a2-7000-9e62-0000000000b3'
const MD = '# Design\n\nThe session expires after 15 minutes.\n'
const messages = LOCALE_REGISTRY.en.messages as Record<string, string>

function bound() {
  const ydoc = yjsAdapter.fromMarkdown(MD, KIND)
  return EditorState.create({ schema: specSchema(KIND), doc: yjsAdapter.read(ydoc, KIND), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] })
}

/** The position of `text` in the document. */
function at(state: EditorState, text: string): number {
  let found = -1
  state.doc.descendants((node, p) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = p + node.text!.indexOf(text)
    return found < 0
  })
  return found
}

function client(mine: string[] = []) {
  const calls: Array<{ id: string; input: Record<string, unknown>; opts?: Record<string, unknown> }> = []
  return {
    calls,
    call: (async (id: string, input: Record<string, unknown>, opts?: Record<string, unknown>) => {
      calls.push({ id, input, ...(opts ? { opts } : {}) })
      if (id === 'specs.suggestions.list') return { items: mine.map((sid) => ({ id: sid, source: 'person', authorUserId: USER, updatedAt: 'x' })), nextCursor: null }
      if (id === 'specs.suggestions.create') return { id: 'created1' }
      return {}
    }) as never,
  }
}

// the page keeps one records store per document: each test opens its own document
let docs = 0
const ctx = (access: 'write' | 'read', notes: string[], documentId = DOC) => ({ orgId: ORG, documentId, kind: KIND, access, userId: USER, t: (k: string) => k, notify: (k: string) => void notes.push(k) })

describe('createSuggestModeController', () => {
  test('a writer: marks in the document, the record registered once; refusals said; off gives the editor back', async () => {
    const c = client()
    const notes: string[] = []
    const controller = createSuggestModeController({ client: c, storage: null, target: null })
    const { editor, view } = fakeEditor(bound())
    const dispatch = view.props.dispatchTransaction
    controller.enable(editor as never, ctx('write', notes))
    const pos = at(view.state, ' minutes')
    view.dispatch(view.state.tr.insertText('x', pos))
    view.dispatch(view.state.tr.insertText('y', pos + 1))
    await settle()
    const registers = c.calls.filter((x) => x.id === 'specs.suggestions.register')
    expect(registers).toHaveLength(1)
    const id = (registers[0]!.input.body as { id: string }).id
    expect(registers[0]!.input).toMatchObject({ params: { orgId: ORG, documentId: DOC }, body: { id, kind: 'insert' } })
    expect(suggestionsIn(view.state.doc).get(id)?.inserted).toBe('xy')
    view.dispatch(view.state.tr.addMark(pos, pos + 1, view.state.schema.marks[N.bold]!.create()))
    expect(notes).toEqual([REFUSAL_KEYS.formatting])
    controller.disable(editor as never)
    expect(view.props.dispatchTransaction).toBe(dispatch)
    // each sentence says what to do instead; only who has an Editing mode is sent there
    for (const key of Object.values(REFUSAL_KEYS)) expect(messages[key]).toMatch(/Switch to Editing|switch to Editing|Paste it/)
    for (const key of Object.values(REFUSAL_KEYS_HERE)) {
      expect(messages[key]).toBeString()
      expect(messages[key]).not.toContain('Editing')
    }
  })

  test('a ticked box says where one is ticked: Editing for a writer, the work item in the tasks of a spec, a comment anywhere else', () => {
    const ticked = (access: 'write' | 'read', kind: SpecDocumentKind) => {
      const ydoc = yjsAdapter.fromMarkdown('# Plan\n\n- [ ] 1. Add the timer\n', kind)
      const { editor, view } = fakeEditor(EditorState.create({ schema: specSchema(kind), doc: yjsAdapter.read(ydoc, kind), plugins: [ySyncPlugin(ydoc.getXmlFragment(SPEC_COLLAB_FIELD))] }))
      const notes: string[] = []
      createSuggestModeController({ client: client(), storage: null, target: null }).enable(editor as never, { ...ctx(access, notes, `01a2273d-97a2-7000-9e62-0000000000d${++docs}`), kind })
      let box = -1
      view.state.doc.descendants((node, p) => void (node.type.name === N.specTaskItem && (box = p)))
      const doc = view.state.doc
      view.dispatch(view.state.tr.setNodeMarkup(box, null, { ...doc.nodeAt(box)!.attrs, state: 'x' }))
      expect(view.state.doc.eq(doc)).toBe(true)
      return notes
    }
    expect(ticked('write', 'tasks')).toEqual([REFUSAL_KEYS.tick])
    expect(ticked('read', 'tasks')).toEqual([REFUSAL_KEYS_HERE.tickTask])
    expect(ticked('read', 'design')).toEqual([REFUSAL_KEYS_HERE.tick])
  })

  test('a writer’s earlier pending insertion is theirs to remove', async () => {
    const c = client(['earlier'])
    const controller = createSuggestModeController({ client: c, storage: null, target: null })
    const state = bound()
    const pos = at(state, ' minutes')
    const tr = state.tr.insertText('old', pos).addMark(pos, pos + 3, state.schema.marks[N.suggestionInsert]!.create({ suggestionId: 'earlier' }))
    const { editor, view } = fakeEditor(state.apply(tr))
    controller.enable(editor as never, ctx('write', [], `01a2273d-97a2-7000-9e62-0000000000c${++docs}`))
    await settle()
    // and to correct: no second one is registered
    view.dispatch(view.state.tr.insertText('l', pos + 1))
    expect(suggestionsIn(view.state.doc).get('earlier')).toMatchObject({ inserted: 'olld' })
    expect(c.calls.filter((call) => call.id === 'specs.suggestions.register')).toEqual([])
    view.dispatch(view.state.tr.delete(pos, pos + 4))
    expect(suggestionsIn(view.state.doc).size).toBe(0)
    expect(view.state.doc.textContent).toBe(state.doc.textContent)
  })

  test('a commenter: drafts, created through the API with an Idempotency-Key; nothing in the shared document', async () => {
    const c = client()
    const controller = createSuggestModeController({ client: c, storage: null, target: null })
    const { editor, view } = fakeEditor(bound())
    const notes: string[] = []
    controller.enable(editor as never, ctx('read', notes))
    const doc = view.state.doc
    let from = -1
    doc.descendants((node, p) => {
      if (from < 0 && node.isText && node.text!.includes('15 minutes')) from = p + node.text!.indexOf('15 minutes')
      return from < 0
    })
    view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(doc, from, from + 10)))
    const plugin = view.state.plugins.find((p) => (p as unknown as { key: string }).key.startsWith('specSuggestRemote'))!
    ;(plugin.props as { handleTextInput: (...a: unknown[]) => boolean }).handleTextInput(view, from, from + 10, '30 minutes')
    ;(plugin.props as { handleDOMEvents: { blur: (v: unknown) => boolean } }).handleDOMEvents.blur(view)
    await Bun.sleep(BLUR_MS + 10)
    await settle()
    // there is no Editing mode to send this person to
    view.dispatch(view.state.tr.addMark(from, from + 2, view.state.schema.marks[N.bold]!.create()))
    expect(notes).toEqual([REFUSAL_KEYS_HERE.formatting])
    const create = c.calls.find((x) => x.id === 'specs.suggestions.create')!
    expect(create.input).toMatchObject({ params: { orgId: ORG, documentId: DOC }, body: { kind: 'replace', text: '30 minutes', anchor: { quote: { exact: '15 minutes' } } } })
    expect(typeof (create.opts as { idempotencyKey?: string }).idempotencyKey).toBe('string')
    expect(view.state.doc.eq(doc)).toBe(true)
    expect(draftsOf(view.state)).toMatchObject([{ status: 'sent', id: 'created1' }])
    controller.disable(editor as never)
    expect(draftsOf(view.state)).toEqual([])
  })

  test('a commenter’s suggestion from before the page was opened is theirs to correct; somebody else’s is not', async () => {
    const waiting = (id: string) => {
      const state = bound()
      const pos = at(state, ' minutes')
      return { pos, state: state.apply(state.tr.insertText('old', pos).addMark(pos, pos + 3, state.schema.marks[N.suggestionInsert]!.create({ suggestionId: id }))) }
    }
    for (const [id, isTheirs] of [['earlier', true], ['another', false]] as const) {
      const c = client(['earlier'])
      const controller = createSuggestModeController({ client: c, storage: null, target: null })
      const { pos, state } = waiting(id)
      const { editor, view } = fakeEditor(state)
      controller.enable(editor as never, ctx('read', [], `01a2273d-97a2-7000-9e62-0000000000e${++docs}`))
      await settle()
      const plugin = view.state.plugins.find((p) => (p as unknown as { key: string }).key.startsWith('specSuggestRemote'))!
      ;(plugin.props as { handleTextInput: (...a: unknown[]) => boolean }).handleTextInput(view, pos + 1, pos + 1, 'l')
      ;(plugin.props as { handleDOMEvents: { blur: (v: unknown) => boolean } }).handleDOMEvents.blur(view)
      await Bun.sleep(BLUR_MS + 10)
      await settle()
      expect(c.calls.find((call) => call.id === 'specs.suggestions.create')!.input).toMatchObject({ body: { kind: 'insert', text: 'l', typed: true } })
      // the page waits for its words to change when it is theirs, and for a new one when it is not
      expect(draftsOf(view.state)[0]!.request!.expects!.changed).toEqual(isTheirs ? [{ id: 'earlier', before: { inserted: 'old', deleted: '' }, after: { inserted: 'olld', deleted: '' } }] : [])
      controller.disable(editor as never)
    }
  })

  test('a commenter whose words wait for the connection: off and on again keeps them, and a second plugin is not made', async () => {
    const call = (async (id: string) => {
      if (id === 'specs.suggestions.create') throw new PlatformApiError({ status: 0, code: 'network', message: 'x' })
      return { items: [], nextCursor: null }
    }) as never
    const controller = createSuggestModeController({ client: { call }, storage: null, target: null })
    const { editor, view, plugins } = fakeEditor(bound())
    controller.enable(editor as never, ctx('read', []))
    const plugin = plugins()[0]!
    ;(plugin.props as { handleTextInput: (...a: unknown[]) => boolean }).handleTextInput(view, 3, 3, ' and log it')
    controller.disable(editor as never)
    await settle()
    expect(draftsOf(view.state)).toMatchObject([{ status: 'refused', text: ' and log it' }])
    controller.enable(editor as never, ctx('read', []))
    expect(plugins().filter((p) => p !== plugin && (p as unknown as { key: string }).key.startsWith('specSuggest'))).toEqual([])
    expect(plugins()).toContain(plugin)
    expect(draftsOf(view.state)).toHaveLength(1)
    // given the right to write, the person writes marks; the words that wait are still there
    controller.enable(editor as never, ctx('write', []))
    expect(isSuggesting(view.state)).toBe(true)
    expect(suggestsRemotely(view.state)).toBe(false)
    expect(draftsOf(view.state)).toMatchObject([{ text: ' and log it' }])
    controller.disable(editor as never)
    expect(isSuggesting(view.state)).toBe(false)
  })

  test('a commenter who may write from now on: the words that are on their way stay, and what is typed goes into the document', async () => {
    const c = client()
    const controller = createSuggestModeController({ client: c, storage: null, target: null })
    const { editor, view } = fakeEditor(bound())
    controller.enable(editor as never, ctx('read', []))
    const from = at(view.state, ' minutes')
    const plugin = view.state.plugins.find((p) => (p as unknown as { key: string }).key.startsWith('specSuggestRemote'))!
    const type = (text: string) => (plugin.props as { handleTextInput: (...a: unknown[]) => boolean }).handleTextInput(view, from, from, text)
    expect(type('0')).toBe(true)
    controller.disable(editor as never)
    controller.enable(editor as never, ctx('write', [], `01a2273d-97a2-7000-9e62-0000000000c${++docs}`))
    expect(draftsOf(view.state)).toMatchObject([{ text: '0', status: 'sending' }])
    expect(type('x')).toBe(false)
    view.dispatch(view.state.tr.insertText('about ', at(view.state, '15 minutes')))
    expect(view.state.doc.textContent).toContain('after about 15 minutes')
    await settle()
    expect(draftsOf(view.state)).toMatchObject([{ text: '0', status: 'sent', from: from + 6 }])
  })

  test('a writer’s unregistered ids wait in storage per person and document', async () => {
    const items = new Map<string, string>()
    const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
    let offline = true
    const failing = {
      call: (async (id: string) => {
        if (id === 'specs.suggestions.register' && offline) throw Object.assign(new Error('x'), { status: 0, code: 'network' })
        return { items: [], nextCursor: null }
      }) as never,
    }
    const controller = createSuggestModeController({ client: failing, storage, target: null })
    const { editor, view } = fakeEditor(bound())
    controller.enable(editor as never, ctx('write', []))
    view.dispatch(view.state.tr.insertText('x', 5))
    await settle()
    const stored = items.get(`${UNREGISTERED_STORAGE_PREFIX}${USER}.${DOC}`)
    expect(JSON.parse(stored!)).toHaveLength(1)
    // The registrar retries for the page's life: back online, its next retry empties the queue and it stops, so it
    // does not go on failing through the test files that run after this one
    offline = false
    controller.disable(editor as never)
  })
})
