/**
 * What SAG-08's two agent checks show, without React: when **Analyze requirements** and its tab show, the findings of
 * a job's report grouped as the panel lists them, the line a finding's link goes to, and the words of the proposals of
 * **Check against code** (their verdict, state, whether they may be accepted, the commit) and of a refused request.
 *
 * The words are `specs.agent.analyze.*` and `specs.agent.check.*` keys, never the API's English `message` (PLT-01).
 */
import {
  ERROR_CODES,
  type AgentFinding,
  type AgentJob,
  type AgentJobReport,
  type AnalyzeReport,
  type CheckReport,
  type DeterministicFinding,
  type WorkItemStatusProposal,
} from '@nexgile/platform-client'
import { findingWords, type FindingWords } from '@nexgile/spec-editor/finding-words'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import { codeOf, detailNumber, isHandledBySession, retryAfterOf, statusOf } from '../../shell/errors'
import type { SpecDocumentContext } from '../editor/registries'
import { agentProblem, type AgentProblem } from './model'

/** The side panel tab of the findings. */
export const ANALYZE_PANEL_ID = 'agent-analyze'

const ANALYZED_KINDS = new Set<string>(['requirements', 'bugfix'])

/** The Analyze tab shows on a spec's requirements and bugfix documents, to everyone who reads them. */
export function analyzePanelVisible(ctx: Pick<SpecDocumentContext, 'kind' | 'specId'>): boolean {
  return ctx.specId !== null && ANALYZED_KINDS.has(ctx.kind)
}

/** Analyze requirements shows to people who may suggest on the document (the route's own check), in every mode. */
export function analyzeActionShown(ctx: Pick<SpecDocumentContext, 'kind' | 'specId' | 'allowed'>): boolean {
  return analyzePanelVisible(ctx) && ctx.allowed.includes('document.suggest')
}

// ── the findings ────────────────────────────────────────────────────────────

/** The panel's groups, in order: what the company map says otherwise (USE-5), the three headings of the analysis, what the frames say otherwise (DSI-5), then structure and EARS. */
export const FINDING_GROUPS = ['company-map', 'inconsistency', 'ambiguity', 'missing-edge-case', 'frames', 'structure', 'ears'] as const
export type FindingGroup = (typeof FINDING_GROUPS)[number]

export const GROUP_KEYS: Readonly<Record<FindingGroup, string>> = {
  'company-map': 'specs.agent.analyze.group.companyMap',
  inconsistency: 'specs.agent.analyze.group.inconsistency',
  ambiguity: 'specs.agent.analyze.group.ambiguity',
  'missing-edge-case': 'specs.agent.analyze.group.missingEdgeCase',
  frames: 'specs.agent.analyze.group.frames',
  structure: 'specs.agent.analyze.group.structure',
  ears: 'specs.agent.analyze.group.ears',
}

export const SEVERITY_KEYS: Readonly<Record<string, string>> = {
  error: 'specs.agent.analyze.severity.error',
  warning: 'specs.agent.analyze.severity.warning',
  info: 'specs.agent.analyze.severity.info',
}

/** A finding as the panel lists it. */
export interface ShownFinding {
  /** Unique in the report: `d-<id>` for the deterministic checks, `a-<index>` for the agent's. */
  key: string
  from: 'check' | 'agent'
  group: FindingGroup
  severity: 'error' | 'warning' | 'info'
  message: string
  /** The deterministic check's own fix words. */
  hint?: string
  requirementId?: string
  criterionId?: string
  /** 0-based line of the Markdown the analysis read (deterministic findings). */
  line?: number
  /** The key of the words that it is about, as the analysis read them. */
  words?: string
  /** The agent's EARS rewrite (kept: it became `suggestionId`). */
  rewrite?: string
  suggestionId?: string
  /** An agent finding whose rewrite was not proposed ("No fix proposed"). */
  noFix: boolean
}

export function isAnalyzeReport(report: AgentJobReport | null | undefined): report is AnalyzeReport {
  return !!report && report.kind === 'analyze_requirements' && 'deterministic' in report
}

export function isCheckReport(report: AgentJobReport | null | undefined): report is CheckReport {
  return !!report && report.kind === 'check_against_code' && 'items' in report
}

