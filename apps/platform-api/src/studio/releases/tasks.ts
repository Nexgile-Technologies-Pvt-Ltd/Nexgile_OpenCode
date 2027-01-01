/**
 * What a release needs a whole package for (STU-8): the check, the test report against the files, the statement that is signed, and the
 * file. Pure, and in a process of its own (`run.ts`): a package can have 20 MB and a report 10 MB.
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { appsNamed } from '@nexgile/agent-spec/apps'
import { checkPackage } from '@nexgile/agent-spec/check'
import { bytesOfWords, type PackageModel, readPackage } from '@nexgile/agent-spec/files'
import { packPackage, prepareRelease, readReleaseFiles, sha256, verifyRelease } from '@nexgile/agent-spec/release'
import { sayWhat } from '@nexgile/agent-spec/fairness'
import { allOffersOf, type PackageOffer } from '@nexgile/agent-spec/others'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { seesPeople } from '@nexgile/agent-spec/judges'
import { checkReport, comparedGroupsOf, comparedWithOneAgent, judgesBeside, judgesOf, mainPart, readReport, variantsOf, withException, writeReport, type ReportCase, type Rule, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { type TrialOf, trialOf } from '@nexgile/agent-spec/trial'
import type { StudioFinding, StudioReportRefusal, StudioTestReport } from '@nexgile/platform-client'
import { STUDIO_RELEASE_LIMITS as L } from '@nexgile/platform-client/schemas/studio-releases'
import { findingJson } from '../reading/finding.ts'
import { keptOf, type KeptNumbers } from '../trend/numbers.ts'
import { failuresOf, type Failures } from './failures.ts'
import { cameOf, type CasesOfRelease, type RowOfRelease, rowsIn, sayOfRow } from './rows.ts'

export type Texts = Array<[path: string, content: string]>

export type ReleaseTask =
  /** The check of the package, and what a test report proves about it. With what the project tests beside its files. */
  | ({ task: 'look'; files: Texts; digest: string; report: Uint8Array | null; now: number } & Pick<CasesOfRelease, 'locked'> & Partial<CasesOfRelease>)
  /** What a report says, for one that was used already. */
  | { task: 'show'; report: Uint8Array; now: number }
  /** What stays of a report for the trend over all versions (QUA-6). */
  | { task: 'numbers'; report: Uint8Array }
  /** What the assistant reads of a report: the cases that did not pass, and why (#1767). */
  | ({ task: 'failures'; files: Texts; report: Uint8Array } & Partial<CasesOfRelease>)
  /** What has to be signed. */
  | { task: 'prepare'; files: Texts; report: Uint8Array | null; releasedBy: string; now: number }
  /** The one file, read again as somebody else reads it who has only the public key. */
  | { task: 'pack'; files: Texts; report: Uint8Array | null; envelope: Uint8Array; key: { name: string; publicKey: string } }
  /** What a release needs in a Runtime, and what of that a trial has (HST-2). */
  | { task: 'trial'; archive: Uint8Array }
  /** The report with one more exception. */
  | { task: 'allow'; report: Uint8Array; rule: Rule; person: string; reason: string; until: string }

/** A report without what only the database knows of it. */
export type ShownReport = Omit<StudioTestReport, 'id' | 'source' | 'addedBy' | 'addedAt'>

export interface Looked {
  /** Null: the package does not say it, or not in the right form. */
  package: { name: string; version: string } | null
  /** Errors of the check. At most `STUDIO_RELEASE_LIMITS.findings` of them are named. */
  errors: number
  findings: StudioFinding[]
  /** The same for its warnings. */
  warnings: number
  warned: StudioFinding[]
  /** Those that only say that an entry of the map is not approved in its file. */
  notApproved: Array<{ file: string; finding: StudioFinding }>
  /** The ready connections that the package has, by their ids. */
  apps: string[]
  /** The first thing in the package that says something about people (EVA-2). Null: no agent sees any. */
  seesPeople: string | null
  /** Null: there is no report, or it cannot be read. */
  report: ShownReport | null
  /** What stays of it for the trend (QUA-6). */
  kept: KeptNumbers | null
  /** What came out of the open cases of test sets that ran with it (#2412). */
  came: ReturnType<typeof cameOf>
  /** Why the report proves nothing about these files now. */
  reasons: Array<{ code: StudioReportRefusal; message: string }>
}

export type Prepared = { ok: true; envelope: Uint8Array; toSign: Uint8Array } | { ok: false; message: string }
/** `offers`: its flows and agents that say which other packages may use them (FLW-5). */
export type Packed = { ok: true; archive: Uint8Array; digest: string; offers: PackageOffer[] } | { ok: false; message: string }
export type Allowed = { ok: true; report: Uint8Array } | { ok: false; message: string }

