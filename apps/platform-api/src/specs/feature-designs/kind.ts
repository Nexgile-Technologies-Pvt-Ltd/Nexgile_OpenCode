/**
 * MAP-4: the `design_update` kind of agent job (updates.ts starts it). The agent gets the design of one feature, or of a part or piece of
 * the system, with the finished specs that are not in it, and answers with the whole document. What differs becomes suggestions, each with
 * a note that says which spec it is from, why, and what it takes the place of (`designNote`). Nothing changes the design until a person
 * accepts one.
 *
 * - A design that nobody has written yet is written from the specs and from the code, in the project's working folder; an update reads its
 *   prompt only.
 * - **What nobody decided about the feature stands first** (DGN-3, with `specs.full_depth`): the prompt names the open flags of the feature before
 *   anything else, and the section at the beginning of the design is composed here from them and from what the answer says of each.
 * - A feature of which nothing is built gets a proposal from its requirements (DPH-7): its choices with what speaks for and against each, and one
 *   that is recommended. When its page says something else since, the prompt names what is new, changed and gone (newer-page.ts).
 * - A suggestion that tells of the change and not of what is ("we will add …", `tellsOfChange`) is left out and counted as skipped.
 * - The specs whose suggestions still wait are read again, so the newest answer takes the place of those (`withdrawEarlier`). What people
 *   rejected of them is named in the prompt, so it does not come again.
 */
