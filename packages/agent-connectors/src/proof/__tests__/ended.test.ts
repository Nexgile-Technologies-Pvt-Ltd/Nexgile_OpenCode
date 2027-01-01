/** Somebody ends a check at once while it waits for something: it stops there, asks nobody any more, and names what it leaves (RDY-3). */
import { expect, test } from 'bun:test'
import type { AppDescription } from '../../schema/index.ts'
import { Check, type Doors, type Made, type Outcome, type Round } from '../index.ts'
import { loadApp } from '../../'

const TASK = { task: 't1', title: 'Nexgile check 123456 a task' }
const done = (output: unknown): Outcome => ({ kind: 'done', output: output as never })
const no = (code: string, kind: 'refused' | 'not_known' = 'refused'): Outcome => ({ kind, code, message: '' })
const round = (run: Round['run']): Round => ({ back: { 'make-task': ({ task }) => ['delete-task', { task }] }, run })
const make = (here: Parameters<Round['run']>[0]) => here.make('make-task', { title: here.name('a task') })

/** Ends it after `endsAfter` calls, and gives how often the system was asked, and what is left. */
async function ended(app: AppDescription, of: Round, answers: Partial<Doors>, endsAfter: number) {
  const over = new AbortController()
  let asked = 0
  const doors = new Proxy({} as Doors, {
    get: (_, name: keyof Doors) => async (...given: unknown[]) => {
      if (++asked === endsAfter) over.abort()
      // as the gateway does it: nothing goes out any more
      if (asked > endsAfter) return name === 'look' ? { kind: 'not_known', code: 'connection_lost' } : no('connection_lost')
      const answer = answers[name] as (...given: unknown[]) => unknown
      return answer(...given)
    },
  })
  let journal: readonly Made[] = []
  const check = new Check({ app, round: of, copy: null, doors: () => doors, number: 123_456, may: { changes: true, lasts: false }, now_or_never: over.signal, journal: { write: async (made) => void (journal = structuredClone(made) as Made[]) } })
  const report = await check.run({ ok: true, name: 'acme-test', id: 'u1' }, { isProgram: false, settings: {} })
  return { asked, left: report.left.map(({ action, at }) => ({ action, at })), journal: journal.map(({ action, isDone }) => ({ action, isDone })), result: report.results.find(({ kind }) => kind !== 'account' && kind !== 'action'), made: report.results.find(({ name }) => name === 'make-task') }
}

test('while a start does not tell yet what has happened', async () => {
  const app = (await loadApp('todoist'))!
  const all = await ended(app, round(async (here) => {
    const { task } = await make(here)
    await here.start('task-finished', {}, { task })
  }), { write: async () => done(TASK), happened: async () => done({ entries: [] }) }, 3)
  expect(all.asked).toBe(3)
  expect(all.left).toMatchObject([{ action: 'make-task' }])
  expect(all.journal).toEqual([{ action: 'make-task', isDone: true }])
  // it was cut, so nothing of it says anything about the system
  expect(all.result).toMatchObject({ kind: 'start', state: 'not_tried', why: 'stopped' })
})

test('while the system is away', async () => {
  const app = (await loadApp('todoist'))!
  const all = await ended(app, round(async (here) => {
    await make(here)
    await here.read('find-tasks', {})
  }), { write: async () => done(TASK), read: async () => no('system_away') }, 2)
  expect(all).toMatchObject({ asked: 2, left: [{ action: 'make-task' }], journal: [{ action: 'make-task', isDone: true }] })
})

test('while nobody knows whether a change was done, and while it takes things away', async () => {
  const app = (await loadApp('todoist'))!
  const lost = await ended(app, round(async (here) => void (await make(here))), { write: async () => no('answer_lost', 'not_known'), look: async () => ({ kind: 'not_found' }) }, 2)
  expect(lost).toMatchObject({ left: [{ action: 'make-task', at: null }], journal: [{ action: 'make-task', isDone: false }] })
  expect(lost.asked).toBeLessThan(5)
  const away = await ended(app, round(async (here) => void (await make(here))), { write: async ({ action }) => (action === 'make-task' ? done(TASK) : no('system_away')) }, 2)
  expect(away).toMatchObject({ asked: 2, left: [{ action: 'make-task' }], journal: [{ action: 'make-task', isDone: true }] })
})

