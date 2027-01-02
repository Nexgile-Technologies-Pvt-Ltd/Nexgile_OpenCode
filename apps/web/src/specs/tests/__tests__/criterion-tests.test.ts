/**
 * TST-1.3 in the editor: each acceptance criterion's count of Active test cases. The plugin on an `EditorState` (the
 * counts after the criteria the checks placed, mapped through later edits, a late or stale placement, "No test"), the
 * criteria placed by the checks' own run on a stand-in editor (and taken away when the checks fail), the element of a
 * count (its words, its link, a click through the shell's router) and the counts' reading (the route, a refresh after
 * a test case event, a refusal that shows none, a failed read that keeps them, an answer that comes back late). No DOM
 * test library: the element is built on a stand-in document.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Plugin, type PluginKey, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { runSpecChecks } from '@nexgile/spec-model/checks'
import { en } from '../../__tests__/fixtures'
import { placeLines } from '../../checks/placement'
import { startSpecChecks } from '../../checks/runner'
import { checksStore } from '../../checks/store'
import { createChecksClient, type ChecksReply, type ChecksRequest, type ChecksWorkerLike } from '../../checks/worker-client'
import { CRITERION_HISTORY_EDITS, clearCriterionAnchors, countElement, criterionTestsKey, criterionTestsPlugin, setCriterionAnchors, setCriterionCounts, type CriterionAnchor, type CriterionCounts } from '../criterion-tests'
import { COUNT_CHANGING_VERBS, criterionCountsOf, criterionTestsPath, refusesCounts, startCriterionTests } from '../useCriterionTests'

const schema = specSchema('requirements')
const navigated: string[] = []
const plugin = () => criterionTestsPlugin((path) => navigated.push(path))
const stateOf = (markdown: string, plugins: Plugin[] = [plugin()]) => EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc), plugins })
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const DOC = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'Pay for a cart.',
  '',
  '### Requirement 1: Cart',
  '',
  '**User Story:** As a buyer, I want a cart, so that I pay once.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the buyer adds an item THEN THE system SHALL show it in the cart',
  '2. WHEN the cart is empty THEN THE system SHALL hide Pay',
  '',
  '### Requirement 2: Pay',
  '',
  '**User Story:** As a buyer, I want to pay by card, so that I get the goods.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the buyer pays THEN THE system SHALL charge the card',
  '2. WHEN the card is refused THEN THE system SHALL say why',
  '3. WHEN the payment succeeds THEN THE system SHALL send a receipt 🧾 (领收据)',
  '',
].join('\n')

/** The criteria of `state` as the checks find and place them. */
function anchorsOf(state: EditorState): CriterionAnchor[] {
  const serialized = serializeSpecDocWithLines(state.doc)
  const criteria = runSpecChecks([{ kind: 'requirements', markdown: serialized.markdown }]).traceability!.criteria
  const places = placeLines(criteria.map((c) => c.line), { doc: state.doc, ...serialized })
  return criteria.flatMap((c, i) => (places[i] ? [{ id: c.id, pos: places[i]!.to }] : []))
}

const ORG = 'acme'
const KEY = 'SHOP'
const counts = (map: Record<string, number>): CriterionCounts => criterionCountsOf({ specSlug: 'cart', counts: Object.entries(map).map(([criterionId, active]) => ({ criterionId, active, changed: 0 })) }, { orgSlug: ORG, projectKey: KEY }, t)

/** Each widget: the criterion it follows, the text of its line before it, and its count (from its key). */
function shown(state: EditorState): Array<[string, string, number]> {
  const set = criterionTestsKey.getState(state)!.decorations
  return set.find().map((d) => {
    const id = (d.spec as { criterionId: string }).criterionId
    const $pos = state.doc.resolve(d.from)
    const before = $pos.parent.textBetween(0, $pos.parentOffset)
    const count = Number(/:(\d+):/.exec((d.spec as { key: string }).key)![1])
    return [id, before.slice(-12), count]
  })
}

const apply = (state: EditorState, make: (tr: Transaction) => Transaction) => state.apply(make(state.tr))

