/**
 * What was measured with every new part on, beside none of them (RDY-2, #2128): the tests in both modes, and what all parts cost together. Studio and the
 * guide show these numbers. Whoever measures again writes the new ones and the day here, and then `bun run docs` in packages/agent-spec.
 *
 * - The tests: docs/agents/new-parts.md#tests-with-every-part-on
 * - What they cost: `bun infra/load/agents/parts-cost.ts` (docs/agents/sizing.md#with-every-new-part-on)
 */
export const TEST_SUITES = ['runtime', 'console', 'studio', 'packages'] as const
export type TestSuite = (typeof TEST_SUITES)[number]

export interface TestCounts {
  green: number
  red: number
}

/** `none`: with the parts as each test has them, mostly none. `all`: with every part on. */
export const TESTS_IN_BOTH_MODES: { on: string; suites: Readonly<Record<TestSuite, { none: TestCounts; all: TestCounts }>> } = {
  on: '2027-01-01',
  suites: {
    runtime: { none: { green: 7064, red: 0 }, all: { green: 7064, red: 0 } },
    console: { none: { green: 3373, red: 0 }, all: { green: 3373, red: 0 } },
    studio: { none: { green: 1022, red: 0 }, all: { green: 1022, red: 0 } },
    packages: { none: { green: 10708, red: 0 }, all: { green: 10708, red: 0 } },
  },
}

/** One copy of the Runtime at rest, for an area with this many employees and agents. Memory in MiB, times in seconds. */
export const COST_LINES = ['memory', 'start', 'connections', 'queries', 'overview'] as const
export type CostLine = (typeof COST_LINES)[number]

export interface Cost {
  none: number
  all: number
  /** More than this and something is wrong: `allowedCost`. */
  allowed: number
}

/** What all parts together may cost: 150 MiB and 2 seconds more than none, three times the questions to the database, and a page within a second. */
export const allowedCost = (line: CostLine, none: number): number =>
  ({ memory: none + 150, start: none + 2, connections: 40, queries: 3 * none, overview: 1 })[line]

export const COST_OF_ALL_PARTS: { on: string; employees: number; agents: number; lines: Readonly<Record<CostLine, Cost>> } = {
  on: '2026-12-31',
  employees: 1000,
  agents: 100,
  lines: {
    memory: { none: 289.1, all: 299.4, allowed: 439.1 },
    start: { none: 5.41, all: 5.03, allowed: 7.41 },
    connections: { none: 22, all: 22, allowed: 40 },
    queries: { none: 97_442, all: 212_382, allowed: 292_326 },
    overview: { none: 0.07, all: 0.15, allowed: 1 },
  },
}
