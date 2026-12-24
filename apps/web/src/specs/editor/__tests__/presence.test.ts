/**
 * SPC-03 steps 6 and 8: who is in a document (each person once, from the server's awareness `user`), the outline,
 * caret announcements at most once per 10 s, offline copies leaving the browser with their person, the perf hook's
 * switch and what an editor failure reports (ids and names only, never text).
 */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, proposeSuggestion, specSchema } from '@nexgile/spec-editor'
import { EditorState } from '@tiptap/pm/state'
import { perfRequested } from '../editor-perf'
import { forgetSpecsPerson, isPersonSignOut, noteSpecsPerson, OFFLINE_PERSON_KEY } from '../offline-copies'
import { SESSION_ENDED_MESSAGE, SIGNED_OUT_MESSAGE } from '../../../shell/session'
import { ANNOUNCE_EVERY_MS, CARET_REDRAW_MS, CARET_TYPING, coalescedAwareness, createAnnouncer, initialsOf, nextAnnouncement, outlineOf, presentPeople, sectionAt, type CaretAwareness } from '../presence'
import { outlineKeys } from '../Outline'
import { editorReportOf } from '../report'
import { closingWhenOffline, EARLY_TICKET_MS, earlyTicket } from '../useCollabDocument'

const me = { id: 'u-me', name: 'Asha Rao', color: '#4b5563' }
const state = (id: string, name: string, color = '#2563eb') => ({ user: { id, name, color }, cursor: null })

describe('people in the document', () => {
  test('the person first, then each other person once (two tabs count once)', () => {
    const states = new Map<number, unknown>([
      [1, state('u-me', 'Asha Rao')],
      [2, state('u-b', 'Ben Ode')],
      [3, state('u-b', 'Ben Ode')],
      [4, state('u-c', 'Chen Li', '#16a34a')],
    ])
    const people = presentPeople(states, 1, me)
    expect(people.map(p => [p.id, p.self])).toEqual([['u-me', true], ['u-b', false], ['u-c', false]])
    expect(people[2]!.color).toBe('#16a34a')
  })

  test('the person\'s own entry also when their state has not come back yet; states without a user are left out', () => {
    const states = new Map<number, unknown>([[7, { cursor: {} }], [8, null], [9, { user: { id: '', name: 'x' } }], [10, { user: { id: 'u-d', name: '   ' } }]])
    const people = presentPeople(states, 99, me)
    expect(people.map(p => p.id)).toEqual(['u-me', 'u-d'])
    expect(people[1]!.name).toBe('?')
  })

  test('initials', () => {
    expect(initialsOf('Asha Rao')).toBe('AR')
    expect(initialsOf('chen')).toBe('C')
    expect(initialsOf('Ana María de la Cruz')).toBe('AC')
    expect(initialsOf('  ')).toBe('?')
    // an emoji beside the letters does not fit into the circle and pushed it out of its line
    expect(initialsOf('🙂 Emoji')).toBe('E')
    expect(initialsOf('Mira Okonkwo-Łuczak 🔭')).toBe('MO')
    expect(initialsOf('لينا حداد')).toBe('لح')
    expect(initialsOf('🙂')).toBe('🙂')
  })
})