describe('the counts in the document', () => {
  test('after each criterion: its count of Active cases, "No test" for one none checks; nothing before the counts or the places', () => {
    let state = stateOf(DOC)
    const anchors = anchorsOf(state)
    expect(anchors.map((a) => a.id)).toEqual(['1.1', '1.2', '2.1', '2.2', '2.3'])
    // the end of each criterion's own text
    expect(anchors.map((a) => [state.doc.resolve(a.pos).parentOffset === state.doc.resolve(a.pos).parent.content.size, state.doc.resolve(a.pos).parent.textContent.slice(-8)])).toEqual([
      [true, 'the cart'],
      [true, 'hide Pay'],
      [true, 'the card'],
      [true, 'say why'.padStart(8, ' ')],
      [true, '🧾 (领收据)'.slice(-8)],
    ])
    state = apply(state, (tr) => setCriterionAnchors(tr, anchors, state.doc))
    expect(shown(state)).toEqual([])
    state = apply(state, (tr) => setCriterionCounts(tr, counts({ '2.3': 1, '1.1': 2, '9.9': 4 })))
    expect(shown(state)).toEqual([
      ['1.1', ' in the cart', 2],
      ['1.2', 'ALL hide Pay', 0],
      ['2.1', 'rge the card', 0],
      ['2.2', 'HALL say why', 0],
      ['2.3', 'ipt 🧾 (领收据)', 1],
    ])
    // counts taken away (the kill switch off): none
    state = apply(state, (tr) => setCriterionCounts(tr, null))
    expect(shown(state)).toEqual([])
  })

  test('typing at the end of a criterion keeps its count after the new words; a deleted criterion loses its count', () => {
    let state = stateOf(DOC)
    const anchors = anchorsOf(state)
    state = apply(state, (tr) => setCriterionAnchors(tr, anchors, state.doc))
    state = apply(state, (tr) => setCriterionCounts(tr, counts({ '2.2': 3 })))
    const end = anchors.find((a) => a.id === '2.2')!.pos
    state = apply(state, (tr) => tr.insertText(' clearly', end))
    expect(shown(state).find(([id]) => id === '2.2')).toEqual(['2.2', 'why clearly'.padStart(12, ' '), 3])
    // the line of 1.2 deleted with its item: its count goes, the others stay
    const at = anchors.find((a) => a.id === '1.2')!.pos
    const $at = state.doc.resolve(at)
    state = apply(state, (tr) => tr.delete($at.before($at.depth - 1), $at.after($at.depth - 1)))
    expect(shown(state).map(([id]) => id)).toEqual(['1.1', '2.1', '2.2', '2.3'])
  })

  test('places found on an older document are mapped onto the new one; older than the edits remembered, they are dropped', () => {
    let state = stateOf(DOC)
    const before = state.doc
    const anchors = anchorsOf(state)
    state = apply(state, (tr) => setCriterionCounts(tr, counts({ '1.1': 1 })))
    // two words typed at the start while the run was busy
    state = apply(state, (tr) => tr.insertText('Shop ', 1))
    state = apply(state, (tr) => setCriterionAnchors(tr, anchors, before))
    expect(shown(state)[0]).toEqual(['1.1', ' in the cart', 1])
    // a run of a document more than CRITERION_HISTORY_EDITS edits ago: ignored, what is shown stays
    const old = state.doc
    const oldAnchors = anchorsOf(state)
    for (let i = 0; i < CRITERION_HISTORY_EDITS + 1; i++) state = apply(state, (tr) => tr.insertText('x', 1))
    const kept = shown(state)
    state = apply(state, (tr) => setCriterionAnchors(tr, oldAnchors.slice(0, 1), old))
    expect(shown(state)).toEqual(kept)
    expect(kept).toHaveLength(5)
    // the checks unavailable: the places go
    state = apply(state, clearCriterionAnchors)
    expect(shown(state)).toEqual([])
  })
})

