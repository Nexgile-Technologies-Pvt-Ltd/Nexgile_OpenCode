/**
 * The inbox as `docs/agents/approvals.md` describes it, in memory and with nothing that makes it fast or safe: one thing after the other, and
 * nothing stops in the middle. `any-order.integration.ts` compares the real one with it.
 *
 * It shares no code with the real one. Where the page leaves a choice open, the sentence here says which one the Runtime has made.
 */
import { HOUR, MINUTE } from './world.ts'

export interface PlainPerson {
  id: string
  roles: string[]
  active: boolean
  /** `none`: no address is known. `refused`: the mail server does not take it. */
  mail: 'takes' | 'refused' | 'none'
}

/** An approval, or a question. */
export interface Thing {
  kind: 'approval' | 'question'
  id: string
  run: string
  key: string
  digest: string
  retries: number
  /** A role, `person:<id>`, or null when only `people` are asked. */
  role: string | null
  standIn: string | null
  people: string[]
  /** The approval that a person asked back about, and who. */
  about: { approval: string; person: string } | null
  /** How many have to say yes. */
  needs: number
  startedBy: string[]
  ownAllowed: boolean
  wantedBy: string[]
  /** It is about them, and the package says that somebody else decides. */
  neverBy: string[]
  half: number
  turn: number
  standInHalf: number | null
  end: number
  clock: Shape['clock']
  reminded: boolean
  standInAsked: boolean
  standInReminded: boolean
  state: 'open' | 'given' | 'refused' | 'over' | 'withdrawn' | 'used' | 'answered'
  reason: string | null
  /** Whoever says yes as it stands now. */
  yes: string[]
  /** What each of them said last, and when. Whoever took it back has said nothing. */
  words: Array<{ person: string; answer: 'yes' | 'no'; at: number }>
  /** Who has said something and taken it back. */
  tookBack: string[]
  /** Everybody who has to has decided, and whoever did can take it back until then. */
  heldUntil: number | null
  usedBy: string | null
  /** The run has not heard the end yet. */
  runWaits: boolean
}

export type Word = 'asked' | 'remind' | 'stand_in' | 'answered' | 'nobody' | 'nobody_else' | 'not_done'
export interface PlainNotice {
  about: string
  word: Word
  person: string
  /** What the email leads to: `about`, or the approval when somebody had asked back. */
  leadsTo: string
  state: 'waits' | 'sent' | 'not_needed' | 'refused' | 'given_up' | 'no_address'
  nextAt: number
  tries: number
  endedAt: number | null
}

export interface Shape {
  role: string
  standIn: string | null
  hours: number
  /** Which part of the time counts. Undefined: every hour. */
  clock: 'working_days' | 'working_hours' | undefined
  needs: number
  startedBy: string[]
  ownAllowed: boolean
  wantedBy: string[]
  neverBy: string[]
}
export interface PlainMail {
  to: string
  /** `unreached`: a `nobody` of which enough people can answer, and no email reaches them. */
  lines: Array<{ id: string; word: Word | 'unreached'; until: number | null }>
}

/** People work from Monday to Friday, from 9 to 17, by the clock of UTC. An hour of theirs is one of ours from its beginning to its end. */
const counts = (at: number, clock: Shape['clock']): boolean => {
  const [day, hour] = [new Date(at).getUTCDay(), new Date(at).getUTCHours()]
  return clock === undefined || (day >= 1 && day <= 5 && (clock === 'working_days' || (hour >= 9 && hour < 17)))
}
const nextHour = (at: number): number => (Math.floor(at / HOUR) + 1) * HOUR
/** Hour after hour, as somebody counts on a calendar. */
export const later = (from: number, ms: number, clock: Shape['clock']): number => {
  let [at, left] = [from, ms]
  while (left > 0) {
    const end = counts(at, clock) ? Math.min(nextHour(at), at + left) : nextHour(at)
    if (counts(at, clock)) left -= end - at
    at = end
  }
  return at
}
const between = (from: number, to: number, clock: Shape['clock']): number => {
  let [at, sum] = [from, 0]
  while (at < to) {
    const end = Math.min(nextHour(at), to)
    if (counts(at, clock)) sum += end - at
    at = end
  }
  return sum
}
/** When half of it is over. A reminder that would go out as everybody goes home comes when they are back. */
const middle = (from: number, to: number, clock: Shape['clock']): number => {
  let at = later(from, Math.floor(between(from, to, clock) / 2), clock)
  while (!counts(at, clock)) at = nextHour(at)
  return Math.min(at, Math.max(from, to))
}

