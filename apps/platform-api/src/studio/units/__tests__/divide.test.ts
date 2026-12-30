import { describe, expect, test } from 'bun:test'
import { couldHave, divided, heardFrom, type Holder, isShort, mostOf, moved, targetsOf } from '../divide.ts'

const holder = (id: string, more: Partial<Holder> = {}): Holder => ({ id, share: 0, number: 0, target: 0, holds: 0, used: 0, wants: 0, isAway: false, ...more })
const sum = (list: Iterable<number>): number => [...list].reduce((all, one) => all + one, 0)
const start = (limit: number, holders: Holder[]): Holder[] => moved(limit, divided(limit, holders))
/** Each says that it goes by its newest share. */
const answered = (holders: Holder[]): Holder[] => holders.map((one) => heardFrom(one, one))

describe('what each Runtime is to have', () => {
  test('all alike while nobody has used anything, and nothing is left over', () => {
    expect([...targetsOf(10, [holder('a'), holder('b'), holder('c')]).values()].toSorted()).toEqual([3, 3, 4])
    expect(sum(targetsOf(1_000_003, [holder('a'), holder('b'), holder('c'), holder('d')]).values())).toBe(1_000_003)
  })
  test('the only one there is has all of it', () => expect(targetsOf(4_000_000, [holder('a')])).toEqual(new Map([['a', 4_000_000]])))
  test('who uses more gets more, and an idle one keeps something to begin with', () => {
    const shares = targetsOf(1000, [holder('busy', { used: 400, wants: 500 }), holder('idle')])
    expect(shares.get('busy')!).toBeGreaterThan(800)
    expect(shares.get('idle')!).toBeGreaterThanOrEqual(25)
  })
  test('a single run goes to the one where somebody waits, wherever it stands in the list', () => {
    expect(targetsOf(1, [holder('a'), holder('b', { wants: 1 })])).toEqual(new Map([['b', 1], ['a', 0]]))
    expect(targetsOf(1, [holder('b', { wants: 1 }), holder('a')])).toEqual(new Map([['b', 1], ['a', 0]]))
  })
  test('one without a line keeps what it can still go by, and the others share the rest', () => {
    const shares = targetsOf(1000, [holder('away', { holds: 600, used: 100, isAway: true }), holder('a'), holder('b')])
    expect([shares.has('away'), shares.get('a'), shares.get('b')]).toEqual([false, 200, 200])
  })
  test('a limit that was lowered under what was used leaves nobody anything more', () => {
    const shares = targetsOf(100, [holder('a', { used: 300 }), holder('b', { used: 100 })])
    expect([shares.get('a'), shares.get('b')]).toEqual([75, 25])
  })
  test('a limit of zero is zero for everybody, and one without Runtimes is no mistake', () => {
    expect([...targetsOf(0, [holder('a', { used: 5 }), holder('b')]).values()]).toEqual([0, 0])
    expect(targetsOf(5, []).size).toBe(0)
  })
})