const groupOf = (category: string): FindingGroup => ((FINDING_GROUPS as readonly string[]).includes(category) ? (category as FindingGroup) : 'structure')

function fromCheck(f: DeterministicFinding): ShownFinding {
  return {
    key: `d-${f.id}`,
    from: 'check',
    group: groupOf(f.category),
    severity: f.severity,
    message: f.message,
    ...(f.suggestion ? { hint: f.suggestion } : {}),
    ...(f.requirementId ? { requirementId: f.requirementId } : {}),
    ...(f.criterionId ? { criterionId: f.criterionId } : {}),
    ...(f.line !== undefined ? { line: f.line } : {}),
    ...(f.words ? { words: f.words } : {}),
    noFix: false,
  }
}

function fromAgent(f: AgentFinding, index: number): ShownFinding {
  return {
    key: `a-${index}`,
    from: 'agent',
    group: groupOf(f.category),
    severity: f.severity,
    message: f.message,
    ...(f.requirementId ? { requirementId: f.requirementId } : {}),
    ...(f.criterionId ? { criterionId: f.criterionId } : {}),
    ...(f.rewrite && f.suggestionId ? { rewrite: f.rewrite, suggestionId: f.suggestionId } : {}),
    ...(f.words ? { words: f.words } : {}),
    noFix: !f.suggestionId,
  }
}

export interface FindingsGroup {
  group: FindingGroup
  findings: ShownFinding[]
}

/** The report's findings by group (empty groups left out): each group's checks first, then the agent's. */
export function findingGroups(report: AnalyzeReport): FindingsGroup[] {
  const all = [...report.deterministic.findings.map(fromCheck), ...(report.agent?.findings ?? []).map(fromAgent)]
  return FINDING_GROUPS.map((group) => ({ group, findings: all.filter((f) => f.group === group) })).filter((g) => g.findings.length > 0)
}

/** The summary's numbers: what the analysis read, and how many findings each pass made (whole, before any cut). */
export function analyzeSummary(report: AnalyzeReport): { requirements: number; criteria: number; checks: number; agent: number | null; fixed: number; truncated: number } {
  const counts = report.counts ?? {}
  return {
    requirements: report.deterministic.requirementCount,
    criteria: report.deterministic.criterionCount,
    checks: counts.deterministic ?? report.deterministic.findings.length,
    agent: report.agent ? (counts.agent ?? report.agent.findings.length) : null,
    fixed: counts.fixed ?? (report.agent?.findings.filter((f) => f.suggestionId).length ?? 0),
    truncated: report.truncated ?? 0,
  }
}

/**
 * What became of the words that a finding is about since the analysis read them: other words stand there (`changed`), or the
 * document has them no more (`gone`); null when they are the same, or nobody can tell. A finding that names only a line is about
 * the line's words, wherever they stand by now.
 */
export function wordsSince(finding: Pick<ShownFinding, 'line' | 'criterionId' | 'requirementId' | 'words'>, now: FindingWords | null): 'changed' | 'gone' | null {
  if (!now || !finding.words) return null
  if (!finding.criterionId && !finding.requirementId) return now.lineOf(finding.words, finding.line ?? 0) === null ? 'gone' : null
  const key = now.keyOf(finding)
  return key === null ? 'gone' : key === finding.words ? null : 'changed'
}

/**
 * The 0-based line of the document as it is now that a finding's link goes to: its criterion's line, else its
 * requirement's heading (`parseRequirementsMd` numbers them as the server did, so an edit since the analysis does not
 * move the link), else the line that has its words; null when the document no longer has it.
 */
export function findingLine(finding: Pick<ShownFinding, 'line' | 'criterionId' | 'requirementId' | 'words'>, markdown: string): number | null {
  if (finding.criterionId || finding.requirementId) {
    const parsed = parseRequirementsMd(markdown)
    if (finding.criterionId) {
      for (const r of parsed.requirements) for (const c of r.criteria) if (c.id === finding.criterionId) return c.line
    }
    const requirementId = finding.requirementId ?? finding.criterionId?.split('.')[0]
    const requirement = parsed.requirements.find((r) => r.id === requirementId)
    if (requirement) return requirement.line
  }
  if (finding.line === undefined) return null
  if (finding.words && !finding.criterionId && !finding.requirementId) return findingWords(markdown).lineOf(finding.words, finding.line)
  return finding.line >= 0 && finding.line < markdown.split('\n').length ? finding.line : null
}

