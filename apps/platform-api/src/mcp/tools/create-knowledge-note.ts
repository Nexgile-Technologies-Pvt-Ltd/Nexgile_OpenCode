/**
 * `create_knowledge_note` (CAG-1): a coding agent starts a knowledge note of a project (a runbook, a decision it had
 * to make) as a KB-3 document, and its text arrives as suggestions a person accepts (decision SD-2: the agent creates
 * and edits documents only as suggestions). SAG-02's `createNote` makes the note under its name with an empty text and
 * its Specs editor document in one transaction; then AGT-2.2's `suggestSections` adds one whole-block suggestion per
 * top-level section of the Markdown at the end of the document, source `mcp` with the client's name on the badge. Until
 * a person accepts them the note is empty, so `search_knowledge` finds nothing of the text.
 *
 * Needs `knowledge.manage` on the project (an Editor, Admin or Owner, with `specs:write`): `forbidden` otherwise, and
 * `not_found` for a project the person cannot see. A name a live file or note of the project has answers
 * `invalid_input` (`details.reason` `name_taken`, and `details.fileId` of the note, which `suggest_knowledge_change`
 * changes). Text that looks like it holds a credential answers `secret_found` and nothing is made (SAG-02 refuses such
 * a note when it is indexed), and text with personal data the organisation looks for `personal_data_found` (DSI-6). SAG-02's limits answer `limit_reached` (files of a project, bytes of the organisation),
 * SPC-04's limits stop the suggestions (`skipped` counts the sections left out). `feature_disabled` while
 * `specs.coding_agent_writes`, `specs.knowledge` or `specs.knowledge_documents` is off.
 */
