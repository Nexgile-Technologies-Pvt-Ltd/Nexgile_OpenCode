/**
 * `suggest_knowledge_change` (CAG-1): a coding agent proposes a change to a knowledge note (a runbook step that is no
 * longer true, a decision that changed) as a suggestion on the note's KB-3 document, through SPC-04's
 * `createSuggestion` with source `mcp` and the client's name on its badge, as `suggest_spec_change` does on a spec
 * document (decision SD-2: the agent edits documents only as suggestions). The note's text, and what
 * `search_knowledge` finds of it, change only when a person accepts it. A note written before KB-3 gets its document
 * first, from its stored text, as opening it in the web app does (`openNoteDocument`).
 *
 * The note is found by its `fileId` among the notes the person may read (`knowledge.read`); one they cannot read is
 * `not_found`, as one that does not exist. Suggesting needs `specs.document.suggest` on the note's document: a
 * Commenter or above of a project's note, an Owner or Admin of an organisation's note (KB-3's `ORG_KNOWLEDGE_ACTIONS`),
 * with `specs:write`; `forbidden` otherwise. An uploaded file (not a note) answers `invalid_input` (`details.reason`
 * `not_a_note`); a note too large for the editor `too_large`; text that looks like a credential `secret_found`.
 * SPC-04's quote rules and limits apply (`anchor_not_found`, `anchor_ambiguous`, `rate_limited`, `limit_reached`).
 * `feature_disabled` while `specs.coding_agent_writes` or `specs.knowledge` is off, and while
 * `specs.knowledge_documents` is off for a note that has no document yet.
 */
import type { SpecsMcpToolInput } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../http/errors.ts'
import { openNoteDocument } from '../../knowledge/documents.ts'
import { findFile } from '../../knowledge/files.ts'
import { getDocument } from '../../specs/reads.ts'
import { createSuggestion, suggestionJson, SuggestionTrialDone, trialEnv, type SuggestionsEnv } from '../../specs/suggestions.ts'
import { McpToolFailure } from '../errors.ts'
import { mayReadKnowledgeFile } from '../work-project.ts'
import { requireCodingAgentWrites } from './coding-agent-writes.ts'
import { personalDataPolicyFor, refusePersonalData, refuseSecrets, requireKnowledgeDocuments } from './create-knowledge-note.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, inOrg, knowledgeNoteUrl, organisationsOf } from './lookup.ts'
import { newLinesAt } from './new-lines.ts'
import { firstFoundForm, insertedAfter, quoteForms } from './quote-forms.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'

