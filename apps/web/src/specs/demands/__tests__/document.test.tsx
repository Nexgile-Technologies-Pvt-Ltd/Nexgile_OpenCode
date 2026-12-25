/**
 * SCP-1 in an open document: the demands it answers are read again after an event about demands, a stored text and the
 * window's focus; what is shown stays when a read fails; the marks count the accepted ones, stand beside the marks of the
 * sources and follow the text; and the side panel groups them by their requirement. Of a list for named people (SCP-2) a
 * place says only that it has a source and of which kind.
 */
import { describe, expect, test } from 'bun:test'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { DocumentDemand, DocumentDemandList } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { en, render, textOf } from '../../__tests__/fixtures'
import { A, B, places, stateOf, text } from '../../sources/__tests__/fixtures'
import { markElement, setSourceMarks, sourceMarksKey, sourceMarksPlugin } from '../../sources/source-marks'
import type { SourcesEditor } from '../../sources/useRequirementSources'
import { createDocumentDemands, demandGroups, limitedGroups, type DocumentDemandsOptions } from '../document-demands'
import { DemandGroups, LimitedGroups } from '../DocumentDemandsPanel'
import { answersDemands, DEMAND_LOOK, demandMarksPlugin, followDemands } from '../useDocumentDemands'
import { documentDemand, DOCUMENT, id, LIST, ORG, PROJECT } from './fixtures'

const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms))
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