export type ReleaseResult<T extends ReleaseTask> = T extends { task: 'look' } ? Looked : T extends { task: 'show' } ? ShownReport | null : T extends { task: 'numbers' } ? KeptNumbers | null : T extends { task: 'failures' } ? Failures | null : T extends { task: 'prepare' } ? Prepared : T extends { task: 'pack' } ? Packed : T extends { task: 'trial' } ? TrialOf | null : Allowed

const bytesOf = (files: Texts): Map<string, Uint8Array> => new Map(files.map(([path, content]) => [path, bytesOfWords(content)]))

export async function runReleaseTask<T extends ReleaseTask>(task: T): Promise<ReleaseResult<T>>
export async function runReleaseTask(task: ReleaseTask): Promise<Looked | ShownReport | KeptNumbers | Failures | Prepared | Packed | TrialOf | Allowed | null> {
  switch (task.task) {
    case 'look':
      return look(task)
    case 'show': {
      const read = readReport(task.report)
      return read.ok ? showReport(read.report, task.now) : null
    }
    case 'numbers': {
      const read = readReport(task.report)
      return read.ok ? keptOf(read.report) : null
    }
    case 'failures': {
      const [read, { model }] = [readReport(task.report), readPackage(bytesOf(task.files)).package]
      return read.ok ? failuresOf(read.report, model, await rowsIn(read.report, { tests: {}, judges: {}, ...(model as Partial<AgentPackage>) }, { locked: task.locked ?? [], rows: task.rows ?? [] }), task.locked) : null
    }
    case 'prepare': {
      const made = await prepareRelease({ files: bytesOf(task.files), ...(task.report && { report: task.report }), released_by: task.releasedBy, time: new Date(task.now) })
      return made.ok ? { ok: true, envelope: made.envelope, toSign: made.to_sign } : { ok: false, message: sayProblems(made.problems) }
    }
    case 'pack':
      return pack(task)
    case 'trial': {
      const read = await readReleaseFiles(task.archive)
      return read.ok ? trialOf(read.model) : null
    }
    case 'allow':
      return allow(task)
  }
}

const sayProblems = (problems: ReadonlyArray<{ file: string; message: string }>): string => problems.slice(0, 5).map(({ file, message }) => (file === '' ? message : `${file}: ${message}`)).join(' ')

// ── the check and the report ─────────────────────────────────────────────────

const WAITS_FOR_AN_APPROVAL: ReadonlySet<string> = new Set(['WRITE_NOT_APPROVED', 'READ_NOT_APPROVED'])

const NO_PARTS = { agents: {}, reads: {}, actions: {}, objects: {}, tests: {}, judges: {} }
async function look({ files, digest, report: bytes, locked, rows = [], now }: Extract<ReleaseTask, { task: 'look' }>): Promise<Looked> {
  const all = bytesOf(files)
  const read = readPackage(all)
  const check = checkPackage(read, { cedar, apps: ALL_FACTS, most: Infinity })
  const { findings } = check
  const errors = findings.filter(({ severity }) => severity === 'error')
  const warnings = findings.filter(({ severity }) => severity === 'warning')
  const own = errors.filter(({ code }) => !WAITS_FOR_AN_APPROVAL.has(code))
  const manifest = (read.package.model as PackageModel).manifest
  const base = {
    package: manifest ? { name: manifest.name, version: manifest.version } : null,
    // more errors than the check keeps: nobody knows what the others are
    errors: own.length + check.errors - errors.length,
    findings: own.slice(0, L.findings).map(findingJson),
    warnings: check.warnings,
    warned: warnings.slice(0, L.findings).map(findingJson),
    apps: appsNamed(read.package.model as Partial<AgentPackage>),
    seesPeople: seesPeople({ ...NO_PARTS, ...(read.package.model as Partial<AgentPackage>) }),
    notApproved: errors.filter(({ code }) => WAITS_FOR_AN_APPROVAL.has(code)).slice(0, L.entries).map((one) => ({ file: one.file, finding: findingJson(one) })),
  }
  if (!bytes) return { ...base, report: null, kept: null, came: [], reasons: [] }
  const shown = readReport(bytes)
  if (!shown.ok) return { ...base, report: null, kept: null, came: [], reasons: [{ code: 'not_a_report', message: shown.message }] }
  // a package with files that nobody can read has no tests that somebody could have run
  if (!read.ok) return { ...base, report: showReport(shown.report, now), kept: null, came: [], reasons: [{ code: 'another_package', message: 'Files of this version cannot be read, so no tests ran with it. Repair them, and run the tests again.' }] }
  const pkg = read.package.model as AgentPackage
  const answer = await checkReport({ report: bytes, package: pkg, digest, locked: locked as PackageTest[], now: new Date(now) })
  const honest = answer.report ?? shown.report
  const known = await rowsIn(honest, pkg, { locked, rows })
  return { ...base, report: showReport(honest, now, known, known.size === 0 && rows.length > 0), kept: keptOf(shown.report), came: cameOf(honest, known), reasons: answer.ok ? [] : answer.reasons.slice(0, 20) }
}

