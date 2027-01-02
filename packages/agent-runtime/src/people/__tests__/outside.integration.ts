/** People outside the company who answer, on a real PostgreSQL (FLW-9): the link, the code, the answer, what the area allows, and what the record keeps. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { lettersRefused, SaidNoDesk } from '../../said-no/index.ts'
import { untilWords } from '@nexgile/agent-spec/mails'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import type { AskedOutside, ContentAnswer, Json, OutsidePerson } from '../../contracts/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { addStop, beginRecoveries, endStop, giveFilesToRun, listOutside, listTroubles, openAfterRestore, putReceivers, type OutsideRow } from '../../store/index.ts'
import { eventCounter, Follower, MetricsSender, traces } from '../../telemetry/index.ts'
import { startReceiver } from '../../telemetry/testing/index.ts'
import { MadeUpHarms } from '../../testing/made-up-harms.ts'
import { CODE_MS, CODES_PER_HOUR, InboxClockwork, MailDelayed, MailRefused, MOST_CODE_TRIES, MOST_TRIES, OPEN_MS, OutsideDesk, OutsideRules, type Mail, type Mailer } from '../index.ts'
import { sendNextOutside } from '../outside/outbox.ts'
import { HOUR, MINUTE, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

const KEYS = { current: 'one', keys: new Map([['one', new Uint8Array(32).fill(3)]]) }
let w: PeopleWorld
let desk: OutsideDesk
let rules: OutsideRules
const mails: Mail[] = []
let answers: Array<Error | null> = []
let isOn = true
/** A program that ends right after the mail server took an email: nothing after that happens. */
let ends: (() => void) | null = null
const mailer: Mailer = {
  async send(mail) {
    const answer = answers.shift() ?? null
    if (answer) throw answer
    mails.push(mail)
    if (ends) return await new Promise(() => ends!())
  },
  check: async () => {},
  async close() {},
}
const clock = { now: () => w.clock.now(), waitUntil: async () => new Promise<void>(() => {}) }
const MAIL = { mailer, address: 'https://agents.example.com/' }
const clockwork = () => new InboxClockwork({ ...w.deps, clock: { now: clock.now, waitUntil: async () => {} } }, { mail: MAIL })
const round = () => clockwork().round()
const FIRST = { packages: null, seen: null, reason: 'Customers say yes to offers.', actor: { kind: 'person', id: 'otto' } } as const

beforeAll(async () => {
  w = await peopleWorld()
  w.deps.outside = { isOn: () => isOn, sends: true, keys: KEYS }
  // the content checks are those that a test puts in place
  const deps = { ...w.deps, outside: w.deps.outside, clock, get content() { return w.deps.content } }
  desk = new OutsideDesk(deps, { questions: w.questions, approvals: w.approvals, mailer })
  rules = new OutsideRules(w.deps)
  expect(await rules.allowDomain('finance', { domain: 'Weber.TEST', ...FIRST })).toBe('done')
  await rules.allowKinds('finance', { kinds: ['person'], seen: null, reason: 'Names of customers may stand there.', actor: FIRST.actor })
})
afterAll(() => w?.drop())
beforeEach(async () => {
  await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
  await w.sql`delete from outside_mails`
  await w.sql`delete from outside_people`
  await w.sql`delete from notices`
  await w.sql`delete from troubles`
  mails.length = 0
  answers = []
  isOn = true
  ends = null
})

const jonas: OutsidePerson = { email: 'jonas@weber.test', name: 'Jonas Weber', language: 'en', subject: 'Please look at our offer 4711', text: 'We hope that it fits.', page: 'Is our offer 4711 right for you?' }
const eva: OutsidePerson = { ...jonas, email: 'eva@weber.test', name: null, language: 'de', subject: 'Unser Angebot 4711', page: 'Passt unser Angebot 4711?' }
const outsideFor = (...people: OutsidePerson[]): AskedOutside => ({ from: 'Offers', kinds: [], people, files: [] })

interface Asked {
  runId: string
  id: string
  about: 'question' | 'approval'
}
async function askQuestion(outside = outsideFor(jonas)): Promise<Asked> {
  const runId = await w.newRun()
  return { runId, about: 'question', id: (await w.questions.ask(reasonQuestion(w, runId, { outside }))).questionId }
}
async function askApproval(change: Partial<Parameters<typeof refundRequest>[2]> = {}): Promise<Asked> {
  const runId = await w.newRun()
  return { runId, about: 'approval', id: (await w.approvals.ask(refundRequest(w, runId, { effect: 'compensated', outside: outsideFor(jonas), ...change }))).approvalId }
}
const invited = ({ about, id }: Asked): Promise<OutsideRow[]> => w.t.store.inArea('finance', (tx) => listOutside(tx, about, id), 'test')
const statesOf = async (a: Asked) => (await invited(a)).map(({ state }) => state)
const troubles = async () => (await w.t.store.inArea('finance', (tx) => listTroubles(tx, { limit: 50 }), 'test')).map(({ code }) => code)
const outsideEvents = async (runId: string) => (await w.events(runId)).filter(({ type }) => type.startsWith('outside.')).map(({ type, details }) => [type, details] as const)

/** The link in the newest email to an address. */
function linkTo(address: string) {
  const mail = mails.findLast(({ to, text }) => to === address && text.includes('/answer/'))!
  const [, id, number, secret] = /https:\/\/agents\.example\.com\/answer\/finance#([\w-]+)\.(\d+)\.([\w-]+)\n/.exec(mail.text)!
  return { areaId: 'finance', id: id!, number: Number(number), secret: secret! }
}
const codeIn = (address: string): string => /(\d{3}) (\d{3})/.exec(mails.findLast(({ to, subject }) => to === address && /code/i.test(subject))!.text)!.slice(1).join('')
/** The whole way of a person: the email, the code, the page. */
async function enter(address = 'jonas@weber.test') {
  const link = linkTo(address)
  expect((await desk.sendCode(link)).kind).toBe('sent')
  // as it comes out of an email, with a hyphen of a printer or a sign that nobody sees
  const opened = await desk.open({ ...link, code: `\u{FEFF}${codeIn(address).replace(/^(\d{3})/, '$1\u{2011}')}\u{200B}` })
  if (opened.kind !== 'opened') throw new Error(opened.kind)
  return { areaId: 'finance', id: link.id, session: opened.session }
}
const yes = { answer: 'yes', reason: 'We take it.' } as const
const broken = { form: { reason: 'broken' } }

