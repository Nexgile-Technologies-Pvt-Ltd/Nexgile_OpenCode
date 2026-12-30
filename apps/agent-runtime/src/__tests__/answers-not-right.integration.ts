/**
 * Somebody says what was wrong about an answer out of tables (DAT-6): it goes to whoever answers for the meaning of its numbers and tables, once, and
 * without a word of the case.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { tellNotRightAgain } from '@nexgile/agent-runtime/quality'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { asker, asks, figuresClock, figuresIn, FiguresWorld } from './figures-world.ts'
import type { Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let world: FiguresWorld
let t: TestInstallation
let program: Program
let lena: Talker
let dora: Talker
let olaf: Talker
beforeAll(async () => {
  world = await FiguresWorld.open({ orders: 60 })
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat,', 'features: [quality, chat,'))
  program = await t.start({ fetch: world.desk.fetch, clock: figuresClock(), env: world.env })
  await figuresIn(program)
  const all = () => program
  ;[lena, dora, olaf] = await Promise.all([asker(all, 'Lena', ['finance-lead', 'finance-head', 'sales-head'], { email: 'lena@acme.test' }), asker(all, 'Dora', ['sales-de']), asker(all, 'Olaf', ['operator', 'finance-lead'])])
  world.desk.script = asks("SELECT turnover FROM order WHERE during('last year')")
})
afterAll(async () => {
  await t?.drop()
  await world?.stop()
})
beforeEach(async () => {
  await t.owner`delete from run_marks`
  await t.owner`delete from notices`
})

/** Asks, and gives the run of the answer. */
async function ask(who: Talker, words = 'What was the turnover of Muster GmbH last year?'): Promise<string> {
  const { run, state } = await who.answer(await who.begin(words))
  expect(state).toBe('answered')
  await until('the end of the run', async () => (await t.owner`select 1 from runs where id = ${run} and ended_at is not null`).length > 0)
  return run
}
const mark = (who: Talker, run: string, body: object) => who.ask('PUT', `/runs/${run}/mark`, body)
const listed = async (who: Talker) => (await who.ask('GET', '/answers-not-right')).body
const saw = (who: Talker, entry: string, upTo: string) => who.ask('POST', `/answers-not-right/figures/${entry}/seen`, { upTo })
const notices = async () => (await t.owner`select person_id as person, about, kind from notices order by person_id`) as Array<{ person: string; about: string; kind: string }>

