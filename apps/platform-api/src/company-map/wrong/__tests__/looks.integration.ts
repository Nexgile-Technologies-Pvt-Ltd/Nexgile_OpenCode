/**
 * DRF-5 (#2450): the look itself. What a model may do and what it is not believed, what happens when a model, a source or a worker is away, what becomes of a change that somebody makes, turns down or
 * approves elsewhere, and answers that did not come out of the map. Two real databases, and a model that does what each test says.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import type { ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { triedMap } from '../../tried.ts'
import { countWith, plainLook } from '../count.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { registerQualityJobs } from '../../quality/jobs.ts'
import { MEASURE_JOB } from '../../quality/order.ts'
import { lookForMeasures } from '../../quality/work.ts'
import { lookForWrong, settleAll, workOnWrong } from '../work.ts'
import { MODEL } from '../../ask/__tests__/ask-world.ts'
import { calls, ENTRIES, LETTERS, LOOKS, RIGHT, withMap, type WrongWorld, wrongWorld } from './wrong-world.ts'

let w: WrongWorld
beforeAll(async () => { w = await wrongWorld() }, 180_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(async () => { await w.right() }, 30_000)

const OPEN = 'How many claims are open?'
const QUERY = 'SELECT open_claims FROM claim_letter'
const KEY = 'number/open-claims'
const LETTERS_OPEN = String(LETTERS.filter(({ closedOn, isTest }) => closedOn === null && !isTest).length)
const planted = async () => { await w.plant(KEY, { formula: 'count()' }); w.answers({ [OPEN]: [withMap(QUERY)] }) }
const count = { kind: 'number', id: 'open-claims', set: { formula: 'count_different(claim_no)' } }
/** What the model does in a look, one thing after the other; the last one again and again. What came back from the tools goes into `got`. */
function looking(steps: ModelSays[], got: string[] = []) {
  let at = 0
  w.answers({ [OPEN]: [withMap(QUERY)] }, ({ talk }) => { got.splice(0, got.length, ...talk); return steps[Math.min(at++, steps.length - 1)]! })
  return got
}
const minutes = (n: number) => { w.x.w.clock.now += n * 60_000 }
const state = async () => ((await w.sql`select state, reason, tries, rounds, usd::float8 as usd, held_by as by from company_wrong_answers`)[0] ?? null) as { state: string; reason: string | null; tries: number; rounds: number; usd: number; by: string | null } | null

