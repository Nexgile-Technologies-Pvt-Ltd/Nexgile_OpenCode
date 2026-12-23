/**
 * SAG-08's `analyze_requirements` agent job: the Analyze Requirements report of the desktop for a spec's requirements
 * (or bugfix) document, then an agent pass whose EARS rewrites become SPC-04 suggestions.
 *
 * - The request (`{ kind, specId }`, `document.suggest` on the spec): `analyzeRequirements` on the document's stored
 *   Markdown, kept in the job's `result.deterministic` in the insert transaction, so the panel shows it with the
 *   route's answer, before any runner call. The job's document is that document (SAG-01's one job per document).
 * - The prompt (`buildAnalyzeRequirementsJobPrompt`): the document as data, the deterministic report, and the
 *   criterion ids, asking for one `{"findings": [...]}` block.
 * - DSI-5: with the frames in Figma that places of the document rest on, as they are now, the agent also says what the two do
 *   not both say: a state no frame shows, a field no requirement names (the category `frames`).
 * - The answer (`parseAnalyzeRequirementsJobReply`): no block ends the job `no_verdict` (the deterministic findings
 *   stay). The kept rewrites (EARS, a known criterion) replace their criterion's text (`applyCriterionRewrites`), and
 *   SAG-01's block diff turns each changed block into one whole-block suggestion as the agent's; each finding names the
 *   suggestion of its criterion's block. A finding whose rewrite was dropped, or could not be placed, is listed with
 *   "No fix proposed".
 */
import { AGENT_JOB_LIMITS } from '@nexgile/platform-client'
import {
  analyzeRequirements,
  applyCriterionRewrites,
  buildAnalyzeRequirementsJobPrompt,
  parseAnalyzeRequirementsJobReply,
  parseRequirementsMd,
  type AnalyzeJobFinding,
  type RequirementsAnalysis,
} from '@nexgile/spec-model'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { authorizeSpecs } from '../../authz.ts'
import { framesBeside, framesForJob } from '../../frames/agent.ts'
import { frameChangesShown } from '../../source-changes/switch.ts'
import { projectWritingStandard } from '../../templates.ts'
import { planSuggestions, textBlocks } from '../block-diff.ts'
import { AgentJobTargetGone, invalidTarget, readSpec, readSpecDocument, writeBlockSuggestions } from '../document-kinds.ts'
import { invalid, type AgentJobKind, type AgentJobsEnv } from '../service.ts'
import type { AgentJobRow } from '../store.ts'
import { fitReport, refuseOtherFields, saveReport } from './report.ts'

/** The report's deterministic findings stop here (the counts stay whole), so `result` stays under 256 KB. */
export const DETERMINISTIC_FINDINGS_MAX = 1000

interface AnalyzeContext {
  base: string
  editorKind: SpecDocumentKind
  documentId: string
  criterionIds: string[]
  requirementIds: string[]
  /** LNG-3: the document's language, which the rewrites are read in. */
  language?: SpecLanguage
  /** DSI-5: the prompt had frames. */
  frames?: boolean
}

/** The report the request stores: `analyzeRequirements`'s numbers and findings (at most 1,000, each cut to its limits). */
export function deterministicReport(analysis: RequirementsAnalysis): Record<string, unknown> {
  const findings = analysis.findings.slice(0, DETERMINISTIC_FINDINGS_MAX).map((f) => ({
    id: f.id.slice(0, 40),
    category: f.category,
    severity: f.severity,
    message: f.message.slice(0, 2000),
    ...(f.suggestion ? { suggestion: f.suggestion.slice(0, 4000) } : {}),
    ...(f.requirementId ? { requirementId: f.requirementId.slice(0, 40) } : {}),
    ...(f.criterionId ? { criterionId: f.criterionId.slice(0, 40) } : {}),
    ...(f.line !== undefined ? { line: f.line } : {}),
  }))
  return {
    kind: 'analyze_requirements',
    deterministic: {
      requirementCount: analysis.requirementCount,
      criterionCount: analysis.criterionCount,
      earsCount: analysis.earsCount,
      counts: { ...analysis.counts },
      findings,
    },
    counts: { deterministic: analysis.findings.length },
  }
}

/** The document an analysis reads: the spec's bugfix document for a bugfix spec, else its requirements document. */
const documentKindOf = (specType: string): 'requirements' | 'bugfix' => (specType === 'bugfix' ? 'bugfix' : 'requirements')

export interface AnalyzedFinding extends AnalyzeJobFinding {
  suggestionId?: string
}

/**
 * The agent's findings with the suggestions their rewrites became: one rewrite per criterion (the first; a later
 * different one is `not_placed`), applied together, diffed into whole-block suggestions, and each finding given the
 * suggestion of its criterion's block. Pure but for `write`.
 */
