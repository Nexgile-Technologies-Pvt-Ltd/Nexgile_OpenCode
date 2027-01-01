/**
 * Which cases of test sets run with the tests of a release (#2412, docs/agents/test-sets.md, "What runs where"). Pure: it works in a process of its own
 * (`run.ts`).
 *
 * The locked cases and the real runs of the project always do. The open cases of another set do when somebody has said so of that set. A set can have
 * 10,000 cases, and each of them runs several times, so one run of the tests has a limited room for them. What has no room is counted for each set, and
 * every page and every answer that names the cases of a release names that number too.
 */
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { StudioSetTests } from '@nexgile/platform-client'
import { STUDIO_TESTS_LIMITS } from '@nexgile/platform-client/schemas/studio-tests'
import type { ReadyCase } from './tasks.ts'

export interface SetOfRelease {
  id: string
  tests: StudioSetTests
  /** Somebody said that its open cases run too. */
  all: boolean
  /** Those that are ready. */
  cases: ReadonlyArray<ReadyCase & { locked: boolean }>
}

export interface CaseOfRelease {
  setId: string
  caseId: string
  /** False: it is locked, and a report and a page have only a number for it. */
  isOpen: boolean
  test: PackageTest
}

export interface RunsWithRelease {
  /** In the order of the sets and of their cases. */
  runs: CaseOfRelease[]
  /** By the ids of the sets: open cases that should run and have no room. */
  noRoom: Record<string, number>
}

/** A case of these sets as a test of the newest version. Null: that version does not have what it tests. */
type AsTest = (tests: StudioSetTests, one: ReadyCase) => PackageTest | null

const isWhole = ({ all, tests }: Pick<SetOfRelease, 'all' | 'tests'>): boolean => all || tests.kind === 'runs'
const bytesOf = (test: PackageTest): number => Buffer.byteLength(JSON.stringify(test))

export function casesWithRelease(sets: readonly SetOfRelease[], asTest: AsTest, room: { cases: number; bytes: number } = { cases: STUDIO_TESTS_LIMITS.releaseCases, bytes: STUDIO_TESTS_LIMITS.releaseBytes }): RunsWithRelease {
  const made = sets.map((set) => set.cases.flatMap((one): CaseOfRelease[] => {
    if (!one.locked && !isWhole(set)) return []
    const test = asTest(set.tests, one)
    return test ? [{ setId: set.id, caseId: one.id, isOpen: !one.locked, test }] : []
  }))
  const chosen = new Set<CaseOfRelease>()
  let [cases, bytes] = [room.cases, room.bytes]
  const asks = made.map((all, index) => all.filter((one) => {
    if (one.isOpen && sets[index]!.tests.kind !== 'runs') return true
    chosen.add(one)
    cases -= 1
    bytes -= bytesOf(one.test)
    return false
  }))
  // one of each set in turn, so that a large set leaves room for the others. The id of a case is made from what is in it, so these are a sample
  for (let nth = 0; asks.some((all) => nth < all.length); nth++) {
    for (const all of asks) {
      const one = all[nth]
      if (!one || cases <= 0) continue
      const size = bytesOf(one.test)
      if (size > bytes) continue
      chosen.add(one)
      cases -= 1
      bytes -= size
    }
  }
  return {
    runs: made.flatMap((all) => all.filter((one) => chosen.has(one))),
    noRoom: Object.fromEntries(asks.flatMap((all, index) => {
      const left = all.filter((one) => !chosen.has(one)).length
      return left > 0 ? [[sets[index]!.id, left]] : []
    })),
  }
}
