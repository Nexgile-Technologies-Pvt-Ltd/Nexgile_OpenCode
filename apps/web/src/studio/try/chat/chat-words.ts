/** The words of a conversation with an agent of a draft, without React (CHT-6). */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { TrySource } from '@nexgile/agent-spec/studio-link'
import { dollars } from '../../runtimes/runtime-words'
import { isOpen, tookMs } from '../steps'
import type { TryArea } from '../start'
import { ranWords } from '../words'
import type { Answer, SeenAnswer, Talker } from './talk'

/** "Refund rules, page 3": the title of a document with the first place that was read, or what a system calls its entry. */
export function sourceWords(t: TFunction, { title, tool, document }: Pick<TrySource, 'title' | 'tool' | 'document'>): string {
  if (tool === 'code:calculate') return t('studio.try.chat.source.code')
  const place = document?.places[0]
  return written(place && place !== title ? t('studio.try.chat.source.at', { title, place: placeIn(title, place) }) : title)
}

/** A place in a document begins with its first heading, which is mostly its title. That is said already. */
export const placeIn = (title: string, place: string): string => (place.startsWith(`${title} > `) ? place.slice(title.length + 3) : place)

/** "main · careful-1". Null: the model that the package names for this agent. */
export function modelWords(t: TFunction, role: string | null, agent: Pick<Talker, 'model'> | null, area: Pick<TryArea, 'models'> | null): string {
  const name = role ?? agent?.model
  if (name === undefined) return t('studio.try.models.asPackage')
  const model = area?.models.find((one) => one.role === name)?.model
  return model ? t('studio.try.chat.model', { role: name, model }) : name
}

/** "$0.0121 · first word after 0.8 s · 3.9 s", as much of it as there is. The time in which it waits for a person is none of its own. */
export function numbersOf(t: TFunction, { try: one, seen }: SeenAnswer, { firstWordMs, waitedMs, asks }: Pick<Answer, 'firstWordMs' | 'waitedMs' | 'asks'>): string {
  const took = tookMs({ startedAt: one.takenAt, endedAt: one.endedAt }, seen?.seenAt ?? 0)
  return [
    ...(one.costUsd === null ? [] : [dollars(one.costUsd)]),
    ...(firstWordMs === null ? [] : [t('studio.try.chat.firstWord', { time: ranWords(t, firstWordMs) })]),
    ...(took === null || asks.some(isOpen) ? [] : [ranWords(t, Math.max(0, took - waitedMs))]),
  ].join(' · ')
}
