/**
 * `suggest_spec_change` (HND-01 step 4): propose a change to a spec document through SPC-04's `createSuggestion` with
 * source `mcp` and the client's name on its badge. The quote anchors it (`anchor_not_found`, `anchor_ambiguous` with
 * SPC-04's details); the document's text does not change until a person accepts it. Needs `specs.document.suggest` (a
 * Commenter or above, and `specs:write`); SPC-04's limits apply (30 a minute per MCP client, 200 an hour per document).
 * From an Ask the agent turn (AGT-2) it is the person's chat agent's suggestion: source `agent` (the **Spec agent**
 * badge) with the chat and the answer as its reference, in the chat's project only (agent-turn.ts), and within the
 * turn's limits (AGT-2.3: 200 suggestions in at most 30 documents, `limit_reached` past them). SSK-2.2: a turn's
 * suggestion on a requirements, bug, design, system design or task document answers `rules_not_read` until the turn
 * read the current version of every skill tied to that kind (mcp/turn-rules.ts).
 */
import { skillRuleActionOfKind } from '@nexgile/spec-model/skills'
import { suggestionJson, createSuggestion } from '../../specs/suggestions.ts'
import { checkTurnWrite, withTurnWrite } from '../agent-turn.ts'
import { checkTurnRules } from '../turn-rules.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, documentUrl, findOne, findVisibleDocument, inOrg, organisationsOf } from './lookup.ts'
import { firstFoundForm, quoteForms } from './quote-forms.ts'
import { changeActorOf, suggestionsEnvOf } from './services.ts'

export const suggestSpecChangeTool = defineSpecsTool(
  'suggest_spec_change',
  async (deps, input, ctx) => {
    const orgs = await organisationsOf(deps, ctx, input.organisation)
    const found = await findOne(deps, ctx, orgs, 'suggest_spec_change', `The document ${input.document}`, (tx) => findVisibleDocument(deps, tx, ctx.actor, input.document))
    const where = await inOrg(deps, ctx, found.org, 'suggest_spec_change', async (tx) => {
      await authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: found.hit.projectId, documentId: found.hit.id })
      const rows = await tx.named('mcp.document_link')<{ projectKey: string; specSlug: string | null }>`
        select p.key as "projectKey", s.slug as "specSlug"
        from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
        where d.org_id = ${tx.orgId} and d.id = ${found.hit.id}`
      return rows[0] ?? null
    })
    if (!where) throw new McpToolFailure('not_found', `The document ${input.document} was not found, or you cannot open it.`)
    await checkTurnWrite(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId })
    // SSK-2.2: a turn suggests on a kind of document once it read the skills tied to it (turn-rules.ts)
    await checkTurnRules(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId, action: skillRuleActionOfKind(found.hit.kind) })
    const quote = { exact: input.quote.exact, ...(input.quote.prefix !== undefined ? { prefix: input.quote.prefix } : {}), ...(input.quote.suffix !== undefined ? { suffix: input.quote.suffix } : {}) }
    // AGT-2: a quote copied with its Markdown marks is looked for without them too (quote-forms.ts); a replacement goes
    // to the quote's level, an inserted text stays as written
    const forms = quoteForms(quote, input.kind === 'replace' ? input.text : undefined)
    const row = await withTurnWrite(deps, ctx, { kind: 'suggestion', documentId: found.hit.id }, () =>
      firstFoundForm(forms.length > 0 ? forms : [{ quote }], (form) =>
        createSuggestion(suggestionsEnvOf(deps), changeActorOf(ctx), found.org.id, found.hit.id, {
          kind: input.kind,
          anchor: { quote: form.quote },
          ...(input.text !== undefined ? { text: form.text ?? input.text } : {}),
          note: input.note,
        }),
      ),
    )
    const s = suggestionJson(row)
    const url = `${documentUrl(deps, found.org.slug, where.projectKey, where.specSlug, found.hit.kind)}?suggestion=${s.id}`
    return { result: { suggestion: { id: s.id, status: s.status, url } }, text: `Suggested a change (${input.kind}) to the ${found.hit.kind} document; it waits for a person to accept it: ${url}` }
  },
  {
    // SSK-2.2: an automation's call kept for a person (AUTO-1.2) waits for the writing rules too, so that what the person
    // approves was written by them; the rest is checked when the approved call runs, as before
    async beforeHold(deps, input, ctx) {
      try {
        const orgs = await organisationsOf(deps, ctx, input.organisation)
        const found = await findOne(deps, ctx, orgs, 'suggest_spec_change', `The document ${input.document}`, (tx) => findVisibleDocument(deps, tx, ctx.actor, input.document))
        // the person's right first, as the call itself checks it: without it, the rules are not what they lack
        await inOrg(deps, ctx, found.org, 'suggest_spec_change', (tx) => authorizeAction(deps, tx, ctx.actor, 'document.suggest', { projectId: found.hit.projectId, documentId: found.hit.id }))
        await checkTurnRules(deps, ctx, { orgId: found.org.id, projectId: found.hit.projectId, action: skillRuleActionOfKind(found.hit.kind) })
      } catch (err) {
        if (!(err instanceof McpToolFailure) || err.code === 'rules_not_read') throw err
      }
    },
  },
)
