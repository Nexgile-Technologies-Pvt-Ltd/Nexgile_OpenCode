/**
 * SCP-14 in an open document: one store for the marks, the dialog and the notice, read once and kept up to date while one
 * of them is there; a project without a goal that has an ID is not touched; the marks say which goals a requirement
 * serves, that one changed, and follow the text.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { DocumentGoals, GoalLink } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { en } from '../../__tests__/fixtures'
import { A, B, places, stateOf, text } from '../../sources/__tests__/fixtures'
import { sourceMarksPlugin } from '../../sources/source-marks'
import type { SourcesEditor } from '../../sources/useRequirementSources'
import { createDocumentGoals, documentGoalsFor, goalGroups, resetDocumentGoals, storedAnchors, type DocumentGoalsOptions } from '../document-goals'
import { mayLinkGoals } from '../GoalsHost'
import { followGoals, goalMarksPlugin, GOALS_LOOK, hasGoalMarks, markOf, readsGoals } from '../useDocumentGoals'
import { DOCUMENT, documentGoals, id, link } from './fixtures'

const ORG = id(100)
const PROJECT = id(101)
const tick = (ms = 5) => new Promise((done) => setTimeout(done, ms))
/** Looks until it reads what is wanted, two seconds at most: a busy machine takes longer than a fixed wait. */
async function until<T>(read: () => T, wanted: T): Promise<void> {
  for (const end = Date.now() + 2000; !Bun.deepEquals(read(), wanted) && Date.now() < end; ) await tick()
  expect(read()).toEqual(wanted)
}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
/** `text()` has one requirement: this one. */
const answer = (links: GoalLink[], over: Partial<DocumentGoals> = {}, title = 'Request a refund') =>
  documentGoals({ items: links.length > 0 ? [{ anchor: '1', title, links }] : [], ...over })
const NO_GOALS = documentGoals({ goals: [] })

function watched(now: { value: DocumentGoals | Error }) {
  let reads = 0
  let listener: ((event: ProjectEvent) => void) | null = null
  const focus: Array<() => void> = []
  const store = createDocumentGoals({
    client: {
      call: async () => {
        reads++
        if (now.value instanceof Error) throw now.value
        return now.value
      },
    } as unknown as DocumentGoalsOptions['client'],
    orgId: ORG,
    documentId: DOCUMENT,
    settleMs: 1,
    onEvent: (_org, _project, l) => {
      listener = l
      return () => (listener = null)
    },
    win: { addEventListener: (_: string, l: () => void) => focus.push(l), removeEventListener: () => focus.splice(0) } as unknown as Window,
  })
  return { store, reads: () => reads, event: (type: string) => listener?.({ type, verb: '', documentId: DOCUMENT } as unknown as ProjectEvent), focus, listening: () => listener !== null }
}

