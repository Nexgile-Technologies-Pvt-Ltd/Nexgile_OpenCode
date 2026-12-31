/**
 * The ready skills as this service has them (BLD-6, docs/agents/skills.md#ready-skills). They are a part of the program: nothing is asked of the internet, and a service without a
 * network has all of them. Their old versions come with it too, so a copy is compared with the version that it is of.
 */
import { bytesOfDraft, bytesOfWords, valueOfFile, wordsOf } from '@nexgile/agent-spec/files'
import { filePath } from '@nexgile/agent-spec/schema'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { contentOfReadySkill, isNewerVersion, isReadySkillId, READY_COPY, READY_SKILLS, readyCopyOf, sayCopy, type ReadyCopy, type ReadySkill, type ReadySkillFiles } from '@nexgile/agent-spec/skills/ready'
import { ApiError } from '../../../http/errors.ts'
import type { SkillFiles } from '../from/versus.ts'

export interface ReadyShelf {
  skills: readonly ReadySkill[]
  /** Only for the id of one of them. */
  content: (id: string) => Promise<ReadySkillFiles>
}
const OURS: ReadyShelf = {
  skills: READY_SKILLS,
  content: (id) => (isReadySkillId(id) ? contentOfReadySkill(id) : Promise.reject(new Error(`there is no ready skill "${id}"`))),
}
let shelf = OURS
/** For tests: another shelf, such as one with a newer version. NODE_ENV=test only. */
export function setReadyShelfForTests(own: ReadyShelf | null): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('setReadyShelfForTests is only for NODE_ENV=test')
  shelf = own ?? OURS
}

export const readySkills = (): readonly ReadySkill[] => shelf.skills
export const contentOf = (id: string): Promise<ReadySkillFiles> => shelf.content(id)
export const findReady = (id: string): ReadySkill | null => shelf.skills.find((one) => one.id === id) ?? null
export function needReady(id: string): ReadySkill {
  const skill = findReady(id)
  if (!skill) throw new ApiError('not_found', 'There is no such ready skill.', { details: { reason: 'no_ready_skill' } })
  return skill
}

/** The version that takes the place of this one. Null: it is the newest, or one that this service does not know, such as that of a newer service. */
export function newerThan({ id, version }: Pick<ReadyCopy, 'id' | 'version'>): string | null {
  const skill = findReady(id)
  return skill && skill.changes.some((one) => one.version === version) && isNewerVersion(skill.version, version) ? skill.version : null
}

/** The text of a skill with other values in its head. Every other line stays as it is. */
const withHead = (text: string, change: (value: Record<string, unknown>) => Record<string, unknown>): string => {
  const path = filePath('skills', 'skill')
  const bytes = bytesOfWords(text)
  return wordsOf(bytesOfDraft(path, change(valueOfFile(path, bytes) as Record<string, unknown>), bytes))
}

/** The files of a version in the folder `name`, as somebody gets them who takes them. */
export async function filesOfReady({ id, version, language }: ReadyCopy, name: string): Promise<SkillFiles> {
  const { files, before } = await contentOf(id)
  const own = new Map(Object.entries((version === needReady(id).version ? files : before[version]!)[language]))
  if (name !== id) own.set(SKILL_TEXT, withHead(own.get(SKILL_TEXT)!, (value) => ({ ...value, name })))
  return own
}

/** The files as a copy of this version. Where somebody chose their own places in a head that nobody could join, it would else still name the old one. */
export function asCopyOf(files: SkillFiles, copy: ReadyCopy): Map<string, string> {
  const out = new Map(files)
  const text = out.get(SKILL_TEXT)
  if (text === undefined) return out
  const now = readyCopyOf(text)
  if (now && sayCopy(now) === sayCopy(copy)) return out
  return out.set(SKILL_TEXT, withHead(text, (value) => ({ ...value, metadata: { ...(value.metadata as object | undefined), [READY_COPY]: sayCopy(copy) } })))
}