describe('the element of a count', () => {
  /** A stand-in document: elements that keep what is set on them and their listeners. */
  function standInDocument() {
    const made: Array<Record<string, unknown> & { attrs: Record<string, string>; listeners: Record<string, (e: unknown) => void> }> = []
    const doc = {
      createElement(tag: string) {
        const el = {
          tagName: tag.toUpperCase(),
          attrs: {} as Record<string, string>,
          listeners: {} as Record<string, (e: unknown) => void>,
          setAttribute(name: string, value: string) {
            el.attrs[name] = value
          },
          addEventListener(name: string, listener: (e: unknown) => void) {
            el.listeners[name] = listener
          },
        } as Record<string, unknown> & { attrs: Record<string, string>; listeners: Record<string, (e: unknown) => void> }
        made.push(el)
        return el
      },
    }
    return { doc: doc as unknown as Document, made }
  }
  const click = (over: Record<string, unknown> = {}) => {
    const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, prevented: false, preventDefault() { event.prevented = true }, ...over }
    return event
  }

  test('"1 test" is a link to the cases of that criterion, named for screen readers; a click goes through the router, a Ctrl+click opens a tab', () => {
    const { doc } = standInDocument()
    const paths: string[] = []
    const el = countElement('2.3', 1, counts({ '2.3': 1 }), (p) => paths.push(p), doc) as unknown as { tagName: string; textContent: string; href: string; contentEditable: string; className: string; attrs: Record<string, string>; listeners: Record<string, (e: unknown) => void> }
    expect(el.tagName).toBe('A')
    expect(el.textContent).toBe('1 test')
    expect(el.href).toBe('/o/acme/specs/SHOP/tests?criterion=cart%3A2.3')
    expect(el.contentEditable).toBe('false')
    expect(el.attrs).toEqual({ 'data-criterion-tests': '2.3', 'data-count': '1', 'aria-label': '1 test checks criterion 2.3' })
    expect(el.className).toBe('spec-criterion-tests spec-criterion-tests-some')
    const down = click()
    el.listeners.mousedown!(down)
    expect(down.prevented).toBe(true)
    const plain = click()
    el.listeners.click!(plain)
    expect([plain.prevented, paths]).toEqual([true, ['/o/acme/specs/SHOP/tests?criterion=cart%3A2.3']])
    for (const over of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const other = click(over)
      el.listeners.click!(other)
      expect(other.prevented).toBe(false)
    }
    expect(paths).toHaveLength(1)
  })

  test('"2 tests", and "No test" is text, not a link', () => {
    const { doc } = standInDocument()
    const two = countElement('1.1', 2, counts({ '1.1': 2 }), () => {}, doc) as unknown as { textContent: string; attrs: Record<string, string> }
    expect([two.textContent, two.attrs['aria-label']]).toEqual(['2 tests', '2 tests check criterion 1.1'])
    // a voice command uses the words on the screen, so the name begins with them (label-content-name-mismatch)
    expect(two.attrs['aria-label']!.startsWith(two.textContent!)).toBe(true)
    const none = countElement('1.2', 0, counts({}), () => {}, doc) as unknown as { tagName: string; textContent: string; href?: string; className: string; attrs: Record<string, string>; listeners: Record<string, unknown> }
    expect([none.tagName, none.textContent, none.href, none.className]).toEqual(['SPAN', 'No test', undefined, 'spec-criterion-tests spec-criterion-tests-none'])
    expect(none.attrs['aria-label']).toBe('No test checks criterion 1.2')
    expect(none.listeners).toEqual({})
  })

  test('the link of a criterion id or spec slug with other characters is encoded', () => {
    expect(criterionTestsPath('acme', 'SHOP', 'pay-by-card', 'E1')).toBe('/o/acme/specs/SHOP/tests?criterion=pay-by-card%3AE1')
    expect(criterionTestsPath('a b', 'K&1', 'x', '1.2')).toBe('/o/a%20b/specs/K%261/tests?criterion=x%3A1.2')
  })
})

/** A stand-in for TipTap's editor, as the checks' tests have it. */
function standIn(markdown: string, plugins: Plugin[] = [plugin()]) {
  let state = stateOf(markdown, plugins)
  const handlers = new Map<string, Set<() => void>>()
  return {
    get state() {
      return state
    },
    isDestroyed: false,
    view: {
      dispatch(tr: Transaction) {
        state = state.apply(tr)
        if (tr.docChanged) for (const h of handlers.get('update') ?? []) h()
      },
      focus() {},
    },
    on(event: string, handler: () => void) {
      if (!handlers.has(event)) handlers.set(event, new Set())
      handlers.get(event)!.add(handler)
    },
    off(event: string, handler: () => void) {
      handlers.get(event)?.delete(handler)
    },
    registerPlugin(p: Plugin) {
      state = state.reconfigure({ plugins: [...state.plugins, p] })
    },
    unregisterPlugin(key: PluginKey) {
      state = state.reconfigure({ plugins: state.plugins.filter((p) => (p as unknown as { key: string }).key !== (key as unknown as { key: string }).key) })
    },
  }
}

