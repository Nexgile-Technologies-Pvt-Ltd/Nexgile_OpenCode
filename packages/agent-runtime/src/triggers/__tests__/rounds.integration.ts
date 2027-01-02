/** Two programs that answer each other, and a workflow that starts itself (`../rounds.ts`): the row is seen, its next run waits for a person, and nothing is lost. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { AppEntry } from '../../contracts/index.ts'
import { thingNames } from '../../ledger/things.ts'
import { liftStopIn } from '../../stops/index.ts'
import { addDoneThings, deleteOldRounds, endCircles, listOpenStops, putConnection } from '../../store/index.ts'
import { MOST_LEVELS_MADE, USUAL_IN_A_ROW } from '../rounds.ts'
import { KEYS, StartsWorld, type TestArea, workflow } from './world.ts'

const MINUTE = 60_000
const nameOf = thingNames(KEYS)

/** A package that hears of a task. `limit` and `about` are those of its start. */
const waits = ({ id = 'answers', more = '' } = {}): Record<string, string> => ({
  ...workflow({ id, key: '${input.order}', triggers: `- { id: came, kind: app, connection: to-do, start: task-finished, version: "1", input: { order: "\${output.title}" }${more && `, ${more}`} }` }),
  'connections.yaml': 'connections:\n  to-do: { kind: app, app: todoist, title: Tasks, access: itself }\n',
})

let world: StartsWorld
let area: TestArea
let entries: AppEntry[]
let number: number
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  entries = []
  number = 0
  area.happened = async ({ since }) => ({ ok: true, system: 'Todoist', entries: entries.filter(({ at }) => at.getTime() >= since.getTime() - 1000), more: false, hasUntil: false, unread: 0 })
  await area.inArea((tx) => putConnection(tx, { name: 'to-do', kind: 'app', settings: { app: 'todoist', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() }))
})
afterEach(async () => {
  await world.sql`update areas set closed_at = now() where id = ${area.id}`
})

interface Stands { id: string; order: string; rounds: number | null; levels: number | null; held: string | null }
/** All runs, as they began. One that is held begins a new row. */
const runs = async (): Promise<Stands[]> =>
  [...(await world.sql`
    select r.id, c.key as order, s.rounds, s.levels, (select reason from stops p where p.area_id = r.area_id and p.covers = 'run' and p.target = r.id and p.ended_at is null) as held
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id left join start_rounds s on s.area_id = r.area_id and s.run_id = r.id where r.area_id = ${area.id} order by r.started_at, r.id`)]
/** Something new comes there `after` so long, and the system is asked. The runs that it began. */
async function comes(things: NonNullable<AppEntry['things']>, { after = 5 * MINUTE, isAutomatic }: { after?: number; isAutomatic?: true } = {}): Promise<Stands[]> {
  const before = new Set((await runs()).map(({ id }) => id))
  await area.clock.advance(after)
  const title = `T-${++number}`
  entries.push({ name: title, at: area.clock.now(), output: { task: title, title, finishedAt: area.clock.now().toISOString(), priority: 'normal', ...(isAutomatic && { isAutomatic }) }, things })
  await area.clock.advance(Math.max(0, 5 * MINUTE - after))
  await area.program.asker.begin()
  await area.program.asker.idle()
  return (await runs()).filter(({ id }) => !before.has(id))
}
/** An action of the run changes this there, now. */
const works = (runId: string, name: string, isMade = false) =>
  area.inArea((tx) => addDoneThings(tx, { runId, things: [{ thing: nameOf(name), isMade }], sentAt: area.clock.now(), doneAt: area.clock.now() }))
