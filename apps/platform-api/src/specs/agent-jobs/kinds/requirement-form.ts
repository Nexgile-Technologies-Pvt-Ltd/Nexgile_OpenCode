/**
 * DPH-1: the `requirement_form` kind of agent job, **Bring this page to the new form** (../../new-form.ts). The agent writes the rules of one
 * line of a feature as requirements with a title, the story where the page tells one, and numbered criteria. Each becomes a
 * suggestion of its own that a person accepts or rejects; nothing changes the page before.
 *
 * - Who starts it: a person who may edit the feature (`POST …/agent-jobs`, `{ kind: 'requirement_form', documentId }`). Never the server
 *   or an automation: a page keeps its form until somebody asks.
 * - Refusals of the create route: 422 `invalid_target` (`not_feature_document`; `nothing_to_form`: no rule of one line, or none that holds
 *   words alone; `form_waits`: all of them wait as suggestions), 409 `phase_approved`, 422 `document_too_large`, 403 `feature_disabled` while
 *   `specs.full_depth` is off, 400 for any other field.
 * - One job takes up to `NEW_FORM_RULES` rules. Its report says how many stayed as they are and how many are left for the next one.
 * - What the answer may do to a rule is not the agent's to say (`newFormsOf`): one that lost a number or a "not" is written in the words of
 *   the rule, and one that cannot stand on the page is left out.
 * - The turn reads its prompt only (`noFiles`).
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_JOB_LIMITS, type RequirementFormJobReport } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { buildNewFormPrompt, newFormKeys, newFormsOf, parseNewFormReply, type LineBlock } from '@nexgile/spec-model/new-form'
import { writingLanguageOf } from '@nexgile/spec-model/writing-language'
import { ApiError } from '../../../http/errors.ts'
import { authorizeSpecs } from '../../authz.ts'
import { FULL_DEPTH_FLAG } from '../../full-depth.ts'
import { newFormWriter, recordOf, rulesToForm } from '../../new-form.ts'
import { allocateRuleIds } from '../../rule-ids.ts'
import { createWrittenSuggestion } from '../../suggestions.ts'
import { projectWritingStandard } from '../../templates.ts'
import { agentActorOf, AgentJobTargetGone, endedBy, invalidTarget, noRoomFor } from '../document-kinds.ts'
import { registerAgentJobKind, type AgentJobKind } from '../service.ts'
import { refuseOtherFields, saveReport } from './report.ts'

export const REQUIREMENT_FORM_KIND = 'requirement_form'

interface FeaturePage {
  id: string
  title: string
  markdown: string
  revision: number
  lock: string
}

async function readPage(tx: OrgTx, projectId: string, documentId: string): Promise<FeaturePage | null> {
  const rows = await tx.named('specs.new_form.page')<FeaturePage>`
    select id, title, markdown, revision::float8 as revision, lock from spec_documents
    where org_id = ${tx.orgId} and id = ${documentId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null`
  return rows[0] ?? null
}

/** What `onResult` needs from the time the prompt was built. */
interface NewFormContext {
  documentId: string
  markdown: string
  blocks: LineBlock[]
  language: SpecLanguage
  left: number
  more: number
}