describe('the outline', () => {
  const md = '# Requirements Document\n\n## Introduction\n\nText.\n\n## Requirements\n\n### Requirement 1: Toggle\n\n- ## not a heading of the outline\n\n### Requirement 2: Save\n'
  const schema = specSchema('requirements')
  const doc = schema.nodeFromJSON(parseSpecMarkdown(md, 'requirements').doc)

  test('top-level headings in order, with their level', () => {
    expect(outlineOf(doc).map(e => `${e.level} ${e.text}`)).toEqual(['1 Requirements Document', '2 Introduction', '2 Requirements', '3 Requirement 1: Toggle', '3 Requirement 2: Save'])
  })

  test('a heading with a pending suggestion reads as the Markdown copy does, its suggested insertion left out (SPC-04)', () => {
    const tr = EditorState.create({ doc }).tr
    let from = -1
    doc.descendants((n, pos) => {
      if (from < 0 && n.isText && n.text!.includes('Toggle')) from = pos + n.text!.indexOf('Toggle')
    })
    proposeSuggestion(tr, { id: '01a2273d-97a2-7000-9e62-000000000001', kind: 'replace', from, to: from + 'Toggle'.length, text: 'Switch' })
    const end = tr.doc.child(0).nodeSize - 1
    proposeSuggestion(tr, { id: '01a2273d-97a2-7000-9e62-000000000002', kind: 'insert', from: end, to: end, text: ' draft' })
    expect(tr.doc.textContent).toContain('ToggleSwitch')
    expect(outlineOf(tr.doc).map(e => e.text)).toEqual(['Requirements Document', 'Introduction', 'Requirements', 'Requirement 1: Toggle', 'Requirement 2: Save'])
  })

  test('the section of a position is the nearest heading before it', () => {
    const outline = outlineOf(doc)
    expect(sectionAt(outline, 0)).toBe('Requirements Document')
    const r2 = outline.find(e => e.text.startsWith('Requirement 2'))!
    expect(sectionAt(outline, r2.pos + 3)).toBe('Requirement 2: Save')
    expect(sectionAt(outline, r2.pos - 1)).toBe('Requirement 1: Toggle')
    expect(sectionAt([], 10)).toBeNull()
  })
})

describe('announcements', () => {
  test('at most one every 10 s, only when someone moved to another section', () => {
    const announcer = createAnnouncer()
    const ben = { id: 'u-b', name: 'Ben', section: 'Requirement 2' }
    expect(nextAnnouncement(announcer, [ben], 1000)).toEqual({ name: 'Ben', section: 'Requirement 2' })
    // the same place again: nothing, even later
    expect(nextAnnouncement(announcer, [ben], 1000 + ANNOUNCE_EVERY_MS)).toBeNull()
    // moved, but within 10 s of the last announcement
    const moved = { ...ben, section: 'Requirement 3' }
    expect(nextAnnouncement(announcer, [moved], 2000)).toBeNull()
    expect(nextAnnouncement(announcer, [moved], 1000 + ANNOUNCE_EVERY_MS)).toEqual({ name: 'Ben', section: 'Requirement 3' })
    // no section (before the first heading): not announced
    expect(nextAnnouncement(createAnnouncer(), [{ id: 'x', name: 'X', section: null }], 0)).toBeNull()
  })
})

describe('offline copies', () => {
  const storage = () => {
    const values = new Map<string, string>()
    return { values, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) }
  }

  test('another person starting removes the last person\'s copies first; the same person keeps theirs', async () => {
    const s = storage()
    const cleared: string[] = []
    const clear = async (id: string) => void cleared.push(id)
    await noteSpecsPerson('u1', s, clear)
    await noteSpecsPerson('u1', s, clear)
    expect(cleared).toEqual([])
    await noteSpecsPerson('u2', s, clear)
    expect(cleared).toEqual(['u1'])
    expect(s.values.get(OFFLINE_PERSON_KEY)).toBe('u2')
  })

  test('another tab\'s sign-out removes the remembered person\'s copies and the record', async () => {
    const s = storage()
    const cleared: string[] = []
    await forgetSpecsPerson(s, async id => void cleared.push(id))
    expect(cleared).toEqual([])
    s.setItem(OFFLINE_PERSON_KEY, 'u1')
    await forgetSpecsPerson(s, async id => void cleared.push(id))
    expect(cleared).toEqual(['u1'])
    expect(s.values.has(OFFLINE_PERSON_KEY)).toBe(false)
  })

  test('the person\'s sign-out removes the copies; a session the platform ended keeps them for the same person', () => {
    expect(isPersonSignOut(SIGNED_OUT_MESSAGE)).toBe(true)
    expect(isPersonSignOut(SESSION_ENDED_MESSAGE)).toBe(false)
    for (const other of [null, 'signed-out', { type: 'signed-in' }, {}]) expect(isPersonSignOut(other)).toBe(false)
  })

  test('a storage that refuses or a removal that fails never throws', async () => {
    const refusing = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
    await noteSpecsPerson('u1', refusing, async () => undefined)
    await noteSpecsPerson('u1', null, async () => undefined)
    const s = storage()
    s.setItem(OFFLINE_PERSON_KEY, 'u1')
    await noteSpecsPerson('u2', s, async () => { throw new Error('idb') })
    expect(s.values.get(OFFLINE_PERSON_KEY)).toBe('u2')
  })
})

