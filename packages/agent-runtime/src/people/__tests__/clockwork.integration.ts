/** The clockwork on a real PostgreSQL (GTW-4): reminders, stand-ins and last ends at their time, once, over a restart and with two programs. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ApprovalRequest } from '../../contracts/index.ts'
import { addNotices, addStop, endStop } from '../../store/index.ts'
import { testCertificates } from '../../telemetry/testing/index.ts'
import { COLLECT_HARM_MS, COLLECT_MS, InboxClockwork, MailDelayed, MailRefused, MOST_TRIES, smtpMailer, type Mail, type Mailer } from '../index.ts'
import { sendNext } from '../mail/outbox.ts'
import { startMailServer } from '../testing/index.ts'
import { digestOfText, HOUR, MINUTE, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
const mails: Mail[] = []
/** What the mail server answers to the next mails; `null` takes one. */
let answers: Array<Error | null> = []
const mailer: Mailer = {
  async send(mail) {
    const answer = answers.shift() ?? null
    if (answer) throw answer
    mails.push(mail)
  },
  check: async () => {},
  async close() {},
}
const newClockwork = (mail = true) =>
  new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: mail ? { mailer, address: 'https://agents.example.com/' } : null })

beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())
beforeEach(async () => {
  // each test begins with an empty inbox and nobody who got an email a moment ago
  await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`delete from notices`
  w.engine.told.length = 0
  w.warnings.length = 0
  mails.length = 0
  answers = []
})

async function asked(change: Partial<ApprovalRequest> = {}): Promise<{ id: string; runId: string }> {
  const runId = await w.newRun()
  return { id: (await w.approvals.ask(refundRequest(w, runId, change))).approvalId, runId }
}
const stateOf = async (id: string) => (await w.approvals.get('finance', id))!.state
const told = (runId: string) => w.engine.told.filter(s => s.runId === runId).map(s => s.value)

