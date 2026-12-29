/** What a list of all systems needs of each one: enough to show it, to search it, and to say which one to open. */
import type { AppDescription, Group, Repeat, Words } from '../schema/index.ts'
import { isInstalled } from '../settings/index.ts'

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
export interface AppSummary {
  id: string
  name: string
  group: Group
  short: Words
  words: SearchWords
  triedWith: AppDescription['tried_with']
  /** How somebody can sign in. `person`: each person with an account of their own. `area`: one account for all, by consent, key or as a program. */
  signIn: Array<'person' | 'area'>
  /** A program signs in there as an app that is installed, and not with a certificate. */
  isInstalled?: true
  actions: ActionSummary[]
  starts: StartSummary[]
}

export const summaryOf = (app: AppDescription): AppSummary => ({
  id: app.id, name: app.name, group: app.group, short: app.short, words: app.words, triedWith: app.tried_with,
  signIn: [...(app.sign_in.consent ? (['person'] as const) : []), 'area'], ...(isInstalled(app, 'certificate') && { isInstalled: true as const }),
  actions: Object.entries(app.actions).map(([id, { title, words, about, changes }]) => ({ id, title, words, ...(about && { about }), changes })),
  starts: Object.entries(app.starts ?? {}).map(([id, { title, words, about }]) => ({ id, title, words, ...(about && { about }) })),
})

export type { Repeat }
