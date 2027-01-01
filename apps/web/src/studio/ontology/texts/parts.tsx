/** Small pieces of the page of better texts (TOL-3). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioToolTextsCall } from '@nexgile/platform-client'

const TONES = {
  plain: 'border border-border bg-sunken text-secondary',
  weak: 'bg-info-tint text-info',
  good: 'bg-success-tint text-success',
  bad: 'bg-destructive-tint text-destructive',
} as const
export function Pill({ tone = 'plain', children, ...data }: { tone?: keyof typeof TONES; children: ReactNode; [data: `data-${string}`]: string | number }) {
  return <span className={`inline-block max-w-full rounded-full px-2 py-0.5 text-label-sm font-medium wrap-anywhere ${TONES[tone]}`} {...data}>{children}</span>
}

/** A text with some words in it that stand out: the name of another call, an example. */
export function Marked({ text, words }: { text: string; words: readonly string[] }) {
  const [word] = words.filter((one) => one !== '' && text.includes(one))
  if (word === undefined) return <bdi>{text}</bdi>
  const at = text.lastIndexOf(word)
  return <bdi>{text.slice(0, at)}<strong className="font-semibold">{word}</strong>{text.slice(at + word.length)}</bdi>
}

export const stateTone = (state: StudioToolTextsCall['state']): 'good' | 'plain' | 'weak' => (state === 'taken' ? 'good' : state === 'open' ? 'weak' : 'plain')
export function StatePill({ state }: Pick<StudioToolTextsCall, 'state'>) {
  const { t } = useTranslation()
  return state === null ? null : <Pill tone={stateTone(state)} data-texts-state={state}>{t(`studio.map.texts.state.${state}`)}</Pill>
}