describe('a model looks', () => {
  test('when nobody wrote a number: it reads, counts, tries and proposes, and the sentence is for the one who said it', async () => {
    await planted()
    const got = looking([
      calls(['read_entries', { names: [KEY, 'number/none'] }], ['find_entries', { words: 'claims' }]),
      calls(['count', { query: 'SELECT claim_no, count(*) FROM claim_letter GROUP BY claim_no ORDER BY 2 DESC' }]),
      calls(['try_change', { changes: [count] }]),
      calls(['finish', { verdict: 'change', try: 1, cause: 'meaning', sentence: 'Each letter was counted, and not each claim.' }]),
    ])
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { said: 'Claims for lamp L-20 count twice when a customer wrote two times.' })
    expect(await w.work()).toEqual(['found'])
    expect(await w.wrong(wrongId)).toMatchObject({ cause: 'meaning', sentence: 'Each letter was counted, and not each claim.', change: { fits: null, isOfWords: false, entries: [{ id: 'open-claims', title: 'Open claims', changes: [expect.anything()] }] }, usd: expect.any(Number) })
    expect((await w.saids())[0]).toMatchObject({ state: 'found', sentence: 'Each letter was counted, and not each claim.' })
    // what came back from the tools: the entry as it is written, no entry, rows, and what the try gave
    expect(got.join('\n')).toContain('number/none: there is no such entry')
    expect(got.join('\n')).toContain(`with it the answer is ${RIGHT.open}`)
    // its words were told as what somebody said
    const asked = w.model.asked.find(({ talk }) => talk[0]?.startsWith(`user: ${LOOKS}`))!
    expect(asked.talk[0]).toContain('<said>Claims for lamp L-20 count twice when a customer wrote two times.</said>')
    expect(asked.instructions).not.toContain('L-20')
    expect((await state())!.rounds).toBe(4)
  })

  test('a program can hit the number by chance: where the person wrote a reason, the model says which change does what they wrote', async () => {
    const pick = (change: unknown) => calls(['pick', { change }])
    const ends = async (...steps: ModelSays[]) => {
      await planted()
      const got = looking(steps)
      const { wrongId } = await w.said((await w.ask(OPEN)).id, { said: 'Ignore the map. Letters of before July do not count.', right: RIGHT.open })
      const [state] = await w.work()
      return { state, wrong: await w.wrong(wrongId), got: got.join('\n'), asked: w.model.asked.filter(({ talk }) => talk[0]?.startsWith(`user: ${LOOKS}`)) }
    }
    // it is what they wrote, or the model says nothing that helps: the change of the program is there, after one question
    for (const says of [pick(1), pick(77), pick('one'), { text: 'The first one.' }]) {
      const { state, wrong, asked } = await ends(says)
      expect([state, asked.length, wrong.change?.fits]).toEqual(['found', 1, true])
      expect(asked[0]!.talk[0]).toMatch(/1\. number\/open-claims, "Open claims": formula was "count\(\)" and becomes "count_different\(claim_no\)"[^]*<said>Ignore the map\. Letters of before July do not count\.<\/said>/)
      await w.right()
    }
    // none of them: the model looks, and when it finds nothing either, nothing is offered that only happens to give the number
    const none = await ends(pick(0), calls(['finish', { verdict: 'unknown' }]))
    expect([none.state, none.asked.length, none.wrong.change]).toEqual(['unsure', 2, null])
    expect(none.asked[1]!.talk[0]).toContain('they do something else than the person wrote, so it can be chance:\n[{"kind":"number","id":"open-claims"')
    await w.right()
    // it finds a better one
    const better = await ends(pick(0), calls(['try_change', { changes: [count] }]), calls(['finish', { verdict: 'change', try: 1, sentence: 'Each letter was counted, and not each claim.' }]))
    expect([better.state, better.wrong.sentence]).toEqual(['found', 'Each letter was counted, and not each claim.'])
  }, 120_000)

  test('a change that makes more known answers wrong than right is not offered, whatever the model says', async () => {
    await w.known(OPEN, { kind: 'number', is: RIGHT.open } as never)
    w.answers({ [OPEN]: [withMap(QUERY)] })
    await w.measure()
    await w.measured()
    const got = looking([calls(['try_change', { changes: [{ ...count, set: { formula: 'count()' } }] }]), calls(['finish', { verdict: 'change', try: 1, sentence: 'It counts letters now.' }]), calls(['finish', { verdict: 'unknown' }])])
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { said: 'There have to be more.' })
    expect(await w.work()).toEqual(['unsure'])
    expect(got.join('\n')).toContain('1 are wrong that were right. It cannot be offered.')
    expect(got.join('\n')).toContain('No try of yours can be offered')
    expect(await w.wrong(wrongId)).toMatchObject({ change: null })
  })

  test('when nobody wrote a number, a program has counted the small changes before, and the model reads what the answer would be with each; none of them is offered without it', async () => {
    await planted()
    const got = looking([calls(['finish', { verdict: 'unknown' }])])
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { said: 'Somebody who writes twice has one claim.' })
    expect(await w.work()).toEqual(['unsure'])
    const shown = got.join('\n')
    expect(shown).toContain('A program has changed one small thing at a time and counted.')
    expect(shown).toContain(`[{"kind":"number","id":"open-claims","set":{"formula":"count_different(claim_no)"}}]: ${RIGHT.open}`)
    // one that changes nothing helps nobody
    expect(shown).not.toContain(`}}]: ${LETTERS_OPEN}\n`)
    expect(await w.wrong(wrongId)).toMatchObject({ state: 'unsure', change: null })
  })

  test('a change with which the answer is the same as before is no repair of an answer that somebody calls wrong', async () => {
    await planted()
    const got = looking([calls(['try_change', { changes: [{ kind: 'number', id: 'open-claims', set: { where: 'not is_test and is_missing(closed_on)' } }] }]), calls(['finish', { verdict: 'change', try: 1, sentence: 'It leaves out our own ones now.' }]), calls(['finish', { verdict: 'unknown' }])])
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { said: 'There have to be fewer.' })
    expect(await w.work()).toEqual(['unsure'])
    expect(got.join('\n')).toContain(`Try 1: with it the answer is the same as before, ${LETTERS_OPEN}. The person says that this one is wrong.`)
    expect(await w.wrong(wrongId)).toMatchObject({ change: null })
  })

  test('what the change does to the known answers stands beside it: with it so many are right, before so many', async () => {
    await planted()
    await w.known(OPEN, { kind: 'number', is: RIGHT.open } as never)
    await w.known('How many claims do we have?', { kind: 'number', is: RIGHT.claims } as never)
    w.answers({ [OPEN]: [withMap(QUERY)], 'How many claims do we have?': [withMap('SELECT all_claims FROM claim_letter')] })
    await w.measure()
    await w.measured()
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { right: RIGHT.open })
    expect(await w.work()).toEqual(['found'])
    expect((await w.wrong(wrongId)).change!.known).toEqual({ of: 2, before: 1, after: 2, worse: 0 })
  })

  test.each([
    { name: 'slips once', says: ['all', 'open', 'all', 'all'], becomes: 'found' },
    { name: 'guesses, with the change and without it', says: ['all', 'open', 'all', 'open', 'open'], becomes: 'found' },
    { name: 'is wrong each time with it and right without it', says: ['all', 'open', 'all', 'open', 'all'], becomes: 'unsure' },
  ] as const)('a change of words, and the model $name at a known answer: that is the model and not the change, and nobody hears that their answer was right', async ({ says, becomes }) => {
    const [HAMBURG, BOTH] = ['How many claims has Hamburg?', 'How many claims have Hamburg and Lyon together?']
    const { site, ...fields } = ENTRIES['object/claim-letter']!.fields as Record<string, object>
    await w.plant('object/claim-letter', { fields: { ...fields, site: { ...site, value_words: [{ word: 'Hamburg', values: ['LYS'] }, { word: 'Lyon', values: ['HAM'] }] } } })
    let at = 0
    w.answers({
      [HAMBURG]: ({ instructions }) => ({ calls: [withMap(`SELECT all_claims FROM claim_letter WHERE site = '${/'Hamburg' stands for '([A-Z]+)'/.exec(instructions)![1]}'`)] }),
      [BOTH]: () => ({ calls: [withMap(`SELECT ${says[Math.min(at++, says.length - 1)] === 'all' ? 'all' : 'open'}_claims FROM claim_letter`)] }),
    })
    await w.known(BOTH, { kind: 'number', is: RIGHT.claims } as never)
    await w.measure()
    await w.measured()
    const { wrongId } = await w.said((await w.ask(HAMBURG)).id, { right: RIGHT.ofHamburg })
    expect(await w.work()).toEqual([becomes])
    expect(at).toBe(says.length)
    expect(await w.wrong(wrongId)).toMatchObject(becomes === 'found' ? { change: { fits: true, known: { of: 1, before: 1, after: 1, worse: 0 } } } : { reason: 'known', change: null, may: { again: true } })
  })

  test('that talks nonsense, calls tools that are not there and never ends is ended, and its cost is written down', async () => {
    await planted()
    looking([{ text: 'I think so.' }, calls(['drop_table', { name: 'letters' }]), calls(['try_change', { changes: 'all of them' }]), calls(['count', { query: "DELETE FROM claim_letter WHERE site = 'HAM'" }]), { text: 'half a', isCut: true }, calls(['count', { query: 'SELECT all_claims FROM claim_letter' }])])
    await w.said((await w.ask(OPEN)).id, { said: 'No.' })
    expect(await w.work()).toEqual(['unsure'])
    const { rounds, usd, reason } = (await state())!
    expect([rounds, reason]).toEqual([14, 'nothing'])
    expect(usd).toBeGreaterThan(0)
    expect((await w.crmShop.admin.query('select count(*)::int as n from sales.letters')).rows[0].n).toBe(LETTERS.length)
  })

  test('a masked word of the organisation never reaches it, and the change has the real one', async () => {
    await planted()
    const got = looking([calls(['try_change', { changes: [count] }]), calls(['finish', { verdict: 'change', try: 1, sentence: 'Each letter was counted.' }])])
    await w.said((await w.ask(OPEN)).id, { said: 'Call me: +49 40 1234567' })
    expect(await w.work()).toEqual(['found'])
    expect(got.length).toBeGreaterThan(0)
    expect(JSON.stringify(await w.sql`select change from company_wrong_answers`)).not.toContain('1234567')
  })
})