/** What asks somebody to do something. */
const WAITS: Word[] = ['asked', 'remind', 'stand_in']

/** So long whoever has decided can take it back. */
export const TAKE_BACK = 5 * MINUTE
const ASKS_ANEW = {
  tookBack: 'Whoever said yes took it back before anything happened, so somebody is asked again.',
  notTheirs: 'Whoever said yes may not decide this any more, so somebody else is asked.',
}

export class PlainInbox {
  now = 0
  engineAnswers = true
  people: PlainPerson[] = []
  runs: Record<string, { isOver: boolean; events: string[]; heard: string[] }> = {}
  things: Thing[] = []
  notices: PlainNotice[] = []

  copy(): PlainInbox {
    const { now, engineAnswers, people, runs, things, notices } = this
    return Object.assign(new PlainInbox(), structuredClone({ now, engineAnswers, people, runs, things, notices }))
  }

  thing = (id: string): Thing => this.things.find((one) => one.id === id)!
  private person = (id: string): PlainPerson => this.people.find((one) => one.id === id)!

  // ---- who

  may(thing: Thing, personId: string): 'yes' | 'not_here' | 'not_asked' | 'not_yet' | 'own' | 'wanted' | 'kept_out' {
    const person = this.person(personId)
    if (!person.active) return 'not_here'
    if (person.roles.length === 0) return 'not_asked'
    if (thing.people.includes(personId)) return 'yes'
    const is = (name: string | null) => name === `person:${personId}` || (name !== null && person.roles.includes(name))
    if (!is(thing.role)) {
      if (!is(thing.standIn)) return 'not_asked'
      if (!thing.standInAsked) return 'not_yet'
    }
    if (thing.wantedBy.includes(personId)) return 'wanted'
    const isOwn = thing.startedBy.includes(personId)
    // they do not hear that something about them waits, unless they know it: they have started it, or see every case
    if (thing.neverBy.includes(personId)) return isOwn ? 'own' : person.roles.includes('operator') ? 'kept_out' : 'not_asked'
    return isOwn && !thing.ownAllowed ? 'own' : 'yes'
  }

  /** Those who can answer it now, of whom these names mean. */
  private answerers(thing: Thing, names: Array<string | null>): string[] {
    return this.people
      .filter(({ id, active, roles }) => active && roles.length > 0 && (names.some((name) => name === `person:${id}` || (name !== null && roles.includes(name))) || thing.people.includes(id)))
      .map(({ id }) => id)
      .filter((id) => this.may(thing, id) === 'yes' && !thing.yes.includes(id))
  }

  /** What stands in the list of this person. What they started stands there too, although they cannot approve it. */
  listOf({ id, roles }: PlainPerson): string[] {
    const isOneOf = (name: string | null) => name === `person:${id}` || (name !== null && roles.includes(name))
    return this.things.filter((one) => one.state === 'open' && one.heldUntil === null && !one.neverBy.includes(id) && (isOneOf(one.role) || (one.standInAsked && isOneOf(one.standIn)) || one.people.includes(id))).map((one) => one.id)
  }

  // ---- what people hear

  private tell(about: Thing, word: Word, people: string[], leadsTo = about.id): void {
    for (const person of people) {
      if (this.notices.some((one) => one.about === about.id && one.word === word && one.person === person)) continue
      this.notices.push({ about: about.id, word, person, leadsTo, state: 'waits', nextAt: this.now, tries: 0, endedAt: null })
    }
  }

  private operators = (): string[] => this.people.filter(({ active, roles }) => active && roles.includes('operator')).map(({ id }) => id)
  private tellOperators = (about: Thing, word: Word) => this.tell(about, word, this.operators())

  private askFirst(thing: Thing): void {
    const people = this.answerers(thing, [thing.role])
    this.tell(thing, 'asked', people)
    if (this.isTooFewWithoutThem(thing)) this.passOn(thing)
    else if (people.length < thing.needs) this.tellOperators(thing, 'nobody')
  }