function watched(answer: { now: DocumentDemand[] | Error; limited?: DocumentDemandList['limited'] }) {
  let reads = 0
  const client = {
    call: async () => {
      reads++
      if (answer.now instanceof Error) throw answer.now
      return { items: answer.now, limited: answer.limited ?? [] }
    },
  } as unknown as DocumentDemandsOptions['client']
  let listener: ((event: ProjectEvent) => void) | null = null
  const focus: Array<() => void> = []
  const store = createDocumentDemands({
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
  const event = (type: string, verb: string, documentId: string | null = DOCUMENT) => listener?.({ type, verb, documentId } as unknown as ProjectEvent)
  return { store, reads: () => reads, event, focus, listening: () => listener !== null }
}

describe('the demands of a document', () => {
  test('read once for several events about demands, for a stored text only when it has some, and on focus', async () => {
    const answer: { now: DocumentDemand[] } = { now: [] }
    const { store, reads, event, focus, listening } = watched(answer)
    const stop = store.watch(PROJECT)
    await store.refresh()
    event('document.changed', 'specs.document.updated')
    event('comment.changed', 'specs.comment.created')
    await tick()
    expect(reads()).toBe(1)
    // another person linked one, on the page of demands
    answer.now = [documentDemand()]
    for (const verb of ['specs.demand.requirement_linked', 'specs.demands.changed', 'specs.demand.updated']) event('demand.changed', verb, null)
    await tick()
    expect([reads(), store.snapshot().demands.length]).toEqual([2, 1])
    event('document.changed', 'specs.document.updated', id(99))
    await tick()
    expect(reads()).toBe(2)
    event('document.changed', 'specs.document.updated')
    await tick()
    focus[0]!()
    await tick()
    expect(reads()).toBe(4)
    stop()
    expect([listening(), focus.length]).toEqual([false, 0])
  })
  test('a read that fails keeps what is shown, and an older answer does not replace a newer one', async () => {
    const answer: { now: DocumentDemand[] | Error } = { now: [documentDemand()] }
    const { store } = watched(answer)
    await store.refresh()
    answer.now = new TypeError('offline')
    await store.refresh()
    expect(store.snapshot().demands).toHaveLength(1)
    let send: (items: DocumentDemand[]) => void = () => undefined
    const slow = createDocumentDemands({ client: { call: () => new Promise((done) => (send = (items) => done({ items, limited: [] }))) } as never, orgId: ORG, documentId: DOCUMENT, win: null })
    const first = slow.refresh()
    const sendFirst = send
    const second = slow.refresh()
    send([documentDemand({ number: 'new' })])
    await second
    sendFirst([documentDemand({ number: 'old' })])
    await first
    expect(slow.snapshot().demands.map((d) => d.number)).toEqual(['new'])
  })
  test('one demand at two places, and a place with two demands; in the order of the text', async () => {
    const { store } = watched({ now: [documentDemand({ anchor: '1.2', anchorText: B }), documentDemand({ anchor: '1.1', anchorText: A }), documentDemand({ anchor: '1.2', anchorText: B, demandId: id(12) }), documentDemand({ anchor: '1.1', anchorText: A, demandId: id(13), status: 'proposed' })] })
    store.setText(places(text([1, A], [2, B])))
    await store.refresh()
    expect(demandGroups(store.snapshot(), 'accepted').map((g) => [g.anchor, g.sources.length])).toEqual([['1.1', 1], ['1.2', 2]])
    expect(demandGroups(store.snapshot(), 'proposed').map((g) => g.anchor)).toEqual(['1.1'])
    // a criterion written above moves them before the service knows
    store.setText(places(text([1, 'WHEN a day starts THE SYSTEM SHALL say so.'], [2, A], [3, B])))
    expect(demandGroups(store.snapshot(), 'accepted').map((g) => g.anchor)).toEqual(['1.2', '1.3'])
  })
})

function standIn(markdown: string) {
  let state: EditorState = stateOf(markdown, [sourceMarksPlugin(), demandMarksPlugin()])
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
  return { editor, dispatch, listeners, state: () => state, dispatched: () => dispatched, marks: () => DEMAND_LOOK.key.getState(state)!.decorations.find().map((d) => [d.spec.sourceAnchor, d.spec.count]), labels: () => DEMAND_LOOK.key.getState(state)!.decorations.find().map((d) => String(d.spec.key).split(':').slice(3).join(':')) }
}

describe('the marks', () => {
  test('count the accepted demands of a place, beside its sources; without a demand the text is not touched', async () => {
    const answer: { now: DocumentDemand[] } = { now: [] }
    const { store } = watched(answer)
    const at = standIn(text([1, A], [2, B]))
    const stop = followDemands(at.editor, store, 'requirements', { t, report: () => undefined, open: () => undefined, debounceMs: 1 })
    await store.refresh()
    await tick()
    expect(at.dispatched()).toBe(0)
    answer.now = [documentDemand({ anchorText: A }), documentDemand({ anchorText: A, demandId: id(12) }), documentDemand({ anchor: '1.2', anchorText: B, status: 'proposed' })]
    await store.refresh()
    await tick()
    expect(at.marks()).toEqual([['1.1', 2]])
    // the marks of sources are another plugin's
    at.dispatch(setSourceMarks(at.state().tr, [], () => undefined))
    expect([at.marks().length, sourceMarksKey.getState(at.state())!.decorations.find().length]).toEqual([1, 0])
    answer.now = []
    await store.refresh()
    await tick()
    expect(at.marks()).toEqual([])
    stop()
    expect(at.listeners.size).toBe(0)
  })
  test('a source that only named people can open is marked too, and the mark says no more than that', async () => {
    const { store } = watched({ now: [documentDemand({ anchorText: A })], limited: [{ anchor: '1.1', anchorText: A, kind: 'contract' }, { anchor: '1.2', anchorText: B, kind: 'contract' }] })
    const at = standIn(text([1, A], [2, B]))
    const stop = followDemands(at.editor, store, 'requirements', { t, report: () => undefined, open: () => undefined, debounceMs: 1 })
    await store.refresh()
    await tick()
    expect(at.marks()).toEqual([['1.1', 2], ['1.2', 1]])
    expect(at.labels()).toEqual([`${t('specs.demands.document.mark', { count: 1, place: 'Criterion 1.1' })}. ${t('specs.demands.document.markLimited', { place: 'Criterion 1.1' })}`, t('specs.demands.document.markLimited', { place: 'Criterion 1.2' })])
    stop()
  })
  test('a text that cannot be read has none, and it is reported', async () => {
    const { store } = watched({ now: [documentDemand({ anchorText: A })] })
    await store.refresh()
    const at = standIn(text([1, A]))
    const said: unknown[] = []
    const broken = { ...at.editor, on: () => undefined, off: () => undefined, view: at.editor.view, isDestroyed: false, state: new Proxy(at.state(), { get: (s, k) => (k === 'doc' ? { get content(): never { throw new Error('no Markdown') } } : Reflect.get(s, k)) }) } as unknown as SourcesEditor
    followDemands(broken, store, 'requirements', { t, report: (e) => said.push(e), open: () => undefined })()
    expect([said.length, at.marks()]).toEqual([1, []])
  })
  test('the button of a mark says what its number is', () => {
    const element = (tag: string) => ({ tag, attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v }, append: () => undefined, appendChild: () => undefined, addEventListener: () => undefined })
    const doc = { createElement: element, createElementNS: (_: string, tag: string) => element(tag) } as unknown as Document
    const label = t('specs.demands.document.mark', { count: 2, place: '1.1' })
    expect(label).toMatch(/2 demands.*1\.1/)
    const button = markElement({ anchor: '1.1', pos: 1, count: 2, toCheck: 0, label }, () => undefined, doc, DEMAND_LOOK) as unknown as { className: string; attrs: Record<string, string> }
    expect([button.className, button.attrs['data-demand-mark'], button.attrs['aria-label']]).toEqual(['spec-demand-mark', '1.1', label])
  })
  test('only documents whose places can answer a demand', () => {
    expect(['requirements', 'bugfix', 'feature', 'design', 'tasks', 'knowledge', 'product'].filter(answersDemands)).toEqual(['requirements', 'bugfix', 'feature'])
  })
})

describe('the side panel', () => {
  const groups = async (...items: DocumentDemand[]) => {
    const { store } = watched({ now: items })
    store.setText(places(text([1, A], [2, B])))
    await store.refresh()
    return demandGroups(store.snapshot(), 'accepted')
  }
  const show = async (project: { orgSlug: string; key: string } | null, ...items: DocumentDemand[]) => render(<DemandGroups groups={await groups(...items)} label="Demands" project={project} onPlace={() => undefined} />)
  test('each demand with its number, words, state and list, and a link to it', async () => {
    const markup = await show({ orgSlug: 'acme-dev', key: 'NEX' }, documentDemand({ anchorText: A }), documentDemand({ anchor: '1.2', anchorText: B, demandId: id(12), number: null, text: '<b>Bold</b> demand', state: 'partly_met' }))
    expect(markup).toContain(`/o/acme-dev/specs/NEX/demands?list=${LIST}&amp;demand=${id(10)}`)
    expect(textOf(markup)).toContain('Exampleville 2026')
    expect(markup).toContain('&lt;b&gt;Bold&lt;/b&gt; demand')
    expect([...markup.matchAll(/data-demand-state="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['met', 'partly_met'])
    expect([...markup.matchAll(/data-demand-group="([^"]+)"/g)].map((m) => m[1])).toEqual(['1.1', '1.2'])
  })
  test('a control of a regulation has the state Nexgile works out, not the answer nobody types for it', async () => {
    const markup = await show(null, documentDemand({ anchorText: A, state: 'open', control: 'covered_proved' }))
    expect(markup).toContain('data-control-state="covered_proved"')
    expect(markup).not.toContain('data-demand-state')
  })
  test('a source that only named people can open: its place and its kind, without a link', async () => {
    const { store } = watched({ now: [], limited: [{ anchor: '1.2', anchorText: B, kind: 'contract' }, { anchor: '1.2', anchorText: B, kind: 'regulation' }] })
    store.setText(places(text([1, A], [2, B])))
    await store.refresh()
    const markup = render(<LimitedGroups groups={limitedGroups(store.snapshot())} label="Limited" onPlace={() => undefined} />)
    expect([...markup.matchAll(/data-demand-group="([^"]+)"/g)].map((m) => m[1])).toEqual(['1.2'])
    expect(textOf(markup)).toContain(en('specs.demands.document.limited.contract'))
    expect(textOf(markup)).toContain(en('specs.demands.document.limited.regulation'))
    expect(markup).not.toContain('<a ')
  })
  test('a place that is not in the text any more has no button; without a project there is no link', async () => {
    const markup = await show(null, documentDemand({ anchor: '9.9', anchorText: 'Gone' }))
    expect(markup).not.toContain('<button')
    expect(markup).not.toContain('<a ')
  })
})