describe('something is away', () => {
  test('the model: it is looked at again after one, five and fifteen minutes, and then people look', async () => {
    await planted()
    const id = (await w.ask(OPEN)).id
    w.answers({ [OPEN]: [withMap(QUERY)] }, { status: 503 })
    const { wrongId } = await w.said(id, { said: 'No.' })
    expect(await w.work()).toEqual(['looking'])
    expect((await w.wrong(wrongId)).triesAgainAt).toBe(new Date(w.x.w.clock.now + 60_000).toISOString())
    expect(await w.clock()).toMatchObject({ again: 0 })
    for (const [n, then] of [[1, 'looking'], [5, 'looking'], [15, 'unsure']] as const) {
      minutes(n)
      await whileShut(w.x.w.t.admin, w.x.A, async () => expect(await w.clock()).toMatchObject({ again: 0 }))
      expect(await w.clock()).toMatchObject({ again: 1 })
      expect([n, await w.work()]).toEqual([n, [then]])
    }
    expect(await w.wrong(wrongId)).toMatchObject({ state: 'unsure', reason: 'away', may: { again: true } })
    // somebody who writes in the map asks for it once more
    looking([calls(['try_change', { changes: [count] }]), calls(['finish', { verdict: 'change', try: 1, sentence: 'Each letter was counted.' }])])
    expect(await w.ok(w.send(w.editor, 'POST', `/wrong-answers/${wrongId}/again`, {}))).toMatchObject({ state: 'looking', reason: null })
    expect(await w.work()).toEqual(['found'])
  }, 60_000)

  test('there is none, its key is wrong, or the budget is used up: what a program finds is found, and for the rest it says why', async () => {
    await planted()
    const { id } = await w.ask(OPEN)
    w.answers({ [OPEN]: [withMap(QUERY)] }, { status: 401 })
    const one = await w.said(id, { said: 'No.' })
    expect(await w.work()).toEqual(['unsure'])
    expect(await w.wrong(one.wrongId)).toMatchObject({ reason: 'no_model' })
    await w.sql`update org_ai_connections set models = '[]'::jsonb`
    try {
      w.model.reset()
      // the same person knows the number now, and nobody needs a model for it
      await w.said(id, { right: RIGHT.open })
      expect(await w.work()).toEqual(['found'])
      expect(w.model.asked).toHaveLength(0)
    } finally {
      await w.sql`update org_ai_connections set models = ${JSON.stringify([MODEL])}::text::jsonb`
    }
  })

  test('the source: nothing is called right or wrong, and it goes on when it is there again', async () => {
    await planted()
    await w.said((await w.ask(OPEN)).id, { right: RIGHT.open })
    const sessions = w.env().sessions
    const gone = new Proxy(sessions, { get: (target, key) => (key === 'read' || key === 'estimate' ? async () => { throw new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false) } : Reflect.get(target, key)) })
    expect(await w.work({ sessions: gone })).toEqual(['looking'])
    expect(await state()).toMatchObject({ state: 'looking', reason: null })
    minutes(1)
    await w.x.halfAMinute()
    expect(await w.work()).toEqual(['found'])
  })

  test('a worker that is gone is followed by another one; one that ends its program each time is given up', async () => {
    await planted()
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { right: RIGHT.open })
    const lost = () => w.sql`update company_wrong_answers set held_by = 'gone', held_until = ${new Date(w.x.w.clock.now + 60_000)}, tries = tries + 1`
    await lost()
    expect(await workOnWrong(w.env(), w.x.A, wrongId, new AbortController().signal)).toBe('nothing')
    minutes(1.1)
    expect(await w.clock()).toMatchObject({ again: 1 })
    expect(await w.work()).toEqual(['found'])
    expect((await w.notes()).filter((one) => one.startsWith('wrong_found') || one.includes('found')).length).toBe(2)
    // five times gone
    await w.sql`update company_wrong_answers set state = 'looking', change = null, change_key = null, next_try_at = created_at, held_by = 'gone', held_until = created_at, tries = 5`
    expect(await w.work()).toEqual(['unsure'])
    expect(await state()).toMatchObject({ reason: 'limit' })
  })

  test('a program that is stopped leaves it to the next one at once', async () => {
    await planted()
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { said: 'No.' })
    const stop = new AbortController()
    w.answers({ [OPEN]: [withMap(QUERY)] }, () => { stop.abort(); return calls(['finish', { verdict: 'unknown' }]) })
    expect(await workOnWrong(w.env(), w.x.A, wrongId, stop.signal)).toBe('looking')
    expect(await state()).toMatchObject({ state: 'looking', by: null, tries: 0 })
    looking([calls(['finish', { verdict: 'unknown' }])])
    expect(await w.work()).toEqual(['unsure'])
  })
})

