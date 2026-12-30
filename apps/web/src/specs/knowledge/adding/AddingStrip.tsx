/** EAS-4: above every page of Knowledge, one line about the files that are being added, with the way to the list of them. */
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { ShellLink } from '../../components/parts'
import { countsOf, donePercent, headingOf } from './entry-words'
import type { AddLineState } from './line'

export function AddingStrip({ now, href, onClose }: { now: AddLineState; href: string; /** The person has seen it; null while something is still on its way. */ onClose: (() => void) | null }) {
  const { t } = useTranslation()
  const counts = countsOf(now.entries)
  const heading = headingOf(now)
  const percent = donePercent(now.entries)
  const said = t(heading.key, heading.values)
  return (
    <section aria-label={t('specs.knowledge.strip.label')} className="flex min-w-0 items-start gap-2 rounded-md border border-border bg-foreground/[0.03] py-1.5 ps-3 pe-1.5 text-label-sm" data-knowledge-adding-strip="">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-1">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-medium">{said}</span>
          {counts.need > 0 && <span className="text-destructive">{t('specs.knowledge.adding.counts.need', { count: counts.need })}</span>}
          {now.pause === 'away' && <span>{t('specs.knowledge.adding.away')}</span>}
          <ShellLink href={href} className="font-medium underline underline-offset-2" data-knowledge-adding-open="">{t('specs.knowledge.adding.showList')}</ShellLink>
        </p>
        {onClose === null && (
          <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-label={t('specs.knowledge.adding.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={said}>
            <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>
      {onClose && <button type="button" className="frame-button shrink-0" aria-label={t('specs.knowledge.strip.close')} title={t('specs.knowledge.strip.close')} onClick={onClose} data-knowledge-added-close=""><X aria-hidden="true" /></button>}
    </section>
  )
}
