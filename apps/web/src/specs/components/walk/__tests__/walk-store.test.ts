import { describe, expect, test } from 'bun:test'
import { countOf, movedOn, Walk, without, type WalkAround, type WalkRef } from '../walk-store'

const refOf = (n: number): WalkRef => ({ id: `id-${n}`, key: `FB-${n}`, title: `Message ${n}` })
const numberOf = (key: string) => Number(key.slice(3))
const keysOf = (refs: readonly WalkRef[]) => refs.map((ref) => ref.key)

/** A list of numbers, the highest first, as the server has it; and what a person sees of it. */
class World {
  opened: string[] = []
  reads: string[] = []
  asked = 0
  /** Things that are gone, although the list named them a moment ago. */
  gone = new Set<string>()
  failing = false
  each = 10
  /** Answers wait until `answer()`; null: they come at once. */
  waiting: (() => void)[] | null = null
  constructor(public numbers: number[]) {}
  around = async (key: string): Promise<WalkAround> => {
    this.asked++
    await this.wait()
    const at = numberOf(key)
    const [ahead, behind] = [this.numbers.filter((n) => n > at), this.numbers.filter((n) => n < at)]
    return { total: this.numbers.length, ahead: ahead.length, isIn: this.numbers.includes(at), previous: ahead.toReversed().slice(0, this.each).map(refOf), next: behind.slice(0, this.each).map(refOf) }
  }
  read = async (ref: WalkRef): Promise<string | null> => {
    this.reads.push(ref.key)
    await this.wait()
    return this.gone.has(ref.key) ? null : `text of ${ref.key}`
  }
  open = (key: string) => { this.opened.push(key) }
  private async wait() {
    if (this.waiting) await new Promise<void>((go) => this.waiting!.push(go))
    if (this.failing) throw new Error('no line')
  }
  /** Lets everything through that waits, and what comes after it. */
  async answer() {
    const all = this.waiting ?? []
    this.waiting = null
    for (const go of all) go()
    await settle()
  }
}
const settle = async () => { for (let n = 0; n < 50; n++) await Promise.resolve() }
const down = (from: number, to = 1) => Array.from({ length: from - to + 1 }, (_, n) => from - n)

async function start(world: World, at: number) {
  const walk = new Walk(world, `FB-${at}`)
  walk.stand(`FB-${at}`)
  await settle()
  return walk
}
const seen = ({ key, place }: { key: string; place: WalkAround | null }) => ({ key, at: place && (place.isIn ? place.ahead + 1 : null), of: place?.total })

describe('the place in the list', () => {
  test('after any steps it is the one that the list itself would say', async () => {
    const numbers = [40, 37, 36, 31, 30, 22, 21, 20, 9, 3]
    for (const open of [40, 36, 33, 22, 3, 1]) for (const way of ['after', 'before'] as const) for (let steps = 1; steps <= 10; steps++) {
      const world = new World(numbers)
      const place = await world.around(`FB-${open}`)
      const ref = (way === 'after' ? place.next : place.previous)[steps - 1]
      if (!ref) continue
      expect([open, way, steps, movedOn(place, way, steps, refOf(open))]).toEqual([open, way, steps, await world.around(ref.key)])
      // the title of what was open is not known: nothing is said behind it, instead of leaving it out
      const { previous, next } = movedOn(place, way, steps, null)
      const behind = keysOf(way === 'after' ? previous : next)
      const all = await world.around(ref.key)
      expect(behind).toEqual(keysOf(way === 'after' ? all.previous : all.next).slice(0, behind.length))
    }
  })
  test('one that is gone counts no more, on the side where it stood', () => {
    const place: WalkAround = { total: 5, ahead: 2, isIn: true, previous: [refOf(8), refOf(9)], next: [refOf(6), refOf(5)] }
    expect(without(place, 'FB-9')).toEqual({ ...place, total: 4, ahead: 1, previous: [refOf(8)] })
    expect(without(place, 'FB-6')).toEqual({ ...place, total: 4, next: [refOf(5)] })
    expect(without(place, 'FB-1')).toBe(place)
    expect([countOf(place, 'before'), countOf(place, 'after'), countOf({ ...place, isIn: false }, 'after')]).toEqual([2, 2, 3])
  })
})