/** Whether a finding has a place in the document to go to (its link is a button). */
export function hasPlace(finding: Pick<ShownFinding, 'line' | 'criterionId' | 'requirementId'>): boolean {
  return finding.line !== undefined || !!finding.criterionId || !!finding.requirementId
}

// ── the proposals ───────────────────────────────────────────────────────────

export const PROPOSAL_STATE_KEYS: Readonly<Record<WorkItemStatusProposal['state'], string>> = {
  open: 'specs.agent.check.state.open',
  accepted: 'specs.agent.check.state.accepted',
  rejected: 'specs.agent.check.state.rejected',
  stale: 'specs.agent.check.state.stale',
}

export const VERDICT_KEYS: Readonly<Record<WorkItemStatusProposal['verdict'], string>> = {
  done: 'specs.agent.check.verdict.done',
  partial: 'specs.agent.check.verdict.partial',
}

/** The first 12 digits of a commit, as Git shows a short one. */
export const shortCommit = (sha: string): string => sha.slice(0, 12)

/** Accept is offered for an open `done` proposal, to people who may change work items; a stale one shows it disabled. */
export function acceptState(p: Pick<WorkItemStatusProposal, 'state' | 'verdict'>, canDecide: boolean): 'enabled' | 'disabled' | 'hidden' {
  if (!canDecide || p.verdict !== 'done') return 'hidden'
  if (p.state === 'open') return 'enabled'
  return p.state === 'stale' ? 'disabled' : 'hidden'
}

/** Reject is offered for an open proposal (done or partly done) to people who may change work items. */
export function rejectShown(p: Pick<WorkItemStatusProposal, 'state'>, canDecide: boolean): boolean {
  return canDecide && p.state === 'open'
}

/** How many proposals Accept all done would accept now. */
export function acceptableCount(proposals: readonly Pick<WorkItemStatusProposal, 'state' | 'verdict'>[]): number {
  return proposals.filter((p) => p.state === 'open' && p.verdict === 'done').length
}

/** The check's numbers: items read, done, partly done, not done (null until the agent answered). */
export function checkSummary(report: CheckReport): { items: number; done: number | null; partial: number | null; notDone: number | null } {
  const c = report.counts ?? {}
  const answered = report.verdict !== undefined
  return { items: c.items ?? report.items.length, done: answered ? (c.done ?? 0) : null, partial: answered ? (c.partial ?? 0) : null, notDone: answered ? (c.notDone ?? 0) : null }
}

/** The newest job of `kind` among a list answer (newest first). */
export function newestOfKind(jobs: readonly AgentJob[], kind: string): AgentJob | null {
  return jobs.find((j) => j.kind === kind) ?? null
}

// ── a refused request ───────────────────────────────────────────────────────

/** The sentence of a failed start of Check against code, or of a decision on a proposal. */
export function checkProblem(error: unknown): AgentProblem {
  if (isHandledBySession(error)) return { key: 'specs.agent.errors.unexpected', silent: true }
  const code = codeOf(error)
  if (code === 'no_repository') return { key: ERROR_CODES.no_repository.i18nKey }
  if (code === 'too_many_items') return { key: ERROR_CODES.too_many_items.i18nKey }
  if (code === 'stale') return { key: ERROR_CODES.stale.i18nKey }
  if (code === 'invalid_target') return { key: 'specs.agent.check.errors.noOpenItems' }
  if (code === 'validation_failed') return { key: 'specs.agent.check.errors.partial' }
  if (code === 'rate_limited' || statusOf(error) === 429) return { key: 'specs.agent.check.errors.rateLimited', values: { seconds: Math.max(1, Math.ceil(retryAfterOf(error, 60))) } }
  return agentProblem(error)
}

/** For tests and the panel: how many items a 422 `too_many_items` asked for. */
export function tooManyCount(error: unknown): number | null {
  return codeOf(error) === 'too_many_items' ? (detailNumber(error, 'count') ?? null) : null
}
