/** The pairs that somebody has before them while they look at doubtful ones (ONE-4), with a service in memory: fetched ahead, stored in the background, and nothing lost when something goes wrong. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { MAP_MATCH_LIMITS, type MapMatchAnswered, type MapMatchLook, type MapMatchLooked } from '@nexgile/platform-client'
import { type LookCalls, LookingDesk, OLD_MS, type Said, textOf, TOO_SOON_MS } from '../looking'

type Pair = MapMatchLooked
const pairOf = (no: number, over: Partial<Pair> = {}): Pair => ({
  from: [`s${no}`], to: [`c${no}`], result: 'look', sure: 0.8, isOneOfSeveral: false, later: false, before: null, gone: null, fields: [],
  outcomes: { name: 'within', kind: 'none', address: 'same', phone: 'same', mail: 'none', born: 'none', number: 'none' }, ...over,
})
/** What the service refuses with. */
const refused = (status: number, details: Record<string, unknown> = {}, more: object = {}) => Object.assign(new Error('refused'), { status, details, ...more })

/** The service: pairs, what was said, and how long it takes until a test lets it answer. */
class Service implements LookCalls {
  said = new Map<string, { id: string; answer: 'same' | 'other' }>()
  putOff = new Set<string>()
  asked: string[] = []
  has: string[][] = []
  /** What the page said of the pairs that wait, with each answer. */
  waits: string[][] = []
  fails: unknown = null
  /** After so many answers the service has learned. */
  teachesAt = Infinity
  why: MapMatchLook['why'] = null
  private gate: Promise<void> | null = null
  constructor(public pairs: Pair[]) {}
  /** Nothing is answered until the function that comes back is called. */
  holds(): () => void {
    let go!: () => void
    this.gate = new Promise((done) => { go = () => { this.gate = null; done() } })
    return go
  }
  private async answers(what: string): Promise<void> {
    this.asked.push(what)
    await this.gate
    if (this.fails) throw this.fails
  }
  async look({ has, later }: Parameters<LookCalls['look']>[0]): Promise<MapMatchLook> {
    await this.answers(later ? 'look later' : 'look')
    this.has.push(has.map(textOf))
    const open = this.pairs.filter((pair) => !this.said.has(textOf(pair)) || pair.before !== null)
    const isPutOff = (pair: Pair) => this.putOff.has(textOf(pair))
    const counts = { left: open.filter((pair) => pair.result === 'look' && !isPutOff(pair)).length, later: open.filter(isPutOff).length }
    if (this.why) return { pairs: [], ...counts, why: this.why }
    const wanted = open.filter((pair) => !has.some((one) => textOf(one) === textOf(pair)) && (later || !isPutOff(pair))).map((pair) => ({ ...pair, later: isPutOff(pair) }))
    return { pairs: wanted.toSorted((a, b) => Number(b.later) - Number(a.later)).slice(0, MAP_MATCH_LIMITS.looks), ...counts, why: null }
  }
  async answer({ from, to, answer, instead, waits }: Parameters<LookCalls['answer']>[0]): Promise<MapMatchAnswered> {
    const key = textOf({ from, to })
    this.waits.push(waits.map(({ from: [one] }) => one!))
    await this.answers(`${from[0]} ${answer}${instead ? ` instead of ${instead}` : ''}`)
    const before = this.said.get(key)
    if (before && before.id !== instead && answer !== 'later') throw refused(409, { reason: 'answered', answer: before.answer, by: 'Adam Admin', at: '2027-01-01T10:00:00.000Z', id: before.id })
    if (!this.pairs.some((pair) => textOf(pair) === key)) throw refused(409, { reason: 'gone' })
    if (answer === 'later') this.putOff.add(key)
    else { this.said.set(key, { id: `answer ${from[0]} ${this.asked.length}`, answer }); this.putOff.delete(key) }
    return this.now(answer === 'later' ? null : this.said.get(key)!.id, this.said.size === this.teachesAt)
  }
  async back(id: string): Promise<MapMatchAnswered> {
    await this.answers(`back ${id}`)
    for (const [key, one] of this.said) if (one.id === id) this.said.delete(key)
    return this.now(null)
  }
  private now = (id: string | null, taught = false): MapMatchAnswered => ({ id, taught, same: 0, look: 0, none: 0, answers: { said: this.said.size, until: 20, taughtAt: null, sure: 0, sureRight: 0 } })
}