  /** Somebody of those who are asked first is kept out, and without them they are too few: until the deadline nothing would change. */
  private isTooFewWithoutThem(thing: Thing): boolean {
    const { role, standIn, standInAsked, neverBy, needs, yes } = thing
    const isKeptOut = this.people.some(({ id, active, roles }) => active && neverBy.includes(id) && (roles.length > 0 && role === `person:${id}` || roles.includes(role!)))
    return standIn !== null && !standInAsked && isKeptOut && this.answerers(thing, [role]).length < needs - yes.length
  }

  private passOn(thing: Thing): void {
    Object.assign(thing, { turn: this.now, standInHalf: middle(this.now, thing.end, thing.clock), standInAsked: true })
    this.askStandIn(thing)
  }

  private askStandIn(thing: Thing): void {
    const [first, second] = [this.answerers(thing, [thing.role]), this.answerers(thing, [thing.standIn])]
    this.tell(thing, 'stand_in', second)
    if (second.every((id) => first.includes(id))) this.tellOperators(thing, 'nobody_else')
    else if (new Set([...first, ...second]).size < thing.needs - thing.yes.length) this.tellOperators(thing, 'nobody')
  }

  private remind(thing: Thing): void {
    const people = this.answerers(thing, [thing.role, thing.standInAsked ? thing.standIn : null])
    this.tell(thing, 'remind', people)
    if (people.length < thing.needs - thing.yes.length) this.tellOperators(thing, 'nobody')
  }

  /** People come and go while something waits. Whoever can answer it now hears it, when they have not heard of it in one way or another. */
  private tellWhoCan(thing: Thing): void {
    if (thing.state !== 'open' || thing.heldUntil !== null) return
    if (thing.people.length > 0) {
      if (thing.people.some((id) => this.isHere(id))) return
      Object.assign(thing, { people: [], role: 'operator' })
      return this.tellOperators(thing, 'asked')
    }
    const [first, all] = [this.answerers(thing, [thing.role]), this.answerers(thing, [thing.role, thing.standInAsked ? thing.standIn : null])]
    const without = (people: string[], words: Word[]) => people.filter((person) => !this.notices.some((one) => one.about === thing.id && one.person === person && words.includes(one.word)))
    for (const person of without(all, ['asked', 'stand_in', 'remind'])) this.tell(thing, first.includes(person) ? 'asked' : 'stand_in', [person])
    if (this.isTooFewWithoutThem(thing)) this.passOn(thing)
    else if (all.length < thing.needs - thing.yes.length) this.tell(thing, 'nobody', without(this.operators(), ['nobody', 'nobody_else']))
  }

  /** Whoever has no role in the area any more has left, as far as the area knows. */
  private isHere(id: string): boolean {
    const { active, roles } = this.person(id)
    return active && roles.length > 0
  }

  // ---- time

  /** What is due happens when somebody looks: the clockwork, or whoever decides. After a long time without a look, only the last thing. */
  look(thing: Thing): void {
    // nobody is reminded of what somebody asked back about something that is decided
    if (thing.state !== 'open' || (thing.about && this.thing(thing.about.approval).heldUntil !== null)) return
    if (thing.heldUntil !== null) {
      if (this.now < thing.heldUntil) return
      const no = thing.words.find(({ answer }) => answer === 'no')
      if (no) return this.finish(thing, 'refused', `${no.person} says no.`)
      // whoever has left since, or has another role now
      if (thing.yes.every((id) => this.may(thing, id) === 'yes')) return this.finish(thing, 'given', null)
      this.finish(thing, 'withdrawn', ASKS_ANEW.notTheirs)
      return this.tell(thing, 'not_done', thing.yes)
    }
    if (thing.standIn !== null && !thing.standInAsked) {
      if (this.now >= thing.turn) {
        thing.standInAsked = true
        // asked so late that less than half of their time is left: they have the whole time from now on
        if (this.now >= thing.standInHalf!) {
          thing.end = later(this.now, between(thing.turn, thing.end, thing.clock), thing.clock)
          thing.standInHalf = middle(this.now, thing.end, thing.clock)
        }
        this.askStandIn(thing)
      } else if (this.now >= thing.half && !thing.reminded) {
        thing.reminded = true
        this.remind(thing)
      }
      return
    }
    const half = thing.standInAsked ? thing.standInHalf! : thing.half
    const was = thing.standInAsked ? 'standInReminded' : 'reminded'
    if (this.now >= thing.end) this.finish(thing, 'over', 'Nobody answered in time.')
    else if (this.now >= half && !thing[was]) {
      thing[was] = true
      this.remind(thing)
    }
  }

