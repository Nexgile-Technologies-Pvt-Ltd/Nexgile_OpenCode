/**
 * "If we do not hear from you by 12 January, we hand it to our lawyer" (#2215, docs/agents/promises.md): the day that a letter sets us, who has it, when it is
 * over, what the agent hears, and where it stands in the inbox of whoever has to say yes, on PostgreSQL.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, RunScope } from '../../contracts/index.ts'
import { KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { AREA, PETRA, type RequestsWorld, requestsWorld } from '../../person-requests/__tests__/world.ts'
import { type Letter, lettersOfAnswer } from '../../person-requests/letters.ts'
import { addApproval, addConversation, getRun, listInbox, listPromisesDue, listWantedOfRuns, type PromiseList } from '../../store/index.ts'
import { PromiseDesk, Promises, promisesForAgent, type PromisesOptions, WantedDays } from '../index.ts'

let x: RequestsWorld
let desk: PromiseDesk
let ledger: PostgresLedger
/** A Monday, ten o'clock in Berlin. */
let at: Date
beforeEach(async () => {
  x = await requestsWorld()
  at = new Date('2027-01-04T09:00:00Z')
  ledger = new PostgresLedger({ store: x.w.t.store, now: () => at, keys: KEYS })
  desk = new PromiseDesk(options())
})
afterEach(() => x?.drop())

const options = (more: Partial<PromisesOptions> = {}): PromisesOptions => ({
  store: x.w.t.store, clock: { now: () => at }, keys: KEYS, content: { reveal: async ({ value }) => ({ value }) as never }, isOn: () => true, timeZoneOf: () => 'Europe/Berlin',
  worksOn: (_, day) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()), ...more,
})
const LAWYER = 'If we do not hear from you by 12 January, we hand it to our lawyer.'
const letter = (text: string, more: Partial<Letter> = {}): Letter => ({ text, at: null, by: 'email', sender: 'anna@example.test', name: null, contact: null, ...more })
/** A letter comes in with this run. */
async function comes(scope: RunScope, text: string | Letter[] = `Dear Sir or Madam, the lamp is broken. ${LAWYER} Kind regards`, more: Partial<PromisesOptions> = {}) {
  const wanted = new WantedDays(options(more))
  return wanted.keep(scope, wanted.find(AREA, () => (typeof text === 'string' ? [letter(text)] : text)))
}
let count = 0
async function does(scope: RunScope, id: string, input: JsonObject = {}, { end = 'done', title = id }: { end?: 'done' | 'failed' | null; title?: string } = {}) {
  const schema = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } } }
  const also = await new Promises(options()).ofAction(scope, { id, title, schema, input, shown: input })
  const key = `w/${++count}`
  const taken = await ledger.claim({ scope, requestKey: key, actionId: id, key: [key], input, keyIsSent: false, limits: [] }, also ? { also } : {})
  if (taken.kind !== 'claimed') throw new Error(taken.kind)
  if (end === null) return
  await ledger.send(AREA, taken.attempt.attemptId)
  await ledger.settle(AREA, taken.attempt.attemptId, end === 'done' ? { state: 'done', output: {} } : { state: 'failed', problem: { code: 'no', message: 'no' } as never })
}
const mails = (scope: RunScope, text: string, more: Parameters<typeof does>[3] = {}) => does(scope, 'send-mail', { to: 'anna@example.test', text }, more)
const ends = async ({ runId }: RunScope) => void (await x.w.sql`update runs set state = 'done', ended_at = now() where id = ${runId}`)
async function again(scope: RunScope): Promise<RunScope> {
  const next = await x.addCase({ text: 'again' }, true)
  await x.w.sql`update runs set case_id = ${scope.caseId} where id = ${next.runId}`
  return { ...next, caseId: scope.caseId }
}
/** The run asks the people of a role whether it may do it. */
const asks = async ({ runId }: RunScope, id: string, until: string): Promise<void> => {
  const end = new Date(until)
  await x.w.t.store.inArea(AREA, (tx) => addApproval(tx, {
    id, runId, requestKey: id, digest: id, rule: 'any', title: id, effect: 'final', amount: null, request: { inline: {} }, role: 'lead', standIn: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0,
    askedAt: at, remindAt: end, deadlineAt: end, remindStandInAt: null, endsAt: end, lastStep: null, standInAskedAt: null,
  }))
}
const list = async (which: PromiseList = 'nobody') => (await desk.list(AREA, { list: which, after: null, limit: 50 })).promises
const inShort = async (which: PromiseList = 'nobody') => (await list(which)).map(({ fromThem, what, dueOn }) => `${fromThem ? 'they' : 'we'} ${what} ${dueOn}`)
const later = (hours: number) => void (at = new Date(at.getTime() + hours * 3_600_000))