const DAY_MS = 86_400_000

/** A report as a page shows it. Pure. `rows`: the open cases of test sets in it, by their numbers. `withOpen`: the project has some, and those of the report are others. */
export function showReport(report: TestReportFile, now: number, rows: ReadonlyMap<string, RowOfRelease> = new Map(), withOpen = false): ShownReport {
  const main = mainPart(report)
  const bad = main.cases.filter(({ runs }) => runs.length === 0 || runs.some(({ result }) => result !== 'passed'))
  const inOrder = [...bad.filter(({ must }) => must), ...bad.filter(({ must }) => !must)]
  return {
    result: report.result,
    reasons: [],
    testedAt: main.first_run_at,
    ageDays: Math.max(0, Math.floor((now - Date.parse(main.first_run_at)) / DAY_MS)),
    countsDays: { report: report.rules.max_age_days, organization: null },
    models: Object.entries(main.models).slice(0, 100).map(([role, { name, version }]) => ({ role, name, version })),
    reserves: report.parts.flatMap(({ reserve_for: role, models, decision }) => (role === null ? [] : [{ role, name: models[role]?.name ?? '', passed: decision.result === 'passed' }])),
    rules: main.decision.rules.map(({ rule, outcome, message, cases }) => ({ rule, outcome, message, cases: cases.slice(0, 20) })),
    exceptions: report.exceptions.map(({ rule, person, reason, until }) => ({ rule, person, reason, until })),
    counts: { cases: report.test_set.cases, must: report.test_set.must, locked: report.test_set.locked - rows.size, runs: main.cases.reduce((sum, { runs }) => sum + runs.length, 0), ...(rows.size > 0 && { rows: rows.size }), ...(withOpen && report.test_set.locked > 0 && { withOpen }) },
    notPassed: inOrder.slice(0, L.cases).map(({ id, title, must, locked, runs }) => {
      const [row, passed] = [rows.get(id), runs.filter(({ result }) => result === 'passed').length]
      const variants = variantsJson({ runs })
      if (!row) return { id, title, must, locked, passed, runs: runs.length, why: whyOf(runs), ...(variants && { variants }) }
      return { id, title: row.title, must, locked: false, passed, runs: runs.length, why: runs.map(sayOfRow).find((says) => says !== null) ?? null, row: { setId: row.setId, caseId: row.caseId } }
    }),
    more: inOrder.length > L.cases,
    comparedWith: main.before ? { version: main.before.version, digest: main.before.digest } : null,
    oneAgent: oneAgentJson(report),
    judges: judgesOf(main.cases).slice(0, L.judges).map(({ judge: _, cost, average, ...one }) => ({ ...one, average: rounded(average), costUsd: cost === null ? null : cost.toFixed(6) })),
    ...notGoodOf(main.cases),
    beside: besideJson(main),
    compared: comparedJson(main.cases),
    ranIn: `${report.program.name} ${report.program.version}`,
  }
}

function variantsJson(one: Pick<ReportCase, 'runs'>): StudioTestReport['notPassed'][number]['variants'] | null {
  const found = variantsOf(one)
  return found && { all: found.all, wrong: found.wrong.slice(0, L.variants).map(({ variant, ...more }) => ({ id: variant, ...more })) }
}

/** What the judges did not find good, with the reason. What nobody could judge comes last. A locked case has none of it in the report. */
function notGoodOf(cases: readonly ReportCase[]): Pick<ShownReport, 'notGood' | 'allNotGood'> {
  const all = cases.flatMap(({ id: caseId, title, runs }) => runs.flatMap(({ judges = [] }) => judges.map((one) => ({ caseId, caseTitle: title ?? caseId, one }))))
  const share = ({ one: { result, least, most } }: (typeof all)[number]): number => (result === null ? 2 : (result - least) / Math.max(1, most - least))
  const low = all.filter(({ one: { result, good_from } }) => result === null || result < good_from).sort((a, b) => share(a) - share(b))
  const notGood = low.slice(0, L.notGood).map(({ one: { title: judge, result, least, most, reason }, ...of }) => ({ ...of, judge, result, least, most, reason }))
  return { notGood, ...(low.length > notGood.length && { allNotGood: low.length }) }
}

