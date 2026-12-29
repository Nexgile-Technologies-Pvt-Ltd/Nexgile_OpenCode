/** OLD-2, the pure parts: what the looks make of a piece, what is kept of it when the code changes, the batches and the estimate. */
import { describe, expect, test } from 'bun:test'
import type { CodeSortKind } from '@nexgile/platform-client'
import { BATCH_CHARS, BATCH_PIECES, firstBatch } from '../batches.ts'
import { ASSUMED } from '../../agent-jobs/token-price.ts'
import { estimateOf, MEASURED_FROM } from '../estimate.ts'
import { copied, moved, newPieces, readAgain, verdictOf, whyOf, withLook } from '../pieces.ts'
import { numbersOf } from '../service.ts'
import type { Counted, Look, PieceRow } from '../store.ts'

const FILE = { id: 'f1', path: 'cobol/PAY.cbl' }
const program = (paragraphs: Record<string, string>): string =>
  ['       PROCEDURE DIVISION.', ...Object.entries(paragraphs).flatMap(([name, code]) => [`       ${name}.`, `           ${code}.`]), ''].join('\n')
const cut = (paragraphs: Record<string, string>, file = FILE) => newPieces(file, 'r1', program(paragraphs))
const look = (kind: CodeSortKind, why = `${kind}, it says`): Look => ({ kind, why })
const sure = (kind: CodeSortKind, isSure = true) => ({ ...look(kind), sure: isSure })
const said = (first: Look | null, second: Look | null, third: (Look & { sure: boolean }) | null = null, tries: [number, number, number] = [0, 0, 0]) => ({ first, firstTries: tries[0], second, secondTries: tries[1], third, thirdTries: tries[2] })
const settled = (p: PieceRow, kind: CodeSortKind): PieceRow => withLook(withLook(p, 1, sure(kind)), 2, sure(kind))
const byPerson = (p: PieceRow, kind: CodeSortKind): PieceRow => ({ ...p, state: 'settled', kind, settledBy: 'person', decidedBy: 'eve', decidedAt: new Date(0) })
const named = (pieces: readonly PieceRow[], name: string) => pieces.find((p) => p.name === name)!

const [B, T, M] = [look('business'), look('technical'), look('mixed')]