describe('going on', () => {
  test('ten presses lead through ten messages, however fast they come, and back again', async () => {
    const world = new World(down(200))
    const walk = await start(world, 150)
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-150', at: 51, of: 200 })
    // the next ones and the one before were read beforehand
    expect(world.reads).toEqual(['FB-149', 'FB-148', 'FB-151'])
    walk.press('after')
    // at once: no answer had to come first
    expect(world.opened).toEqual(['FB-149'])
    await settle()
    for (let n = 0; n < 10; n++) walk.press('after')
    await settle()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-139', at: 62, of: 200 })
    for (let n = 0; n < 40; n++) walk.press('before')
    await settle()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-179', at: 22, of: 200 })
    expect(walk.snapshot()).toMatchObject({ going: null, failed: null })
  })
  test('a page that is behind, and says of a step of a moment ago that it stands there, takes no press away; one that a person opened does', async () => {
    const world = new World(down(12))
    const walk = await start(world, 10)
    // the page draws the first step while the second is made, and tells of each when it has drawn it
    walk.press('after')
    await settle()
    walk.press('after')
    await settle()
    expect(world.opened).toEqual(['FB-9', 'FB-8'])
    world.waiting = []
    for (let n = 0; n < 5; n++) walk.press('after')
    walk.stand('FB-9')
    walk.stand('FB-8')
    await world.answer()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-3', at: 10, of: 12 })
    walk.stand('FB-3')
    // Back is no step of the walk
    walk.stand('FB-8')
    await settle()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-8', at: 5, of: 12 })
    walk.press('after')
    await settle()
    expect(walk.snapshot().key).toBe('FB-7')
  })
  test('presses while the answers are slow are counted, and what lies between is not opened', async () => {
    const world = new World(down(60))
    const walk = await start(world, 50)
    world.reads.length = 0
    world.waiting = []
    for (let n = 0; n < 7; n++) walk.press('after')
    await settle()
    // two were there already
    expect(world.opened).toEqual(['FB-49', 'FB-48'])
    expect(walk.snapshot().going).toBe('after')
    walk.press('before')
    await world.answer()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-44', at: 17, of: 60 })
    expect(world.opened).toEqual(['FB-49', 'FB-48', 'FB-44'])
  })
  test('at both ends nothing happens, and one alone has no way', async () => {
    const world = new World([5, 4])
    const walk = await start(world, 5)
    walk.press('before')
    await settle()
    expect([seen(walk.snapshot()), walk.snapshot().failed]).toEqual([{ key: 'FB-5', at: 1, of: 2 }, null])
    walk.press('after')
    walk.press('after')
    walk.press('after')
    await settle()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-4', at: 2, of: 2 })
    // what was pressed beyond the end is not made up for
    walk.press('before')
    expect(walk.snapshot().key).toBe('FB-5')
    const alone = await start(new World([7]), 7)
    alone.press('after')
    alone.press('before')
    await settle()
    expect(seen(alone.snapshot())).toEqual({ key: 'FB-7', at: 1, of: 1 })
  })
  test('one that is gone is passed over, also when it is the last', async () => {
    const world = new World([9, 8, 7, 6, 5])
    world.gone = new Set(['FB-8', 'FB-7', 'FB-5'])
    const walk = await start(world, 9)
    walk.press('after')
    await settle()
    expect(walk.snapshot().key).toBe('FB-6')
    world.numbers = [9, 6, 5]
    walk.press('after')
    await settle()
    expect([walk.snapshot().key, walk.snapshot().failed, world.opened]).toEqual(['FB-6', null, ['FB-6']])
  })
  test('the next one cannot be read: the person stays, is told, and a second press asks again', async () => {
    const world = new World(down(9))
    world.failing = true
    const walk = await start(world, 5)
    expect(walk.snapshot()).toMatchObject({ place: null, failed: 'list' })
    world.failing = false
    await walk.look()
    expect(walk.snapshot().failed).toBeNull()
    const far = await start(world, 9)
    world.failing = true
    for (let n = 0; n < 5; n++) far.press('after')
    await settle()
    // two were there; the fifth was not
    expect([far.snapshot().key, far.snapshot().failed, far.snapshot().going]).toEqual(['FB-7', 'after', null])
    world.failing = false
    far.press('after')
    expect(far.snapshot().failed).toBeNull()
    await settle()
    expect(far.snapshot().key).toBe('FB-6')
  })
  test('another one is opened by its address while the next is still on its way: that one stays', async () => {
    const world = new World(down(40))
    const walk = await start(world, 30)
    world.waiting = []
    for (let n = 0; n < 4; n++) walk.press('after')
    walk.stand('FB-12')
    await world.answer()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-12', at: 29, of: 40 })
    expect(world.opened).toEqual(['FB-29', 'FB-28'])
    walk.press('before')
    await settle()
    expect(walk.snapshot().key).toBe('FB-13')
  })
  test('the page is gone: nothing is opened any more', async () => {
    const world = new World(down(9))
    const walk = await start(world, 9)
    world.waiting = []
    for (let n = 0; n < 5; n++) walk.press('after')
    walk.stop()
    await world.answer()
    expect(world.opened).toEqual(['FB-8', 'FB-7'])
  })
})