export async function rewritesToSuggestions(
  base: string,
  kind: SpecDocumentKind,
  findings: AnalyzeJobFinding[],
  write: (plan: ReturnType<typeof planSuggestions>) => Promise<Array<string | null>>,
): Promise<{ findings: AnalyzedFinding[]; plan: ReturnType<typeof planSuggestions> }> {
  const rewrites = new Map<string, string>()
  for (const f of findings) if (f.rewrite && f.criterionId && !rewrites.has(f.criterionId)) rewrites.set(f.criterionId, f.rewrite)
  const applied = applyCriterionRewrites(base, rewrites)
  const plan = planSuggestions({ base, reply: applied.markdown, kind })
  const ids = plan.suggestions.length > 0 ? await write(plan) : []
  // The base block of each criterion (its first line as written), and the suggestion whose hunk holds that block
  const lines = base.split(/\r?\n/)
  const blocks = textBlocks(base, kind)
  const criterionLine = new Map<string, string>()
  for (const r of parseRequirementsMd(base).requirements) for (const c of r.criteria) if (!criterionLine.has(c.id)) criterionLine.set(c.id, lines[c.line] ?? '')
  const suggestionOf = (criterionId: string): string | null => {
    const line = criterionLine.get(criterionId)?.trim()
    if (!line) return null
    const block = blocks.findIndex((b) => b.split(/\r?\n/).some((l) => l.trim() === line))
    if (block < 0) return null
    const i = plan.suggestions.findIndex((p) => p.hunk.baseFrom <= block && block < p.hunk.baseTo)
    return i >= 0 ? (ids[i] ?? null) : null
  }
  const out: AnalyzedFinding[] = findings.map((f) => {
    if (!f.rewrite || !f.criterionId) return { ...f }
    const same = rewrites.get(f.criterionId) === f.rewrite && applied.applied.includes(f.criterionId)
    const id = same ? suggestionOf(f.criterionId) : null
    return id ? { ...f, suggestionId: id } : { ...f, rewriteDropped: 'not_placed' }
  })
  return { findings: out, plan }
}

export const analyzeKind: AgentJobKind = {
  kind: 'analyze_requirements',
  // SAG-04: an automation may run it
  automatable: true,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'documentId', 'instruction', 'selection', 'workItemIds'])
    if (!input.specId) throw invalidTarget('spec_required', 'specId is required.')
    const spec = await readSpec(tx, input.projectId, input.specId)
    if (!spec) throw invalidTarget('spec_not_in_project', 'specId is not a spec of this project.')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId, specId: spec.id })
    const kind = documentKindOf(spec.type)
    const doc = await readSpecDocument(tx, spec.id, kind)
    if (!doc) throw invalidTarget('no_document_of_kind', `This spec has no ${kind} document.`)
    if (doc.markdown.length > AGENT_JOB_LIMITS.replyChars) {
      throw invalid('specId', `the ${kind} document is longer than ${AGENT_JOB_LIMITS.replyChars} characters`)
    }
    return {
      specId: spec.id,
      documentId: doc.id,
      target: kind,
      baseVersions: [{ documentId: doc.id, revision: doc.revision }],
      result: fitReport(deterministicReport(analyzeRequirements(doc.markdown, { language: (await projectWritingStandard(tx, input.projectId)).language }))),
    }
  },

  async buildRequest(tx, job, ctx) {
    const spec = job.specId ? await readSpec(tx, job.projectId, job.specId) : null
    if (!spec) throw new AgentJobTargetGone('spec_deleted')
    const kind = documentKindOf(spec.type)
    const doc = await readSpecDocument(tx, spec.id, kind)
    if (!doc || doc.id !== job.documentId) throw new AgentJobTargetGone('document_deleted')
    // LNG-3: read in its own language, or the project's when it does not show one
    const parsed = parseRequirementsMd(doc.markdown, { language: (await projectWritingStandard(tx, job.projectId)).language })
    const criterionIds = parsed.requirements.flatMap((r) => r.criteria.map((c) => c.id))
    const requirementIds = parsed.requirements.map((r) => r.id)
    const frames = frameChangesShown(tx.orgId) ? framesForJob(await framesBeside(tx, doc.id)) : []
    const prompt = buildAnalyzeRequirementsJobPrompt({
      specName: spec.title,
      requirementsMarkdown: doc.markdown,
      analysis: analyzeRequirements(parsed),
      repositoryAvailable: ctx.repositoryAvailable,
      documentKind: kind,
      criterionIds,
      frames,
    })
    const context: AnalyzeContext = { base: doc.markdown, editorKind: doc.kind, documentId: doc.id, criterionIds, requirementIds, ...(parsed.language ? { language: parsed.language } : {}), ...(frames.length > 0 ? { frames: true } : {}) }
    return { prompt, context }
  },

  async onResult(env: AgentJobsEnv, job: AgentJobRow, result, raw) {
    const context = raw as AnalyzeContext
    const findings = parseAnalyzeRequirementsJobReply(result.reply, { criterionIds: new Set(context.criterionIds), requirementIds: new Set(context.requirementIds), ...(context.language ? { language: context.language } : {}), ...(context.frames ? { frames: true } : {}) })
    if (!findings) return { error: 'no_verdict', detail: 'no_findings_block' }
    let outcome: Awaited<ReturnType<typeof writeBlockSuggestions>>['outcome'] = { suggestionCount: 0, skippedCount: 0 }
    const { findings: analyzed } = await rewritesToSuggestions(context.base, context.editorKind, findings, async (plan) => {
      const written = await writeBlockSuggestions(env, job, result, context.documentId, plan)
      outcome = written.outcome
      return written.ids
    })
    const rewrites = analyzed.filter((f) => f.rewrite || f.rewriteDropped).length
    const fixed = analyzed.filter((f) => f.suggestionId).length
    await saveReport(env, job, (report) => ({
      ...report,
      agent: { findings: analyzed },
      counts: { ...((report.counts as Record<string, number> | undefined) ?? {}), agent: analyzed.length, rewrites, fixed, noFix: analyzed.length - fixed },
    }))
    return outcome
  },
}
