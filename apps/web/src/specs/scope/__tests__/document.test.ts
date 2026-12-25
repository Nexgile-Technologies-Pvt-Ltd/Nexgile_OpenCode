/**
 * SCP-11 in an open document: one store for the marks, the checks and the task lines, read once and kept up to date while
 * one of them is there; the marks say the importance and the effort and follow the text; the checks run again when other
 * requirements are "not now".
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { DocumentScope, ScopeRequirement } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { DEFAULT_SCOPE_SETTINGS } from '@nexgile/spec-model/scope'
import { flagsStore } from '../../../shell/flags'
import { en } from '../../__tests__/fixtures'
import { A, B, places, stateOf, text } from '../../sources/__tests__/fixtures'
import { markElement, sourceMarksPlugin } from '../../sources/source-marks'
import type { SourcesEditor } from '../../sources/useRequirementSources'
import { createDocumentScope, documentScopeFor, followNotNow, requirementGroups, resetDocumentScope, type DocumentScopeOptions } from '../document-scope'
import { followScope, hasScopeMarks, SCOPE_LOOK, scopeMarksPlugin } from '../useDocumentScope'
import { DOCUMENT, id, requirement, SPEC } from './fixtures'

const ORG = id(100)
const PROJECT = id(101)
const TASKS = id(102)
const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms))
/** Waits until it is so, however busy the machine is. */
async function until(isSo: () => boolean): Promise<void> {
  for (let left = 400; !isSo() && left > 0; left--) await tick()
}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const answer = (items: ScopeRequirement[], over: Partial<DocumentScope> = {}): DocumentScope => ({ enabled: true, specSlug: 'refunds', settings: { ...DEFAULT_SCOPE_SETTINGS }, items, ...over })
/** `text()` has one requirement: this one. */
const FIRST = { title: 'Request a refund' }

function watched(now: { value: DocumentScope | Error }) {
  let reads = 0
  const client = {
    call: async () => {
      reads++
      if (now.value instanceof Error) throw now.value
      return now.value
    },
  } as unknown as DocumentScopeOptions['client']
  let listener: ((event: ProjectEvent) => void) | null = null
  const focus: Array<() => void> = []
  const store = createDocumentScope({
    client,
    orgId: ORG,
    documentId: DOCUMENT,
    settleMs: 1,
    onEvent: (_org, _project, l) => {
      listener = l
      return () => (listener = null)
    },
    win: { addEventListener: (_: string, l: () => void) => focus.push(l), removeEventListener: () => focus.splice(0) } as unknown as Window,
  })
  return { store, client, reads: () => reads, event: (type: string) => listener?.({ type, verb: '', documentId: DOCUMENT } as unknown as ProjectEvent), focus, listening: () => listener !== null }
}

describe('what was decided about the requirements of a document', () => {
  test('read once for all that follow it, and again after a change of the board or a stored text, until the last one goes', async () => {
    const now = { value: answer([]) as DocumentScope | Error }
    const w = watched(now)
    const stops = [w.store.follow(PROJECT), w.store.follow(PROJECT)]
    await tick()
    w.event('document.changed')
    w.event('comment.changed')
    await tick()
    // nothing is decided: a stored text says nothing new
    expect(w.reads()).toBe(1)
    now.value = answer([requirement(['1', 'must', null, null], FIRST)])
    for (let i = 0; i < 3; i++) w.event('scope.changed')
    await tick()
    expect([w.reads(), w.store.snapshot().items.length]).toEqual([2, 1])
    w.event('document.changed')
    await tick()
    w.focus[0]!()
    await tick()
    expect(w.reads()).toBe(4)
    stops[0]!()
    stops[0]!()
    expect(w.listening()).toBe(true)
    stops[1]!()
    expect([w.listening(), w.focus.length]).toEqual([false, 0])
  })

  test('a read that fails keeps what is known; while the switch is off, nothing is "not now"', async () => {
    const now = { value: answer([requirement(['1', 'not_now', null, null], FIRST)]) as DocumentScope | Error }
    const w = watched(now)
    const stop = w.store.follow(PROJECT)
    await tick()
    expect([...w.store.snapshot().notNow.ids]).toEqual(['1'])
    now.value = new TypeError('offline')
    w.event('scope.changed')
    await tick()
    expect([...w.store.snapshot().notNow.ids]).toEqual(['1'])
    now.value = answer([requirement(['1', 'not_now', null, null], FIRST)], { enabled: false })
    w.event('scope.changed')
    await tick()
    expect([w.store.snapshot().notNow.ids.size, w.store.snapshot().items.length]).toEqual([0, 0])
    stop()
  })

  test('the same answer again is no change to those who wait for one', async () => {
    const now = { value: answer([requirement(['1', 'not_now', 3, null], FIRST)]) as DocumentScope | Error }
    const w = watched(now)
    const stop = w.store.follow(PROJECT)
    await tick()
    const { notNow } = w.store.snapshot()
    now.value = answer([requirement(['1', 'not_now', 5, 'S'], FIRST)])
    w.event('scope.changed')
    await tick()
    expect(w.store.snapshot().notNow).toBe(notNow)
    expect(w.store.snapshot().items[0]!.value).toBe(5)
    stop()
  })
})

