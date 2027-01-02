/**
 * Everything that people, runs and the clockwork do with the inbox, in random order: approvals and questions, stand-ins, roles that come and
 * go, a mail server, an engine and a record that do not answer, and two things at the same moment. After each step the tables, the emails, what
 * each run has heard and what stands in each person's list are what `plain-inbox.ts` says. Of two things at the same moment, one of the two
 * orders has to be true.
 *
 * Each order has a number. To repeat one: `ANY_ORDER=17 bun run test:platform people/__tests__/any-order`; to try more: `ANY_ORDER=1000-2000`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ApprovalRequest, Json } from '../../contracts/index.ts'
import { type Random, randomFrom } from '../../testing/random.ts'
import { countInbox, listInbox } from '../../store/index.ts'
import { InboxClockwork, type Mail, MailDelayed, type Mailer, MailRefused, MOST_TRIES, namesOf } from '../index.ts'
import { later, PlainInbox, TAKE_BACK, type PlainNotice, type PlainPerson, type Shape, type Thing, type Word } from './plain-inbox.ts'
import { digestOfText, HOUR, MINUTE, peopleWorld, type PeopleWorld, reasonQuestion, refundRequest } from './world.ts'

const [FIRST = 1, LAST = process.env.ANY_ORDER ? FIRST : 40] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const STEPS = 60
const LINK = 'https://agents.example.com/areas/finance/inbox/'
const WORDS: ReadonlyArray<[Word | 'unreached', RegExp]> = [
  ['answered', /^Your question was answered\. The approval still waits for you\.$/],
  ['not_done', /^What you approved was not done\. Its page says why\.$/],
  ['stand_in', /^An? \w+ waits for you as a stand-in\.$/],
  ['remind', /^An? \w+ still waits for you\./],
  ['nobody', /^An? \w+ waits, and too few people who can answer it are here\./],
  ['unreached', /^An? \w+ waits, and no email reaches enough of the people who can answer it\./],
  ['nobody_else', /^An? \w+ was not answered in time, and no other person stands in\./],
  ['asked', /^An? \w+ waits for you\.$/],
]
const START: PlainPerson[] = [
  { id: 'ada', roles: ['lead'], active: true, mail: 'takes' },
  { id: 'ben', roles: ['lead'], active: true, mail: 'takes' },
  { id: 'cora', roles: ['head'], active: true, mail: 'takes' },
  { id: 'dora', roles: ['lead', 'head'], active: true, mail: 'none' },
  { id: 'nils', roles: ['operator', 'head'], active: true, mail: 'refused' },
  { id: 'otto', roles: ['operator'], active: true, mail: 'takes' },
  { id: 'sam', roles: ['support', 'lead'], active: true, mail: 'takes' },
]

let w: PeopleWorld
const sent: Mail[] = []
/** To whom an email would go, one after the other, in this round. */
const tried: string[] = []
let mailAnswers = true
const mailer: Mailer = {
  async send(mail) {
    tried.push(mail.to.split('@')[0]!)
    if (!mailAnswers) throw new MailDelayed('451: later', '451')
    if (mail.to === 'nils@acme.test') throw new MailRefused('550: nobody here', '550')
    sent.push(mail)
  },
  check: async () => {},
  close: async () => {},
}
beforeAll(async () => {
  w = await peopleWorld()
  w.deps.takeBackMs = () => TAKE_BACK
  await w.sql`update people set email = null where id = 'dora'`
})
afterAll(() => w?.drop())

/** Something that happens: in the Runtime, and in the plain inbox. Both give what whoever did it hears. */
interface Deed {
  says: string
  /** `id`: the new row, when there is one. */
  real(): Promise<{ heard: string; id?: string }>
  plain(inbox: PlainInbox, id: string): string
  /** What others can see before the rest is done, and what stays when the record cannot be written then. Everything else is one transaction. */
  begins?(inbox: PlainInbox): void
}

class Story {
  private plain = new PlainInbox()
  private readonly told: string[] = []
  private readonly random: Random
  private runs = 0
  private asked = 0

  /** `clocks`: what is asked has one of these. */
  constructor(readonly number: number, private readonly clocks: Array<Shape['clock']> = []) {
    this.random = randomFrom(number)
  }

  private get now(): number {
    return w.clock.at
  }

