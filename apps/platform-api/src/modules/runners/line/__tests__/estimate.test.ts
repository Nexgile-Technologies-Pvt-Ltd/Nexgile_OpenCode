import { describe, expect, test } from 'bun:test'
import { median, probably, USUAL_CHANGE_MS, USUAL_MS, waitingTimes, type Took } from '../estimate.ts'
import type { LineKind } from '../order.ts'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const MIN = 60_000
const since = (min: number) => new Date(NOW - min * MIN)

describe('how long work takes', () => {
  test('the median of what the organisation did; the usual time until there is enough of it', () => {
    expect([median([]), median([3]), median([1, 3]), median([1, 2, 9])]).toEqual([0, 3, 2, 2])
    expect(probably('chat', {})).toBe(USUAL_MS.chat)
    expect(probably('chat', { chat: [1, 2, 3, 4, 5].map((m) => m * MIN) })).toBe(3 * MIN)
    // One long answer alone does not make every answer long.
    expect(probably('chat', { chat: [60 * MIN] })).toBe(USUAL_MS.chat)
  })

  test('work that has gone on for a while: what is left of those that took longer', () => {
    const took: Took = { run: [2, 4, 6, 8, 10].map((m) => m * MIN) }
    expect(probably('run', took, 5 * MIN)).toBe(3 * MIN)
    expect(probably('run', took, 20 * MIN)).toBe(5 * MIN)
  })
})

describe('how long a request waits', () => {
  const took: Took = { chat: Array<number>(5).fill(2 * MIN), run: Array<number>(5).fill(6 * MIN) }
  const one = (id: string, workspaceId: string, kind: LineKind = 'chat') => ({ id, workspaceId, kind })
  const minutes = (o: Omit<Parameters<typeof waitingTimes>[0], 'now' | 'took'>) => Object.fromEntries([...waitingTimes({ ...o, took, now: NOW })].map(([id, ms]) => [id, Math.round((ms / MIN) * 100) / 100]))
  const change = USUAL_CHANGE_MS / MIN

  test('one after the other in one workspace, each with the change of the workspace', () => {
    const running = [{ workspaceId: 'a', work: [{ kind: 'run' as const, since: since(2) }] }]
    expect(minutes({ running, line: [one('1', 'b'), one('2', 'c')], places: 1 })).toEqual({ 1: 4 + change, 2: 4 + change + 2 + change })
    // The same project needs no change.
    expect(minutes({ running, line: [one('1', 'a')], places: 1 })).toEqual({ 1: 4 })
  })

  test('several workspaces: the one that is free first', () => {
    const running = [
      { workspaceId: 'a', work: [{ kind: 'run' as const, since: since(1) }] },
      { workspaceId: 'b', work: [{ kind: 'chat' as const, since: since(1) }] },
      { workspaceId: 'c', work: [] },
    ]
    expect(minutes({ running, line: [one('1', 'x'), one('2', 'y')], places: 3 })).toEqual({ 1: change, 2: 1 + change })
    // Nothing runs there yet.
    expect(minutes({ running: running.slice(0, 1), line: [one('1', 'x')], places: 3 })).toEqual({ 1: 0 })
  })

  test('a limit that was lowered: so many have to end before one is free', () => {
    const running = [1, 3, 5].map((m) => ({ workspaceId: `w${m}`, work: [{ kind: 'run' as const, since: since(m) }] }))
    expect(minutes({ running, line: [one('1', 'x')], places: 1 })).toEqual({ 1: 5 + change })
  })

  /** A line played with times nobody knew before: what the estimate said, against what came. Seeded, so that it always plays the same. */
  test('right within a factor of two for at least 8 of 10', () => {
    let seed = 20261230
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed / 2_147_483_648
    }
    const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
    // Half of the answers take between two thirds and one and a half times as long as the one in the middle.
    const usual: Partial<Record<LineKind, number>> = { chat: 1.4 * MIN, run: 7 * MIN, draft: 3.5 * MIN }
    const kinds = Object.keys(usual) as LineKind[]
    const length = (kind: LineKind) => usual[kind]! * Math.exp(0.6 * normal())
    const history: Took = Object.fromEntries(kinds.map((k) => [k, Array.from({ length: 60 }, () => length(k)).sort((a, b) => a - b)]))
    let right = 0
    let all = 0
    for (let game = 0; game < 200; game++) {
      const places = 1 + Math.floor(random() * 3)
      const running = Array.from({ length: places }, (_, i) => {
        const kind = kinds[Math.floor(random() * kinds.length)]!
        const total = length(kind)
        const gone = random() * total
        return { workspaceId: `w${i}`, kind, left: total - gone, work: [{ kind, since: new Date(NOW - gone) }] }
      })
      const line = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, i) => one(`r${i}`, `n${i}`, kinds[Math.floor(random() * kinds.length)]!))
      const said = waitingTimes({ running, line, places, took: history, now: NOW })
      const free = running.map((r) => r.left)
      for (const r of line) {
        const i = free.indexOf(Math.min(...free))
        const began = free[i]! + USUAL_CHANGE_MS * (0.7 + 0.6 * random())
        free[i] = began + length(r.kind)
        const ratio = said.get(r.id)! / began
        all++
        if (ratio >= 0.5 && ratio <= 2) right++
      }
    }
    console.log(`estimate: ${right} of ${all} right within a factor of two (${Math.round((100 * right) / all)} %)`)
    expect(right / all).toBeGreaterThanOrEqual(0.8)
  })
})