describe('the verdict', () => {
  const cases: Array<[string, Parameters<typeof verdictOf>[0], string]> = [
    ['nobody was asked', said(null, null), 'waiting'],
    ['one answered', said(B, null), 'waiting'],
    ['one answered, the other gave nothing usable once', said(B, null, null, [0, 1, 0]), 'waiting'],
    ['both say the same', said(M, M), 'mixed by two'],
    ['they differ', said(B, T), 'waiting'],
    ['business and mixed differ too', said(B, M), 'waiting'],
    ['the third is sure and agrees with the first', said(B, T, sure('business')), 'business by three'],
    ['the third is sure and agrees with the second', said(B, T, sure('technical')), 'technical by three'],
    ['the third is not sure', said(B, T, sure('business', false)), 'person'],
    ['the third says something else', said(B, T, sure('mixed')), 'person'],
    ['the third gave nothing usable once', said(B, T, null, [0, 0, 1]), 'waiting'],
    ['the third gave nothing usable twice', said(B, T, null, [0, 0, 2]), 'person'],
    ['one gave nothing usable twice: the third is asked', said(null, T, null, [2, 0, 0]), 'waiting'],
    ['and decides with the other one', said(null, T, sure('technical'), [2, 0, 0]), 'technical by three'],
    ['and does not decide alone', said(null, T, sure('business'), [2, 0, 0]), 'person'],
    ['neither gave anything usable', said(null, null, null, [2, 2, 0]), 'person'],
    ['one is asked again, the other is done', said(null, null, null, [2, 1, 0]), 'waiting'],
  ]
  for (const [name, looks, wanted] of cases) {
    test(`${name}: ${wanted}`, () => {
      const v = verdictOf(looks)
      expect(v.state === 'settled' ? `${v.kind} by ${v.settledBy}` : v.state).toBe(wanted)
      expect([v.kind === null, v.settledBy === null]).toEqual([v.state !== 'settled', v.state !== 'settled'])
    })
  }

  test('a look is written once, a miss is counted, and what a person decided stays', () => {
    const [piece] = cut({ 'A-FEE': 'ADD 5 TO FEE' }) as [PieceRow]
    const one = withLook(piece, 1, sure('business'))
    expect(one).toMatchObject({ first: look('business'), state: 'waiting' })
    // only the third says how sure it is
    expect(one.first).not.toHaveProperty('sure')
    expect(withLook(one, 1, sure('technical')).first).toEqual(look('business'))
    expect(withLook(one, 2, null)).toMatchObject({ second: null, secondTries: 1, state: 'waiting' })
    expect(withLook(withLook(one, 2, null), 2, null)).toMatchObject({ secondTries: 2, state: 'waiting' })
    const decided = byPerson(piece, 'mixed')
    expect(settled(decided, 'technical')).toMatchObject({ kind: 'mixed', settledBy: 'person', state: 'settled', decidedBy: 'eve', first: look('technical'), second: look('technical') })
    // the third too: the first answer that came counts
    const open = withLook(one, 2, sure('technical'))
    const third = withLook(open, 3, sure('mixed'))
    expect([third.third, third.state]).toEqual([sure('mixed'), 'person'])
    expect(withLook(third, 3, sure('business'))).toMatchObject({ third: sure('mixed'), state: 'person', kind: null })
    // what came in is not changed
    expect(piece.first).toBeNull()
  })

  test('why: the sentence of an agent that said the same, and none when nobody did', () => {
    const of = (kind: CodeSortKind | null, ...looks: Parameters<typeof said>) => whyOf({ ...said(...looks), kind })
    expect(of('business', look('business', 'one'), look('technical', 'two'), { ...look('business', 'three'), sure: true })).toBe('three')
    expect(of('technical', look('business', 'one'), look('technical', 'two'), { ...look('business', 'three'), sure: true })).toBe('two')
    expect(of('mixed', look('business', 'one'), look('technical', 'two'))).toBeNull()
    expect(of(null, look('business', 'one'), look('technical', 'two'))).toBeNull()
  })
})

