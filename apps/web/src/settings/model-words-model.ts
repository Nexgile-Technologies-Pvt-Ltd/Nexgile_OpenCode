/**
 * CWK-7: what the card "Models for hard and for simple work" shows of the organisation's AI page, without React: the models to choose from
 * by connection, what the form begins with, and what is saved. `model-words.test.tsx` checks it.
 */
import { MODEL_WORDS, type ModelBehindWord, type ModelsBehindWords, type ModelWord, type OrgModelWords } from '@nexgile/platform-client'

/** A model as the value of an option: a connection's slug has no slash, so the first one parts the two. */
export const valueOf = (one: ModelBehindWord): string => `${one.connection}/${one.model}`
export function modelOfValue(value: string): ModelBehindWord {
  const at = value.indexOf('/')
  return { connection: value.slice(0, at), model: value.slice(at + 1) }
}

export interface ModelGroup {
  connection: string
  name: string
  models: string[]
}

/** The models on offer by connection, in the order of the answer. */
export function groupsOf(models: OrgModelWords['models']): ModelGroup[] {
  const groups = new Map<string, ModelGroup>()
  for (const { connection, connectionName, model } of models) {
    const group = groups.get(connection) ?? { connection, name: connectionName, models: [] }
    group.models.push(model)
    groups.set(connection, group)
  }
  return [...groups.values()]
}

/** What the form begins with: what was chosen, else the start that fits these models. */
export const formOf = (stored: Pick<OrgModelWords, 'chosen' | 'suggested'>): ModelsBehindWords | null => stored.chosen ?? stored.suggested

const isSame = (a: ModelBehindWord, b: ModelBehindWord) => a.connection === b.connection && a.model === b.model
export const isSameForm = (a: ModelsBehindWords | null, b: ModelsBehindWords | null): boolean => (a === null || b === null ? a === b : MODEL_WORDS.every(word => isSame(a[word], b[word])))

/** There is something to save: another choice, or the start that nobody saved yet. */
export const isToSave = (form: ModelsBehindWords | null, stored: Pick<OrgModelWords, 'chosen'>): boolean => form !== null && !isSameForm(form, stored.chosen)

export const isOffered = (one: ModelBehindWord, models: OrgModelWords['models']): boolean => models.some(m => isSame(m, one))

/** The form after a newer answer: what the person changed stays, everything else is as it is stored now. */
export function mergedForm(form: ModelsBehindWords | null, before: Pick<OrgModelWords, 'chosen' | 'suggested'>, now: Pick<OrgModelWords, 'chosen' | 'suggested'>): ModelsBehindWords | null {
  const [was, is] = [formOf(before), formOf(now)]
  if (!form || !was || !is) return is
  const word = (name: ModelWord) => (isSame(form[name], was[name]) ? is[name] : form[name])
  return { recommended: word('recommended'), strong: word('strong'), quick: word('quick') }
}

/** The words that a refused save names: their model is no longer offered. */
export function refusedWords(error: unknown): ModelWord[] {
  const details = (error as { details?: unknown } | null)?.details
  const named = new Set((Array.isArray(details) ? details : []).map(issue => /^body\.models\.(\w+)/.exec(String((issue as { path?: unknown } | null)?.path ?? ''))?.[1]))
  return MODEL_WORDS.filter(word => named.has(word))
}
