/**
 * AGT-3.1: skills in Ask the agent. A skill is SSK-1's project skill (a document of kind `skill`), the team's own
 * instructions for a kind of work.
 *
 * - **Chosen.** A question may name one (`skillId`, the "/" menu): a live skill of the chat's project that the person
 *   may read, else 404 `not_found` with `details.reason` `skill_not_found` (`requireReadableSkill`). The question
 *   records it (`skill_ids`, migration 0117). When the turn starts the skill is read again as the person: its current
 *   text, without front matter, goes before the question in a `<skill>` section; one deleted or no longer theirs to
 *   read is said to be gone (`agentChatSkillLines`). The answer records it once the runner took the turn
 *   (`recordChosenSkill`), not when the turn ended before.
 * - **Loaded by the agent.** The turn's instructions list the project's skills (`skillFactsOf`: front matter only, by
 *   category then title; the prompt names the first 50), and the agent reads one with the Specs tool `read_skill`
 *   (mcp/tools/read-skill.ts), which records it on the turn's answer while it streams (`recordSkillUse`): the chosen one
 *   first, then each one read, in order, once each, at most `AGENT_CHAT_LIMITS.skillsPerMessage`.
 * - **Named.** The API names each message's skills as they are now (store.ts reads them with the message): name, title
 *   and whether the skill was deleted since; one purged since is left out.
 * - Kill switch `specs.agent_chat_skills`: the send path refuses a chosen skill, a turn leaves skills out of its prompt,
 *   and the two tools answer `feature_disabled`.
 *
 * A skill's text and description reach the model only; never a log line, an audit entry or a metric label.
 */
import type { OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, SKILL_DESCRIPTION_MAX_CHARS, type SkillCategoryName } from '@nexgile/platform-client'
import type { AgentChatPromptChosenSkill, AgentChatPromptSkill } from '@nexgile/shared/specs/agent-chat-prompt'
import { readSkillFrontMatter, SKILL_CATEGORIES, skillInstructionsOf } from '@nexgile/spec-model/skills'
import { skillTextInForce } from '@nexgile/spec-model/skills/full-depth'
import { ApiError } from '../../http/errors.ts'
import { documentAccess } from '../authz.ts'
import { shippedSkillOf } from '../builtin-skills.ts'
import { recordAnswerUses } from '../skill-uses/record.ts'
import type { ContextReader } from './context.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** Characters of a skill's text read for its front matter (SSK-1 edits front matter of at most 16 KB; larger is not read). */
const FRONT_MATTER_READ_CHARS = 20_000

/** A skill as the chat and the agent's tools name it: its front matter's description and category, never its text. */
export interface SkillFacts {
  id: string
  projectId: string
  name: string
  title: string
  description: string | null
  category: SkillCategoryName
}

/** A live skill with its text (what the turn and `read_skill` read). */
export interface SkillWithText extends SkillFacts {
  markdown: string
  revision: number
  /** The shipped skill it is a copy of (`spec_documents.skill_source`), or null for one of the team. */
  source: string | null
}

/** `s` within `max` UTF-16 units (the schemas' unit), cut with an ellipsis and never through a surrogate pair. */
function within(s: string, max: number): string {
  if (s.length <= max) return s
  let end = max - 1
  const code = s.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return `${s.slice(0, end)}…`
}

const factsOf = (r: { id: string; projectId: string; name: string | null; title: string; markdown: string }): SkillFacts => {
  const fm = readSkillFrontMatter(r.markdown)
  return {
    id: r.id,
    projectId: r.projectId,
    name: r.name ?? '',
    title: r.title,
    description: fm.description === null ? null : within(fm.description, SKILL_DESCRIPTION_MAX_CHARS),
    category: fm.category,
  }
}

const CATEGORY_ORDER = new Map<string, number>(SKILL_CATEGORIES.map((c, i) => [c, i]))

/**
 * The project's live skills (at most SSK-1's 200), by category in `SKILL_CATEGORIES` order, then title, as the Skills
 * tab lists them; only the start of each text is read, for its front matter.
 */
