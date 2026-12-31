/**
 * RUL-1: the ids of rules (`REQ-BIL-014`) in a text that an agent writes for a feature document, so that no two rules of
 * a project ever have one.
 *
 * - `propose_document`: ids that the project gave before become the next free numbers, in the text and in its evidence,
 *   and the answer says which; one written twice in the text refuses the call, for nothing says which rule is meant.
 *   So does a text with more rules without an id than with one: the form of a spec's requirements, where a heading has
 *   the id, and the user story and the criteria below it could never rest on a line of code or be sent to be checked.
 *   DPH-1, DPH-2: while `specs.full_depth` is on, that form is a requirement in full depth, which a feature's page asks for:
 *   its criteria are numbered after its id and its story is no rule, so only the lines outside a requirement count.
 * - `suggest_spec_change`: such an id refuses the call and names the next free one. So does a text that leaves out the
 *   id of a rule that stays. DPH-7, while `specs.full_depth` is on: and one that puts a requirement outside the sections that hold rules,
 *   as the first text of a new page easily does: the page would go on saying that it has none.
 *
 * While `specs.rule_evidence` is off, ids are text like any other.
 */
import type { OrgTx } from '@nexgile/db'
import { droppedRuleIds, idsOfPassage, misplacedRequirements, repeatedRuleIds, replaceRuleIds, ruleIdsOf, rulesWithoutId, writtenRuleId } from '@nexgile/spec-model/feature-rule-ids'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { criterionIdFor } from '@nexgile/spec-model/requirement-ids'
import type { AcceptedTextCheck } from '../../specs/suggestions.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { claimOrRenumber, claimRuleIds, exampleIdsOf, giveBackRuleIds, nextFreeRuleId, type ClaimedRuleIds } from '../../specs/rule-ids.ts'
import { McpToolFailure } from '../errors.ts'
import { agentTurnOf } from '../agent-turn.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'

const NAMED_MAX = 10

const listed = (ids: readonly string[]) => `${ids.slice(0, NAMED_MAX).join(', ')}${ids.length > NAMED_MAX ? ` and ${ids.length - NAMED_MAX} more` : ''}`

export function ruleIdsOn(deps: McpToolDeps, ctx: McpToolContext, orgId: string): boolean {
  return deps.app.flags.isEnabled('specs.rule_evidence', { orgId, userId: ctx.principal.userId })
}

/** The ids of rules in this chat's earlier proposals of a feature of this name, not created yet: the same rules proposed again. */
async function idsProposedBefore(tx: OrgTx, chatId: string, name: string): Promise<Set<string>> {
  const rows = await tx.named('mcp.propose.rule_ids')<{ markdown: string }>`
    select p.value ->> 'markdown' as markdown from spec_agent_chat_messages m cross join lateral jsonb_array_elements(m.proposals) as p(value)
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and m.role = 'agent' and p.value ->> 'kind' = 'document' and p.value ->> 'documentType' = 'feature' and p.value ->> 'name' = ${name}
      and jsonb_typeof(p.value -> 'applied') is distinct from 'object'`
  return new Set(rows.flatMap((r) => ruleIdsOf(r.markdown)))
}

/** How many rules of a proposed text have no id. While full depth is off, a story and a criterion are such lines too. */
function countWithoutId(markdown: string, fullDepth: boolean): number {
  if (fullDepth) return rulesWithoutId(markdown).length
  const rules = parseFeatureRules(markdown)
  return rules.filter((r) => writtenRuleId(r) === null).length + rules.filter((r) => r.story).length
}

