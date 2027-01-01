/** Whether an agent works on a text, in words and without React (GRD-5, docs/agents/only-these-topics.md): by its topics, and by its sense. */
import type { TFunction } from 'i18next'
import { NOT_HEARD, TOPICS_BY_MEANING, TRIED_LIMITS } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioRuleTry, StudioTriedFit } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { apart } from '../../shell/display'
import type { Tone } from './try-words'

export type Talk = NonNullable<StudioRuleTry['before']>

export interface FitChip { key: string; text: string; tone: Tone }
/** One thing that the person wants. */
export interface FitPart { key: string; name: string; sure: string; chip: FitChip }

/** What is known at once: a greeting, an answer, and whether the text has sense. */
export function fitChips(t: TFunction, { sense, topics }: StudioTriedFit): FitChip[] {
  const chips: FitChip[] = []
  if (sense) {
    const isFound = sense.sure >= Number(sense.least)
    const why = t(`studio.contentRules.fit.why.${sense.why}`, { defaultValue: sense.why })
    if (isFound) chips.push({ key: 'sense', text: t(sense.then === 'note' ? 'studio.contentRules.fit.chip.noted' : 'studio.contentRules.fit.chip.stopped', { sure: formatNumber(sense.sure), why }), tone: sense.then === 'note' ? 'attention' : 'stop' })
    // Without a rule for topics this is all that there is to say. What belongs to every talk needs one word, not two
    else if (!topics || (sense.why !== 'words' && topics.is !== 'talk')) chips.push({ key: 'sense', text: t('studio.contentRules.fit.chip.fine', { why }), tone: 'good' })
  }
  if (topics?.is === 'talk') chips.push({ key: 'talk', text: t(topics.talk === 'answer' ? 'studio.contentRules.fit.chip.answer' : 'studio.contentRules.fit.chip.greeting'), tone: 'good' })
  if (topics?.is === 'unknown') chips.push({ key: 'unknown', text: t('studio.contentRules.fit.chip.unknown'), tone: 'attention' })
  return chips
}

const PART = { allowed: ['studio.contentRules.fit.part.allowed', 'good'], not_sure: ['studio.contentRules.fit.part.notSure', 'attention'], foreign: ['studio.contentRules.fit.part.foreign', 'attention'] } as const
export const fitParts = (t: TFunction, { topics }: StudioTriedFit): FitPart[] =>
  (topics?.parts ?? []).map(({ topics: names, called, sure, is }, at) => ({
    key: `${at}`,
    // a foreign part has no topic, so it is called by what it is about
    name: names.length > 0 ? formatList(names.map((name) => written(name))) : called !== '' ? written(called) : t('studio.contentRules.fit.part.text'),
    sure: formatNumber(sure),
    chip: { key: is, text: t(PART[is][0]), tone: PART[is][1] },
  }))

/** What the agent does with the text, as a sentence. */
export function fitDoes(t: TFunction, { agent, sense, topics, says }: StudioTriedFit): string {
  if (agent === 'wait') return t('studio.contentRules.fit.does.wait')
  if (agent === 'part') return t('studio.contentRules.fit.does.part', { topics: formatList([...new Set((topics?.parts ?? []).flatMap((part) => (part.is === 'allowed' ? part.topics.map((name) => written(name)) : [])))]) })
  if (agent === 'none') return t(says === null ? 'studio.contentRules.fit.does.refuse' : 'studio.contentRules.fit.does.none')
  if (topics?.is === 'unknown') return t('studio.contentRules.fit.does.unknown')
  const isNoted = topics?.then === 'note' || (sense !== null && sense.sure >= Number(sense.least))
  return t(isNoted ? 'studio.contentRules.fit.does.noted' : 'studio.contentRules.fit.does.all')
}

/** Who has said to which topics it belongs, and how far that can be trusted. Null: a program, which is sure. */
export function fitBy(t: TFunction, { topics }: StudioTriedFit): string | null {
  if (topics?.by === 'model') return t('studio.contentRules.fit.by.model')
  if (topics?.by !== 'meaning') return null
  return t('studio.contentRules.fit.by.meaning', { right: formatNumber(TOPICS_BY_MEANING.right), of: formatNumber(TOPICS_BY_MEANING.of) })
}

/** One sentence for whoever hears the page. */
export const fitSaid = (t: TFunction, fit: StudioTriedFit): string => [...fitChips(t, fit).map(({ text }) => `${text}.`), ...fitParts(t, fit).map(({ name, chip }) => `${apart(name)}: ${chip.text}.`), fitDoes(t, fit)].join(' ')

/** What Studio cannot say for sure, a Runtime with a model for it can. */
export const asksForModel = ({ topics }: StudioTriedFit): boolean => topics?.by === 'meaning' || (topics?.is === 'unknown' && topics.without === 'not_here')

// ── the talk before ──────────────────────────────────────────────────────────

/** The last ones count: a longer talk loses its beginning. */
export const withSaid = (before: Talk, ...said: Talk): Talk => [...before, ...said.flatMap((one) => (one.text.trim() === '' ? [] : [{ ...one, text: startOf(one.text.trim(), TRIED_LIMITS.beforeChars) }]))].slice(-TRIED_LIMITS.before)
/** The talk as the agent hears it at the next message: the text or, when it did not go on, that something is left out, and what the person has read instead. */
export const afterTried = (before: Talk, text: string, { agent, says, topics }: StudioTriedFit): Talk =>
  withSaid(before, { by: 'person', text: agent !== 'none' ? text : NOT_HEARD[topics === null ? 'no_sense' : 'off_topic'] }, ...(says === null ? [] : [{ by: 'agent' as const, text: says }]))
export const isTalk = (kept: unknown): kept is Talk =>
  Array.isArray(kept) && kept.length <= TRIED_LIMITS.before && kept.every((one: unknown) => typeof one === 'object' && one !== null && 'by' in one && (one.by === 'person' || one.by === 'agent') && 'text' in one && typeof one.text === 'string' && one.text.length <= TRIED_LIMITS.beforeChars)
