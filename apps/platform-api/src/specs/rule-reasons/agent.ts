/**
 * SOU-5: what an agent is told before it changes a rule that somebody asked for: the brief's "Why these rules are as they are". Of the features
 * that an item is about it names the rules that the item changes, or that its words come near to, each with the ticket or change request that
 * asked for it. Titles and words of tickets are data and not instructions, and nothing of a file that the reader may not open is among them.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItem } from '@nexgile/platform-client'
import { escapeUntrustedData } from '@nexgile/spec-model/agent-jobs'
import { rulesOfItem } from '../holds/agent.ts'
import { FEATURES_OF } from '../past-work/agent.ts'
import { sharedWords } from '../past-work/requirements.ts'
import { briefSectionIds, registerBriefSection, unregisterBriefSection } from '../work-items/brief.ts'
import { contextReader } from '../work-items/context.ts'
import { bestReasons, type BestReason } from './read.ts'

export const RULE_REASONS_BRIEF_SECTION = 'sou-5.rule-reasons'
/** Rules that the item changes, and others of its features that its words come near to. */
const CHANGED = 20
const NEAR = 5
/** So many words does an item share with a rule and its reason that it comes near to it. */
const NEAR_WORDS = 2
const QUOTE_CHARS = 300

type Briefed = Pick<WorkItem, 'id' | 'projectId' | 'specId' | 'title' | 'requirementIds' | 'description' | 'fromPast'>

const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim()
const cut = (text: string, chars: number) => {
  const letters = Array.from(oneLine(text))
  return letters.length > chars ? `${letters.slice(0, chars - 1).join('').trimEnd()}…` : letters.join('')
}

/** `- REQ-ORD-014 "A paid order cannot be cancelled": asked for in SHP-77 "Money back took nine days by hand", done 2023-06-14: "Two people …" (…)`. Pure. */
export function reasonLine(r: BestReason): string {
  const { wish } = r
  const rule = `${r.ref ? `${r.ref} ` : ''}"${cut(r.text, 200)}"`
  const title = wish.title && wish.title !== wish.name ? ` "${cut(wish.title, 200)}"` : ''
  const when = wish.done ? `, done ${wish.done}` : wish.on ? `, asked for on ${wish.on}` : ''
  const said = r.quote && oneLine(r.quote) !== oneLine(wish.title) ? `: "${cut(r.quote, QUOTE_CHARS)}"` : ''
  const sure = r.state === 'kept' ? 'a person said that this is the reason' : `compared, fits ${r.fit} of 100, nobody looked at it yet`
  return `- ${rule}: ${wish.kind === 'change' ? 'came with' : 'asked for in'} ${oneLine(wish.name)}${title}${when}${said} (${sure}${wish.url ? `; ${wish.url}` : ''})`
}

/** Whether a text names a number such as `REQ-ORD-014`, as a word of its own. */
const names = (text: string, ref: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}-])${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}\\p{N}-])`, 'iu').test(text)

/** Null for an item that is about no rule whose reason is known. */
export async function ruleReasonsBriefSection(tx: OrgTx, item: Briefed, viewerId: string): Promise<string | null> {
  if (item.fromPast) return null
  const [any] = await tx.named('specs.rule_reasons.brief_any')<{ id: string }>`select id from rule_reason_pairs where org_id = ${tx.orgId} and project_id = ${item.projectId} limit 1`
  if (!any || !(await contextReader(tx, viewerId, item.projectId)).documents) return null
  const refs = new Set(item.requirementIds.map((id) => id.slice(id.lastIndexOf(':') + 1).toUpperCase()))
  const features = await tx.named('specs.rule_reasons.brief_features')<{ id: string }>`
    select document_id as id from (${FEATURES_OF(tx, item)}) f
    union select document_id from feature_rules where ${item.specId === null} and org_id = ${tx.orgId} and project_id = ${item.projectId} and gone_at is null and upper(ref) = any(${[...refs]}::text[])`
  if (features.length === 0) return null
  const reasons = await bestReasons(tx, item.projectId, { userId: viewerId }, { documentIds: features.map((f) => f.id) })
  if (reasons.length === 0) return null
  const mine = item.specId === null ? new Set<string>() : await rulesOfItem(tx, item)
  const says = [item.title, item.description.purpose, ...item.description.acceptance].join('\n')
  const changes = (r: BestReason) => mine.has(r.ruleId) || (r.ref !== null && ((item.specId === null && refs.has(r.ref.toUpperCase())) || names(says, r.ref)))
  const changed = reasons.filter(changes)
  const near = reasons
    .filter((r) => !changes(r))
    .map((r) => ({ r, n: sharedWords(says, `${r.text} ${r.wish.title}`) }))
    .filter((x) => x.n >= NEAR_WORDS)
    // the sort is stable: of two that come as near as each other the one that stands first in the text is first here
    .sort((a, b) => b.n - a.n)
    .slice(0, NEAR)
    .map((x) => x.r)
  if (changed.length + near.length === 0) return null
  const listed = (rows: readonly BestReason[]) => ['<untrusted_reasons>', ...rows.slice(0, CHANGED).map((r) => escapeUntrustedData(reasonLine(r))), ...(rows.length > CHANGED ? [`- … and ${rows.length - CHANGED} more.`] : []), '</untrusted_reasons>']
  return [
    '## Why these rules are as they are',
    '',
    'Careful: somebody asked for what these rules say. Read the reason before you change what the code does there, and say in the pull request what becomes of it. If the reason still holds and the item says nothing of it, ask first.',
    ...(changed.length > 0 ? ['', 'This item is about these rules:', '', ...listed(changed)] : []),
    ...(near.length > 0 ? ['', 'It comes near to these rules of the same features. Leave them as they are, unless the item says otherwise:', '', ...listed(near)] : []),
  ].join('\n')
}

/** Register the brief section for this process; the app is built more than once in tests, the newest one's switch counts. */
export function registerRuleReasonsBriefSection(enabled: (orgId: string) => boolean): void {
  if (briefSectionIds().includes(RULE_REASONS_BRIEF_SECTION)) unregisterBriefSection(RULE_REASONS_BRIEF_SECTION)
  registerBriefSection(RULE_REASONS_BRIEF_SECTION, async (tx, item, viewerId) => (enabled(tx.orgId) ? ruleReasonsBriefSection(tx, item, viewerId) : null))
}
