/**
 * The project's list of cases where an agent reads how requirements are written (DPH-3). The server puts it under the
 * writing rules of the project whenever they are read (`read_skill`, a turn about a requirements document, a drafting job),
 * so it is the list of now: a case that is switched off is not asked, and no copy of the list stands in a skill's text.
 *
 * It stands under one skill: the requirements writing rules that came with the project, or, where a team untied those,
 * the first one it tied to requirements itself. Nothing is added while `specs.full_depth` is off.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { SkillRuleAction } from '@nexgile/spec-model/skills'
import { casesGuideFor } from './list.ts'

/** The rules the project's requirements writing rules come from (`spec_documents.skill_source`). */
const REQUIREMENTS_RULES = 'writing-rules/requirements'

export interface CasesToRead {
  /** Empty when every case is switched off. */
  text: string
  /** Another number for another list: whoever holds this one as read has read this list. */
  mark: number
}

export async function casesToRead(tx: OrgTx, projectId: string): Promise<CasesToRead> {
  const text = await casesGuideFor(tx, projectId)
  return { text, mark: createHash('sha256').update(text).digest().readUInt32BE(0) }
}

/** Which of the skills tied to a kind of writing (by name) the list stands under. */
export function skillWithCases<T extends { source: string | null; rules: readonly SkillRuleAction[] }>(skills: readonly T[]): T | undefined {
  const tied = skills.filter((s) => s.rules.includes('requirements.write'))
  return tied.find((s) => s.source === REQUIREMENTS_RULES) ?? tied[0]
}

/** The instructions of a skill with the list under them. */
export const withCases = (instructions: string, cases: CasesToRead | null): string =>
  cases?.text ? `${instructions.trimEnd()}\n\n## This project's list of cases\n\nWhat stands above decides how a requirement is written. The list only says what each one has to answer.\n\n${cases.text}\n` : instructions
