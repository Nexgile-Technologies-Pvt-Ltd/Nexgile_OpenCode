/** What several pages of test data show (OLD-8): the three ways as cards, the chips, and the note that rows are real. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_DATA_WAYS, type TestDataSetList, type TestDataState, type TestDataWay } from '@nexgile/platform-client'
import { Database, ShieldCheck, TriangleAlert, WandSparkles, type LucideIcon } from 'lucide-react'
import { ShellLink } from '../../components/parts'
import { useVersionTimes } from '../../versions/parts'
import { STATE_KEYS, STATE_TONES, WAY_KEYS } from './model'

export const WAY_ICONS: Readonly<Record<TestDataWay, LucideIcon>> = { made_up: WandSparkles, harmless: ShieldCheck, real: Database }

/** A button that a thumb hits. */
export const THUMB = 'pointer-coarse:min-h-11'

const CHIP = 'inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm font-medium'
const TONES = {
  neutral: 'border-border bg-sunken text-secondary',
  accent: 'border-accent/40 bg-accent-tint text-accent',
  good: 'border-success/40 bg-success-tint text-success',
  wait: 'border-info/50 bg-info-tint text-info',
  bad: 'border-destructive/40 bg-destructive/5 text-destructive',
} as const
export type ChipTone = keyof typeof TONES

export function Chip({ tone, children, data }: { tone: ChipTone; children: ReactNode; data?: string }) {
  return <span className={`${CHIP} ${TONES[tone]}`} data-chip={data}>{children}</span>
}

export function StateChip({ state }: { state: TestDataState }) {
  const { t } = useTranslation()
  return <Chip tone={STATE_TONES[state]} data={state}>{t(STATE_KEYS[state])}</Chip>
}

export interface WayCardsProps {
  /** The way of the set that is open; null on the list. */
  current: TestDataWay | null
  real: TestDataSetList['real']
  /** Where a new set of this way is begun; null for somebody who makes none. */
  hrefOf: ((way: TestDataWay) => string) | null
}

/** The three ways beside each other: which one this set was made in, and the way to begin another. On a phone a set shows its own way alone. */
export function WayCards({ current, real, hrefOf }: WayCardsProps) {
  const { t } = useTranslation()
  const chip = (way: TestDataWay): { tone: ChipTone; words: string } => {
    if (way === 'made_up') return { tone: 'accent', words: t('specs.tests.data.way.bestStart') }
    if (way === 'harmless') return { tone: 'wait', words: t('specs.tests.data.way.needsALook') }
    if (real === 'off') return { tone: 'neutral', words: t('specs.tests.data.way.off') }
    return real === 'owners_only' ? { tone: 'neutral', words: t('specs.tests.data.way.ownersOnly') } : { tone: 'wait', words: t('specs.tests.data.way.needsAReason') }
  }
  return (
    <ul className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-3" aria-label={t('specs.tests.data.way.label')} data-way-cards={current ?? ''}>
      {TEST_DATA_WAYS.map((way) => {
        const Icon = WAY_ICONS[way]
        const isCurrent = way === current
        const { tone, words } = chip(way)
        const href = hrefOf && (way !== 'real' || real === 'allowed') ? hrefOf(way) : null
        const name = <><Icon aria-hidden="true" className="size-4 shrink-0" />{t(WAY_KEYS[way].name)}</>
        return (
          <li
            key={way}
            className={`relative min-w-0 flex-col gap-1.5 rounded-xl border bg-raised p-4 shadow-lift-1 ${isCurrent ? 'border-accent ring-1 ring-accent' : 'border-border'} ${current === null || isCurrent ? 'flex' : 'hidden md:flex'} ${href ? 'hover:bg-fill-hover focus-within:ring-2 focus-within:ring-accent' : ''}`}
            aria-current={isCurrent ? 'true' : undefined}
            data-way={way}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              {href ? (
                // the whole card can be pressed, and it is one link for a screen reader
                <ShellLink href={href} className="flex min-w-0 items-center gap-2 text-label font-semibold outline-none after:absolute after:inset-0 after:rounded-xl" data-way-new={way}>{name}</ShellLink>
              ) : (
                <span className="flex min-w-0 items-center gap-2 text-label font-semibold">{name}</span>
              )}
              <Chip tone={tone}>{words}</Chip>
            </div>
            <p className="text-label-sm text-secondary">{t(WAY_KEYS[way].text)}</p>
          </li>
        )
      })}
    </ul>
  )
}

/** On every page that shows rows of real people. */
export function RealDataNote({ reason, keepUntil, children }: { reason?: string | null; keepUntil: string | null; children?: ReactNode }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return (
    <div role="note" className="flex min-w-0 items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-label-sm" data-real-data="">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
        <p className="font-semibold text-destructive">{keepUntil ? t('specs.tests.data.real.title', { day: day(keepUntil) }) : t('specs.tests.data.real.titleNoDay')}</p>
        <p>{t('specs.tests.data.real.text')}</p>
        {reason && <p data-real-reason="">{t('specs.tests.data.real.reason')} <bdi>{reason}</bdi></p>}
        {children}
      </div>
    </div>
  )
}