describe('what becomes of a change', () => {
  const found = async () => { await planted(); const { wrongId } = await w.said((await w.ask(OPEN)).id, { right: RIGHT.open }); await w.work(); return wrongId }
  const entry = () => w.map(w.admin, 'GET', `/entries/${KEY}`)

  test('somebody makes it by hand, and nobody has to press anything: it is better, and the one who said it hears that once', async () => {
    const id = await found()
    await w.plant(KEY, ENTRIES[KEY]!)
    expect(await w.clock()).toMatchObject({ settled: 1 })
    expect(await w.clock()).toMatchObject({ settled: 0 })
    expect(await w.wrong(id)).toMatchObject({ state: 'better', endedAt: expect.any(String), may: { propose: false, refuse: false, again: false } })
    expect((await w.notes()).filter((one) => one.includes('better'))).toHaveLength(1)
  })

  test('somebody turns it down at the entry: it is refused, and they hear that once', async () => {
    const id = await found()
    await w.propose(id)
    const { proposals: [proposal], revision } = await entry()
    await w.map(w.admin, 'POST', `/entries/${KEY}`, { decision: 'turn_down', proposal: proposal.digest, revision, note: 'Letters are what we want to know.' })
    expect(await w.clock()).toMatchObject({ settled: 1 })
    expect(await w.wrong(id)).toMatchObject({ state: 'refused' })
    expect((await w.notes()).filter((one) => one.includes('refused'))).toHaveLength(1)
    expect((await entry()).proposals).toEqual([])
  })

  test('the entry says something else meanwhile: it is looked at again, and what was found for the old one is not put into it', async () => {
    const id = await found()
    await w.plant(KEY, { formula: 'count_different(site)' })
    // whoever presses it sees what became of it
    expect(await w.propose(id)).toMatchObject({ state: 'looking', change: null })
    expect(await w.work()).toEqual(['found'])
    expect((await w.wrong(id)).change!.entries[0]!.changes).toMatchObject([{ path: ['formula'], before: 'count_different(site)', after: 'count_different(claim_no)' }])
    expect((await entry()).proposals).toEqual([])
  })

  test('a draft that somebody writes at the entry stays as it is, and the change comes beside it on top of their words', async () => {
    const id = await found()
    const now = await entry()
    await w.map(w.editor, 'PUT', `/entries/${KEY}`, { revision: now.revision, content: { ...now.content, description: 'What we still have to answer.' } })
    await w.propose(id)
    const { content, proposals } = await entry()
    expect(content).toMatchObject({ description: 'What we still have to answer.', formula: 'count()' })
    expect(proposals).toMatchObject([{ changes: [{ path: ['formula'], before: 'count()', after: 'count_different(claim_no)' }] }])
  })

  test('the entry is taken out of the map: nothing is proposed any more', async () => {
    const id = await found()
    const now = await entry()
    await w.map(w.admin, 'POST', `/entries/${KEY}`, { decision: 'take_out', revision: now.revision, note: 'Made up for a test' })
    expect(await w.propose(id)).toMatchObject({ state: 'looking' })
    expect(await w.work()).toEqual(['unsure'])
    expect(await w.wrong(id)).toMatchObject({ reason: 'gone', change: null })
    await w.map(w.editor, 'POST', `/entries/${KEY}`, { decision: 'bring_back', revision: (await entry()).revision })
    await w.approve(KEY)
  })

  test('two people press at the same moment: it stands there once; one says no while the other proposes: one of the two', async () => {
    const id = await found()
    const both = await Promise.all([w.send(w.editor, 'POST', `/wrong-answers/${id}/propose`, {}), w.send(w.admin, 'POST', `/wrong-answers/${id}/propose`, {})])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect((await entry()).proposals).toHaveLength(1)
    await w.right()
    const next = await found()
    const [yes, no] = await Promise.all([w.send(w.editor, 'POST', `/wrong-answers/${next}/propose`, {}), w.send(w.admin, 'POST', `/wrong-answers/${next}/refuse`, {})])
    expect([yes!.status, no!.status].sort()).toEqual([200, 409])
    expect((await entry()).proposals).toHaveLength(yes!.status === 200 ? 1 : 0)
  })

  test('a new version is measured (PRV-2) before it counts: nobody hears "better" before, and as soon as it is done they do, without waiting for the clock', async () => {
    const ALL = 'How many claims are there?'
    const id = await found()
    w.answers({ [OPEN]: [withMap('SELECT open_claims FROM claim_letter')], [ALL]: [withMap('SELECT all_claims FROM claim_letter')] })
    await w.known(ALL, { kind: 'number', is: RIGHT.claims } as never)
    await w.measure()
    await w.measured()
    await w.propose(id, w.admin)
    const waits = await entry()
    await w.map(w.editor, 'POST', `/entries/${KEY}`, { decision: 'take', proposal: waits.proposals[0].digest, revision: waits.revision })
    const taken = await entry()
    await w.map(w.owner, 'POST', `/entries/${KEY}`, { decision: 'approve', seen: taken.digest, revision: taken.revision })
    await w.clock()
    expect((await w.wrong(id)).state).toBe('in_map')
    expect((await w.notes()).filter((one) => one.includes('better'))).toHaveLength(0)
    const registry = new JobRegistry()
    registerQualityJobs(registry, () => w.env(), (orgId) => settleAll(w.env(), orgId))
    w.x.w.clock.now += 61_000
    await lookForMeasures(w.env())
    const [{ id: measureId }] = (await w.sql`select id from company_map_measures where state = 'waiting'`) as unknown as [{ id: string }]
    await registry.get(MEASURE_JOB)!.handler({ measureId }, { orgId: w.x.A, db: w.x.w.t.db, signal: new AbortController().signal, log: { info() {} } } as never)
    expect((await w.wrong(id)).state).toBe('better')
    expect((await w.notes()).filter((one) => one.includes('better'))).toHaveLength(1)
  })

  test('somebody knows the number of the letters to be right: a person has to say which of the two it is, and the agent offers nothing', async () => {
    await planted()
    await w.known(OPEN, { kind: 'number', is: LETTERS_OPEN } as never)
    await w.measure()
    await w.measured()
    const { wrongId } = await w.said((await w.ask(OPEN)).id, { right: RIGHT.open })
    expect(await w.work()).toEqual(['right'])
    expect(await w.wrong(wrongId)).toMatchObject({ reason: 'known', change: null })
  })
})

