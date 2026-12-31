import { describe, expect, test } from 'bun:test'
import { inOrder, JOIN_MS, MOVES_UP_AFTER_MS, nextRound, rankNow, type LineRank, type Room, type Waiting } from '../order.ts'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const MIN = 60_000
let n = 0
/** `ago`: minutes since it was asked. */
const ask = (id: string, workspaceId: string, rank: LineRank, ago: number, userId: string | null = `person-${++n}`): Waiting => ({ id, workspaceId, rank, userId, askedAt: new Date(NOW - ago * MIN) })
const ids = (rows: readonly Waiting[]) => rows.map((r) => r.id).join(' ')
const room = (r: Partial<Omit<Room, 'running' | 'draining'>> & { running?: string[]; draining?: string[] } = {}): Room => ({ max: 1, capacity: 100, ...r, running: new Set(r.running), draining: new Set(r.draining) })

describe('the order of the line', () => {
  test('questions of people come first, then what somebody waits for, then the background; of the same kind the older one', () => {
    expect(ids(inOrder([ask('run', 'a', 3, 9), ask('draft', 'b', 2, 8), ask('q2', 'c', 1, 1), ask('q1', 'd', 1, 2)], NOW))).toBe('q1 q2 draft run')
  })

  test('after 15 minutes a request goes before all that have not waited so long, and not a moment sooner', () => {
    const run = ask('run', 'a', 3, 15)
    const almost = { ...ask('almost', 'b', 3, 15), askedAt: new Date(NOW - MOVES_UP_AFTER_MS + 1) }
    expect([rankNow(run, NOW), rankNow(almost, NOW)]).toEqual([0, 3])
    expect(ids(inOrder([almost, ask('q', 'c', 1, 3), run], NOW))).toBe('run q almost')
  })

  test('ten requests of one person never hold up the one of another, whoever was first', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ask(`a${i}`, `a${i}`, 1, 10 - i / 10, 'anna'))
    const other = ask('b', 'b', 1, 0, 'ben')
    expect(ids(inOrder([...ten, other], NOW)).split(' ').slice(0, 3)).toEqual(['a0', 'b', 'a1'])
    // Anna's first one has its workspace: it is Ben's turn now, although Anna's next one is older.
    expect(ids(inOrder([...ten.slice(1), other], NOW, new Map([['anna', 1]]))).split(' ')[0]).toBe('b')
    // The same once all of them have waited long.
    const later = NOW + MOVES_UP_AFTER_MS
    expect(ids(inOrder([...ten.slice(1), other], later, new Map([['anna', 1]]))).split(' ')[0]).toBe('b')
  })

  test('work that nobody asked for takes its turn by its workspace', () => {
    const rows = [ask('a1', 'a', 3, 5, null), ask('a2', 'a', 3, 4, null), ask('b1', 'b', 3, 3, null)]
    expect(ids(inOrder(rows, NOW))).toBe('a1 b1 a2')
  })

  test('two that came at the same moment always stand in the same order', () => {
    const rows = [ask('y', 'a', 1, 1), ask('x', 'b', 1, 1)]
    expect(ids(inOrder(rows, NOW))).toBe('x y')
    expect(ids(inOrder([...rows].reverse(), NOW))).toBe('x y')
  })
})