import type { PersonalDataPolicy } from '@nexgile/platform-client'
import { findPersonalData } from '@nexgile/shared/personal-data'
import { ApiError } from '../../http/errors.ts'
import { createNote, type KnowledgeContext } from '../../knowledge/files.ts'
import { secretInTyped } from '../../knowledge/hide-secrets.ts'
import { countsOf, lookedFor, personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { mayManageKnowledge, suggestSections } from '../../specs/agent-chat/proposals.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import { requireCodingAgentWrites } from './coding-agent-writes.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { findOne, findVisibleProject, inOrg, knowledgeNoteUrl, organisationsOf } from './lookup.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'

/** `feature_disabled` while knowledge files, or notes in the Specs editor, are off for the organisation and the person. */
export function requireKnowledgeDocuments(deps: McpToolDeps, ctx: McpToolContext, org: Pick<McpOrganisation, 'id'>): void {
  const at = { orgId: org.id, userId: ctx.principal.userId }
  if (!deps.app.flags.isEnabled('specs.knowledge', at)) throw new McpToolFailure('feature_disabled', 'Knowledge files are turned off for now in this organisation.', { flag: 'specs.knowledge' })
  if (!deps.app.flags.isEnabled('specs.knowledge_documents', at)) {
    throw new McpToolFailure('feature_disabled', 'Knowledge notes in the editor are turned off for now: a person can write the note in the web app.', { flag: 'specs.knowledge_documents' })
  }
}

/** `secret_found` for text that looks like it holds a credential (the rule, never the text). */
export function refuseSecrets(text: string): void {
  const first = secretInTyped(text)
  if (first) throw new McpToolFailure('secret_found', 'The text looks like it holds a credential, so nothing was saved: write where the credential is kept instead.', { rule: first.rule })
}

/**
 * DSI-6: `personal_data_found` for a text with personal data the organisation's policy asks about, masks or refuses
 * (kinds and counts, never a value): no person is there to decide, so the agent leaves the values out.
 */
export function refusePersonalData(policy: PersonalDataPolicy | null, text: string): void {
  if (!policy) return
  const found = countsOf(lookedFor(policy, findPersonalData(text)))
  if (found.length === 0) return
  throw new McpToolFailure('personal_data_found', `The text holds personal data (${found.map((f) => `${f.kind}: ${f.count}`).join(', ')}), so nothing was saved: leave the values out or put a placeholder such as [name] in their place.`, { found })
}

/** The organisation's policy, or null while the check is off. */
export async function personalDataPolicyFor(deps: McpToolDeps, ctx: McpToolContext, org: McpOrganisation, tool: 'create_knowledge_note' | 'suggest_knowledge_change'): Promise<PersonalDataPolicy | null> {
  return personalDataOn(org.id) ? inOrg(deps, ctx, org, tool, (tx) => personalDataPolicy(tx)) : null
}

/** SAG-02's context of a note made through MCP: the app's audit sink and limits, with the call's log. */
export function knowledgeContextOf(deps: McpToolDeps, ctx: McpToolContext): KnowledgeContext {
  const app = deps.app
  return {
    audit: app.auditSink,
    config: app.config.knowledge,
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    onLimit: (limit) => {
      app.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Knowledge limit reached', { event: 'specs.limit_reached', limit })
    },
  }
}

export const createKnowledgeNoteTool = defineSpecsTool('create_knowledge_note', async (deps, input, ctx) => {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'create_knowledge_note', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  requireCodingAgentWrites(deps, ctx, found.org)
  requireKnowledgeDocuments(deps, ctx, found.org)
  const name = input.name
  const taken = await inOrg(deps, ctx, found.org, 'create_knowledge_note', async (tx) => {
    if (!(await mayManageKnowledge(tx, ctx.principal.userId, found.hit.id))) {
      throw new McpToolFailure('forbidden', `Your role in ${found.hit.key} does not allow adding knowledge: an Editor, Admin or Owner can.`)
    }
    const rows = await tx.named('mcp.knowledge_note.name')<{ id: string }>`
      select id from knowledge_files where org_id = ${tx.orgId} and project_id = ${found.hit.id} and name = ${name} and status <> 'deleted' limit 1`
    return rows[0]?.id ?? null
  })
  const nameTaken = (fileId: string | null) =>
    new McpToolFailure('invalid_input', `${found.hit.key} already has a knowledge file or note named "${name}": choose another name${fileId ? `, or suggest changes to that note with suggest_knowledge_change (file ${fileId})` : ''}.`, {
      reason: 'name_taken',
      ...(fileId ? { fileId } : {}),
    })
  if (taken) throw nameTaken(taken)
  refuseSecrets(input.markdown)
  refusePersonalData(await personalDataPolicyFor(deps, ctx, found.org, 'create_knowledge_note'), input.markdown)
  const app = deps.app
  let file
  try {
    file = await createNote(app.db, knowledgeContextOf(deps, ctx), app.objects, { userId: ctx.principal.userId, meta: ctx.meta }, { orgId: found.org.id, projectId: found.hit.id, name, markdown: '', documents: true, now: () => new Date(app.now()) }, { onlyNew: true })
  } catch (err) {
    // a note of the same name made meanwhile
    if (err instanceof ApiError && err.code === 'name_taken') throw nameTaken(null)
    throw err
  }
  const documentId = file.documentId
  if (!documentId) throw new McpToolFailure('unavailable', 'The note was made without its document: try suggest_knowledge_change on it.')
  const { ids, skipped } = await suggestSections(
    suggestionsEnvOf(deps),
    changeActorOf(ctx),
    found.org.id,
    documentId,
    input.markdown,
    (reason) => ctx.log.info('A section of a coding agent note was not suggested', { event: 'mcp.knowledge_note_section_skipped', reason }),
    null,
    { keepTitle: true },
  )
  const url = knowledgeNoteUrl(deps, found.org.slug, documentId)
  const left = skipped > 0 ? ` ${skipped} section${skipped === 1 ? ' was' : 's were'} not suggested (a limit or a section that cannot be placed).` : ''
  return {
    result: { note: { fileId: file.id, documentId, name: file.name, url }, suggestions: ids.length, skipped },
    text: `Created the note **${file.name}** in ${found.hit.key}, empty; your text waits in it as ${ids.length} suggestion${ids.length === 1 ? '' : 's'} for a person to accept: ${url}.${left}`,
  }
})