test('a system that cannot tell yet whether a change was done is asked again for two minutes', async () => {
  const app = (await loadApp('todoist'))!
  const isLooked: typeof app = { ...app, actions: { ...app.actions, 'make-task': { ...app.actions['make-task']!, repeat: 'look' } } }
  const began = Date.parse('2027-01-04T09:00:00Z')
  const left = async (knowsAfterMs: number) => {
    let at = began
    const read: Partial<Doors> = { look: async () => (at - began < knowsAfterMs ? { kind: 'not_known', code: 'bad_input' } : { kind: 'not_found' }) }
    const made: Made = { action: 'make-task', name: TASK.title, at: null, input: { title: TASK.title }, output: null, isDone: false, asked: new Date(began).toISOString(), attemptId: 'a1', key: null, memory: null }
    const check = new Check({ app: isLooked, round: round(async () => {}), copy: null, doors: () => read as Doors, number: 123_456, may: { changes: true, lasts: false }, journal: { write: async () => {} }, now: () => new Date(at), sleep: async (ms) => void (at += ms) })
    return { left: (await check.takenAway([made])).left.length, seconds: Math.round((at - began) / 1_000) }
  }
  expect((await left(60_000)).left).toBe(0)
  const never = await left(3_600_000)
  expect(never.left).toBe(1)
  expect([never.seconds >= 120, never.seconds < 150]).toEqual([true, true])
})

test('of something that is only half made, the rest is made too, so that all of it can be taken away', async () => {
  const app = (await loadApp('todoist'))!
  const isLooked: typeof app = { ...app, actions: { ...app.actions, 'make-task': { ...app.actions['make-task']!, repeat: 'look' } } }
  const left = async (memory: Made['memory'], goesOn: boolean, end = done(TASK)) => {
    const sent: string[] = []
    let at = Date.parse('2027-01-04T09:00:00Z')
    const all: Partial<Doors> = {
      look: async () => ({ kind: 'not_found', ...(goesOn && { goesOn }) }),
      write: async ({ action, memory: held }) => (sent.push(action === 'make-task' ? `${action} ${JSON.stringify(held?.known)}` : action), action === 'make-task' ? end : done(null)),
    }
    const made: Made = { action: 'make-task', name: TASK.title, at: null, input: { title: TASK.title }, output: null, isDone: false, asked: new Date(at).toISOString(), attemptId: 'a1', key: null, memory }
    const check = new Check({ app: isLooked, round: round(async () => {}), copy: null, doors: () => all as Doors, number: 123_456, may: { changes: true, lasts: false }, journal: { write: async () => {} }, now: () => new Date(at), sleep: async (ms) => void (at += ms) })
    return { left: (await check.takenAway([made])).left.map(({ action }) => action), sent }
  }
  expect(await left({ there: '1' }, true)).toEqual({ left: [], sent: ['make-task {"there":"1"}', 'delete-task'] })
  expect(await left({ there: '1' }, true, no('not_allowed') as never)).toEqual({ left: ['make-task'], sent: ['make-task {"there":"1"}'] })
  // nothing was begun, or nothing of it is there
  expect(await left(null, true)).toEqual({ left: [], sent: [] })
  expect(await left({ there: '1' }, false)).toEqual({ left: [], sent: [] })
})