export const requirementFormKind: AgentJobKind = {
  kind: REQUIREMENT_FORM_KIND,
  automatable: false,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['specId', 'target', 'instruction', 'selection', 'workItemIds', 'sources'])
    if (!input.documentId) throw invalidTarget('document_required', 'documentId is required: the feature document.')
    const page = await readPage(tx, input.projectId, input.documentId)
    if (!page) throw invalidTarget('not_feature_document', 'documentId is not a feature document of this project.')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
    if (!env.flagEnabled(FULL_DEPTH_FLAG, { orgId: tx.orgId, userId: actor.userId })) throw new ApiError('feature_disabled')
    if (page.lock === 'approved') throw new ApiError('phase_approved', 'This document is approved: reopen it before the agent works on it.')
    if (page.markdown.length > AGENT_JOB_LIMITS.replyChars) {
      throw new ApiError('document_too_large', `This document is longer than ${AGENT_JOB_LIMITS.replyChars} characters: the agent cannot read it whole.`, { details: { max: AGENT_JOB_LIMITS.replyChars } })
    }
    const { blocks, waiting } = await rulesToForm(tx, page.id, page.markdown)
    if (blocks.length === 0) {
      throw waiting > 0
        ? invalidTarget('form_waits', 'Every rule of one line on this page has its new form as a suggestion already.')
        : invalidTarget('nothing_to_form', 'This page has no rule of one line that could be brought to the new form.')
    }
    return { specId: null, documentId: page.id, target: null, baseVersions: [{ documentId: page.id, revision: page.revision }] }
  },

  async buildRequest(tx, job, ctx) {
    const page = job.documentId ? await readPage(tx, job.projectId, job.documentId) : null
    if (!page) throw new AgentJobTargetGone('document_deleted')
    const { blocks, left, more } = await rulesToForm(tx, page.id, page.markdown)
    if (blocks.length === 0) throw new AgentJobTargetGone('nothing_to_form')
    const { language: project } = await projectWritingStandard(tx, job.projectId)
    const language = writingLanguageOf({ kind: 'feature', markdown: page.markdown }, [], project)
    const prompt = buildNewFormPrompt({
      title: page.title,
      markdown: page.markdown,
      rules: newFormKeys(blocks),
      language,
      ...(ctx.terms ? { terms: await ctx.terms({ texts: [page.markdown] }) } : {}),
    })
    const context: NewFormContext = { documentId: page.id, markdown: page.markdown, blocks, language, left, more }
    return { prompt, context, noFiles: true }
  },

  async onResult(env, job, result, raw) {
    const { documentId, markdown, blocks, language, left, more } = raw as NewFormContext
    const written = parseNewFormReply(result.reply, new Set(newFormKeys(blocks).map((k) => k.key)), language)
    if (!written) return { error: 'no_verdict', detail: 'no_requirements' }
    if (!job.requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
    const forms = newFormsOf(markdown, blocks, written, language)
    const asked = blocks.reduce((n, b) => n + b.rules.length, 0)
    const actor = agentActorOf(job, job.requestedBy, result)
    const full = await noRoomFor(env, job, documentId, forms.length)
    if (full) return full
    const missing = forms.flatMap((f) => f.block.rules).filter((r) => r.ref === null).length
    const fresh = await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const page = await readPage(tx, job.projectId, documentId)
        return page ? allocateRuleIds(tx, { projectId: job.projectId, documentId, title: page.title }, ruleIdsOf(page.markdown), missing) : null
      },
      { userId: job.requestedBy, name: 'specs.new_form.numbers' },
    )
    if (!fresh) return { error: 'target_gone', detail: 'document_deleted' }
    let made = 0
    let rules = 0
    const report = async <T>(outcome: T): Promise<T> => {
      const counts: RequirementFormJobReport['counts'] = { rules, left: left + asked - rules, more }
      await saveReport(env, job, () => ({ kind: REQUIREMENT_FORM_KIND, counts }))
      return outcome
    }
    for (const form of forms) {
      const refs = form.block.rules.map((r) => r.ref ?? fresh.shift()!)
      try {
        const out = await createWrittenSuggestion(env.suggestions, { ...actor, sourceDetails: { ...actor.sourceDetails, newForm: recordOf(form) } }, job.orgId, documentId, {
          write: (live, adapter, kind) => newFormWriter(live, adapter, kind, form, refs, language),
        })
        if (!('row' in out)) continue
        made++
        rules += form.block.rules.length
      } catch (err) {
        const outcome = endedBy(err, { suggestionCount: made, skippedCount: asked - rules })
        if (outcome) return report(outcome)
        throw err
      }
    }
    return report({ suggestionCount: made, skippedCount: asked - rules })
  },
}

let registered = false
/** Registers `requirement_form` (once per process; the API's create route and the worker's dispatcher). */
export function registerRequirementFormKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(requirementFormKind)
}
