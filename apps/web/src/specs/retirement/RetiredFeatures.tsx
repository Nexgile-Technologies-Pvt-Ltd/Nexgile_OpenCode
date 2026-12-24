/** IMP-11: below the feature tree, on the Features page and in the rail of a feature's page: the features the product no longer has. */
import { useTranslation } from 'react-i18next'
import { CalendarX2 } from 'lucide-react'
import { SPEC_FEATURE_LIMITS, type RetiredFeature } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../components/parts'
import { titleMatches } from '../features/tree-model'
import { featurePath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { utcDay } from './model'

export const retiredShown = (retired: readonly RetiredFeature[], filter: string, locale: string): RetiredFeature[] => retired.filter((r) => titleMatches(r.title, filter, locale))

export interface RetiredFeaturesProps {
  retired: readonly RetiredFeature[]
  /** The tree's filter goes for these too: with one, the group is open. */
  filter: string
  orgSlug: string
  projectKey: string
  /** The rail beside a feature. */
  compact?: boolean
  currentFeatureId?: string | null
}

export function RetiredFeatures({ retired, filter, orgSlug, projectKey, compact = false, currentFeatureId = null }: RetiredFeaturesProps) {
  const { t, i18n } = useTranslation()
  const { day } = useVersionTimes()
  const shown = retiredShown(retired, filter, i18n.language || 'en')
  if (shown.length === 0) return null
  const open = filter.trim() !== '' || shown.some((r) => r.id === currentFeatureId)
  return (
    <details key={open ? 'open' : 'closed'} open={open} className="min-w-0 border-t border-border pt-2 text-label-sm" data-retired-features={shown.length}>
      <summary className="w-fit cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.retirement.tree.group', { number: formatNumber(shown.length) })}</summary>
      <p className="mt-1.5 text-foreground/70">{t('specs.retirement.tree.text', { max: formatNumber(SPEC_FEATURE_LIMITS.perProject) })}</p>
      <ul className="mt-1.5 flex min-w-0 flex-col gap-1.5">
        {shown.map((r) => (
          <li key={r.id} className={`min-w-0 wrap-anywhere ${compact ? '' : 'flex flex-wrap items-baseline gap-x-3'}`} data-retired-feature={r.name}>
            <ShellLink href={featurePath(orgSlug, projectKey, r.name)} aria-current={r.id === currentFeatureId ? 'page' : undefined} className={`rounded-sm underline-offset-2 hover:underline ${r.id === currentFeatureId ? 'font-semibold' : ''}`}><span dir="auto">{r.title}</span></ShellLink>
            <span className={`text-foreground/70 ${compact ? 'block' : ''}`}>
              {t('specs.retirement.tree.on', { day: day(utcDay(r.retiredAt)) })}
              {r.replacedBy !== null && ` · ${t('specs.retirement.tree.replacedBy', { title: r.replacedBy })}`}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** On a feature's row: the day it will be retired. The row says it in its own name. */
export function RetireMark({ day, words = true }: { day: string; words?: boolean }) {
  const { t } = useTranslation()
  const times = useVersionTimes()
  const said = t('specs.retirement.tree.mark', { day: times.day(day) })
  return (
    <span aria-hidden="true" title={said} className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1 text-label-sm text-foreground/80" data-retire-on={day}>
      <CalendarX2 className="size-3.5" />
      {words && <span className="hidden sm:inline">{said}</span>}
    </span>
  )
}