describe('code that changes', () => {
  const before = cut({ 'A-FEE': 'ADD 5 TO FEE', 'B-OPEN': 'OPEN INPUT X', 'C-CLOSE': 'CLOSE X' }).map((p) => settled(p, p.name === 'A-FEE' ? 'business' : 'technical'))

  test('one paragraph: the others keep their rows, at their new lines', () => {
    const now = cut({ 'A-FEE': 'ADD 6 TO FEE', 'B-OPEN': 'OPEN INPUT X', 'C-CLOSE': 'CLOSE X' })
    const { pieces, loose } = readAgain(before, now)
    expect(pieces.map((p) => [p.name, p.state, before.some((b) => b.id === p.id)])).toEqual([['A-FEE', 'waiting', false], ['B-OPEN', 'settled', true], ['C-CLOSE', 'settled', true]])
    expect(loose.map((p) => [p.name, p.fileId])).toEqual([['A-FEE', null]])
  })

  test('a new first paragraph, another order, other spacing and card numbers sort nothing again', () => {
    const { pieces } = readAgain(before, cut({ '0-NEW': 'ADD 1 TO Y', 'C-CLOSE': 'CLOSE  X', 'B-OPEN': 'OPEN INPUT X', 'A-FEE': 'ADD 5 TO    FEE' }))
    expect(pieces.map((p) => [p.name, p.state, p.ordinal])).toEqual([['0-NEW', 'waiting', 1], ['C-CLOSE', 'settled', 2], ['B-OPEN', 'settled', 3], ['A-FEE', 'settled', 4]])
  })

  test('two paragraphs that say the same keep what each of them was', () => {
    const same = newPieces({ id: 'f', path: 'a.ts' }, 'r1', 'function one() {\n  add(1)\n  add(2)\n}\n\nfunction two() {\n  add(1)\n  add(2)\n}\n')
    const old = [byPerson(same[0]!, 'business'), settled(same[1]!, 'technical')].map((p) => ({ ...p, wordsHash: 'x'.repeat(64) }))
    // the other way round in the file: the name says which is which
    const now = [same[1]!, same[0]!].map((p, i) => ({ ...p, id: `n${i}`, wordsHash: 'x'.repeat(64) }))
    expect(readAgain(old, now).pieces.map((p) => [p.name, p.kind, p.settledBy, p.id])).toEqual([['two', 'technical', 'two', old[1]!.id], ['one', 'business', 'person', old[0]!.id]])
    // a new one that says the same stands before the one that was there: what is known stays with the name
    const third = { ...now[0]!, id: 'n9', name: 'three' }
    expect(readAgain([old[0]!], [third, now[1]!]).pieces.map((p) => [p.name, p.state, p.id])).toEqual([['three', 'waiting', 'n9'], ['one', 'settled', old[0]!.id]])
    // one is left: it stays, and the other one is loose
    const less = readAgain(old, [now[1]!])
    expect([less.pieces.map((p) => p.kind), less.loose.map((p) => p.name)]).toEqual([['business'], ['two']])
  })

  test('a paragraph in another file gets what is known of it, a decision too; one that was looked at there keeps its own', () => {
    const loose = [byPerson(before[0]!, 'mixed'), before[1]!].map((p) => ({ ...p, fileId: null }))
    const there = cut({ 'A-FEE': 'ADD 5 TO FEE', 'B-OPEN': 'OPEN INPUT X' }, { id: 'f2', path: 'cobol/NEW.cbl' })
    const got = moved(loose, [there[0]!, settled(there[1]!, 'business')])
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ id: there[0]!.id, fileId: 'f2', kind: 'mixed', settledBy: 'person', decidedBy: 'eve' })
    // nothing is known of what waited: there is nothing to take along
    expect(moved([{ ...there[0]!, fileId: null }], [cut({ 'A-FEE': 'ADD 5 TO FEE' })[0]!])).toEqual([])
    // one decision goes to one place
    const twice = [there[0]!, { ...there[0]!, id: 'again' }]
    expect(moved(loose, twice)).toHaveLength(1)
  })

  test('the same code at another place gets what the agents said, never what a person said', () => {
    const from = byPerson(settled(before[0]!, 'business'), 'technical')
    const to = named(cut({ 'Z-FEE': 'ADD 5 TO FEE' }), 'Z-FEE')
    expect(copied(to, from)).toMatchObject({ id: to.id, name: 'Z-FEE', kind: 'business', settledBy: 'two', decidedBy: null, decidedAt: null })
  })

  test('a file without code any more has no pieces', () => {
    expect(readAgain(before, []).loose).toHaveLength(3)
    expect(newPieces(FILE, 'r1', '')).toEqual([])
  })
})