  private finish(thing: Thing, state: Thing['state'], reason: string | null): void {
    thing.state = state
    thing.reason = reason
    thing.heldUntil = null
    thing.runWaits = (state !== 'withdrawn' || this.asksAnew(thing)) && thing.about === null
    if (thing.about === null) this.runs[thing.run]!.events.push(`${thing.kind === 'approval' ? 'decided' : 'answered'} ${thing.id} ${state}`)
    for (const back of this.things) {
      if (back.about?.approval === thing.id && back.state === 'open') Object.assign(back, { state: 'withdrawn', reason: 'The approval is closed.' })
    }
  }

  /** Nothing is done with it, and that is no answer for the run: it asks once more. */
  private asksAnew = ({ state, reason }: Thing): boolean => state === 'withdrawn' && (reason === ASKS_ANEW.tookBack || reason === ASKS_ANEW.notTheirs)

  private tellRun(thing: Thing): void {
    if (!thing.runWaits || !this.engineAnswers) return
    thing.runWaits = false
    this.runs[thing.run]!.heard.push(`${thing.id} ${thing.state === 'used' ? 'given' : thing.state}`)
  }

  /** One round of the clockwork, without the emails. */
  round(): void {
    for (const thing of [...this.things]) this.look(thing)
    for (const thing of this.things) this.tellRun(thing)
    for (const thing of this.things) this.tellWhoCan(thing)
    // what somebody was told is kept for 30 days, and while it waits
    this.notices = this.notices.filter(({ about, endedAt }) => endedAt === null || endedAt >= this.now - 30 * 24 * HOUR || this.thing(about).state === 'open')
  }

  // ---- what runs and people do. Each gives what they hear

  askApproval(asked: { run: string; key: string; digest: string; retries: number } & Shape, newId: string): string {
    const { run, key, digest, retries } = asked
    const { isOver, events } = this.runs[run]!
    const known = this.things.filter((one) => one.kind === 'approval' && one.run === run && (one.key === key || one.digest === digest)).reverse()
    const same = known.find((one) => {
      if (one.digest !== digest || this.asksAnew(one)) return false
      const ledNowhere = one.state === 'refused' || one.state === 'over' || one.state === 'withdrawn'
      if (ledNowhere && one.retries < retries) return false
      // another step joins what is open or decided. One yes is for one action, and what nobody answered may be asked again
      return one.key === key ? one.reason !== 'The request has changed.' : one.state === 'open' || one.state === 'given' || one.state === 'refused'
    })
    if (same) return `${same.state} ${same.id}`
    for (const one of known) {
      if (one.key !== key || (one.state !== 'open' && one.state !== 'given')) continue
      const wasGiven = one.state === 'given' || this.isHeldYes(one)
      this.finish(one, 'withdrawn', 'The request has changed.')
      if (wasGiven) this.tell(one, 'not_done', one.yes)
    }
    const thing = this.newThing('approval', newId, asked, asked)
    if (isOver) return `${thing.state} ${thing.id}`
    events.push(`asked ${thing.id}`)
    this.askFirst(thing)
    return `open ${thing.id}`
  }

  askQuestion(asked: { run: string; key: string } & Pick<Shape, 'role' | 'standIn' | 'hours' | 'clock' | 'neverBy'>, newId: string): string {
    const known = this.things.find((one) => one.kind === 'question' && one.run === asked.run && one.key === asked.key)
    if (known) return `${known.state} ${known.id}`
    const thing = this.newThing('question', newId, { ...asked, digest: '', retries: 0 }, { ...asked, needs: 1, startedBy: [], ownAllowed: false, wantedBy: [] })
    if (thing.state !== 'open') return `${thing.state} ${thing.id}`
    this.runs[asked.run]!.events.push(`asked ${thing.id}`)
    this.askFirst(thing)
    return `open ${thing.id}`
  }

