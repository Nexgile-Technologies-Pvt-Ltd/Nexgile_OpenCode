/** What a list of all systems needs of each one: enough to show it, to search it, and to say which one to open. */
import type { AppDescription, Group, Repeat, Words } from '../schema/index.ts'

type SearchWords = { en: string[]; de: string[] }

export interface ActionSummary {
  id: string
  title: Words
  words: SearchWords
  about?: Words
  changes: boolean
}
export interface StartSummary {
  id: string
  title: Words
  about?: Words
  words: SearchWords
}
/** What the list shows of a system before somebody looks for a task or opens one. */
export type SystemSummary = Omit<AppSummary, 'actions' | 'starts'>
export interface AppSummary {
  id: string
  name: string
  group: Group
  short: Words
  words: SearchWords
  triedWith: AppDescription['tried_with']
  /** When a real account was tried, and what nobody has seen work there. */
  tried?: NonNullable<AppDescription['tried']>
  /** How somebody can sign in. `person`: each person with an account of their own. `area`: one account for all, by consent, key or as a program. `none`: nobody has to. */
  signIn: Array<'none' | 'person' | 'area'>
  actions: ActionSummary[]
  starts: StartSummary[]
}

export const summaryOf = (app: AppDescription): AppSummary => ({
  id: app.id, name: app.name, group: app.group, short: app.short, words: app.words, triedWith: app.tried_with, ...(app.tried && { tried: app.tried }),
  signIn: app.sign_in.none ? ['none'] : [...(app.sign_in.consent ? (['person'] as const) : []), 'area'],
  actions: Object.entries(app.actions).map(([id, { title, words, about, changes }]) => ({ id, title, words, ...(about && { about }), changes })),
  starts: Object.entries(app.starts ?? {}).map(([id, { title, words, about }]) => ({ id, title, words, ...(about && { about }) })),
})

/** What a system can do, by id alone: enough to know whether the catalogue still has something. */
export interface SystemDoes {
  actions: string[]
  starts: string[]
}
export const doesOf = ({ actions, starts }: AppSummary): SystemDoes => ({ actions: actions.map(({ id }) => id), starts: starts.map(({ id }) => id) })

export const systemOf = ({ actions: _, starts: __, ...system }: AppSummary): SystemSummary => system

export type { Repeat }
