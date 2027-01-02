/**
 * A person asks what the company has about them, or that it is deleted: from the day the request came to the day it was done, through every place in which
 * the Runtime keeps something, on PostgreSQL (GRD-2, #2180, docs/agents/requests-of-people.md).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { EDDIE } from '../../knowledge-bases/__tests__/world.ts'
import { deleteOldPersonRequests, endLegalHold, FIND_PLACES, type FindPlace, putLegalHold } from '../../store/index.ts'
import { type RequestRefusal, RequestRefused } from '../index.ts'
import { todayIn } from '../times.ts'
import { AREA, asAda, asOperator, DAY, PETRA, type RequestsWorld, requestsWorld } from './world.ts'

let x: RequestsWorld
beforeEach(async () => void (x = await requestsWorld()))
afterEach(() => x?.drop())

const refusal = async (work: Promise<unknown>): Promise<RequestRefusal | null> => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (err === null) return null
  if (!(err instanceof RequestRefused)) throw err
  return err.code
}
const ACTOR = PETRA
/** The day where the area is (`world.ts`): between 22:00 or 23:00 and midnight in UTC it is another one there. */
const today = () => todayIn('Europe/Berlin', new Date(x.w.clock.now()))
const seen = async (number: number) => ({ version: await x.version(number) })
const prove = async (number: number) => x.desk.prove(AREA, number, { ...(await seen(number)), how: 'known_contact' }, ACTOR)
/** Says yes to everything that was found, in every place. */
const deleteAll = async (number: number) => {
  for (const place of FIND_PLACES) await x.desk.decide(AREA, number, { ...(await seen(number)), place, ids: null, as: 'delete' }, asAda, ACTOR)
}
const closeByHand = async (number: number) => {
  for (const place of ['connection:crm', 'studio', 'copies']) await x.desk.place(AREA, number, { ...(await seen(number)), place, state: 'nothing' }, ACTOR)
}
const answer = async (number: number, how: 'done' | 'partly' | 'refused' = 'done', why: 'law_keeps' | 'legal_case' | 'not_proven' | null = null) => x.desk.answer(AREA, number, { ...(await seen(number)), answer: how, why, words: null }, ACTOR)

/** Something of Ada Example in every place, and something of somebody else beside it. */
async function everywhere() {
  const [ada, bo] = [await x.addCase({ customer: 'Ada Example', to: 'ada@example.test' }), await x.addCase({ customer: 'Bo Example' })]
  const about = await x.addMemory('ada@example.test', ['She wants letters, no calls.', 'She pays in May.'])
  const other = await x.addMemory('C-2', ['He asked for Ada Example.', 'He pays in June.'])
  await x.addProposal(other, bo, 'Ada Example is his neighbour.')
  await x.addKept(ada, 'last_customer', 'Ada Example')
  await x.addKept(bo, 'last_street', 'Main street')
  await x.addToList(bo, 'ada@example.test')
  await x.addToList(bo, 'bo@example.test')
  await x.addDocument('help', 'letters/ada', 'Letter to Ada Example of May.')
  await x.addDocument('help', 'letters/bo', 'Letter to Bo Example of May.')
  // one names her itself, one only in the words that somebody has marked as its answer, and one not at all
  await x.w.questions.add(AREA, EDDIE, 'help', { question: 'What did Ada Example buy?', right: [{ document: 'letters/bo', text: null }] })
  await x.w.questions.add(AREA, EDDIE, 'help', { question: 'Who got a letter in May?', right: [{ document: 'letters/ada', text: 'Letter to Ada Example of May.' }] })
  await x.w.questions.add(AREA, EDDIE, 'help', { question: 'Where does the other letter go?', right: [{ document: 'letters/bo', text: null }] })
  await x.addChannelPerson('p-ada', 'Ada Example')
  await x.addChannelPerson('p-bo', 'Bo Example')
  return { ada, bo, about, other }
}
const rows = async (table: string): Promise<number> => ((await x.w.sql.unsafe(`select count(*)::int as n from ${table}`)) as [{ n: number }])[0].n