/** An action of the run has done something somewhere, over a connection that says nothing about it. */
async function acts(runId: string, state: 'done' | 'failed' | 'answered' = 'done'): Promise<void> {
  const [id, at] = [crypto.randomUUID(), area.clock.now()]
  const mine = world.sql`area_id = ${area.id} and id = ${id}`
  await world.sql`insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, claimed_at) values (${area.id}, ${id}, ${runId}, ${id}, 'book', ${id}, 'd', ${at})`
  await world.sql`update action_attempts set state = 'sent', sends = 1, sent_at = ${at}, answered_at = ${state === 'answered' ? at : null} where ${mine}`
  if (state !== 'answered') await world.sql`update action_attempts set state = ${state}, ended_at = ${at} where ${mine}`
}
const ready = async (files = waits(), name?: string) => {
  await area.activate(files, name ? { name } : {})
  await area.program.asker.begin()
  await area.program.asker.idle()
}
const given = () => area.program.keeper.idle().then(() => area.program.given.length)
const lift = (runId: string) => area.inArea(async (tx) => liftStopIn(tx, area.clock, (await listOpenStops(tx)).find(({ target }) => target === runId)!.id, 'That is right', { kind: 'person', id: 'otto' }))
const CONVERSATION = [{ name: 'mail/conversation/c-1', isItself: false }]

describe('two programs that answer each other', () => {
  test('are held after so many runs in a row: the next one is there, waits, and somebody hears of it once', async () => {
    await ready()
    for (let i = 0; i < USUAL_IN_A_ROW; i++) {
      const [run, ...more] = await comes(CONVERSATION)
      expect([more, run!.held, run!.rounds ?? 0]).toEqual([[], null, i])
      await works(run!.id, 'mail/conversation/c-1')
    }
    expect(await given()).toBe(USUAL_IN_A_ROW)
    const [held] = await comes(CONVERSATION)
    expect(held!.held).toStartWith(`This would be run ${USUAL_IN_A_ROW + 1} in a row about the same thing.`)
    const troubles = await area.troubles()
    expect(troubles.map(({ code, about }) => [code, about])).toEqual([['start.in_circles', { trigger: 'orders.answers.came' }]])
    expect(troubles[0]!.message).toContain(held!.id)
    // other conversations have nothing to do with it
    const [other] = await comes([{ name: 'mail/conversation/c-2', isItself: false }])
    expect([other!.held, other!.rounds]).toEqual([null, null])
    // a person has looked at it and lets it go on. So there is nothing more to read
    expect(await lift(held!.id)).toBe('lifted')
    expect(await area.troubles()).toEqual([])
  }, 60_000)

  test('the operators read it as long as one run of this start is held, whoever ends it', async () => {
    await ready(waits({ more: 'limit: { in_a_row: 1 }' }))
    const held = []
    for (const name of ['mail/conversation/c-1', 'mail/conversation/c-2']) {
      const thing = [{ name, isItself: false }]
      const [run] = await comes(thing)
      await works(run!.id, name)
      held.push((await comes(thing))[0]!)
    }
    expect(held.map((run) => run.held !== null)).toEqual([true, true])
    await lift(held[0]!.id)
    await area.inArea((tx) => endCircles(tx))
    expect((await area.troubles()).map(({ code }) => code)).toEqual(['start.in_circles'])
    // the other one is canceled, and its stop stays where it is
    await world.sql`update runs set state = 'canceled', ended_at = ${area.clock.now()} where area_id = ${area.id} and id = ${held[1]!.id}`
    await area.inArea((tx) => endCircles(tx))
    expect(await area.troubles()).toEqual([])
  })

  test('a person lets the held run go on, and its row begins anew', async () => {
    await ready(waits({ more: 'limit: { in_a_row: 2 }' }))
    for (const want of [null, null, 'This would be run 3 in a row']) {
      const [run] = await comes(CONVERSATION)
      expect(run!.held?.slice(0, 28) ?? null).toBe(want)
      await works(run!.id, 'mail/conversation/c-1')
    }
    const held = (await runs()).at(-1)!
    expect(await lift(held.id)).toBe('lifted')
    const [next] = await comes(CONVERSATION)
    expect([next!.rounds, next!.held]).toEqual([1, null])
    await works(next!.id, 'mail/conversation/c-1')
    expect((await comes(CONVERSATION))[0]!.held).toStartWith('This would be run 3 in a row')
  })

  test('sooner when the system says of each one that a program has written it, unless the package says a number', async () => {
    const automatic = { isAutomatic: true } as const
    await ready()
    await ready(waits({ more: 'limit: { in_a_row: 7 }' }), 'patient')
    const held = { orders: 0, patient: 0 }
    for (let i = 1; i <= 8; i++) {
      for (const run of await comes(CONVERSATION, automatic)) {
        const [{ package: name }] = (await world.sql`select package from runs where area_id = ${area.id} and id = ${run.id}`) as [{ package: 'orders' | 'patient' }]
        if (run.held && held[name] === 0) held[name] = i
        if (!run.held) await works(run.id, 'mail/conversation/c-1')
      }
    }
    expect(held).toEqual({ orders: 6, patient: 8 })
  })

  test('two workflows that keep two systems alike are one row', async () => {
    await ready(waits({ more: 'limit: { in_a_row: 3 }' }))
    await ready(waits({ more: 'limit: { in_a_row: 3 }' }), 'back')
    const there = ['tasks/1', 'issues/1'] as const
    let [run] = await comes([{ name: there[0], isItself: true }])
    for (let i = 1; i < 4; i++) {
      await works(run!.id, there[i % 2]!)
      ;[run] = await comes([{ name: there[i % 2]!, isItself: true }])
      expect([run!.rounds, run!.held !== null]).toEqual(i === 3 ? [0, true] : [i, false])
    }
  })
})

