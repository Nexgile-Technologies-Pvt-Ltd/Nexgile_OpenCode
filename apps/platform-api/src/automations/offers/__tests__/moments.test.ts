/**
 * SWI-1: thirty made-up courses of a project, each from its first day: what happens in it, who opens the home when, what they answer, and what
 * must stand on their page each time. The course plays the parts of the database (`store.ts`) with the same rules (`moments.ts`); what
 * the rules read from real rows is tested by `offers.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { AUTOMATION_OFFERS, OFFER_FIRST_MESSAGES, type AutomationOfferAnswer, type AutomationOfferId, type OfferCause } from '@nexgile/platform-client'
import { runsOfEdits, perMonth } from '../facts.ts'
import { causeOf, dueOffers, MOMENT_DAYS, NO_ANSWER, quietUntil, shownTo, type Happened, type LineStand, type OfferState, type View } from '../moments.ts'
import { tokensOf } from '../price.ts'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const START = Date.UTC(2026, 8, 7, 8)

type Seen = Array<`${AutomationOfferId}:${OfferCause['kind']}`>

/** A project of an organisation, and the people who open it. */
class Course {
  now = START
  states: Record<AutomationOfferId, OfferState> = { compare: NO_ANSWER, design: NO_ANSWER, sort: NO_ANSWER }
  lines: Record<AutomationOfferId, LineStand> = { compare: { ...OFF }, design: { ...OFF }, sort: { ...OFF } }
  happened: Happened = { merge: null, requirement: null, feedback: { count: 0, themed: 0, at: null }, isConnected: false }

  constructor(readonly people: Map<string, { views: Map<Course, View>; lastOfferedAt: Date | null }> = new Map()) {}

  after(ms: number): this {
    this.now += ms
    return this
  }
  connects(): this {
    this.happened.isConnected = true
    return this
  }
  merges(documents = 2): this {
    if (documents > 0 && !this.lines.compare.isOn) this.happened.merge = { at: new Date(this.now), repositoryId: 'r', repository: 'acme/shop', commit: 'c', before: 'b', deliveryId: 'd', documents }
    return this
  }
  requirement(title = 'Refunds', hasDesign = true): this {
    if (hasDesign) this.happened.requirement = { at: new Date(this.now), documentId: 'doc', title }
    return this
  }
  messages(n: number, themed = 0): this {
    const f = this.happened.feedback
    this.happened.feedback = { count: f.count + n, themed: f.themed + themed, at: new Date(this.now) }
    return this
  }
  switches(offer: AutomationOfferId, isOn: boolean): this {
    this.lines[offer] = { ...this.lines[offer], isOn, isThere: true, wasSwitched: true }
    return this
  }
  stops(offer: AutomationOfferId | 'all', canRun = false): this {
    for (const o of offer === 'all' ? AUTOMATION_OFFERS : [offer]) this.lines[o] = { ...this.lines[o], canRun }
    return this
  }
  answers(offer: AutomationOfferId, answer: AutomationOfferAnswer): this {
    this.states[offer] = { ...this.states[offer], number: this.states[offer].number + 1, answer, answeredAt: new Date(this.now), quietUntil: answer === 'not_now' ? quietUntil(this.now) : null }
    if (answer === 'yes') this.switches(offer, true)
    return this
  }
  tries(offer: AutomationOfferId): this {
    this.states[offer] = { ...this.states[offer], isTried: true }
    this.lines[offer] = { ...this.lines[offer], isThere: true }
    return this
  }
  /** What stands on the home that the person opens. */
  sees(who: string): Seen {
    const person = this.people.get(who) ?? { views: new Map<Course, View>(), lastOfferedAt: null }
    this.people.set(who, person)
    const mine = person.views.get(this) ?? { since: new Date(this.now), shown: {}, lastOfferedAt: null }
    const { show, isNew } = shownTo({ ...mine, lastOfferedAt: person.lastOfferedAt }, dueOffers(this.states, this.lines, this.happened, this.now), this.now)
    person.views.set(this, isNew ? { ...mine, shown: { ...mine.shown, [isNew.offer]: isNew.number } } : mine)
    if (isNew) person.lastOfferedAt = new Date(this.now)
    return show.map((d) => `${d.offer}:${d.cause.kind}` as const)
  }
  /** The person has been in the project for long enough. */
  knows(...who: string[]): this {
    for (const w of who) this.sees(w)
    return this.after(HOUR)
  }
}
const OFF: LineStand = { canRun: true, isOn: false, isThere: false, wasSwitched: false }

