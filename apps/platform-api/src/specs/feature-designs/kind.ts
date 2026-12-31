/**
 * MAP-4: the `design_update` kind of agent job (updates.ts starts it). The agent gets the design of one feature, or of a part or piece of
 * the system, with the finished specs that are not in it, and answers with the whole document. What differs becomes suggestions, each with
 * a note that says which spec it is from, why, and what it takes the place of (`designNote`). Nothing changes the design until a person
 * accepts one.
 *
 * - A design that nobody has written yet is written from the specs and from the code, in the project's working folder; an update reads its
 *   prompt only.
 * - A suggestion that tells of the change and not of what is ("we will add …", `tellsOfChange`) is left out and counted as skipped.
 * - The specs whose suggestions still wait are read again, so the newest answer takes the place of those (`withdrawEarlier`). What people
 *   rejected of them is named in the prompt, so it does not come again.
 */
import { posix } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { AGENT_JOB_LIMITS } from '@nexgile/platform-client'
import { explainSpecAgentDocumentReply, type SpecAgentDocument } from '@nexgile/spec-model'
import { buildFeatureDesignPrompt, designNote, FEATURE_DESIGN_LIMITS, parseDesignReasons, tellsOfChange, type DesignPart, type FinishedSpec } from '@nexgile/spec-model/feature-design'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { bodyOfMarkdown, frontMatterOfMarkdown } from '@nexgile/spec-editor/front-matter'
import { ApiError } from '../../http/errors.ts'
import { planSuggestions, type SuggestionPlan } from '../agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, writeBlockSuggestions } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields } from '../agent-jobs/kinds/report.ts'
import { connectedRepositories, readingSplit } from '../agent-jobs/project-repositories.ts'
import { invalid, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import { designFactsOf } from '../design-map/facts.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import { withdrawSuggestion } from '../suggestions.ts'
import { uuidArray } from '../work-items/rules.ts'
import { DESIGN_UPDATE_KIND, readDesign, type DesignDocument } from './store.ts'

/** What `onResult` needs from the time the prompt was built. */
interface DesignContext {
  documentId: string
  base: string
  specs: Array<Pick<FinishedSpec, 'title' | 'finishedOn'>>
  /** DPH-7: proposed from the requirements of a feature of which nothing is built. */
  isPlanned: boolean
}

const askedOf = (job: AgentJobRow): { specIds: string[]; isFirst: boolean; isPlanned: boolean } => {
  const { specIds, isFirst, isPlanned } = (job.result ?? {}) as { specIds?: unknown; isFirst?: unknown; isPlanned?: unknown }
  return { specIds: Array.isArray(specIds) ? specIds.filter((id) => typeof id === 'string') : [], isFirst: isFirst === true, isPlanned: isPlanned === true }
}

const fileOf = (design: Pick<DesignDocument, 'name' | 'exportPath'>): string => design.exportPath ?? `${DEFAULT_STEERING_ROOT}/design-${design.name}.md`

/** The finished specs with what the prompt reads of each, the oldest finish first. When all are too long together, the older ones lose their requirements first. */
async function readSpecs(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<FinishedSpec[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('specs.feature_designs.spec_documents')<{ specId: string; title: string; finishedAt: Date; kind: SpecDocKind; documentTitle: string; markdown: string; isApproved: boolean }>`
    select s.id as "specId", s.title, s.finished_at as "finishedAt", d.kind, d.title as "documentTitle", d.markdown, d.lock = 'approved' as "isApproved"
    from specs s join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.deleted_at is null and d.kind in ('requirements', 'bugfix', 'design')
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = any(${uuidArray(ids)}::uuid[]) and s.deleted_at is null and s.finished_at is not null
    order by s.finished_at desc, s.id desc, d.kind = 'design' desc`
  let left: number = FEATURE_DESIGN_LIMITS.specChars
  const kept = new Set<(typeof rows)[number]>()
  // the designs first, from the newest on: they say what was decided
  for (const row of [...rows.filter((r) => r.kind === 'design'), ...rows.filter((r) => r.kind !== 'design')]) {
    if (row.markdown.length > left) continue
    left -= row.markdown.length
    kept.add(row)
  }
  const specs = Map.groupBy(rows.filter((row) => kept.has(row)), (row) => row.specId)
  return [...specs.values()].toReversed().map((own) => ({
    title: own[0]!.title,
    finishedOn: own[0]!.finishedAt.toISOString().slice(0, 10),
    documents: own.toReversed().map((row): SpecAgentDocument => ({ target: row.kind, title: row.documentTitle, markdown: row.markdown, approved: row.isApproved })),
  }))
}

/** The parts and pieces of the system with the link that names each in the design, as its editor writes one to another document. */
async function partsFor(tx: OrgTx, design: DesignDocument): Promise<DesignPart[]> {
  const rows = await tx.named('specs.feature_designs.parts')<{ name: string; title: string; exportPath: string | null; markdown: string }>`
    select name, title, export_path as "exportPath", left(markdown, 20000) as markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${design.projectId} and kind = 'system_design' and design_scope in ('service', 'module') and deleted_at is null and retired_at is null and code_release_id is null
      and repository_id is not distinct from ${design.repositoryId}::uuid
    order by design_scope desc, lower(title), id limit ${FEATURE_DESIGN_LIMITS.parts}`
  const folder = posix.dirname(fileOf(design))
  return rows.map((row) => {
    const path = posix.relative(folder, fileOf(row))
    const title = row.title.replace(/[[\]\\]/g, '\\$&')
    return { name: row.title, line: designFactsOf(row.markdown).line, link: `[${title}](${/[\s()<>]/.test(path) ? `<${path}>` : path})` }
  })
}

/** What people rejected of the answers about these specs, the newest first. */
async function rejectedOf(tx: OrgTx, documentId: string, specIds: readonly string[]): Promise<string[]> {
  if (specIds.length === 0) return []
  const rows = await tx.named('specs.feature_designs.rejected')<{ text: string }>`
    select coalesce(nullif(s.after_text, ''), s.before_text) as text from spec_suggestions s
    join agent_jobs j on j.org_id = s.org_id and j.id::text = s.source_ref->>'agentRunId' and j.kind = ${DESIGN_UPDATE_KIND}
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'rejected' and s.source = 'agent' and j.result->'specIds' ?| ${`{${specIds.join(',')}}`}::text[]
    order by s.decided_at desc nulls last limit 20`
  return rows.map((row) => row.text).filter((text) => text.trim() !== '')
}

/** The front matter of the design stays as it is, whatever the answer made of it: the scope and the feature are not the agent's to change. */
const withFrontMatterOf = (base: string, reply: string): string => `${frontMatterOfMarkdown(base) ? base.slice(0, base.length - bodyOfMarkdown(base).length) : ''}${bodyOfMarkdown(reply).replace(/^\s+/, '')}`

/** The suggestions that say what is, each with where it is from; those that tell of the change are left out. Pure. */
export function plannedOf(base: string, reply: string, specs: DesignContext['specs'], isPlanned = false): SuggestionPlan {
  const parsed = explainSpecAgentDocumentReply(reply)
  if (!parsed.ok) throw new Error('the answer holds no document')
  const plan = planSuggestions({ base, reply: withFrontMatterOf(base, parsed.markdown), kind: 'system_design' })
  const reasons = parseDesignReasons(reply, specs.length)
  const suggestions = plan.suggestions.flatMap((planned) => {
    const before = plan.baseKeys.slice(planned.hunk.baseFrom, planned.hunk.baseTo).join('\n\n')
    const already = new Set(tellsOfChange(before))
    if (tellsOfChange(planned.markdown).some((phrase) => !already.has(phrase))) return []
    return [{ ...planned, note: designNote(planned.markdown || before, reasons, specs, isPlanned) }]
  })
  return { ...plan, suggestions, skipped: plan.skipped + plan.suggestions.length - suggestions.length }
}

export const designUpdateKind: AgentJobKind = {
  kind: DESIGN_UPDATE_KIND,
  automatable: false,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'workItemIds', 'sources'])
    if (!input.designUpdate || !input.documentId) throw invalid('body.kind', 'is not a kind of agent job')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
    const design = await readDesign(tx, input.documentId)
    if (!design || design.projectId !== input.projectId) throw invalidTarget('document_not_in_project', 'documentId is not a design of this project.')
    if (design.lock === 'approved') throw new ApiError('phase_approved', 'This document is approved: reopen it before the agent works on it.')
    if (design.markdown.length > AGENT_JOB_LIMITS.replyChars) {
      throw new ApiError('document_too_large', `This document is longer than ${AGENT_JOB_LIMITS.replyChars} characters: the agent cannot return it whole.`, { details: { max: AGENT_JOB_LIMITS.replyChars } })
    }
    const { specIds, isFirst, isPlanned } = input.designUpdate
    return {
      specId: null,
      documentId: design.id,
      target: null,
      baseVersions: [{ documentId: design.id, revision: design.revision }],
      result: { kind: DESIGN_UPDATE_KIND, specIds, isFirst, ...(isPlanned ? { isPlanned } : {}), counts: { specs: specIds.length } },
    }
  },

  async buildRequest(tx, job, ctx) {
    const design = job.documentId ? await readDesign(tx, job.documentId) : null
    if (!design) throw new AgentJobTargetGone('document_deleted')
    const { specIds, isFirst, isPlanned } = askedOf(job)
    const specs = await readSpecs(tx, design.projectId, specIds)
    const repositories = isFirst && ctx.repositoryAvailable ? readingSplit(await connectedRepositories(tx, design.projectId)).main.map((r) => r.fullName) : []
    if (specs.length === 0 && !isFirst) throw new AgentJobTargetGone('spec_deleted')
    if (specs.length === 0 && repositories.length === 0 && !isPlanned) throw new AgentJobTargetGone('no_repository', 'no_repository')
    const [feature] = design.featureId
      ? await tx.named('specs.feature_designs.feature_text')<{ title: string; markdown: string }>`select title, markdown from spec_documents where org_id = ${tx.orgId} and id = ${design.featureId}`
      : []
    if (isPlanned && !feature) throw new AgentJobTargetGone('document_deleted')
    const prompt = buildFeatureDesignPrompt({
      design: { file: posix.basename(fileOf(design)), title: design.title, scope: design.scope, markdown: design.markdown },
      feature: feature ?? null,
      specs,
      isFirst,
      isPlanned,
      parts: design.scope === 'feature' ? await partsFor(tx, design) : [],
      repositories,
      rejected: await rejectedOf(tx, design.id, specIds),
      // DSI-4: the team's words
      ...(ctx.terms ? { terms: await ctx.terms({ texts: [design.markdown, ...(feature ? [feature.markdown] : []), ...specs.flatMap((s) => [s.title, ...s.documents.map((d) => d.markdown)])] }) } : {}),
    })
    const context: DesignContext = { documentId: design.id, base: design.markdown, specs: specs.map(({ title, finishedOn }) => ({ title, finishedOn })), isPlanned }
    return { prompt, context, ...(repositories.length === 0 ? { noFiles: true } : {}) }
  },

  async onResult(env, job, result, raw) {
    const { documentId, base, specs, isPlanned } = raw as DesignContext
    const parsed = explainSpecAgentDocumentReply(result.reply)
    if (!parsed.ok) return { error: 'no_document', detail: parsed.problem }
    const plan = plannedOf(base, result.reply, specs, isPlanned)
    // first: a block that carries a pending suggestion takes no other one, so the older words would win
    if (job.requestedBy) await withdrawEarlier(env, job, documentId)
    if (plan.suggestions.length === 0) return { suggestionCount: 0, skippedCount: plan.skipped }
    return (await writeBlockSuggestions(env, job, result, documentId, plan)).outcome
  },
}

/** What an earlier job suggested on the design and nobody decided yet is withdrawn: this one read the specs of those too. */
async function withdrawEarlier(env: AgentJobsEnv, job: AgentJobRow, documentId: string): Promise<void> {
  const earlier = await env.db.withOrg(
    job.orgId,
    (tx) => tx.named('specs.feature_designs.earlier')<{ id: string; authorUserId: string }>`
      select s.id, s.author_user_id as "authorUserId" from spec_suggestions s
      join agent_jobs j on j.org_id = s.org_id and j.id::text = s.source_ref->>'agentRunId' and j.kind = ${DESIGN_UPDATE_KIND} and j.id <> ${job.id}
      where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending' and s.source = 'agent' and s.author_user_id is not null
      order by s.created_at`,
    { name: 'specs.feature_designs.earlier' },
  )
  for (const { id, authorUserId } of earlier) {
    try {
      await withdrawSuggestion(env.suggestions, { userId: authorUserId, source: 'agent', sourceRef: `agent-job:${job.id}`, sourceDetails: { agentRunId: job.id } }, job.orgId, id)
    } catch (err) {
      // somebody decided it in this moment
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    }
  }
}
