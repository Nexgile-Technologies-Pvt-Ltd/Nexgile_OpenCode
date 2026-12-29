/** Choosing what a company has set up in one of its systems (CNX-7): which question comes next, and what stands in the package after it. */
import type { AppFacts } from '@nexgile/agent-spec/apps'
import type { CompanyChoices } from '@nexgile/agent-spec/studio-link'
import type { ChoiceAsked } from './company-fields'

type Known = Readonly<Record<string, string>>
export type Choice = CompanyChoices['choices'][number]

/** What has to be known before `of` can be asked for, in the order in which a person says it: the database, and then its field. */
export function neededFor({ choices = {} }: Pick<AppFacts, 'choices'>, of: string): string[] {
  const needed = Object.entries(choices[of]?.within ?? {}).filter(([, how]) => how === 'needed').map(([other]) => other)
  return [...new Set(needed.flatMap((other) => [...neededFor({ choices }, other), other]))]
}
/** The question for `of` with what is known, or null while something is missing. */
export function askedFor({ choices = {} }: Pick<AppFacts, 'choices'>, of: string, known: Known): ChoiceAsked | null {
  const within: Record<string, string> = {}
  for (const [other, how] of Object.entries(choices[of]?.within ?? {})) {
    if (Object.hasOwn(known, other)) within[other] = known[other]!
    else if (how === 'needed') return null
  }
  return { of, within }
}
/** What follows from another answer to `of`: a field of one database is none of the next one. */
export const knownWith = ({ choices = {} }: Pick<AppFacts, 'choices'>, known: Known, of: string, value: string): Known =>
  Object.fromEntries([...Object.entries(known).filter(([other]) => other !== of && !neededFor({ choices }, other).includes(of)), [of, value]])

const isReference = (value: unknown): boolean => typeof value !== 'string' || value.includes('${')
/** The fixed values that stand there. What a step gives is no choice. */
export const chosenIn = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((one): one is string => !isReference(one) && one !== '')

/** A system takes its names in any letters: "in progress" is its state "In Progress". */
const inAnyLetters = (text: string): string => text.normalize('NFC').toLowerCase()
export const isSame = (one: string, other: string): boolean => one === other || inAnyLetters(one) === inAnyLetters(other)
/** One more, or one less. */
export const chooseOne = (chosen: readonly string[], value: string, isWanted: boolean): string[] =>
  isWanted ? (chosen.some((one) => isSame(one, value)) ? [...chosen] : [...chosen, value]) : chosen.filter((one) => !isSame(one, value))

/** What the place holds afterwards. Several: those that stay keep their order, and so does what a step gives. Nothing: null. */
export function takenInto(value: unknown, chosen: readonly string[], isMany: boolean): string | unknown[] | null {
  if (!isMany) return chosen[0] ?? null
  const before = value === undefined || value === null || value === '' ? [] : Array.isArray(value) ? value : [value]
  const stays = before.filter((one) => isReference(one) || chosen.includes(one as string))
  const after = [...stays, ...chosen.filter((one) => !stays.includes(one))]
  return after.length > 0 ? after : null
}

/** What stands there and is not among the answers: the system calls it something else now, or it had no room in the list. */
export function notNamed(chosen: readonly string[], choices: readonly Choice[]): string[] {
  const named = new Set(choices.map(({ value }) => inAnyLetters(value)))
  return chosen.filter((one) => !named.has(inAnyLetters(one)))
}