/** Makes the suggestion of a call, through `env`: the real one, or one that only tries it (`trialEnv`). */
async function suggest(deps: McpToolDeps, input: SpecsMcpToolInput<'suggest_knowledge_change'>, ctx: McpToolContext, env: SuggestionsEnv) {
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const what = `The knowledge note ${input.file}`
  const found = await findOne(deps, ctx, orgs, 'suggest_knowledge_change', what, async (tx) => {
    if (!(await mayReadKnowledgeFile(tx, ctx, input.file))) return null
    const file = await findFile(tx, input.file)
    return file ? { id: file.id, projectId: file.projectId ?? undefined, name: file.name, kind: file.kind, documentId: file.documentId } : null
  })
  requireCodingAgentWrites(deps, ctx, found.org)
  const at = { orgId: found.org.id, userId: ctx.principal.userId }
  if (!deps.app.flags.isEnabled('specs.knowledge', at)) throw new McpToolFailure('feature_disabled', 'Knowledge files are turned off for now in this organisation.', { flag: 'specs.knowledge' })
  const file = found.hit
  if (file.kind !== 'note') {
    throw new McpToolFailure('invalid_input', `${file.name} is an uploaded file, not a note: only a note takes suggestions. A person replaces the file in the web app.`, { reason: 'not_a_note' })
  }
  if (input.text !== undefined) {
    refuseSecrets(input.text)
    refusePersonalData(await personalDataPolicyFor(deps, ctx, found.org, 'suggest_knowledge_change'), input.text)
  }
  let documentId = file.documentId
  if (!documentId) {
    // a note written before KB-3 (or while the editor was off) gets its document, as opening it in the web app does
    requireKnowledgeDocuments(deps, ctx, found.org)
    const app = deps.app
    try {
      documentId = (await openNoteDocument(app.db, app.objects, app.auditSink, { userId: ctx.principal.userId, meta: ctx.meta }, { orgId: found.org.id, fileId: file.id, now: () => new Date(app.now()) })).documentId
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
      if (err instanceof ApiError && err.code === 'conflict') {
        const reason = (err.details as { reason?: unknown } | undefined)?.reason
        if (reason === 'too_large') throw new McpToolFailure('too_large', `${file.name} is larger than the editor takes, so it cannot take suggestions: a person changes it in the web app.`)
        if (reason === 'not_a_note') throw new McpToolFailure('invalid_input', `${file.name} is an uploaded file, not a note: only a note takes suggestions.`, { reason: 'not_a_note' })
        throw new McpToolFailure('unavailable', `${file.name} could not be opened in the editor just now (${String(reason ?? 'conflict')}): try again.`, { reason })
      }
      throw err
    }
  }
  const docId = documentId
  await inOrg(deps, ctx, found.org, 'suggest_knowledge_change', async (tx) => {
    const doc = await getDocument(tx, docId)
    if (!doc) throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
    // an organisation's note's document is in the organisation's knowledge project (KB-3), with its own rights
    await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: doc.projectId, documentId: doc.id })
  })
  const quote = { exact: input.quote.exact, ...(input.quote.prefix !== undefined ? { prefix: input.quote.prefix } : {}), ...(input.quote.suffix !== undefined ? { suffix: input.quote.suffix } : {}) }
  // as suggest_spec_change: a quote copied with its Markdown marks is looked for without them too (quote-forms.ts)
  const forms = quoteForms(quote, input.kind === 'replace' ? input.text : undefined)
  const row = await firstFoundForm(forms.length > 0 ? forms : [{ quote }], async (form) => {
    const asLines = input.kind === 'delete' || input.text === undefined ? 'inline' : await newLinesAt(env, ctx, found.org.id, docId, { kind: input.kind, text: input.text, note: input.note }, form)
    if (asLines !== 'inline') return asLines.row
    return createSuggestion(env, changeActorOf(ctx), found.org.id, docId, {
      kind: input.kind,
      anchor: { quote: form.quote },
      ...(input.text !== undefined ? { text: form.text ?? (input.kind === 'insert' ? insertedAfter(form.quote.exact, input.text) : input.text) } : {}),
      note: input.note,
    })
  })
  const s = suggestionJson(row)
  const url = `${knowledgeNoteUrl(deps, found.org.slug, docId)}?suggestion=${s.id}`
  return { result: { suggestion: { id: s.id, status: s.status, url } }, text: `Suggested a change (${input.kind}) to the note ${file.name}; it waits for a person to accept it: ${url}` }
}

/** What a trial says that the agent can correct (as for `suggest_spec_change`). */
const TO_CORRECT: ReadonlySet<string> = new Set(['anchor_not_found', 'anchor_ambiguous', 'invalid_input', 'validation_failed', 'secret_found', 'personal_data_found', 'too_large'])

export const suggestKnowledgeChangeTool = defineSpecsTool('suggest_knowledge_change', (deps, input, ctx) => suggest(deps, input, ctx, suggestionsEnvOf(deps)), {
  // a call that waits for a person (AUTO-1.2's Confirm, TRC-9's restricted files) is tried first, without writing anything
  async beforeHold(deps, input, ctx) {
    try {
      await suggest(deps, input, ctx, trialEnv(suggestionsEnvOf(deps)))
    } catch (err) {
      if (err instanceof SuggestionTrialDone) return
      if (!(err instanceof McpToolFailure || err instanceof ApiError) || TO_CORRECT.has(err.code)) throw err
    }
  },
})
