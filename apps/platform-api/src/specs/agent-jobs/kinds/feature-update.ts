/**
 * DOC-1.2: the `feature_update` kind of agent job, on SAG-01's pipeline (`registerAgentJobKind`). The agent brings one
 * feature document (DOC-1.1) up to date with one spec that changes it: a Refine of the feature with a fixed
 * instruction (`FEATURE_UPDATE_INSTRUCTION`) and the spec's documents as its sources, whose answer becomes whole-block
 * SPC-04 suggestions of source `agent` with the job's run as reference (`writeBlockSuggestions`). Nothing changes the
 * feature until a person accepts a suggestion.
 *
 * - Who starts it: the server when the spec is finished (feature-updates.ts, `source: 'automation'` with no
 *   automation, as the person whose change finished it), or a person (`POST …/agent-jobs`, `{ kind: 'feature_update',
 *   specId, documentId }`, `specs.document.edit`).
 * - Refusals (the create route's, and the reason a finished spec's update records): 422 `invalid_target` (no such
 *   spec in the project, not a feature document of the project, or the spec does not change that feature), 403 / 404
 *   through SPC-01's `authorizeSpecs` (`document.edit` on the project), 409 `phase_approved` (the feature document is
 *   approved: reopen it first), 422 `document_too_large`, 400 for an instruction, a selection, a target, work items or
 *   sources.
 * - IMP-3: when people linked the spec's criteria to rules of the feature, the prompt names those rules, and an answer
 *   that changed another rule gets that one's own words back (`keepUnlinkedRules`). An answer that changes nothing means
 *   the feature says already what the spec decided: the linked rules are live from its finish (`landUnchanged`).
 * - RUL-1: a rule that stays keeps its id (`settledFeatureText`), and a new one gets the next number where the feature's
 *   rules have ids. So what they rest on in the code stays with them.
 * - DPH-1, with `specs.full_depth`: the spec's requirements are not the agent's to write. They are suggested word for word
 *   (`suggestFinishedRequirements`; before this job when the server started it), the prompt names them, and what the agent added
 *   to the rules is taken out of its answer (`withoutNewRules`).
 * - A spec reopened and finished again is read again, so its newest answer takes the place of the suggestions that an
 *   earlier update of this spec left pending on the feature: those are withdrawn (`withdrawEarlier`). Else a person
 *   had to choose between two or three ways to write the same change.
 * - The turn reads its prompt only (`noFiles`): the feature and the spec's documents, inside `<untrusted_…>` tags.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_JOB_LIMITS } from '@nexgile/platform-client'
import { explainSpecAgentDocumentReply, parseWorkflowState } from '@nexgile/spec-model'
import { withoutNewRules } from '@nexgile/spec-model/change-requirements'
import { keepUnlinkedRules, type RuleChangeAction } from '@nexgile/spec-model/feature-rules'
import { buildFeatureUpdatePrompt } from '@nexgile/spec-model/features'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { ApiError } from '../../../http/errors.ts'
import { authorizeSpecs } from '../../authz.ts'
import { changesForUpdate, landUnchanged } from '../../feature-rules.ts'
import { requirementsAdded, suggestFinishedRequirements } from '../../finished-requirements.ts'
import { settledFeatureText } from '../../rule-ids.ts'
import { projectWritingStandard } from '../../templates.ts'
import { planSuggestions } from '../block-diff.ts'
import { AgentJobTargetGone, invalidTarget, promptDocuments, readSpec, writeBlockSuggestions } from '../document-kinds.ts'
import { registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../service.ts'
import type { AgentJobRow } from '../store.ts'
import { withdrawSuggestion } from '../../suggestions.ts'
import { refuseOtherFields } from './report.ts'

export const FEATURE_UPDATE_KIND = 'feature_update'

interface FeatureDocument {
  id: string
  name: string | null
  title: string
  markdown: string
  revision: number
  lock: string
}

/** A live feature document of the project. */
async function readFeature(tx: OrgTx, projectId: string, documentId: string): Promise<FeatureDocument | null> {
  const rows = await tx.named('specs.agent_jobs.feature_document')<FeatureDocument>`
    select id, name, title, markdown, revision::float8 as revision, lock from spec_documents
    where org_id = ${tx.orgId} and id = ${documentId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null`
  return rows[0] ?? null
}