const COURSES: Record<string, (c: Course) => void> = {
  'nothing happens: nothing is offered, on any day': (c) => {
    c.knows('Olivia')
    for (let d = 0; d < 40; d++) expect(c.after(DAY).sees('Olivia')).toEqual([])
  },
  'the first ten minutes are quiet, also when everything happened before': (c) => {
    c.connects().merges().requirement().messages(9).after(DAY)
    expect(c.sees('Olivia')).toEqual([])
    expect(c.after(9 * MIN + 59_999).sees('Olivia')).toEqual([])
    expect(c.after(1).sees('Olivia')).toHaveLength(1)
  },
  'a repository is connected: its question comes, and stays until somebody answers': (c) => {
    c.knows('Olivia').connects()
    for (let d = 0; d < 20; d++) expect(c.after(DAY).sees('Olivia')).toEqual(['compare:connected'])
  },
  'a merge of files that a page names, when nobody was asked before': (c) => {
    c.knows('Eddie').merges()
    expect(c.after(HOUR).sees('Eddie')).toEqual(['compare:merge'])
  },
  'a merge that touches no page is no moment': (c) => {
    c.knows('Eddie').merges(0)
    expect(c.after(HOUR).sees('Eddie')).toEqual([])
  },
  'connected, then merged: it is one question, and it names the merge': (c) => {
    c.knows('Olivia').connects()
    expect(c.sees('Olivia')).toEqual(['compare:connected'])
    expect(c.after(2 * HOUR).merges().sees('Olivia')).toEqual(['compare:merge'])
  },
  'a requirement with a design is changed for the first time': (c) => {
    c.knows('Eddie').requirement()
    expect(c.sees('Eddie')).toEqual(['design:requirement'])
  },
  'a requirement without a design is changed': (c) => {
    c.knows('Eddie').requirement('Refunds', false)
    expect(c.after(DAY).sees('Eddie')).toEqual([])
  },
  'the first and the second message are no moment, the third is': (c) => {
    c.knows('Eddie').messages(1)
    expect(c.sees('Eddie')).toEqual([])
    expect(c.after(DAY).messages(1).sees('Eddie')).toEqual([])
    expect(c.after(DAY).messages(1).sees('Eddie')).toEqual(['sort:feedback'])
  },
  'somebody sorts by hand already': (c) => {
    c.knows('Eddie').messages(12, 1)
    expect(c.after(DAY).sees('Eddie')).toEqual([])
  },
  'all three on one day: one a day, the newest moment first, and the earlier ones stay': (c) => {
    c.knows('Eddie').messages(3).after(MIN).merges().after(MIN).requirement()
    expect(c.after(MIN).sees('Eddie')).toEqual(['design:requirement'])
    expect(c.after(23 * HOUR).sees('Eddie')).toEqual(['design:requirement'])
    expect(c.after(HOUR).sees('Eddie')).toEqual(['compare:merge', 'design:requirement'])
    expect(c.after(DAY - 1).sees('Eddie')).toEqual(['compare:merge', 'design:requirement'])
    expect(c.after(1).sees('Eddie')).toEqual(['compare:merge', 'design:requirement', 'sort:feedback'])
  },
  'an answer does not make room for a second one on the same day': (c) => {
    c.knows('Eddie').messages(3).after(MIN).requirement()
    expect(c.sees('Eddie')).toEqual(['design:requirement'])
    expect(c.answers('design', 'yes').sees('Eddie')).toEqual([])
    expect(c.after(23 * HOUR).sees('Eddie')).toEqual([])
    expect(c.after(HOUR).sees('Eddie')).toEqual(['sort:feedback'])
  },
  'Yes: it is never offered again, also when somebody switches it off later': (c) => {
    c.knows('Eddie').messages(3)
    expect(c.sees('Eddie')).toEqual(['sort:feedback'])
    c.answers('sort', 'yes').after(DAY).switches('sort', false).messages(20)
    for (let d = 0; d < 40; d++) expect(c.after(DAY).sees('Eddie')).toEqual([])
  },
  'Not now: two weeks of quiet, then it is there again': (c) => {
    c.knows('Eddie').messages(3)
    expect(c.sees('Eddie')).toEqual(['sort:feedback'])
    c.answers('sort', 'not_now').messages(5)
    expect(c.sees('Eddie')).toEqual([])
    expect(c.after(14 * DAY - 1).sees('Eddie')).toEqual([])
    expect(c.after(1).sees('Eddie')).toEqual(['sort:feedback'])
  },
  'Not now, and nothing new in the two weeks: it is asked once more and says why': (c) => {
    c.knows('Eddie').requirement()
    expect(c.sees('Eddie')).toEqual(['design:requirement'])
    c.answers('design', 'not_now')
    expect(c.after(14 * DAY).sees('Eddie')).toEqual(['design:again'])
  },
  'Not now, and new changes after it: it names the newest': (c) => {
    c.knows('Eddie').requirement('Refunds')
    expect(c.sees('Eddie')).toEqual(['design:requirement'])
    c.answers('design', 'not_now').after(10 * DAY).requirement('Gift cards').after(4 * DAY)
    expect(c.sees('Eddie')).toEqual(['design:requirement'])
    expect(causeOf('design', c.happened, c.now)).toMatchObject({ title: 'Gift cards' })
  },
  'Not now twice: two weeks each time': (c) => {
    c.knows('Eddie').messages(4)
    for (let i = 0; i < 2; i++) {
      expect(c.sees('Eddie')).toEqual(['sort:feedback'])
      expect(c.answers('sort', 'not_now').after(13 * DAY).sees('Eddie')).toEqual([])
      c.after(DAY)
    }
    expect(c.sees('Eddie')).toEqual(['sort:feedback'])
  },
  'Never here: for ever, whatever happens': (c) => {
    c.knows('Eddie').merges()
    expect(c.sees('Eddie')).toEqual(['compare:merge'])
    c.answers('compare', 'never')
    for (let d = 0; d < 400; d += 5) expect(c.after(5 * DAY).merges(9).connects().sees('Eddie')).toEqual([])
  },
  'one answer is for everybody, also for who comes later': (c) => {
    c.knows('Eddie', 'Olivia').messages(3)
    expect(c.sees('Eddie')).toEqual(['sort:feedback'])
    expect(c.sees('Olivia')).toEqual(['sort:feedback'])
    c.answers('sort', 'never')
    expect(c.sees('Olivia')).toEqual([])
    c.knows('Adam')
    expect(c.after(2 * DAY).sees('Adam')).toEqual([])
  },
  'each person has a day of their own': (c) => {
    c.knows('Eddie').messages(3).after(MIN).requirement()
    expect(c.sees('Eddie')).toEqual(['design:requirement'])
    c.after(HOUR).knows('Olivia')
    expect(c.sees('Olivia')).toEqual(['design:requirement'])
    expect(c.after(23 * HOUR).sees('Eddie')).toEqual(['design:requirement', 'sort:feedback'])
    expect(c.sees('Olivia')).toEqual(['design:requirement'])
  },
  'two projects: one new offer a day in both together': (c) => {
    const other = new Course(c.people)
    c.knows('Olivia')
    other.knows('Olivia')
    c.messages(3)
    other.messages(3)
    expect(c.sees('Olivia')).toEqual(['sort:feedback'])
    other.now = c.now
    expect(other.after(HOUR).sees('Olivia')).toEqual([])
    expect(other.after(23 * HOUR).sees('Olivia')).toEqual(['sort:feedback'])
    // the first one stands where it stood
    expect(c.after(DAY).sees('Olivia')).toEqual(['sort:feedback'])
  },
  'a repository that belongs to two projects: each is asked for itself': (c) => {
    const other = new Course()
    for (const p of [c, other]) p.knows('Eddie').merges()
    expect([c.sees('Eddie'), other.sees('Eddie')]).toEqual([['compare:merge'], ['compare:merge']])
    c.answers('compare', 'never')
    expect([c.sees('Eddie'), other.sees('Eddie')]).toEqual([[], ['compare:merge']])
  },
  'somebody switches it on by hand while it is on the page': (c) => {
    c.knows('Eddie').messages(3)
    expect(c.sees('Eddie')).toEqual(['sort:feedback'])
    expect(c.switches('sort', true).sees('Eddie')).toEqual([])
    // and off again: they know it now
    expect(c.after(30 * DAY).switches('sort', false).sees('Eddie')).toEqual([])
  },
  'an automation that somebody made and never switched on is known too': (c) => {
    c.lines.design = { ...OFF, isThere: true }
    c.knows('Eddie').requirement()
    expect(c.after(DAY).sees('Eddie')).toEqual([])
  },
  'Try it once first leaves the offer where it is, and Yes after it works': (c) => {
    c.knows('Eddie').messages(3)
    expect(c.sees('Eddie')).toEqual(['sort:feedback'])
    expect(c.tries('sort').sees('Eddie')).toEqual(['sort:feedback'])
    expect(c.answers('sort', 'yes').after(20 * DAY).sees('Eddie')).toEqual([])
  },
  'the organisation paused all automations: nothing, and after Resume what still counts': (c) => {
    c.knows('Eddie').messages(3).stops('all')
    expect(c.after(DAY).sees('Eddie')).toEqual([])
    expect(c.stops('all', true).sees('Eddie')).toEqual(['sort:feedback'])
  },
  'one of them is switched off by the platform: only that one stays away': (c) => {
    c.knows('Eddie').messages(3).after(MIN).requirement().stops('design')
    expect(c.after(HOUR).sees('Eddie')).toEqual(['sort:feedback'])
  },
  'a moment that nobody saw is over after two weeks': (c) => {
    c.requirement().merges().knows('Eddie')
    expect(c.after(MOMENT_DAYS * DAY).sees('Eddie')).toEqual([])
    expect(c.requirement().sees('Eddie')).toEqual(['design:requirement'])
  },
  'messages wait: thirty of them after a month without a visit are still a reason': (c) => {
    c.messages(30).after(30 * DAY).knows('Eddie')
    expect(c.after(DAY).sees('Eddie')).toEqual(['sort:feedback'])
  },
  'a whole first month of a busy project: never more than one new offer a day, three in all': (c) => {
    c.knows('Eddie').connects()
    const news: string[] = []
    let before: string[] = []
    for (let hour = 0; hour < 30 * 24; hour++) {
      if (hour % 7 === 0) c.merges()
      if (hour % 5 === 0) c.requirement(`Change ${hour}`)
      if (hour % 11 === 0) c.messages(1)
      const seen = c.after(HOUR).sees('Eddie').map((s) => s.split(':')[0]!)
      const added = seen.filter((s) => !before.includes(s))
      expect(added.length).toBeLessThanOrEqual(1)
      if (added.length > 0) news.push(`${Math.floor(hour / 24)}`)
      before = seen
    }
    expect(news).toHaveLength(3)
    expect(new Set(news).size).toBe(3)
  },
}