import { posix } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { AGENT_JOB_LIMITS } from '@nexgile/platform-client'
import { explainSpecAgentDocumentReply, type SpecAgentDocument } from '@nexgile/spec-model'
import { designPageTemplateLines } from '@nexgile/spec-model/design-pages'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { buildFeatureDesignPrompt, designNote, FEATURE_DESIGN_LIMITS, parseDesignReasons, parseOpenPoints, tellsOfChange, type DesignPart, type FinishedSpec } from '@nexgile/spec-model/feature-design'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { notLookedAt, withoutFlagKeys, withoutUnsettled, withUnsettled, type Unsettled } from '@nexgile/spec-model/unsettled'
import { changedWords } from '@nexgile/spec-model/what-changed'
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
import { flagsOfDocument } from '../flags/of-feature.ts'
import { fullDepthOf } from '../full-depth.ts'
import { featureAddress } from '../recovery/page-docs.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import { withdrawSuggestion } from '../suggestions.ts'
import { projectTemplateText, projectWritingStandard } from '../templates.ts'
import { uuidArray } from '../work-items/rules.ts'
import { placesInTree } from './in-tree.ts'
import { newerPages } from './newer-page.ts'
import { DESIGN_UPDATE_KIND, readDesign, type DesignDocument } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** What `onResult` needs from the time the prompt was built. */
interface DesignContext {
  documentId: string
  base: string
  specs: Array<Pick<FinishedSpec, 'title' | 'finishedOn'>>
  /** DPH-7: proposed from the requirements of a feature of which nothing is built. */
  isPlanned: boolean
  /** DGN-3: the feature whose open flags stand at the beginning of the design. */
  deep?: { featureId: string }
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
    order by design_scope desc, ${nameOrder(tx, tx.fragment`title`)}, id limit ${FEATURE_DESIGN_LIMITS.parts}`
  const folder = posix.dirname(fileOf(design))
  return rows.map((row) => {
    const path = posix.relative(folder, fileOf(row))
    const title = row.title.replace(/[[\]\\]/g, '\\$&')
    return { name: row.title, line: designFactsOf(row.markdown).line, link: `[${title}](${/[\s()<>]/.test(path) ? `<${path}>` : path})` }
  })
}

/** The sections of the design of a feature in full depth, as the prompt tells them. */
async function deepTemplate(tx: OrgTx, projectId: string, isPlanned: boolean): Promise<string[]> {
  const { language } = await projectWritingStandard(tx, projectId)
  return designPageTemplateLines('feature', language, await projectTemplateText(tx, projectId, 'system-design-feature'), isPlanned)
}

/** What people rejected of the answers about these specs, or of those from the requirements of a feature that is `planned`, the newest first. */
async function rejectedOf(tx: OrgTx, documentId: string, about: readonly string[] | 'planned'): Promise<string[]> {
  if (about.length === 0) return []
  const isAbout = about === 'planned' ? tx.fragment`j.result->>'isPlanned' = 'true'` : tx.fragment`j.result->'specIds' ?| ${`{${about.join(',')}}`}::text[]`
  const rows = await tx.named('specs.feature_designs.rejected')<{ text: string }>`
    select coalesce(nullif(s.after_text, ''), s.before_text) as text from spec_suggestions s
    join agent_jobs j on j.org_id = s.org_id and j.id::text = s.source_ref->>'agentRunId' and j.kind = ${DESIGN_UPDATE_KIND}
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'rejected' and s.source = 'agent' and ${isAbout}
    order by s.decided_at desc nulls last limit 20`
  return rows.map((row) => row.text).filter((text) => text.trim() !== '')
}

interface OpenPoints {
  flags: readonly Unsettled[]
  language: SpecLanguage
  /** The text of an answer without the keys by which it knows the points. */
  read?(text: string): string
}
const NONE_OPEN: OpenPoints = { flags: [], language: 'en' }

/** What is open about the feature, as the beginning of its design says it now. An answer that says nothing of a point does not hide it. */
async function openPointsOf(tx: OrgTx, job: Pick<AgentJobRow, 'requestedBy' | 'projectId'>, of: { featureId: string; isPlanned: boolean }, reply: string): Promise<OpenPoints> {
  const { language } = await projectWritingStandard(tx, job.projectId)
  const [feature] = await tx.named('specs.feature_designs.open_points')<{ name: string; title: string; markdown: string }>`select name, title, markdown from spec_documents where org_id = ${tx.orgId} and id = ${of.featureId} and deleted_at is null`
  if (!feature || !job.requestedBy) return { ...NONE_OPEN, language }
  const said = parseOpenPoints(reply)
  const page = { title: feature.title, address: featureAddress(feature.name) }
  const none = { today: notLookedAt(language), otherwise: notLookedAt(language) }
  const all = await flagsOfDocument(tx, job.requestedBy, job.projectId, of.featureId, feature.markdown)
  const read = (text: string) => withoutFlagKeys(text, all)
  const flags = all.flatMap((f): Unsettled[] => {
    const { today, otherwise } = said.get(f.key) ?? none
    return f.decision === null ? [{ question: f.question, page, number: f.number, today: read(today), otherwise: read(otherwise), isNew: of.isPlanned }] : []
  })
  return { flags, language, read }
}

/** The front matter of the design stays as it is, whatever the answer made of it: the scope and the feature are not the agent's to change. */
const withFrontMatterOf = (base: string, reply: string): string => `${frontMatterOfMarkdown(base) ? base.slice(0, base.length - bodyOfMarkdown(base).length) : ''}${bodyOfMarkdown(reply).replace(/^\s+/, '')}`

/** The suggestions that say what is, each with where it is from; those that tell of the change are left out. Pure. */
export function plannedOf(base: string, reply: string, specs: DesignContext['specs'], isPlanned = false, open: OpenPoints = NONE_OPEN): SuggestionPlan {
  const parsed = explainSpecAgentDocumentReply(reply)
  if (!parsed.ok) throw new Error('the answer holds no document')
  const plan = planSuggestions({ base, reply: withUnsettled(withFrontMatterOf(base, open.read?.(parsed.markdown) ?? parsed.markdown), open.flags, open.language), kind: 'system_design' })
  const reasons = parseDesignReasons(reply, specs.length)
  const suggestions = plan.suggestions.flatMap((planned) => {
    const before = plan.baseKeys.slice(planned.hunk.baseFrom, planned.hunk.baseTo).join('\n\n')
    const already = new Set(tellsOfChange(before))
    // what is open says what would change: the rest of the design does not
    if (tellsOfChange(withoutUnsettled(planned.markdown)).some((phrase) => !already.has(phrase))) return []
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
    // which text of the page the agent reads: that much is in the design once it answered (newer-page.ts)
    const [page] = isPlanned && design.featureId !== null ? await tx.named('specs.feature_designs.page')<{ sha: string }>`select markdown_sha256 as sha from spec_documents where org_id = ${tx.orgId} and id = ${design.featureId}` : []
    return {
      specId: null,
      documentId: design.id,
      target: null,
      baseVersions: [{ documentId: design.id, revision: design.revision }],
      result: { kind: DESIGN_UPDATE_KIND, specIds, isFirst, ...(isPlanned ? { isPlanned, pageSha256: page?.sha ?? null } : {}), counts: { specs: specIds.length } },
    }
  },

  async buildRequest(tx, job, ctx) {
    const design = job.documentId ? await readDesign(tx, job.documentId) : null
    if (!design) throw new AgentJobTargetGone('document_deleted')
    const { specIds, isFirst, isPlanned } = askedOf(job)
    const specs = await readSpecs(tx, design.projectId, specIds)
    const repositories = isFirst && ctx.repositoryAvailable ? readingSplit(await connectedRepositories(tx, design.projectId)).main.map((r) => r.fullName) : []
    if (specs.length === 0 && !isFirst && !isPlanned) throw new AgentJobTargetGone('spec_deleted')
    if (specs.length === 0 && repositories.length === 0 && !isPlanned) throw new AgentJobTargetGone('no_repository', 'no_repository')
    const [feature] = design.featureId
      ? await tx.named('specs.feature_designs.feature_text')<{ name: string; title: string; markdown: string }>`select name, title, markdown from spec_documents where org_id = ${tx.orgId} and id = ${design.featureId}`
      : []
    if (isPlanned && !feature) throw new AgentJobTargetGone('document_deleted')
    // what the page says anew since the design was written; without a version of then the whole page is compared
    const [newer] = isPlanned && !isFirst ? await newerPages(tx, design.projectId, { designIds: [design.id] }) : []
    // (a proposal is there in full depth alone: DPH-7)
    const isDeep = design.featureId !== null && (isPlanned || fullDepthOf(tx.orgId))
    const place = isDeep && feature ? (await placesInTree(tx, design.projectId)).get(feature.name) : undefined
    const linkTo = ({ name, title }: { name: string; title: string }) => ({ title, address: featureAddress(name) })
    const deep = isDeep && feature && job.requestedBy ? { above: place?.above ? linkTo(place.above) : null, below: (place?.parts ?? []).map(linkTo), flags: await flagsOfDocument(tx, job.requestedBy, design.projectId, design.featureId!, feature.markdown), template: await deepTemplate(tx, design.projectId, isPlanned) } : undefined
    const prompt = buildFeatureDesignPrompt({
      design: { file: posix.basename(fileOf(design)), title: design.title, scope: design.scope, markdown: design.markdown },
      feature: feature ?? null,
      specs,
      isFirst,
      isPlanned,
      ...(newer?.was ? { changes: changedWords(newer.was, newer.now) } : {}),
      parts: design.scope === 'feature' ? await partsFor(tx, design) : [],
      repositories,
      rejected: await rejectedOf(tx, design.id, isPlanned && !isFirst ? 'planned' : specIds),
      ...(deep ? { deep } : {}),
      // DSI-4: the team's words
      ...(ctx.terms ? { terms: await ctx.terms({ texts: [design.markdown, ...(feature ? [feature.markdown] : []), ...specs.flatMap((s) => [s.title, ...s.documents.map((d) => d.markdown)])] }) } : {}),
    })
    const context: DesignContext = { documentId: design.id, base: design.markdown, specs: specs.map(({ title, finishedOn }) => ({ title, finishedOn })), isPlanned, ...(deep ? { deep: { featureId: design.featureId! } } : {}) }
    return { prompt, context, ...(repositories.length === 0 ? { noFiles: true } : {}) }
  },

  async onResult(env, job, result, raw) {
    const { documentId, base, specs, isPlanned, deep } = raw as DesignContext
    const parsed = explainSpecAgentDocumentReply(result.reply)
    if (!parsed.ok) return { error: 'no_document', detail: parsed.problem }
    const open = deep ? await env.db.withOrg(job.orgId, (tx) => openPointsOf(tx, job, { featureId: deep.featureId, isPlanned }, result.reply), { ...(job.requestedBy ? { userId: job.requestedBy } : {}), name: 'specs.feature_designs.open_points' }) : undefined
    const plan = plannedOf(base, result.reply, specs, isPlanned, open)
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
