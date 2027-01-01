/** What the page "New parts" says of a part beside its own words, and what an administrator can do with it now (RDY-1, #2127). */
import type { AreaPart, PartWords } from '@nexgile/agent-spec/parts'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { nearDayIn } from '../ui/time.ts'
import { partOf, titleOf, wordsIn } from './title.ts'

export type PartNow = Answer<'new_parts.list'>['parts'][number]
export type Need = PartNow['needs'][number]
export type WaitingPart = Answer<'new_parts.list'>['waiting'][number]
export type PartChange = Answer<'new_parts.changes'>['changes'][number]
export type Stop = Answer<'new_parts.stops'>['stops'][number]

export const personOf = ({ t }: Pick<Texts, 't'>, by: PartChange['by']): string => (by.name === null ? t('shell.somebody') : visible(by.name))
/** `“Chat” and “Channels”` */
export const inQuotes = (texts: Texts, words: readonly string[], type: Intl.ListFormatType = 'conjunction'): string =>
  new Intl.ListFormat(texts.language, { type }).format(words.map((word) => texts.t('runs.quoted', { text: word })))
export const titlesOf = (texts: Texts, names: readonly string[]): string => inQuotes(texts, names.map((name) => titleOf(texts, name)))

/**
 * What an administrator can do with a part now. `ready`: it can go on. `missing`: something is not there without which it does nothing. Null: neither, because it waits
 * for a second administrator, or only the settings file says it.
 */
export type Stage = 'on' | 'ready' | 'missing'
export function stageOf(part: PartNow, all: ReadonlyMap<string, PartNow>, waiting: readonly WaitingPart[]): Stage | null {
  if (part.state === 'on') return 'on'
  if (part.fixed !== null || waiting.some((one) => one.part === part.name)) return null
  return lackingOf(part, all).length > 0 || lockedUnder(part, all).length > 0 ? 'missing' : 'ready'
}

/** The parts that go on together with it, the lowest first, and itself. */
export const togetherWith = (part: PartNow, all: ReadonlyMap<string, PartNow>): PartNow[] => [...part.lacks.flatMap((name) => all.get(name) ?? []), part]

/** What keeps it from going on: what it needs itself, or a part that goes on with it. */
export interface Lacking {
  part: PartNow
  need: Need
}
export const lackingOf = (part: PartNow, all: ReadonlyMap<string, PartNow>): Lacking[] => togetherWith(part, all).flatMap((one) => one.needs.flatMap((need) => (need.must && !need.isThere ? [{ part: one, need }] : [])))

/** Parts under it that no page can turn on: then this one cannot go on here either. */
export const lockedUnder = (part: PartNow, all: ReadonlyMap<string, PartNow>): PartNow[] => part.lacks.flatMap((name) => all.get(name) ?? []).filter(({ fixed }) => fixed !== null)

/**
 * `for the code`: why the part needs it, from the list of the parts. The Runtime says of a box that the part can do without it as soon as an account at another
 * company can do its work, and the reason stays the same.
 */
function whyOf(name: string, need: Need): PartWords | null {
  const all = partOf(name)?.needs?.filter(({ kind }) => kind === need.kind) ?? []
  return (all.find(({ must }) => must === need.must) ?? all[0])?.why ?? null
}

/** `Needs a model for main, to understand a question.` */
export function needWords(texts: Texts, name: string, need: Need): string {
  const why = whyOf(name, need)
  const key = `newParts.needs.${need.kind}.${need.must ? 'must' : 'more'}` as TextKey
  return texts.t(key, { why: why ? wordsIn(texts, why) : '', roles: inQuotes(texts, need.roles.map(visible), 'disjunction') })
}

/** `Real account · 28 Dec`, and a year later with its year. In a narrow place the day stays in one piece. */
export function triedShort({ t, language }: Texts, { with: how, on }: AreaPart['tried'], today?: string): string {
  return t(`newParts.tried.${how}` as TextKey, { day: nearDayIn(language, on, today).replaceAll(' ', '\u00A0') })
}

/** What the Runtime counts, as it names it. */
const STOPS: ReadonlySet<string> = new Set(['alerts', 'askedOutside', 'bases', 'basesOutside', 'basesWithFacts', 'budgets', 'channels', 'computers', 'connections', 'conversations', 'eventAddresses', 'graphsOutside', 'looserRules', 'memoryServices', 'modelConnections', 'outsidePlaces', 'pageServices', 'parts', 'releases', 'reports', 'runs', 'schedules', 'settings', 'sources', 'talks', 'tasksOfOthers', 'webhooks', 'workbenches'])
/** Those of the others are numbers and keys that no person has given. */
const HAS_NAMES: ReadonlySet<string> = new Set(['channels', 'connections', 'memoryServices', 'modelConnections', 'outsidePlaces', 'pageServices', 'parts', 'releases'])

/** `2 conversations are open`, `3 packages use it, such as “refund” and “claims”`. What a newer Runtime counts has its number alone. */
export function stopWords(texts: Texts, { what, count, names }: Pick<Stop, 'what' | 'count' | 'names'>): string {
  const text = texts.t((STOPS.has(what) ? `newParts.stops.${what}` : 'newParts.stops.others') as TextKey, { count })
  if (names.length === 0 || !HAS_NAMES.has(what)) return text
  return texts.t(count > names.length ? 'newParts.stops.suchAs' : 'newParts.stops.named', { text, names: what === 'parts' ? titlesOf(texts, names) : inQuotes(texts, names.map(visible)) })
}
