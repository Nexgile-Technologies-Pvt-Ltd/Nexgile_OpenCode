/**
 * An agent was wrong for a while, and people look again at the cases that are done already (#2215), over HTTP and with real runs: which cases are taken, that two people never
 * get the same one, what stays of what they say, what becomes of a case whose data is deleted, and who may do and read what.
 */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import { forgetCase } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { answered, letterFiles, lettersIn, MovedClock, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
const usualScript = world.writer.script
let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People & { ines: TestCaller; otto: TestCaller }

beforeEach(async () => {
  clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  t = await createInstallation(world.settings(null, ['runs', 'flows', 'settings', 'usage']))
  program = await t.start({ clock })
  const endsAt = new Date(clock.now().getTime() + 400 * 86_400_000)
  people = { ...(await peopleOf(program)), ines: await addPerson(program, 'Ines', { finance: ['approver'] }, { endsAt }), otto: await addPerson(program, 'Otto', { finance: ['operator'] }, { endsAt }) }
  await lettersIn(program, letterFiles('Name a discount.'))
})
afterEach(async () => {
  world.writer.script = usualScript
  await t?.drop()
})
afterAll(() => world.stop())

const send = async (caller: TestCaller, method: string, path: string, body?: unknown, status = 200, area = 'finance') => {
  const answer = await call(program, caller, method, `/api/v1/areas/${area}${path}`, body)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const get = (caller: TestCaller, path: string, status = 200) => send(caller, 'GET', path, undefined, status)
const begin = (body: object, caller = people.olga, status = 201) => send(caller, 'POST', '/rechecks', { name: 'Letters of January', why: 'The answers named a discount that we do not give.', ...body }, status)
const next = async (caller: TestCaller, id: string, body: object = {}): Promise<string | null> => (await send(caller, 'POST', `/rechecks/${id}/next`, body)).run
const decide = (caller: TestCaller, id: string, body: object, status = 200) => send(caller, 'POST', `/rechecks/${id}/decide`, body, status)
const later = (ms: number) => clock.goTo(new Date(clock.now().getTime() + ms))
const letters = (count: number, about = 'a lamp') => Array.from({ length: count }, (_, index) => `${about} ${index}`)
const ALL = { filter: { last: '24h' } }
const events = async (): Promise<any[]> => [...(await t.owner`select type, details from area_events where area_id = 'finance' and type like 'recheck.%' order by number`)]

describe('the cases of a week in which an agent was wrong', () => {
  test('are found, shared by three people, put right, and proven', async () => {
    const wrong = await answered(program, people.olga, letters(6))
    later(3_600_000)
    // the release with the repair
    await lettersIn(program)
    const right = await answered(program, people.olga, letters(2, 'a table'))
    // the newest first
    const { releases: both } = (await get(people.olga, '/runs/choices?last=7d')).packages[0]
    expect(both).toHaveLength(2)
    const release = both[1].id as string
    const filter = { last: '7d', release }

    expect(await send(people.olga, 'POST', '/rechecks/look', { filter })).toMatchObject({ found: 6, able: 6, working: 0, elsewhere: 0, leftOut: { test: 0, deleted: 0 }, most: 10_000, filter: { release, from: expect.any(String), to: expect.any(String) } })
    const begun = await begin({ filter })
    expect(begun).toMatchObject({ name: 'Letters of January', by: { name: 'Olga' }, runs: 6, hidden: 0, counts: { open: 6, working: 0, fine: 0, repaired: 0, stays: 0 }, ended: null, may: ['look', 'change', 'end', 'more'] })
    expect((await send(people.olga, 'POST', '/rechecks/look', { filter })).elsewhere).toBe(6)

    // the oldest first, and nobody gets what somebody else has before them
    const all = await get(people.bo, `/rechecks/${begun.id}/runs`)
    expect(all.runs.map(({ run }: any) => run).toSorted()).toEqual(wrong.toSorted())
    expect(all.runs.map(({ startedAt }: any) => startedAt)).toEqual(all.runs.map(({ startedAt }: any) => startedAt).toSorted())
    const order = all.runs.map(({ run }: any) => run) as string[]
    expect([await next(people.olga, begun.id), await next(people.ines, begun.id), await next(people.ada, begun.id)]).toEqual(order.slice(0, 3))
    // whoever asks again keeps theirs
    expect(await next(people.ines, begun.id)).toBe(order[1]!)
    expect((await get(people.olga, `/rechecks/${begun.id}/runs?state=open`)).runs.slice(0, 4).map(({ held }: any) => held?.name ?? null)).toEqual(['Olga', 'Ines', 'Ada', null])

    // Olga repeats hers with the release of today, and says so
    const { releases } = await get(people.olga, `/runs/${order[0]}/repeat?step=write`)
    const again = await send(people.olga, 'POST', `/runs/${order[0]}/repeat`, { step: 'write', release: releases.find((one: any) => one.isActive ?? one.digest !== releases[0].digest)?.digest ?? releases[0].digest, reason: 'The answer named a wrong discount.' }, 200)
    await until('the end of the repeat', async () => (await get(people.olga, `/runs/${again.runId}`)).state === 'done')
    expect(await decide(people.olga, begun.id, { runs: [order[0]], outcome: 'repaired', note: 'Answered once more, and called Ms. Sommer.' })).toEqual({ decided: [order[0]], others: [], working: [] })
    // Ines leaves hers for later, and gets the next one that is free
    expect(await next(people.ines, begun.id, { after: order[1] })).toBe(order[3]!)
    expect(await decide(people.ines, begun.id, { runs: [order[3]], outcome: 'fine' })).toMatchObject({ decided: [order[3]] })
    // now it is free for Ada, who opens it from the list
    expect(await next(people.ada, begun.id, { run: order[1] })).toBe(order[1]!)
    // it cannot be put right without a word why
    expect((await decide(people.ada, begun.id, { runs: [order[1]], outcome: 'stays' }, 400)).error.fields).toEqual([expect.objectContaining({ field: 'note' })])
    await decide(people.ada, begun.id, { runs: [order[1]], outcome: 'stays', note: 'The customer has paid already, and wants to keep it.' })

    // two who say it of the same case at once: the first one stays, and the second one reads what it is
    expect(await decide(people.olga, begun.id, { runs: [order[1], order[2]], outcome: 'fine' })).toMatchObject({ decided: [order[2]], others: [{ run: order[1], outcome: 'stays', by: { name: 'Ada' } }] })
    // whoever has seen it can change it
    expect(await decide(people.olga, begun.id, { runs: [order[1]], outcome: 'repaired', was: 'stays', note: 'They took the voucher.' })).toMatchObject({ decided: [order[1]] })
    // the same press twice is one
    expect(await decide(people.olga, begun.id, { runs: [order[1]], outcome: 'repaired', was: 'stays', note: 'They took the voucher.' })).toMatchObject({ decided: [order[1]], others: [] })

    const page = await get(people.audra, `/rechecks/${begun.id}`)
    expect(page.recheck).toMatchObject({ counts: { open: 2, working: 0, fine: 2, repaired: 2, stays: 0 }, may: [] })
    expect(page.people.map(({ person, decided }: any) => [person.name, decided])).toEqual([['Olga', 3], ['Ines', 1]])
    // in an area that does not say what one person does, nobody is counted for the others, and nobody stands first for it
    await send(people.ada, 'PUT', '/settings/usage', { value: { byPerson: false }, replaces: null, reason: 'The works council wants it' })
    const counts = async (caller: TestCaller) => (await get(caller, `/rechecks/${begun.id}`)).people.map(({ person, decided }: any) => [person.name, decided])
    expect([await counts(people.audra), await counts(people.olga)]).toEqual([[['Ines', null], ['Olga', null]], [['Ines', null], ['Olga', 3]]])
    const shown = (await get(people.olga, `/rechecks/${begun.id}/runs?state=repaired`)).runs
    expect(shown).toMatchObject([
      { run: order[0], state: 'repaired', note: 'Answered once more, and called Ms. Sommer.', words: 'shown', decided: { by: { name: 'Olga' } }, repeat: { run: again.runId, state: 'done' }, version: expect.any(String), workflowTitle: 'Answer a letter' },
      { run: order[1], note: 'They took the voucher.', repeat: null },
    ])
    // on the page of the run it stands too, and an employee of the package has none of it
    expect((await get(people.audra, `/runs/${order[0]}/rechecks`)).rechecks).toMatchObject([{ id: begun.id, name: 'Letters of January', isOver: false, run: { state: 'repaired' } }])
    expect((await get(people.audra, `/runs/${right[0]}/rechecks`)).rechecks).toEqual([])

    // two are open, so the end needs a reason
    expect((await send(people.olga, 'POST', `/rechecks/${begun.id}/end`, {}, 409)).error).toMatchObject({ reason: 'left' })
    expect(await send(people.olga, 'POST', `/rechecks/${begun.id}/end`, { why: 'These two customers have moved away.' })).toMatchObject({ ended: { by: { name: 'Olga' }, why: 'These two customers have moved away.' }, may: ['again'], counts: { open: 2 } })
    expect((await decide(people.ines, begun.id, { runs: [order[4]], outcome: 'fine' }, 409)).error).toMatchObject({ reason: 'over' })
    expect((await send(people.ines, 'POST', `/rechecks/${begun.id}/next`, {}, 409)).error).toMatchObject({ reason: 'over' })
    expect(await send(people.olga, 'POST', `/rechecks/${begun.id}/again`)).toMatchObject({ ended: null })
    expect(await decide(people.ines, begun.id, { runs: [order[4], order[5]], outcome: 'fine', note: 'The discount was right here.' })).toMatchObject({ decided: [order[4], order[5]] })
    expect(await next(people.ines, begun.id)).toBeNull()
    expect(await send(people.olga, 'POST', `/rechecks/${begun.id}/end`, {})).toMatchObject({ ended: { why: null }, counts: { open: 0, fine: 4, repaired: 2 } })

    const file = await get(people.olga, `/rechecks/${begun.id}/file`)
    const lines = (file as string).trimEnd().split('\r\n')
    expect(lines[0]).toBe('run,case,workflow,version,started_at,ended_at,state,note,decided_by,decided_at,repeated_as')
    expect(lines).toHaveLength(7)
    expect(lines[1]).toContain(`,repaired,"Answered once more, and called Ms. Sommer.",Olga,`)
    expect(lines[1]!.endsWith(again.runId)).toBeTrue()
    // a page that waited in vain for an answer asks for its runs alone, also together with a state
    const some = async (more: string) => (await get(people.olga, `/rechecks/${begun.id}/runs?run=${order[3]},${order[0]},unknown${more}`)).runs.map((one: any) => one.run)
    expect([await some(''), await some('&state=fine'), await some('&state=open')]).toEqual([[order[0], order[3]], [order[3]], []])
    expect(await get(people.olga, `/rechecks/${begun.id}/file?language=de`)).toContain('In Ordnung gebracht')

    // the record of the area has all of it, and no word about a case
    const said = await events()
    expect(said.map(({ type }) => type)).toEqual(['begun', ...Array<string>(5).fill('decided'), 'ended', 'opened_again', 'decided', 'ended', 'saved', 'saved'].map((one) => `recheck.${one}`))
    expect(JSON.stringify(said)).not.toContain('Sommer')
    expect(said[5].details).toEqual({ recheck: begun.id, outcome: 'repaired', was: 'stays', runs: [order[1]] })
    expect(said[9].details).toEqual({ recheck: begun.id, runs: 6, left: 0, fine: 4, repaired: 2, stays: 0 })
    const list = await get(people.bo, '/rechecks')
    expect(list).toMatchObject({ rechecks: [{ id: begun.id, counts: { fine: 4 } }], next: null })
    expect((await get(people.bo, '/rechecks?state=open')).rechecks).toEqual([])
  })

  test('nobody gets the same case twice, however many people ask at once', async () => {
    const runs = await answered(program, people.olga, letters(40))
    const { id } = await begin(ALL)
    const team = [people.olga, people.ines, people.otto, people.ada]
    const { below } = randomFrom(2215)
    const looked: string[] = []
    await Promise.all(team.map(async (who) => {
      for (let run = await next(who, id); run !== null; run = await next(who, id)) {
        if (below(4) === 0) await Bun.sleep(below(8))
        const { decided } = await decide(who, id, { runs: [run], outcome: 'fine' })
        looked.push(...decided)
      }
    }))
    expect(looked).toHaveLength(40)
    expect(looked.toSorted()).toEqual(runs.toSorted())
    const { recheck, people: who } = await get(people.olga, `/rechecks/${id}`)
    expect(recheck.counts).toMatchObject({ open: 0, fine: 40 })
    expect(who.reduce((sum: number, { decided }: any) => sum + decided, 0)).toBe(40)
  })

  test('what somebody has before them is free again after half an hour', async () => {
    await answered(program, people.olga, letters(1))
    const { id } = await begin(ALL)
    const run = await next(people.olga, id)
    expect(run).not.toBeNull()
    expect(await next(people.ines, id)).toBeNull()
    expect(await next(people.ines, id, { run })).toBeNull()
    later(31 * 60_000)
    expect(await next(people.ines, id)).toBe(run)
  })

  test('a case that goes on waits until it is over, and what comes later can be taken in', async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    world.writer.script = async (asked) => {
      if (String(asked.input.letter).startsWith('slow')) await promise
      return (usualScript as any)(asked)
    }
    const [done] = await answered(program, people.olga, letters(1))
    const slow = (await send(people.olga, 'POST', '/workflows/letter/runs', { input: { number: 'slow-1', letter: 'slow' } }, 201)).runId as string
    expect(await send(people.olga, 'POST', '/rechecks/look', { filter: {} })).toMatchObject({ able: 2, working: 1 })
    const begun = await begin({ filter: {} })
    expect(begun.counts).toMatchObject({ open: 1, working: 1 })
    expect(await next(people.olga, begun.id)).toBe(done!)
    expect(await next(people.ines, begun.id)).toBeNull()
    expect(await decide(people.olga, begun.id, { runs: [done, slow], outcome: 'fine' })).toEqual({ decided: [done], others: [], working: [slow] })
    resolve()
    await until('the end of the slow one', async () => (await get(people.olga, `/runs/${slow}`)).state === 'done')
    expect(await next(people.ines, begun.id)).toBe(slow)

    expect(await get(people.olga, `/rechecks/${begun.id}/more`)).toEqual({ more: { able: 0, working: 0 } })
    await answered(program, people.olga, letters(3))
    expect(await get(people.olga, `/rechecks/${begun.id}/more`)).toEqual({ more: { able: 3, working: 0 } })
    expect(await send(people.olga, 'POST', `/rechecks/${begun.id}/more`)).toMatchObject({ more: 3, recheck: { runs: 5, counts: { open: 4, fine: 1 } } })
    expect(await send(people.olga, 'POST', `/rechecks/${begun.id}/more`)).toMatchObject({ more: 0, recheck: { runs: 5 } })
    // of runs that somebody ticked there is no filter that finds more, and words of a search are not kept
    const named = await begin({ runs: [done] })
    expect(await get(people.olga, `/rechecks/${named.id}/more`)).toEqual({ more: null })
    expect(named.may).toEqual(['look', 'change', 'end'])
    expect((await send(people.olga, 'POST', `/rechecks/${named.id}/more`, undefined, 409)).error).toMatchObject({ reason: 'no_filter' })
    const searched = await begin({ filter: { last: '24h', search: 'ticket' } })
    expect(searched.chosen).toMatchObject({ searched: true })
    expect(JSON.stringify(searched)).not.toContain('ticket')
  })
})

describe('what stays', () => {
  test('when the data of a case is deleted: that somebody looked, and not what they wrote', async () => {
    const [run, other] = await answered(program, people.olga, letters(2))
    const { id } = await begin(ALL)
    await decide(people.olga, id, { runs: [run, other], outcome: 'repaired', note: 'Called Mr. Winter.' })
    const [{ case_id: caseId }] = (await t.owner`select case_id from runs where id = ${run!}`) as [{ case_id: string }]
    await program.runtime.store.inArea('finance', (tx) => forgetCase(tx, caseId))
    const { runs } = await get(people.olga, `/rechecks/${id}/runs`)
    expect(runs.find((one: any) => one.run === run)).toMatchObject({ state: 'repaired', note: null, decided: { by: { name: 'Olga' } } })
    expect(runs.find((one: any) => one.run === other)).toMatchObject({ note: 'Called Mr. Winter.' })
    expect([...(await t.owner`select note from recheck_runs where run_id = ${run!}`)]).toEqual([{ note: null }])
    // somebody who writes about it later writes nothing down
    await decide(people.olga, id, { runs: [run], outcome: 'stays', was: 'repaired', note: 'Mr. Winter is angry.' })
    expect([...(await t.owner`select note, outcome from recheck_runs where run_id = ${run!}`)]).toEqual([{ note: null, outcome: 'stays' }])
    // and a new recheck does not take it
    expect(await send(people.olga, 'POST', '/rechecks/look', ALL)).toMatchObject({ found: 2, able: 1, leftOut: { deleted: 1, test: 0 } })
    expect((await begin({ runs: [run] }, people.olga, 409)).error).toMatchObject({ reason: 'nothing' })
    expect((await get(people.olga, '/rechecks')).rechecks).toHaveLength(1)
  })

  test('when two people change its name, and when an answer gets lost', async () => {
    await answered(program, people.olga, letters(1))
    const id = crypto.randomUUID()
    const begun = await begin({ ...ALL, id })
    expect(await begin({ ...ALL, id })).toEqual(begun)
    expect((await begin({ ...ALL, id }, people.otto, 409)).error).toMatchObject({ reason: 'id_taken' })
    const change = (caller: TestCaller, name: string, status = 200) => send(caller, 'PATCH', `/rechecks/${id}`, { revision: begun.revision, name, why: begun.why }, status)
    expect(await change(people.olga, 'Letters of the third week')).toMatchObject({ name: 'Letters of the third week', revision: begun.revision + 1 })
    expect(await change(people.olga, 'Letters of the third week')).toMatchObject({ revision: begun.revision + 1 })
    expect((await change(people.otto, 'Something else', 409)).error).toMatchObject({ reason: 'changed_meanwhile' })
    // the end twice is one end
    const ended = await send(people.olga, 'POST', `/rechecks/${id}/end`, { why: 'Begun by mistake.' })
    expect(await send(people.olga, 'POST', `/rechecks/${id}/end`, { why: 'Begun by mistake.' })).toEqual(ended)
    expect((await events()).map(({ type }) => type)).toEqual(['recheck.begun', 'recheck.changed', 'recheck.ended'])
    expect((await change(people.otto, 'Something else', 409)).error).toMatchObject({ reason: 'over' })
  })
})

test('who may do what', async () => {
  const [run] = await answered(program, people.olga, letters(1))
  const clerk = await addPerson(program, 'Cleo', { finance: ['employee'] }, { endsAt: new Date(clock.now().getTime() + 86_400_000) })
  const stranger = await addPerson(program, 'Sam', { sales: ['operator'] }, { endsAt: new Date(clock.now().getTime() + 86_400_000) })
  const key = await addKey(program, 'finance', 'operator')
  for (const caller of [people.bo, people.audra, people.ines, clerk, key]) await begin(ALL, caller, 403)
  await begin(ALL, stranger, 404)
  const { id } = await begin(ALL)
  await decide(people.olga, id, { runs: [run], outcome: 'repaired', note: 'Called them.' })
  for (const caller of [people.bo, people.audra, clerk, key]) {
    await decide(caller, id, { runs: [run], outcome: null, was: 'repaired' }, 403)
    await send(caller, 'POST', `/rechecks/${id}/next`, {}, 403)
  }
  for (const caller of [people.ines, people.bo, clerk]) await send(caller, 'POST', `/rechecks/${id}/end`, {}, 403)
  // an access key reads it, so that a customer can take it into a system of their own
  for (const caller of [people.bo, people.ines, people.audra, key]) expect((await get(caller, `/rechecks/${id}`)).recheck.counts.repaired).toBe(1)
  for (const path of ['/rechecks', `/rechecks/${id}`, `/rechecks/${id}/runs`, `/rechecks/${id}/file`, `/rechecks/${id}/more`, `/runs/${run}/rechecks`]) {
    await get(clerk, path, 403)
    await get(stranger, path, 404)
  }
  // the words about a case are for those who may read what stands in it
  const note = async (caller: TestCaller) => (await get(caller, `/rechecks/${id}/runs`)).runs.map((one: any) => [one.words, one.note])[0]
  expect(await note(people.olga)).toEqual(['shown', 'Called them.'])
  expect(await note(people.ines)).toEqual(['hidden', null])
  // who wrote it reads it, and no other approver does
  await decide(people.ines, id, { runs: [run], outcome: 'stays', was: 'repaired', note: 'They do not want it.' })
  const other = await addPerson(program, 'Iris', { finance: ['approver'] }, { endsAt: new Date(clock.now().getTime() + 86_400_000) })
  expect([await note(people.ines), await note(other), await note(people.olga)]).toEqual([['hidden', 'They do not want it.'], ['hidden', null], ['shown', 'They do not want it.']])
  for (const path of ['', '/runs', '/file', '/more']) await get(people.olga, `/rechecks/${crypto.randomUUID()}${path}`, 404)
  await decide(people.olga, crypto.randomUUID(), { runs: [run], outcome: 'fine' }, 404)
})

test('ten thousand runs: each press of the people who share them has its answer at once, and one more is too many', async () => {
  const [run] = await answered(program, people.olga, letters(1))
  // the same letter again and again, each in a case of its own, a second earlier than the one before. Nothing personal was written in these cases yet, as in one that a schedule began
  const copy = async (table: string, from: string, own: string): Promise<void> => {
    const [{ columns }] = [...(await t.owner`select string_agg(quote_ident(column_name), ', ') as columns from information_schema.columns where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER'`)] as [{ columns: string }]
    await t.owner.unsafe(`insert into ${table} (${columns}) select ${columns} from (select (jsonb_populate_record(x, jsonb_build_object(${own}))).* from ${from} cross join copies n where r.id = '${run}') made`)
  }
  const again = async (from: number, to: number): Promise<void> => {
    await t.owner`drop table if exists copies`
    await t.owner`create table copies as select i, ${run!} || '-' || i as id from generate_series(${from}::int, ${to}::int) i`
    await copy('cases', 'cases x join runs r on r.area_id = x.area_id and r.case_id = x.id', "'id', n.id, 'key', 'letter-' || n.i, 'run_id', n.id, 'data_key', null")
    await copy('runs', 'runs r join runs x on x.area_id = r.area_id and x.id = r.id', "'id', n.id, 'case_id', n.id, 'created_at', x.created_at - n.i * interval '1 second'")
    await t.owner`drop table copies`
    // as in a company where they came one by one. Of the runs of the recheck itself, PostgreSQL knows nothing yet
    await t.owner`analyze cases, runs, run_facts`
  }
  await again(1, 9_999)
  const took: Record<string, number> = {}
  const timed = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    const begun = performance.now()
    try { return await work() } finally { took[what] = Math.round(performance.now() - begun) }
  }
  const { filter } = await timed('look', () => send(people.olga, 'POST', '/rechecks/look', ALL))
  const { id } = await timed('begin', () => begin({ filter }))
  const page = await timed('page', () => get(people.olga, `/rechecks/${id}`))
  expect(page.recheck).toMatchObject({ runs: 10_000, counts: { open: 10_000 } })
  const first = (await timed('next', () => next(people.olga, id)))!
  await timed('later', () => next(people.olga, id, { after: first }))
  const { runs } = await timed('list', () => get(people.olga, `/rechecks/${id}/runs?after=9000&limit=100`))
  await timed('hundred', () => decide(people.olga, id, { runs: runs.map((one: any) => one.run), outcome: 'repaired', note: 'The difference is paid with the next bill.' }))
  await timed('more', () => get(people.olga, `/rechecks/${id}/more`))
  const said = await timed('state', () => get(people.olga, `/rechecks/${id}/runs?state=repaired&limit=100`))
  expect(new Set(said.runs.map((one: any) => one.note))).toEqual(new Set(['The difference is paid with the next bill.']))
  expect(said.runs).toHaveLength(100)
  expect(((await timed('file', () => get(people.olga, `/rechecks/${id}/file`))) as string).trimEnd().split('\r\n')).toHaveLength(10_001)
  // on 2 January 2027 it took half a second to begin, a third of one to say it of a hundred, a quarter for the file, and under a tenth for each of the others
  expect(Object.entries(took).filter(([, ms]) => ms > 5_000)).toEqual([])
  await again(10_000, 10_000)
  expect((await begin({ filter }, people.olga, 409)).error).toMatchObject({ reason: 'too_many' })
}, 120_000)