describe('what is written down', () => {
  test('the sentence, its day, and that they say what happens otherwise', async () => {
    const scope = await x.addCase({ text: 'x' })
    expect(await comes(scope)).toEqual({ today: '2027-01-04', promised: [{ what: 'answer', dueOn: '2027-01-12', saysDay: true, isHere: true, fromThem: true, isLast: true }] })
    expect(await list()).toMatchObject([{ fromThem: true, what: 'answer', dueOn: '2027-01-12', isLast: true, runId: scope.runId, action: null, said: LAWYER, state: 'open', waitsFor: null, isLate: false }])
    const rows = JSON.stringify(await x.w.sql`select * from promises`)
    for (const word of ['lawyer', 'anna', Buffer.from('lawyer').toString('hex')]) expect(rows).not.toContain(word)
  })

  test('the days are counted from the day of the letter, with the working days of the area', async () => {
    await comes(await x.addCase({ text: 'x' }), [letter('Please send us the contract within 14 days.', { at: new Date('2026-12-28T10:00:00Z') })])
    await comes(await x.addCase({ text: 'y' }), [letter('Please answer within three working days.', { at: new Date('2027-01-01T10:00:00Z'), sender: 'ben@example.test' })])
    expect(await inShort()).toEqual(['they answer 2027-01-06', 'they send 2027-01-11'])
  })

  test('once, however often the letter is read and in whatever case, also after somebody has said that it is no deadline', async () => {
    const [a, b, c] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' }), await x.addCase({ text: 'c' })]
    await comes(a)
    await comes(a)
    await comes(b)
    expect(await list()).toMatchObject([{ runId: a.runId }])
    await desk.decide(AREA, (await list())[0]!.id, 'none', PETRA)
    await comes(a)
    await comes(b)
    expect(await list()).toEqual([])
    // of somebody else it is another letter
    await comes(c, [letter(LAWYER, { sender: 'ben@example.test' })])
    expect(await list()).toMatchObject([{ runId: c.runId }])
  })

  test('two agents that read it at the same moment note it once', async () => {
    const runs = await Promise.all(Array.from({ length: 6 }, (_, n) => x.addCase({ text: `${n}` })))
    await Promise.all(runs.map((scope) => comes(scope)))
    expect(await list()).toHaveLength(1)
  })

  test('the newest letter of a case says until when, in whatever order they are read', async () => {
    const [first, second] = [letter('Please answer by 8 January.', { at: new Date('2027-01-02T10:00:00Z') }), letter(LAWYER, { at: new Date('2027-01-03T10:00:00Z') })]
    const [a, b] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' })]
    await comes(a, [first])
    await comes(a, [second])
    await comes(a, [first])
    expect(await inShort()).toEqual(['they answer 2027-01-12'])
    const of = (one: Letter) => ({ ...one, sender: 'ben@example.test' })
    await comes(b, [of(second), of(first)])
    expect(await inShort()).toEqual(['they answer 2027-01-12', 'they answer 2027-01-12'])
  })

  test('nothing of an old letter, of one that we have answered, of a test, or in an area without the page', async () => {
    const scope = await x.addCase({ text: 'x' })
    await comes(scope, [letter('Please answer by 8 December.', { at: new Date('2026-12-01T10:00:00Z') })])
    await comes(scope, [letter('Please answer by 30 June.', { at: new Date('2026-06-01T10:00:00Z') })])
    await comes(scope, lettersOfAnswer([
      { from: 'anna@example.test', text: LAWYER, sentAt: '2027-01-03T10:00:00Z' }, { from: 'us@example.test', isOurs: true, text: 'We have sent a new one.', sentAt: '2027-01-03T12:00:00Z' },
    ]))
    await comes(scope, LAWYER, { isOn: () => false })
    const tried = await x.addCase({ text: 'x' })
    await x.w.sql`update runs set is_test = true where id = ${tried.runId}`
    await comes(tried)
    expect([await inShort(), await inShort('held')]).toEqual([[], []])
    // it comes late, and its day is over already
    await comes(scope, [letter('Please answer by 1 January.', { at: new Date('2026-12-30T10:00:00Z') })])
    expect(await list()).toMatchObject([{ dueOn: '2027-01-01', isLate: true }])
  })

  test('in a list of letters of many people, an answer to one of them is no answer to the others', () => {
    const answered = lettersOfAnswer([
      { from: 'anna@example.test', text: LAWYER, sentAt: '2027-01-03T10:00:00Z' }, { from: 'ben@example.test', text: LAWYER, sentAt: '2027-01-03T10:00:00Z' },
      { from: 'us@example.test', to: ['Anna <anna@example.test>'], isOurs: true, text: 'Here it is.', sentAt: '2027-01-03T12:00:00Z' },
    ])
    expect(answered.map(({ sender, isAnswered = false }) => [sender, isAnswered])).toEqual([['anna@example.test', true], ['ben@example.test', false]])
    const byProgram = lettersOfAnswer([{ from: 'anna@example.test', text: LAWYER, sentAt: '2027-01-03T10:00:00Z' }, { from: 'us@example.test', isOurs: true, isAutomatic: true, text: 'We are not here.', sentAt: '2027-01-03T10:01:00Z' }])
    expect(byProgram[0]!.isAnswered).toBeUndefined()
  })
})