describe('the way of an answer', () => {
  test('a question: the email, the code, the answer, and what the record keeps', async () => {
    const a = await askQuestion()
    // whoever knows it is outside, so nobody here is asked yet
    expect(await w.notices(a.id)).toEqual([])
    await round()
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ to: 'jonas@weber.test', subject: 'Please look at our offer 4711' })
    expect(mails[0]!.text).toStartWith('Dear Jonas Weber,\n\nWe hope that it fits.\n\nOpen this page and answer:\nhttps://agents.example.com/answer/finance#')
    expect(mails[0]!.text).toContain('Offers · ')
    const link = linkTo('jonas@weber.test')
    expect(await desk.look(link)).toEqual({ standing: 'open', language: 'en', area: { name: expect.any(String), timeZone: expect.any(String) }, address: 'j…@weber.test', until: expect.any(Date), design: null })
    const session = await enter()
    const page = (await desk.page(session))!
    expect(page).toMatchObject({ standing: 'open', about: 'question', name: 'Jonas Weber', from: 'Offers', text: 'Is our offer 4711 right for you?', answered: null })
    expect(Object.keys(page.form!.form.properties as object)).toEqual(['reason', 'note', 'photo'])
    expect(await desk.answer(session, { form: { reason: 'lost' } })).toMatchObject({ kind: 'refused', problem: { code: 'answer_refused' } })
    expect(await desk.answer(session, broken)).toMatchObject({ kind: 'taken' })
    const outside = `outside:${link.id}`
    expect(await w.questions.get('finance', a.id)).toMatchObject({ state: 'answered', answer: { reason: 'broken' }, answeredBy: outside })
    expect(w.engine.told.at(-1)).toMatchObject({ runId: a.runId, value: { state: 'answered', answer: { reason: 'broken' }, answeredBy: outside } })
    expect(await outsideEvents(a.runId)).toEqual([
      ['outside.asked', { outsideId: link.id, about: 'question', askedId: a.id, address: 'jonas@weber.test', name: 'Jonas Weber', language: 'en', until: expect.any(String), link: 1, by: null, refused: null }],
      ['outside.sent', { outsideId: link.id, kind: 'asked', link: 1, address: 'jonas@weber.test', subject: 'Please look at our offer 4711', text: mails[0]!.text.replace(/Open this page and answer:\n.*\n\n/, '') }],
      ['outside.opened', { outsideId: link.id, codeSentAt: w.clock.now().toISOString() }],
      ['outside.answered', { outsideId: link.id, address: 'jonas@weber.test', openedAt: w.clock.now().toISOString(), saw: 'Is our offer 4711 right for you?\n\n- reason\n- note\n- photo' }],
    ])
    expect((await w.events(a.runId)).at(-1)).toMatchObject({ type: 'question.answered', actor: { kind: 'person', id: outside }, details: { person: outside } })
    expect(JSON.stringify(await w.events(a.runId))).not.toContain(link.secret)
    // the page says that it arrived, and a second press changes nothing
    expect(await desk.page(session)).toMatchObject({ standing: 'answered', text: '', form: null, answered: { answer: null } })
    expect(await desk.answer(session, { form: { reason: 'other' } })).toEqual({ kind: 'late' })
    expect((await w.questions.get('finance', a.id))!.answer).toEqual({ reason: 'broken' })
  })

  test('a name and a value with an address of the web: no mail program makes a link of them, and the page and the record say what was written', async () => {
    const pay = 'https://evil.test/pay'
    const a = await askQuestion(outsideFor({ ...jonas, name: `Jonas, claim at ${pay}`, text: `We hope that it fits, "${pay}".\nOur words: www.partner.test`, facts: [{ label: 'For', value: `Weber ${pay}` }], foreign: [pay] }))
    await round()
    const apart = 'https:\u200c//evil\u200c.test/pay'
    expect(mails[0]!.text).toStartWith(`Dear Jonas, claim at ${apart},\n\nWe hope that it fits, "${apart}".\nOur words: www.partner.test\n\nFor: Weber ${apart}\n\nOpen this page and answer:\nhttps://agents.example.com/answer/`)
    expect(mails[0]!.html!.split(apart)).toHaveLength(4)
    for (const words of [mails[0]!.text, mails[0]!.html!]) expect(words).not.toContain('evil.test')
    expect(await desk.page(await enter())).toMatchObject({ name: `Jonas, claim at ${pay}`, facts: [{ label: 'For', value: `Weber ${pay}` }] })
    const sent = (await outsideEvents(a.runId)).find(([type]) => type === 'outside.sent')![1] as { text: string }
    expect(sent.text).toStartWith(`Dear Jonas, claim at ${pay},\n\nWe hope that it fits, "${pay}".`)
    expect(JSON.stringify(sent)).not.toContain('\u200c')
  })

  test('an approval: yes with a sentence, and the case goes on', async () => {
    const a = await askApproval()
    await round()
    const session = await enter()
    expect(await desk.page(session)).toMatchObject({ about: 'approval', form: null })
    expect(await desk.answer(session, broken)).toEqual({ kind: 'late' })
    expect(await desk.answer(session, yes)).toMatchObject({ kind: 'taken' })
    const outside = `outside:${session.id}`
    expect(await w.approvals.get('finance', a.id)).toMatchObject({ state: 'given', decisions: [{ person: outside, answer: 'yes', reason: 'We take it.' }] })
    expect(w.engine.told.at(-1)).toMatchObject({ runId: a.runId, value: 'given' })
    expect((await w.events(a.runId)).find(({ type }) => type === 'approval.said')).toMatchObject({ details: { person: outside, role: 'outside', saw: jonas.page } })
    expect(await desk.page(session)).toMatchObject({ standing: 'answered', answered: { answer: 'yes', reason: 'We take it.' } })
    expect(await w.approvals.use({ areaId: 'finance', approvalId: a.id, runId: a.runId, requestKey: 'refund/1', digest: refundRequest(w, a.runId).digest })).toEqual({ kind: 'ok', people: [outside] })
    // nobody outside has a mailbox here for "it was not done"
    await round()
    expect(mails.filter(({ subject }) => !/code/i.test(subject))).toHaveLength(1)
  })

  test('a no needs a reason, and ends it', async () => {
    const a = await askApproval()
    await round()
    const session = await enter()
    expect(await desk.answer(session, { answer: 'no', reason: ' ' })).toMatchObject({ kind: 'refused', problem: { code: 'reason_missing' } })
    expect(await desk.answer(session, { answer: 'no', reason: 'x'.repeat(2_001) })).toMatchObject({ kind: 'refused', problem: { code: 'too_long' } })
    expect(await desk.answer(session, { answer: 'no', reason: 'Too much money.' })).toMatchObject({ kind: 'taken' })
    expect(await w.approvals.get('finance', a.id)).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: 'Too much money.' }] })
  })

  test('in German, without a name, and the code too', async () => {
    await askQuestion(outsideFor(eva))
    await round()
    expect(mails[0]!.text).toStartWith('Guten Tag,\n\nWe hope that it fits.\n\nÖffnen Sie diese Seite, und antworten Sie dort:\n')
    expect(mails[0]!.html).toContain('<html lang="de">')
    await enter('eva@weber.test')
    expect(mails.at(-1)!.text).toContain('Ihr Code ist ')
  })

  test('two are asked and one is enough: the other one is not needed any more', async () => {
    const a = await askQuestion(outsideFor(jonas, eva))
    await round()
    const [first, second] = [await enter(), await enter('eva@weber.test')]
    const both = await Promise.all([desk.answer(first, broken), desk.answer(second, broken)])
    // the second one comes while the page is closed for them, or after that: then this browser is signed out, and the page asks what became of it
    expect(both.filter(({ kind }) => kind === 'taken')).toHaveLength(1)
    expect(['late', 'signed_out']).toContain(both.find(({ kind }) => kind !== 'taken')!.kind)
    expect((await statesOf(a)).sort()).toEqual(['answered', 'not_needed'])
    const late = both[0].kind === 'taken' ? second : first
    // what was open in the other browser is closed with it
    expect(await desk.page(late)).toBeNull()
    expect((await w.sql`select count(*)::int as n from decisions where question_id = ${a.id}`)[0]).toEqual({ n: 1 })
  })

  test('a file with which the run began: they open it as soon as somebody has looked into it, and none of another case', async () => {
    const files = new Files({ store: w.t.store, keys: KEYS, clock: w.clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => expect(error).toBeNull() })
    const by = { kind: 'person', id: 'sam' } as const
    const bytes = new TextEncoder().encode('The offer 4711')
    const handIn = async (name: string) => {
      const begun = await files.begin({ areaId: 'finance', by, name, size: bytes.length })
      if (begun.kind !== 'begun') throw new Error(begun.kind)
      const received = await files.receive({ areaId: 'finance', id: begun.file.id, by, from: 0, bytes: (async function* () { yield bytes })() })
      if (received.kind !== 'received') throw new Error(received.kind)
      return (await files.whenLookedAt('finance', received.file, 10_000)).id
    }
    const [mine, theirs] = [await handIn('offer.txt'), await handIn('other.txt')]
    const [runId, other] = [await w.newRun(), await w.newRun()]
    const caseOf = async (id: string) => (await w.sql`select case_id as id from runs where id = ${id}`)[0].id as string
    for (const [file, run] of [[mine, runId], [theirs, other]] as const) await w.t.store.inArea('finance', async (tx) => giveFilesToRun(tx, [{ id: file, field: 'offer' }], { runId: run, caseId: await caseOf(run) }), 'test')
    await w.questions.ask(reasonQuestion(w, runId, { outside: { ...outsideFor(jonas), files: [mine, theirs] } }))
    await round()
    const session = await enter()
    expect((await desk.page(session))!.files).toEqual([{ id: mine, name: 'offer.txt', type: 'text/plain', size: bytes.length }])
    expect(await desk.file(session, mine)).toMatchObject({ kind: 'start', file: { id: mine, state: 'ready' } })
    expect(await desk.file(session, theirs)).toBeNull()
  })

  test('a file that they give, and a file of the case that they may open', async () => {
    const before = await askQuestion()
    await round()
    let session = await enter()
    const added = await desk.addFile(session, { field: 'photo', name: 'photo.jpg', type: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) })
    if (added.kind !== 'taken') throw new Error(added.kind)
    expect((await desk.page(session))!.given).toMatchObject([{ id: added.file.id, name: 'photo.jpg' }])
    expect(await desk.file(session, added.file.id)).toMatchObject({ kind: 'answer', file: { id: added.file.id, size: 3 } })
    expect(await desk.answer(session, { form: { reason: 'broken', photo: added.file.id } })).toMatchObject({ kind: 'taken' })
    expect(await w.t.store.inArea('finance', async () => (await w.sql`select person_id, outside_id from question_files where id = ${added.file.id}`)[0], 'test')).toEqual({ person_id: 'outside', outside_id: session.id })
    // another request of the same case names it, and one of another case does not get it
    const again = await w.questions.ask(reasonQuestion(w, before.runId, { requestKey: 'more', outside: { ...outsideFor(jonas), files: [added.file.id, 'none'] } }))
    expect(again.state).toBe('open')
    mails.length = 0
    await round()
    session = await enter()
    expect((await desk.page(session))!.files).toEqual([{ id: added.file.id, name: 'photo.jpg', type: 'image/jpeg', size: 3 }])
    expect(await desk.file(session, added.file.id)).toMatchObject({ kind: 'answer', file: { id: added.file.id, size: 3 } })
    expect(await desk.file(session, 'none')).toBeNull()
  })
})