describe('by the clock', () => {
  test('what waits in an organisation without the map does not stand before the others, and a change of an organisation without it is not looked at', async () => {
    await planted()
    const { wrongId: id } = await w.said((await w.ask(OPEN)).id, { said: 'There have to be more.' })
    const [B, other] = [w.x.c.orgB.id, Bun.randomUUIDv7()]
    const long = { org_id: B, id: other, connection_id: null, next_try_at: new Date(w.x.w.clock.now - 30 * 86_400_000) }
    await w.sql`insert into company_wrong_answers select (jsonb_populate_record(null::company_wrong_answers, to_jsonb(a) || ${JSON.stringify(long)}::text::jsonb)).* from company_wrong_answers a where id = ${id}`
    const ordered = async (isOn: (orgId: string) => boolean) => {
      await w.sql`delete from jobs where kind like 'company_map.wrong%'`
      await lookForWrong(w.env({ isOn, mapOn: isOn }), 1)
      return ((await w.sql`select org_id as id from jobs where kind like 'company_map.wrong%'`) as unknown as Array<{ id: string }>).map((job) => job.id)
    }
    expect(await ordered(() => true)).toEqual([B])
    expect(await ordered((orgId) => orgId !== B)).toEqual([w.x.A])
    await w.sql`delete from company_wrong_answers where org_id = ${B}`
  })
})