  async play(): Promise<void> {
    await w.sql`delete from notices`
    await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state in ('open', 'given')`
    await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
    await w.sql`delete from area_roles`
    await w.sql`update people set deactivated_at = null`
    for (const { id, roles } of START) for (const role of roles) await w.give(id, role)
    Object.assign(w.engine, { told: [], isDown: false })
    w.record.isDown = false
    mailAnswers = true
    this.plain.now = this.now
    this.plain.people = structuredClone(START)
    try {
      for (let run = 0; run < 2; run++) await this.newRun()
      for (let step = 0; step < STEPS; step++) await this.step(step)
      await this.end()
    } catch (error) {
      throw new Error(`Order ${this.number}, after:\n${this.told.join('\n')}\n\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    }
  }

  // ---- what can happen

  private async newRun(): Promise<void> {
    const run = await w.newRun()
    this.runs++
    this.plain.runs[run] = { isOver: false, events: [], heard: [] }
  }

  private one(kind: Thing['kind'], open = 85): Thing | undefined {
    const all = this.plain.things.filter((thing) => thing.kind === kind)
    const some = all.filter(({ state }) => state === 'open')
    return some.length > 0 && this.random.below(100) < open ? this.random.pick(some) : all.length > 0 ? this.random.pick(all.slice(-8)) : undefined
  }

  /** Mostly somebody who may do it now. */
  private somebody(thing: Thing): string {
    const [all, may] = [this.plain.people, this.plain.people.filter(({ id }) => this.plain.may(thing, id) === 'yes')]
    return this.random.pick(may.length > 0 && this.random.below(100) < 60 ? may : all).id
  }

  /** `near`: about the same thing as this one, when it can be. */
  private deed(near?: Thing): Deed {
    const { random } = this
    const some = random.below(100)
    const approval = near?.kind === 'approval' && random.below(100) < 80 ? near : this.one('approval')
    const question = near?.kind === 'question' && random.below(100) < 80 ? near : this.one('question')
    const given = random.pick([approval, ...this.plain.things.filter(({ state }) => state === 'given')])
    const isYes = random.below(100) < 75
    if (some < 24 || (!approval && !question)) return this.asks(near)
    if (some < 42 && approval) return this.decides(approval, this.somebody(approval), isYes ? 'yes' : 'no', random.below(2) === 0)
    if (some < 48 && approval) return this.takesBack(given!)
    if (some < 53 && approval) {
      const person = this.somebody(approval)
      return { says: `${person} hands over ${approval.id}`, real: async () => ({ heard: codeOf(await w.approvals.handOver({ areaId: 'finance', approvalId: approval.id, person })) }), plain: (inbox) => inbox.handOver(approval.id, person) }
    }
    if (some < 60 && approval) return this.asksBack(approval, this.somebody(approval))
    if (some < 72 && question) return this.answers(question, this.somebody(question), random.below(10) > 0)
    if (some < 82 && approval) return this.uses(given!)
    const used = random.pick([undefined, ...this.plain.things.filter(({ kind, state }) => kind === 'approval' && state === 'used')])
    if (some < 84 && used) {
      const { id, run, usedBy } = used
      const key = random.below(4) > 0 ? usedBy! : 'pay/other'
      return {
        says: `the yes of ${id} is given back by ${key}`,
        real: async () => (await w.approvals.giveBack({ areaId: 'finance', approvalId: id, runId: run, requestKey: key }), { heard: 'given back' }),
        plain: (inbox) => inbox.giveBack(id, run, key),
      }
    }
    if (some < 86 && approval) {
      const { id, run, key: own } = given!
      const [key, byAnother] = [random.below(4) > 0 ? own : 'pay/other', random.below(3) === 0]
      return {
        says: `nothing is done with ${id} for ${key}${byAnother ? ', because another had it' : ''}`,
        real: async () => (await w.approvals.notDone({ areaId: 'finance', approvalId: id, runId: run, requestKey: key, reason: 'There is no room.', byAnother }), { heard: 'noted' }),
        plain: (inbox) => inbox.notDone(id, run, key, byAnother),
      }
    }
    if (some < 88 && question) {
      const { id } = question
      return { says: `question ${id} is ended`, real: async () => (await w.questions.end({ areaId: 'finance', questionId: id, reason: 'Nobody can answer it.' }), { heard: 'ended' }), plain: (inbox) => inbox.endQuestion(id) }
    }
    if (some < 90) {
      const run = random.pick(Object.keys(this.plain.runs))
      return {
        says: `run ${run} is stopped`,
        real: async () => {
          await w.sql`update runs set state = 'canceled', ended_at = coalesce(ended_at, now()) where id = ${run}`
          await w.approvals.withdraw('finance', run, 'The run was stopped.')
          return { heard: 'ended' }
        },
        plain: (inbox) => inbox.endRun(run),
        begins: (inbox) => void (inbox.runs[run]!.isOver = true),
      }
    }
    return this.changesPeople(random.pick(this.plain.people).id)
  }

  private shape(): Shape {
    const { random } = this
    const standIn = random.pick([null, 'head', 'head', 'lead', 'person:cora'])
    return {
      role: random.pick(['lead', 'lead', 'lead', 'head', 'person:ada', 'gone']), standIn, hours: random.pick([24, 48, 48]), clock: this.clocks.length > 0 ? random.pick(this.clocks) : undefined, needs: random.pick([1, 1, 2]),
      startedBy: random.pick([[], ['sam'], ['sam'], ['ada'], ['sam', 'ada']]), ownAllowed: random.below(5) === 0, wantedBy: random.pick([[], [], [], ['ben']]),
      neverBy: random.pick([[], [], [], [], ['ada'], ['ben'], ['ada', 'sam'], ['cora'], ['ada', 'nils']]),
    }
  }

  private peopleOf({ role, standIn, hours, clock, neverBy }: Pick<Shape, 'role' | 'standIn' | 'hours' | 'clock' | 'neverBy'>): ApprovalRequest['people'] {
    const named = (name: string) => (name.startsWith('person:') ? name : `role:${name}`)
    const at = (times: number) => new Date(later(this.now, times * hours * HOUR, clock)).toISOString()
    return { role: named(role), standInRole: standIn && named(standIn), deadline: at(1), end: at(standIn === null ? 1 : 2), ...(clock && { clock }), ...(neverBy.length > 0 && { never: neverBy.map((id) => `${id}@acme.test`) }) }
  }

  private asks(near?: Thing): Deed {
    const { random } = this
    const run = near?.run ?? random.pick(Object.keys(this.plain.runs))
    const shape = this.shape()
    const people = this.peopleOf(shape)
    if (random.below(4) === 0) {
      const key = random.pick(['ask/1', 'ask/2'])
      return {
        says: `${run} asks ${key} of ${shape.role}, then ${shape.standIn}, ${shape.hours} h${shape.clock ? ` of ${shape.clock}` : ''}${shape.neverBy.length > 0 ? `, never of ${shape.neverBy.join(' and ')}` : ''}`,
        real: async () => {
          const { questionId: id, state } = await w.questions.ask(reasonQuestion(w, run, { requestKey: key, people }))
          return { heard: `${state} ${id}`, id }
        },
        plain: (inbox, id) => inbox.askQuestion({ run, key, ...shape }, id),
      }
    }
    const [key, what, retries] = [random.pick(['pay/1', 'pay/2']), random.pick(['800.00', '800.00', '300.00']), random.pick([0, 0, 0, 1, 2])]
    const digest = digestOfText(what)
    const { startedBy: excluded, ownAllowed, wantedBy, needs } = shape
    return {
      says: `${run} wants ${key} with ${what}${retries > 0 ? ` after ${retries} retries` : ''}: ${JSON.stringify(shape)}`,
      real: async () => {
        const request = refundRequest(w, run, { requestKey: key, digest, people, excluded, wantedBy, twoPeople: needs === 2, ...(ownAllowed && { ownAllowed: 'A small shop.' }), ...(retries > 0 && { retries }) })
        const { approvalId: id, state } = await w.approvals.ask(request)
        return { heard: `${state} ${id}`, id }
      },
      plain: (inbox, id) => inbox.askApproval({ run, key, digest, retries, ...shape }, id),
    }
  }

  private decides({ id }: Thing, person: string, answer: 'yes' | 'no', mayTakeBack: boolean): Deed {
    return {
      says: `${person} says ${answer} to ${id}${mayTakeBack ? ', and may take it back' : ''}`,
      real: async () => ({ heard: codeOf(await w.approvals.decide({ areaId: 'finance', approvalId: id, person, answer, reason: answer === 'no' ? `${person} says no.` : null, mayTakeBack })) }),
      plain: (inbox) => inbox.decide(id, person, answer, mayTakeBack),
    }
  }

  /** Mostly somebody who has said something. */
  private takesBack({ id, words }: Thing): Deed {
    const { random } = this
    const person = words.length > 0 && random.below(100) < 85 ? random.pick(words).person : random.pick(this.plain.people).id
    return {
      says: `${person} takes back what they said to ${id}`,
      real: async () => ({ heard: codeOf(await w.approvals.takeBack({ areaId: 'finance', approvalId: id, person })) }),
      plain: (inbox) => inbox.takeBack(id, person),
    }
  }

  private asksBack({ id: approvalId }: Thing, person: string): Deed {
    const question = `Is there a photo? (${++this.asked})`
    return {
      says: `${person} asks back about ${approvalId}`,
      real: async () => {
        const heard = codeOf(await w.approvals.askBack({ areaId: 'finance', approvalId, person, question }))
        const [row] = (await w.sql`select id from questions where about_approval = ${approvalId} and position(${question} in request::text) > 0`) as Array<{ id: string }>
        return { heard, ...(row && { id: row.id }) }
      },
      plain: (inbox, id) => inbox.askBack(approvalId, person, id),
    }
  }

  private answers({ id, about }: Thing, person: string, fits: boolean): Deed {
    const answer: Json = !fits ? { reason: 7 } : about ? { text: 'Yes.' } : { reason: 'broken' }
    return {
      says: `${person} answers ${id}${fits ? '' : ' with what does not fit'}`,
      real: async () => ({ heard: codeOf(await w.questions.answer({ areaId: 'finance', questionId: id, person, answer })) }),
      plain: (inbox) => inbox.answer(id, person, fits),
      begins: (inbox) => inbox.look(inbox.thing(id)),
    }
  }

  private uses(approval: Thing): Deed {
    const { random } = this
    const [key, digest] = [random.below(4) > 0 ? approval.key : 'pay/other', random.below(8) > 0 ? approval.digest : digestOfText('1.00')]
    const run = random.below(10) > 0 ? approval.run : random.pick(Object.keys(this.plain.runs))
    return {
      says: `${key} of ${run} uses ${approval.id}${digest === approval.digest ? '' : ' for something else'}`,
      real: async () => ({ heard: codeOf(await w.approvals.use({ areaId: 'finance', approvalId: approval.id, runId: run, requestKey: key, digest })) }),
      plain: (inbox) => inbox.use(approval.id, run, key, digest),
    }
  }

  private changesPeople(id: string): Deed {
    const { active, roles } = this.plain.people.find((one) => one.id === id)!
    if (this.random.below(3) === 0) {
      return {
        says: `${id} is turned ${active ? 'off' : 'on'}`,
        real: async () => (await w.sql`update people set deactivated_at = ${active ? new Date() : null} where id = ${id}`, { heard: 'changed' }),
        plain: (inbox) => ((inbox.people.find((one) => one.id === id)!.active = !active), 'changed'),
      }
    }
    const role = this.random.pick(['lead', 'head', 'operator', 'support', ...roles, ...roles])
    const has = roles.includes(role)
    return {
      says: `${id} ${has ? 'loses' : 'gets'} the role ${role}`,
      real: async () => (await (has ? w.take(id, role) : w.give(id, role)), { heard: 'changed' }),
      plain(inbox) {
        const person = inbox.people.find((one) => one.id === id)!
        person.roles = has ? person.roles.filter((one) => one !== role) : [...person.roles, role]
        return 'changed'
      },
    }
  }

  private readonly rounds: Deed = {
    says: 'the clockwork looks',
    real: async () => (await this.clockwork(false).round(), { heard: 'looked' }),
    plain: (inbox) => (inbox.round(), 'looked'),
  }

  private clockwork(mail: boolean): InboxClockwork {
    const warn = (what: string, about?: Record<string, unknown>) => {
      if (what === 'people.no_address') tried.push(String(about!.person))
    }
    return new InboxClockwork({ ...w.deps, log: { ...w.deps.log, warn }, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: mail ? { mailer, address: 'https://agents.example.com' } : null })
  }

  // ---- one step

  private async step(step: number): Promise<void> {
    const { random } = this
    const some = random.below(100)
    if (some < 14) {
      // over a weekend, and over the time of a stand-in with four days of work
      const long = this.clocks.length > 0 ? [66 * HOUR, 130 * HOUR] : []
      const ms = random.pick([MINUTE, 11 * MINUTE, 11 * MINUTE, 3 * HOUR, 13 * HOUR, 26 * HOUR, ...long])
      this.told.push(`${step}. ${ms / MINUTE} minutes go by`)
      w.clock.forward(ms)
      this.plain.now = this.now
      return
    }
    if (some < 33) return await this.mails(`${step}. `, random.below(4) > 0)
    if (some < 34) return await this.withoutMails(step)
    if (some < 37) {
      w.engine.isDown = !w.engine.isDown
      this.plain.engineAnswers = !w.engine.isDown
      this.told.push(`${step}. the engine ${w.engine.isDown ? 'does not answer' : 'answers again'}`)
      return
    }
    if (some < 39 && this.runs < 5) {
      this.told.push(`${step}. another run begins`)
      return await this.newRun()
    }
    if (some < 45) return await this.withoutRecord(step, this.deed())
    if (some < 72) return await this.alone(step, this.deed())
    const near = this.one(random.below(3) > 0 ? 'approval' : 'question')
    await this.together(step, this.deed(near), random.below(4) === 0 ? this.rounds : this.deed(near))
  }

  private async alone(step: number, deed: Deed): Promise<void> {
    this.told.push(`${step}. ${deed.says}`)
    const { heard, id } = await deed.real()
    this.told.push(`      ${heard}`)
    expect(heard).toBe(deed.plain(this.plain, id ?? 'nothing new'))
    await this.compare()
  }

  /** The record cannot be written: what needs an event does not happen at all. */
  private async withoutRecord(step: number, deed: Deed): Promise<void> {
    this.told.push(`${step}. without the record: ${deed.says}`)
    w.record.isDown = true
    const { heard, id } = await deed.real().catch((error: unknown) => ({ heard: String(error), id: undefined })).finally(() => (w.record.isDown = false))
    this.told.push(`      ${heard}`)
    const eventsOf = (inbox: PlainInbox) => Object.values(inbox.runs).reduce((all, { events }) => all + events.length, 0)
    const after = this.plain.copy()
    const should = deed.plain(after, id ?? 'would be new')
    if (eventsOf(after) === eventsOf(this.plain)) {
      expect(heard).toBe(should)
      this.plain = after
    } else {
      expect(heard).toBe('Error: the record cannot be written')
      const begun = this.plain.copy()
      deed.begins?.(begun)
      if (eventsOf(begun) === eventsOf(this.plain)) this.plain = begun
    }
    await this.compare()
  }

  private async together(step: number, one: Deed, other: Deed): Promise<void> {
    this.told.push(`${step}. at the same moment: ${one.says}`, `      and ${other.says}`)
    // the next order begins when both have come to their end
    const ends = await Promise.allSettled([one.real(), other.real()])
    const [first, second] = ends.map((end) => {
      if (end.status === 'rejected') throw end.reason
      return end.value
    }) as [Awaited<ReturnType<Deed['real']>>, Awaited<ReturnType<Deed['real']>>]
    this.told.push(`      ${first.heard}`, `      ${second.heard}`)
    // it passes over what somebody else holds at that moment, and finds it the next time
    const hasRound = other === this.rounds
    if (hasRound) await other.real()
    const heard = [first.heard, second.heard]
    const real = await this.real()
    const deeds = [one, other]
    const orders = [[0, 1], [1, 0]]
    const ways = [...orders.map((order) => ({ order, begins: undefined })), ...orders.map((order) => ({ order, begins: deeds[order[1]!]!.begins })).filter(({ begins }) => begins)].map(({ order, begins }) => {
      const inbox = this.plain.copy()
      const says: string[] = []
      begins?.(inbox)
      for (const at of order) says[at] = deeds[at]!.plain(inbox, [first, second][at]!.id ?? 'nothing new')
      if (hasRound) inbox.round()
      return { inbox, says, stands: this.standsIn(inbox) }
    })
    const way = ways.find(({ says, stands }) => Bun.deepEquals([says, stands], [heard, real]))
    if (!way) {
      // the better one of the two is what the message shows
      const near = ways.find(({ says }) => Bun.deepEquals(says, heard)) ?? ways[0]!
      expect([heard, real]).toEqual([near.says, near.stands])
    }
    this.plain = way!.inbox
  }

  /** A round with emails. The mail server answers, or it does not. */
  private async mails(step: string, answers: boolean): Promise<void> {
    mailAnswers = answers
    this.told.push(`${step}the clockwork looks and sends emails${mailAnswers ? '' : ', and the mail server does not answer'}`)
    sent.length = tried.length = 0
    await this.clockwork(true).round()
    this.plain.round()
    if (mailAnswers) {
      const mails = this.shouldSay()
      expect(sent.map(read).sort(byPerson)).toEqual(mails)
    } else {
      expect(sent).toEqual([])
      await this.takeTries()
    }
    await this.compare()
  }

  /** Hours in which the mail server does not answer, with a round each time when the oldest email is tried again: some are given up. */
  private async withoutMails(step: number): Promise<void> {
    for (let wait = 5 * MINUTE, times = 4 + this.random.below(6); times > 0; times--, wait *= 2) {
      this.told.push(`${step}. ${wait / MINUTE} minutes go by`)
      w.clock.forward(wait)
      this.plain.now = this.now
      await this.mails('      ', false)
    }
  }

  /** The emails that should go out now, as a person reads them. */
  private shouldSay(): ReturnType<typeof read>[] {
    return this.plain.mails(tried).map(({ to, lines }) => ({ to, lines: lines.map(({ until, ...line }) => ({ ...line, until: until === null ? null : LONG.format(until) })).sort(byId) })).sort(byPerson)
  }

  /** Whose email was tried before the round gave up is in the tables. That each of them is due, and is tried again at the right time, is not. */
  private async takeTries(): Promise<void> {
    const rows = new Map((await noticesNow()).map((row) => [`${row.about} ${row.word} ${row.person}`, row]))
    const tried = new Set<string>()
    const due = new Map<string, PlainNotice[]>()
    // whoever has no address does not get theirs either way, and the operators may hear of it in the same round
    const noAddress = this.plain.people.filter(({ mail }) => mail === 'none').map(({ id }) => id)
    for (const person of [...noAddress, ...noAddress, ...this.plain.people.map(({ id }) => id).filter((id) => !noAddress.includes(id))]) {
      const notices = this.plain.dueOf(person)
      due.set(person, [...(due.get(person) ?? []), ...notices])
      const lost: PlainNotice[] = []
      for (const one of notices) {
        const row = rows.get(`${one.about} ${one.word} ${person}`)!
        if (row.tries === one.tries) continue
        tried.add(person)
        one.tries++
        const hasAddress = this.plain.people.find(({ id }) => id === person)!.mail !== 'none'
        one.state = !this.plain.isNeeded(one) ? 'not_needed' : !hasAddress ? 'no_address' : one.tries >= MOST_TRIES ? 'given_up' : 'waits'
        if (one.state === 'waits') one.nextAt = this.now + 5 * MINUTE * 2 ** (one.tries - 1)
        else one.endedAt = this.now
        if (one.state === 'no_address') lost.push(one)
      }
      this.plain.didNotArrive(lost)
    }
    const failed = [...tried].filter((person) => due.get(person)!.some(({ state }) => state === 'waits' || state === 'given_up')).length
    // after three in a row that fail, the others are not tried in this round
    if (failed < 3) expect([...tried].sort()).toEqual([...due].filter(([, notices]) => notices.length > 0).map(([person]) => person).sort())
  }

  /** Everything answers again, and nobody does anything any more: every request comes to its end, and each run hears of it. */
  private async end(): Promise<void> {
    w.engine.isDown = false
    this.plain.engineAnswers = true
    // four days are twelve days of work of eight hours, and two weekends more
    const [rounds, hours] = this.clocks.length > 0 ? [22, 24] : [20, 12]
    for (let at = 0; at < rounds; at++) {
      w.clock.forward(hours * HOUR)
      this.plain.now = this.now
      mailAnswers = true
      sent.length = tried.length = 0
      this.told.push(`end. ${hours} hours go by, and the clockwork looks and sends emails`)
      await this.clockwork(true).round()
      this.plain.round()
      expect(sent.map(read).sort(byPerson)).toEqual(this.shouldSay())
      await this.compare()
    }
    expect(this.plain.things.filter(({ state, runWaits }) => state === 'open' || runWaits)).toEqual([])
    expect(this.plain.notices.filter(({ state }) => state === 'waits')).toEqual([])
  }

  // ---- what is there

  private async compare(): Promise<void> {
    expect(await this.real()).toEqual(this.standsIn(this.plain))
    if (this.random.below(5) > 0) return
    for (const person of this.plain.people) {
      // who has no role in the area has no page there
      if (person.roles.length === 0) continue
      const who = { personId: person.id, who: namesOf({ ...person, email: null }) }
      const [list, count] = await w.t.store.inArea('finance', async (tx) => [await listInbox(tx, who), await countInbox(tx, who)] as const, 'test.list')
      const should = this.plain.listOf(person)
      expect([person.id, list.map(({ id }) => id).sort(), count]).toEqual([person.id, should.sort(), should.length])
    }
  }

  private standsIn(inbox: PlainInbox): Record<string, unknown> {
    const { things, notices, runs } = inbox
    return {
      things: Object.fromEntries(things.map((one) => [one.id, {
        // which of two that asked at the same moment was first
        asked: one.kind === 'approval' ? [one.role, one.standIn, one.needs, one.startedBy, one.ownAllowed, one.wantedBy, one.retries, one.neverBy] : [one.role, one.standIn, one.neverBy],
        // a question that was asked back ends with its approval, at the same moment: which of the two the clockwork finds first does not matter
        state: one.about && (one.state === 'over' || one.state === 'withdrawn') ? 'closed' : one.state,
        reason: one.about ? null : one.reason, turn: one.turn, standInHalf: one.standInHalf, end: one.end, standInAsked: one.standInAsked, yes: [...one.yes].sort(), heldUntil: one.heldUntil, usedBy: one.usedBy, runWaits: one.runWaits,
      }])),
      notices: notices.map(({ about, word, person, state, tries, nextAt }) => `${about} ${word} ${person} ${state} ${tries}${state === 'waits' ? ` ${nextAt - this.now}` : ''}`).sort(),
      events: Object.entries(runs).map(([run, { events }]) => [run, [...events].sort()]),
      // a run that is over hears nothing any more, or did just before
      heard: Object.entries(runs).filter(([, { isOver }]) => !isOver).map(([run, { heard }]) => [run, [...heard].sort()]),
    }
  }

  private async real(): Promise<Record<string, unknown>> {
    const runs = Object.keys(this.plain.runs)
    type Row = { id: string; state: string; reason: string | null; turn: Date; standInHalf: Date | null; end: Date; standInAsked: boolean; yes: string[] | null; heldUntil: Date | null; usedBy: string | null; runWaits: boolean; isBack: boolean; asked: string }
    const rows = (await w.sql`
      select id, state, ended_reason as reason, due_at as turn, remind_stand_in_at as "standInHalf", ends_at as "end", stand_in_asked_at is not null as "standInAsked", used_by as "usedBy", signal_due as "runWaits", false as "isBack",
        jsonb_build_array(role, stand_in_role, people_needed, not_by, own_allowed is not null, wanted_by, retries, array(select p.id from people p where p.id = any(a.never_by) order by p.id))::text as asked,
        array(select person_id from decisions d where d.area_id = a.area_id and d.approval_id = a.id and answer = 'yes' and turn = (select max(turn) from decisions o where o.area_id = d.area_id and o.approval_id = d.approval_id and o.person_id = d.person_id and o.answer <> 'ask_back') order by person_id) as yes,
        case when state = 'open' then counts_at end as "heldUntil"
      from approvals a where run_id in ${w.sql(runs)}
      union all
      select id, state, ended_reason, due_at, remind_stand_in_at, ends_at, stand_in_asked_at is not null, null, signal_due, about_approval is not null, jsonb_build_array(role, stand_in_role, array(select p.id from people p where p.id = any(q.never_by) order by p.id))::text, null, null from questions q where run_id in ${w.sql(runs)}`) as Row[]
    const heard = new Map(runs.map((run) => [run, [] as string[]]))
    for (const { runId, name, value } of w.engine.told) {
      const [kind, id] = name.split(':') as [string, string]
      heard.get(runId)!.push(`${id} ${kind === 'approval' ? value : (value as { state: string }).state}`)
    }
    return {
      things: Object.fromEntries(rows.map(({ id, asked, isBack, state, reason, turn, standInHalf, end, standInAsked, yes, heldUntil, usedBy, runWaits }) => [id, {
        asked: JSON.parse(asked),
        state: isBack && (state === 'over' || state === 'withdrawn') ? 'closed' : state,
        reason: isBack ? null : reason, turn: turn.getTime(), standInHalf: standInHalf?.getTime() ?? null, end: end.getTime(), standInAsked, yes: yes ?? [], heldUntil: heldUntil?.getTime() ?? null, usedBy, runWaits,
      }])),
      notices: (await noticesNow()).map(({ about, word, person, state, tries, nextAt }) => `${about} ${word} ${person} ${state ?? 'waits'} ${tries}${nextAt === null ? '' : ` ${nextAt.getTime() - this.now}`}`).sort(),
      events: await eventsNow(runs),
      heard: await this.openRuns(heard),
    }
  }

  private async openRuns(heard: Map<string, string[]>): Promise<Array<[string, string[]]>> {
    const rows = (await w.sql`select id from runs where id in ${w.sql([...heard.keys()])} and state not in ('done', 'failed', 'canceled')`) as Array<{ id: string }>
    const open = new Set(rows.map(({ id }) => id))
    return [...heard].filter(([run]) => open.has(run)).map(([run, all]) => [run, all.sort()])
  }
}