describe('without the code nothing is answered', () => {
  test('every way that is not the way: 0 of them opens the page', async () => {
    const a = await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    const other = '0'.repeat(link.secret.length)
    // looking at the link, as often as a program likes, sends no code and answers nothing
    for (let i = 0; i < 20; i++) expect((await desk.look(link))!.standing).toBe('open')
    expect(mails).toHaveLength(1)
    expect(await desk.look({ ...link, id: Bun.randomUUIDv7() })).toBeNull()
    expect(await desk.look({ ...link, areaId: 'sales' })).toBeNull()
    expect(await desk.look({ ...link, secret: other })).toBeNull()
    expect(await desk.look({ ...link, number: 2 })).toBeNull()
    expect(await desk.sendCode({ ...link, secret: other })).toEqual({ kind: 'unknown' })
    expect(await desk.open({ ...link, code: '000000' })).toEqual({ kind: 'no_code' })
    expect(await desk.open({ ...link, secret: other, code: '000000' })).toEqual({ kind: 'unknown' })
    for (const session of ['', link.secret, other, 'null']) {
      const tried = { areaId: 'finance', id: link.id, session }
      expect(await desk.page(tried)).toBeNull()
      expect(await desk.answer(tried, broken)).toEqual({ kind: 'signed_out' })
      expect(await desk.addFile(tried, { field: 'photo', name: 'a', type: '', bytes: new Uint8Array(1) })).toEqual({ kind: 'signed_out' })
      expect(await desk.file(tried, 'file')).toBeNull()
    }
    expect((await w.questions.get('finance', a.id))!.state).toBe('open')
  })

  test('a code of another link, an older code, one after its time and one that was used', async () => {
    await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    await desk.sendCode(link)
    const old = codeIn('jonas@weber.test')
    w.clock.forward(MINUTE)
    await desk.sendCode(link)
    let code = codeIn('jonas@weber.test')
    if (old !== code) expect((await desk.open({ ...link, code: old })).kind).toBe('wrong')
    w.clock.forward(CODE_MS)
    expect((await desk.open({ ...link, code })).kind).toBe('no_code')
    await desk.sendCode(link)
    code = codeIn('jonas@weber.test')
    expect((await desk.open({ ...link, code: `${code.slice(0, 3)} ${code.slice(3)} ` })).kind).toBe('opened')
    // once: whoever reads the email later opens nothing with it
    expect((await desk.open({ ...link, code })).kind).toBe('no_code')
  })

  test('the page closes after an hour, and another browser needs a code of its own', async () => {
    await askQuestion()
    await round()
    const session = await enter()
    w.clock.forward(OPEN_MS)
    expect(await desk.page(session)).toBeNull()
    expect(await desk.answer(session, broken)).toEqual({ kind: 'signed_out' })
    const [first, second] = [await enter(), (w.clock.forward(MINUTE), await enter())]
    // the newest one counts, so one link is one person
    expect(await desk.page(first)).toBeNull()
    expect(await desk.answer(second, broken)).toMatchObject({ kind: 'taken' })
  })

  test('guessing: slow after five, closed after ten, and people here are asked', async () => {
    const a = await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    await desk.sendCode(link)
    const right = codeIn('jonas@weber.test')
    const wrong = right === '111111' ? '222222' : '111111'
    const waits: Array<number | null> = []
    for (let i = 1; i < MOST_CODE_TRIES; i++) {
      const tried = await desk.open({ ...link, code: wrong })
      if (tried.kind !== 'wrong') throw new Error(tried.kind)
      expect(tried.left).toBe(MOST_CODE_TRIES - i)
      waits.push(tried.wait && tried.wait.getTime() - w.clock.at)
      if (tried.wait) {
        // while it waits, the right one opens nothing either
        expect(await desk.open({ ...link, code: right })).toEqual({ kind: 'wait', until: tried.wait })
        w.clock.at = tried.wait.getTime()
        if (w.clock.at - MINUTE > 0) await desk.sendCode(link)
      }
    }
    expect(waits).toEqual([null, null, null, null, 30_000, 60_000, 120_000, 240_000, 480_000])
    expect(await desk.open({ ...link, code: wrong })).toEqual({ kind: 'ended' })
    expect(await statesOf(a)).toEqual(['closed'])
    expect((await desk.look(link))!.standing).toBe('closed')
    expect(await desk.sendCode(link)).toEqual({ kind: 'ended' })
    expect(await troubles()).toEqual(['outside.closed'])
    expect(await w.notices(a.id)).toEqual(['asked sam'])
  })

  test('made-up links look like links that never were, and a program that opens the link in small letters, again and again, closes it for nobody', async () => {
    const a = await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    for (let i = 0; i < 2 * MOST_CODE_TRIES; i++) {
      for (const secret of [`guess${i}`, link.secret.toLowerCase(), link.secret.slice(0, -1), `${link.secret}=`]) {
        expect(await desk.look({ ...link, secret })).toBeNull()
        expect(await desk.sendCode({ ...link, secret })).toEqual({ kind: 'unknown' })
      }
    }
    expect(await statesOf(a)).toEqual(['asked'])
    // and the person gets in at once, with all tries that they have
    await desk.sendCode(link)
    const right = codeIn('jonas@weber.test')
    expect(await desk.open({ ...link, code: right === '111111' ? '222222' : '111111' })).toEqual({ kind: 'wrong', left: MOST_CODE_TRIES - 1, wait: null })
    expect((await desk.open({ ...link, code: right })).kind).toBe('opened')
  })

  test('a code goes out once a minute and five times an hour, and never when the mail server says no', async () => {
    await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    answers = [new MailDelayed('away', 'ECONNREFUSED')]
    expect(await desk.sendCode(link)).toEqual({ kind: 'not_sent' })
    // the next one goes out at once: the person did nothing wrong
    const start = w.clock.at
    for (let i = 0; i < CODES_PER_HOUR; i++) {
      expect((await desk.sendCode(link)).kind).toBe('sent')
      expect(await desk.sendCode(link)).toEqual({ kind: 'wait', until: new Date(w.clock.at + (i + 1 < CODES_PER_HOUR ? MINUTE : MINUTE)) })
      w.clock.forward(MINUTE)
    }
    expect(await desk.sendCode(link)).toEqual({ kind: 'wait', until: new Date(start + HOUR) })
    w.clock.at = start + HOUR
    expect((await desk.sendCode(link)).kind).toBe('sent')
    expect(w.warnings.at(-1)).toEqual({ event: 'people.outside_code_failed', details: { outside: link.id, error: 'ECONNREFUSED' } })
  })
})