  private newThing(kind: Thing['kind'], newId: string, { run, key, digest, retries }: Pick<Thing, 'run' | 'key' | 'digest' | 'retries'>, { hours, startedBy, ...shape }: Shape): Thing {
    // the real one had this already, and that is no new one: then the two do not agree
    const id = this.things.some((one) => one.id === newId) ? `${newId}, asked anew` : newId
    const { isOver } = this.runs[run]!
    const { clock } = shape
    const turn = later(this.now, hours * HOUR, clock)
    const end = shape.standIn === null ? turn : later(this.now, 2 * hours * HOUR, clock)
    const thing: Thing = {
      kind, id, run, key, digest, retries, ...shape, startedBy, people: [], about: null, half: middle(this.now, turn, clock), turn, standInHalf: shape.standIn === null ? null : middle(turn, end, clock), end,
      reminded: false, standInAsked: false, standInReminded: false, state: isOver ? 'withdrawn' : 'open', reason: isOver ? 'The run is over.' : null, yes: [], words: [], tookBack: [], heldUntil: null, usedBy: null, runWaits: false,
    }
    this.things.push(thing)
    return thing
  }

  private isHeldYes = ({ heldUntil, words }: Thing): boolean => heldUntil !== null && words.every(({ answer }) => answer === 'yes')

  decide(id: string, person: string, answer: 'yes' | 'no', mayTakeBack = false): string {
    const thing = this.thing(id)
    this.look(thing)
    const heard = this.decided(thing, person, answer, mayTakeBack)
    this.tellRun(thing)
    return heard
  }

  private decided(thing: Thing, person: string, answer: 'yes' | 'no', mayTakeBack: boolean): string {
    const may = this.may(thing, person)
    if (may === 'not_here' || may === 'not_asked') return may
    if (thing.state !== 'open') return 'late'
    if (may !== 'yes') return may
    const mine = thing.words.find((one) => one.person === person)
    if (mine?.answer === answer) {
      // the last of them does not want to wait: it counts now
      if (thing.heldUntil !== null && !mayTakeBack && thing.words.every(({ at }) => at <= mine.at)) this.settle(thing)
      return 'taken'
    }
    const others = thing.words.filter((one) => one !== mine)
    if (thing.heldUntil !== null && (!mine || others.some((one) => one.answer === 'no'))) return 'late'
    this.setWords(thing, [...others, { person, answer, at: this.now }])
    const more = answer === 'no' ? 0 : thing.needs - thing.yes.length
    this.runs[thing.run]!.events.push(`said ${thing.id} ${person} ${answer} ${more}`)
    thing.heldUntil = more === 0 && mayTakeBack ? this.now + TAKE_BACK : null
    if (more === 0 && !mayTakeBack) this.settle(thing)
    return 'taken'
  }

  private setWords(thing: Thing, words: Thing['words']): void {
    thing.words = words
    thing.yes = words.filter(({ answer }) => answer === 'yes').map(({ person }) => person)
  }

  private settle(thing: Thing): void {
    const no = thing.words.find(({ answer }) => answer === 'no')
    if (no) this.finish(thing, 'refused', `${no.person} says no.`)
    else this.finish(thing, 'given', null)
  }

  takeBack(id: string, person: string): string {
    const thing = this.thing(id)
    this.look(thing)
    const heard = this.takenBack(thing, person)
    this.tellRun(thing)
    return heard
  }

  private takenBack(thing: Thing, person: string): string {
    const mine = thing.words.find((one) => one.person === person)
    if (!mine) {
      const may = this.may(thing, person)
      if (may === 'not_here' || may === 'not_asked') return may
      return thing.tookBack.includes(person) ? 'taken' : 'not_said'
    }
    if (thing.state !== 'open' && thing.state !== 'given') return 'late'
    this.runs[thing.run]!.events.push(`taken_back ${thing.id} ${person} ${mine.answer}`)
    this.setWords(thing, thing.words.filter((one) => one !== mine))
    thing.tookBack.push(person)
    // the no of the other one counts in a moment all the same
    if (thing.heldUntil !== null && thing.words.some(({ answer }) => answer === 'no')) return 'taken'
    thing.heldUntil = null
    // it has no time any more in which somebody could answer, or the run knows of the yes
    if (thing.state === 'given' || this.now >= thing.end) this.finish(thing, 'withdrawn', ASKS_ANEW.tookBack)
    return 'taken'
  }

  handOver(id: string, person: string): string {
    const thing = this.thing(id)
    this.look(thing)
    const heard = this.handedOver(thing, person)
    this.tellRun(thing)
    return heard
  }