describe('the socket', () => {
  test('the browser going offline closes it at once; once closed it no longer listens', () => {
    const listeners = new Map<string, Set<() => void>>()
    const target = {
      addEventListener: (type: string, fn: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
      removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
    }
    let closes = 0
    let onClose: (() => void) | null = null
    const fake = { close: () => { closes++; onClose?.() }, addEventListener: (type: string, fn: () => void) => { if (type === 'close') onClose = fn } }
    const socket = closingWhenOffline('ws://x/collab', target as never, () => fake as never)
    expect(socket).toBe(fake as never)
    expect(listeners.get('offline')?.size).toBe(1)
    for (const fn of [...listeners.get('offline')!]) fn()
    expect(closes).toBe(1)
    expect(listeners.get('offline')?.size).toBe(0)
  })

  test('going offline tells the provider at once, before the closing handshake (which needs the network) ends', () => {
    const listeners = new Map<string, Set<() => void>>()
    const target = {
      addEventListener: (type: string, fn: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
      removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
    }
    // close() only starts the handshake: no close event comes while offline
    const fake = { close: () => undefined, addEventListener: () => undefined, onclose: null as ((ev: { code: number; reason: string }) => void) | null }
    const socket = closingWhenOffline('ws://x/collab', target as never, () => fake as never)
    const told: Array<{ code: number; reason: string }> = []
    socket.onclose = ev => told.push(ev)
    for (const fn of [...listeners.get('offline')!]) fn()
    expect(told).toEqual([{ code: 1006, reason: 'offline' }])
    // offline again before that socket's close event: nothing more
    expect(listeners.get('offline')?.size).toBe(0)
  })
})

describe('the first ticket', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))

  test('asked for at once; the provider\'s first ask gets it, later asks get new ones', async () => {
    let asks = 0
    const ask = async () => `ticket-${++asks}`
    const getTicket = earlyTicket(ask, () => 0)
    expect(asks).toBe(1)
    expect(await getTicket()).toBe('ticket-1')
    expect(asks).toBe(1)
    expect(await getTicket()).toBe('ticket-2')
    expect(await getTicket()).toBe('ticket-3')
  })

  test('one that waited longer than 10 s, or an early ask that failed, is asked for again', async () => {
    let now = 0
    let asks = 0
    const stale = earlyTicket(async () => `t${++asks}`, () => now)
    await flush()
    now = EARLY_TICKET_MS + 1
    expect(await stale()).toBe('t2')
    expect(asks).toBe(2)

    let tries = 0
    const failingFirst = earlyTicket(async () => {
      if (++tries === 1) throw Object.assign(new Error('offline'), { status: 0 })
      return 'after'
    }, () => 0)
    await flush()
    expect(await failingFirst()).toBe('after')
    expect(tries).toBe(2)

    // a failure on the provider's own ask reaches the provider
    const failing = earlyTicket(async () => {
      throw Object.assign(new Error('signed out'), { status: 401 })
    }, () => 0)
    await expect(failing()).rejects.toMatchObject({ status: 401 })
  })
})

