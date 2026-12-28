/**
 * SSK-2.2: skill rules in Ask the agent. A skill's front matter may tie it to kinds of writing (`rules:
 * [design.write]`, `@nexgile/spec-model/skills` `SKILL_RULE_ACTIONS`; a writing-rules skill without a `rules` key is
 * tied to its own kind). In a turn of the Specs agent, a write of such a kind waits until the turn has read the current
 * version of every skill tied to it:
 *
 * - **Read.** The turn's answer records the revision of each skill its agent read whole with `read_skill`
 *   (`recordSkillRead`), and of each skill whose whole text the turn's prompt carried: the writing rules of the
 *   document the question is about (turns.ts). `spec_agent_chat_messages.skill_reads` (migration 0119), keyed by the
 *   answer the turn's token is bound to: `{ "<skill id>": <revision> }`.
 * - **Refused.** `suggest_spec_change`, `propose_document`, `propose_work_items` and `propose_rename` of a turn ask
 *   `rulesToHold` for the kind they write (mcp/turn-rules.ts): every live skill of the chat's project tied to it whose
 *   current revision the answer does not hold. Any of them answers the tool error `rules_not_read` naming them, which
 *   the agent then reads. A skill edited after the turn read it holds a newer revision, so it must be read again; a
 *   new turn starts with nothing read.
 *
 * Only the front matter is read to find the rules (as the list of skills reads it); a skill's text reaches the model
 * only, never a log line, an audit entry or a metric label.
 */
import type { OrgTx } from '@nexgile/db'
import { readSkillFrontMatter, skillRulesOf, type SkillRuleAction } from '@nexgile/spec-model/skills'

/** Characters of a skill's text read for its front matter (as skills.ts reads it). */
const FRONT_MATTER_READ_CHARS = 20_000

/** A live skill of a project that is tied to at least one kind of writing. */
export interface RuleSkill {
  id: string
  name: string
  title: string
  /** Its current revision (SPC-01's `spec_documents.revision`). */
  revision: number
  rules: SkillRuleAction[]
  /** The shipped skill it is a copy of (`spec_documents.skill_source`), or null. */
  source: string | null
}

/** The answer a read or a check is for: the turn's own answer. */
export interface TurnAnswerRef {
  chatId: string
  messageId: string
}

/** The project's live skills tied to a kind of writing (to `action` only, when given), by name. */
export async function ruleSkillsOf(tx: OrgTx, projectId: string, action?: SkillRuleAction): Promise<RuleSkill[]> {
  const rows = await tx.named('specs.agent_chat.rule_skills')<{ id: string; name: string | null; title: string; revision: string; source: string | null; markdown: string }>`
    select id, name, title, revision::text as revision, skill_source as source, left(markdown, ${FRONT_MATTER_READ_CHARS}) as markdown
    from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and deleted_at is null`
  const out: RuleSkill[] = []
  for (const r of rows) {
    const rules = skillRulesOf(readSkillFrontMatter(r.markdown ?? ''), r.source)
    if (rules.length === 0 || (action !== undefined && !rules.includes(action))) continue
    out.push({ id: r.id, name: r.name ?? '', title: r.title, revision: Number(r.revision), rules, source: r.source })
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** The skill revisions the answer holds as read (`{}` for none, or for an answer that is not there). */
export async function turnSkillReads(tx: OrgTx, turn: TurnAnswerRef): Promise<Record<string, number>> {
  const rows = await tx.named('specs.agent_chat.skill_reads')<{ reads: unknown }>`
    select skill_reads as reads from spec_agent_chat_messages
    where id = ${turn.messageId} and org_id = ${tx.orgId} and chat_id = ${turn.chatId} and role = 'agent'`
  const reads = rows[0]?.reads
  if (!reads || typeof reads !== 'object' || Array.isArray(reads)) return {}
  const out: Record<string, number> = {}
  for (const [id, revision] of Object.entries(reads as Record<string, unknown>)) if (typeof revision === 'number') out[id] = revision
  return out
}

/**
 * Records that the turn's answer read these skills at these revisions (a later revision replaces an earlier one), while
 * the answer streams. The row's own update orders parallel calls.
 */
export async function recordSkillReads(tx: OrgTx, turn: TurnAnswerRef, reads: ReadonlyArray<{ id: string; revision: number }>): Promise<void> {
  if (reads.length === 0) return
  const add: Record<string, number> = {}
  for (const r of reads) add[r.id] = r.revision
  await tx.named('specs.agent_chat.skill_read')`
    update spec_agent_chat_messages
    set skill_reads = coalesce(skill_reads, '{}'::jsonb) || ${JSON.stringify(add)}::text::jsonb
    where id = ${turn.messageId} and org_id = ${tx.orgId} and chat_id = ${turn.chatId} and role = 'agent' and status = 'streaming'`
}

/** `recordSkillReads` of one skill (`read_skill`). */
export const recordSkillRead = (tx: OrgTx, turn: TurnAnswerRef, skill: { id: string; revision: number }): Promise<void> => recordSkillReads(tx, turn, [skill])

/** The skills tied to `action`, by name: whose current revision the turn's answer holds as read, and whose it does not. */
export async function rulesToHold(tx: OrgTx, turn: TurnAnswerRef, projectId: string, action: SkillRuleAction): Promise<{ read: RuleSkill[]; unread: RuleSkill[] }> {
  const skills = await ruleSkillsOf(tx, projectId, action)
  const reads = skills.length === 0 ? {} : await turnSkillReads(tx, turn)
  const isRead = (s: RuleSkill) => reads[s.id] === s.revision
  return { read: skills.filter(isRead), unread: skills.filter((s) => !isRead(s)) }
}