describe('who has it', () => {
  test('a run that works, and nobody while it waits for a person', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    await comes(scope)
    expect([await inShort(), await inShort('held')]).toEqual([[], ['they answer 2027-01-12']])
    await asks(scope, 'yes-1', '2027-01-15T12:00:00Z')
    expect([await list(), await inShort('held')]).toMatchObject([[{ waitsFor: 'approval', openRun: scope.runId }], []])
    // everybody has said yes, and it goes out later
    await x.w.sql`update approvals set goes_at = ${new Date('2027-01-05T09:00:00Z')} where id = 'yes-1'`
    expect(await inShort('held')).toEqual(['they answer 2027-01-12'])
    later(9 * 24)
    expect(await list()).toMatchObject([{ isLate: true }])
  })

  test('it is over with the letter that answers, and not with one that failed, one that says that the letter has come, or one that puts it off', async () => {
    const scope = await x.addCase({ text: 'x' })
    await comes(scope)
    await mails(scope, 'The new lamp is on its way.', { end: 'failed' })
    await does(scope, 'acknowledge-mail', { to: 'anna@example.test', text: 'Your letter has come.' })
    await does(scope, 'label-mail', { label: 'angry' })
    await mails(scope, 'A colleague will call you on 14 January.')
    expect(await inShort()).toEqual(['they answer 2027-01-12', 'we answer 2027-01-14'])
    await mails(scope, 'The new lamp is on its way.')
    expect((await inShort()).filter((one) => one.startsWith('they'))).toEqual([])
    expect(await list('held')).toMatchObject([{ fromThem: true, done: { action: 'send-mail' } }])
  })

  test('a promise for an earlier day than theirs takes its place', async () => {
    const scope = await x.addCase({ text: 'x' })
    await comes(scope)
    await mails(scope, 'A colleague will call you on Friday.')
    expect(await inShort()).toEqual(['we answer 2027-01-08'])
  })

  test('money is paid by no letter, and what is to be done is done by what is no letter too', async () => {
    const [money, done] = [await x.addCase({ text: 'a' }), await x.addCase({ text: 'b' })]
    await comes(money, 'Please transfer the amount by 12 January.')
    await comes(done, [letter('Please cancel the contract by 11 January.', { sender: 'ben@example.test' })])
    expect(await inShort()).toEqual(['they do 2027-01-11', 'they money 2027-01-12'])
    await mails(money, 'We do not owe you anything.')
    await does(done, 'cancel-contract')
    expect(await inShort()).toEqual(['they money 2027-01-12'])
    await does(money, 'book-invoice', { amount: '40.00' })
    expect(await inShort()).toEqual([])
  })

  test('in a conversation with the answer of this message, unless it puts them off', async () => {
    const [a, b] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true)]
    const promises = new Promises(options())
    const answers = (scope: RunScope, text: string) => x.w.t.store.inArea(AREA, (tx) => promises.writeAnswer(tx, scope, promises.ofAnswer(AREA, text), []))
    for (const scope of [a, b]) await comes(scope, [letter(LAWYER, { sender: null })])
    await answers(a, 'The new lamp was sent yesterday, and comes tomorrow.')
    await answers(b, 'Somebody will call you on 14 January.')
    for (const scope of [a, b]) await ends(scope)
    expect((await list()).map(({ fromThem, runId }) => [fromThem, runId])).toEqual([[true, b.runId], [false, b.runId]])
  })

  test('with both sides in one list or one side alone, and the alert counts each of them', async () => {
    const scope = await x.addCase({ text: 'x' })
    await mails(await x.addCase({ text: 'y' }), 'We will call you on 12 January.')
    await comes(scope)
    expect((await inShort()).toSorted()).toEqual(['they answer 2027-01-12', 'we answer 2027-01-12'])
    for (const fromThem of [true, false]) expect((await desk.list(AREA, { list: 'nobody', fromThem, after: null, limit: 5 })).promises).toMatchObject([{ fromThem }])
    expect(await x.w.t.store.inArea(AREA, (tx) => listPromisesDue(tx, { from: '2027-01-12', until: '2027-01-12', today: '2027-01-04' }))).toEqual([{ dueOn: '2027-01-12', fromThem: false, count: 1 }, { dueOn: '2027-01-12', fromThem: true, count: 1 }])
  })

  test('that another system sees to what letters want says nothing about what we promise', async () => {
    const scope = await x.addCase({ text: 'x' })
    await comes(scope)
    await desk.decide(AREA, (await list())[0]!.id, 'elsewhere', PETRA)
    await comes(await x.addCase({ text: 'y' }), [letter(LAWYER, { sender: 'ben@example.test' })])
    await mails(scope, 'We will call you on Friday.')
    expect(await inShort()).toEqual(['we answer 2027-01-08'])
    const [event] = (await x.events()).filter(({ type }) => type === 'promise.elsewhere')
    expect(event!.details).toMatchObject({ of: 'them', what: 'answer', due: '2027-01-12' })
    expect(JSON.stringify(event)).not.toContain('lawyer')
  })
})