describe('one round', () => {
  const round = (rows: Waiting[], r: Room, now = NOW) => {
    const out = nextRound(rows, r, now)
    return { begin: ids(out.begin), start: out.start.join(' '), wait: out.wait.map((w) => `${w.row.id}:${w.blockedBy}`).join(' ') }
  }

  test('as many start as places are free; the others say what they wait for', () => {
    const rows = [ask('q1', 'a', 1, 3), ask('q2', 'b', 1, 2), ask('q3', 'c', 1, 1)]
    expect(round(rows, room({ max: 2 }))).toEqual({ begin: 'q1 q2', start: 'a b', wait: 'q3:plan' })
    expect(round(rows, room({ max: null, capacity: 1 }))).toEqual({ begin: 'q1', start: 'a', wait: 'q2:capacity q3:capacity' })
    expect(round(rows, room({ max: null }))).toEqual({ begin: 'q1 q2 q3', start: 'a b c', wait: '' })
  })

  test('requests of one workspace begin together, and take one place', () => {
    expect(round([ask('q1', 'a', 1, 3), ask('q2', 'a', 1, 2), ask('q3', 'b', 1, 1)], room())).toEqual({ begin: 'q1 q2', start: 'a', wait: 'q3:plan' })
  })

  test('nobody overtakes: a request that would find a place waits behind an earlier one that finds none', () => {
    // `b` still goes to sleep and could go on in its own place, but `a` was here first.
    expect(round([ask('q1', 'a', 1, 3), ask('q2', 'b', 1, 2)], room({ draining: ['b'] }))).toEqual({ begin: '', start: '', wait: 'q1:plan q2:plan' })
  })

  test('a workspace that goes to sleep counts until its machine is gone, and is asked back when nobody waits before it', () => {
    expect(round([ask('q', 'a', 1, 1)], room({ draining: ['b'] }))).toEqual({ begin: '', start: '', wait: 'q:plan' })
    expect(round([ask('q', 'b', 1, 1)], room({ draining: ['b'], capacity: 0 }))).toEqual({ begin: 'q', start: 'b', wait: '' })
  })

  test('a run that works part by part lets a question of another project go in between', () => {
    const question = ask('q', 'b', 1, 1)
    const part = ask('part', 'a', 3, 0)
    expect(round([question, part], room({ running: ['a'] }))).toEqual({ begin: '', start: '', wait: 'q:plan part:turn' })
    // A question in the project that runs already goes before it: it is older, or as important and the other has only just come.
    expect(round([question, ask('q2', 'a', 1, 0)], room({ running: ['a'] }))).toEqual({ begin: 'q2', start: '', wait: 'q:plan' })
    // After two minutes not any more: else a busy project would never let go of its workspace.
    const waited = { ...question, askedAt: new Date(NOW - JOIN_MS) }
    expect(round([waited, ask('q2', 'a', 1, 0)], room({ running: ['a'] }))).toEqual({ begin: '', start: '', wait: 'q:plan q2:turn' })
  })

  test('with nobody waiting, work joins a workspace that runs at once, also over a limit that was lowered', () => {
    expect(round([ask('part', 'a', 3, 0)], room({ running: ['a', 'b', 'c'], max: 1, capacity: -2 }))).toEqual({ begin: 'part', start: '', wait: '' })
    expect(round([ask('q', 'd', 1, 0)], room({ running: ['a', 'b', 'c'], max: 1 }))).toEqual({ begin: '', start: '', wait: 'q:plan' })
  })

  test('on machines of the organisation: no place in our environment is needed, but one of the plan', () => {
    const rows = [ask('there', 'a', 1, 3), ask('here', 'b', 1, 2), ask('there2', 'c', 1, 1)]
    const elsewhere = new Set(['a', 'c'])
    expect(round(rows, room({ max: null, capacity: 0, elsewhere }))).toEqual({ begin: 'there there2', start: 'a c', wait: 'here:capacity' })
    expect(round(rows, room({ max: 1, elsewhere }))).toEqual({ begin: 'there', start: 'a', wait: 'here:plan there2:plan' })
  })

  test('one that waits for a machine of its pool holds up nobody who needs none of that pool, and takes no place of the plan', () => {
    const rows = [ask('m1', 'a', 1, 5), ask('m1b', 'a', 1, 4), ask('m2', 'b', 1, 3), ask('q', 'c', 1, 2), ask('m3', 'd', 1, 1)]
    const asked: string[] = []
    const free = { windows: 0, linux: 1 }
    const poolOf: Record<string, keyof typeof free> = { a: 'windows', b: 'windows', d: 'linux' }
    const hasMachine = (id: string) => (asked.push(id), free[poolOf[id]!] > 0 && free[poolOf[id]!]-- > 0)
    expect(round(rows, room({ max: 2, elsewhere: new Set(['a', 'b', 'd']), hasMachine }))).toEqual({ begin: 'q m3', start: 'c d', wait: 'm1:machine m1b:machine m2:machine' })
    // each workspace is looked at once
    expect(asked).toEqual(['a', 'b', 'd'])
  })

  test('a machine that becomes free goes to the first of those who wait for it, and the next one waits on', () => {
    const rows = [ask('m1', 'a', 1, 5), ask('m2', 'b', 1, 4)]
    let places = 1
    expect(round(rows, room({ max: null, elsewhere: new Set(['a', 'b']), hasMachine: () => places-- > 0 }))).toEqual({ begin: 'm1', start: 'a', wait: 'm2:machine' })
  })

  test('a thousand requests are looked at in a moment', () => {
    const rows = Array.from({ length: 1_000 }, (_, i) => ask(`r${i}`, `w${i % 300}`, ((i % 3) + 1) as LineRank, i % 40, `p${i % 17}`))
    const began = performance.now()
    const out = nextRound(inOrder(rows, NOW), room({ max: 3, running: ['w1'] }), NOW)
    expect(performance.now() - began).toBeLessThan(100)
    expect(out.begin.length + out.wait.length).toBe(1_000)
  })
})