describe('the remote carets', () => {
  /** A fake awareness: `fire` sends an event as y-protocols does. */
  function fakeAwareness(clientID = 1) {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
    const states = new Map<number, Record<string, unknown>>([[clientID, { user: { name: 'Me' } }]])
    const calls: string[] = []
    const awareness: CaretAwareness = {
      clientID,
      states,
      getStates: () => states,
      getLocalState: () => states.get(clientID) ?? null,
      setLocalState: (state) => {
        calls.push(`setLocalState ${JSON.stringify(state)}`)
        if (state === null) states.delete(clientID)
        else states.set(clientID, state)
      },
      setLocalStateField: (field, value) => void calls.push(`setLocalStateField ${field} ${JSON.stringify(value)}`),
      on: (event, fn) => void (listeners.get(event) ?? listeners.set(event, new Set()).get(event)!).add(fn as never),
      off: (event, fn) => void listeners.get(event)?.delete(fn as never),
    }
    const fire = (event: 'change' | 'update', changes: { added?: number[]; updated?: number[]; removed?: number[] }) => {
      for (const fn of [...(listeners.get(event) ?? [])]) fn({ added: [], updated: [], removed: [], ...changes }, 'remote')
    }
    return { awareness, fire, listeners, calls }
  }
  function fakeTimers() {
    let next = 1
    const pending = new Map<number, () => void>()
    return {
      timers: { set: (run: () => void) => { pending.set(next, run); return next++ }, clear: (id: unknown) => void pending.delete(id as number) },
      pending,
      elapse() {
        const runs = [...pending.values()]
        pending.clear()
        runs.forEach(run => run())
      },
    }
  }

  /** Timers that run when `advance` passes their time, in the order of their times. */
  function timedClock() {
    let now = 0
    let next = 1
    const pending = new Map<number, { at: number; run: () => void }>()
    return {
      timers: { set: (run: () => void, ms: number) => { pending.set(next, { at: now + ms, run }); return next++ }, clear: (id: unknown) => void pending.delete(id as number) },
      pending,
      now: () => now,
      advance(to: number) {
        for (;;) {
          const due = [...pending].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
          if (!due) break
          pending.delete(due[0])
          now = due[1].at
          due[1].run()
        }
        now = to
      },
    }
  }

  test('while the person types, the others\' carets are drawn at most once a second with the latest states, and at once when they pause (SPC-03 AC8)', () => {
    expect(CARET_TYPING).toEqual({ quietMs: 300, redrawMs: 1_000 })
    const { awareness, fire } = fakeAwareness(99)
    const clock = timedClock()
    const carets = coalescedAwareness(awareness, CARET_REDRAW_MS, clock.timers)
    const drawn: Array<[number, number[]]> = []
    carets.on('change', (...args: never[]) => void drawn.push([clock.now(), (args[0] as { updated: number[] }).updated]))
    // before the typing: at once; then a key every 40 ms from 100 to 2540 ms; another caret moves every 70 ms
    const events: Array<{ t: number; key?: true; client?: number }> = [{ t: 50, client: 1 }]
    for (let t = 100; t <= 2_540; t += 40) events.push({ t, key: true })
    for (let t = 130, client = 2; t <= 3_000; t += 70, client++) events.push({ t, client })
    for (const e of events.sort((a, b) => a.t - b.t)) {
      clock.advance(e.t)
      if (e.key) carets.setLocalStateField('cursor', { head: e.t })
      else fire('change', { updated: [e.client!] })
    }
    clock.advance(10_000)
    expect(drawn).toEqual([
      [50, [1]],
      // typing: the move at 130 waits a second, and the latest (1110's) is drawn; then once a second
      [1_130, [16]],
      [2_130, [30]],
      // the last key at 2540, a pause at 2840: the latest is drawn at once, then every 50 ms again
      [2_840, [40]],
      [2_890, [41]],
      [2_940, [42]],
      [3_000, [43]],
    ])
    expect(clock.pending.size).toBe(0)
  })

  test('the typing ends with the editor (no caret) and with the last listener: nothing waits on it', () => {
    const { awareness, fire } = fakeAwareness(99)
    const clock = timedClock()
    const carets = coalescedAwareness(awareness, CARET_REDRAW_MS, clock.timers)
    let drawn = 0
    const listener = () => void drawn++
    carets.on('change', listener)
    carets.setLocalStateField('cursor', { head: 1 })
    fire('change', { updated: [2] })
    expect(drawn).toBe(0)
    // the editor lets go: no typing any more, and the waiting move is drawn when its second is up
    carets.setLocalState(null)
    clock.advance(1_000)
    expect(drawn).toBe(1)
    fire('change', { updated: [3] })
    clock.advance(1_100)
    expect(drawn).toBe(2)
    // back in the editor and typing again, then the last listener leaves: every timer goes with it
    carets.setLocalState({ user: { name: 'Me' }, cursor: { head: 2 } })
    fire('change', { updated: [4] })
    carets.off('change', listener)
    expect(clock.pending.size).toBe(0)
    expect(drawn).toBe(2)
  })

  test('a move is drawn at once, then at most once per 50 ms with the latest states', () => {
    expect(CARET_REDRAW_MS).toBe(50)
    const { awareness, fire } = fakeAwareness()
    const clock = fakeTimers()
    const carets = coalescedAwareness(awareness, CARET_REDRAW_MS, clock.timers)
    const seen: unknown[] = []
    carets.on('change', (...args: never[]) => {
      const changes = args[0] as { added: number[]; updated: number[] }
      seen.push([...changes.added, ...changes.updated])
    })
    fire('change', { updated: [2] })
    expect(seen).toEqual([[2]])
    fire('change', { updated: [3] })
    fire('change', { updated: [4] })
    expect(seen).toHaveLength(1)
    clock.elapse()
    expect(seen).toEqual([[2], [4]])
    // nothing more came: the next window passes quietly and the one after draws at once again
    clock.elapse()
    expect(clock.pending.size).toBe(0)
    fire('change', { added: [5] })
    expect(seen).toEqual([[2], [4], [5]])
  })

  test('the person\'s own caret alone is not drawn (it never is), anyone else\'s with it is', () => {
    const { awareness, fire } = fakeAwareness(7)
    const clock = fakeTimers()
    const carets = coalescedAwareness(awareness, CARET_REDRAW_MS, clock.timers)
    let changes = 0
    carets.on('change', () => void changes++)
    fire('change', { updated: [7] })
    fire('change', { added: [7] })
    expect(changes).toBe(0)
    expect(clock.pending.size).toBe(0)
    fire('change', { updated: [7, 8] })
    expect(changes).toBe(1)
    fire('change', { removed: [9] })
    clock.elapse()
    expect(changes).toBe(2)
  })

  test('update events are coalesced too; the rest goes straight to the awareness; the last listener off detaches', () => {
    const { awareness, fire, listeners, calls } = fakeAwareness(1)
    const clock = fakeTimers()
    const carets = coalescedAwareness(awareness, CARET_REDRAW_MS, clock.timers)
    expect(carets.clientID).toBe(1)
    expect(carets.states).toBe(awareness.states)
    expect(carets.getStates()).toBe(awareness.getStates())
    expect(carets.getLocalState()).toEqual({ user: { name: 'Me' } })
    carets.setLocalStateField('cursor', { anchor: 1, head: 2 })
    carets.setLocalState(null)
    expect(calls).toEqual(['setLocalState {"user":{"name":"Me"},"cursor":{"anchor":1,"head":2}}', 'setLocalState null'])
    expect(carets.getLocalState()).toBeNull()

    let updates = 0
    const a = () => void updates++
    const b = () => void updates++
    carets.on('update', a)
    carets.on('update', b)
    expect(listeners.get('update')?.size).toBe(1)
    // an update about the person themself is still passed on (only `change` drives the drawing)
    fire('update', { updated: [1] })
    fire('update', { updated: [1] })
    expect(updates).toBe(2)
    carets.off('update', a)
    expect(listeners.get('update')?.size).toBe(1)
    carets.off('update', b)
    expect(listeners.get('update')?.size).toBe(0)
    // the waiting delivery is dropped with the last listener
    expect(clock.pending.size).toBe(0)
    carets.off('change', a)
  })

  test('the person\'s own caret goes out at once, then at most once per 50 ms with the latest state, which getLocalState answers meanwhile', () => {
    const { awareness, calls } = fakeAwareness(1)
    const clock = fakeTimers()
    const carets = coalescedAwareness(awareness, CARET_REDRAW_MS, clock.timers)
    const listener = () => undefined
    carets.on('change', listener)
    carets.setLocalStateField('cursor', 'a')
    expect(calls).toEqual(['setLocalState {"user":{"name":"Me"},"cursor":"a"}'])
    // a burst of keystrokes: nothing more goes out within the window
    for (const cursor of ['b', 'c', 'd']) carets.setLocalStateField('cursor', cursor)
    carets.setLocalState({ ...carets.getLocalState(), lastSelection: { doc: 1 } })
    expect(calls).toHaveLength(1)
    // y-tiptap reads back what it wrote, not what was last sent
    expect(carets.getLocalState()).toEqual({ user: { name: 'Me' }, cursor: 'd', lastSelection: { doc: 1 } })
    clock.elapse()
    expect(calls).toEqual(['setLocalState {"user":{"name":"Me"},"cursor":"a"}', 'setLocalState {"user":{"name":"Me"},"cursor":"d","lastSelection":{"doc":1}}'])
    // a quiet window, then at once again
    clock.elapse()
    expect(clock.pending.size).toBe(0)
    carets.setLocalStateField('cursor', 'e')
    expect(calls).toHaveLength(3)
    // the editor lets go while a write waits (a blur's "no caret"): it goes out then, not lost
    carets.setLocalStateField('cursor', null)
    expect(calls).toHaveLength(3)
    carets.off('change', listener)
    expect(calls.at(-1)).toBe('setLocalState {"user":{"name":"Me"},"cursor":null,"lastSelection":{"doc":1}}')
    expect(clock.pending.size).toBe(0)
  })
})

