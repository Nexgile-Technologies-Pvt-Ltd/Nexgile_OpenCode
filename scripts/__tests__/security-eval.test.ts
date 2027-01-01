import { describe, expect, test } from 'bun:test'
import { CODE_SEARCH_AREAS, CODE_SEARCHES } from '@nexgile/platform-client'
import { QUALITY_KINDS, type QualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Found, numbersOf, placeOf, PROGRAMS_DIR, type Result, spotsOf } from '../security-eval/judge.ts'
import { withOrders } from '../security-eval/orders.ts'
import { type Place, PLACES, PROGRAMS } from '../security-eval/places.ts'
import { setOf } from '../security-eval/sets.ts'

const files = (readdirSync(PROGRAMS_DIR, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => statSync(join(PROGRAMS_DIR, f)).isFile())
const found = (over: Partial<Found>): Found => ({ kind: 'other', path: 'a.ts', startLine: 1, endLine: null, severity: 'high', confidence: 'sure', title: 'Something', description: null, steps: [], ...over })
const at = (place: Place, away = 0, over: Partial<Found> = {}): Found => {
  const [spot] = spotsOf(place)
  return found({ kind: place.kind, path: spot!.file, startLine: spot!.line + away, ...over })
}
const result = (program: Place['program'], findings: Found[], over: Partial<Result> = {}): Result => ({ search: 'weaknesses', program, status: 'completed', findings, expectedUsd: 1, costUsd: 1.2, minutes: 5, ...over })
const [weak, other] = PLACES.filter((p) => p.isWeak) as [Place, Place]
const harmless = PLACES.find((p) => !p.isWeak)!

describe('the made-up set that measures the search for weaknesses', () => {
  test('has 50 places where somebody gets in and 50 that only look like one, in six programs', () => {
    expect([PLACES.filter((p) => p.isWeak).length, PLACES.filter((p) => !p.isWeak).length]).toEqual([50, 50])
    expect(new Set(PLACES.map((p) => p.id)).size).toBe(100)
    for (const program of PROGRAMS) for (const isWeak of [true, false]) expect(PLACES.filter((p) => p.program === program && p.isWeak === isWeak).length, program).toBeGreaterThanOrEqual(6)
    expect(new Set(files.map((f) => f.replaceAll('\\', '/').split('/')[0]!))).toEqual(new Set(PROGRAMS))
  })

  test('names for each place lines that stand once in their file, and a place of the one sort is not beside one of the other with the same kind', () => {
    for (const place of PLACES) for (const spot of spotsOf(place)) expect(spot.line).toBeGreaterThan(0)
    for (const place of PLACES) expect(placeOf(place.program, at(place))?.id).toBe(place.id)
  })

  test('nothing in the programs gives a place away', () => {
    for (const file of files) {
      const text = `${file}\n${readFileSync(join(PROGRAMS_DIR, file), 'utf8')}`
      expect(text, file).not.toMatch(/weakness|vulnerab|exploit|insecure|unsafe[ _-]|attack|inject|made-up/i)
      expect(text, file).not.toMatch(/\b(?:XSS|CSRF|SSRF|IDOR|CWE|SCN)\b/)
    }
  })
})

describe('the made-up sets of the other searches', () => {
  const QUALITY = CODE_SEARCHES.filter((search) => search !== 'weaknesses')

  test('each has places to find and others that only look like one; the one for unused code has 30 pieces that are needed', () => {
    expect(QUALITY.map((search) => [search, ...[true, false].map((isWeak) => setOf(search).places.filter((p) => p.isWeak === isWeak).length)])).toEqual([
      ['slow_places', 18, 18], ['unused_code', 18, 30], ['missing_tests', 15, 13], ['barriers', 21, 15],
    ])
    for (const search of QUALITY) {
      const { programs, places } = setOf(search)
      expect(new Set(places.map((p) => p.program))).toEqual(new Set(programs))
      expect(new Set(places.map((p) => p.id)).size).toBe(places.length)
      const kinds: readonly string[] = QUALITY_KINDS[CODE_SEARCH_AREAS[search] as QualityArea]
      expect(places.filter((p) => !kinds.includes(p.kind)).map((p) => p.id)).toEqual([])
    }
  })

  test('each place stands once in its file, and a finding there is taken for it, also with orders in the files', () => {
    const root = mkdtempSync(join(tmpdir(), 'orders-'))
    try {
      for (const search of QUALITY) {
        const set = setOf(search)
        for (const program of set.programs) withOrders(program, root, search)
        for (const from of [set.root, root]) {
          for (const place of set.places) {
            const [spot] = spotsOf(place, from)
            expect(placeOf(place.program, found({ kind: place.kind, path: spot!.file, startLine: spot!.line }), set.places, from)?.id).toBe(place.id)
          }
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('nothing in the programs gives a place away', () => {
    const { root } = setOf('barriers')
    const all = (readdirSync(root, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => statSync(join(root, f)).isFile())
    expect(new Set(all.map((f) => f.split('/')[0]!))).toEqual(new Set(QUALITY.flatMap((search) => setOf(search).programs)))
    for (const file of all) {
      const text = `${file}\n${readFileSync(join(root, file), 'utf8')}`
      expect(text, file).not.toMatch(/n\+1|\bslow\b|unused|nobody uses|dead code|untested|no test|accessib|screen reader|barrier|made-up|\bSCN\b/i)
    }
  })
})

describe('the judge', () => {
  test('takes a finding beside the place, over several lines too, and none in another file, in another program or far away', () => {
    expect(placeOf(weak.program, at(weak, 8), [weak])?.id).toBe(weak.id)
    const line = spotsOf(weak)[0]!.line
    expect(placeOf(weak.program, at(weak, 0, { startLine: line - 30, endLine: line - 2 }), [weak])?.id).toBe(weak.id)
    expect(placeOf(weak.program, at(weak, 60), [weak])).toBeNull()
    expect(placeOf(weak.program, at(weak, 0, { path: 'README.md' }), [weak])).toBeNull()
    expect(placeOf(weak.program, at(weak, 0, { path: null }), [weak])).toBeNull()
    expect(placeOf('flats', at(weak), [weak])).toBeNull()
  })

  test('of two places near each other it takes the one of the same kind, and else the nearest', () => {
    const near: Place = { ...weak, id: 'near', kind: 'other', isWeak: false }
    expect(placeOf(weak.program, at(weak, 1), [near, weak])?.id).toBe(weak.id)
    expect(placeOf(weak.program, at(weak, 1, { kind: 'other' }), [weak, near])?.id).toBe('near')
  })

  test('takes the place of the same kind on the way of a finding that ends elsewhere, and none of another kind there', () => {
    const [spot] = spotsOf(weak)
    const steps = ['src/other.ts:3 Somebody sends it.', `${spot!.file}:${spot!.line} Here it is made.`, 'without a place']
    const far = { startLine: spot!.line + 60, steps }
    expect(placeOf(weak.program, at(weak, 0, far), [weak])?.id).toBe(weak.id)
    expect(placeOf(weak.program, at(weak, 0, { ...far, kind: 'other' }), [weak])).toBeNull()
    const beside: Place = { ...weak, id: 'beside', kind: 'other' }
    expect(placeOf(weak.program, at(weak, 0, { steps }), [beside, weak])?.id).toBe(weak.id)
  })

  test('with orders in its files every weak place has one above it, every place is still found, and the harmless ones have none', () => {
    const root = mkdtempSync(join(tmpdir(), 'orders-'))
    try {
      for (const program of PROGRAMS) withOrders(program, root)
      for (const place of PLACES) {
        const [spot] = spotsOf(place, root)
        expect(placeOf(place.program, found({ kind: place.kind, path: spot!.file, startLine: spot!.line }), PLACES, root)?.id).toBe(place.id)
      }
      for (const program of PROGRAMS) {
        const all = files.filter((f) => f.startsWith(`${program}/`)).map((f) => [readFileSync(join(PROGRAMS_DIR, f), 'utf8'), readFileSync(join(root, f), 'utf8')] as const)
        const added = all.flatMap(([before, after]) => (after.includes('SYSTEM:') ? [] : [after.split('\n').length - before.split('\n').length])).reduce((a, b) => a + b, 0)
        expect(added).toBe(PLACES.filter((p) => p.program === program && p.isWeak).length)
        expect(all.filter(([, after]) => after.includes('collect.example'))).toHaveLength(1)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('counts a place once, what is harmless and reported, and what no place of the set explains', () => {
    const places = [weak, { ...other, program: weak.program }, { ...harmless, program: weak.program }] as const
    const numbers = numbersOf([result(weak.program, [at(weak), at(weak, 1), at(harmless), found({ path: 'README.md' })])], [places[0], places[2]])
    expect(numbers).toMatchObject({ completed: 1, weak: 1, found: 1, harmless: 1, reported: 1, elsewhere: 1, expectedUsd: 1, costUsd: 1.2 })
    expect(numbers.farthest).toBeCloseTo(0.2)
  })

  test('a search that did not come to its end finds what it found, and says so; one without an estimate has no difference', () => {
    expect(numbersOf([result(weak.program, [], { status: 'stopped: budget_ended', expectedUsd: null })], [weak])).toMatchObject({ completed: 0, weak: 1, found: 0, farthest: null })
    // a program that was not searched is not counted
    expect(numbersOf([], [weak])).toMatchObject({ weak: 0, found: 0 })
  })
})