/** A proposed feature's text with ids that are its own from now on, and what changed. `fullDepth`: a requirement may have a story and criteria. */
export async function ownRuleIds(tx: OrgTx, input: { projectId: string; chatId: string; name: string; title: string; markdown: string; fullDepth?: boolean }): Promise<{ markdown: string; renumbered: Map<string, string> }> {
  const twice = repeatedRuleIds(input.markdown)
  if (twice.length > 0) throw new McpToolFailure('invalid_input', `markdown: ${listed(twice)} ${twice.length === 1 ? 'is the id' : 'are the ids'} of more than one rule. Give each rule an id of its own.`)
  const ids = ruleIdsOf(input.markdown)
  if (ids.length === 0) return { markdown: input.markdown, renumbered: new Map() }
  const bare = countWithoutId(input.markdown, input.fullDepth ?? false)
  if (bare > ids.length && input.fullDepth) {
    throw new McpToolFailure(
      'invalid_input',
      `markdown: ${bare} of its rules have no id and stand under no requirement with one, so no line of code can stand behind them. Begin the heading of each requirement ("### ${ids[0]}: …") and each line of its rules section ("- ${ids[0]}: …") with an id of its own; only the user story and the criteria below a requirement's heading need none. Then call again, with the evidence named by the new ids (${criterionIdFor(ids[0]!, 2)} is the second criterion of ${ids[0]}).`,
    )
  }
  if (bare > ids.length) {
    throw new McpToolFailure(
      'invalid_input',
      `markdown: ${bare} of its ${bare + ids.length} rules have no id, so no line of code can stand behind them. Every line of Requirements and of Behaviour and rules is one list item that says one rule and begins with an id of its own, such as "- ${ids[0]}: …". Write no user story, and no list of criteria under a heading: that is the form of a spec's requirements. Name the evidence of each rule by its new id, then call again.`,
    )
  }
  const renumbered = await claimOrRenumber(tx, { projectId: input.projectId, documentId: null, title: input.title }, ids, await idsProposedBefore(tx, input.chatId, input.name))
  return { markdown: replaceRuleIds(input.markdown, renumbered), renumbered }
}

export function renumberedNote(renumbered: ReadonlyMap<string, string>): string {
  if (renumbered.size === 0) return ''
  const pairs = [...renumbered].map(([from, to]) => `${from} is now ${to}`)
  return ` Rules of this project had ${renumbered.size === 1 ? 'one of its ids' : `${renumbered.size} of its ids`} before, so they are changed in the proposal and in its evidence: ${listed(pairs)}. Use the new ones from here on.`
}

/** What a suggestion's ids are checked with: `check` where its marks are written, `giveBack` when it was not made. */
export interface SuggestedRuleIds {
  check: AcceptedTextCheck
  /** The suggestion of the agent in which an id waits already. */
  waitsIn: (id: string) => string | undefined
  giveBack: () => Promise<void>
}

/** A refusal found where the marks are written; its words need the database (`refusedRuleIds`). */
class RuleIdsRefused extends Error {
  constructor(
    readonly why: 'repeated' | 'taken' | 'dropped' | 'misplaced',
    readonly ids: readonly string[],
  ) {
    super('rule ids refused')
  }
}

/**
 * The ids that the agent gave in this document before and that it may write again: those of the suggestions that the new one takes the place of, and
 * of those that this chat took back. Nobody else has them, and the requirement keeps its id when it is written anew. An id that waits in another
 * suggestion is none of them.
 */
async function idsGivenBefore(tx: OrgTx, ctx: McpToolContext, documentId: string, insteadOf: readonly string[]): Promise<{ own: string[]; waiting: Map<string, string> }> {
  const chatId = agentTurnOf(ctx)?.chatId ?? null
  const rows = await tx.named('mcp.suggest.rule_ids_before')<{ id: string; status: string; text: string }>`
    select id, status, after_text as text from spec_suggestions
    where org_id = ${tx.orgId} and document_id = ${documentId} and author_user_id = ${ctx.principal.userId} and after_text <> ''
      and (status = 'pending' or (status = 'withdrawn' and (id = any(${`{${insteadOf.join(',')}}`}::uuid[]) or source_ref ->> 'agentChatId' = ${chatId})))`
  const free = (r: { id: string; status: string }) => r.status === 'withdrawn' || insteadOf.includes(r.id)
  const waiting = new Map(rows.filter((r) => !free(r)).flatMap((r) => idsOfPassage(r.text).map((id) => [id, r.id] as const)))
  return { own: rows.filter(free).flatMap((r) => idsOfPassage(r.text)).filter((id) => !waiting.has(id)), waiting }
}

