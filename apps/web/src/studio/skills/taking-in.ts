/** What a person chooses among the skills that were found in a file or in a repository (LIB-2), without React. */
import type { StudioSkill, StudioSkillFound, StudioSkillGiven, StudioSkillNew, StudioSkillRef, StudioSkillWrite } from '@nexgile/platform-client'
import { nameOf } from '../project/name'
import type { UnitId } from '../units/unit-words'
import type { SkillInFile } from './reading'
import { titleFrom } from './skill-words'

export interface Candidate extends Omit<StudioSkillFound, 'licence' | 'changed'> {
  /** Its folder: two skills of one file never have the same. */
  key: string
  given: StudioSkillGiven
}

export interface Choice {
  isChosen: boolean
  /** Only for a skill of its own. */
  title: string
  /** `version`: a new version of the skill that has its name. `own`: another skill, with another name. */
  as: 'version' | 'own'
  /** The name of its folder, when it comes in as a skill of its own. */
  name: string
}

export const canComeIn = ({ mistakes }: Pick<Candidate, 'mistakes'>): boolean => mistakes.length === 0
/** The library has it already, to the last byte. */
export const isThere = ({ has }: Pick<Candidate, 'has'>): boolean => has?.same === true

/** All that can come in and are new: whoever takes in a folder mostly wants all of it. */
export const firstChoice = (one: Pick<Candidate, 'has' | 'mistakes' | 'name'>): Choice => ({ isChosen: canComeIn(one) && !isThere(one), title: titleFrom(one.name), as: one.has ? 'version' : 'own', name: one.name })

const NAME = /^[a-z][a-z0-9-]{0,63}$/
/** Why this choice cannot be sent. Null: it can. */
export function choiceFault({ as, name, title }: Choice, { has, name: taken }: Pick<Candidate, 'has' | 'name'>): 'title' | 'name' | 'sameName' | null {
  if (as === 'version') return null
  if (nameOf(title) === '') return 'title'
  if (!NAME.test(name.trim())) return 'name'
  // The library has this one: that is why another name is asked for
  return has !== null && name.trim() === taken ? 'sameName' : null
}

export type Asked = { kind: 'create'; body: StudioSkillNew } | { kind: 'write'; textId: string; body: StudioSkillWrite }
/** `unitId`: where a skill of its own belongs, when the person has said it. */
export function askedFor(candidate: Candidate, choice: Choice, unitId?: UnitId): Asked {
  const { given, has } = candidate
  if (choice.as === 'version' && has) return { kind: 'write', textId: has.id, body: { base: has.newest, given } }
  return { kind: 'create', body: { title: nameOf(choice.title), name: choice.name.trim(), given, ...(unitId !== undefined && { unitId }) } }
}

/** Whether the newest version in the library has the same files, byte for byte. */
const isSame = ({ list }: SkillInFile, { shown, versions }: StudioSkill): boolean =>
  shown.version === versions[0]!.version && shown.list.length === list.length && list.every(({ path, sha256 }) => shown.list.some((one) => one.path === path && one.sha256 === sha256))

/** The skills of a file, beside those that the library has with the same names. */
export const candidatesOfFile = (file: string, skills: readonly SkillInFile[], has: ReadonlyMap<string, StudioSkill>): Candidate[] =>
  skills.map((found) => {
    const { files, ...skill } = found
    const there = has.get(skill.name)
    return { ...skill, key: skill.folder, given: { kind: 'zip', name: file, files }, has: there ? { id: there.skill.id, title: there.skill.title, newest: there.versions[0]!.version, same: isSame(found, there) } : null }
  })
/** `ref`: what the person looked for, so that a newer version is looked for in the same place (BLD-7). */
export const candidatesOfRepository = (repositoryId: string, commit: string, ref: StudioSkillRef, skills: readonly StudioSkillFound[]): Candidate[] =>
  skills.map((skill) => ({ ...skill, key: skill.folder, given: { kind: 'git', repositoryId, commit, folder: skill.folder, ref } }))