let clock = 1_000
let refusals = 0
let numbers: MapMatchAnswered[] = []
const settle = async () => { for (let turn = 0; turn < 60; turn++) await Promise.resolve() }
async function opened(service: Service, withLater = false): Promise<LookingDesk> {
  const desk = new LookingDesk(service, { answered: (now) => numbers.push(now), refused: () => { refusals += 1 } }, () => clock)
  desk.start(withLater)
  await settle()
  return desk
}
/** A person who has read the pair, and presses. */
function says(desk: LookingDesk, said: Said): boolean { clock += 1_000; return desk.decide(said) }
const shown = (desk: LookingDesk) => desk.getSnapshot().pair?.from[0] ?? null
const many = (count: number, over: Partial<Pair> = {}) => Array.from({ length: count }, (_, no) => pairOf(no + 1, over))
beforeEach(() => { clock = 1_000; refusals = 0; numbers = [] })

describe('the next pair', () => {
  test('stands there at the press, without waiting for the service, and more are fetched before the last one is gone', async () => {
    const service = new Service(many(96))
    const desk = await opened(service)
    expect([shown(desk), desk.getSnapshot().number, desk.getSnapshot().total]).toEqual(['s1', 1, 96])
    const go = service.holds()
    for (let no = 2; no <= 6; no++) { says(desk, 'same'); expect([shown(desk), desk.getSnapshot().number, desk.getSnapshot().total]).toEqual([`s${no}`, no, 96]) }
    go()
    await settle()
    expect(service.said.size).toBe(5)
    expect(service.asked.filter((what) => what === 'look')).toHaveLength(2)
    // the pairs that are there are not read once more
    expect(service.has[1]).toEqual(many(96).slice(5, 10).map(textOf))
    for (let no = 6; no <= 96; no++) { expect([shown(desk), desk.getSnapshot().number, desk.getSnapshot().total]).toEqual([`s${no}`, no, 96]); says(desk, no % 3 === 0 ? 'other' : 'same'); await settle() }
    expect(desk.getSnapshot()).toMatchObject({ pair: null, isReading: false, total: 96, unsent: 0 })
    expect(service.said.size).toBe(96)
    // ten at once, never one by one
    expect(service.asked.filter((what) => what === 'look').length).toBeLessThan(25)
  })

  test('a second press that comes too soon decides nothing', async () => {
    const service = new Service(many(5))
    const desk = await opened(service)
    expect(says(desk, 'same')).toBe(true)
    clock += TOO_SOON_MS - 1
    expect(desk.decide('same')).toBe(false)
    expect(shown(desk)).toBe('s2')
    clock += 1
    expect(desk.decide('same')).toBe(true)
    await settle()
    expect([...service.said.keys()]).toEqual(many(2).map(textOf))
  })

  test('on a slow machine the second press of a double one is heard late, and decides nothing either', async () => {
    const service = new Service(many(5))
    const desk = await opened(service)
    expect(says(desk, 'same')).toBe(true)
    clock += 4 * TOO_SOON_MS
    expect(desk.decide('same', 4 * TOO_SOON_MS - 120)).toBe(false)
    expect(shown(desk)).toBe('s2')
    expect(desk.decide('same', 20)).toBe(true)
  })

  test('one of which the program is sure does not count among those to look at', async () => {
    const service = new Service([pairOf(1), pairOf(2), pairOf(3, { result: 'same' }), pairOf(4)])
    const desk = await opened(service)
    const seen: unknown[] = []
    for (let no = 0; no < 4; no++) { const { number, total } = desk.getSnapshot(); seen.push([shown(desk), number, total]); says(desk, 'same'); await settle() }
    expect(seen).toEqual([['s1', 1, 3], ['s2', 2, 3], ['s3', 3, 3], ['s4', 3, 3]])
  })

  test('is read again when it has waited for minutes, and when the page comes back', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    clock += OLD_MS + 1
    expect(desk.decide('same')).toBe(true)
    expect(desk.getSnapshot()).toMatchObject({ pair: null, isReading: true })
    await settle()
    expect(shown(desk)).toBe('s2')
    clock += OLD_MS + 1
    desk.refresh()
    expect(desk.getSnapshot().isReading).toBe(true)
    await settle()
    expect(shown(desk)).toBe('s2')
    // after a minute the pair stays, and what is behind it is read again
    clock += 60_000
    desk.refresh()
    expect(shown(desk)).toBe('s2')
    await settle()
    expect(service.has.at(-1)).toEqual([textOf(pairOf(2))])
  })

  test('a record that is gone is passed, asked about nowhere, and never comes again', async () => {
    const service = new Service([pairOf(1, { gone: 'to' }), ...many(30).slice(1)])
    const desk = await opened(service)
    says(desk, 'same')
    await settle()
    expect([shown(desk), service.asked]).toEqual(['s2', ['look']])
    for (let no = 2; no < 9; no++) { says(desk, 'same'); await settle() }
    expect(service.has.at(-1)).toContain(textOf(pairOf(1)))
    expect([desk.getSnapshot().number, desk.getSnapshot().total]).toEqual([9, 30])
  })

  test('nothing to look at is said at once, and a source that is away with its reason; then somebody can try again', async () => {
    expect((await opened(new Service([]))).getSnapshot()).toMatchObject({ pair: null, isReading: false, total: 0 })
    const service = new Service(many(3))
    service.why = { reason: 'away', details: { list: 'Customer' } }
    const desk = await opened(service)
    expect(desk.getSnapshot()).toMatchObject({ pair: null, isReading: false, why: { reason: 'away' }, total: 3 })
    service.why = null
    desk.again()
    expect(desk.getSnapshot()).toMatchObject({ isReading: true, why: null })
    await settle()
    expect(shown(desk)).toBe('s1')
  })
})