describe('batches and money', () => {
  test('a job has at most 30 pieces and 40,000 characters, and always one', () => {
    const of = (...chars: number[]) => chars.map((c) => ({ chars: c }))
    expect(firstBatch(of(...Array.from({ length: 50 }, () => 10)))).toHaveLength(BATCH_PIECES)
    expect(firstBatch(of(...Array.from({ length: 50 }, () => 10)), 10)).toHaveLength(10)
    expect(firstBatch(of(BATCH_CHARS / 2, BATCH_CHARS / 2, 1))).toHaveLength(2)
    expect(firstBatch(of(BATCH_CHARS * 2, 1))).toHaveLength(1)
    expect(firstBatch([])).toEqual([])
  })

  test('the estimate: a range, then what the jobs cost', () => {
    const left = { looks: 200, chars: 1_000_000, thirds: 0 }
    expect(estimateOf({ looks: 0, chars: 0, thirds: 0 }, [])).toBeNull()
    expect(estimateOf(left, [])).toEqual({ lowUsd: 0.12, highUsd: 2.33, measured: false })
    const job = { chars: 10_000, pieces: 10, costUsd: 0.02 }
    expect(estimateOf(left, Array(MEASURED_FROM - 1).fill(job))!.measured).toBe(false)
    // as much for each token as these jobs, with the third looks and a part more or less
    expect(estimateOf(left, Array(MEASURED_FROM).fill(job))).toEqual({ lowUsd: 0.54, highUsd: 0.99, measured: true })
    // only third looks are left: no fourth one follows them
    expect(estimateOf({ looks: 5, chars: 100_000, thirds: 5 }, [])).toEqual({ lowUsd: 0.01, highUsd: 0.12, measured: false })
    expect(ASSUMED.low).toBeLessThan(ASSUMED.high)
  })

  test('the estimate: each piece gets an answer, so long pieces cost less than as many characters in short ones, also when it is measured on the others', () => {
    const [long, short] = [{ looks: 20, chars: 400_000, thirds: 0 }, { looks: 2_000, chars: 400_000, thirds: 0 }]
    expect(estimateOf(short, [])!.highUsd).toBeGreaterThan(10 * estimateOf(long, [])!.highUsd)
    const ofShort = Array(4).fill({ chars: 6_000, pieces: 30, costUsd: 0.0075 }) as Array<{ chars: number; pieces: number; costUsd: number }>
    expect(estimateOf(short, ofShort)!.highUsd).toBeGreaterThan(10 * estimateOf(long, ofShort)!.highUsd)
  })

  test('the estimate holds what a real sorting cost (bench/old-systems)', () => {
    const holds = (left: { looks: number; chars: number }, cost: number) => {
      const { lowUsd, highUsd } = estimateOf({ ...left, thirds: 0 }, [])!
      expect([lowUsd <= cost, cost <= highUsd]).toEqual([true, true])
    }
    // three modules of an old accounting program in Perl: 36 pieces of up to 250 lines, 22 of them read by a third agent
    holds({ looks: 72, chars: 258_636 }, 0.0565)
  })
})

describe('the numbers', () => {
  const row = (c: Partial<Counted>): Counted => ({ sortId: 's', state: 'settled', kind: null, settledBy: null, pieces: 0, lines: 0, unanswered: 0, ...c })

  test('of pieces and of lines, with the share of what is settled only', () => {
    const n = numbersOf([
      row({ kind: 'business', settledBy: 'two', pieces: 1, lines: 60 }),
      row({ kind: 'mixed', settledBy: 'person', pieces: 1, lines: 10 }),
      row({ kind: 'technical', settledBy: 'two', pieces: 3, lines: 20 }),
      row({ kind: 'technical', settledBy: 'three', pieces: 1, lines: 10 }),
      row({ state: 'waiting', pieces: 7, lines: 700 }),
      row({ state: 'person', pieces: 2, lines: 5 }),
    ])
    expect(n).toEqual({
      all: { pieces: 15, lines: 805 },
      kinds: { business: { pieces: 1, lines: 60 }, technical: { pieces: 4, lines: 30 }, mixed: { pieces: 1, lines: 10 } },
      settledBy: { two: { pieces: 4, lines: 80 }, three: { pieces: 1, lines: 10 }, person: { pieces: 1, lines: 10 } },
      waiting: { pieces: 7, lines: 700 },
      person: { pieces: 2, lines: 5 },
      businessShare: { pieces: 33.3, lines: 70 },
    })
  })

  test('of nothing, and of pieces without a line of code', () => {
    expect(numbersOf([])).toMatchObject({ all: { pieces: 0, lines: 0 }, businessShare: null })
    expect(numbersOf([row({ kind: 'technical', settledBy: 'two', pieces: 2 })]).businessShare).toEqual({ pieces: 0, lines: 0 })
  })
})
