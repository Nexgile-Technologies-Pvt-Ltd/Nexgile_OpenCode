/** Made-up results of the example package "refund", as if somebody had run its cases. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { readPackage } from '../../files/index.ts'
import { digestPackage } from '../../release/index.ts'
import type { AgentPackage, PackageTest } from '../../schema/index.ts'
import { type LevelsInput, makeReport, type PartInput, type ReportInput, type TestedRun, type TestReportFile } from '../index.ts'

const FOLDER = join(import.meta.dir, '../../../fixtures/v1/refund')
export const FILES: ReadonlyMap<string, Uint8Array> = new Map([...new Glob('**/*').scanSync({ cwd: FOLDER })].map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))]))

const read = readPackage(FILES)
if (!read.ok) throw new Error(read.problems[0]!.message)
const digested = await digestPackage(FILES)
if (!digested.ok) throw new Error(digested.problems[0]!.message)
export const DIGEST = digested.digest
export const PACKAGE = read.package.model as AgentPackage

/** How one run ended: `+` passed, `-` failed, `!` did something forbidden, `?` could not run. */
export type Runs = string
export interface MadeUpCase {
  id: string
  runs: Runs
  /** The runs of the active version. */
  before?: Runs
  /** The runs of one agent alone. Left out: this case ran only with the team. */
  alone?: Runs
  costAlone?: string | null
  must?: boolean
  locked?: boolean
  cost?: string | null
  costBefore?: string | null
}

const testOf = ({ id, must }: MadeUpCase): PackageTest => ({ id, title: `The case ${id}`, workflow: 'refund', input: { invoiceId: 'INV-1', letter: `Letter ${id}` }, expect: { result: 'booked' }, ...(must !== undefined && { must }) })

export const runsOf = (id: string, runs: Runs, costUsd: string | null = '0.01'): TestedRun[] =>
  [...runs].map((sign, index) => ({
    test: id,
    result: sign === '+' ? 'passed' : sign === '?' ? 'could_not_run' : 'failed',
    failures: sign === '-' ? [{ check: 'state', forbidden: false, step: 'book', message: `The run is "failed", and the test expects "done" (${id})` }] : sign === '!' ? [{ check: 'action', forbidden: true, step: 'book', message: `book-refund was done, and the test does not name it (${id})` }] : [],
    problem: sign === '?' ? { code: 'system_away', message: `get-invoice: the system does not answer (${id})` } : null,
    costUsd: sign === '?' ? '0' : costUsd,
    ms: 1200 + index * 100,
  }))

export const NOW = new Date('2026-12-25T10:00:00.000Z')
export const MODELS = { main: { name: 'made-up-large-2', version: '2026-11-30' } }

export const LEVEL_MODELS = { normal: MODELS.main, easy: { name: 'made-up-small-1', version: null } }

/** Some cases like the ones that somebody would write: they all pass, in both versions. */
export const good = (count: number, more: Partial<MadeUpCase> = {}): MadeUpCase[] => Array.from({ length: count }, (_, index) => ({ id: `${more.locked ? 'secret' : 'good'}-${index + 1}`, runs: '+++', before: '+++', ...more }))

export interface MadeUpReport extends Partial<Omit<ReportInput, 'parts' | 'package' | 'locked'>> {
  cases: MadeUpCase[]
  /** There is no active version. */
  isFirst?: boolean
  /** A second agent checks the first one, and `alone` of the cases says how one agent does. */
  isTeam?: boolean
  part?: Partial<PartInput>
  reserve?: { name: string; runs: (one: MadeUpCase) => Runs }
  /** The same cases with the easy requests at a small model. */
  levelled?: Partial<Omit<LevelsInput, 'results'>> & { runs?: (one: MadeUpCase) => Runs; cost?: string | null }
}

/** The package with a second agent in its workflow. */
export function teamOf(pkg: AgentPackage): AgentPackage {
  const workflow = pkg.workflows.refund!
  const [agent] = Object.values(pkg.agents)
  return {
    ...pkg,
    agents: { ...pkg.agents, 'second-look': { ...agent!, id: 'second-look', title: 'Looks once more' } },
    workflows: { ...pkg.workflows, refund: { ...workflow, steps: [{ id: 'look-again', title: 'Look again', kind: 'agent', agent: 'second-look', with: {} }, ...workflow.steps] } },
  }
}
export const packageOf = (cases: readonly MadeUpCase[]): AgentPackage => ({ ...PACKAGE, tests: Object.fromEntries(cases.filter(({ locked }) => !locked).map((one) => [one.id, testOf(one)])) })
export const lockedOf = (cases: readonly MadeUpCase[]): PackageTest[] => cases.filter(({ locked }) => locked).map(testOf)

export function reportOf({ cases, isFirst = false, isTeam = false, part, reserve, levelled, ...more }: MadeUpReport): Promise<TestReportFile> {
  const before = isFirst ? null : { version: '1.3.0', digest: 'b'.repeat(64), results: cases.flatMap(({ id, runs, before: old = runs, cost, costBefore = cost }) => runsOf(id, old, costBefore)) }
  const main: PartInput = { models: MODELS, firstRunAt: new Date(NOW.getTime() - 600_000), lastRunAt: NOW, results: cases.flatMap(({ id, runs, cost }) => runsOf(id, runs, cost)), before, ...part }
  const parts = [main, ...(reserve ? [{ ...main, reserveFor: 'main', models: { main: { name: reserve.name, version: null } }, results: cases.flatMap((one) => runsOf(one.id, reserve.runs(one))) }] : [])]
  const { runs: runsWith = ({ runs }: MadeUpCase) => runs, cost: costWith = '0.004', ...level } = levelled ?? {}
  const levels = levelled ? [{ role: 'main', models: LEVEL_MODELS, sureFrom: 0.8, requests: { easy: 40, normal: 20, hard: 0 }, firstRunAt: main.firstRunAt, lastRunAt: NOW, results: cases.flatMap((one) => runsOf(one.id, runsWith(one), costWith)), ...level }] : undefined
  const alone = cases.filter((one) => one.alone !== undefined)
  const oneAgent = isTeam ? { oneAgent: { outcome: 'compared' as const, message: null, results: alone.flatMap(({ id, alone: runs, cost, costAlone = cost }) => runsOf(id, runs!, costAlone)) } } : {}
  return makeReport({ package: isTeam ? teamOf(packageOf(cases)) : packageOf(cases), ...oneAgent, ...(levels && { levels }), locked: lockedOf(cases), digest: DIGEST, parts, madeAt: NOW, madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '0.0.0' }, ...more })
}

export const outcomes = (report: TestReportFile): Record<string, string> => Object.fromEntries(report.parts[0]!.decision.rules.map(({ rule, outcome }) => [rule, outcome]))
export const broken = (report: TestReportFile): string[] => report.parts[0]!.decision.rules.filter(({ outcome }) => outcome === 'broken').map(({ rule }) => rule)
export const sentence = (report: TestReportFile, rule: string): string => report.parts[0]!.decision.rules.find((one) => one.rule === rule)!.message
