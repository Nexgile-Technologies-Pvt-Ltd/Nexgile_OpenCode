/**
 * The walk through a very large product (WLK-4) in about three minutes: forty people in a tenth of the product, and the three kills.
 * It asks whether anything is lost, doubled or shown to the wrong person. How fast the pages are depends on what else the machine
 * does, so that is asked by `bun run load:run --scenario S1`, alone on a machine.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { walk, type Walked } from './walk.ts'
import { walkWorld, type World } from './world.ts'

const MINUTE = 60_000
let world: World | null = null
let done: Walked
const lines: string[] = []
afterAll(() => world?.close(), MINUTE)

describe('forty people in a large product', () => {
  it('work for a minute, and then the API, the worker and the database are taken away', async () => {
    world = await walkWorld({ scale: 0.1, people: 40, neighbours: 3, readMs: [2_000, 8_000], workMs: MINUTE, log: (line) => lines.push(line) })
    done = await walk(world, { workMs: MINUTE, awayMs: 10_000, afterKillMs: 10_000, log: (line) => lines.push(line) })
    // the walk is a walk: everybody did something of each kind
    expect(done.requests).toBeGreaterThan(2_000)
    expect(done.pages.length).toBeGreaterThan(20)
    for (const kind of ['comment', 'item', 'question', 'typed'] as const) expect(done.written[kind], kind).toBeGreaterThan(0)
    expect(done.together).toMatchObject({ opened: 40, moved: world.walkers.filter((one) => one.mayWrite).length, exportMs: expect.any(Number) })
    expect(done.failedWhileAway, lines.join('\n')).toBeGreaterThan(0)
  }, 10 * MINUTE)

  it('nothing that they wrote is gone or there twice, and the tree of the features is whole', () => {
    expect(done.checked).toEqual({ lost: [], doubled: [], tree: [], gone: [] })
  })

  it('three long runs came to their end, and each of their pages is there once and below the feature that was moved', () => {
    expect(done.runs.ended.map((one) => one.state), [...done.runs.problems, ...lines].join('\n')).toEqual(['done', 'done', 'done'])
    expect(Math.max(...done.runs.ended.map((one) => one.most))).toBeGreaterThan(1)
    expect(done.runs).toMatchObject({ taken: done.runs.written, problems: [], missing: [], doubled: [], misplaced: [] })
  })

  it('every question to the agent got its answer', () => {
    expect(done.answers.count).toBeGreaterThan(0)
    expect(done.answers.missing).toEqual([])
  })

  it('outside the kills, fewer than one request in a thousand failed', () => {
    expect(done.failed / done.requests, done.failures.join('\n')).toBeLessThan(0.001)
  })

  it('somebody of another organisation got nothing', () => {
    expect(done.strangerTried).toBeGreaterThan(100)
    expect(done.leaks).toEqual([])
  })

  it('the logs hold no secret, and nothing that somebody wrote', () => {
    expect(done.logged).toEqual([])
  })
})