/** Whether the spec changes the feature (DOC-1.1's link). */
async function linked(tx: OrgTx, specId: string, documentId: string): Promise<boolean> {
  const rows = await tx.named('specs.agent_jobs.feature_linked')<{ one: number }>`
    select 1 as one from spec_feature_links where org_id = ${tx.orgId} and spec_id = ${specId} and document_id = ${documentId}`
  return rows.length > 0
}

/** What `onResult` needs from the time the prompt was built. */
interface FeatureJobContext {
  base: string
  documentId: string
  specId: string
  /** IMP-3: the rules the spec may change; null when nobody linked any (every rule may change, as before). */
  linked: Array<{ ref: string | null; text: string; action: RuleChangeAction }> | null
  /** DPH-1: the platform puts the spec's requirements there itself. */
  addsItself?: boolean
}

export const featureUpdateKind: AgentJobKind = {
  kind: FEATURE_UPDATE_KIND,
  automatable: false,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'instruction', 'selection', 'workItemIds', 'sources'])
    if (!input.specId) throw invalidTarget('spec_required', 'specId is required: the spec the feature is brought up to date with.')
    if (!input.documentId) throw invalidTarget('document_required', 'documentId is required: the feature document.')
    const spec = await readSpec(tx, input.projectId, input.specId)
    if (!spec) throw invalidTarget('spec_not_in_project', 'specId is not a spec of this project.')
    const doc = await readFeature(tx, input.projectId, input.documentId)
    if (!doc) throw invalidTarget('not_feature_document', 'documentId is not a feature document of this project.')
    if (!(await linked(tx, spec.id, doc.id))) throw invalidTarget('not_linked', 'This spec does not change this feature: add the feature to the spec first.')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
    if (doc.lock === 'approved') throw new ApiError('phase_approved', 'This document is approved: reopen it before the agent works on it.')
    if (doc.markdown.length > AGENT_JOB_LIMITS.replyChars) {
      throw new ApiError('document_too_large', `This document is longer than ${AGENT_JOB_LIMITS.replyChars} characters: the agent cannot return it whole.`, {
        details: { max: AGENT_JOB_LIMITS.replyChars },
      })
    }
    return { specId: spec.id, documentId: doc.id, target: null, baseVersions: [{ documentId: doc.id, revision: doc.revision }] }
  },

  async buildRequest(tx, job, ctx) {
    if (!job.specId) throw new AgentJobTargetGone('spec_deleted')
    if (!job.documentId) throw new AgentJobTargetGone('document_deleted')
    const spec = await readSpec(tx, job.projectId, job.specId)
    if (!spec) throw new AgentJobTargetGone('spec_deleted')
    const doc = await readFeature(tx, job.projectId, job.documentId)
    if (!doc) throw new AgentJobTargetGone('document_deleted')
    const state = parseWorkflowState(spec.workflow)
    const documents = await promptDocuments(tx, job, spec)
    const project = (await projectWritingStandard(tx, job.projectId)).language
    const language = writingLanguageOf({ kind: 'feature', markdown: doc.markdown }, [], project)
    const rules = ctx.ruleStates ? await changesForUpdate(tx, spec.id, doc.id, ctx.ruleStates.at) : []
    const added = ctx.fullDepth ? await requirementsAdded(tx, spec.id, doc.id) : null
    const prompt = buildFeatureUpdatePrompt({
      feature: { name: doc.name ?? 'feature', title: doc.title, markdown: doc.markdown },
      specName: spec.title,
      specType: spec.type,
      flow: state?.flow ?? 'quick',
      documents,
      ...(rules.length > 0 ? { rules } : {}),
      ...(added ? { added } : {}),
      // LNG-3: the feature stays in its language, whatever the spec is in; nothing is said while all is English
      ...(language === 'en' && project === 'en' ? {} : { language }),
      // DSI-4: the team's words for what the feature and the spec are about
      ...(ctx.terms ? { terms: await ctx.terms({ texts: [doc.markdown, spec.title, ...documents.map((d) => d.markdown)] }) } : {}),
    })
    const context: FeatureJobContext = { base: doc.markdown, documentId: doc.id, specId: spec.id, linked: rules.length > 0 ? rules.map(({ ref, text, action }) => ({ ref, text, action })) : null, ...(added ? { addsItself: true } : {}) }
    return { prompt, context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const context = raw as FeatureJobContext
    // they do not hang on the agent's answer; those that the finish suggested wait already
    const { made } = context.addsItself && job.requestedBy ? await suggestFinishedRequirements(env, job.orgId, { specId: context.specId, documentId: context.documentId, userId: job.requestedBy }) : { made: 0 }
    const parsed = explainSpecAgentDocumentReply(result.reply)
    if (!parsed.ok) return { error: 'no_document', detail: parsed.problem, ...(made > 0 ? { suggestionCount: made } : {}) }
    const written = context.addsItself ? withoutNewRules(context.base, parsed.markdown).markdown : parsed.markdown
    // RUL-1: a rule that stays keeps its id, whatever the answer made of it, and with it its evidence
    const gone = (context.linked ?? []).filter((l) => l.action !== 'change')
    const answered = env.flagEnabled('specs.rule_evidence', { orgId: job.orgId })
      ? await settledFeatureText(env.db, job.orgId, context.documentId, context.base, written, gone)
      : written
    const reply = context.linked ? keepUnlinkedRules(context.base, answered, context.linked).markdown : answered
    const plan = planSuggestions({ base: context.base, reply, kind: 'feature' })
    if (plan.suggestions.length === 0) {
      if (context.linked && env.flagEnabled('specs.rule_states', { orgId: job.orgId })) {
        await env.db.withOrg(job.orgId, (tx) => landUnchanged(tx, context.specId, context.documentId, new Date(env.now())), { name: 'specs.feature_rules.land_unchanged' })
      }
      return { suggestionCount: made, skippedCount: plan.skipped }
    }
    // first: a block that carries a pending suggestion takes no other one, so the older words would win
    if (job.requestedBy) await withdrawEarlier(env, job, context.documentId, context.specId)
    const { outcome } = await writeBlockSuggestions(env, job, result, context.documentId, plan)
    return made > 0 ? { ...outcome, suggestionCount: (outcome.suggestionCount ?? 0) + made } : outcome
  },
}

/** What an earlier update of the feature with this spec suggested and nobody decided yet is withdrawn. */
async function withdrawEarlier(env: AgentJobsEnv, job: AgentJobRow, documentId: string, specId: string): Promise<void> {
  const earlier = await env.db.withOrg(
    job.orgId,
    (tx) => tx.named('specs.agent_jobs.earlier_feature_updates')<{ id: string; authorUserId: string }>`
      select s.id, s.author_user_id as "authorUserId" from spec_suggestions s
      join agent_jobs j on j.org_id = s.org_id and j.id::text = s.source_ref->>'agentRunId'
      where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.status = 'pending' and s.source = 'agent' and s.author_user_id is not null
        and j.kind = ${FEATURE_UPDATE_KIND} and j.spec_id = ${specId} and j.id <> ${job.id}
      order by s.created_at`,
    { name: 'specs.agent_jobs.earlier_feature_updates' },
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

let registered = false
/** Registers `feature_update` (once per process; the API's create route and the worker's dispatcher). */
export function registerFeatureUpdateKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(featureUpdateKind)
}