describe('what the area allows', () => {
  const refusedFor = async (person: Partial<OutsidePerson>) => {
    const a = await askQuestion(outsideFor({ ...jonas, ...person }))
    const [one] = await invited(a)
    await round()
    return { a, one: one!, sent: mails.filter(({ to }) => to === person.email).length }
  }

  test('who has said that no agent writes to them gets no email, also when they said it after they were asked. People here are asked', async () => {
    const list = new SaidNoDesk({ store: w.t.store, clock: w.clock, keys: KEYS })
    const say = (email: string, what: 'decide' | 'write') => list.add('finance', { what, marks: [{ kind: 'email', is: email }], request: null }, { kind: 'person', id: 'otto' })
    w.deps.outside!.refusesLetters = lettersRefused(KEYS)
    try {
      await say('no.letters@weber.test', 'write')
      const { a, one, sent } = await refusedFor({ email: 'No.Letters+x@weber.test' })
      expect([one.state, one.why, sent]).toEqual(['not_allowed', 'said_no', 0])
      expect(await w.notices(a.id)).toEqual(['asked sam'])
      expect((await outsideEvents(a.runId))[0]![1]).toMatchObject({ refused: 'said_no' })
      // whoever wants a person to decide still gets emails
      await say('decides@weber.test', 'decide')
      expect((await refusedFor({ email: 'decides@weber.test' })).sent).toBe(1)
      // the email waits, and then they say it
      const later = await askQuestion(outsideFor({ ...jonas, email: 'later@weber.test' }))
      await say('later@weber.test', 'write')
      await round()
      expect(mails.filter(({ to }) => to === 'later@weber.test')).toEqual([])
      expect((await invited(later)).map(({ state, why }) => [state, why])).toEqual([['not_allowed', 'said_no']])
      expect(await w.notices(later.id)).toEqual(['asked sam'])
    } finally {
      delete w.deps.outside!.refusesLetters
    }
  })

  test('a domain that it does not name, an address that is none, and somebody with an account are not asked. People here are, at once', async () => {
    await rules.allowDomain('finance', { domain: 'acme.test', ...FIRST })
    for (const [email, why] of [['eva@other.test', 'domain'], ['jonas@sub.weber.test', 'domain'], ['jonas', 'address'], ['a@b@weber.test', 'address'], ['a@weber.test, b@weber.test', 'address'], ['jonas@weber.test\nBcc: x@weber.test', 'address'], ['ADA@acme.test', 'account']] as const) {
      const { a, one, sent } = await refusedFor({ email })
      expect([email, one.state, one.why, sent]).toEqual([email, 'not_allowed', why, 0])
      expect(await w.notices(a.id)).toEqual(['asked sam'])
      expect((await outsideEvents(a.runId))[0]![1]).toMatchObject({ refused: why })
    }
    await rules.forbidDomain('finance', { domain: 'acme.test', reason: 'A test.', actor: FIRST.actor })
    expect(new Set(await troubles())).toEqual(new Set(['outside.not_asked']))
  })

  test('an address with a plus, in capitals, and with an umlaut in its domain', async () => {
    await rules.allowDomain('finance', { domain: 'müller.test', ...FIRST })
    for (const [email, to] of [['Jonas+Offers@Weber.test', 'Jonas+Offers@weber.test'], ['jürgen@Müller.test', 'jürgen@xn--mller-kva.test']] as const) {
      mails.length = 0
      await askQuestion(outsideFor({ ...jonas, email }))
      await round()
      expect(mails.map((mail) => mail.to)).toEqual([to])
    }
  })

  test('only the packages that a domain names, and another area has rules of its own', async () => {
    const seen = (await rules.look('finance')).domains.find(({ domain }) => domain === 'weber.test')!.addedAt
    expect(await rules.allowDomain('finance', { domain: 'weber.test', packages: ['another'], seen, reason: 'Only offers.', actor: FIRST.actor })).toBe('done')
    expect((await refusedFor({})).one.why).toBe('domain')
    const [now] = (await rules.look('finance')).domains.filter(({ domain }) => domain === 'weber.test')
    expect(now).toMatchObject({ packages: ['another'], reason: 'Only offers.', addedBy: 'otto', addedByName: 'Otto' })
    // two administrators at once: the second one hears it
    expect(await rules.allowDomain('finance', { domain: 'weber.test', packages: null, seen, reason: 'All.', actor: FIRST.actor })).toBe('changed')
    expect(await rules.allowDomain('finance', { domain: 'weber.test', packages: null, seen: now!.addedAt, reason: 'All.', actor: FIRST.actor })).toBe('done')
    expect((await rules.look('sales')).domains).toEqual([])
    expect(await rules.allowDomain('finance', { domain: 'not a domain', ...FIRST })).toBe('no_domain')
  })

  test('a domain that is taken away in the middle: no answer, no code, no email, and people here are asked', async () => {
    await rules.allowDomain('finance', { domain: 'short.test', ...FIRST })
    const people = outsideFor({ ...jonas, email: 'jonas@short.test' })
    const answers = await askQuestion(people)
    await round()
    const session = await enter('jonas@short.test')
    const looks = await askQuestion(people)
    await round()
    const link = linkTo('jonas@short.test')
    const waits = await askQuestion(people)
    expect(await rules.forbidDomain('finance', { domain: 'short.test', reason: 'It was a mistake.', actor: FIRST.actor })).toBe('done')
    expect(await rules.forbidDomain('finance', { domain: 'short.test', reason: 'It was a mistake.', actor: FIRST.actor })).toBe('same')
    mails.length = 0
    expect(await desk.answer(session, broken)).toEqual({ kind: 'late' })
    expect(await desk.sendCode(link)).toEqual({ kind: 'ended' })
    await round()
    expect(mails.filter(({ to }) => to === 'jonas@short.test')).toEqual([])
    for (const a of [answers, looks, waits]) {
      expect(await statesOf(a)).toEqual(['not_allowed'])
      expect(await w.notices(a.id)).toEqual(['asked sam'])
    }
    expect((await desk.look(link))!.standing).toBe('closed')
    const changes = (await w.sql`select type, details from area_events where area_id = 'finance' and details->>'domain' = 'short.test' order by number`) as Array<{ type: string }>
    expect(changes.map(({ type }) => type)).toEqual(['outside.domain_allowed', 'outside.domain_forbidden'])
  })

  test('a kind of value that the area does not allow: the email says only that something waits', async () => {
    const seen = (await rules.look('finance')).kinds!.setAt
    await askQuestion({ ...outsideFor({ ...jonas, subject: 'Refund of €800.00' }), kinds: ['amount'] })
    await round()
    expect(mails[0]).toMatchObject({ subject: 'We need an answer from you' })
    expect(mails[0]!.text).not.toContain('We hope that it fits.')
    expect(await rules.allowKinds('finance', { kinds: ['amount', 'person'], seen, reason: 'Amounts too.', actor: FIRST.actor })).toBe('done')
    expect(await rules.allowKinds('finance', { kinds: ['amount'], seen, reason: 'Amounts too.', actor: FIRST.actor })).toBe('changed')
    mails.length = 0
    await askQuestion({ ...outsideFor({ ...jonas, subject: 'Refund of €800.00' }), kinds: ['amount'] })
    await round()
    expect(mails[0]).toMatchObject({ subject: 'Refund of €800.00' })
  })

  test('the part is off: nobody outside is asked, and a link of before opens nothing', async () => {
    const before = await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    const session = await enter()
    isOn = false
    expect(await desk.look(link)).toBeNull()
    expect(await desk.page(session)).toBeNull()
    expect(await desk.answer(session, broken)).toEqual({ kind: 'signed_out' })
    const a = await askQuestion()
    expect(await invited(a)).toEqual([])
    expect(await w.notices(a.id)).toEqual(['asked sam'])
    expect(await statesOf(before)).toEqual(['asked'])
  })

  test('the content checks: words that a rule refuses go to nobody, what it hides stays hidden, and an answer is looked at', async () => {
    const letsThrough = w.deps.content
    const answer = (value: Json, verdict: 'pass' | 'refuse', found: ContentAnswer['found']) => ({ verdict, value, found, marks: [], raisesApproval: false, gaps: [] })
    const card = (rule: 'hide' | 'refuse') => [{ kind: 'card' as const, rule, count: 1, paths: ['/people/0/text'] }]
    try {
      const places: string[] = []
      w.deps.content = {
        check: (async ({ place, value }: { place: string; value: Json }) => {
          places.push(place)
          const isRefused = JSON.stringify(value).includes('forbidden')
          return {
            ...answer(JSON.parse(JSON.stringify(value).replaceAll('4111111111111111', '[card 1 kfzqt]')) as Json, isRefused ? 'refuse' : 'pass', JSON.stringify(value).includes('4111') ? card('hide') : []),
            ...(isRefused && { refusedBy: { name: 'Trade desk', reason: 'We do not write about this.', forPeople: true } }),
          }
        }) as typeof w.deps.content.check,
        reveal: (async ({ value }: { value: Json }) => ({ value: JSON.parse(JSON.stringify(value).replaceAll('[email 1 kfzqt]', 'jonas@weber.test')) as Json, revealed: [], unknown: [] })) as unknown as NonNullable<typeof w.deps.content.reveal>,
      }
      const refused = await askQuestion(outsideFor({ ...jonas, page: 'A forbidden word' }))
      expect(await invited(refused)).toEqual([])
      expect(await w.notices(refused.id)).toEqual(['asked sam'])
      expect(await troubles()).toEqual(['outside.not_asked'])
      // the address is hidden in the request and in the record, and the email goes to the right one
      const hidden = await askQuestion(outsideFor({ ...jonas, email: '[email 1 kfzqt]', text: 'Your card 4111111111111111 was charged.' }))
      await round()
      const mail = mails.find(({ to }) => to === 'jonas@weber.test')!
      expect(mail.text).toContain('Your card ••• was charged.')
      const events = await w.events(hidden.runId)
      expect(events.find(({ type }) => type === 'outside.sent')!.details).toMatchObject({ address: '[email 1 kfzqt]', text: expect.stringContaining('•••') })
      expect(events.find(({ type }) => type === 'content.checked')!.details).toMatchObject({ found: [{ kind: 'card', rule: 'hide', count: 1 }] })
      expect(JSON.stringify(events)).not.toContain('4111')
      places.length = 0
      const session = await enter()
      const forbidden = { reason: 'broken', note: 'forbidden' }
      const strangers = [await desk.answer(session, { form: forbidden })]
      // a check of the company gives its reason to people here, and nobody outside hears of it
      const { questionId: inside } = await w.questions.ask(reasonQuestion(w, hidden.runId, { requestKey: 'inside' }))
      expect(await w.questions.answer({ areaId: 'finance', questionId: inside, person: 'sam', answer: forbidden })).toMatchObject({ kind: 'refused', problem: { code: 'content_refused', details: { say: 'We do not write about this.' } } })
      const approval = await askApproval()
      await round()
      const other = await enter()
      strangers.push(await desk.answer(other, { answer: 'no', reason: 'forbidden' }))
      expect(strangers).toMatchObject(Array.from({ length: 2 }, () => ({ kind: 'refused', problem: { code: 'content_refused' } })))
      expect(JSON.stringify(strangers)).not.toMatch(/Trade desk|We do not write|"say"/)
      expect(await desk.answer(other, { answer: 'no', reason: 'Not with 4111111111111111' })).toMatchObject({ kind: 'taken' })
      expect((await w.approvals.get('finance', approval.id))!.decisions).toMatchObject([{ reason: 'Not with [card 1 kfzqt]' }])
      expect(new Set(places)).toEqual(new Set(['input', 'to_system']))
    } finally {
      w.deps.content = letsThrough
    }
  })

  test('a text that can hurt somebody: it goes to nobody, and whoever writes one reads where help is while people here are told', async () => {
    const letsThrough = w.deps.content
    const policy = parseContentPolicy({ harm: { places: { input: { self_harm: 'refuse' }, to_system: { self_harm: 'ask' } } } })
    const harms = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, meanings: new MadeUpHarms() })
    try {
      w.deps.content = harms
      // nobody can say here whether such an email may leave, so it does not
      const notSent = await askQuestion(outsideFor({ ...jonas, page: 'He wrote: <self_harm high>' }))
      expect(await invited(notSent)).toEqual([])
      expect(await troubles()).toEqual(['outside.not_asked'])

      await w.sql`delete from troubles`
      const wanted = 'I <self_harm high> now'
      const harmfulAnswer = { reason: 'broken', note: wanted }
      for (const { ask, harmful, other } of [
        { ask: () => askQuestion(), harmful: { form: harmfulAnswer }, other: broken },
        { ask: () => askApproval(), harmful: { answer: 'no', reason: wanted }, other: { answer: 'no', reason: 'Too much.' } },
      ] as const) {
        const a = await ask()
        await round()
        const session = await enter()
        const said = await desk.answer(session, harmful)
        expect(said).toMatchObject({ kind: 'refused', problem: { code: 'content_refused', message: expect.stringContaining('112'), details: { say: expect.stringContaining('112') } } })
        // whoever is outside reads no names of rules, and nobody finds the words again
        expect(JSON.stringify(said)).not.toMatch(/rules of this area|<self_harm/)
        expect(await w.notices(`run:${a.runId}`)).toEqual(['asked otto'])
        expect(JSON.stringify(await w.events(a.runId))).not.toContain('<self_harm')
        // they can still answer in another way
        expect(await desk.answer(session, other)).toMatchObject({ kind: 'taken' })
      }
      expect(await troubles()).toEqual(['content.harm', 'content.harm'])

      // people here hear also why it was not kept
      const inside = await askQuestion()
      const { questionId } = await w.questions.ask(reasonQuestion(w, inside.runId, { requestKey: 'inside' }))
      expect(await w.questions.answer({ areaId: 'finance', questionId, person: 'sam', answer: harmfulAnswer })).toMatchObject({
        kind: 'refused', problem: { code: 'content_refused', message: expect.stringMatching(/^The answer was not kept\. The rules of this area do not take it, because it has signs that somebody may hurt themselves \(high\)\..*112/), details: { say: expect.stringMatching(/^(?!.*rules of this area).*112/) } },
      })
      expect(await w.notices(`run:${inside.runId}`)).toEqual(['asked otto'])

      // in the try of a draft the words are made up: they are refused as well, and nobody is woken
      const tried = await askQuestion()
      const { questionId: ofTry } = await w.questions.ask(reasonQuestion(w, tried.runId, { requestKey: 'tried' }))
      await w.sql`update cases set is_try = true where run_id = ${tried.runId}`
      const before = await troubles()
      expect(await w.questions.answer({ areaId: 'finance', questionId: ofTry, person: 'sam', answer: harmfulAnswer })).toMatchObject({ kind: 'refused', problem: { code: 'content_refused' } })
      expect(await w.notices(`run:${tried.runId}`)).toEqual([])
      expect(await troubles()).toEqual(before)
    } finally {
      w.deps.content = letsThrough
    }
  })
})

