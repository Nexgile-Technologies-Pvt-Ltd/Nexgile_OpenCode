/**
 * LNK-1, pure: how a thing is named, which way an edge goes, when something is proved, and how a large answer is cut. What is read from
 * the database is tested in specs/__tests__/connections.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { CONNECTION_MEANINGS, Connections, type ConnectionKind, type ConnectionPart } from '@nexgile/platform-client'
import { answerOf, edgeOf, sharesOf, thingsOf } from '../answer.ts'
import { noDetails, type Details } from '../details.ts'
import type { LinkRow } from '../links.ts'
import { proofOf, testProof, weakestProof } from '../proof.ts'
import type { Walk } from '../reader.ts'
import { numbersOf, parseStart, placeOf } from '../refs.ts'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const D = ID(1)

describe('the name of a thing', () => {
  test('each kind that can be asked about', () => {
    expect(parseStart(`spec:${D}`)).toEqual({ kind: 'spec', id: D })
    for (const kind of ['feature', 'design', 'page', 'document']) expect(parseStart(`${kind}:${D}`)).toEqual({ kind: 'document', id: D })
    for (const kind of ['knowledge', 'work_item', 'theme', 'test'] as const) expect(parseStart(`${kind}:${D.toUpperCase()}`)).toEqual({ kind, id: D })
    for (const kind of ['requirement', 'criterion']) expect(parseStart(`${kind}:${D}/1.2`)).toEqual({ kind: 'place', documentId: D, anchor: '1.2' })
    expect(parseStart('pull_request:github/Octo/Shop#12')).toEqual({ kind: 'pull_request', host: 'github', repository: 'octo/shop', number: 12 })
    expect(parseStart('pull_request:gitlab/group/sub/shop#7')).toMatchObject({ host: 'gitlab', repository: 'group/sub/shop', number: 7 })
  })

  test('anything else is none', () => {
    for (const text of ['', ':', D, `spec:`, 'spec:42', `spec:${D}/1`, `criterion:${D}`, `criterion:${D}/`, `code:octo/shop/src/a.ts`, `source:${D}`, `feedback:${D}`, 'hidden:1', 'pull_request:github/octo/shop', 'pull_request:octo#1', 'pull_request:github/octo/shop#0', 'pull_request:github/octo/shop#x', `pull_request:github/octo/shop#${'9'.repeat(12)}`, `toString:${D}`]) {
      expect({ text, start: parseStart(text) }).toEqual({ text, start: null })
    }
  })

  test('the numbers around a place: its criteria, or its requirement', () => {
    expect(numbersOf('1.2')).toEqual({ written: '1.2', children: null, parent: '1' })
    expect(numbersOf('12')).toEqual({ written: '12', children: '12.', parent: null })
    expect(numbersOf('REQ-CHK-003')).toEqual({ written: 'REQ-CHK-003', children: 'AC-CHK-003.', parent: null })
    expect(numbersOf('AC-CHK-003.1')).toEqual({ written: 'AC-CHK-003.1', children: null, parent: 'REQ-CHK-003' })
    // the second place with this number
    expect(numbersOf('1.2~2')).toEqual({ written: '1.2', children: null, parent: '1' })
    // an edge case of a bugfix spec hangs on nothing
    expect(numbersOf('E2')).toEqual({ written: 'E2', children: null, parent: null })
    expect(placeOf(`criterion:${D}/1.2`)).toEqual({ documentId: D, anchor: '1.2' })
  })
})

describe('the way of an edge', () => {
  const row = (m: LinkRow['m'], d: LinkRow['d']) => edgeOf({ f: 'a', t: 'b', m, d })

  test('it reads from what rests on something to what it rests on, whichever of the two was asked about', () => {
    // a criterion (a) is decided in a meeting (b); from the meeting (a) down to the criterion (b) it is the same edge
    for (const m of ['decided_in', 'asked_by'] as const) {
      expect(row(m, 'up')).toEqual({ from: 'a', to: 'b', meaning: m })
      expect(row(m, 'down')).toEqual({ from: 'b', to: 'a', meaning: m })
    }
    for (const m of ['designed_in', 'built_by', 'proved_by', 'changed_by'] as const) {
      expect(row(m, 'down')).toEqual({ from: 'a', to: 'b', meaning: m })
      expect(row(m, 'up')).toEqual({ from: 'b', to: 'a', meaning: m })
    }
    expect(row('refers_to', 'out')).toEqual({ from: 'a', to: 'b', meaning: 'refers_to' })
    expect(row('refers_to', 'in')).toEqual({ from: 'b', to: 'a', meaning: 'refers_to' })
    expect(CONNECTION_MEANINGS.length).toBe(8)
  })

  test('a contradiction has no direction: found from either side it is one edge', () => {
    expect(edgeOf({ f: 'a', t: 'b', m: 'contradicts', d: 'out' })).toEqual(edgeOf({ f: 'b', t: 'a', m: 'contradicts', d: 'out' }))
  })
})

describe('proof', () => {
  const last = (result: 'pass' | 'fail' | 'blocked', same = true) => ({ result, same })

  test('one test: a pass counts for what it was a pass of', () => {
    expect(testProof(null, true)).toBe('not_run')
    expect(testProof(last('pass'), true)).toBe('proved')
    expect(testProof(last('pass', false), true)).toBe('was_proved')
    expect(testProof(last('pass'), false)).toBe('was_proved')
    expect(testProof(last('fail', false), false)).toBe('failed')
    expect(testProof(last('blocked'), true)).toBe('not_run')
  })

  test('several tests of one criterion, and the criteria of a requirement', () => {
    expect(proofOf([])).toBe('no_test')
    expect(proofOf(['not_run', 'proved'])).toBe('proved')
    expect(proofOf(['proved', 'failed'])).toBe('failed')
    expect(proofOf(['not_run', 'was_proved'])).toBe('was_proved')
    expect(proofOf(['not_run'])).toBe('not_run')
    expect(weakestProof([])).toBe('no_test')
    expect(weakestProof(['proved', 'proved'])).toBe('proved')
    expect(weakestProof(['proved', 'was_proved'])).toBe('was_proved')
    expect(weakestProof(['was_proved', 'not_run'])).toBe('not_run')
    expect(weakestProof(['not_run', 'no_test'])).toBe('no_test')
    expect(weakestProof(['no_test', 'failed'])).toBe('failed')
  })
})

describe('an answer that is too large', () => {
  const shares = (counts: Partial<Record<ConnectionKind, number>>, max: number) => Object.fromEntries(sharesOf(new Map(Object.entries(counts) as Array<[ConnectionKind, number]>), max))

  test('small kinds are whole, and the large ones share what is left', () => {
    expect(shares({ design: 1, work_item: 2_500, test: 2_500 }, 200)).toEqual({ design: 1, work_item: 99, test: 100 })
    expect(shares({ theme: 10, test: 5 }, 200)).toEqual({ theme: 10, test: 5 })
    expect(shares({}, 200)).toEqual({})
    for (const counts of [{ theme: 1, test: 1_000 }, { theme: 70, test: 70, work_item: 70 }, { theme: 3, test: 199, code: 900, design: 2 }]) {
      const given = Object.values(shares(counts, 200)).reduce((a, b) => a + b, 0)
      expect(given).toBeLessThanOrEqual(200)
      expect(given).toBeGreaterThanOrEqual(Math.min(200, Object.values(counts).reduce((a, b) => a + b, 0)) - 1)
    }
  })

  // ── a walk as the reader gives it, without a database ─────────────────────
  const SPEC = `spec:${ID(1)}`
  const item = (n: number) => `work_item:${ID(100 + n)}`
  const pull = (n: number) => `pull_request:github/octo/shop#${n}`
  const down = (f: string, t: string, m: LinkRow['m'] = 'built_by', x: LinkRow['x'] = null): LinkRow => ({ f, t, m, d: 'down', q: null, p: null, x })
  /** A spec with `items` items, each with its pull request. */
  function aWalk(items: number, more: { rows?: LinkRow[]; found?: Array<[string, number]>; details?: (d: Details) => void; closed?: ConnectionPart[] } = {}): Walk {
    const details = noDetails()
    details.specs.set(ID(1), { slug: 'big', title: 'Big', type: 'feature', workflow: { flow: 'quick', approvals: {} } as never, finishedAt: null, total: items, done: 0, canceled: 0, statuses: ['backlog'] })
    const rows: LinkRow[] = []
    const found = new Map([[SPEC, 0]])
    for (let n = 1; n <= items; n++) {
      details.items.set(ID(100 + n), { number: n, title: `Item ${n}`, status: 'backlog', statusName: null, fromPast: false, specId: ID(1) })
      found.set(item(n), 1).set(pull(n), 2)
      rows.push(down(SPEC, item(n)), down(item(n), pull(n), 'built_by', { url: `https://github.com/octo/shop/pull/${n}`, title: `Pull ${n}`, state: 'open', repo: 'octo/shop' }))
    }
    for (const [ref, step] of more.found ?? []) found.set(ref, step)
    more.details?.(details)
    return { start: SPEC, project: { id: ID(9), key: 'BIG' }, found, rows: [...rows, ...(more.rows ?? [])], details, knowledge: true, files: new Map(), changes: null, isGuest: false, missing: new Set(), gone: new Set(), closed: new Set(more.closed ?? []) }
  }

  test('nothing stands alone: what is shown hangs on something shown', () => {
    const a = Connections.parse(answerOf(aWalk(300), {}))
    expect(a.nodes.length).toBe(201)
    const known = new Set(a.nodes.map((n) => n.ref))
    for (const e of a.edges) expect(known.has(e.from) && known.has(e.to)).toBe(true)
    for (const n of a.nodes.slice(1)) expect(a.edges.some((e) => e.to === n.ref)).toBe(true)
    expect(a.groups).toEqual([
      { kind: 'work_item', count: 300, shown: 100, states: { backlog: 300 } },
      { kind: 'pull_request', count: 300, shown: 100, states: { open: 300 } },
    ])
  })

  test('a group further away comes with what lies between, and its pages hold each of it once', () => {
    const walk = aWalk(300)
    const seen: string[] = []
    for (let offset = 0; offset < 300; ) {
      const a = answerOf(walk, { group: 'pull_request', offset })
      const shown = a.groups.find((g) => g.kind === 'pull_request')!.shown
      const pulls = a.nodes.filter((n) => n.kind === 'pull_request').map((n) => n.ref)
      expect(pulls.length).toBe(shown)
      expect(a.nodes.length).toBeLessThanOrEqual(201)
      // each with the item that leads to it
      expect(a.nodes.filter((n) => n.kind === 'work_item').length).toBe(shown)
      expect(a.groups.find((g) => g.kind === 'work_item')!.shown).toBe(0)
      seen.push(...pulls)
      offset += shown
    }
    expect(seen).toEqual(Array.from({ length: 300 }, (_, i) => pull(i + 1)))
    // past the end, and a group that has none
    for (const q of [{ group: 'pull_request' as const, offset: 300 }, { group: 'theme' as const, offset: 0 }]) expect(answerOf(walk, q).nodes.map((n) => n.ref)).toEqual([SPEC])
  })

  test('the thing asked about was deleted while its connections were read: it is not found; a part that could not be read is an error', () => {
    const gone: Walk = { ...aWalk(1), details: noDetails() }
    expect(() => answerOf(gone, {})).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(() => answerOf({ ...gone, missing: new Set<ConnectionPart>(['work']) }, {})).toThrow('could not be read')
  })

  test('up to 200 nothing is cut', () => {
    const a = answerOf(aWalk(100), {})
    expect(a.nodes.length).toBe(201)
    expect(a.groups.every((g) => g.shown === g.count)).toBe(true)
  })

  test('a thing found by two ways is there once, as near as the nearer of them', () => {
    const { things, edges } = thingsOf(aWalk(1, { rows: [down(SPEC, pull(1), 'built_by', { url: 'https://github.com/octo/shop/pull/1' }), down(SPEC, item(1))] }))
    expect([...things.keys()]).toEqual([SPEC, item(1), pull(1)])
    expect(edges.length).toBe(3)
  })

  test('a file that the person may not open is a number, one for each link to it', () => {
    const file = `knowledge:${ID(7)}`
    const source = (n: number): LinkRow => ({ f: SPEC, t: file, m: 'decided_in', d: 'up', q: 'The secret words', p: `1.${n}`, x: { id: ID(70 + n), kind: 'knowledge', fileId: ID(7) } })
    const a = answerOf(aWalk(0, { rows: [source(1), source(2)], found: [[file, 1]] }), {})
    expect(a.nodes.slice(1)).toEqual([{ ref: 'hidden:1', kind: 'knowledge', hidden: true }, { ref: 'hidden:2', kind: 'knowledge', hidden: true }])
    expect(a.groups).toEqual([{ kind: 'knowledge', count: 2, shown: 2, states: {} }])
    const text = JSON.stringify(a)
    for (const secret of [ID(7), ID(71), ID(72), 'secret']) expect(text).not.toContain(secret)
  })

  test('a thing whose row is gone since its link was read is left out, with what hung on it', () => {
    const a = answerOf(aWalk(1, { details: (d) => d.items.clear() }), {})
    expect(a.nodes.map((n) => n.ref)).toEqual([SPEC])
    expect(a.edges).toEqual([])
  })
})