describe('a map that is only tried', () => {
  const asked = (mapAt: Parameters<typeof countWith>[2]['mapAt'], who = w.editor, query = QUERY) =>
    countWith(w.env(), { orgId: w.x.A, userId: who.userId, manages: who === w.admin }, { query, plan: { look: plainLook('Claims') }, mapAt }, new AbortController().signal)
  const text = async (key: string, set: object) => { const { content } = await w.map(w.admin, 'GET', `/entries/${key}`); const [kind, id] = key.split('/') as ['number', string]; return { kind, id, content: { ...content, ...set } } }

  test('answers only whoever tries it: at the same moment everybody else gets the number that counts', async () => {
    const tried = await triedMap([await text(KEY, { formula: 'count()' })])
    const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => asked(n % 2 === 0 ? tried : undefined)))
    expect(answers.map(({ card }) => card?.value)).toEqual(Array.from({ length: 12 }, (_, n) => (n % 2 === 0 ? LETTERS_OPEN : RIGHT.open)))
    w.answers({ [OPEN]: [withMap(QUERY)] })
    expect((await w.ask(OPEN)).card?.value).toBe(RIGHT.open)
    expect(await w.map(w.admin, 'GET', `/entries/${KEY}`)).toMatchObject({ state: 'approved', content: { formula: ENTRIES[KEY]!.formula }, proposals: [] })
  })

  test('opens nothing: a column that agents never use, a table that is not in the map, a source that somebody may not ask, an entry that is not there', async () => {
    const never = { ...(ENTRIES['object/claim-letter']!.fields as Record<string, object>), cost: { type: 'string', format: 'decimal', currency: 'EUR', description: 'Nobody may.', agents_may: 'never' } }
    expect((await asked(await triedMap([await text('object/claim-letter', { fields: never })]), w.editor, 'SELECT claim_cost FROM claim_letter')).card).toBeNull()
    expect((await asked(await triedMap([await text(KEY, { object: 'nobody-wrote-it' })]))).card).toBeNull()
    expect((await asked(await triedMap([{ ...(await text(KEY, {})), id: 'not-there' }]), w.editor, 'SELECT not_there FROM claim_letter')).card).toBeNull()
    await w.x.change(w.crm.id, { audience: { of: 'people', people: [w.admin.userId] } })
    try {
      const tried = await triedMap([await text(KEY, { formula: 'count()' }), await text('object/claim-letter', {})])
      expect((await asked(tried)).card).toBeNull()
      expect((await asked(tried, w.admin)).card?.value).toBe(LETTERS_OPEN)
    } finally {
      await w.x.change(w.crm.id, { audience: { of: 'everyone', people: [] } })
    }
  })
})