function fakeWorker(fault: () => boolean = () => false) {
  return () => {
    const worker: ChecksWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(request: ChecksRequest) {
        queueMicrotask(() => {
          const reply: ChecksReply = fault() ? { id: request.id, ok: false, error: 'TypeError' } : { id: request.id, ok: true, result: runSpecChecks(request.files, request.options) }
          worker.onmessage?.({ data: reply })
        })
      },
      terminate() {},
    }
    return worker
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check: () => boolean, ms = 2000) {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > ms) throw new Error('timed out')
    await wait(5)
  }
}

describe('the criteria placed by the checks', () => {
  let stop: (() => void) | null = null
  afterEach(() => {
    stop?.()
    stop = null
  })

  test('each run places the open document\'s criteria; a new criterion typed gets its place (a number used twice: both lines); failing checks take them away', async () => {
    const editor = standIn(DOC)
    let fault = false
    const client = createChecksClient({ createWorker: fakeWorker(() => fault), fault: () => fault })
    const DOCUMENT_ID = '00000000-0000-4000-8000-00000000c7e1'
    stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client, api: null, t, report: () => {}, debounceMs: 10 })
    editor.view.dispatch(setCriterionCounts(editor.state.tr, counts({ '2.3': 1 })))
    await until(() => criterionTestsKey.getState(editor.state)!.anchors.length === 5)
    expect(shown(editor.state).map(([id, , n]) => [id, n])).toEqual([['1.1', 0], ['1.2', 0], ['2.1', 0], ['2.2', 0], ['2.3', 1]])
    // a new criterion of requirement 2, typed as a new item after 2.3
    const last = criterionTestsKey.getState(editor.state)!.anchors.at(-1)!.pos
    editor.view.dispatch(editor.state.tr.split(last, 2))
    editor.view.dispatch(editor.state.tr.insertText('WHEN the receipt fails THEN THE system SHALL retry', last + 4))
    await until(() => criterionTestsKey.getState(editor.state)!.anchors.length === 6)
    // the new item kept the number of the one it was split from ("3."): two criteria 2.3, each with 2.3's count
    expect(shown(editor.state).slice(-2)).toEqual([['2.3', 'ipt 🧾 (领收据)', 1], ['2.3', ' SHALL retry', 1]])
    // the checks fail: no places, so no counts, never on a wrong line
    fault = true
    editor.view.dispatch(editor.state.tr.insertText('!', 2))
    await until(() => checksStore.get(DOCUMENT_ID).status === 'unavailable')
    expect(criterionTestsKey.getState(editor.state)!.anchors).toEqual([])
    expect(shown(editor.state)).toEqual([])
  })

  test('an editor without the plugin (a design document) is left alone', async () => {
    const editor = standIn(DOC, [])
    const client = createChecksClient({ createWorker: fakeWorker() })
    const DOCUMENT_ID = '00000000-0000-4000-8000-00000000c7e2'
    stop = startSpecChecks(editor as never, { orgId: 'o', specId: null, documentId: DOCUMENT_ID, kind: 'requirements' }, { client, api: null, t, report: () => {}, debounceMs: 10 })
    await until(() => checksStore.get(DOCUMENT_ID).status === 'ready')
    expect(criterionTestsKey.getState(editor.state)).toBeUndefined()
  })
})