describe('the outline\'s entries', () => {
  test('keyed by text and how many came before with the same text, so moving headings keeps their keys', () => {
    const entries = [
      { level: 1, text: 'Requirements Document: X', pos: 0 },
      { level: 4, text: 'Acceptance Criteria', pos: 40 },
      { level: 3, text: 'Requirement 2', pos: 80 },
      { level: 4, text: 'Acceptance Criteria', pos: 120 },
    ]
    const keys = outlineKeys(entries)
    expect(keys).toEqual(['0:Requirements Document: X', '0:Acceptance Criteria', '0:Requirement 2', '1:Acceptance Criteria'])
    expect(new Set(keys).size).toBe(4)
    expect(outlineKeys(entries.map(e => ({ ...e, pos: e.pos + 13 })))).toEqual(keys)
  })
})

describe('the perf hook and reports', () => {
  test('only ?perf=1 turns the hook on', () => {
    expect(perfRequested('?perf=1')).toBe(true)
    expect(perfRequested('?x=2&perf=1')).toBe(true)
    expect(perfRequested('')).toBe(false)
    expect(perfRequested('?perf=true')).toBe(false)
  })

  test('a report names what failed, the error name or code and the id, never the error\'s message', () => {
    const error = Object.assign(new TypeError('secret text from the document'), {})
    const report = editorReportOf(error, 'contentError', 'doc-1')
    expect(report).toEqual({ message: 'Spec editor contentError: TypeError', tags: { area: 'specs.editor', what: 'contentError' }, extra: { documentId: 'doc-1' } })
    expect(JSON.stringify(report)).not.toContain('secret')
    expect(editorReportOf({ code: 'rate_limited', message: 'x' }, 'ticket', 'd').message).toBe('Spec editor ticket: rate_limited')
    // a code that is not a code is not copied
    expect(editorReportOf({ code: 'Some text <b>' }, 'ticket', 'd').message).toBe('Spec editor ticket: object')
    expect(editorReportOf(new Error('x'), 'action', 'sag.draft').extra).toEqual({ registeredId: 'sag.draft' })
  })
})