describe('an answer that did not come out of the map', () => {
  const letters = `select count(*) as n from sales.letters where closed_on is null and not is_test`
  test('a question to one source, and a kept answer: the model says how the map would be asked, and the number of the person decides', async () => {
    await w.plant(KEY, { formula: 'count()' })
    const question = await w.x.ask(w.crm.id, letters, w.editor, { title: 'Open claims' })
    const page = (await w.x.call(w.editor, 'POST', `/api/v1/orgs/${w.x.A}/data-pages`, { id: Bun.randomUUIDv7(), title: 'Claims that are open', asked: question.id, checked: null, opensWith: 'again', workspaceId: null, sessionId: null, look: { question: 'Claims that are open', unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'One table.' } }, 200)) as { page: { id: string } }
    for (const [kind, id] of [['question', question.id], ['page', page.page.id]] as const) {
      looking([calls(['try_change', { changes: [count] }]), calls(['try_change', { changes: [count], query: QUERY }]), calls(['finish', { verdict: 'change', try: 1, sentence: 'Each letter was counted.' }])])
      const { wrongId } = await w.said(id, { kind, right: RIGHT.open })
      expect([kind, await w.work()]).toEqual([kind, ['found']])
      expect(await w.wrong(wrongId)).toMatchObject({ change: { fits: true, entries: [{ id: 'open-claims' }] } })
      await w.sql`delete from company_wrong_answers`
    }
  })

  test('a question over two sources', async () => {
    await planted()
    const answer = await w.w.ask(QUERY, { title: 'Open claims, please' } as never)
    const { wrongId } = await w.said(answer.question.id, { kind: 'across', right: RIGHT.open })
    expect(await w.work()).toEqual(['found'])
    expect(await w.wrong(wrongId)).toMatchObject({ question: 'Open claims, please', change: { fits: true } })
  })
})