describe('a request about the data of a person', () => {
  test('a request to delete goes through every place, and the record has the day it came and the day it was done', async () => {
    const { ada } = await everywhere()
    const number = await x.add()
    await prove(number)
    await x.round()

    expect(await x.finds(number)).toEqual([
      'bases found: letters/ada', 'bases found: What did Ada Example buy?', 'bases found: Who got a letter in May?', 'cases found: event', 'channels found: Ada Example', 'kept found: last_customer', 'kept found: seen: ada@example.test', 'memory found: entry 1', 'memory found: entry 2', 'memory found: entry 1', 'memory found: proposal',
    ].toSorted((a, b) => (a.split(' ')[0]! < b.split(' ')[0]! ? -1 : a.split(' ')[0]! > b.split(' ')[0]! ? 1 : 0)))
    expect((await x.get(number)).places).toMatchObject({ looked: { cases: { state: 'looked' }, memory: { state: 'looked' }, kept: { state: 'looked' }, bases: { state: 'looked' }, channels: { state: 'looked' } }, events: 0, accounts: 0 })

    // nothing is deleted before somebody has said so, and nothing can be called done
    expect(await refusal(answer(number))).toBe('undecided')
    expect(await rows('kept_values')).toBeGreaterThan(1)
    await deleteAll(number)
    expect(await refusal(answer(number))).toBe('not_gone')
    x.w.later(3 * DAY)
    await x.round()
    expect((await x.finds(number)).map((one) => one.split(':')[0]!)).toEqual(['bases gone', 'bases gone', 'bases gone', 'cases gone', 'channels gone', 'kept gone', 'kept gone', 'memory gone', 'memory gone', 'memory gone', 'memory gone'])
    expect(await refusal(answer(number))).toBe('by_hand')
    await closeByHand(number)
    expect(await answer(number)).toEqual({ isOver: true })

    // what is left of it: the days, the kind and the answer, and nobody's name
    const over = await x.get(number)
    expect(over).toMatchObject({ state: 'over', who: null, answer: 'done', answered: today(), done: today() })
    expect(over.came < over.done!).toBe(true)
    expect(await rows('person_request_finds')).toBe(0)
    const events = (await x.events()).filter(({ type }) => type.startsWith('request.'))
    expect(events.map(({ type }) => type).filter((type, i, all) => type !== all[i - 1])).toEqual(['request.received', 'request.proven', 'request.looked', 'request.decided', 'request.looked', 'request.place', 'request.answered', 'request.done'])
    expect(events[0]!.details).toMatchObject({ request: number, what: 'delete', laws: ['ccpa'], came: over.came, by: 'letter' })
    expect(events.at(-1)!.details).toEqual({ request: number, day: over.done! })
    expect(JSON.stringify(events)).not.toContain('Ada')
    expect(JSON.stringify(events)).not.toContain('ada@')

    // and whoever asks once more hears that nothing is there, but for the one of somebody else
    const again = await x.add({ what: 'know' })
    await prove(again)
    await x.round()
    expect(await x.finds(again)).toEqual([])
    expect(((await x.w.sql`select data_key is null and data_key_destroyed_at is not null as gone from cases where id = ${ada.caseId}`) as [{ gone: boolean }])[0].gone).toBe(true)
    // of the others nothing went
    expect([await rows('kept_values'), await rows('channel_people'), await rows('agent_memory_state'), await rows('kept_entries'), await rows('knowledge_questions'), await rows('knowledge_marks')]).toEqual([2, 1, 1, 1, 1, 1])
  }, 60_000)

  test('an address and a name that were copied with signs that nobody sees find the same, also what is kept only as a digest', async () => {
    await everywhere()
    const first = await x.add()
    const number = await x.add({ who: { name: 'Ada Example', contact: null, texts: ['ada@exam\u{200B}ple.test\u{FEFF}', 'Ada\u{A0}Exam\u{AD}ple'] } })
    await prove(first)
    await prove(number)
    await x.round()
    const found = await x.finds(first)
    expect(found).toContain('kept found: seen: ada@example.test')
    expect((await x.finds(number)).map((one) => one.replace(/\p{Cf}/gu, ''))).toEqual(found)
  })

  test('nothing is looked for, copied or deleted before somebody wrote down how they know who asks', async () => {
    await everywhere()
    const number = await x.add()
    await x.round()
    const { places, work, proof } = await x.get(number)
    expect([proof, work, places!.looked.cases.state, await x.finds(number)]).toEqual([null, null, 'waits', []])
    expect(await refusal(answer(number))).toBe('not_proven')
    expect(await refusal(answer(number, 'partly', 'law_keeps'))).toBe('not_proven')
    expect(await refusal(x.desk.lookAgain(AREA, number, { ...(await seen(number)), texts: null }, ACTOR))).toBe('not_proven')
    expect(await refusal(x.desk.place(AREA, number, { ...(await seen(number)), place: 'studio', state: 'done' }, ACTOR))).toBe('not_proven')
    // without a proof there is one answer
    expect(await answer(number, 'refused', 'not_proven')).toEqual({ isOver: true })
    expect(await x.get(number)).toMatchObject({ state: 'over', answer: 'refused', why: 'not_proven' })
    expect(await rows('channel_people')).toBe(2)
  }, 60_000)

  test('a case that has to stay for a legal case stays, the person hears why, and it goes when the hold ends', async () => {
    const { caseId } = await x.addCase({ customer: 'Ada Example' })
    await x.w.t.store.inArea(AREA, (tx) => putLegalHold(tx, { id: 'hold-1', kind: 'case', target: caseId, reason: 'A court has asked for it.', person: 'olga', at: x.w.clock.now() }))
    const number = await x.add()
    await prove(number)
    await x.round()
    await deleteAll(number)
    await x.round()
    expect(await x.finds(number)).toEqual(['cases delete held: event'])
    await closeByHand(number)
    expect(await refusal(answer(number))).toBe('not_gone')
    expect(await refusal(answer(number, 'refused', 'legal_case'))).toBe('was_deleted')
    expect(await refusal(answer(number, 'partly'))).toBe('needs_why')
    expect(await answer(number, 'partly', 'legal_case')).toEqual({ isOver: false })
    expect(await x.get(number)).toMatchObject({ state: 'answered', answer: 'partly', why: 'legal_case', done: null, work: 'delete' })
    // it is tried again and again, and stays as long as it has to
    x.w.later(DAY)
    await x.round()
    expect(await x.finds(number)).toEqual(['cases delete held: event'])
    await x.w.t.store.inArea(AREA, (tx) => endLegalHold(tx, 'hold-1', { person: 'olga', reason: 'It is over.', at: x.w.clock.now() }))
    x.w.later(DAY)
    await x.round()
    const over = await x.get(number)
    expect(over).toMatchObject({ state: 'over', who: null, answer: 'partly', done: today() })
    expect(over.answered! < over.done!).toBe(true)
  }, 60_000)

  test('a place that does not answer holds up no other one, is named, and is tried again', async () => {
    await everywhere()
    const number = await x.add()
    await prove(number)
    let isAway = true
    const broken = x.workWith({ memory: { list: (...of) => (isAway ? Promise.reject(new Error('The memory does not answer.')) : x.memory.list(...of)) } })
    await x.round(broken)
    const first = await x.get(number)
    expect(first.places!.looked).toMatchObject({ cases: { state: 'looked' }, memory: { state: 'failed' }, kept: { state: 'looked' }, bases: { state: 'looked' }, channels: { state: 'looked' } })
    expect([first.work, first.after === null]).toEqual(['look', false])
    expect((await x.finds(number)).some((one) => one.startsWith('memory'))).toBe(false)
    expect(x.lines.map(([event, { place }]) => `${event} ${place}`)).toEqual(['person_request_place_failed memory'])
    expect(await refusal(answer(number, 'partly', 'law_keeps'))).toBe('not_looked')
    // not before its time
    await x.round(broken)
    expect(x.lines).toHaveLength(1)
    isAway = false
    x.w.later(2 * 60_000)
    await x.round(broken)
    expect((await x.get(number)).places!.looked.memory.state).toBe('looked')
    expect((await x.finds(number)).filter((one) => one.startsWith('memory'))).toHaveLength(4)
  }, 60_000)

  test('the next try looks only where the last one got no answer, and a program that has lost the request writes nothing more', async () => {
    const { about, bo } = await everywhere()
    // it names nobody, and waits to be kept in what is remembered about her
    await x.addProposal(about, bo, 'Likes to pay in cash.')
    const number = await x.add()
    await prove(number)
    const asked = { memory: 0, kept: 0 }
    let isAway = true
    const program = x.workWith({
      memory: { list: (...of) => (asked.memory++, x.memory.list(...of)) },
      kept: { list: (...of) => (asked.kept++, isAway ? Promise.reject(new Error('It does not answer.')) : x.kept.list(...of)), get: (...of) => x.kept.get(...of), has: (...of) => x.kept.has(...of), delete: (...of) => x.kept.delete(...of), drop: (...of) => x.kept.drop(...of) },
    })
    await x.round(program)
    const before = { ...asked }
    expect(before.memory).toBeGreaterThan(0)
    isAway = false
    x.w.later(2 * 60_000)
    await x.round(program)
    expect((await x.get(number)).work).toBeNull()
    expect([asked.memory, asked.kept > before.kept]).toEqual([before.memory, true])
    expect((await x.finds(number)).filter((one) => one.startsWith('memory'))).toHaveLength(5)

    // another program has taken it while this one reads the memory: what this one finds from now on is written by nobody
    const lost = await x.add({ what: 'know' })
    await prove(lost)
    await x.round(x.workWith({ memory: { list: async (...of) => {
      await x.w.sql`update person_requests set holder = 'another one' where number = ${lost}`
      return x.memory.list(...of)
    } } }))
    const left = await x.finds(lost)
    expect(left.length).toBeGreaterThan(0)
    expect(left.filter((one) => !one.startsWith('cases'))).toEqual([])
    expect((await x.get(lost)).places!.looked).toMatchObject({ cases: { state: 'looked' }, memory: { state: 'looks' }, kept: { state: 'waits' } })
    const [row] = (await x.w.sql`select holder, work from person_requests where number = ${lost}`) as [{ holder: string; work: string }]
    expect(row).toEqual({ holder: 'another one', work: 'look' })
  }, 60_000)

  test('what a memory outside still has is waited for, and a deletion that fails is tried again', async () => {
    const about = await x.addMemory('ada@example.test', ['She pays in May.'])
    await x.w.sql`insert into memory_services (area_id, id, kind, setting, space, state, began_at) values (${AREA}, 'outside', 'mem0', 1, 'finance', 'used', now())`
    await x.w.sql`insert into memory_outside (area_id, service, memory_id, number, about, state, there) values (${AREA}, 'outside', ${about}, 1, 'ada', 'there', 'entry-1') on conflict (area_id, service, memory_id, number) do update set state = 'there', there = 'entry-1'`
    await x.addKept(await x.addCase({ customer: 'Bo' }), 'last', 'Ada Example')
    const number = await x.add()
    await prove(number)
    await x.round()
    await deleteAll(number)
    let fails = true
    const broken = x.workWith({ kept: { ...x.kept, list: x.kept.list.bind(x.kept), has: x.kept.has.bind(x.kept), drop: x.kept.drop.bind(x.kept), get: (...of) => (fails ? Promise.reject(new Error('no answer')) : x.kept.get(...of)), delete: x.kept.delete.bind(x.kept) } })
    await x.round(broken)
    expect(await x.finds(number)).toEqual(['kept delete away: last', 'memory delete outside: entry 1'])
    expect(await rows('agent_memory_entries')).toBe(0)
    fails = false
    x.w.later(DAY)
    await x.round(broken)
    expect(await x.finds(number)).toEqual(['kept gone: last', 'memory delete outside: entry 1'])
    await x.w.sql`delete from memory_outside`
    x.w.later(DAY)
    await x.round(broken)
    expect(await x.finds(number)).toEqual(['kept gone: last', 'memory gone: entry 1'])
    expect((await x.get(number)).work).toBeNull()
  }, 60_000)

  test('a case that still works is deleted when it is over', async () => {
    const { runId } = await x.addCase({ customer: 'Ada Example' }, true)
    const number = await x.add()
    await prove(number)
    await x.round()
    await deleteAll(number)
    await x.round()
    expect(await x.finds(number)).toEqual(['cases delete open: event'])
    await x.w.sql`update runs set state = 'done', ended_at = ${x.w.clock.now()} where id = ${runId}`
    x.w.later(DAY)
    await x.round()
    expect(await x.finds(number)).toEqual(['cases gone: event'])
  }, 60_000)

  test('what comes in after the first look is found by the second one, and somebody has to say what becomes of it', async () => {
    await x.addKept(await x.addCase({ customer: 'Bo' }), 'last', 'Ada Example')
    const number = await x.add()
    await prove(number)
    await x.round()
    await deleteAll(number)
    await x.addChannelPerson('p-ada', 'Ada Example')
    await x.round()
    expect(await x.finds(number)).toEqual(['channels found: Ada Example', 'kept gone: last'])
    expect(await refusal(answer(number))).toBe('undecided')
  }, 60_000)

  test('whoever looks after no knowledge base hears that something is there, and neither its name nor may they decide about it', async () => {
    await everywhere()
    const number = await x.add()
    await prove(number)
    await x.round()
    expect((await x.finds(number, asOperator)).filter((one) => one.startsWith('bases'))).toEqual(Array(3).fill('bases found: of finance-head'))
    const [document] = (await x.desk.finds(AREA, number, { place: 'bases', state: null, after: null, limit: 10 }, asOperator))!
    const by = async (ids: string[] | null) => x.desk.decide(AREA, number, { ...(await seen(number)), place: 'bases', ids, as: 'delete' }, asOperator, ACTOR)
    expect(await refusal(by([document!.id]))).toBe('not_yours')
    expect(await refusal(by(null))).toBe('not_yours')
    expect(await x.finds(number)).toContain('bases found: letters/ada')
  }, 60_000)

  test('what stays is said, somebody else of the same name is left out, and "done" is not said when something stays', async () => {
    await everywhere()
    const number = await x.add()
    await prove(number)
    await x.round()
    const [first] = (await x.desk.finds(AREA, number, { place: 'cases', state: null, after: null, limit: 10 }, asAda))!
    const decide = async (place: FindPlace, as: 'delete' | 'stays' | 'not_them' | 'right', ids: string[] | null = null) => x.desk.decide(AREA, number, { ...(await seen(number)), place, ids, as }, asAda, ACTOR)
    expect(await refusal(decide('cases', 'right'))).toBe('not_for_this')
    expect(await decide('cases', 'stays', [first!.id])).toEqual({ decided: 1, left: 0 })
    for (const place of ['memory', 'kept', 'bases', 'channels'] as const) await decide(place, 'not_them')
    await closeByHand(number)
    expect(await refusal(answer(number))).toBe('stays')
    expect(await answer(number, 'partly', 'law_keeps')).toEqual({ isOver: true })
    expect([await rows('channel_people'), await rows('kept_values')]).toEqual([2, 3])
  }, 60_000)

  test('two people at the same moment: one is done, and the other one is told. The same form twice is one request', async () => {
    const key = Bun.randomUUIDv7()
    const same = await Promise.all(Array.from({ length: 5 }, () => x.add({ key })))
    expect(new Set(same).size).toBe(1)
    const others = await Promise.all(Array.from({ length: 5 }, () => x.add()))
    expect(new Set([...same, ...others]).size).toBe(6)
    const at = await seen(same[0]!)
    const both = await Promise.all([refusal(x.desk.prove(AREA, same[0]!, { ...at, how: 'paper' }, ACTOR)), refusal(x.desk.prove(AREA, same[0]!, { ...at, how: 'signed_in' }, ACTOR))])
    expect(both.toSorted()).toEqual(['changed', null])
    const again = await seen(others[0]!)
    expect((await Promise.all([refusal(x.desk.longer(AREA, others[0]!, again, ACTOR)), refusal(x.desk.longer(AREA, others[0]!, again, ACTOR))])).toSorted()).toEqual(['changed', null])
    expect((await x.events()).filter(({ type }) => type === 'request.received')).toHaveLength(6)
  }, 60_000)

  test('a program that is killed in the middle loses nothing: another one goes on where it ended', async () => {
    for (let n = 0; n < 12; n++) await x.addCase({ customer: 'Ada Example', n })
    await x.addChannelPerson('p-ada', 'Ada Example')
    const number = await x.add()
    await prove(number)
    for (let round = 0; round < 30 && (await x.get(number)).work !== null; round++) {
      const kill = new AbortController()
      setTimeout(() => kill.abort(new Error('killed')), 10 + round * 5)
      await x.workWith({}).workIn(AREA, kill.signal).catch(() => {})
      // the time after which another one may take it
      x.w.later(3 * 60_000)
    }
    expect(await x.finds(number)).toHaveLength(13)
    await deleteAll(number)
    for (let round = 0; round < 60 && (await x.get(number)).work !== null; round++) {
      const kill = new AbortController()
      setTimeout(() => kill.abort(new Error('killed')), 10 + round * 5)
      await x.workWith({}).workIn(AREA, kill.signal).catch(() => {})
      x.w.later(3 * 60_000)
    }
    expect((await x.finds(number)).every((one) => one.includes(' gone'))).toBe(true)
    // each case was deleted once
    expect((await x.events()).filter(({ type }) => type === 'case.forgotten')).toHaveLength(12)
    expect((await x.events()).filter(({ type }) => type === 'channel.person_forgotten')).toHaveLength(1)
  }, 60_000)

  test('kinds without a look: nobody has to prove who they are to say no to the sale of their data, and the day counts in working days', async () => {
    const number = await x.add({ what: 'no_sale' })
    const { places, needsProof, dues } = await x.get(number)
    expect([places, needsProof, dues[0]!.law]).toEqual([null, false, 'ccpa'])
    expect(await refusal(prove(number))).toBe('no_proof_needed')
    expect(await answer(number)).toEqual({ isOver: true })
  }, 60_000)

  test('a day that is none, a text that would be found everywhere, and a person in two places', async () => {
    expect(await refusal(x.add({ came: '2027-02-30' }))).toBe('bad_day')
    expect(await refusal(x.add({ came: '2999-01-01' }))).toBe('bad_day')
    expect(await refusal(x.add({ came: '2001-01-01' }))).toBe('bad_day')
    const who = (texts: string[]) => ({ who: { name: 'Al', contact: null, texts } })
    expect(await refusal(x.add(who(['Al'])))).toBe('too_short')
    expect(await refusal(x.add(who([])))).toBe('too_short')
    // of somebody who lives in California and in Berlin the earliest day counts
    const number = await x.add({ laws: ['ccpa', 'gdpr'] })
    const { dues, due, latest } = await x.get(number)
    expect(dues.map(({ law }) => law)).toEqual(['gdpr', 'ccpa'])
    expect([due, latest]).toEqual([dues[0]!.due, dues.map(({ more }) => more!).toSorted()[0]!])
    await x.desk.longer(AREA, number, await seen(number), ACTOR)
    expect(await x.get(number)).toMatchObject({ due: latest!, wasDue: due, latest: null })
    expect(await refusal(x.desk.longer(AREA, number, await seen(number), ACTOR))).toBe('not_longer')
  }, 60_000)

  test('what is left of old requests goes, and no other one ever gets the number of one that was there', async () => {
    const old = [await x.add({ what: 'no_sale' }), await x.add({ what: 'no_sale' })]
    for (const number of old) await answer(number)
    const open = await x.add({ what: 'no_sale' })
    const clean = () => x.w.t.store.inArea(AREA, (tx) => deleteOldPersonRequests(tx, x.w.clock.now()))
    x.w.later(DAY)
    expect(await clean()).toBe(2)
    expect(await Promise.all([...old, open].map(async (number) => (await x.desk.get(AREA, number)) === null))).toEqual([true, true, false])
    // the newest one stays when it is over, too, and the next one counts on from it
    await answer(open)
    x.w.later(DAY)
    expect(await clean()).toBe(0)
    expect(await x.add({ what: 'no_sale' })).toBe(open + 1)
  }, 60_000)

  test('the list has what is due first in front, finds a name that lies encrypted, and the database holds no name', async () => {
    await x.add({ came: '2026-12-20', who: { name: 'Zoë Ünal', contact: null, texts: ['Zoë Ünal'] } })
    await x.add({ came: '2026-12-01' })
    const { requests, counts } = await x.desk.list(AREA, { state: 'open', limit: 10 })
    expect(requests.map(({ came }) => came)).toEqual(['2026-12-01', '2026-12-20'])
    expect(counts).toMatchObject({ open: 2, over: 0 })
    expect((await x.desk.list(AREA, { state: 'open', text: 'ünal', limit: 10 })).requests).toHaveLength(1)
    expect((await x.desk.list(AREA, { state: 'open', text: '#2', limit: 10 })).requests).toHaveLength(1)
    const [row] = (await x.w.sql`select row_to_json(r)::text as all from person_requests r where number = 2`) as [{ all: string }]
    expect(row.all).not.toContain('Ada')
    expect(row.all).not.toContain('example.test')
  }, 60_000)

  test('the copy has what was found of them, without what is of somebody else, and nothing before it is proven who asks', async () => {
    const { ada } = await everywhere()
    const number = await x.add({ what: 'copy' })
    const copied = async (asker = asAda) => {
      const lines: string[] = []
      const counts = await x.desk.copy(AREA, number, asker, ACTOR, (line) => void lines.push(line))
      return { counts, lines: lines.map((line) => JSON.parse(line) as Record<string, unknown>) }
    }
    expect(await refusal(copied())).toBe('not_proven')
    await prove(number)
    await x.round()
    const { counts, lines } = await copied()
    expect(counts).toEqual({ things: 11, notYours: 0 })
    expect(lines[0]).toMatchObject({ kind: 'request', number, what: 'copy' })
    expect(lines.at(-1)).toEqual({ kind: 'end', things: 11, notYours: 0 })
    expect(lines.filter(({ kind }) => kind === 'case').map(({ caseId }) => caseId)).toEqual([ada.caseId])
    expect(lines.filter(({ kind }) => kind === 'question').map(({ text, marked }) => [text, marked]).toSorted()).toEqual([['What did Ada Example buy?', []], ['Who got a letter in May?', ['Letter to Ada Example of May.']]])
    const text = JSON.stringify(lines)
    for (const part of ['Letter to Ada Example of May.', 'She pays in May.', 'He asked for Ada Example.', 'Ada Example is his neighbour.', 'last_customer', 'T1/p-ada']) expect(text).toContain(part)
    for (const part of ['Bo Example', 'He pays in June.', 'Main street']) expect(text).not.toContain(part)
    // of somebody else with the same name, and what only another one may see
    const ids = (await x.desk.finds(AREA, number, { place: 'memory', state: null, after: null, limit: 10 }, asAda))!.filter(({ about }) => about!.in === 'proposal').map(({ id }) => id)
    await x.desk.decide(AREA, number, { ...(await seen(number)), place: 'memory', ids, as: 'not_them' }, asAda, ACTOR)
    const other = await copied(asOperator)
    expect(other.counts).toEqual({ things: 7, notYours: 3 })
    expect(JSON.stringify(other.lines)).not.toContain('neighbour')
    expect(JSON.stringify(other.lines)).not.toContain('letters/ada')
    expect((await x.events()).filter(({ type }) => type === 'request.copied').map(({ details }) => details)).toEqual([{ request: number, things: 11 }, { request: number, things: 7, left: 3 }])
  }, 60_000)

  test('a document that nobody could read, or that is not read yet, is found by its name and what came with it, and goes', async () => {
    await x.addDocument('help', 'letters/bo', 'Letter to Bo Example of May.')
    // one in which nothing stands, and one that the program has not read yet
    await x.addDocument('help', 'scans/ada-example', '   ')
    await x.w.bases.change(AREA, EDDIE, 'help', { put: [{ key: 'orders/7', text: 'An order.', fields: { customer: ['Ada Example'] } }, { key: 'orders/8', text: 'An order.', fields: { customer: ['Bo Example'] } }], remove: [] })
    const names = async () => ((await x.w.sql`select name from knowledge_items where area_id = ${AREA} and what = 'put' order by name`) as Array<{ name: string }>).map(({ name }) => name)
    expect(await names()).toEqual(['orders/7', 'orders/8', 'scans/ada-example'])

    const number = await x.add()
    await prove(number)
    await x.round()
    expect((await x.finds(number)).toSorted()).toEqual(['bases found: orders/7', 'bases found: scans/ada-example'])
    // who looks after no knowledge base sees that something is there, and not how it is called
    expect(await x.finds(number, asOperator)).not.toContain('bases found: orders/7')
    await x.desk.decide(AREA, number, { ...(await seen(number)), place: 'bases', ids: null, as: 'delete' }, asAda, ACTOR)
    await x.round()
    expect((await x.finds(number)).toSorted()).toEqual(['bases gone: orders/7', 'bases gone: scans/ada-example'])
    expect(await names()).toEqual(['orders/8'])
    await x.w.read()
    expect(((await x.w.sql`select name from search_documents where area_id = ${AREA} order by name`) as Array<{ name: string }>).map(({ name }) => name)).toEqual(['letters/bo', 'orders/8'])
  }, 60_000)

  test('what other systems have sent is found, also when no case came of it and when the case took only a part of it, and goes', async () => {
    const [took, held] = [await x.addCase({ order: 'R-7' }), await x.addCase({ order: 'R-8' })]
    await x.addMessage('m-1', { body: { order: 'R-7', customer: { name: 'Ada Example', street: 'Long street 3' } } }, took)
    await x.addMessage('m-2', { text: 'order=&name=Ada+Example', type: 'application/x-www-form-urlencoded' })
    await x.addMessage('m-3', { headers: { 'x-sender': 'ada@example.test' }, body: { order: null } })
    await x.addMessage('m-4', { body: { order: 'R-8', customer: 'Ada Example' } }, held)
    await x.addMessage('m-5', { body: { order: 'R-9', customer: 'Bo Example' } })
    // its key is lost: nobody knows what is in it
    await x.addMessage('m-6', { body: { customer: 'Ada Example' } })
    await x.w.sql`update event_messages set key_id = 'lost' where id = 'm-6'`
    await x.w.t.store.inArea(AREA, (tx) => putLegalHold(tx, { id: 'hold-1', kind: 'case', target: held.caseId, reason: 'A court has asked for it.', person: 'olga', at: x.w.clock.now() }))

    const number = await x.add()
    await prove(number)
    await x.round()
    expect(await x.finds(number)).toEqual(Array.from({ length: 4 }, () => 'messages found: shop'))
    expect((await x.get(number)).places!.looked.messages).toMatchObject({ state: 'looked', notRead: 1 })

    const lines: Array<Record<string, unknown>> = []
    await x.desk.copy(AREA, number, asAda, ACTOR, (line) => void lines.push(JSON.parse(line) as Record<string, unknown>))
    expect(lines.filter(({ kind }) => kind === 'message').map(({ headers, body, text }) => [headers, body, text])).toEqual([
      [{}, { order: 'R-7', customer: { name: 'Ada Example', street: 'Long street 3' } }, null], [{}, null, 'order=&name=Ada+Example'],
      [{ 'x-sender': 'ada@example.test' }, { order: null }, null], [{}, { order: 'R-8', customer: 'Ada Example' }, null],
    ])

    await deleteAll(number)
    await x.round()
    // what belongs to a legal case stays as long as that
    expect((await x.finds(number)).toSorted()).toEqual(['messages delete held: shop', 'messages gone: shop', 'messages gone: shop', 'messages gone: shop'])
    const left = async () => ((await x.w.sql`select id from event_messages order by id`) as Array<{ id: string }>).map(({ id }) => id)
    expect(await left()).toEqual(['m-4', 'm-5', 'm-6'])
    await x.w.t.store.inArea(AREA, (tx) => endLegalHold(tx, 'hold-1', { person: 'olga', reason: 'It is over.', at: x.w.clock.now() }))
    x.w.later(DAY)
    await x.round()
    expect(await left()).toEqual(['m-5', 'm-6'])
    // that something came, and what became of it, stays without what the other system called it
    expect((await x.w.sql`select message_id as message, event_id as name, outcome from event_arrivals order by id`) as unknown[]).toEqual([
      { message: null, name: null, outcome: 'started' }, { message: null, name: null, outcome: 'refused' }, { message: null, name: null, outcome: 'refused' }, { message: null, name: null, outcome: 'started' },
      { message: 'm-5', name: 'what the shop calls m-5', outcome: 'refused' }, { message: 'm-6', name: 'what the shop calls m-6', outcome: 'refused' },
    ])
    expect((await x.events()).filter(({ type }) => type === 'event_address.message_deleted').map(({ actor, details }) => [actor, details.address, details.message, details.reason]).toSorted()).toEqual(
      ['m-1', 'm-2', 'm-3', 'm-4'].map((id) => ['petra', 'shop', id, `request ${number}`]))
  }, 60_000)

  test('the lines of a list of starts that wait for their run are found, are in the copy, and never begin once they are deleted', async () => {
    const [list, lost] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']
    // more lines than the program reads at once, and the last one is hers
    await x.addList(list, 'Refunds of May', [{ customer: 'Ada Example' }, ...Array.from({ length: 200 }, (_, n) => ({ customer: `Customer ${n}` })), { order: 'R-7', note: ['call ada@example.test'] }])
    await x.addList(lost, 'Refunds of June', [{ customer: 'Ada Example' }, { customer: 'Bo Example' }])
    await x.w.sql`update start_lists set key_id = 'lost' where id = ${lost}::text::uuid`
    // one that was refused has only the words of the check of the area
    await x.w.sql`update start_list_lines set state = 'refused', input = null, reason = 'check', says = 'Ada Example has an order that is open.', tried_at = now() where list_id = ${list}::text::uuid and line = 5`

    const number = await x.add()
    await prove(number)
    await x.round()
    expect(await x.finds(number)).toEqual(Array.from({ length: 3 }, () => 'starts found: Refunds of May'))
    expect((await x.get(number)).places!.looked.starts).toMatchObject({ state: 'looked', notRead: 2 })
    const found = (await x.desk.finds(AREA, number, { place: 'starts', state: null, after: null, limit: 10 }, asAda))!.map(({ about }) => about)
    expect(found.map((about) => about?.in === 'line' && [about.line, about.waits]).toSorted()).toEqual([[2, true], [203, true], [5, false]])

    const lines: Array<Record<string, unknown>> = []
    await x.desk.copy(AREA, number, asAda, ACTOR, (line) => void lines.push(JSON.parse(line) as Record<string, unknown>))
    expect(lines.filter(({ kind }) => kind === 'line-of-a-start-list').map(({ list: name, line, input, text }) => [name, line, input, text]).toSorted()).toEqual([
      ['Refunds of May', 2, { customer: 'Ada Example' }, null], ['Refunds of May', 203, { order: 'R-7', note: ['call ada@example.test'] }, null],
      ['Refunds of May', 5, null, 'Ada Example has an order that is open.'],
    ])

    await deleteAll(number)
    await x.round()
    expect(await x.finds(number)).toEqual(Array.from({ length: 3 }, () => 'starts gone: Refunds of May'))
    const left = async () => (await x.w.sql`select line, state, input is null and says is null as "isEmpty" from start_list_lines where list_id = ${list}::text::uuid and (line in (2, 5, 203) or state <> 'waiting') order by line`) as unknown[]
    expect(await left()).toEqual([{ line: 2, state: 'left_out', isEmpty: true }, { line: 5, state: 'refused', isEmpty: true }, { line: 203, state: 'left_out', isEmpty: true }])
    expect((await x.events()).filter(({ type }) => type === 'start_list.line_deleted').map(({ actor, details }) => [actor, details.list, details.line, details.reason]).toSorted()).toEqual(
      [2, 203, 5].map((line) => ['petra', list, line, `request ${number}`]))
  }, 60_000)

  test('a request that is older than a place in which the program looks is looked for there too, before it can be done', async () => {
    const number = await x.add()
    await prove(number)
    await x.round()
    await x.addMessage('m-1', { body: { customer: 'Ada Example' } })
    // as a version left it that knew no messages, and what the step to this version does
    await x.w.sql`update person_requests set places = places #- '{looked,messages}', work = 'look' where number = ${number}`
    expect((await x.get(number)).places!.looked).toMatchObject({ channels: { state: 'looked' }, messages: { state: 'waits' } })
    await closeByHand(number)
    expect(await refusal(answer(number))).toBe('not_looked')
    await x.round()
    expect(await x.finds(number)).toEqual(['messages found: shop'])
  }, 60_000)
})