describe('who hears of it', () => {
  test('the agent that works on it, with how near the day is, and one that works for the same person in another case', async () => {
    const scope = await x.addCase({ text: 'x' }, true)
    await comes(scope)
    const before = (of: RunScope) => new Promises(options()).before(of, { isTalk: false })
    const mine = (await before(scope))!
    expect(mine.promised).toEqual([{ what: 'answer', dueOn: '2027-01-12', saysDay: true, isHere: true, fromThem: true, isLast: true }])
    const words = promisesForAgent(mine.promised, mine.today)
    expect(words).toContain('In this case: they want an answer by 2027-01-12, and that is in 8 days. They say what happens otherwise.')
    expect(words).not.toContain('This company has promised')
    const other = await x.addCase({ text: 'y' }, true)
    await x.w.sql`update runs set input = ${{ from: 'Anna@Example.test', text: 'Hello' }} where id = ${other.runId}`
    await ends(scope)
    expect(await before(other)).toMatchObject({ promised: [{ isHere: false, fromThem: true }] })
    await mails(scope, 'The new lamp is on its way.')
    expect([await before(await again(scope)), await before(other)]).toEqual([null, null])
  })

  test('whoever has to say yes: the day stands there, and it comes before what has more time', async () => {
    const [angry, calm, asked] = [await x.addCase({ text: 'a' }, true), await x.addCase({ text: 'b' }, true), await x.addCase({ text: 'c' }, true)]
    await asks(calm, 'calm', '2027-01-14T12:00:00Z')
    await asks(angry, 'angry', '2027-01-15T12:00:00Z')
    await asks(asked, 'soon', '2027-01-12T12:00:00Z')
    const inbox = (more: object = {}) => x.w.t.store.inArea(AREA, (tx) => listInbox(tx, { personId: 'petra', who: ['lead'], timeZone: 'Europe/Berlin', ...more }))
    expect((await inbox()).map(({ id }) => id)).toEqual(['soon', 'calm', 'angry'])
    await comes(angry)
    const all = await inbox()
    expect(all.map(({ id, wanted }) => [id, wanted?.dueOn ?? null])).toEqual([['soon', null], ['angry', '2027-01-12'], ['calm', null]])
    // its own deadline is as it was, and the list goes on behind it
    expect([all[1]!.until, all[1]!.orderedBy]).toEqual([new Date('2027-01-15T12:00:00Z'), new Date('2027-01-12T23:00:00Z')])
    expect((await inbox({ after: all[1], limit: 5 })).map(({ id }) => id)).toEqual(['calm'])
    expect((await inbox({ until: new Date('2027-01-13T00:00:00Z') })).map(({ id }) => id)).toEqual(['soon', 'angry'])
    expect(await x.w.t.store.inArea(AREA, (tx) => listWantedOfRuns(tx, [angry.runId, calm.runId], 'petra'))).toEqual([{ runId: angry.runId, what: 'answer', dueOn: '2027-01-12', inTalk: false, isLast: true, inFile: null }])
  })

  test('whoever has said it themselves in their conversation is not told so, and a colleague is; what stands in a letter that the agent read for them, they are told too', async () => {
    const talk = await x.addCase({ text: 'a' }, true)
    const { releaseId } = (await x.w.t.store.inArea(AREA, (tx) => getRun(tx, talk.runId)))!
    await x.w.sql`insert into people (id, issuer, subject, name, created_at) values ('petra', 'https://issuer', 'petra', 'Petra', now()) on conflict do nothing`
    await x.w.t.store.inArea(AREA, (tx) => addConversation(tx, { id: crypto.randomUUID(), personId: 'petra', package: 'x', agent: 'clerk', caseId: talk.caseId, firstRunId: talk.runId, releaseId, title: null, beginKey: null, keepMs: 30 * 86_400_000, at }))
    await asks(talk, 'of-talk', '2027-01-15T12:00:00Z')
    const seenBy = (personId: string) => x.w.t.store.inArea(AREA, async (tx) => [
      ...(await listInbox(tx, { personId, who: ['lead'], timeZone: 'Europe/Berlin' })).map(({ wanted }) => wanted && [wanted.dueOn, wanted.inTalk]),
      ...(await listWantedOfRuns(tx, [talk.runId], personId)).map(({ dueOn, inTalk }) => [dueOn, inTalk]),
    ])
    await comes(talk, [letter('I need your answer by 12 January.', { by: 'page', sender: null })])
    expect(await list()).toMatchObject([{ inTalk: true }])
    expect([await seenBy('petra'), await seenBy('otto')]).toEqual([[null], [['2027-01-12', true], ['2027-01-12', true]]])
    await comes(talk, [letter('Payment is due by 20 January.')])
    expect([await seenBy('petra'), await seenBy('otto')]).toEqual([[['2027-01-20', false], ['2027-01-20', false]], [['2027-01-12', true], ['2027-01-12', true]]])
  })
})
