/**
 * IMP-8: what was measured of the system that runs today, as the source of the target that was set from it: the limit, and
 * once it was measured again and the target needs a look, the values it was set with beside the new ones, and whether the
 * new ones are beyond the limit.
 */
import { useTranslation } from 'react-i18next'
import type { MeasuredSeriesJson, RequirementSourceMeasurement } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { ShellLink } from '../components/parts'
import { valueWords } from '../measurements/model'
import { ChangeBadge, SeriesFacts } from '../measurements/parts'
import { measurementsPath, projectOfPath } from '../paths'
import { StillRight } from './PassageChange'

function Values({ label, series, isNow }: { label: string; series: MeasuredSeriesJson; isNow: boolean }) {
  return (
    <figure className="flex min-w-0 flex-col gap-1 rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1" data-source-measured={isNow ? 'now' : 'was'}>
      <figcaption className="font-medium">{label}</figcaption>
      <SeriesFacts series={series} isNarrow />
    </figure>
  )
}

export interface MeasurementLinesProps {
  measurement: RequirementSourceMeasurement
  name: string
  /** The page's path, for the link to the project's measurements. */
  pathname: string
  busy?: boolean
  /** The new values become the source; null when this person may not say so, and where the page has its own button. */
  onStillRight?: (() => void) | null
}

export function MeasurementLines({ measurement, name, pathname, busy = false, onStillRight = null }: MeasurementLinesProps) {
  const { t } = useTranslation()
  const { seen, limit, share, reworded, now, change, changedAt } = measurement
  const limitKey = reworded ? 'specs.measurements.source.limitThen' : share === null ? 'specs.measurements.source.limit' : 'specs.measurements.source.limitShare'
  const at = projectOfPath(pathname)
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-source-measurement={measurement.state}>
      <p>{t(limitKey, { limit: valueWords(limit, seen), share })}</p>
      {now && changedAt && (
        <>
          <p className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium">{t('specs.measurements.source.changed', { date: formatDate(changedAt) })}</span>
            {change && <ChangeBadge change={change} series={now} />}
          </p>
          {measurement.beyond && <p className="font-medium text-destructive" data-source-beyond="">{t('specs.measurements.source.beyond')}</p>}
          <Values label={t('specs.measurements.source.was')} series={seen} isNow={false} />
          <Values label={t('specs.measurements.source.now')} series={now} isNow />
          {onStillRight && <StillRight name={name} busy={busy} onStillRight={onStillRight} hintKey="specs.measurements.source.stillRightHint" />}
        </>
      )}
      {at && (
        <ShellLink href={measurementsPath(at.orgSlug, at.key)} className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-source-measurements-link="">
          {t('specs.measurements.source.open')}
        </ShellLink>
      )}
    </div>
  )
}
