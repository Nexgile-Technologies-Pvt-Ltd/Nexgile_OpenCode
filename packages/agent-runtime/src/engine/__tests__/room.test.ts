/** Which runs are in the memory at the same time, and in which order they come and go (#1650). */
import { afterEach, describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { type Guest, type Place, Room } from '../room.ts'

const MB = 1_000_000
let room: Room
let asked: string[]
afterEach(() => room.close())

/** A room for so many MB, and runs that begin in the order of their names. */
function open(most: number) {
  room = new Room(most * MB)
  asked = []
  const runs = new Map<string, { place: Place; guest: Guest & { isResting: boolean }; turn?: Promise<void>; isIn: boolean }>()
  const run = (name: string) => runs.get(name)!
  return {
    /** Comes with so many MB, and says whether there was room. */
    comes(name: string, mb: number): boolean {
      const known = runs.get(name)
      const guest = { isResting: false, makeRoom: () => void asked.push(name), rests: () => guest.isResting }
      const place = known?.place ?? room.place(name.charCodeAt(0))
      const isIn = room.enter(place, mb * MB, guest)
      runs.set(name, { place, guest, isIn })
      return isIn
    },
    grows: (name: string, mb: number) => room.grow(run(name).place, mb * MB),
    rests: (name: string) => void (run(name).guest.isResting = true),
    /** It has left the memory and waits for its turn. */
    waits(name: string): void {
      const one = run(name)
      one.isIn = false
      one.turn = room.turn(one.place).then(() => void (one.isIn = true))
      one.turn.catch(() => {})
    },
    ends: (name: string) => room.end(run(name).place),
    async inside(): Promise<string> {
      await Bun.sleep(0)
      return [...runs].filter(([, { isIn, place }]) => isIn && place.state !== 'new').map(([name]) => name).sort().join('')
    },
  }
}

describe('with room for 10 MB', () => {
  test('nobody is asked to leave as long as everything fits', () => {
    const { comes, grows } = open(10)
    expect(['a', 'b', 'c'].map((name) => comes(name, 1))).toEqual([true, true, true])
    for (const name of ['a', 'b', 'c']) grows(name, 2)
    expect(asked).toEqual([])
  })

  test('new ones should not come long before it is full, and not while somebody waits for room', () => {
    const it = open(10)
    for (const name of 'abcdefghijklmn') it.comes(name, 0.2)
    expect(room.isFilled).toBe(false)
    it.comes('o', 0.21)
    expect(room.isFilled).toBe(true)
    it.ends('a')
    expect(room.isFilled).toBe(false)
  })

  test('with more, the ones that began last leave, as many as it takes, and come back when there is room', async () => {
    const { comes, grows, waits, ends, inside } = open(10)
    for (const name of ['c', 'a', 'd', 'b']) comes(name, 2)
    grows('a', 3)
    expect(asked).toEqual(['d'])
    // what was asked to go is not asked again, and nobody else has to go for it
    grows('b', 1)
    expect(asked).toEqual(['d'])
    waits('d')
    grows('a', 1)
    expect(asked).toEqual(['d', 'c'])
    waits('c')
    expect(await inside()).toBe('ab')
    ends('a')
    // `c` has 2 and `d` has 2, beside the 3 of `b`: both fit
    expect(await inside()).toBe('bcd')
    ends('b')
    ends('c')
    ends('d')
    expect(comes('a', 9)).toBe(true)
  })

  test('the first one stays however large it is, and the others wait until it is over', async () => {
    const { comes, grows, waits, ends, inside } = open(10)
    comes('a', 1)
    comes('b', 1)
    grows('a', 40)
    expect(asked).toEqual(['b'])
    waits('b')
    expect(comes('c', 1)).toBe(false)
    waits('c')
    grows('a', 40)
    expect(asked).toEqual(['b'])
    expect(await inside()).toBe('a')
    ends('a')
    expect(await inside()).toBe('bc')
  })

  test('a run without large values always comes in, and stays', async () => {
    const { comes, grows, waits, inside } = open(10)
    comes('a', 30)
    expect(comes('b', 5)).toBe(false)
    waits('b')
    expect(comes('c', 0.2)).toBe(true)
    grows('a', 1)
    expect(asked).toEqual([])
    expect(await inside()).toBe('ac')
  })

  test('an old one that waits comes in before younger ones, which make room for it', async () => {
    const { comes, grows, waits, ends, inside } = open(10)
    for (const name of ['b', 'c', 'd']) comes(name, 2)
    grows('d', 3)
    // it began first, and comes back from a long wait
    expect(comes('a', 4)).toBe(false)
    waits('a')
    expect(asked).toEqual(['d'])
    // it does not come before the other one has left
    expect(await inside()).toBe('bcd')
    waits('d')
    expect(await inside()).toBe('abc')
    ends('b')
    ends('c')
    expect(await inside()).toBe('a')
    ends('a')
    expect(await inside()).toBe('d')
  })

  test('one that only waits goes first, and then stands behind those that were in the line', async () => {
    const { comes, grows, rests, waits, ends, inside } = open(10)
    for (const name of ['a', 'b', 'c']) comes(name, 2)
    grows('a', 2)
    expect(comes('d', 5)).toBe(false)
    waits('d')
    rests('a')
    ends('b')
    expect(asked).toEqual(['a'])
    waits('a')
    expect(await inside()).toBe('cd')
    ends('c')
    expect(await inside()).toBe('d')
    ends('d')
    expect(await inside()).toBe('a')
  })

  test('everybody rests: nobody is sent away for one that is not there', () => {
    const { comes, rests, grows } = open(10)
    for (const name of ['a', 'b']) {
      comes(name, 4)
      rests(name)
    }
    grows('a', 1)
    expect(asked).toEqual([])
  })

  test('whoever is canceled while it waits hears it, and takes no room', async () => {
    const { comes, waits, inside } = open(10)
    comes('a', 9)
    const place = room.place(1000)
    expect(room.enter(place, 5 * MB, { makeRoom: () => {}, rests: () => false })).toBe(false)
    const turn = room.turn(place)
    room.end(place, new Error('canceled'))
    expect(await turn.then(() => null, (err: Error) => err.message)).toBe('canceled')
    comes('b', 5)
    waits('b')
    expect(await inside()).toBe('a')
  })
})

test('a run that began to rest makes room after a moment, without that anything else happens', async () => {
  const { comes, rests, waits, inside } = open(10)
  comes('a', 9)
  comes('b', 5)
  waits('b')
  rests('a')
  await Bun.sleep(1_200)
  expect(asked).toEqual(['a'])
  waits('a')
  expect(await inside()).toBe('b')
}, 5_000)

test('200 made-up days: never too much at once, and everybody comes to the end', async () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { below, pick } = randomFrom(seed)
    const int = (from: number, to: number) => from + below(to - from + 1)
    const most = int(5, 40)
    room = new Room(most * MB)
    type Run = { place: Place; mb: number; left: number; isIn: boolean; isAsked: boolean; rests: boolean }
    const runs: Run[] = []
    let [clock, over] = [0, 0]
    const total = int(3, 25)
    const guestOf = (run: Run): Guest => ({ makeRoom: () => (run.isAsked = true), rests: () => run.rests })
    const enter = (run: Run) => {
      run.isAsked = false
      if (room.enter(run.place, run.mb * MB, guestOf(run))) return void (run.isIn = true)
      wait(run)
    }
    const wait = (run: Run) => {
      run.isIn = false
      void room.turn(run.place).then(() => enter(run))
    }
    for (let steps = 0; over < total; steps++) {
      expect(steps).toBeLessThan(20_000)
      if (runs.length < total && int(0, 3) === 0) {
        const run: Run = { place: room.place(clock++), mb: int(0, 9), left: int(1, 12), isIn: false, isAsked: false, rests: false }
        runs.push(run)
        enter(run)
      }
      const at = runs.filter(({ isIn }) => isIn)
      if (at.length > 0) {
        const run = pick(at)
        run.rests = int(0, 9) === 0
        if (run.isAsked) wait(run)
        else if (--run.left <= 0) {
          run.isIn = false
          over++
          room.end(run.place)
        } else {
          const more = int(0, 4)
          run.mb += more
          room.grow(run.place, more * MB)
        }
      }
      await Promise.resolve()
      await Promise.resolve()
      // all that nobody was asked for fits, or it is one alone
      const stays = runs.filter(({ isIn, isAsked, mb }) => isIn && !isAsked && mb > 0)
      const sum = stays.reduce((bytes, { mb }) => bytes + mb, 0)
      if (stays.length > 1 && sum > most) throw new Error(`seed ${seed}, step ${steps}: ${sum} of ${most} MB in ${stays.length} runs`)
    }
    room.close()
  }
}, 30_000)