describe('48 hours for an approval', () => {
  test('the reminder after 24, the stand-in after 48, reminded after 72, and over after 96: the run hears it', async () => {
    const clockwork = newClockwork(false)
    const { id, runId } = await asked()
    const seen: Array<[number, string[], string]> = []
    for (let hour = 0; hour <= 97; hour++) {
      const before = await w.notices(id)
      await clockwork.round()
      const fresh = (await w.notices(id)).filter(n => !before.includes(n))
      if (fresh.length > 0 || (await stateOf(id)) !== (seen.at(-1)?.[2] ?? 'open')) seen.push([hour, fresh, await stateOf(id)])
      w.clock.forward(HOUR)
    }
    expect(seen).toEqual([
      [24, ['remind ada', 'remind ben'], 'open'],
      [48, ['stand_in cora'], 'open'],
      [72, ['remind cora'], 'open'],
      [96, [], 'over'],
    ])
    expect(told(runId)).toEqual(['over'])
    expect((await w.events(runId)).at(-1)).toMatchObject({ type: 'approval.decided', actor: { kind: 'system' }, details: { result: 'over', people: [], reason: 'Nobody answered in time.' } })
  })

  test('nobody is asked again after the decision', async () => {
    const { id } = await asked()
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    w.clock.forward(100 * HOUR)
    expect(await newClockwork().round()).toEqual({ steps: 0, signals: 0, mails: 0 })
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben'])
    expect(await stateOf(id)).toBe('given')
  })

  test('one yes of two before the deadline: only the others are reminded', async () => {
    const { id } = await asked({ twoPeople: true })
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    w.clock.forward(24 * HOUR)
    await newClockwork(false).round()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben', 'remind ben'])
  })

  test('nobody is left who could decide: at the reminder the operators hear it, and not only when it is over', async () => {
    const { deadline } = refundRequest(w, 'x').people
    const people = { role: 'person:ada', standInRole: null, deadline, end: deadline }
    const { id } = await asked({ people })
    const two = await asked({ twoPeople: true, digest: digestOfText('two') })
    await w.approvals.decide({ areaId: 'finance', approvalId: two.id, person: 'ben', answer: 'yes', reason: null })
    const runId = await w.newRun()
    const { questionId } = await w.questions.ask(reasonQuestion(w, runId, { people }))
    await w.sql`update people set deactivated_at = now() where id = 'ada'`
    try {
      w.clock.forward(24 * HOUR)
      await newClockwork(false).round()
    } finally {
      await w.sql`update people set deactivated_at = null where id = 'ada'`
    }
    expect(await w.notices(id)).toEqual(['asked ada', 'nobody otto'])
    expect(await w.notices(questionId)).toEqual(['asked ada', 'nobody otto'])
    expect((await w.notices(two.id)).filter(notice => notice.endsWith('otto'))).toEqual(['nobody otto'])
  })

  test('two are needed, and when the stand-in is asked they are the only one left: the operators hear it then', async () => {
    const { id } = await asked({ twoPeople: true })
    w.clock.forward(24 * HOUR)
    await newClockwork(false).round()
    expect((await w.notices(id)).filter(notice => notice.endsWith('otto'))).toEqual([])
    await w.sql`update people set deactivated_at = now() where id in ('ada', 'ben')`
    try {
      w.clock.forward(24 * HOUR)
      await newClockwork(false).round()
    } finally {
      await w.sql`update people set deactivated_at = null where id in ('ada', 'ben')`
    }
    expect((await w.notices(id)).filter(notice => !/^(asked|remind) /.test(notice))).toEqual(['nobody otto', 'stand_in cora'])
  })

  test('approver and stand-in are the same person: the operators hear at the deadline that there is nobody else', async () => {
    const { id } = await asked({ people: { ...refundRequest(w, 'x').people, role: 'role:one-lead', standInRole: 'role:one-head' } })
    expect(await w.notices(id)).toEqual(['asked dora'])
    w.clock.forward(48 * HOUR)
    await newClockwork(false).round()
    expect((await w.notices(id)).sort()).toEqual(['asked dora', 'nobody_else otto', 'stand_in dora'])
    expect((await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'dora', answer: 'yes', reason: null })).kind).toBe('taken')
  })

  test('no program was there for a week: the stand-in is asked now and has the whole time', async () => {
    const { id } = await asked()
    w.clock.forward(7 * 24 * HOUR)
    await newClockwork(false).round()
    expect(await w.notices(id)).toEqual(['asked ada', 'asked ben', 'stand_in cora'])
    w.clock.forward(47 * HOUR)
    await newClockwork(false).round()
    expect(await stateOf(id)).toBe('open')
    w.clock.forward(HOUR)
    await newClockwork(false).round()
    expect(await stateOf(id)).toBe('over')
  })
})

describe('questions', () => {
  test('have the same clock, and the run goes on without an answer', async () => {
    const runId = await w.newRun()
    const { questionId } = await w.questions.ask(reasonQuestion(w, runId))
    w.clock.forward(12 * HOUR)
    await newClockwork(false).round()
    expect(await w.notices(questionId)).toEqual(['asked sam', 'remind sam'])
    w.clock.forward(12 * HOUR)
    await newClockwork(false).round()
    expect((await w.questions.get('finance', questionId))!.state).toBe('over')
    expect(told(runId)).toMatchObject([{ state: 'over', answer: null }])
  })
})