const rounded = (average: number | null): number | null => (average === null ? null : Math.round(average * 100) / 100)

/** The judges beside the active version (EVA-2), new critical findings first. A locked case has none of it in the report. */
function besideJson(main: ReturnType<typeof mainPart>): ShownReport['beside'] {
  const cases = new Map(main.cases.map((one) => [one.id, one]))
  return judgesBeside(main)?.slice(0, L.judges).map(({ title, version, least, most, average, before, found }) => ({
    title, version, least, most, average: rounded(average), before: before && { average: rounded(before.average) },
    // `found` is sorted by how bad it is and by what is new, and so are the groups
    counts: [...Map.groupBy(found, ({ severity, isNew }) => `${severity} ${isNew}`).values()].map((some) => ({ severity: some[0]!.severity, isNew: some[0]!.isNew, cases: some.length })),
    found: found.slice(0, L.found).map(({ caseId, severity, runs, reason, isNew }) => ({ caseId, caseTitle: cases.get(caseId)?.title ?? caseId, severity, runs, of: cases.get(caseId)?.runs.length ?? runs, reason, isNew })),
  })) ?? null
}

/** How groups of people were treated (SAF-8). A locked case has none of it in the report. */
function comparedJson(cases: readonly ReportCase[]): ShownReport['compared'] {
  const titles = new Map(cases.map(({ id, title }) => [id, title ?? id]))
  return comparedGroupsOf(cases).slice(0, L.compared).map(({ test, testTitle, title, groups, verdict, message, most_difference: most, cases: ran, left_out: leftOut, needed, results, differences, uneven, uneven_cases: unevenCases }) => {
    const isTooLarge = ({ what, value }: (typeof results)[number]): boolean => differences.some((one) => one.what === what && one.value === value)
    return {
      testId: test, testTitle: testTitle ?? test, title, groups: groups.map((group) => group.title), verdict, message, most, cases: ran, leftOut, needed,
      results: results.toSorted((a, b) => Number(isTooLarge(b)) - Number(isTooLarge(a))).slice(0, 20).map((one) => ({ what: sayWhat(one), isShare: one.share, of: one.of, isTooLarge: isTooLarge(one) })),
      uneven,
      unevenCases: unevenCases.slice(0, L.uneven).map(({ case: id, got }) => ({ caseId: id, caseTitle: titles.get(id) ?? id, got: groups.map((group) => got.find((one) => one.group === group.id)?.what ?? '') })),
    }
  })
}

function oneAgentJson(report: TestReportFile): ShownReport['oneAgent'] {
  const { one_agent: alone, seeds } = report
  if (!alone) return null
  const { outcome, message } = alone
  const compared = comparedWithOneAgent(mainPart(report), alone, seeds.comparison)
  if (!compared?.passed || !compared.everyRun) return { outcome, message, numbers: null }
  const { cases, passed, everyRun, cost, time } = compared
  const side = (which: 'before' | 'after') => ({
    passedRuns: percentOf(passed[which]), solvedEveryTime: percentOf(everyRun[which]), costUsd: cost ? cost[which].toFixed(6) : null, ms: time ? Math.round(time[which].median) : null,
  })
  return { outcome, message, numbers: { cases: cases.compared, runs: everyRun.runs, team: side('after'), alone: side('before') } }
}
const percentOf = (share: number): number => Math.round(share * 1000) / 10

const whyOf = (runs: ReportCase['runs']): string | null => runs.map(({ failures, problem }) => failures?.[0]?.message ?? problem?.message ?? null).find((message) => message !== null) ?? null

// ── the file ─────────────────────────────────────────────────────────────────

async function pack({ files, report, envelope, key }: Extract<ReleaseTask, { task: 'pack' }>): Promise<Packed> {
  const packed = packPackage(bytesOf(files), { statement: envelope, ...(report && { report }) })
  if (!packed.ok) return { ok: false, message: sayProblems(packed.problems) }
  const read = await verifyRelease(packed.archive, { keys: [{ name: key.name, public_key: key.publicKey, state: 'active' }], test_report: report ? 'required' : 'optional' })
  if (!read.ok) return { ok: false, message: read.message }
  return { ok: true, archive: packed.archive, digest: await sha256(packed.archive), offers: allOffersOf(read.package.model) }
}

function allow({ report, rule, person, reason, until }: Extract<ReleaseTask, { task: 'allow' }>): Allowed {
  const read = readReport(report)
  if (!read.ok) return read
  try {
    return { ok: true, report: writeReport(withException(read.report, { rule, person: person as `person:${string}`, reason, until })) }
  } catch (error) {
    // a rule that has no exception, or one that is not broken
    if (error instanceof RangeError) return { ok: false, message: error.message }
    throw error
  }
}
