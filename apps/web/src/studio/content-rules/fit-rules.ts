/**
 * The rules about what an agent speaks (GRD-5, docs/agents/only-these-topics.md), as the cards change them, without React. The same cards write the rules of
 * the organisation and those of a project, so a change says only what the person has changed.
 */
import type { TFunction } from 'i18next'
import { FIT_LIMITS as L, type FitRule, type FitWords, SENSE_EXAMPLES, USUAL_SENSE_LEAST, type WrittenOnlyTopics } from '@nexgile/agent-spec/content-rules'
import { formatNumber } from '../../format'

export type WrittenSense = { least?: string; then?: FitRule; says?: string | Readonly<Record<string, string>> }
/** Null: nobody has written this rule. */
export interface FitRules { onlyTopics: WrittenOnlyTopics | null; sense: WrittenSense | null }
export type FitChange = (was: FitRules) => FitRules
export type AllowedTopicText = WrittenOnlyTopics['topics'][number]

const withoutEmpty = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T

/** Null: the rule goes. */
export const withOnlyTopics = (change: Partial<WrittenOnlyTopics> | null): FitChange => (was) => ({ ...was, onlyTopics: change === null ? null : withoutEmpty({ topics: [], ...was.onlyTopics, ...change }) })
export const withSense = (change: WrittenSense | null): FitChange => (was) => ({ ...was, sense: change === null ? null : withoutEmpty({ ...was.sense, ...change }) })

/** `name`: the topic that is changed; null for a new one. `topic`: null takes it away, and the last one takes the rule with it: a rule without a topic is none. */
export const withTopic = (name: string | null, topic: AllowedTopicText | null): FitChange => (was) => {
  const topics = was.onlyTopics?.topics ?? []
  const isThere = topics.some((one) => one.name === name)
  // somebody else can have taken it away meanwhile: then what the person wrote is a new one
  const next = topics.flatMap((one) => (one.name === name ? (topic === null ? [] : [topic]) : [one]))
  if (topic !== null && !isThere) next.push(topic)
  return next.length === 0 ? withOnlyTopics(null)(was) : withOnlyTopics({ topics: next })(was)
}

export interface TopicFields { name: string; about: string; examples: string }
export const fieldsOf = (topic: AllowedTopicText | null): TopicFields => ({ name: topic?.name ?? '', about: topic?.about ?? '', examples: (topic?.examples ?? []).join('\n') })
const linesIn = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter((line) => line !== ''))]
export const topicOf = ({ name, about, examples }: TopicFields): AllowedTopicText => {
  const lines = linesIn(examples)
  return { name: name.trim(), about: about.trim(), ...(lines.length > 0 && { examples: lines }) }
}
const NAME_MOST = 80
/** `others`: the names of the other topics. Each field has at most one problem. */
export function topicProblems(t: TFunction, fields: TopicFields, others: readonly string[]): Partial<Record<keyof TopicFields, string>> {
  const { name, about, examples = [] } = topicOf(fields)
  const wrong = examples.find((line) => line.length < 2 || line.length > L.example)
  const inName = name === '' ? t('studio.contentRules.name.missing') : name.length > NAME_MOST ? t('studio.contentRules.onlyTopics.name.long', { max: formatNumber(NAME_MOST) }) : /[\p{C}"[\]<>]/u.test(name) ? t('studio.contentRules.name.wrong') : others.some((other) => other.toLowerCase() === name.toLowerCase()) ? t('studio.contentRules.name.twice') : null
  const inAbout = about.length < 3 ? t('studio.contentRules.onlyTopics.sentence.missing') : about.length > L.about ? t('studio.contentRules.onlyTopics.sentence.long', { max: formatNumber(L.about) }) : null
  const inExamples = examples.length > L.examples ? t('studio.contentRules.onlyTopics.examples.tooMany', { max: formatNumber(L.examples) }) : wrong !== undefined ? t(wrong.length < 2 ? 'studio.contentRules.onlyTopics.examples.short' : 'studio.contentRules.onlyTopics.examples.long', { max: formatNumber(L.example) }) : null
  return { ...(inName && { name: inName }), ...(inAbout && { about: inAbout }), ...(inExamples && { examples: inExamples }) }
}

// ── what a person reads ──────────────────────────────────────────────────────

export const ANY = 'any'
/** One text for everybody is written as a text, and several with their languages. Undefined: nobody has written one. */
export function saysOf(texts: FitWords): string | FitWords | undefined {
  const written = Object.entries(texts).flatMap(([language, text]) => (text.trim() === '' ? [] : [[language, text.trim()] as const]))
  return written.length === 0 ? undefined : written.length === 1 && written[0]![0] === ANY ? written[0]![1] : Object.fromEntries(written)
}
export const textsOf = (says: string | FitWords | undefined | null): FitWords => (typeof says === 'string' ? { [ANY]: says } : says ?? {})
export const saysProblem = (t: TFunction, text: string): string | null => (text.trim() === '' || (text.trim().length >= 2 && text.trim().length <= L.says) ? null : t('studio.contentRules.fit.says.length', { max: formatNumber(L.says) }))

// ── how strict the rule about sense is ───────────────────────────────────────

/** From careful to strict. Another number comes from a file, and stands between its neighbours. */
const LEASTS = ['0.99', '0.95', '0.9', '0.85', USUAL_SENSE_LEAST, '0.7', '0.6', '0.5'] as const
export const leastsWith = (least: string): string[] => (LEASTS.some((one) => Number(one) === Number(least)) ? [...LEASTS] : [...LEASTS, least].toSorted((a, b) => Number(b) - Number(a)))
/** Whether each of the examples of the page is stopped with this number. */
export const senseExamples = (least: string): Array<(typeof SENSE_EXAMPLES)[number] & { isStopped: boolean }> => SENSE_EXAMPLES.map((one) => ({ ...one, isStopped: one.sure >= Number(least) }))