describe('is no row', () => {
  test('when somebody writes often and no run does anything there', async () => {
    await ready(waits({ more: 'limit: { in_a_row: 1 }' }))
    for (let i = 0; i < 5; i++) expect((await comes(CONVERSATION))[0]!.held).toBeNull()
  })

  test('when somebody takes more than ten minutes now and then', async () => {
    await ready(waits({ more: 'limit: { in_a_row: 3 }' }))
    for (const after of [5, 5, 5, 11, 5, 5, 11]) {
      const [run] = await comes(CONVERSATION, { after: after * MINUTE })
      expect(run!.held).toBeNull()
      await works(run!.id, 'mail/conversation/c-1')
    }
  })

  test('when what came is older than the work', async () => {
    await ready(waits({ more: 'limit: { in_a_row: 1 }' }))
    const [first] = await comes(CONVERSATION)
    await area.clock.advance(4 * MINUTE)
    await works(first!.id, 'mail/conversation/c-1')
    entries.push({ name: 'older', at: new Date(area.clock.now().getTime() - 2 * MINUTE), output: { task: 'older', title: 'older', finishedAt: '', priority: 'normal' }, things: CONVERSATION })
    await area.clock.advance(MINUTE)
    await area.program.asker.begin()
    await area.program.asker.idle()
    expect((await runs()).map(({ held, rounds }) => [held, rounds])).toEqual([[null, null], [null, null]])
  })
})

describe('a workflow that starts itself', () => {
  test('is held when each run has made what begins the next one, also when that is never the same thing', async () => {
    await ready()
    let [run] = await comes([{ name: 'tasks/0', isItself: true }])
    for (let level = 1; level <= MOST_LEVELS_MADE; level++) {
      await works(run!.id, `tasks/${level}`, true)
      ;[run] = await comes([{ name: `tasks/${level}`, isItself: true }], { after: 0 })
      expect([run!.levels, run!.held !== null]).toEqual(level === MOST_LEVELS_MADE ? [0, true] : [level, false])
    }
    expect(run!.held).toStartWith('This run began because another run had just made what it is about')
  })

  test('a thing that a run has made and somebody works on later is no level', async () => {
    await ready()
    const [run] = await comes([{ name: 'tasks/0', isItself: true }])
    await works(run!.id, 'tasks/1', true)
    const [next] = await comes([{ name: 'tasks/1', isItself: true }], { after: 3 * MINUTE })
    expect([next!.rounds, next!.levels]).toEqual([1, 0])
  })
})