describe('an answer that was not right', () => {
  test('stands beside the mark, and goes to the owners of its number and its table', async () => {
    const run = await ask(dora)
    expect((await mark(dora, run, { good: false, wrong: 'time', why: 'The year of Muster GmbH ends in June' })).status).toBe(204)
    const { marks, ofTables } = (await olaf.ask('GET', `/runs/${run}/quality`)).body
    expect(ofTables).toBe(true)
    expect(marks).toMatchObject([{ good: false, wrong: 'time', isMine: false }])

    const { entries, more } = await listed(lena)
    expect(more).toBe(false)
    expect(entries.map(({ entry, times, owner, mayEnd }: any) => ({ entry, times, owner, mayEnd })).toSorted((a: any, b: any) => (a.entry.kind < b.entry.kind ? -1 : 1))).toEqual([
      { entry: { kind: 'number', id: 'turnover' }, times: { number: 0, time: 1, rows: 0 }, owner: 'finance-head', mayEnd: true },
      { entry: { kind: 'object', id: 'order' }, times: { number: 0, time: 1, rows: 0 }, owner: 'sales-head', mayEnd: true },
    ])
    // one for each of the two owners, who are the same person here
    expect(await notices()).toEqual(Array(2).fill({ person: lena.who.id, about: 'map', kind: 'not_right' }))
  })

  test('nothing of the case stands in what the owner gets', async () => {
    const run = await ask(dora)
    await mark(dora, run, { good: false, wrong: 'rows', why: 'Muster GmbH is missing' })
    const kept = JSON.stringify([await t.owner`select to_jsonb(a) as a from answers_not_right a`, await t.owner`select to_jsonb(n) as n from notices n`, await listed(lena)])
    for (const word of ['Muster', 'turnover of', 'missing', 'last year']) expect(kept).not.toContain(word)
  })

  test('a second person adds to the same line, and nobody is told twice until the owner has looked at it', async () => {
    const [first, second] = [await ask(dora), await ask(olaf)]
    await mark(dora, first, { good: false, wrong: 'time' })
    await mark(olaf, second, { good: false, wrong: 'number' })
    const { entries } = await listed(lena)
    expect(entries.map(({ times }: any) => times)).toEqual([{ number: 1, time: 1, rows: 0 }, { number: 1, time: 1, rows: 0 }])
    expect(await notices()).toHaveLength(2)
    for (const { entry, lastAt } of entries) expect((await saw(lena, `${entry.kind}/${entry.id}`, lastAt)).status).toBe(204)
    expect((await listed(lena)).entries).toEqual([])
    await mark(dora, await ask(dora), { good: false, wrong: 'time' })
    expect(await notices()).toHaveLength(4)
  })

  test('an owner who says it of an answer of their own has it in the list, and gets no email about it', async () => {
    await mark(lena, await ask(lena), { good: false, wrong: 'number' })
    expect((await listed(lena)).entries).toHaveLength(2)
    expect(await notices()).toEqual([])
  })

  test('its owner leaves before they have looked at it: whoever follows them hears it, and nobody twice', async () => {
    const again = () => program.runtime.store.inArea('finance', (tx) => tellNotRightAgain(tx, program.runtime.clock.now()))
    const troubles = async () => (await t.owner`select about ->> 'owner' as owner, times from troubles where code = 'map.nobody' order by 1`) as Array<{ owner: string; times: number }>
    const run = await ask(dora)
    await mark(dora, run, { good: false, wrong: 'time' })
    await again()
    expect(await notices()).toHaveLength(2)
    await t.owner`update area_roles set role = 'was-' || role where person_id = ${lena.who.id} and role in ('finance-head', 'sales-head')`
    try {
      for (let round = 0; round < 2; round++) await again()
      expect([(await notices()).length, await troubles()]).toEqual([2, [{ owner: 'finance-head', times: 1 }, { owner: 'sales-head', times: 1 }]])
      // a second answer while nobody is there is one more time that somebody was missing
      await mark(olaf, await ask(olaf), { good: false, wrong: 'time' })
      const nora = await asker(() => program, 'Nora', ['finance-head'], { email: 'nora@acme.test' })
      for (let round = 0; round < 2; round++) await again()
      expect((await notices()).filter(({ person }) => person !== lena.who.id)).toEqual([{ person: nora.who.id, about: 'map', kind: 'not_right' }])
      expect((await listed(nora)).entries[0]).toMatchObject({ entry: { kind: 'number', id: 'turnover' }, times: { time: 2 }, mayEnd: true })
      await t.owner`delete from area_roles where person_id = ${nora.who.id}`
    } finally {
      await t.owner`update area_roles set role = substr(role, 5) where person_id = ${lena.who.id} and role like 'was-%'`
      await t.owner`delete from troubles where code = 'map.nobody'`
    }
  })

  test('many who say it at the same moment write one email', async () => {
    const runs = [await ask(dora), await ask(olaf), await ask(lena)]
    await Promise.all(runs.map((run, index) => mark([dora, olaf, lena][index]!, run, { good: false, wrong: 'rows' })))
    expect((await listed(lena)).entries[0].times).toEqual({ number: 0, time: 0, rows: 3 })
    // one for each owner at most: whoever said it first is not told, also when that is the owner
    expect((await notices()).length).toBeLessThanOrEqual(2)
    expect(await t.owner`select entry from answers_not_right where message_id is not null`).toHaveLength(2)
  })

  test('the same person changes it, adds a line, and takes it back', async () => {
    const run = await ask(dora)
    await mark(dora, run, { good: false, wrong: 'time' })
    const [{ entry, lastAt }] = (await listed(lena)).entries
    await saw(lena, `${entry.kind}/${entry.id}`, lastAt)
    await mark(dora, run, { good: false, wrong: 'time', why: 'One word more' })
    expect((await listed(lena)).entries).toHaveLength(1)
    await mark(dora, run, { good: false, wrong: 'number' })
    expect((await listed(lena)).entries.map(({ times }: any) => times)).toEqual([{ number: 1, time: 0, rows: 0 }, { number: 1, time: 0, rows: 0 }])
    await mark(dora, run, { good: true })
    expect((await listed(lena)).entries).toEqual([])
    await mark(dora, run, { good: false, wrong: 'number' })
    expect((await dora.ask('DELETE', `/runs/${run}/mark`)).status).toBe(204)
    expect((await listed(lena)).entries).toEqual([])
  })

  test('a mark that says nothing about it goes to nobody, and a good answer has nothing wrong', async () => {
    const run = await ask(dora)
    await mark(dora, run, { good: false, why: 'No' })
    expect((await listed(lena)).entries).toEqual([])
    expect((await mark(dora, run, { good: true, wrong: 'time' })).status).toBe(400)
    expect((await mark(dora, run, { good: false, wrong: 'colour' })).status).toBe(400)
  })

  test('only the owner says that they have looked at it, and what came later stays', async () => {
    await mark(dora, await ask(dora), { good: false, wrong: 'time' })
    const before = (await listed(olaf)).entries[0]
    expect(before.mayEnd).toBe(false)
    const path = `${before.entry.kind}/${before.entry.id}`
    expect((await saw(olaf, path, before.lastAt)).status).toBe(404)
    await mark(olaf, await ask(olaf), { good: false, wrong: 'number' })
    expect((await saw(lena, path, before.lastAt)).status).toBe(204)
    expect((await listed(lena)).entries.find(({ entry }: any) => `${entry.kind}/${entry.id}` === path).times).toEqual({ number: 1, time: 0, rows: 0 })
    expect((await saw(lena, path, before.lastAt)).status).toBe(404)
    const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['map.answers_seen'] }))
    expect(events[0]).toMatchObject({ actor: { id: lena.who.id }, details: { package: 'figures', entry: `${before.entry.kind}/${before.entry.id}`, answers: 1 } })
  })

  test('whoever has a role of the package alone sees the entry, and the runs of nobody else', async () => {
    const run = await ask(dora)
    await mark(dora, run, { good: false, wrong: 'time' })
    expect((await listed(olaf)).entries[0].runs).toEqual([run])
    expect((await listed(dora)).entries[0].runs).toEqual([run])
    expect((await listed(lena)).entries[0].runs).toEqual([])
  })

  test('somebody of another area gets nothing', async () => {
    await mark(dora, await ask(dora), { good: false, wrong: 'time' })
    const grace = await addPerson(program, 'Grace', { sales: ['administrator'] })
    for (const [method, path, body] of [['GET', '/answers-not-right', undefined], ['POST', '/answers-not-right/figures/number/turnover/seen', { upTo: new Date().toISOString() }]] as const) {
      expect((await call(program, grace, method, `/api/v1/areas/finance${path}`, body)).status).toBe(404)
    }
  })
})