describe('more than one program, and one that stops', () => {
  test('four rounds at the same moment do each step once', async () => {
    const all = await Promise.all(Array.from({ length: 30 }, () => asked({ people: { ...refundRequest(w, 'x').people, standInRole: null, end: new Date(w.clock.at + 48 * HOUR).toISOString() } })))
    w.clock.forward(48 * HOUR)
    await Promise.all(Array.from({ length: 4 }, () => newClockwork().round()))
    // a row that another one held is done by a later round
    await newClockwork().round()
    for (const { id, runId } of all) {
      expect(await stateOf(id)).toBe('over')
      expect(told(runId)).toEqual(['over'])
      expect((await w.events(runId)).map(e => e.type)).toEqual(['approval.asked', 'approval.decided'])
    }
  })

  test('the last end and a yes at the same moment: one of them', async () => {
    for (let round = 0; round < 8; round++) {
      const { id, runId } = await asked({ people: { ...refundRequest(w, 'x').people, standInRole: null, end: new Date(w.clock.at + 48 * HOUR).toISOString() } })
      w.clock.forward(48 * HOUR - 1)
      const yes = w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
      w.clock.forward(1)
      const [said] = await Promise.all([yes, newClockwork(false).round()])
      await newClockwork(false).round()
      const state = await stateOf(id)
      expect(state).toBe(said.kind === 'taken' ? 'given' : 'over')
      expect(told(runId)).toEqual([state])
    }
  })

  test('a row that a decision holds at this moment is left alone', async () => {
    const { id } = await asked({ people: { ...refundRequest(w, 'x').people, standInRole: null, end: new Date(w.clock.at + 48 * HOUR).toISOString() } })
    w.clock.forward(48 * HOUR)
    await w.sql.begin(async tx => {
      await tx`update approvals set state = 'given', ended_at = now(), next_at = null where id = ${id}`
      expect(await Promise.race([newClockwork(false).round(), Bun.sleep(2_000).then(() => 'it waits')])).toEqual({ steps: 0, signals: 0, mails: 0 })
    })
    await newClockwork(false).round()
    expect(await stateOf(id)).toBe('given')
  })

  test('a signal that the engine did not take is sent in the next round, and once', async () => {
    const { id, runId } = await asked()
    w.engine.isDown = true
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    expect((await newClockwork(false).round()).signals).toBe(0)
    w.engine.isDown = false
    expect(told(runId)).toEqual([])
    expect((await newClockwork(false).round()).signals).toBe(1)
    expect((await newClockwork(false).round()).signals).toBe(0)
    expect(told(runId)).toEqual(['given'])
  })

  test('the record cannot be written: the end waits, and comes later', async () => {
    const { id } = await asked({ people: { ...refundRequest(w, 'x').people, standInRole: null, end: new Date(w.clock.at + 48 * HOUR).toISOString() } })
    w.clock.forward(48 * HOUR)
    w.record.isDown = true
    try {
      await newClockwork(false).round()
    } finally {
      w.record.isDown = false
    }
    expect(await stateOf(id)).toBe('open')
    expect(w.warnings).toEqual([{ event: 'people.step_failed', details: { about: 'approval', id, error: 'Error' } }])
    await newClockwork(false).round()
    expect(await stateOf(id)).toBe('over')
  })

  test('it works until it is stopped, also when a round fails', async () => {
    const stop = new AbortController()
    let rounds = 0
    const store = { ...w.deps.store, asAdministrator: async () => { rounds++; throw new Error('no database') } } as unknown as PeopleWorld['deps']['store']
    const waits: number[] = []
    const clock = { now: w.clock.now, waitUntil: async (time: Date) => { if (waits.push(time.getTime() - w.clock.at) === 3) stop.abort() } }
    await new InboxClockwork({ ...w.deps, store, clock }, { mail: null }).run(stop.signal)
    expect([rounds, waits]).toEqual([3, [10_000, 10_000, 10_000]])
    expect(w.warnings.map(x => x.event)).toEqual(Array.from({ length: 3 }, () => 'people.round_failed'))
  })
})