describe('deciding', () => {
  test('what is sorted leaves the list and the next one comes; what stays in it stays open', async () => {
    const world = new World([9, 8, 7])
    const walk = await start(world, 8)
    await walk.decided()
    await settle()
    expect(walk.snapshot().key).toBe('FB-8')
    world.numbers = [9, 7]
    // the project says at the same moment that something changed
    const all = [walk.decided(), walk.look()]
    await Promise.all(all)
    await settle()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-7', at: 2, of: 2 })
    world.numbers = [9]
    await walk.decided()
    await settle()
    // the last one: the person is told, and stays
    expect(walk.snapshot()).toMatchObject({ key: 'FB-7', isDone: true, place: { isIn: false, total: 1, ahead: 1 } })
    // it was taken back
    world.numbers = [9, 7]
    await walk.look()
    expect(walk.snapshot().isDone).toBe(false)
    walk.press('before')
    await settle()
    expect(walk.snapshot().key).toBe('FB-9')
  })
  test('an old answer that comes late changes nothing, and whoever waited for it hears of the new one', async () => {
    const world = new World(down(9))
    const answers: ((place: WalkAround) => void)[] = []
    const walk = await start(world, 5)
    walk['source'].around = () => new Promise((go) => answers.push(go))
    const [old, now] = [walk.look(), walk.look()]
    const before = walk.snapshot().place!
    answers[1]!({ ...before, total: 7 })
    expect(await now).toBe(true)
    answers[0]!({ ...before, total: 9 })
    expect(await old).toBe(true)
    expect(walk.snapshot().place!.total).toBe(7)
  })

  test('"and next" goes on in a list that keeps it', async () => {
    const walk = await start(new World([9, 8, 7]), 9)
    await walk.decided(true)
    await settle()
    expect(walk.snapshot().key).toBe('FB-8')
  })
  test('who has gone on by themselves meanwhile is not moved a second time', async () => {
    const world = new World([9, 8, 7, 6])
    const walk = await start(world, 9)
    world.numbers = [8, 7, 6]
    world.waiting = []
    const decided = walk.decided()
    walk.press('after')
    await world.answer()
    await decided
    await settle()
    expect(seen(walk.snapshot())).toEqual({ key: 'FB-8', at: 1, of: 3 })
  })
})

test('a list that changes by chance under quick presses: the walk always ends where the list says, and never loses or doubles a step', async () => {
  let seed = 7
  const chance = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
  for (let round = 0; round < 300; round++) {
    const world = new World(down(60).filter(() => chance(3) > 0))
    world.each = 1 + chance(4)
    const walk = await start(world, world.numbers[chance(world.numbers.length)]!)
    for (let act = 0; act < 25; act++) {
      switch (chance(6)) {
        case 0: world.numbers = world.numbers.filter((n) => n === numberOf(walk.snapshot().key) || chance(12) > 0); break
        case 1: world.numbers = [Math.max(...world.numbers, 60) + 1, ...world.numbers]; break
        case 2: world.failing = chance(3) === 0; break
        case 3: void walk.look(); break
        case 4: { for (let n = 0; n <= chance(6); n++) walk.press(chance(4) === 0 ? 'before' : 'after'); break }
        default: await settle()
      }
    }
    world.failing = false
    await settle()
    // now that it is quiet: each press is one step in the list as it is
    await walk.look()
    await settle()
    for (let n = 0; n < 5; n++) {
      const at = numberOf(walk.snapshot().key)
      walk.press('after')
      await settle()
      const next = world.numbers.find((one) => one < at)
      expect(walk.snapshot().key).toBe(`FB-${next ?? at}`)
      await walk.look()
      expect(walk.snapshot().place).toEqual(await world.around(walk.snapshot().key))
      expect(walk.snapshot().going).toBeNull()
    }
  }
})
