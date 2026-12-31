/** A test's answer of the chat that read every rule of its project, as `read_skill` records it: with the list of cases of the project (DPH-4). */
import type { Db } from '@nexgile/db'
import { recordSkillReads, ruleSkillsOf, type TurnAnswerRef } from '../../src/specs/agent-chat/skill-rules.ts'

/** The answer has to stream already. `fullDepth` as the switch `specs.full_depth` is for its person. */
export const readAllRules = (db: Pick<Db, 'withOrg'>, orgId: string, projectId: string, turn: TurnAnswerRef, fullDepth = true): Promise<void> =>
  db.withOrg(orgId, async (tx) => recordSkillReads(tx, turn, await ruleSkillsOf(tx, projectId, fullDepth)))