describe('the goals of the requirements of a document', () => {
  afterEach(() => resetDocumentGoals())
  test('read once for all that follow it, and again after a change of a goal or a stored text, until the last one goes', async () => {
    const now = { value: answer([]) as DocumentGoals | Error }
    const w = watched(now)
    const stops = [w.store.follow(PROJECT), w.store.follow(PROJECT)]
    await tick()
    w.event('document.changed')
    w.event('scope.changed')
    await tick()
    // no requirement serves a goal: a stored text says nothing new
    expect(w.reads()).toBe(1)
    now.value = answer([link(1, 'serves')])
    for (let i = 0; i < 3; i++) w.event('goals.changed')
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

  test('a project without a goal that has an ID changes nothing for those who wait; a read that fails keeps what is known', async () => {
    const now = { value: NO_GOALS as DocumentGoals | Error }
    const w = watched(now)
    let told = 0
    w.store.subscribe(() => told++)
    const stop = w.store.follow(PROJECT)
    await tick()
    expect(told).toBe(0)
    now.value = answer([link(1, 'serves')])
    w.event('goals.changed')
    await tick()
    now.value = new TypeError('offline')
    w.event('goals.changed')
    await tick()
    expect([told, w.store.snapshot().goals.length]).toEqual([1, 1])
    // the last goal went, or the switch was turned off
    now.value = answer([link(1, 'serves')], { enabled: false })
    w.event('goals.changed')
    await tick()
    expect([w.store.snapshot().goals.length, w.store.snapshot().items.length]).toEqual([0, 0])
    stop()
  })

  test('one store for one document', () => {
    const client = {} as DocumentGoalsOptions['client']
    expect(documentGoalsFor(client, ORG, DOCUMENT)).toBe(documentGoalsFor(client, ORG, DOCUMENT))
    expect(documentGoalsFor(client, ORG, DOCUMENT)).not.toBe(documentGoalsFor(client, ORG, id(901)))
  })
})

function standIn(markdown: string) {
  let state: EditorState = stateOf(markdown, [sourceMarksPlugin(), goalMarksPlugin()])
  const listeners = new Set<() => void>()
  let dispatched = 0
  const editor = {
    get state() {
      return state
    },
    view: {
      dispatch: (tr: Transaction) => {
        dispatched++
        state = state.apply(tr)
        if (tr.docChanged) for (const l of [...listeners]) l()
      },
    },
    isDestroyed: false,
    on: (_: string, l: () => void) => listeners.add(l),
    off: (_: string, l: () => void) => listeners.delete(l),
  } as unknown as SourcesEditor
  return { editor, dispatched: () => dispatched, listeners, labels: () => GOALS_LOOK.key.getState(state)!.decorations.find().map((d) => String(d.spec.key).split(':').slice(3).join(':')) }
}

describe('the marks in the text', () => {
  test('say the goals and that one changed; a document whose goals are only proposed is not touched', async () => {
    const now = { value: answer([link(2, 'proposed')]) as DocumentGoals | Error }
    const w = watched(now)
    const at = standIn(text([1, A], [2, B]))
    const stop = followGoals(at.editor, w.store, 'requirements', { t, report: () => undefined, open: () => undefined, debounceMs: 1 })
    const unfollow = w.store.follow(PROJECT)
    await tick(15)
    expect([at.dispatched(), at.labels()]).toEqual([0, []])
    now.value = answer([link(1, 'serves'), link(2, 'open')])
    w.event('goals.changed')
    await until(at.labels, ['Requirement 1 serves GOAL-1, GOAL-2. GOAL-2 changed since: decide whether it still does.'])
    now.value = NO_GOALS
    w.event('goals.changed')
    await until(at.labels, [])
    stop()
    unfollow()
    expect(at.listeners.size).toBe(0)
  })

  test('the number beside a mark is that of the goals to decide about', () => {
    expect(markOf([link(1, 'serves'), link(3, 'open'), link(4, 'open'), link(5, 'proposed')], 'Requirement 2', t)).toMatchObject({ text: 'GOAL-1, GOAL-3, GOAL-4', toCheck: 2 })
    expect(markOf([link(5, 'proposed')], 'Requirement 2', t)).toBeNull()
  })

  test('a requirement whose number changed keeps its goals before the service knows, and is saved under its stored number', async () => {
    const w = watched({ value: documentGoals({ items: [{ anchor: '2', title: 'Points', links: [link(1, 'serves')] }] }) })
    const titles = (...list: string[]) => ['# Requirements: Refunds', '', ...list.flatMap((title, i) => [`### Requirement ${i + 1}: ${title}`, '', '#### Acceptance Criteria', '', `1. ${A}`, ''])].join('\n')
    const unfollow = w.store.follow(PROJECT)
    await tick()
    w.store.setText(places(titles('Pay', 'Points')))
    expect(goalGroups(w.store.snapshot()).map((g) => g.anchor)).toEqual(['2'])
    w.store.setText(places(titles('Pay', 'Refunds', 'Points')))
    expect([...storedAnchors(w.store.snapshot())].map(([shown, r]) => [shown, r.anchor])).toEqual([['3', '2']])
    unfollow()
  })
})

describe('who sees what', () => {
  test('marks stand in requirements only; product documents ask because their goals can have changed', () => {
    const kinds = ['requirements', 'bugfix', 'feature', 'design', 'tasks', 'product', 'steering']
    expect(kinds.filter(hasGoalMarks)).toEqual(['requirements'])
    expect(kinds.filter(readsGoals)).toEqual(['requirements', 'product', 'steering'])
  })
  test('goals are set by whoever edits the whole project', () => {
    const editor = { allowed: ['document.edit'], shared: false, guest: false, part: false } as Parameters<typeof mayLinkGoals>[0]
    expect([mayLinkGoals(editor), mayLinkGoals({ ...editor, allowed: ['document.read'] as never }), mayLinkGoals({ ...editor, shared: true }), mayLinkGoals({ ...editor, guest: true }), mayLinkGoals({ ...editor, part: true })]).toEqual([true, false, false, false, false])
  })
})
