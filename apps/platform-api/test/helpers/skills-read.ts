/** A test's answer of the chat that read every rule of its project, as `read_skill` records it: with the list of cases of the project (DPH-4). */
import type { Db } from '@nexgile/db'
import type { PlatformTestDb } from './platform-db.ts'
import { recordSkillReads, ruleSkillsOf, type TurnAnswerRef } from '../../src/specs/agent-chat/skill-rules.ts'

/** The answer has to stream already. `fullDepth` as the switch `specs.full_depth` is for its person. */
export const readAllRules = (db: Pick<Db, 'withOrg'>, orgId: string, projectId: string, turn: TurnAnswerRef, fullDepth = true): Promise<void> =>
  db.withOrg(orgId, async (tx) => recordSkillReads(tx, turn, await ruleSkillsOf(tx, projectId, fullDepth)))

/** `readAllRules` for an answer of any chat: its organisation and its project are those of the chat. */
export async function readRulesOf({ admin, db }: Pick<PlatformTestDb, 'admin' | 'db'>, messageId: string): Promise<void> {
  const [of] = (await admin`select c.org_id as "orgId", c.project_id as "projectId", c.id as "chatId" from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id where m.id = ${messageId}`) as Array<{ orgId: string; projectId: string; chatId: string }>
  await readAllRules(db, of!.orgId, of!.projectId, { chatId: of!.chatId, messageId })
}
