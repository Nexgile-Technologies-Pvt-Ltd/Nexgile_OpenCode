/** What a list of all systems needs of each one: enough to show it, to search it, and to say which one to open. */
import { type AppDescription, type Group, type Repeat, rightsOf, type Words } from '../schema/index.ts'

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
  actions: ActionSummary[]
  starts: StartSummary[]
}

export const summaryOf = (app: AppDescription): AppSummary => ({
  id: app.id, name: app.name, group: app.group, short: app.short, words: app.words, triedWith: app.tried_with,
  signIn: [...(app.sign_in.consent ? (['person'] as const) : []), 'area'],
  actions: Object.entries(app.actions).map(([id, { title, words, about, changes }]) => ({ id, title, words, ...(about && { about }), changes })),
  starts: Object.entries(app.starts ?? {}).map(([id, { title, words }]) => ({ id, title, words })),
})

/** Whether a right that somebody has is enough for the one that is needed. */
export function hasRight(app: Pick<AppDescription, 'rights'>, given: readonly string[], needed: string): boolean {
  const seen = new Set<string>()
  const reach = (right: string): boolean => {
    if (right === needed) return true
    if (seen.has(right)) return false
    seen.add(right)
    return Object.hasOwn(app.rights, right) && (app.rights[right]!.includes ?? []).some(reach)
  }
  return given.some(reach)
}

/** The smallest list of rights with which these actions and starts work: one that is within another is not asked for. */
export function rightsFor(app: AppDescription, { actions, starts = [] }: { actions: readonly string[]; starts?: readonly string[] }): string[] {
  const needed = new Set([...actions.map((id) => app.actions[id]), ...starts.map((id) => app.starts?.[id])].flatMap((one) => (one ? rightsOf(one) : [])))
  return [...needed].filter((right) => ![...needed].some((other) => other !== right && hasRight(app, [other], right) && !(hasRight(app, [right], other) && other > right))).sort()
}

export type { Repeat }
