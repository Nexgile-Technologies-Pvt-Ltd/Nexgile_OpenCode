/** SWI-2: the small parts that both pages of the tries share. */
import { useTranslation } from 'react-i18next'
import type { ConnectionTry, TrySeen } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { seenKey, stateWords, TONES, type Tone } from './tries-model'

export function Chip({ tone, children, ...data }: { tone: Tone; children: string }) {
  return <span className={`inline-block max-w-full rounded-md px-2 py-0.5 text-label-sm font-medium wrap-anywhere ${TONES[tone]}`} {...data}>{children}</span>
}

export function StateChip({ one }: { one: ConnectionTry }) {
  const { t } = useTranslation()
  const { key, values, tone } = stateWords(one)
  return <Chip tone={tone} data-try-chip={one.state}>{t(key, values)}</Chip>
}

/** The numbers that a step saw, in one line. */
export function useSeenWords(): (seen: readonly TrySeen[]) => string {
  const { t } = useTranslation()
  return (seen) => formatList(seen.map(({ what, n }) => t(seenKey(what), { count: n, n: formatNumber(n) })))
}