test('the sign-in is over: it waits for nothing that comes late, and where only one request is not let in, it goes on', async () => {
  const app = (await loadApp('todoist'))!
  const waiting = round(async (here) => {
    const { task } = await make(here)
    await here.read('find-tasks', {})
    await here.start('task-finished', {}, { task })
  })
  const answers = { write: async () => done(TASK), read: async () => no('sign_in_needed'), happened: async () => done({ entries: [] }) }
  const over = await ended(app, waiting, { ...answers, account: async () => ({ ok: false, code: 'sign_in_needed', message: '' }) }, 100)
  // made, read, asked the start and then whose account it is; nobody can take the task away
  expect(over.asked).toBeLessThan(8)
  expect(over.result).toMatchObject({ kind: 'start', state: 'not_tried', why: 'sign_in' })

  let told = 0
  const goesOn = await ended(app, waiting, { ...answers, account: async () => ({ ok: true, name: 'acme-test', id: 'u1' }), happened: async () => done({ entries: ++told < 3 ? [] : [TASK] }) }, 100)
  expect(goesOn.result).toMatchObject({ kind: 'start', state: 'works' })
})

test('the sign-in ends right after a change: nobody looks for it again and again, and that is no difference', async () => {
  const todoist = (await loadApp('todoist'))!
  // as a system in whose search a new thing shows late
  const app = { ...todoist, actions: { ...todoist.actions, 'make-task': { ...todoist.actions['make-task']!, repeat: 'look', look: { late: '1m' } } } } as unknown as AppDescription
  const shut = async () => ({ kind: 'not_known' as const, code: 'sign_in_needed' })
  const known = await ended(app, round(async (here) => void (await make(here))), { write: async ({ action }) => (action === 'make-task' ? done(TASK) : no('sign_in_needed')), look: shut }, 100)
  expect(known).toMatchObject({ left: [{ action: 'make-task', at: 't1' }], journal: [{ action: 'make-task', isDone: true }] })
  expect(known.asked).toBeLessThan(6)
  expect(known.made).toMatchObject({ state: 'works', differences: [] })
  const lost = await ended(app, round(async (here) => void (await make(here))), { write: async () => no('answer_lost', 'not_known'), look: shut }, 100)
  expect(lost).toMatchObject({ left: [{ action: 'make-task', at: null }], journal: [{ action: 'make-task', isDone: false }] })
  expect(lost.asked).toBeLessThan(6)
})

test('a change that somebody says yes to is asked for once more with the same yes, and one that nobody has said yes to was never asked for', async () => {
  const todoist = (await loadApp('todoist'))!
  const app = { ...todoist, actions: { ...todoist.actions, 'make-task': { ...todoist.actions['make-task']!, repeat: 'key', shows: { function: 'what-it-makes' } } } } as unknown as AppDescription
  const seen: unknown[] = []
  const doors = (isThere: boolean): Partial<Doors> => ({
    shows: async () => done({ makes: 'a task' }),
    write: async ({ action, agreed }) => {
      seen.push([action, agreed])
      return action === 'make-task' && !isThere ? new Promise<never>(() => {}) : done(TASK)
    },
  })
  let journal: readonly Made[] = []
  const first = Promise.withResolvers<void>()
  const of = round(async (here) => void (await make(here)))
  const options = { app, round: of, copy: null, number: 123_456, may: { changes: true, lasts: false } }
  // the program is gone after each time that something was kept
  const kept: Array<readonly Made[]> = []
  void new Check({ ...options, doors: () => ({ ...doors(false), write: async (order) => (first.resolve(), doors(false).write!(order)) }) as Doors, journal: { write: async (made) => void kept.push(journal = structuredClone(made) as Made[]) } })
    .run({ ok: true, name: 'acme-test', id: 'u1' }, { isProgram: false, settings: {} })
  await first.promise
  expect(journal).toMatchObject([{ action: 'make-task', agreed: { makes: 'a task' }, isDone: false }])
  const after = async (made: readonly Made[]) => {
    seen.length = 0
    const check = new Check({ ...options, doors: () => doors(true) as Doors, journal: { write: async () => {} } })
    return { ...(await check.takenAway(made)), seen: [...seen] }
  }
  expect(await after(journal)).toEqual({ takenAway: 1, left: [], seen: [['make-task', { makes: 'a task' }], ['delete-task', undefined]] })
  expect(await after(kept.find(([made]) => made?.agreed === undefined)!)).toEqual({ takenAway: 0, left: [], seen: [] })
})
