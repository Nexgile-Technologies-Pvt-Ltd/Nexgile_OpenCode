/** Whether what came in was something for the agent of a step (GRD-5, docs/agents/only-these-topics.md): what was found, what became of it, and who has said it. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { TOPICS_BY_MEANING } from '@nexgile/agent-spec/content-rules'
import { written } from '@nexgile/agent-spec/signs'
import type { TryFit } from '@nexgile/agent-spec/studio-link'
import { formatList, formatNumber } from '../../format'

/** A Runtime that is newer than this page may say something else. Then only what became of it is shown. */
export function fitOfStepWords(t: TFunction, { became, sense, topics }: TryFit): string {
  const isHeld = became === 'held'
  const names = formatList((topics?.names ?? []).map((name) => written(name)))
  const said = sense ? [t(isHeld ? 'studio.try.fit.senseless' : 'studio.try.fit.senselessNoted', { why: t(`studio.contentRules.fit.why.${sense.why}`, { defaultValue: sense.why }), sure: formatNumber(Number(sense.sure)) })] : []
  if (topics?.is === 'talk') said.push(t('studio.try.fit.talk'))
  else if (topics?.is === 'all') said.push(t('studio.try.fit.all', { topics: names }))
  else if (topics?.is === 'part') said.push(t(became === 'part' ? 'studio.try.fit.part' : isHeld ? 'studio.try.fit.partHeld' : 'studio.try.fit.partNoted', { topics: names }))
  else if (topics?.is === 'none') said.push(t(isHeld ? 'studio.try.fit.none' : 'studio.try.fit.noted'))
  else if (topics?.is === 'unknown') said.push(t(isHeld ? 'studio.try.fit.unknownHeld' : 'studio.try.fit.unknown'))
  if (said.length === 0) said.push(t(isHeld ? 'studio.try.fit.held' : 'studio.try.fit.goesOn'))
  if (topics?.by === 'model') said.push(t('studio.contentRules.fit.by.model'))
  if (topics?.by === 'meaning') said.push(t('studio.contentRules.fit.by.meaning', { right: formatNumber(TOPICS_BY_MEANING.right), of: formatNumber(TOPICS_BY_MEANING.of) }))
  return said.join(' ')
}

/** Why the area itself has answered a message of a talk. */
export const whyHeld = (fit: TryFit | undefined): 'hurts' | 'off_topic' | 'no_sense' => (fit?.became !== 'held' ? 'hurts' : fit.sense ? 'no_sense' : 'off_topic')
export const BY_AREA = { hurts: 'studio.try.chat.byArea', off_topic: 'studio.try.chat.byAreaOffTopic', no_sense: 'studio.try.chat.byAreaNoSense' } as const

export function FitOfStep({ fit }: { fit: TryFit }) {
  const { t } = useTranslation()
  return <p className="text-label-sm text-secondary wrap-anywhere" data-step-fit={fit.became}>{fitOfStepWords(t, fit)}</p>
}