describe('emails', () => {
  test('say that something waits, until when and where, and nothing about the case', async () => {
    const { id } = await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null } })
    await newClockwork().round()
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ to: 'ada@acme.test', subject: 'Finance: an approval waits' })
    expect(mails[0]!.text).toContain(`An approval waits for you.\nUntil `)
    expect(mails[0]!.text).toContain(`\nhttps://agents.example.com/areas/finance/inbox/${id}\n`)
    // the id in the link is made by chance and can have an 800 in it
    for (const secret of ['800', 'EUR', 'INV-4711', 'refund', 'Sam', 'Ada', 'case-1']) expect(`${mails[0]!.subject}\n${mails[0]!.text.replaceAll(id, '')}`).not.toContain(secret)
  })

  test('who said yes hears it when nothing came of it: each of two people, once, and nobody else', async () => {
    const { id, runId } = await asked({ twoPeople: true })
    for (const person of ['ada', 'ben']) await w.approvals.decide({ areaId: 'finance', approvalId: id, person, answer: 'yes', reason: null })
    const about = { areaId: 'finance', approvalId: id, runId, requestKey: refundRequest(w, runId).requestKey, reason: 'The rule has changed.' }
    // whoever names an approval that is not their own says nothing about it
    await w.approvals.notDone({ ...about, requestKey: 'another' })
    await w.approvals.notDone({ ...about, runId: await w.newRun() })
    expect((await w.notices(id)).filter(notice => notice.startsWith('not_done'))).toEqual([])
    await Promise.all([1, 2, 3].map(() => w.approvals.notDone(about)))
    expect(await stateOf(id)).toBe('given')
    expect((await w.notices(id)).filter(notice => notice.startsWith('not_done'))).toEqual(['not_done ada', 'not_done ben'])
    while ((await newClockwork().round()).mails > 0);
    expect(mails.map(({ to, subject }) => `${to} ${subject}`).sort()).toEqual(['ada@acme.test Finance: an approval led to nothing', 'ben@acme.test Finance: an approval led to nothing'])
  })

  test('the run asks for something else after the yes: the first yes led to nothing, and that is said', async () => {
    const { id, runId } = await asked()
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    await w.approvals.ask(refundRequest(w, runId, { digest: digestOfText('something else') }))
    expect([await stateOf(id), (await w.notices(id)).filter(notice => notice.startsWith('not_done'))]).toEqual(['withdrawn', ['not_done ada']])
  })

  test('who said yes does not hear that nothing came of it when it was done after all, before the email went out', async () => {
    const { id, runId } = await asked()
    await newClockwork().round()
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    const { requestKey, digest } = refundRequest(w, runId)
    await w.approvals.notDone({ areaId: 'finance', approvalId: id, runId, requestKey, reason: 'The limit has no room.' })
    // the limit has room again, and an operator lets the step go again: all of it within the ten minutes in which one email holds back the next
    w.clock.forward(MINUTE)
    expect(await w.approvals.use({ areaId: 'finance', approvalId: id, runId, requestKey, digest })).toMatchObject({ kind: 'ok' })
    w.clock.forward(COLLECT_MS)
    await newClockwork().round()
    expect(mails.map(({ to, subject }) => `${to} ${subject}`).sort()).toEqual(['ada@acme.test Finance: an approval waits', 'ben@acme.test Finance: an approval waits'])
  })

  test('the run ends before what was approved is done: who said yes hears that nothing came of it', async () => {
    const [a, b] = [await asked(), await asked()]
    await w.approvals.decide({ areaId: 'finance', approvalId: a.id, person: 'ada', answer: 'yes', reason: null })
    for (const { runId } of [a, b]) await w.approvals.withdraw('finance', runId, 'An operator ended the run.')
    expect([await stateOf(a.id), await stateOf(b.id)]).toEqual(['withdrawn', 'withdrawn'])
    expect((await w.notices(a.id)).filter(notice => notice.startsWith('not_done'))).toEqual(['not_done ada'])
    expect((await w.notices(b.id)).filter(notice => notice.startsWith('not_done'))).toEqual([])
  })

  test('what is asked shortly before an older email is given up has all its tries', async () => {
    const people = { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null, end: new Date(w.clock.at + 400 * HOUR).toISOString() }
    const old = await asked({ people })
    answers = Array.from({ length: 1_000 }, () => new MailDelayed('451: later', '451'))
    // the eighth and last try of the first one is after 635 minutes
    for (let minute = 0; minute < 600; minute += 5, w.clock.forward(5 * MINUTE)) await newClockwork().round()
    const young = await asked({ people })
    for (let minute = 600; minute <= 640; minute += 5, w.clock.forward(5 * MINUTE)) await newClockwork().round()
    answers = []
    w.clock.forward(HOUR)
    await newClockwork().round()
    expect(mails.map(({ to, text }) => [to, text.includes(old.id), text.includes(young.id)])).toEqual([['ada@acme.test', false, true]])
  })

  test('the first goes at once, the next ones within ten minutes are one', async () => {
    const people = { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null }
    await asked({ people })
    await newClockwork().round()
    expect(mails).toHaveLength(1)
    for (let i = 0; i < 3; i++) await asked({ people })
    w.clock.forward(COLLECT_MS - MINUTE)
    await newClockwork().round()
    expect(mails).toHaveLength(1)
    w.clock.forward(MINUTE + 1)
    await newClockwork().round()
    expect(mails.map(m => m.subject)).toEqual(['Finance: an approval waits', 'Finance: 3 things wait'])
    w.clock.forward(HOUR)
    await newClockwork().round()
    expect(mails).toHaveLength(2)
  })

  test('about a text that can hurt somebody waits a minute at most, and stands before twenty other things', async () => {
    const people = { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null }
    await asked({ people })
    await newClockwork().round()
    expect(mails).toHaveLength(1)
    for (let i = 0; i < 25; i++) await asked({ people })
    const notice = (id: string) => w.t.store.inArea('finance', (tx) => addNotices(tx, { about: 'harm', id }, 'asked', ['ada'], w.clock.now()))
    await notice('run:r-1')
    w.clock.forward(COLLECT_HARM_MS - 1_000)
    await newClockwork().round()
    expect(mails).toHaveLength(1)
    w.clock.forward(2_000)
    await newClockwork().round()
    expect(mails).toHaveLength(2)
    expect(mails[1]!.subject).toBe('Finance: look at a text now, somebody may need help')
    expect(mails[1]!.text.split('\n')[1]).toBe('https://agents.example.com/areas/finance/runs/r-1')
    expect(mails[1]!.text).toContain('More is in your inbox.')
    // the same thing twice is one email, and what follows it is no flood
    await notice('run:r-1')
    for (let i = 0; i < 50; i++) await notice(`run:s-${i}`)
    w.clock.forward(COLLECT_HARM_MS + 1_000)
    await newClockwork().round()
    await newClockwork().round()
    expect(mails).toHaveLength(3)
    // other things still wait their ten minutes
    await asked({ people })
    w.clock.forward(2 * COLLECT_HARM_MS)
    await newClockwork().round()
    expect(mails).toHaveLength(3)
  })

  test('nobody gets one about what is decided, or what they may not decide any more', async () => {
    const a = await asked()
    await w.approvals.decide({ areaId: 'finance', approvalId: a.id, person: 'ada', answer: 'yes', reason: null })
    const b = await asked()
    await w.take('ben', 'finance-lead')
    try {
      await newClockwork().round()
    } finally {
      await w.give('ben', 'finance-lead')
    }
    expect(mails.map(m => m.to)).toEqual(['ada@acme.test'])
    expect(mails[0]!.text).not.toContain(a.id)
    expect(mails[0]!.text).toContain(b.id)
    const rows = (await w.sql`select person_id, about_id, result from notices order by 1, 2`) as Array<{ person_id: string; about_id: string; result: string }>
    expect(rows.map(r => `${r.person_id} ${r.about_id === a.id ? 'a' : 'b'} ${r.result}`).sort()).toEqual(['ada a not_needed', 'ada b sent', 'ben a not_needed', 'ben b not_needed'])
  })

  test('a stop that still holds goes to an operator with the page where stops are taken away; once it is gone, nobody hears of it', async () => {
    const at = w.clock.now()
    await w.deps.store.inArea('finance', async tx => {
      for (const id of ['holds', 'gone']) {
        await addStop(tx, { id, covers: 'tool', target: 'book-refund', form: 'pause', reason: 'Odd amounts of INV-4711.', by: 'otto', at })
        await addNotices(tx, { about: 'stop', id }, 'still_stopped', ['otto', 'ada'], at)
      }
      await endStop(tx, 'gone', { by: 'otto', reason: 'Repaired.', at })
    })
    await newClockwork().round()
    expect(mails.map(({ to, subject }) => `${to} ${subject}`)).toEqual(['otto@acme.test Finance: a stop still holds'])
    expect(mails[0]!.text).toContain('\nhttps://agents.example.com/areas/finance/agents\n')
    for (const secret of ['Odd', 'INV-4711', 'book-refund']) expect(mails[0]!.text).not.toContain(secret)
    await w.deps.store.inArea('finance', tx => endStop(tx, 'holds', { by: 'otto', reason: 'Repaired.', at }))
  })

  test('a mail server that does not answer: tried again later, eight times in all, then given up', async () => {
    await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null, end: new Date(w.clock.at + 400 * HOUR).toISOString() } })
    answers = Array.from({ length: 20 }, () => new MailDelayed('451: later', '451'))
    const tries: number[] = []
    const start = w.clock.at
    for (let minute = 0; minute < 24 * 60; minute += 5) {
      const before = answers.length
      await newClockwork().round()
      if (answers.length < before) tries.push((w.clock.at - start) / MINUTE)
      w.clock.forward(5 * MINUTE)
    }
    expect(tries).toEqual([0, 5, 15, 35, 75, 155, 315, 635])
    expect(tries).toHaveLength(MOST_TRIES)
    expect((await w.sql`select result from notices`)[0]).toEqual({ result: 'given_up' })
    expect(w.warnings.at(-1)).toEqual({ event: 'people.mail_failed', details: { person: 'ada', tries: 8, ends: 'given_up', error: '451' } })
  }, 30_000)

  const troubles = async () => [...((await w.sql`select about::text as about, message, times from troubles where code = 'mail.not_sent'`) as Array<{ about: string; message: string; times: number }>)]

  test('emails do not go out, as after the password of the mailbox was changed: an operator reads why after five minutes, and once more when one is given up', async () => {
    await w.sql`delete from troubles`
    await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null, end: new Date(w.clock.at + 400 * HOUR).toISOString() } })
    answers = Array.from({ length: 20 }, () => new MailDelayed('535: agents:made-up is not known', '535_5_7_8'))
    await newClockwork().round()
    expect(await troubles()).toEqual([])
    w.clock.forward(5 * MINUTE)
    await newClockwork().round()
    expect(await troubles()).toMatchObject([{ about: '{"code": "535_5_7_8"}', times: 1, message: expect.stringContaining('An email does not go out, and is tried again') }])
    for (let minute = 0; minute < 24 * 60; minute += 5) {
      w.clock.forward(5 * MINUTE)
      await newClockwork().round()
    }
    expect(await troubles()).toMatchObject([{ times: 2, message: expect.stringContaining('An email was given up after 8 tries') }])
    expect(JSON.stringify([await troubles(), w.warnings])).not.toMatch(/made-up|acme\.test/)
  }, 30_000)

  test('and when they go out again, the operators have nothing more to read, unless one is given up that only the next start sends', async () => {
    await w.sql`delete from troubles`
    const people = { ...refundRequest(w, 'x').people, standInRole: null, end: new Date(w.clock.at + 400 * HOUR).toISOString() }
    await asked({ people: { ...people, role: 'person:ada' } })
    answers = [1, 2].map(() => new MailDelayed('451: later', '451'))
    await newClockwork().round()
    w.clock.forward(5 * MINUTE)
    await newClockwork().round()
    expect(await troubles()).toHaveLength(1)
    // an email to somebody else says nothing about the ones that were refused: a server can have something against one address
    await asked({ people: { ...people, role: 'person:cora' } })
    await newClockwork().round()
    expect([mails.map(({ to }) => to), (await troubles()).length]).toEqual([['cora@acme.test'], 1])
    w.clock.forward(10 * MINUTE)
    await newClockwork().round()
    expect([mails.map(({ to }) => to), await troubles()]).toEqual([['cora@acme.test', 'ada@acme.test'], []])

    await asked({ people: { ...people, role: 'person:ada' } })
    answers = Array.from({ length: 8 }, () => new MailDelayed('451: later', '451'))
    for (let minute = 0; minute < 11 * 60; minute += 5) { await newClockwork().round(); w.clock.forward(5 * MINUTE) }
    await asked({ people: { ...people, role: 'person:cora' } })
    answers = [new MailDelayed('451: later', '451')]
    await newClockwork().round()
    w.clock.forward(5 * MINUTE)
    await newClockwork().round()
    expect([mails.length, (await troubles()).length]).toEqual([3, 1])
    await newClockwork().hurryMails()
    await newClockwork().round()
    expect([mails.at(-1)!.to, mails.length, await troubles()]).toEqual(['ada@acme.test', 4, []])
  }, 30_000)

  test('the program starts with a mail server that takes emails: what was given up goes out, and what waits for its next try does not wait', async () => {
    const later = { end: new Date(w.clock.at + 400 * HOUR).toISOString(), standInRole: null }
    const old = await asked({ people: { ...refundRequest(w, 'x').people, ...later, role: 'person:ada' } })
    const decided = await asked({ people: { ...refundRequest(w, 'x').people, ...later, role: 'person:bert' } })
    answers = Array.from({ length: 100 }, () => new MailDelayed('535: no', '535'))
    for (let minute = 0; minute < 11 * 60; minute += 5) {
      await newClockwork().round()
      w.clock.forward(5 * MINUTE)
    }
    expect(((await w.sql`select result from notices`) as Array<{ result: string }>).map(({ result }) => result)).toEqual(['given_up', 'given_up'])
    const fresh = await asked({ people: { ...refundRequest(w, 'x').people, ...later, role: 'person:cora' } })
    for (const minutes of [0, 5, 10]) {
      w.clock.forward(minutes * MINUTE)
      await newClockwork().round()
    }
    await w.approvals.withdraw('finance', decided.runId, 'The run is over.')
    answers = []
    await newClockwork().round()
    expect(mails).toEqual([])

    // a server that still takes none changes nothing
    const refuses: Mailer = { ...mailer, check: async () => Promise.reject(new MailDelayed('535: no', '535')) }
    await expect(new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: { mailer: refuses, address: 'https://a.example' } }).hurryMails()).rejects.toThrow('535')
    await newClockwork().round()
    expect(mails).toEqual([])

    const clockwork = newClockwork()
    await clockwork.hurryMails()
    await clockwork.round()
    expect(mails.map(({ to }) => to).sort()).toEqual(['ada@acme.test', 'cora@acme.test'])
    expect(mails.find(({ to }) => to.startsWith('ada'))!.text).toContain(old.id)
    expect(mails.find(({ to }) => to.startsWith('cora'))!.text).toContain(fresh.id)
    // what went out does not go out again
    await clockwork.hurryMails()
    w.clock.forward(HOUR)
    await clockwork.round()
    expect(mails).toHaveLength(2)
  }, 30_000)

  test('an email that another program sends at this moment is left to it', async () => {
    await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null } })
    let sends = 0
    const stuck: Mailer = { send: () => { sends++; return new Promise(() => {}) }, check: async () => {}, close: async () => {} }
    void new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: { mailer: stuck, address: 'https://a.example' } }).round()
    while (sends === 0) await Bun.sleep(5)
    const clockwork = newClockwork()
    await clockwork.hurryMails()
    await clockwork.round()
    expect(mails).toEqual([])
  })

  test('an address that the server refuses is not tried again, and the others get theirs', async () => {
    await asked()
    answers = [new MailRefused('550: no such mailbox', '550')]
    await newClockwork().round()
    expect(mails).toHaveLength(1)
    expect(((await w.sql`select result from notices order by result`) as Array<{ result: string }>).map(r => r.result)).toEqual(['refused', 'sent'])
  })

  test('a person without an address', async () => {
    await w.sql`update people set email = null where id = 'ada'`
    try {
      await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null } })
      await newClockwork().round()
    } finally {
      await w.sql`update people set email = 'ada@acme.test' where id = 'ada'`
    }
    // nobody else can decide it, so an operator hears that nobody was reached: not-reached.integration.ts
    expect(mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
    expect(w.warnings).toEqual([{ event: 'people.no_address', details: { person: 'ada' } }])
  })

  test('a program that stops while it sends: another one sends it after five minutes, with the same id', async () => {
    const { id } = await asked({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole: null } })
    let first = ''
    const stuck: Mailer = { send: mail => { first = mail.id; return new Promise(() => {}) }, check: async () => {}, close: async () => {} }
    void new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: { mailer: stuck, address: 'https://a.example' } }).round()
    while (first === '') await Bun.sleep(5)
    await newClockwork().round()
    expect(mails).toHaveLength(0)
    w.clock.forward(5 * MINUTE)
    await newClockwork().round()
    expect(mails.map(m => m.id)).toEqual([first])
    expect(mails[0]!.text).toContain(id)
  })

  test('a mail server that takes its time for one email holds back no stand-in, no last end and no signal', async () => {
    const { id, runId } = await asked()
    const stop = new AbortController()
    let sending = 0
    const slow: Mailer = { send: () => (sending++, new Promise((_, reject) => stop.signal.addEventListener('abort', () => reject(new MailDelayed('stopped', 'EABORT'))))), check: async () => {}, close: async () => {} }
    const working = new InboxClockwork({ ...w.deps, clock: { now: w.clock.now, waitUntil: () => Bun.sleep(5) } }, { mail: { mailer: slow, address: 'https://a.example' } }).run(stop.signal)
    try {
      while (sending === 0) await Bun.sleep(5)
      w.clock.forward(49 * HOUR)
      while (!(await w.notices(id)).includes('stand_in cora')) await Bun.sleep(5)
      w.clock.forward(49 * HOUR)
      while (told(runId).length === 0) await Bun.sleep(5)
      expect([await stateOf(id), sending]).toEqual(['over', 1])
    } finally {
      stop.abort()
      await working
    }
  }, 10_000)

  test('after a time in which nothing ran the emails may be first: nobody hears that something waits whose end has passed, and what goes to the stand-in says until when it really waits', async () => {
    const only = (standInRole: string | null) => ({ people: { ...refundRequest(w, 'x').people, role: 'person:ada', standInRole } })
    const [alone, both] = [await asked(only(null)), await asked(only('role:cfo'))]
    w.clock.forward(97 * HOUR)
    expect(await sendNext(w.deps, 'finance', { mailer, address: 'https://a.example' })).toBe('sent')
    expect(mails.map(({ to, text }) => [to, text.includes(alone.id), text.includes(both.id)])).toEqual([['ada@acme.test', false, true]])
    const until = mails[0]!.text
    // then the clockwork comes, and the one that ended is over
    await newClockwork(false).round()
    expect([await stateOf(alone.id), await stateOf(both.id)]).toEqual(['over', 'open'])
    const [row] = (await w.sql`select ends_at as at from approvals where id = ${both.id}`) as Array<{ at: Date }>
    expect(row!.at.getTime()).toBeGreaterThan(w.clock.at + 47 * HOUR)
    expect(until).toContain(row!.at.toLocaleString('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }))
  })

  test('two programs at the same moment send each person one email', async () => {
    const runId = await w.newRun()
    for (let i = 0; i < 25; i++) await w.approvals.ask(refundRequest(w, runId, { requestKey: `refund/${i}`, digest: digestOfText(`${runId} ${i}`) }))
    await Promise.all(Array.from({ length: 4 }, () => newClockwork().round()))
    expect(mails.map(m => m.to).sort()).toEqual(['ada@acme.test', 'ben@acme.test'])
    expect(mails[0]!.subject).toBe('Finance: more than 20 things wait')
    expect(mails[0]!.text.match(/\/inbox\/[0-9a-f]/g)).toHaveLength(20)
    expect(mails[0]!.text).toContain('More is in your inbox.')
    w.clock.forward(HOUR)
    await newClockwork().round()
    expect(mails).toHaveLength(2)
  })

  test('old rows of the outbox go after 30 days', async () => {
    const { id } = await asked()
    await newClockwork().round()
    await w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'ada', answer: 'yes', reason: null })
    w.clock.forward(29 * 24 * HOUR)
    await newClockwork().round()
    expect(await w.notices(id)).toHaveLength(2)
    w.clock.forward(2 * 24 * HOUR)
    await newClockwork().round()
    expect(await w.notices(id)).toEqual([])
  })
})

test('a mail server whose certificate nobody here knows gets no login and no mail, and the code says so', async () => {
  const { server: certificate } = await testCertificates()
  const server = await startMailServer(certificate)
  const strict = smtpMailer({ url: server.url, from: 'Agents <agents@example.com>', requireTls: true })
  try {
    const mail = { id: 'n-1', to: 'mia@acme.test', subject: 'Finance: an approval waits', text: 'Text', reply: { nobody: 'Nobody reads replies' } }
    // both are awaited at once: whichever fails first is a failure that somebody takes
    const failed = await Promise.all([strict.check(), strict.send(mail)].map((work) => work.then(() => null, (error: unknown) => error)))
    for (const error of failed) expect(error).toMatchObject({ name: 'MailDelayed', code: 'certificate' })
    expect(server.mails).toEqual([])
  } finally {
    await strict.close()
    await server.stop()
  }
})