describe('thirty courses of a project', () => {
  test('there are thirty', () => expect(Object.keys(COURSES)).toHaveLength(30))
  for (const [name, course] of Object.entries(COURSES)) test(name, () => course(new Course()))
})

describe('what a month costs', () => {
  test('edits of a page are one run after ten quiet minutes, and one an hour at the most', () => {
    const t = (...minutes: number[]) => minutes.map((m) => m * MIN)
    const runs = (...minutes: number[]) => runsOfEdits(t(...minutes), 10 * MIN, HOUR).map((r) => r / MIN)
    expect(runs()).toEqual([])
    expect(runs(0)).toEqual([10])
    // somebody writes for half an hour
    expect(runs(0, 5, 9, 15, 24, 30)).toEqual([40])
    // twenty minutes later once more: it waits until the hour is over
    expect(runs(0, 30)).toEqual([10, 70])
    // three edits inside the wait are the one run that waits
    expect(runs(0, 30, 45, 58)).toEqual([10, 70])
    // an edit just before the hour is over needs its quiet minutes
    expect(runs(0, 65)).toEqual([10, 75])
    expect(runs(0, 600, 1200)).toEqual([10, 610, 1210])
  })

  test('less than a week says nothing about a month', () => {
    const now = START
    const at = (n: number) => Array.from({ length: n }, (_, i) => now - i * HOUR)
    expect(perMonth({ at: at(5), since: now - 6 * DAY }, now)).toBeNull()
    expect(perMonth({ at: at(7), since: now - 7 * DAY }, now)).toBe(30)
    expect(perMonth({ at: at(28), since: now - 28 * DAY }, now)).toBe(30)
    expect(perMonth({ at: [], since: now - 28 * DAY }, now)).toBe(0)
    // nobody counts days that were not looked at
    expect(perMonth({ at: at(28), since: now - 90 * DAY }, now)).toBe(30)
  })

  test('more pages cost more, the first one is in the run', () => {
    expect(tokensOf('compare', 0)).toBe(tokensOf('compare', 1))
    expect(tokensOf('compare', 5)).toBeGreaterThan(tokensOf('compare', 2))
    expect(tokensOf('sort', 9)).toBe(tokensOf('sort', 1))
    expect(OFFER_FIRST_MESSAGES).toBe(10)
  })
})