describe('reading the counts', () => {
  const TARGET = { orgId: 'o1', projectId: 'p1', specId: 's1', orgSlug: ORG, projectKey: KEY }
  type Answer = { specId: string; specSlug: string; counts: Array<{ criterionId: string; active: number; changed: number }> }
  const answer = (c: Record<string, number>, specSlug = 'cart'): Answer => ({ specId: 's1', specSlug, counts: Object.entries(c).map(([criterionId, active]) => ({ criterionId, active, changed: 0 })) })
  const refusal = (status: number, code: string) => Object.assign(new Error(code), { status, code })

  function setUp(replies: Array<() => Promise<Answer>>) {
    const editor = standIn(DOC)
    editor.view.dispatch(setCriterionAnchors(editor.state.tr, anchorsOf(editor.state), editor.state.doc))
    const calls: unknown[] = []
    let listener: ((event: { verb: string }) => void) | null = null
    let unsubscribed = false
    const focus: Array<() => void> = []
    const api = {
      call: (id: string, input: unknown) => {
        calls.push([id, input])
        const next = replies.shift()
        return next ? next() : new Promise<never>(() => {})
      },
    }
    const stop = startCriterionTests(editor as never, TARGET, {
      api: api as never,
      t,
      settleMs: 5,
      onEvent: (_o, _p, l) => {
        listener = l
        return () => {
          unsubscribed = true
        }
      },
      win: { addEventListener: (_n: string, l: () => void) => focus.push(l), removeEventListener: () => focus.splice(0) } as never,
    })
    const countsNow = () => shown(editor.state).map(([id, , n]) => `${id}:${n}`).join(' ')
    return { editor, calls, stop, emit: (verb: string) => listener!({ verb }), focus: () => focus.forEach((l) => l()), countsNow, unsubscribed: () => unsubscribed }
  }

  test('read when the document opens, from the route of the spec; again after a test case changes, once for several events; not for a comment', async () => {
    const s = setUp([async () => answer({ '2.3': 1 }), async () => answer({ '2.3': 2, '1.1': 1 })])
    await until(() => s.countsNow() !== '')
    expect(s.calls).toEqual([['specs.testCases.criteria', { params: { orgId: 'o1', projectId: 'p1' }, query: { specId: 's1' } }]])
    expect(s.countsNow()).toBe('1.1:0 1.2:0 2.1:0 2.2:0 2.3:1')
    s.emit('specs.test_case.commented')
    s.emit('specs.work_item.updated')
    await wait(20)
    expect(s.calls).toHaveLength(1)
    s.emit('specs.test_case.updated')
    s.emit('specs.test_cases.bulk_updated')
    await until(() => s.countsNow() === '1.1:1 1.2:0 2.1:0 2.2:0 2.3:2')
    expect(s.calls).toHaveLength(2)
    expect([...COUNT_CHANGING_VERBS].sort()).toEqual(['specs.test_case.created', 'specs.test_case.deleted', 'specs.test_case.updated', 'specs.test_cases.bulk_updated'])
    s.stop()
    expect(s.unsubscribed()).toBe(true)
  })

  test('the kill switch off (403 feature_disabled) or the spec gone (404): none shown; a failed or slow read keeps what is shown', async () => {
    const s = setUp([
      async () => answer({ '1.2': 1 }),
      async () => {
        throw refusal(500, 'internal')
      },
      async () => {
        throw refusal(0, 'network')
      },
      async () => {
        throw refusal(403, 'feature_disabled')
      },
      async () => answer({ '1.2': 1 }),
      async () => {
        throw refusal(404, 'not_found')
      },
    ])
    await until(() => s.countsNow().includes('1.2:1'))
    s.emit('specs.test_case.created')
    await until(() => s.calls.length === 2)
    await wait(10)
    expect(s.countsNow()).toContain('1.2:1')
    s.focus()
    await until(() => s.calls.length === 3)
    await wait(10)
    expect(s.countsNow()).toContain('1.2:1')
    s.emit('specs.test_case.deleted')
    await until(() => s.countsNow() === '')
    s.focus()
    await until(() => s.countsNow().includes('1.2:1'))
    s.focus()
    await until(() => s.countsNow() === '')
    s.stop()
    expect(refusesCounts(refusal(429, 'rate_limited'))).toBe(false)
    expect(refusesCounts(refusal(403, 'forbidden'))).toBe(true)
  })

  test('an answer that comes back after a newer one is dropped; nothing is dispatched after stop', async () => {
    let releaseFirst: (a: Answer) => void = () => {}
    const s = setUp([() => new Promise<Answer>((resolve) => (releaseFirst = resolve)), async () => answer({ '2.1': 5 })])
    s.focus()
    await until(() => s.countsNow().includes('2.1:5'))
    releaseFirst(answer({ '2.1': 1 }))
    await wait(10)
    expect(s.countsNow()).toContain('2.1:5')
    s.stop()
    s.emit('specs.test_case.created')
    await wait(20)
    expect(s.calls).toHaveLength(2)
  })

  /** The words that the style sheet keeps room for behind each criterion. */
  const room = (state: EditorState) => (criterionTestsKey.get(state)!.props.attributes as (state: EditorState) => Record<string, string>)(state)

  test('#2500: the room for "No test" is kept until the counts stand there, whichever of the two comes last', async () => {
    const empty = standIn(DOC)
    expect(room(empty.state)).toEqual({})
    let release: (a: Answer) => void = () => {}
    const s = setUp([() => new Promise<Answer>((resolve) => (release = resolve)), async () => answer({ '1.1': 2 })])
    const kept = { 'data-criterion-room': '', style: '--criterion-room: "No test"' }
    expect(room(s.editor.state)).toEqual(kept)
    release(answer({ '1.1': 1 }))
    await until(() => s.countsNow() !== '')
    expect(room(s.editor.state)).toEqual({})
    s.focus()
    await until(() => s.countsNow().includes('1.1:2'))
    expect(room(s.editor.state)).toEqual({})
    s.stop()

    // the checks are slower than the counts
    const late = standIn(DOC)
    const stop = startCriterionTests(late as never, TARGET, { api: { call: async () => answer({ '1.1': 1 }) } as never, t, onEvent: () => () => {}, win: null })
    await until(() => criterionTestsKey.getState(late.state)!.counts !== null)
    expect(room(late.state)).toEqual(kept)
    late.view.dispatch(late.state.tr.insertText('!', 2))
    expect(room(late.state)).toEqual(kept)
    late.view.dispatch(setCriterionAnchors(late.state.tr, anchorsOf(late.state), late.state.doc))
    expect(shown(late.state)).toHaveLength(5)
    expect(room(late.state)).toEqual({})
    stop()
  })

  test('#2500: no room where no count will come: a refusal, or checks that do not run; a read that fails keeps it, and the page still', async () => {
    const refused = setUp([async () => { throw refusal(403, 'forbidden') }])
    expect(room(refused.editor.state)).not.toEqual({})
    await until(() => Object.keys(room(refused.editor.state)).length === 0)
    refused.stop()

    const failed = setUp([async () => { throw refusal(500, 'internal') }])
    await wait(10)
    expect(room(failed.editor.state)).not.toEqual({})
    failed.editor.view.dispatch(clearCriterionAnchors(failed.editor.state.tr))
    expect(room(failed.editor.state)).toEqual({})
    failed.stop()
  })

  test('a renamed spec: the links follow the slug of the answer', () => {
    const c = criterionCountsOf(answer({ '1.1': 1 }, 'basket'), { orgSlug: ORG, projectKey: KEY }, t)
    expect(c.href('1.1')).toBe('/o/acme/specs/SHOP/tests?criterion=basket%3A1.1')
    expect([c.text(0, 0), c.text(1, 0), c.text(12, 0)]).toEqual(['No test', '1 test', '12 tests'])
  })

  test('tests that were linked to other words than the criterion has now: how many there are to check', () => {
    const c = criterionCountsOf({ specSlug: 'cart', counts: [{ criterionId: '1.1', active: 2, changed: 1 }, { criterionId: '1.2', active: 3, changed: 0 }] }, { orgSlug: ORG, projectKey: KEY }, t)
    expect([...c.changed]).toEqual([['1.1', 1]])
    expect([c.text(2, 1), c.text(3, 0)]).toEqual(['2 tests, 1 to check', '3 tests'])
    expect(c.label('1.1', 2, 1)).toBe('2 tests check criterion 1.1. The criterion has other words since 1 of them was linked to it.')
    expect(c.label('1.2', 3, 0)).toBe('3 tests check criterion 1.2')
  })
})

// used by the type of `shown`
export type { ProseMirrorNode }