describe('for the checks', () => {
  afterEach(() => resetDocumentScope())
  const target = { orgId: ORG, projectId: PROJECT, documentId: TASKS, specId: SPEC }
  test('the requirements that are "not now", and a new run when they are other ones', async () => {
    const isOn = spyOn(flagsStore, 'isOn').mockReturnValue(true)
    try {
      let value = answer([requirement(['1', 'not_now', null, null])])
      const client = { call: async () => value } as unknown as DocumentScopeOptions['client']
      let changes = 0
      const followed = followNotNow(client, target, () => changes++)!
      expect(followed.notNow().ids.size).toBe(0)
      await tick()
      expect([changes, [...followed.notNow().ids], followed.notNow().slug]).toEqual([1, ['1'], 'refunds'])
      value = answer([requirement(['1', 'must', null, null])])
      // a second one that asks while the first is there does not read again; when both went, the next one does
      followed.stop()
      const again = followNotNow(client, target, () => changes++)!
      await tick()
      expect([changes, again.notNow().ids.size]).toEqual([2, 0])
      again.stop()
    } finally {
      isOn.mockRestore()
    }
  })
  test('nothing is asked for a document without a spec or a project, or while the switch is off', () => {
    const client = { call: () => { throw new Error('asked') } } as unknown as DocumentScopeOptions['client']
    const isOn = spyOn(flagsStore, 'isOn').mockReturnValue(true)
    try {
      expect(followNotNow(client, { ...target, specId: null }, () => {})).toBeNull()
      expect(followNotNow(client, { ...target, projectId: undefined }, () => {})).toBeNull()
      isOn.mockReturnValue(false)
      expect(followNotNow(client, target, () => {})).toBeNull()
    } finally {
      isOn.mockRestore()
    }
  })
  test('one store for one document', () => {
    const client = {} as DocumentScopeOptions['client']
    expect(documentScopeFor(client, ORG, TASKS)).toBe(documentScopeFor(client, ORG, TASKS))
    expect(documentScopeFor(client, ORG, TASKS)).not.toBe(documentScopeFor(client, ORG, DOCUMENT))
  })
})

function standIn(markdown: string) {
  let state: EditorState = stateOf(markdown, [sourceMarksPlugin(), scopeMarksPlugin()])
  const listeners = new Set<() => void>()
  let dispatched = 0
  const dispatch = (tr: Transaction) => {
    dispatched++
    state = state.apply(tr)
    if (tr.docChanged) for (const l of [...listeners]) l()
  }
  const editor = {
    get state() {
      return state
    },
    view: { dispatch },
    isDestroyed: false,
    on: (_: string, l: () => void) => listeners.add(l),
    off: (_: string, l: () => void) => listeners.delete(l),
  } as unknown as SourcesEditor
  const found = () => SCOPE_LOOK.key.getState(state)!.decorations.find()
  return { editor, dispatch, state: () => state, dispatched: () => dispatched, listeners, marks: () => found().map((d) => d.spec.sourceAnchor), labels: () => found().map((d) => String(d.spec.key).split(':').slice(3).join(':')) }
}

describe('the marks in the text', () => {
  test('say what was decided; a document without a decision is not touched', async () => {
    const now = { value: answer([]) as DocumentScope | Error }
    const w = watched(now)
    const at = standIn(text([1, A], [2, B]))
    const stop = followScope(at.editor, w.store, 'requirements', { t, report: () => undefined, open: () => undefined, debounceMs: 1 })
    const unfollow = w.store.follow(PROJECT)
    await tick()
    expect(at.dispatched()).toBe(0)
    now.value = answer([requirement(['1', 'must', 4, 'M'], FIRST)])
    w.event('scope.changed')
    await until(() => at.marks().length === 1)
    expect(at.marks()).toEqual(['1'])
    expect(at.labels()).toEqual(['Must · M: Requirement 1, Must · Value 4 · M, 3 days. Open the Scope board.'])
    now.value = answer([])
    w.event('scope.changed')
    await until(() => at.marks().length === 0)
    expect(at.marks()).toEqual([])
    stop()
    unfollow()
    expect(at.listeners.size).toBe(0)
  })

  test('a requirement whose number changed keeps its mark before the service knows', async () => {
    const w = watched({ value: answer([requirement(['2', 'not_now', null, null], { title: 'Points' })]) })
    const two = (first: string) => ['# Requirements: Refunds', '', ...['Pay', ...(first ? [first] : []), 'Points'].flatMap((title, i) => [`### Requirement ${i + 1}: ${title}`, '', '#### Acceptance Criteria', '', `1. ${A}`, ''])].join('\n')
    const unfollow = w.store.follow(PROJECT)
    await tick()
    w.store.setText(places(two('')))
    expect(requirementGroups(w.store.snapshot()).map((g) => g.anchor)).toEqual(['2'])
    w.store.setText(places(two('Refunds')))
    expect(requirementGroups(w.store.snapshot()).map((g) => g.anchor)).toEqual(['3'])
    unfollow()
  })

  test('the button shows the words, not a number', () => {
    const element = (tag: string) => ({ tag, textContent: '', attrs: {} as Record<string, string>, parts: [] as Array<{ textContent: string }>, setAttribute(k: string, v: string) { this.attrs[k] = v }, append(...parts: never[]) { this.parts.push(...parts) }, appendChild: () => undefined, addEventListener: () => undefined })
    const doc = { createElement: element, createElementNS: (_: string, tag: string) => element(tag) } as unknown as Document
    const button = markElement({ anchor: '1', pos: 1, count: 1, toCheck: 0, label: 'x', text: 'Must · M' }, () => undefined, doc, SCOPE_LOOK) as unknown as ReturnType<typeof element> & { className: string }
    expect([button.className, button.attrs['data-scope-mark'], button.parts[1]!.textContent]).toEqual(['spec-scope-mark', '1', 'Must · M'])
  })

  test('only a requirements document has them', () => {
    expect(['requirements', 'bugfix', 'feature', 'design', 'tasks'].filter(hasScopeMarks)).toEqual(['requirements'])
  })
})