describe('on the way there', () => {
  test('the first shares are told at once, and are the whole limit together', () => {
    const shares = start(1000, [holder('a'), holder('b')])
    expect(shares.map(({ share, number, holds }) => [share, number, holds])).toEqual([[500, 1, 500], [500, 1, 500]])
  })
  test('what one gives back goes to the other only when the first one has said so', () => {
    const busy = answered(start(1000, [holder('a'), holder('b')])).map((one) => (one.id === 'a' ? { ...one, used: 400, wants: 480 } : one))
    expect(isShort(1000, busy)).toBe(true)
    const [a, b] = moved(1000, divided(1000, busy))
    // the smaller share is told, and until b has said that it goes by it nobody else gets it
    expect([a!.share, b!.share < 500, mostOf(b!)]).toEqual([500, true, 500])
    expect(moved(1000, [a!, b!])).toEqual([a!, b!])
    const [more] = moved(1000, [a!, heardFrom(b!, { number: b!.number, share: b!.share, used: 0, wants: 0 })])
    expect(more!.share).toBe(1000 - b!.share)
  })
  test('one that has used more than its smaller share holds what it has used', () => {
    const [a, b] = moved(1000, divided(1000, answered(start(1000, [holder('a'), holder('b')])).map((one) => ({ ...one, used: one.id === 'a' ? 450 : 0, wants: one.id === 'a' ? 500 : 0 }))))
    const [, late] = [a!, heardFrom(b!, { number: b!.number, share: b!.share, used: 300, wants: 300 })]
    expect(mostOf(late!)).toBe(300)
    expect(sum(moved(1000, [a!, late!]).map(mostOf))).toBeLessThanOrEqual(1000)
  })
  test('an answer to an older word frees nothing', () => {
    const [, b] = moved(1000, divided(1000, answered(start(1000, [holder('a', { wants: 0 }), holder('b')])).map((one) => ({ ...one, used: one.id === 'a' ? 400 : 0, wants: one.id === 'a' ? 500 : 0 }))))
    expect(mostOf(heardFrom(b!, { number: b!.number - 1, share: 500, used: 0, wants: 0 }))).toBe(500)
  })
  test('after Studio came back from a backup, the Runtimes go on where they are, and all shares are never more than the limit', () => {
    // the backup says 60 and 40, and since then a part of it went to the other one
    const [a, b] = [holder('a', { share: 60, target: 60, holds: 60, number: 5 }), holder('b', { share: 40, target: 40, holds: 40, number: 5 })]
    const heard = [heardFrom(a, { number: 8, share: 30, used: 5, wants: 5 }), heardFrom(b, { number: 9, share: 70, used: 60, wants: 60 })]
    expect(heard.map(({ share, number, holds }) => [share, number, holds])).toEqual([[30, 8, 30], [70, 9, 70]])
    const next = moved(100, divided(100, heard))
    expect(next.reduce((all, one) => all + mostOf(one), 0)).toBeLessThanOrEqual(100)
    // one that has not said anything yet keeps what the backup says of it, and the other one gets no more than what is left
    expect(moved(100, divided(100, [a, heard[1]!])).map(mostOf)).toEqual([60, 70])
  })
  test('what one could have is what it would get if it needed everything, and nothing more when that is not worth a word', () => {
    const [a, b, c] = answered(start(1000, [holder('a'), holder('b'), holder('c')])) as [Holder, Holder, Holder]
    const alone = couldHave(1000, [a, b, c], 'a')
    expect(alone).toBeGreaterThan(900)
    expect(moved(1000, divided(1000, [{ ...a, wants: 1000 }, b, c]))[0]!.target).toBe(alone)
    // the others need theirs
    expect(couldHave(1000, [a, { ...b, used: 333, wants: 400 }, { ...c, used: 333, wants: 400 }], 'a')).toBe(a.share)
    expect(couldHave(1000, [{ ...a, used: a.share, wants: a.share }, { ...b, used: b.share, wants: b.share }, { ...c, used: c.share, wants: c.share }], 'a')).toBe(a.share)
    // nobody can take back what one without a line holds
    expect(couldHave(1000, [a, { ...b, isAway: true }, { ...c, isAway: true }], 'a')).toBe(a.share)
    expect(couldHave(1000, [a, b, { ...c, isAway: true }], 'c')).toBe(c.share)
  })
  test('one that works there and has nothing gets something without asking, once; an idle one does not', () => {
    const rows = [holder('a', { share: 100, number: 1, target: 100, holds: 100 }), holder('b', { number: 1 })]
    expect(isShort(100, rows)).toBe(true)
    expect(isShort(100, divided(100, rows))).toBe(false)
    expect(isShort(100, [rows[0]!, { ...rows[1]!, isIdle: true }])).toBe(false)
    // nor is there a word when nothing is left
    expect(isShort(100, [{ ...rows[0]!, used: 100, wants: 100 }, rows[1]!])).toBe(false)
  })

  test('all that wants something more stops when nothing is left', () => {
    const full = answered(start(1000, [holder('a'), holder('b')])).map((one) => ({ ...one, used: 500, wants: 900 }))
    expect(isShort(1000, full)).toBe(false)
    expect(isShort(1000, answered(start(1000, [holder('a'), holder('b')])))).toBe(false)
  })
})

/** Runtimes that use as much as their shares let them, words that come late or never, lines that break, and a limit that is changed. */
describe('whatever comes late, twice or not at all', () => {
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  test.each([1, 2, 3, 4, 5, 6, 7, 8])('all together never use more than the limit (%i)', (seed) => {
    const next = random(seed * 7919)
    for (let round = 0; round < 40; round++) {
      const limit = Math.floor(next() * 5000) + 1
      const names = Array.from({ length: 2 + Math.floor(next() * 4) }, (_, index) => `r${index}`)
      /** What really is in each Runtime. */
      const real = new Map(names.map((name) => [name, { number: 0, share: 0, used: 0, isCut: false }]))
      let shares = start(limit, names.map((name) => holder(name)))
      for (let step = 0; step < 200; step++) {
        const name = names[Math.floor(next() * names.length)]!
        const one = real.get(name)!
        const what = next()
        if (what < 0.1) one.isCut = !one.isCut
        else if (what < 0.5) one.used += Math.min(Math.max(0, one.share - one.used), Math.floor(next() * limit * 0.3))
        else if (!one.isCut) {
          // a word of Studio comes, and perhaps the answer to it does not
          const told = shares.find(({ id }) => id === name)!
          if (told.number > one.number) Object.assign(one, { number: told.number, share: told.share })
          if (next() < 0.8) shares = shares.map((own) => (own.id === name ? heardFrom(own, { ...one, wants: one.used + Math.floor(next() * limit * 0.3) }) : own))
          shares = shares.map((own) => ({ ...own, isAway: real.get(own.id)!.isCut }))
          if (isShort(limit, shares)) shares = divided(limit, shares)
          shares = moved(limit, shares)
        }
        expect(sum([...real.values()].map(({ used }) => used))).toBeLessThanOrEqual(limit)
        expect(sum([...real.values()].map(({ used, share }) => Math.max(used, share)))).toBeLessThanOrEqual(limit)
      }
    }
  })
  test('one that needs everything gets nearly everything, in a few words', () => {
    let shares = answered(start(1_000_000, [holder('a'), holder('b'), holder('c')]))
    let used = 0
    let words = 0
    for (let step = 0; step < 2000 && used < 1_000_000; step++) {
      const a = shares.find(({ id }) => id === 'a')!
      if (used + 5000 <= a.share) used += 5000
      shares = shares.map((one) => (one.id === 'a' ? heardFrom(one, { ...one, used, wants: used + 20_000 }) : one))
      if (isShort(1_000_000, shares)) shares = divided(1_000_000, shares)
      const next = moved(1_000_000, shares)
      words += next.filter((one, index) => one.number !== shares[index]!.number).length
      shares = answered(next).map((one) => (one.id === 'a' ? { ...one, used, wants: used + 20_000 } : one))
    }
    expect(used).toBeGreaterThan(940_000)
    expect(words).toBeLessThan(40)
  })
})