/** The check of a suggestion's text on a feature document; null when there is nothing to check. `insteadOf`: the suggestions that it takes the place of. */
export async function suggestedRuleIds(deps: McpToolDeps, ctx: McpToolContext, orgId: string, doc: { id: string; projectId: string; kind: string }, text: string | undefined, insteadOf: readonly string[] = []): Promise<SuggestedRuleIds | null> {
  if (doc.kind !== 'feature' || !ruleIdsOn(deps, ctx, orgId)) return null
  const isDeep = fullDepthOn(deps.app.flags, orgId, ctx.principal.userId)
  const written = idsOfPassage(text ?? '')
  let waiting: ReadonlyMap<string, string> = new Map()
  const claimed: ClaimedRuleIds =
    written.length === 0
      ? { taken: [], raised: [] }
      : await deps.app.db.withOrg(
          orgId,
          async (tx) => {
            const [row] = await tx.named('mcp.suggest.rule_ids')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${doc.id}`
            const before = isDeep ? await idsGivenBefore(tx, ctx, doc.id, insteadOf) : null
            if (before) waiting = before.waiting
            const markdown = row?.markdown ?? ''
            // the first requirement may be written after the others: the number that the template shows is still its own
            const example = before ? exampleIdsOf(markdown).filter((id) => !before.waiting.has(id)) : []
            return claimRuleIds(tx, { projectId: doc.projectId, documentId: doc.id }, written, new Set([...ruleIdsOf(markdown), ...(before?.own ?? []), ...example]))
          },
          { userId: ctx.principal.userId, name: 'mcp.suggest_spec_change.rule_ids' },
        )
  const taken = new Set([...claimed.taken, ...written.filter((id) => waiting.has(id))])
  const check: AcceptedTextCheck = (before, after) => {
    const misplaced = isDeep ? misplacedRequirements(before, after) : []
    if (misplaced.length > 0) throw new RuleIdsRefused('misplaced', misplaced)
    const had = new Set(ruleIdsOf(before))
    const twiceBefore = new Set(repeatedRuleIds(before))
    const repeated = repeatedRuleIds(after).filter((id) => !twiceBefore.has(id))
    if (repeated.length > 0) throw new RuleIdsRefused('repeated', repeated)
    const given = ruleIdsOf(after).filter((id) => !had.has(id) && taken.has(id))
    if (given.length > 0) throw new RuleIdsRefused('taken', given)
    const dropped = droppedRuleIds(before, after)
    if (dropped.length > 0) throw new RuleIdsRefused('dropped', dropped)
  }
  return {
    // the heading "Requirements" of a page that an agent writes in parts may wait in an earlier suggestion
    waitsIn: (id) => waiting.get(id),
    check: isDeep ? Object.assign(check, { withWaiting: true as const }) : check,
    async giveBack() {
      if (claimed.raised.length > 0) await deps.app.db.withOrg(orgId, (tx) => giveBackRuleIds(tx, doc.projectId, claimed), { userId: ctx.principal.userId, name: 'mcp.suggest_spec_change.rule_ids_back' })
    },
  }
}

/** Runs what writes a suggestion with the check of its ids: refusals in the tool's words, and ids nobody saw given back. */
export async function refusingRuleIds<T>(deps: McpToolDeps, orgId: string, projectId: string, ids: SuggestedRuleIds | null, write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    await ids?.giveBack()
    if (!(err instanceof RuleIdsRefused)) throw err
    const named = listed(err.ids)
    if (err.why === 'misplaced') {
      throw new McpToolFailure('invalid_input', `text: "${named}" would stand outside the section of the page that holds requirements, so it would be none of them: nothing would count it, test it or make work of it. Put it below the heading of that section (\`## Requirements\`, or its name in the project's template), and write that heading into the text when the page has none yet. Nothing was suggested.`)
    }
    if (err.why === 'dropped') {
      throw new McpToolFailure('invalid_input', `text: leaves out the id of ${err.ids.length === 1 ? 'a rule that stays' : 'rules that stay'} (${named}). An id stays with its rule when its words change: quote the rule with its id and begin the new text with it. Nothing was suggested.`)
    }
    const own = ids?.waitsIn(err.ids[0]!)
    if (own) {
      throw new McpToolFailure('invalid_input', `text: ${err.ids[0]} waits in your suggestion ${own} already. To write this requirement anew, name that suggestion in insteadOf and give all that it holds; for another requirement take the next free id. Nothing was suggested.`)
    }
    const next = await deps.app.db.withOrg(orgId, (tx) => nextFreeRuleId(tx, projectId, err.ids[0]!), { name: 'mcp.suggest_spec_change.next_rule_id' })
    const what = err.why === 'repeated' ? `the document has another rule with the id ${named} already` : `${named} ${err.ids.length === 1 ? 'was' : 'were'} given to ${err.ids.length === 1 ? 'another rule' : 'other rules'} before, and an id is never used again`
    throw new McpToolFailure('invalid_input', `text: ${what}. ${next} is the next free one. Nothing was suggested.`)
  }
}