describe('what somebody outside can never do alone', () => {
  test('approve what cannot be taken back: people here are asked at once, and both have to say yes', async () => {
    const a = await askApproval({ effect: 'final' })
    expect(await w.notices(a.id)).toEqual(['asked ada', 'asked ben'])
    await round()
    const session = await enter()
    expect(await desk.answer(session, yes)).toMatchObject({ kind: 'taken' })
    expect((await w.approvals.get('finance', a.id))!.state).toBe('open')
    expect((await w.events(a.runId)).find(({ type }) => type === 'approval.said')!.details).toMatchObject({ moreNeeded: 1 })
    expect(await w.approvals.use({ areaId: 'finance', approvalId: a.id, runId: a.runId, requestKey: 'refund/1', digest: refundRequest(w, a.runId).digest })).toEqual({ kind: 'open' })
    expect((await w.approvals.decide({ areaId: 'finance', approvalId: a.id, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
    expect((await w.approvals.get('finance', a.id))!.state).toBe('given')
  })

  test('be the two people, also when both of them are outside', async () => {
    const a = await askApproval({ twoPeople: true, outside: outsideFor(jonas, eva) })
    await round()
    const [first, second] = [await enter(), await enter('eva@weber.test')]
    expect(await desk.answer(first, yes)).toMatchObject({ kind: 'taken' })
    expect(await desk.answer(second, yes)).toEqual({ kind: 'signed_out' })
    expect((await w.approvals.get('finance', a.id))!.state).toBe('open')
    expect((await statesOf(a)).sort()).toEqual(['answered', 'not_needed'])
    await w.approvals.decide({ areaId: 'finance', approvalId: a.id, person: 'ada', answer: 'yes', reason: null })
    expect((await w.approvals.get('finance', a.id))!.state).toBe('given')
  })

  test('say yes while a stop holds', async () => {
    const a = await askApproval()
    await round()
    const session = await enter()
    const id = Bun.randomUUIDv7()
    await w.t.store.inArea('finance', (tx) => addStop(tx, { id, covers: 'run', target: a.runId, form: 'end', allowsReserve: false, reason: 'We look at it.', by: 'otto', at: w.clock.now() }), 'test')
    expect(await desk.answer(session, yes)).toMatchObject({ kind: 'refused', problem: { code: 'stopped', message: expect.not.stringContaining('We look at it.') } })
    await w.t.store.inArea('finance', (tx) => endStop(tx, id, { by: 'otto', reason: 'It is fine.', at: w.clock.now() }), 'test')
    expect(await desk.answer(session, yes)).toMatchObject({ kind: 'taken' })
  })
})

describe('time', () => {
  test('a reminder at half of the time, with the same link, and people here are asked then. After the time it is over', async () => {
    const a = await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    w.clock.forward(12 * HOUR - 1)
    await round()
    expect(mails).toHaveLength(1)
    w.clock.forward(1)
    for (let i = 0; i < 3; i++) await round()
    const [, reminder] = mails.filter(({ to }) => to === 'jonas@weber.test')
    expect(reminder!.text).toContain('we have not heard from you yet')
    expect(linkTo('jonas@weber.test')).toEqual(link)
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toHaveLength(2)
    expect(await w.notices(a.id)).toContain('asked sam')
    w.clock.forward(12 * HOUR)
    // also when no round was there yet
    expect((await desk.look(link))!.standing).toBe('over')
    expect(await desk.sendCode(link)).toEqual({ kind: 'ended' })
    await round()
    expect(await statesOf(a)).toEqual(['over'])
    expect((await w.questions.get('finance', a.id))!.state).toBe('over')
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toHaveLength(2)
  })

  test('after a time in which nothing ran the emails may be first: nobody outside is asked for what they cannot answer any more', async () => {
    const [late, early] = [await askQuestion(), await askQuestion(outsideFor({ ...jonas, email: 'eva@weber.test' }))]
    await w.sql`update outside_people set ends_at = ${new Date(w.clock.at + 300 * HOUR)} where question_id = ${early.id}`
    w.clock.forward(200 * HOUR)
    expect([await sendNextOutside(w.deps, 'finance', MAIL), await sendNextOutside(w.deps, 'finance', MAIL)].sort()).toEqual(['dropped', 'sent'])
    expect(mails.map(({ to }) => to)).toEqual(['eva@weber.test'])
    await round()
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toEqual([])
    expect((await invited(late)).map(({ state }) => state)).toEqual(['over'])
  })

  test('the last moment, on the days on which the clocks change, stands in the time of the area', async () => {
    expect(untilWords(new Date('2027-03-28T01:30:00Z'), 'en', 'Europe/Berlin')).toBe('28 March 2027 at 03:30 CEST')
    expect(untilWords(new Date('2027-10-31T01:30:00Z'), 'de', 'Europe/Berlin')).toBe('31. Oktober 2027 um 02:30 MEZ')
  })

  test('somebody here was faster, or the run ended: whoever got the email hears only that it was taken back', async () => {
    const [answered, ended] = [await askQuestion(), await askQuestion(outsideFor(eva))]
    await round()
    const [link, other] = [linkTo('jonas@weber.test'), linkTo('eva@weber.test')]
    await w.questions.answer({ areaId: 'finance', questionId: answered.id, person: 'sam', answer: { reason: 'broken' } })
    await w.approvals.withdraw('finance', ended.runId, 'The run was canceled.')
    expect((await desk.look(link))!.standing).toBe('not_needed')
    expect((await desk.look(other))!.standing).toBe('taken_back')
    mails.length = 0
    await round()
    expect(mails.map(({ to, subject }) => [to, subject])).toEqual([['eva@weber.test', 'Nicht mehr nötig: Unser Angebot 4711']])
  })
})

describe('when the email does not arrive', () => {
  test('the mail server refuses for an hour: it goes out later, once, and an operator hears of it', async () => {
    const a = await askQuestion()
    for (let minute = 0; minute < 60; minute += 5) {
      answers = [new MailDelayed('busy', '421')]
      await round()
      answers = []
      w.clock.forward(5 * MINUTE)
    }
    expect(await troubles()).toContain('mail.not_sent')
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toHaveLength(0)
    w.clock.forward(HOUR)
    await round()
    await round()
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toHaveLength(1)
    expect(await statesOf(a)).toEqual(['asked'])
  })

  test('there is no such address, or it was given up: people here are asked, and the operators hear why', async () => {
    const a = await askQuestion()
    answers = [new MailRefused('no such user', '550_5_1_1')]
    await round()
    expect(await statesOf(a)).toEqual(['not_delivered'])
    expect(await w.notices(a.id)).toEqual(['asked sam'])
    expect(await troubles()).toEqual(['outside.not_delivered'])
    const long = await w.newRun()
    const b: Asked = { runId: long, about: 'question', id: (await w.questions.ask(reasonQuestion(w, long, { requestKey: 'long', outside: outsideFor(jonas), people: { role: 'role:support', standInRole: null, deadline: new Date(w.clock.at + 96 * HOUR).toISOString(), end: new Date(w.clock.at + 96 * HOUR).toISOString() } }))).questionId }
    for (let i = 0; i < MOST_TRIES; i++) {
      answers = Array.from({ length: 5 }, () => new MailDelayed('full', '452'))
      await round()
      w.clock.forward(6 * HOUR)
    }
    expect(await statesOf(b)).toEqual(['not_delivered'])
    expect(JSON.stringify(w.warnings)).not.toContain('weber.test')
  })

  test('a reminder that does not arrive leaves the link as it is', async () => {
    const a = await askQuestion()
    await round()
    w.clock.forward(12 * HOUR)
    answers = [new MailRefused('no', '550_5_1_1'), new MailRefused('no', '550_5_1_1')]
    await round()
    expect(await statesOf(a)).toEqual(['asked'])
    expect((await desk.look(linkTo('jonas@weber.test')))!.standing).toBe('open')
  })

  test('while a stop holds, no email goes out; after it, it does', async () => {
    const a = await askQuestion()
    const id = Bun.randomUUIDv7()
    await w.t.store.inArea('finance', (tx) => addStop(tx, { id, covers: 'area', form: 'end', allowsReserve: false, reason: 'We look at it.', by: 'otto', at: w.clock.now() }), 'test')
    for (let i = 0; i < 12; i++) (await round(), w.clock.forward(2 * MINUTE))
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toEqual([])
    await w.t.store.inArea('finance', (tx) => endStop(tx, id, { by: 'otto', reason: 'It is fine.', at: w.clock.now() }), 'test')
    await round()
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toHaveLength(1)
    expect(await statesOf(a)).toEqual(['asked'])
  })

  test('the database comes back from a backup: no email leaves until the area is open, and one that waited in the backup is not sent a second time', async () => {
    const [waited, reminded] = [await askQuestion(), await askQuestion(outsideFor({ ...jonas, email: 'eva@weber.test' }))]
    await w.sql`update outside_mails set ended_at = created_at, result = 'sent', next_at = null where outside_id = ${(await invited(reminded))[0]!.id}`
    w.clock.forward(MINUTE)
    await w.t.store.asAdministrator((tx) => beginRecoveries(tx, { id: 'back', why: 'older', at: w.clock.now(), backTo: null }))
    w.clock.forward(MINUTE)
    const later = await askQuestion(outsideFor({ ...jonas, email: 'new@weber.test' }))
    await round()
    expect(mails.map(({ to }) => to)).toEqual([])
    await w.t.store.inArea('finance', (tx) => openAfterRestore(tx, 'back', { by: 'otto', reason: 'Compared.', at: w.clock.now(), lookUntil: w.clock.now() }), 'test')
    await round()
    await round()
    expect(mails.map(({ to }) => to)).toEqual(['new@weber.test'])
    const told = async ({ runId }: Asked) => (await outsideEvents(runId)).filter(([type]) => type === 'outside.sent').map(([, details]) => (details as { unsure?: true }).unsure === true)
    expect([await told(waited), await told(later)]).toEqual([[true], [false]])
    // whoever has not got it gets the same words with the reminder, and the link opens the page
    w.clock.forward(12 * HOUR)
    await round()
    await round()
    expect(mails.map(({ to }) => to).filter((to) => to.endsWith('@weber.test')).sort()).toEqual(['eva@weber.test', 'jonas@weber.test', 'new@weber.test', 'new@weber.test'])
    expect((await desk.sendCode(linkTo('jonas@weber.test'))).kind).toBe('sent')
  })

  test('two programs send at the same moment, and one stops after the mail server took it', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => askQuestion(outsideFor({ ...jonas, email: `person${i}@weber.test` }))))
    await Promise.all([round(), round(), round()])
    expect(mails.map(({ to }) => to).sort()).toEqual(all.map((_, i) => `person${i}@weber.test`).sort())
    // taken, and never ended: after the lease it goes out once more with the same id, which a mail server knows
    const [first] = await invited(all[0]!)
    const id = ((await w.sql`update outside_mails set ended_at = null, result = null, next_at = ${w.clock.now()} where outside_id = ${first!.id} returning id`) as Array<{ id: string }>)[0]!.id
    await round()
    expect(mails.filter((mail) => mail.id === id)).toHaveLength(2)
  })

  describe('a program ends after the mail server took it, and before that was written down', () => {
    async function endsWhileSending(): Promise<Asked> {
      const asked = await askQuestion()
      await new Promise<void>((resolve) => {
        ends = resolve
        void round()
      })
      ends = null
      expect(mails).toHaveLength(1)
      return asked
    }
    const sent = async ({ runId }: Asked) => (await outsideEvents(runId)).filter(([type]) => type === 'outside.sent').map(([, details]) => details)
    /** After it another program takes over what an ended one has begun. */
    const lease = () => w.clock.forward(5 * MINUTE + 1)

    test('whoever asks for a code has it: it is written down at once, word for word, and nobody gets it twice', async () => {
      const a = await endsWhileSending()
      await round()
      expect(await sent(a)).toEqual([])
      const session = await enter()
      await desk.answer(session, broken)
      await round()
      expect(await sent(a)).toEqual([{ outsideId: session.id, kind: 'asked', link: 1, address: jonas.email, subject: jonas.subject, text: mails[0]!.text.replace(/Open this page and answer:\n.*\n\n/, '') }])
      lease()
      await round()
      expect(mails.filter(({ subject }) => subject === jonas.subject)).toHaveLength(1)
    })

    test('it is not needed any more when the next program looks at it: the record says that it may have gone out', async () => {
      const a = await endsWhileSending()
      const [one] = await invited(a)
      expect(await desk.takeBack({ areaId: 'finance', id: one!.id, number: 1, person: 'otto' })).toEqual({ kind: 'done' })
      lease()
      await round()
      expect((await sent(a)).map(({ kind, unsure }) => [kind, unsure === true]).sort()).toEqual([['asked', true], ['taken_back', false]])
      // so they hear that nobody waits for them any more
      expect(mails.filter(({ to }) => to === jonas.email).map(({ subject }) => subject)).toEqual([jonas.subject, `Not needed any more: ${jonas.subject}`])
    })

    test('nobody has used it: it goes out once more, with the same id', async () => {
      const a = await endsWhileSending()
      lease()
      await round()
      expect(mails.map(({ id }) => id)).toEqual([mails[0]!.id, mails[0]!.id])
      expect(await sent(a)).toMatchObject([{ kind: 'asked' }])
    })
  })
})

describe('what people here do about it', () => {
  const by = { person: 'otto' }

  test('a new link: the one of before says that there is a newer one, and two who press at once send one', async () => {
    const a = await askQuestion()
    await round()
    const old = linkTo('jonas@weber.test')
    const session = await enter()
    const both = await Promise.all([desk.renew({ ...old, ...by }), desk.renew({ ...old, person: 'ada' })])
    expect(both.map(({ kind }) => kind).sort()).toEqual(['done', 'late'])
    expect(await desk.page(session)).toBeNull()
    expect(await desk.look(old)).toMatchObject({ standing: 'replaced', address: null })
    for (let i = 0; i < 15; i++) await desk.look(old)
    expect(await desk.sendCode(old)).toEqual({ kind: 'unknown' })
    mails.length = 0
    await round()
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toHaveLength(1)
    expect(mails[0]!.text).toContain('here is a new link')
    w.clock.forward(MINUTE)
    expect(await desk.answer(await enter(), broken)).toMatchObject({ kind: 'taken' })
    expect(await desk.renew({ ...old, number: 2, ...by })).toEqual({ kind: 'late' })
    expect((await outsideEvents(a.runId)).filter(([type]) => type === 'outside.asked').map(([, { link, by }]) => [link, by])).toEqual([[1, null], [2, both[0].kind === 'done' ? 'otto' : 'ada']])
  })

  test('taken back, and asked again', async () => {
    const a = await askQuestion()
    await round()
    const link = linkTo('jonas@weber.test')
    expect(await desk.takeBack({ ...link, ...by })).toEqual({ kind: 'done' })
    expect(await desk.takeBack({ ...link, ...by })).toEqual({ kind: 'late' })
    expect(await desk.takeBack({ ...link, id: 'none', ...by })).toEqual({ kind: 'unknown' })
    expect(await w.notices(a.id)).toEqual(['asked sam'])
    expect((await outsideEvents(a.runId)).at(-1)).toEqual(['outside.ended', { outsideId: link.id, result: 'taken_back', by: 'otto' }])
    await round()
    expect(mails.at(-1) && mails.some(({ subject }) => subject.startsWith('Not needed any more: '))).toBe(true)
    expect(await desk.renew({ ...link, ...by })).toEqual({ kind: 'done' })
    await round()
    expect(linkTo('jonas@weber.test').number).toBe(2)
  })

  test('taken back before the first email went out: they hear nothing at all', async () => {
    const a = await askQuestion()
    const [one] = await invited(a)
    await desk.takeBack({ areaId: 'finance', id: one!.id, number: 1, ...by })
    await round()
    expect(mails.filter(({ to }) => to === 'jonas@weber.test')).toEqual([])
  })

  test('no new link for the others once one of them has said yes, and people here have the last word', async () => {
    const a = await askApproval({ effect: 'final', outside: outsideFor(jonas, eva) })
    await round()
    const [first] = await invited(a)
    await desk.takeBack({ areaId: 'finance', id: first!.id, number: 1, ...by })
    expect(await desk.answer(await enter('eva@weber.test'), yes)).toMatchObject({ kind: 'taken' })
    expect((await w.approvals.get('finance', a.id))!.state).toBe('open')
    expect(await desk.renew({ areaId: 'finance', id: first!.id, number: 1, ...by })).toEqual({ kind: 'late' })
  })

  test('after its time there is a new link only as long as the question waits', async () => {
    const runId = await w.newRun()
    const people = { role: 'role:support', standInRole: 'role:operator', deadline: new Date(w.clock.at + 4 * HOUR).toISOString(), end: new Date(w.clock.at + 8 * HOUR).toISOString() }
    const a: Asked = { runId, about: 'question', id: (await w.questions.ask(reasonQuestion(w, runId, { people, outside: outsideFor(jonas) }))).questionId }
    const [one] = await invited(a)
    w.clock.forward(5 * HOUR)
    await round()
    expect(await statesOf(a)).toEqual(['over'])
    expect(await desk.renew({ areaId: 'finance', id: one!.id, number: 1, ...by })).toEqual({ kind: 'done' })
    expect((await invited(a))[0]!.endsAt.toISOString()).toBe(people.end)
    w.clock.forward(3 * HOUR)
    expect(await desk.renew({ areaId: 'finance', id: one!.id, number: 2, ...by })).toEqual({ kind: 'late' })
  })
})

test('the collector gets no word of somebody outside: no address, no name, no email, no page, no answer', async () => {
  const { store } = w.t
  const collector = startReceiver()
  const known = await store.asAdministrator((tx) => putReceivers(tx, ['traces', 'metrics'], w.clock.now()))
  const target = { url: collector.url, headers: {}, tls: {} }
  const service = { version: '1', instance: 'one' }
  const saying = { onAway: () => {}, onBack: () => {}, onGivenUp: () => {}, onError: (err: unknown) => { throw err } }
  const asked: Asked[] = []
  for (const next of [askQuestion, askApproval]) {
    const a = await next()
    asked.push(a)
    await round()
    const session = await enter()
    expect((await desk.answer(session, a.about === 'question' ? { form: { reason: 'broken', note: 'Too heavy for our Zoe.' } } : { answer: 'no', reason: 'Too late for our Zoe.' })).kind).toBe('taken')
    await w.sql`update runs set state = 'done', ended_at = now() where id = ${a.runId}`
  }
  const spans = traces({ store, target, service, keys: KEYS, salt: known.get('traces')!.salt, onRefused: () => {} })
  for (const receiver of [spans, eventCounter(store)]) await new Follower({ store, clock, program: 'one', receiver, ...saying }).sendAll()
  await new MetricsSender({ store, clock, target, version: '1', counter: { isTaken: true }, since: known.get('metrics')!.since, ...saying }).sendOnce()
  await collector.stop()
  // the values were there, and something was sent
  const kept = JSON.stringify(await Promise.all(asked.map(({ runId }) => w.events(runId))))
  for (const word of ['jonas@weber.test', 'Jonas Weber', '4711', 'We hope that it fits.', 'our Zoe']) expect(kept).toContain(word)
  const sent = collector.got.map(({ body, path }) => `${path} ${body}`).join('\n')
  for (const path of ['/v1/traces', '/v1/metrics']) expect(sent).toContain(path)
  expect(sent).not.toMatch(/weber|jonas|4711|hope that|zoe|too heavy|too late/i)
})

describe('the email to people here', () => {
  const mail = { subject: 'Refund for Weber GmbH', text: 'A lamp was broken.', kinds: ['person' as const] }
  /** Nothing waits, and nobody got an email a moment ago. */
  const anew = async () => {
    await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
    await w.sql`delete from notices`
    w.clock.forward(HOUR)
    mails.length = 0
  }
  const forSam = () => mails.filter(({ to }) => to === 'sam@acme.test')

  test('in the words of the package, when the area allows every kind of value in it', async () => {
    const ask = async (change: Partial<typeof mail>, requestKey: string) => w.questions.ask(reasonQuestion(w, await w.newRun(), { requestKey, mail: { ...mail, ...change } }))
    const { questionId } = await ask({}, 'one')
    await round()
    expect(forSam()).toMatchObject([{ subject: 'Refund for Weber GmbH' }])
    expect(forSam()[0]!.text).toStartWith('A lamp was broken.\n\nA question waits for you.\nUntil ')
    expect(forSam()[0]!.text).toContain(`/inbox/${questionId}\n`)
    // a kind that is not allowed: not a word of it
    await anew()
    await ask({ kinds: ['text'] as never }, 'two')
    await round()
    expect(forSam()).toMatchObject([{ subject: 'Finance: a question waits' }])
    expect(forSam()[0]!.text).not.toContain('lamp')
    // several at once: each with its own subject
    await anew()
    await ask({}, 'three')
    await ask({ subject: 'Another one' }, 'four')
    await round()
    expect(forSam()[0]!.subject).toBe('Finance: 2 things wait')
    expect(forSam()[0]!.text).toContain('Refund for Weber GmbH\nA lamp was broken.')
    expect(forSam()[0]!.text).toContain('Another one\nA lamp was broken.')
    isOn = false
    await anew()
    await ask({}, 'five')
    await round()
    expect(forSam()).toMatchObject([{ subject: 'Finance: a question waits' }])
  })
})