describe('an answer', () => {
  test('that does not arrive is kept and sent again, in the order in which it was given', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    service.fails = new Error('no line')
    says(desk, 'same'); says(desk, 'other')
    await settle()
    expect(desk.getSnapshot()).toMatchObject({ failure: service.fails, unsent: 2 })
    expect([shown(desk), service.said.size]).toEqual(['s3', 0])
    service.fails = null
    desk.again()
    await settle()
    expect(desk.getSnapshot()).toMatchObject({ failure: null, unsent: 0 })
    expect([...service.said.values()].map(({ answer }) => answer)).toEqual(['same', 'other'])
    expect(numbers).toHaveLength(2)
  })

  test('that comes faster than the service allows waits by itself and is not asked for by each press', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    service.fails = refused(429, {}, { retryAfterSeconds: 1 })
    says(desk, 'same')
    await settle()
    const asked = service.asked.length
    says(desk, 'same'); says(desk, 'same')
    await settle()
    expect([service.asked.length, desk.getSnapshot().unsent]).toEqual([asked, 3])
    service.fails = null
    await Bun.sleep(1_050)
    await settle()
    expect([service.said.size, desk.getSnapshot().failure]).toEqual([3, null])
  })

  test('is taken back: before it was sent, while it is on its way, and after it has arrived', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    says(desk, 'same')
    await settle()
    desk.takeBack()
    expect([shown(desk), desk.getSnapshot().number, desk.getSnapshot().last]).toEqual(['s1', 1, null])
    await settle()
    expect([service.said.size, service.asked.at(-1)]).toEqual([0, 'back answer s1 2'])

    // on its way
    let go = service.holds()
    says(desk, 'other')
    desk.takeBack()
    expect(shown(desk)).toBe('s1')
    says(desk, 'same')
    go()
    await settle()
    expect([...service.said.values()].map(({ answer }) => answer)).toEqual(['same'])

    // it waits behind another one, so it never leaves the page
    go = service.holds()
    says(desk, 'same'); says(desk, 'other')
    desk.takeBack()
    go()
    await settle()
    expect(service.asked.some((what) => what.startsWith('s3'))).toBe(false)
    expect([shown(desk), service.said.size, desk.getSnapshot().last?.pair.from[0]]).toEqual(['s3', 2, 's2'])
  })

  test('another person was first: their answer holds, and is replaced only when this person says so', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    service.said.set(textOf(pairOf(1)), { id: 'theirs', answer: 'other' })
    service.said.set(textOf(pairOf(2)), { id: 'theirs too', answer: 'same' })
    says(desk, 'same')
    await settle()
    const [other] = desk.getSnapshot().others
    expect(other).toMatchObject({ said: 'same', theirs: 'other', by: 'Adam Admin', id: 'theirs' })
    expect([desk.getSnapshot().failure, desk.getSnapshot().last, shown(desk)]).toEqual([null, null, 's2'])
    // the same answer is no news
    says(desk, 'same')
    await settle()
    expect(desk.getSnapshot().others).toHaveLength(1)
    desk.settle(other!, true)
    await settle()
    expect([desk.getSnapshot().others, service.asked.at(-1)]).toEqual([[], 's1 same instead of theirs'])
    expect(service.said.get(textOf(pairOf(1)))!.answer).toBe('same')
  })

  test('a pair that a new match has taken away, and pairs that nobody keeps any more', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    service.pairs = service.pairs.slice(1)
    says(desk, 'same')
    await settle()
    expect(desk.getSnapshot()).toMatchObject({ failure: null, unsent: 0, last: null })
    expect(refusals).toBe(0)
    // they said that the two are the same, and that does not hold: they hear it, and have nothing to choose
    const [lost] = desk.getSnapshot().others
    expect([desk.getSnapshot().others.length, lost!.theirs, lost!.pair.from]).toEqual([1, 'gone', ['s1']])
    desk.settle(lost!, false)
    expect(desk.getSnapshot().others).toEqual([])
    // two things is what the match says of them already
    service.pairs = service.pairs.slice(1)
    says(desk, 'other')
    await settle()
    expect(desk.getSnapshot()).toMatchObject({ others: [], unsent: 0 })
    service.fails = refused(409, { reason: 'not_kept' })
    says(desk, 'same')
    await settle()
    expect([refusals, desk.getSnapshot().unsent]).toEqual([1, 1])
  })

  test('after which the program has learned: the pair on the page stays, what is behind it is read again, and the page says so for three answers', async () => {
    const service = new Service(many(60))
    service.teachesAt = 3
    const desk = await opened(service)
    for (let no = 0; no < 3; no++) { says(desk, 'same'); await settle() }
    expect(shown(desk)).toBe('s4')
    expect(service.has.at(-1)).toEqual([textOf(pairOf(4))])
    const told: boolean[] = []
    for (let no = 0; no < 4; no++) { told.push(desk.getSnapshot().hasLearned); says(desk, 'same'); await settle() }
    expect(told).toEqual([true, true, true, false])
  })

  test('says which pairs wait behind it, so that the program takes none of them away when it learns', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    const go = service.holds()
    for (let no = 0; no < 4; no++) says(desk, no === 2 ? 'later' : 'same')
    go()
    await settle()
    // the first one was on its way when the others were decided: for it they were the next ones on the page
    expect(service.waits.map((waits) => waits.slice(0, 4))).toEqual([['s2', 's3', 's4', 's5'], ['s3', 's4', 's5', 's6'], ['s4', 's5', 's6', 's7'], ['s5', 's6', 's7', 's8']])
    expect(service.waits.every((waits) => waits.length <= MAP_MATCH_LIMITS.has)).toBe(true)
  })

  test('about one that was decided before replaces what stood there', async () => {
    const before = { id: 'old', from: ['s1'], to: ['c1'], said: 'same' as const, person: null, at: '2027-01-01T10:00:00.000Z', asksAgain: true }
    const service = new Service([pairOf(1, { before }), pairOf(2)])
    service.said.set(textOf(pairOf(1)), { id: 'old', answer: 'same' })
    const desk = await opened(service)
    says(desk, 'other')
    await settle()
    expect(service.asked).toContain('s1 other instead of old')
    expect(desk.getSnapshot().others).toEqual([])
  })
})

