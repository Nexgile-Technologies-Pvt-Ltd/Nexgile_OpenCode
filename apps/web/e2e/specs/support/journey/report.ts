/**
 * What a journey leaves behind, in `apps/web/e2e/reports/idea-to-code/<run>/` (git-ignored): `report.md` to read,
 * `report.json` to compare, the documents, the finished repository and the screens. `history.jsonl` beside the runs has
 * one line per run, and `baseline.json` in the scenario's folder is the run the next ones are compared with
 * (`NEXGILE_E2E_JOURNEY_BASELINE=1` writes it).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scoreRubric, type RubricMark, type RubricScore, type SkillRubric } from '@nexgile/spec-model/skills/rubric'
import type { JourneyJudgement, JourneyRecord } from './score.ts'
import type { ScreenProblem, Severity } from './screens.ts'

export const REPORTS_DIR = fileURLToPath(new URL('../../../reports/idea-to-code/', import.meta.url))

/** A rubric's score with each criterion's own points. */
export interface JourneyScore extends RubricScore {
  criteria: Array<{ number: number; title: string; points: number; max: number; by: string; reason: string }>
}

export function scoreJourney(rubric: SkillRubric, marks: Readonly<Record<number, RubricMark>>): JourneyScore {
  return {
    ...scoreRubric(rubric, marks),
    criteria: rubric.criteria.map((c) => ({ number: c.n, title: c.what, points: Math.max(0, Math.min(c.points, Math.round(marks[c.n]?.points ?? 0))), max: c.points, by: marks[c.n]?.by ?? 'none', reason: marks[c.n]?.reason ?? 'not scored' })),
  }
}

export interface Baseline {
  model: string
  total: number
  /** Criterion → points. */
  points: Record<string, number>
}

export interface Change {
  criterion: number
  title: string
  before: number
  after: number
}

export const baselineOf = (model: string, score: JourneyScore): Baseline => ({ model, total: score.total, points: Object.fromEntries(score.criteria.map((c) => [c.number, c.points])) })

