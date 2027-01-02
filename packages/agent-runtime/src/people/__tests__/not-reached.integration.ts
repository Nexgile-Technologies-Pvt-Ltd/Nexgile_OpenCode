/** An email that never arrives (#2215): the mail server does not know the address of somebody who has to answer, or there is none. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ApprovalRequest } from '../../contracts/index.ts'
import { areasWhereWaits, endAbsence, listNotReached, listTurnApprovals, sayAway } from '../../store/index.ts'
import { InboxClockwork, MailDelayed, MailRefused, MOST_TRIES, type Mail, type Mailer } from '../index.ts'
import { HOUR, MINUTE, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
const mails: Mail[] = []
/** What the mail server says of an address. It takes the others. */
const says = new Map<string, Error>()
const mailer: Mailer = {
  async send(mail) {
    const no = says.get(mail.to)
    if (no) throw no
    mails.push(mail)
  },
  check: async () => {},
  async close() {},
}
const round = () => new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: { mailer, address: 'https://agents.example.com/' } }).round()
const UNKNOWN = new MailRefused('550: no such mailbox ada@acme.test', '550_5_1_1')

beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())
beforeEach(async () => {
  for (const table of ['approvals', 'questions']) await w.sql.unsafe(`update ${table} set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`)
  for (const table of ['notices', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
  await w.sql`update people set email = id || '@acme.test', email_since = ${w.clock.now()}`
  w.warnings.length = 0
  mails.length = 0
  says.clear()
  w.clock.forward(HOUR)
})

async function asked(who: Partial<ApprovalRequest['people']> = {}, more: Partial<ApprovalRequest> = {}): Promise<string> {
  const end = new Date(w.clock.at + 200 * HOUR).toISOString()
  return (await w.approvals.ask(refundRequest(w, await w.newRun(), { people: { ...refundRequest(w, 'x').people, standInRole: null, end, ...who }, ...more }))).approvalId
}
const entries = async () => [...((await w.sql`select code, about::text as about, message, times from troubles order by code, about::text`) as Array<{ code: string; about: string; message: string; times: number }>)]
const unreached = (id: string) => w.deps.store.inArea('finance', (tx) => listNotReached(tx, id), 'test')
/** What the clockwork asks before it looks into an area. */
const isWaiting = async () => (await w.deps.store.asAdministrator((tx) => areasWhereWaits(tx, { lists: ['emails'], areas: ['finance'], now: w.clock.now() }), 'test')).length > 0
/** What the person reads who waits for it in a conversation. */
const isUnreached = async (id: string) => {
  const [row] = (await w.sql`select run_id as run from approvals where id = ${id}`) as Array<{ run: string }>
  return (await w.deps.store.inArea('finance', (tx) => listTurnApprovals(tx, [row!.run]), 'test'))[0]!.isUnreached
}
const comesWith = (id: string, email: string | null) => w.sql`update people set email = ${email}, email_since = ${w.clock.now()} where id = ${id}`

describe('the mail server does not know the address of the only one who may answer', () => {
  test('an operator hears at once that no email reaches them, and the page Problems says who it is and why, without the address', async () => {
    says.set('ada@acme.test', UNKNOWN)
    const id = await asked({ role: 'person:ada' })
    await round()
    expect(await w.notices(id)).toEqual(['asked ada', 'nobody otto'])
    expect(await entries()).toEqual([{ code: 'mail.not_reached', about: '{"person": "ada"}', times: 1, message: expect.stringContaining('The mail server does not take their address (it says "550_5_1_1")') }])
    expect(JSON.stringify([await entries(), w.warnings])).not.toContain('acme.test')
    expect(await unreached(id)).toEqual([{ person: 'ada', name: 'Ada', because: 'refused' }])

    await round()
    expect(mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
    expect(mails[0]!.text).toContain('An approval waits, and no email reaches enough of the people who can answer it. The page Problems says who they are.')
    expect(mails[0]!.text).toContain(`/inbox/${id}`)
  })

  test('whoever is away does not count among those who know of it', async () => {
    says.set('ada@acme.test', UNKNOWN)
    await w.deps.store.inArea('finance', (tx) => sayAway(tx, { personId: 'ben', firstDay: null, lastDay: new Date(w.clock.at + 30 * 24 * HOUR).toISOString().slice(0, 10), by: 'otto', at: w.clock.now() }), 'test')
    try {
      const id = await asked()
      await round()
      // Ada is here, so nobody was told that too few are. Her email does not arrive, and Ben reads his when he is back
      expect(await w.notices(id)).toEqual(['asked ada', 'asked ben', 'nobody otto'])
      await round()
      expect(mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
      expect(mails[0]!.text).toContain('An approval waits, and no email reaches enough of the people who can answer it.')
    } finally {
      await w.deps.store.inArea('finance', (tx) => endAbsence(tx, 'ben', w.clock.now()), 'test')
    }
  })

  test('the same for a question', async () => {
    says.set('ada@acme.test', UNKNOWN)
    const [deadline, end] = [100, 200].map((hours) => new Date(w.clock.at + hours * HOUR).toISOString()) as [string, string]
    const { questionId } = await w.questions.ask(reasonQuestion(w, await w.newRun(), { people: { role: 'person:ada', standInRole: null, deadline, end } }))
    await round()
    await round()
    expect(await w.notices(questionId)).toEqual(['asked ada', 'nobody otto'])
    expect(mails.map(({ text }) => text)).toEqual([expect.stringContaining('A question waits, and no email reaches enough of the people who can answer it.')])
  })

  test('as soon as the sign-in service gives another address, it goes there, once, and the entry is gone', async () => {
    says.set('ada@acme.test', UNKNOWN)
    const id = await asked({ role: 'person:ada' })
    await round()
    w.clock.forward(HOUR)
    // she comes back with the same address: nothing has changed, so nobody tries it once more
    await w.sql`update people set last_seen_at = ${w.clock.now()} where id = 'ada'`
    await round()
    expect(mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
    expect([await isWaiting(), await isUnreached(id)]).toEqual([false, true])

    await comesWith('ada', 'ada@newname.test')
    // the clockwork hears it without a look into each area
    expect(await isWaiting()).toBe(true)
    await round()
    expect([await isWaiting(), await isUnreached(id)]).toEqual([false, false])
    w.clock.forward(HOUR)
    await round()
    expect(mails.map(({ to }) => to)).toEqual(['otto@acme.test', 'ada@newname.test'])
    expect(mails[1]!.text).toContain(`/inbox/${id}`)
    expect([await entries(), await unreached(id)]).toEqual([[], []])
  })

  test('what was decided meanwhile does not go to the new address', async () => {
    says.set('ada@acme.test', UNKNOWN)
    const id = await asked({ role: 'person:ada' })
    await round()
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    w.clock.forward(HOUR)
    await comesWith('ada', 'ada@newname.test')
    await round()
    expect(mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
    expect(await entries()).toEqual([])
  })

  test('the new address is none either: it is written down once more', async () => {
    says.set('ada@acme.test', UNKNOWN).set('ada@newname.test', new MailRefused('550: no', '550_5_1_10'))
    const id = await asked({ role: 'person:ada' })
    await round()
    w.clock.forward(HOUR)
    await comesWith('ada', 'ada@newname.test')
    await round()
    expect(await entries()).toMatchObject([{ about: '{"person": "ada"}', message: expect.stringContaining('550_5_1_10') }])
    expect(await unreached(id)).toEqual([{ person: 'ada', name: 'Ada', because: 'refused' }])
  })
})

describe('others who may answer know of it', () => {
  test('one of two is reached: the entry says who is not, and no operator has to look for somebody', async () => {
    says.set('ada@acme.test', UNKNOWN)
    const id = await asked()
    await round()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben'])
    expect(mails.map(({ to }) => to)).toEqual(['ben@acme.test'])
    expect(await entries()).toMatchObject([{ about: '{"person": "ada"}' }])
    expect(await unreached(id)).toEqual([{ person: 'ada', name: 'Ada', because: 'refused' }])
  })

  test('two have to say yes, and one of the two is not reached', async () => {
    says.set('ada@acme.test', UNKNOWN)
    const id = await asked({}, { twoPeople: true })
    await round()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben', 'nobody otto'])
  })
})

test('somebody without an address, until the sign-in service gives one', async () => {
  await comesWith('ada', null)
  w.clock.forward(HOUR)
  const id = await asked({ role: 'person:ada' })
  await round()
  expect(await entries()).toMatchObject([{ code: 'mail.not_reached', about: '{"person": "ada"}', message: expect.stringContaining('The sign-in service gives no email address for them') }])
  expect(await unreached(id)).toEqual([{ person: 'ada', name: 'Ada', because: 'no_address' }])
  w.clock.forward(HOUR)
  await comesWith('ada', 'ada@acme.test')
  await round()
  await round()
  expect(mails.map(({ to }) => to).toSorted()).toEqual(['ada@acme.test', 'otto@acme.test'])
  expect(await entries()).toEqual([])
})

test('a mailbox that is full is no trouble of the mail server: nobody hears of it while it is tried, and then the entry names the person', async () => {
  says.set('ada@acme.test', new MailDelayed('452: full', '452_4_2_2'))
  const id = await asked({ role: 'person:ada' })
  for (let tries = 0; tries < MOST_TRIES; tries++) {
    await round()
    if (tries < MOST_TRIES - 1) expect(await entries()).toEqual([])
    w.clock.forward(5 * MINUTE * 2 ** tries)
  }
  expect(await entries()).toMatchObject([{ code: 'mail.not_reached', message: expect.stringContaining('Their mailbox took no email for ten hours (the mail server says "452_4_2_2")') }])
  expect(await w.notices(id)).toEqual(['asked ada', 'nobody otto'])
  // the next email arrives: the mailbox was emptied
  says.clear()
  w.clock.forward(HOUR)
  await asked({ role: 'person:ada' })
  await round()
  expect(mails.map(({ to }) => to)).toContain('ada@acme.test')
  expect(await entries()).toEqual([])
})