export async function skillFactsOf(tx: OrgTx, projectId: string): Promise<SkillFacts[]> {
  const rows = await tx.named('specs.agent_chat.skills')<{ id: string; projectId: string; name: string | null; title: string; markdown: string }>`
    select id, project_id as "projectId", name, title, left(markdown, ${FRONT_MATTER_READ_CHARS}) as markdown
    from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and deleted_at is null`
  return rows
    .map(factsOf)
    .sort((a, b) => CATEGORY_ORDER.get(a.category)! - CATEGORY_ORDER.get(b.category)! || compareNames(a.title, b.title) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** The skills of the turn's prompt list. */
export const promptSkillsOf = (facts: readonly SkillFacts[]): AgentChatPromptSkill[] =>
  facts.map((f) => ({ id: f.id, name: f.name, title: f.title, description: f.description, category: f.category }))

/** A live skill of `projectId`, by id or name (or the name it had before, when no other skill has it now), with its text; null for none (another kind, another project, deleted). */
export async function projectSkill(tx: OrgTx, projectId: string, ref: { id: string } | { name: string }): Promise<SkillWithText | null> {
  const id = 'id' in ref ? ref.id : null
  const name = 'name' in ref ? ref.name : null
  const rows = await tx.named('specs.agent_chat.skill')<{ id: string; projectId: string; name: string | null; title: string; markdown: string; revision: number | string; source: string | null }>`
    select id, project_id as "projectId", name, title, markdown, revision, skill_source as source
    from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and deleted_at is null
      and (${id}::uuid is null or id = ${id}::uuid) and (${name}::text is null or name = ${name}::text or ${name}::text = any(former_names))
    order by (name = ${name}::text) desc
    limit 1`
  const row = rows[0]
  // a bigint column: the driver answers it as text
  return row ? { ...factsOf(row), markdown: row.markdown ?? '', revision: Number(row.revision), source: row.source } : null
}

/** A skill of the person's chat project that they may read (their role, a share counted as SPC-01 counts it), or null. */
export async function readableSkill(tx: OrgTx, who: Pick<ContextReader, 'userId' | 'projectId'>, skillId: string): Promise<SkillWithText | null> {
  const skill = await projectSkill(tx, who.projectId, { id: skillId })
  if (!skill) return null
  return (await documentAccess(tx, { userId: who.userId }, skill.id)) === 'none' ? null : skill
}

/** GRN-7: the source of the built-in Plan skill's copies (`spec_documents.skill_source`, builtin-skills.ts). */
export const PLAN_SKILL_SOURCE = 'builtin/plan'

/** GRN-7: the project's Plan skill (its copy of the built-in `builtin/plan`, whatever it is named now) when the person may read it, or null. */
export async function readablePlanSkill(tx: OrgTx, who: Pick<ContextReader, 'userId' | 'projectId'>): Promise<SkillWithText | null> {
  const rows = await tx.named('specs.agent_chat.plan_skill')<{ id: string }>`
    select id from spec_documents
    where org_id = ${tx.orgId} and project_id = ${who.projectId} and spec_id is null and kind = 'skill' and skill_source = ${PLAN_SKILL_SOURCE} and deleted_at is null
    order by created_at, id
    limit 1`
  return rows[0] ? readableSkill(tx, who, rows[0].id) : null
}

/** `readableSkill`, or 404 `not_found` with `details.reason` `skill_not_found` (one that is not there and one they may not read alike). */
export async function requireReadableSkill(tx: OrgTx, who: Pick<ContextReader, 'userId' | 'projectId'>, skillId: string): Promise<SkillWithText> {
  const skill = await readableSkill(tx, who, skillId)
  if (!skill) throw new ApiError('not_found', 'The skill chosen for this question is not in this project, or you may not read it.', { details: { reason: 'skill_not_found' } })
  return skill
}

/**
 * What an agent reads of a skill: its current text without front matter. DPH-4: the part of it for requirements in full depth is there
 * only while `specs.full_depth` is on (`fullDepth`); a copy that is older than this part gets the shipped one. Every text of a skill that
 * goes to a model comes from here (`specs/requirement-ways.ts` lists the ways, and its test holds them to it).
 */
export function skillWords(s: Pick<SkillWithText, 'markdown' | 'source'>, fullDepth: boolean): string {
  const shipped = shippedSkillOf(s.source)
  return skillTextInForce(skillInstructionsOf(s.markdown), shipped ? skillInstructionsOf(shipped.markdown) : null, fullDepth)
}

/** The chosen skill as the turn's message carries it. */
export const promptChosenSkill = (s: SkillWithText, fullDepth: boolean): AgentChatPromptChosenSkill => ({ id: s.id, name: s.name, title: s.title, instructions: skillWords(s, fullDepth) })

/**
 * Records the question's chosen skill on the turn's answer once the runner took the turn (turns.ts): first, before any
 * skill the agent read meanwhile, while the answer streams; at the cap the last one read gives way.
 */
export async function recordChosenSkill(tx: OrgTx, turn: { chatId: string; messageId: string }, skillId: string): Promise<void> {
  await tx.named('specs.agent_chat.skill_chosen')`
    update spec_agent_chat_messages
    set skill_ids = ${skillId}::uuid || (array_remove(skill_ids, ${skillId}::uuid))[1:${AGENT_CHAT_LIMITS.skillsPerMessage - 1}::int]
    where id = ${turn.messageId} and org_id = ${tx.orgId} and chat_id = ${turn.chatId} and role = 'agent' and status = 'streaming'`
  await recordAnswerUses(tx, turn, [skillId])
}

/**
 * Records that the turn's answer used `skillId` (`read_skill` with a token bound to the turn): appended once, while the
 * answer streams, up to `AGENT_CHAT_LIMITS.skillsPerMessage`. The row's lock orders parallel calls, so each skill is
 * recorded once. True when the answer holds it now.
 */
export async function recordSkillUse(tx: OrgTx, turn: { chatId: string; messageId: string }, skillId: string): Promise<boolean> {
  const rows = await tx.named('specs.agent_chat.skill_used')<{ held: boolean }>`
    update spec_agent_chat_messages
    set skill_ids = case when ${skillId}::uuid = any(skill_ids) or cardinality(skill_ids) >= ${AGENT_CHAT_LIMITS.skillsPerMessage} then skill_ids else skill_ids || ${skillId}::uuid end
    where id = ${turn.messageId} and org_id = ${tx.orgId} and chat_id = ${turn.chatId} and role = 'agent' and status = 'streaming'
    returning ${skillId}::uuid = any(skill_ids) as held`
  await recordAnswerUses(tx, turn, [skillId])
  return rows[0]?.held === true
}