export function readBaseline(scenarioDir: string): Baseline | null {
  const file = join(scenarioDir, 'baseline.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Baseline) : null
}

/** The criteria whose points changed since the baseline, the biggest loss first. */
export function compare(score: JourneyScore, baseline: Baseline | null): Change[] {
  if (!baseline) return []
  return score.criteria
    .map((c) => ({ criterion: c.number, title: c.title, before: baseline.points[c.number] ?? 0, after: c.points }))
    .filter((c) => c.before !== c.after)
    .sort((a, b) => a.after - a.before - (b.after - b.before))
}

const ORDER: readonly Severity[] = ['blocker', 'major', 'minor']
const cell = (text: string) => text.replaceAll('|', '\\|').replace(/\s+/g, ' ')
const minutes = (n: number) => `${n.toFixed(1)} min`
const problemLine = (id: string, p: ScreenProblem) => `- **${p.severity}**, ${id}: ${cell(p.what)} On the screen: "${cell(p.quote)}". Suggested: ${cell(p.fix)}`

export function reportMarkdown(run: JourneyRecord, score: JourneyScore, judgement: JourneyJudgement | null, changes: readonly Change[], baseline: Baseline | null): string {
  const problems = run.reviews.flatMap((r) => r.problems.map((p) => ({ id: r.id, ...p }))).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity))
  const checks = run.screens.flatMap((s) =>
    Object.entries(s.checks).flatMap(([size, c]) => [
      ...c.axe.map((x) => `- ${s.id} (${size}): axe ${x}`),
      ...(c.sideways > 0 ? [`- ${s.id} (${size}): scrolls ${c.sideways} px sideways`] : []),
      ...c.cut.map((x) => `- ${s.id} (${size}): cut short: "${cell(x)}"`),
      ...c.small.map((x) => `- ${s.id} (${size}): smaller than 24 by 24 px: ${cell(x)}`),
    ]))
  const lost = run.reviews.filter((r) => r.foundNext === false)
  return [
    `# ${run.scenario}: ${score.total} of ${score.points} (${score.passed ? 'pass' : `under the pass mark ${score.pass}`})`,
    '',
    `Model ${run.model}, started ${run.startedAt}, ${minutes(run.minutes)}, ${run.costUsd === null ? 'cost unknown' : `about $${run.costUsd.toFixed(2)} at list prices`}.`,
    ...(baseline ? ['', `Baseline: ${baseline.total} with ${baseline.model}.${changes.length === 0 ? ' No criterion changed.' : ''}`, ...changes.map((c) => `- ${c.after < c.before ? 'Lost' : 'Gained'}: ${c.criterion}. ${c.title}: ${c.before} to ${c.after}`)] : []),
    '',
    '## Score',
    '',
    '| # | Criterion | Points | By | Why |',
    '|---|---|---|---|---|',
    ...score.criteria.map((c) => `| ${c.number} | ${cell(c.title)} | ${c.points} of ${c.max} | ${c.by} | ${cell(c.reason)} |`),
    '',
    '## Stages',
    '',
    ...run.stages.map((s) => `- ${s.name}: ${minutes(s.minutes)}${s.error ? `. **Stopped**: ${cell(s.error)}` : ''}`),
    '',
    '## What the person had to work out or do again',
    '',
    ...(run.detours.length === 0 ? ['Nothing.'] : run.detours.map((d) => `- ${d}`)),
    '',
    '## Work items',
    '',
    ...(run.items.length === 0 ? ['None.'] : ['| Item | Title | Status | Runs | Merged |', '|---|---|---|---|---|', ...run.items.map((i) => `| ${i.key} | ${cell(i.title)} | ${i.status} | ${i.runs.map((r) => `${r.status}${r.reason ? ` (${r.reason})` : ''}, ${minutes(r.minutes)}${r.pullRequest ? `, #${r.pullRequest}` : ''}`).join('; ') || 'none'} | ${i.merged ? 'yes' : 'no'} |`)]),
    '',
    '## Screens: what the reviewer found',
    '',
    `${run.reviews.length} screens reviewed. ${lost.length === 0 ? 'The reviewer found the next step on each.' : `The reviewer would have pressed something else on: ${lost.map((r) => `${r.id} ("${cell(r.wouldPress)}")`).join(', ')}.`}`,
    '',
    ...(problems.length === 0 ? ['No problem.'] : problems.map((p) => problemLine(p.id, p))),
    ...run.reviews.filter((r) => r.error).map((r) => `- ${r.id} was not reviewed: ${cell(r.error!)}`),
    '',
    '## Screens: what a program found',
    '',
    ...(checks.length === 0 ? ['Nothing.'] : checks),
    '',
    ...(judgement ? ['## The judge', '', ...Object.entries(judgement.facts).map(([id, f]) => `- ${id}: ${f.criteria.join(', ') || 'not in the criteria'}. ${cell(f.reason)}`), ...judgement.open.map((o) => `- ${o.raised ? 'Raised' : 'Silent'}: ${cell(o.point)} ${cell(o.reason)}`), ''] : []),
  ].join('\n')
}

/** Writes the run's folder and its line in the history; returns the report's path. */
export function writeReport(dir: string, run: JourneyRecord, score: JourneyScore, judgement: JourneyJudgement | null, baseline: Baseline | null): string {
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(run.documents)) if (text) writeFileSync(join(dir, `${name}.md`), text)
  for (const [path, text] of Object.entries(run.files ?? {})) {
    // a model wrote this code: with the fixtures' suffix neither `bun test` nor the type check of this repository reads it
    const full = join(dir, 'repository', /\.[cm]?[jt]sx?$/.test(path) ? `${path}.fixture` : path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
  const changes = compare(score, baseline)
  writeFileSync(join(dir, 'report.json'), `${JSON.stringify({ score, changes, judgement, run: { ...run, files: undefined, documents: undefined } }, null, 2)}\n`)
  const report = join(dir, 'report.md')
  writeFileSync(report, reportMarkdown(run, score, judgement, changes, baseline))
  appendFileSync(join(dirname(dir), 'history.jsonl'), `${JSON.stringify({ scenario: run.scenario, startedAt: run.startedAt, minutes: Math.round(run.minutes), costUsd: run.costUsd, ...baselineOf(run.model, score) })}\n`)
  return report
}