describe('what was put off', () => {
  test('is counted, comes first when somebody wants it, and not twice in one sitting', async () => {
    const service = new Service(many(30))
    const desk = await opened(service)
    says(desk, 'later'); says(desk, 'same'); says(desk, 'later')
    expect(desk.getSnapshot().later).toBe(2)
    await settle()
    expect([desk.getSnapshot().later, desk.getSnapshot().number, desk.getSnapshot().total]).toEqual([2, 4, 30])
    desk.start(true)
    await settle()
    expect([shown(desk), desk.getSnapshot().total]).toEqual(['s1', 29])
    says(desk, 'later')
    await settle()
    expect(shown(desk)).toBe('s3')
    says(desk, 'same')
    expect(desk.getSnapshot().later).toBe(1)
    await settle()
    for (let no = 0; no < 27; no++) { expect(shown(desk)).not.toBe('s1'); says(desk, 'same'); await settle() }
    expect(desk.getSnapshot()).toMatchObject({ pair: null, isReading: false, later: 1 })
    expect(service.said.size).toBe(29)
  })

  test('is taken back without the service, because nothing was said', async () => {
    const service = new Service(many(3))
    const desk = await opened(service)
    says(desk, 'later')
    await settle()
    desk.takeBack()
    await settle()
    expect([shown(desk), desk.getSnapshot().later, service.asked.some((what) => what.startsWith('back'))]).toEqual(['s1', 0, false])
  })
})

test('whoever closes it in the middle has lost nothing, and an answer for the one before changes nothing in the next one', async () => {
  const service = new Service(many(30))
  const desk = await opened(service)
  let go = service.holds()
  says(desk, 'same'); says(desk, 'same')
  desk.close()
  expect(desk.getSnapshot()).toMatchObject({ pair: null, isReading: false })
  go()
  await settle()
  expect(service.said.size).toBe(2)
  expect(shown(desk)).toBeNull()
  // it is opened twice, one right after the other
  go = service.holds()
  desk.start()
  desk.close()
  desk.start()
  go()
  await settle()
  expect([shown(desk), desk.getSnapshot().total]).toEqual(['s3', 28])
})
