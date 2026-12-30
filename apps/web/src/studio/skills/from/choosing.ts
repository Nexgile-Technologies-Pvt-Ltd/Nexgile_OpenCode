/** What a person takes in from an address (BLD-7), without React: several skills with one press, each as a skill of its own or as the next version of one that is there. */
import type { StudioSkillFound, StudioSkillsFound, StudioSkillsTake } from '@nexgile/platform-client'
import { nameOf } from '../../project/name'
import type { UnitId } from '../../units/unit-words'
import { isGroup, isText } from '../../unsent'
import { markedCodes } from '../skill-words'
import { canComeIn, choiceFault, firstChoice, type Choice } from '../taking-in'

export type Choices = ReadonlyMap<string, Choice>

/** Chosen from the beginning is what is new and has nothing that a person must look at first. */
export const firstChoices = (skills: readonly StudioSkillFound[]): Choices => new Map(skills.map((one) => {
  const choice = firstChoice(one)
  return [one.folder, { ...choice, isChosen: choice.isChosen && markedCodes(one.notices).length === 0 }]
}))

export const chosenOf = (skills: readonly StudioSkillFound[], choices: Choices): StudioSkillFound[] => skills.filter(({ folder }) => choices.get(folder)?.isChosen)
/** The first one that cannot be sent as it is. */
export const faultyOf = (skills: readonly StudioSkillFound[], choices: Choices): StudioSkillFound | undefined => chosenOf(skills, choices).find((one) => choiceFault(choices.get(one.folder)!, one) !== null)
/** Whether one of them is no version of a skill that is there. */
export const hasNew = (skills: readonly StudioSkillFound[], choices: Choices): boolean => chosenOf(skills, choices).some(({ folder }) => choices.get(folder)!.as === 'own')

const isChoice = (kept: unknown): kept is Choice => isGroup(kept) && typeof kept.isChosen === 'boolean' && isText(kept.title) && isText(kept.name) && (kept.as === 'own' || kept.as === 'version')
interface KeptChoices {
  commit: string
  choices: Array<[folder: string, choice: Choice]>
}
export const isKeptChoices = (kept: unknown): kept is KeptChoices => isGroup(kept) && isText(kept.commit) && Array.isArray(kept.choices) && kept.choices.every((one) => Array.isArray(one) && isText(one[0]) && isChoice(one[1]))
/** What the person had chosen before the page was gone, as long as the same files stand there. A choice that is not possible any more is made anew. */
export function choicesAgain({ commit, skills }: StudioSkillsFound, kept: KeptChoices | null): Choices {
  const first = firstChoices(skills)
  if (kept === null || kept.commit !== commit) return first
  const before = new Map(kept.choices)
  return new Map(skills.map((one) => {
    const choice = before.get(one.folder)
    return [one.folder, choice && canComeIn(one) && (choice.as === 'own' || one.has !== null) ? choice : first.get(one.folder)!]
  }))
}

/** `address`: the one that was looked at, and not what stands in the field by now. */
export function takeOf(address: string, { ref, commit, skills }: StudioSkillsFound, choices: Choices, unitId?: UnitId): StudioSkillsTake {
  return {
    from: { kind: 'address', address }, ref, commit, ...(unitId !== undefined && { unitId }),
    skills: chosenOf(skills, choices).map(({ folder, has }) => {
      const { as, title, name } = choices.get(folder)!
      return as === 'version' && has ? { folder, title: has.title, version: { id: has.id, base: has.newest } } : { folder, title: nameOf(title), name: name.trim() }
    }),
  }
}