  private handedOver(thing: Thing, person: string): string {
    const may = this.may(thing, person)
    // who started it cannot decide it, and may give it away
    if (may !== 'yes' && may !== 'own' && may !== 'wanted') return may
    if (thing.state !== 'open' || thing.heldUntil !== null) return 'late'
    if (thing.standIn === null) return 'no_stand_in'
    if (thing.standInAsked) return 'taken'
    this.passOn(thing)
    return 'taken'
  }

  askBack(id: string, person: string, newId: string): string {
    const thing = this.thing(id)
    this.look(thing)
    const may = this.may(thing, person)
    let heard = 'taken'
    if (may === 'not_here' || may === 'not_asked') heard = may
    else if (thing.state !== 'open' || thing.heldUntil !== null) heard = 'late'
    else if (may !== 'yes') heard = may
    else if (this.things.filter((one) => one.about?.approval === id).length >= 20) heard = 'too_many_questions'
    else {
      const people = thing.startedBy.filter((one) => one !== person && this.isHere(one))
      const back = this.newThing('question', newId, { run: thing.run, key: `about ${thing.id}`, digest: '', retries: 0 }, { role: '', standIn: null, hours: 0, clock: thing.clock, needs: 1, startedBy: [], neverBy: [], ownAllowed: false, wantedBy: [] })
      Object.assign(back, { about: { approval: thing.id, person }, people, role: people.length > 0 ? null : 'operator', state: 'open', reason: null, half: middle(this.now, thing.end, thing.clock), turn: thing.end, end: thing.end })
      this.askFirst(back)
    }
    this.tellRun(thing)
    return heard
  }

  answer(id: string, person: string, fits: boolean): string {
    const thing = this.thing(id)
    this.look(thing)
    const may = this.may(thing, person)
    let heard = 'taken'
    if (may !== 'yes') heard = may
    else if (thing.state !== 'open') heard = 'late'
    else if (!fits) heard = 'answer_refused'
    else {
      this.finish(thing, 'answered', null)
      if (thing.about) this.tell(thing, 'answered', [thing.about.person], thing.about.approval)
    }
    this.tellRun(thing)
    return heard
  }

  /** The Runtime ends a question that nobody can answer any more. */
  endQuestion(id: string): string {
    const thing = this.thing(id)
    if (thing.state === 'open') this.finish(thing, 'over', 'Nobody can answer it.')
    this.tellRun(thing)
    return 'ended'
  }

  use(id: string, run: string, key: string, digest: string): string {
    const thing = this.thing(id)
    if (thing.run !== run) return 'not_found'
    if (thing.digest !== digest) return 'changed'
    this.look(thing)
    if (thing.state === 'used') return thing.usedBy === key ? 'ok' : 'used_before'
    if (thing.state === 'given') {
      Object.assign(thing, { state: 'used', usedBy: key, reason: null })
      return 'ok'
    }
    if (this.asksAnew(thing)) return 'again'
    return { open: 'open', refused: 'said_no', over: 'nobody_answered', withdrawn: 'withdrawn', answered: '' }[thing.state]
  }

  giveBack(id: string, run: string, key: string): string {
    const thing = this.thing(id)
    const isInTheWay = this.things.some((one) => one !== thing && one.kind === 'approval' && one.run === run && one.digest === thing.digest && (one.state === 'open' || one.state === 'given'))
    if (thing.state === 'used' && thing.run === run && thing.usedBy === key && !this.runs[run]!.isOver && !isInTheWay) Object.assign(thing, { state: 'given', usedBy: null })
    return 'given back'
  }

  notDone(id: string, run: string, key: string, byAnother: boolean): string {
    const thing = this.thing(id)
    if (thing.state === 'given' && thing.run === run && thing.key === key) {
      thing.reason = byAnother ? 'There is no room.' : 'Nothing was done. There is no room.'
      if (!byAnother) this.tell(thing, 'not_done', thing.yes)
    }
    return 'noted'
  }

  endRun(run: string): string {
    this.runs[run]!.isOver = true
    for (const thing of this.things.filter((one) => one.run === run)) {
      if (thing.state === 'given') {
        const { reason } = thing
        this.finish(thing, 'withdrawn', reason ?? 'The run was stopped.')
        if (reason === null) this.tell(thing, 'not_done', thing.yes)
      } else if (thing.state === 'open') {
        const wasYes = this.isHeldYes(thing)
        this.finish(thing, 'withdrawn', 'The run was stopped.')
        if (wasYes) this.tell(thing, 'not_done', thing.yes)
      }
    }
    return 'ended'
  }