describe('`about`', () => {
  const shop = (more: string) => workflow({ id: 'returns', key: '${run.id}', triggers: `- { id: web, kind: api, ${more} }` })

  test('says for a start by a program what it is about, and the work of the run counts for it', async () => {
    await area.activate(shop('about: "${input.order}", limit: { in_a_row: 2 }'))
    const order = async (value: string) => {
      const id = await area.started({ order: value })
      await acts(id)
      await area.clock.advance(MINUTE)
      return (await runs()).find((run) => run.id === id)!
    }
    const [first, second, third] = [await order('A-1'), await order('A-1'), await order('A-1')]
    expect([first, second, third].map(({ rounds, held }) => [rounds, held !== null])).toEqual([[0, false], [1, false], [0, true]])
    const other = await order('A-2')
    expect([other.rounds, other.held]).toEqual([0, null])
    const rows = (await world.sql`select about from start_rounds where area_id = ${area.id}`) as Array<{ about: string }>
    expect(rows.every(({ about }) => /^[0-9a-zA-Z_-]{20,}$/.test(about) && !about.includes('A-1'))).toBeTrue()
  })

  test('counts nothing without work, nothing that failed, and nothing without a value', async () => {
    await area.activate(shop('about: "${input.note}", limit: { in_a_row: 1 }'))
    const held = async () => (await runs()).filter((run) => run.held !== null).length
    for (const note of ['A-1', 'A-1', ' ', ' ', undefined, undefined]) {
      const id = await area.started({ order: 'x', ...(note !== undefined && { note }) })
      await acts(id, note === 'A-1' ? 'failed' : 'done')
    }
    expect(await held()).toBe(0)
    // the system has said yes, and the look at it is not over yet
    await acts(await area.started({ order: 'x', note: 'A-1' }), 'answered')
    await area.started({ order: 'x', note: 'A-1' })
    expect(await held()).toBe(1)
  })

  test('counts the work of an inner run, a repeat and a new try for the run that they belong to', async () => {
    await area.activate(shop('about: "${input.order}", limit: { in_a_row: 3 }'))
    const like = (id: string, more: object) => world.sql`insert into runs select (jsonb_populate_record(null::runs, to_jsonb(r) || ${JSON.stringify(more)}::text::jsonb)).* from runs r where area_id = ${area.id} and id = ${id}`
    const begins = async () => {
      const id = await area.started({ order: 'A-1' })
      return (await runs()).find((run) => run.id === id)!
    }
    const first = await begins()
    await like(first.id, { id: `${first.id}-inner`, parent_run_id: first.id })
    await like(first.id, { id: `${first.id}-inner-inner`, parent_run_id: `${first.id}-inner` })
    await acts(`${first.id}-inner-inner`)
    const second = await begins()
    expect(second.rounds).toBe(1)
    await like(second.id, { id: `${second.id}-again`, repeats_run_id: second.id, origin_run_id: second.id, origin_at: area.clock.now(), repeats_from: 'done' })
    await acts(`${second.id}-again`)
    expect((await begins()).rounds).toBe(2)
  })
})

test('an inner run and a new try work for the run that they belong to', async () => {
  await ready(waits({ more: 'limit: { in_a_row: 2 }' }))
  for (let i = 0; i < 3; i++) {
    const [run] = await comes(CONVERSATION)
    expect([run!.rounds ?? 0, run!.held !== null]).toEqual(i === 2 ? [0, true] : [i, false])
    const inner = `${run!.id}-inner`
    await world.sql`insert into runs select (jsonb_populate_record(null::runs, to_jsonb(r) || ${JSON.stringify({ id: inner, parent_run_id: run!.id })}::text::jsonb)).* from runs r where area_id = ${area.id} and id = ${run!.id}`
    await works(inner, 'mail/conversation/c-1')
  }
})

test('what is a day old is deleted, and nothing younger', async () => {
  await ready(waits({ more: 'limit: { in_a_row: 9 }' }))
  for (const after of [5, 5]) await works((await comes(CONVERSATION, { after: after * MINUTE }))[0]!.id, 'mail/conversation/c-1')
  const before = area.clock.now()
  expect(await area.inArea((tx) => deleteOldRounds(tx, before))).toBe(1)
  expect(await area.inArea((tx) => deleteOldRounds(tx, new Date(before.getTime() + 1)))).toBe(2)
})
