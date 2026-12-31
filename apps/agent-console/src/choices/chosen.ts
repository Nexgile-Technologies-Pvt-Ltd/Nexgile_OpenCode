/** What a start says about the connections that it works with, without a word of any page: the form of a start has this from the beginning. */
import type { Answer } from '../api/client.ts'
import { visible } from '../ui/outside.ts'

/** What a start has to choose for one name. */
export type FormChoices = Answer<'starts.form'>['connections'][number]
export type OneChoice = FormChoices['choices'][number]
export type LeadsTo = NonNullable<OneChoice['leadsTo']>
export type Who = NonNullable<OneChoice['for']>
/** What a start says: by the name of the connection, the key of the choice. */
export type Chosen = Readonly<Record<string, string>>

export const nameOfChoices = ({ name, title }: Pick<FormChoices, 'name' | 'title'>): string => visible(title ?? name)

/** What is chosen before anybody has: the usual ones, where this person may choose them. */
export const usualOf = (all: readonly FormChoices[]): Chosen =>
  Object.fromEntries(all.flatMap(({ name, usual, choices }) => (usual !== null && choices.some(({ key, isForYou }) => key === usual && isForYou) ? [[name, usual]] : [])))
/** The names for which nobody has chosen yet, though a start without it is refused. */
export const missingIn = (all: readonly FormChoices[], chosen: Chosen): FormChoices[] => all.filter(({ name, choices }) => !choices.some(({ key, isForYou }) => key === chosen[name] && isForYou))
/** Only what is there now: somebody may have taken a choice away while the page was open. */
export const said = (all: readonly FormChoices[], chosen: Chosen): Record<string, string> => Object.fromEntries(all.flatMap(({ name }) => (chosen[name] === undefined ? [] : [[name, chosen[name]]])))

/** `orders/supplier:south`, as the filter of the runs has it. */
export const choiceKey = ({ package: from, name, key }: { package: string; name: string; key: string }): string => `${from}/${name}:${key}`