  // ---- emails

  /** Whether the person can still do something about it. */
  isNeeded({ word, person, leadsTo }: PlainNotice): boolean {
    const [thing, { active, roles }] = [this.thing(leadsTo), this.person(person)]
    if (!active) return false
    // they think that it was done
    if (word === 'not_done') return thing.state !== 'used' && roles.length > 0
    if (thing.state !== 'open') return false
    return word === 'nobody' || word === 'nobody_else' ? roles.includes('operator') : this.may(thing, person) === 'yes' && !thing.yes.includes(person)
  }

  /** It was decided a moment ago, and whoever did can take it back: so nobody knows yet whether these have to do something about it. */
  private canComeBack({ word, leadsTo }: PlainNotice): boolean {
    const { about, ...thing } = this.thing(leadsTo)
    // what somebody asked back about it is over with it
    const { heldUntil } = about ? this.thing(about.approval) : thing
    return word !== 'not_done' && heldUntil !== null && heldUntil > this.now
  }

  dueOf(person: string): PlainNotice[] {
    const mine = this.notices.filter((one) => one.person === person)
    // one email in ten minutes
    if (mine.some(({ state, endedAt }) => state === 'sent' && endedAt! > this.now - 10 * MINUTE)) return []
    return mine.filter((one) => one.state === 'waits' && one.nextAt <= this.now && !this.canComeBack(one))
  }

  /** The newest word of the Runtime about this thing has not reached them: nobody takes their email. What still waits to go out can. */
  private isUnreached(thing: Thing, person: string): boolean {
    const told = this.notices.filter((one) => one.about === thing.id && one.person === person && WAITS.includes(one.word) && one.state !== 'not_needed')
    const newest = told.reduce<PlainNotice | undefined>((last, one) => (last && (last.endedAt ?? Infinity) >= (one.endedAt ?? Infinity) ? last : one), undefined)
    return newest !== undefined && ['refused', 'no_address', 'given_up'].includes(newest.state)
  }

  /** Enough people can answer it, and too few of them know of it. */
  private isTooFewReached(thing: Thing): boolean {
    const [people, needed] = [this.answerers(thing, [thing.role, thing.standInAsked ? thing.standIn : null]), thing.needs - thing.yes.length]
    return people.length >= needed && people.filter((id) => !this.isUnreached(thing, id)).length < needed
  }

  /** These did not arrive. When too few others know of it, the operators hear it at once. */
  didNotArrive(notices: PlainNotice[]): void {
    for (const { word, about } of notices) {
      const thing = this.thing(about)
      if (WAITS.includes(word) && thing.state === 'open' && this.isTooFewReached(thing)) this.tellOperators(thing, 'nobody')
    }
  }

  /**
   * What a mail server gets that answers. `order`: who was tried, one after the other. It matters when an email that does not arrive is something that somebody
   * else has to hear: they read it in the same email, or, when they have just got one, in the next.
   */
  mails(order: string[]): PlainMail[] {
    const mails: PlainMail[] = []
    for (const to of [...order, ...this.people.map(({ id }) => id)]) {
      const { mail } = this.person(to)
      const due = this.dueOf(to)
      const needed = due.filter((one) => this.isNeeded(one))
      for (const one of due) {
        one.tries++
        one.endedAt = this.now
        one.state = !needed.includes(one) ? 'not_needed' : mail === 'none' ? 'no_address' : mail === 'refused' ? 'refused' : 'sent'
      }
      if (mail !== 'takes') this.didNotArrive(needed)
      if (needed.length === 0 || mail !== 'takes') continue
      const lines = new Map<string, PlainMail['lines'][number]>()
      // the last word about a thing
      for (const { leadsTo, word } of needed) {
        const { standInAsked, turn, end } = this.thing(leadsTo)
        const until = word === 'not_done' ? null : standInAsked || word === 'nobody' || word === 'nobody_else' ? end : turn
        lines.set(leadsTo, { id: leadsTo, word: word === 'nobody' && this.isTooFewReached(this.thing(leadsTo)) ? 'unreached' : word, until })
      }
      mails.push({ to, lines: [...lines.values()] })
    }
    return mails
  }
}