const codeOf = (result: { kind: string; problem?: { code: string } }): string => result.problem?.code ?? result.kind
const byPerson = (a: { to: string }, b: { to: string }): number => a.to.localeCompare(b.to)
/** The clockwork works on what is due in no order, so which one of two things stands first in an email does not matter. */
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : 1)

async function noticesNow(): Promise<Array<{ about: string; word: string; person: string; state: string | null; tries: number; nextAt: Date | null }>> {
  return (await w.sql`select about_id as about, kind as word, person_id as person, result as state, tries, next_at as "nextAt" from notices`) as Awaited<ReturnType<typeof noticesNow>>
}

/** What the record says of each run. */
async function eventsNow(runs: string[]): Promise<Array<[string, string[]]>> {
  const rows = (await w.sql`select run_id as run, type, details from run_events where run_id in ${w.sql(runs)}`) as Array<{ run: string; type: string; details: Record<string, unknown> }>
  const said = rows.map(({ run, type, details: d }): [string, string] => {
    const [about, what] = type.split('.') as [string, string]
    const id = about === 'approval' ? d.approvalId : d.questionId
    return [run, what === 'said' ? `said ${id} ${d.person} ${d.answer} ${d.moreNeeded}` : what === 'taken_back' ? `taken_back ${id} ${d.person} ${d.said}` : `${what} ${id}${what === 'asked' ? '' : ` ${d.result}`}`]
  })
  return runs.map((run) => [run, said.filter(([of]) => of === run).map(([, words]) => words).sort()])
}

const LONG = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })

/** What a person reads in it. */
function read({ to, text }: Mail): { to: string; lines: Array<{ id: string; word: Word | 'unreached'; until: string | null }> } {
  const blocks = text.split('\n\n').filter((block) => block.includes(LINK))
  return {
    to: to.split('@')[0]!,
    lines: blocks.map((block) => {
      const lines = block.split('\n')
      const until = lines.find((line) => line.startsWith('Until '))?.slice('Until '.length) ?? null
      return { id: lines.at(-1)!.slice(LINK.length), word: WORDS.find(([, form]) => form.test(lines[0]!))![0], until }
    }).sort(byId),
  }
}

for (let number = FIRST; number <= LAST!; number++) test(`order ${number}`, () => new Story(number).play(), 120_000)
for (let number = FIRST; number <= LAST!; number++) test(`order ${number}, while people are not always at work`, () => new Story(number, [undefined, 'working_days', 'working_hours']).play(), 120_000)
