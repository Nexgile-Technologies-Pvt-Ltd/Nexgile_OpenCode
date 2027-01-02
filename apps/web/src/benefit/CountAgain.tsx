/** "Work out again" of Settings > Benefit (CTL-11): the numbers of a month and of all after it are counted once more, from what the platform has. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BenefitReport } from '@nexgile/platform-client'
import { formatMonth, formatRelative, zoneName } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import { ConfirmDialog } from '../settings/components/ConfirmDialog'
import { SELECT, TALL } from './looks'
import { benefitProblem, dayWords, monthsBefore } from './model'
import { useDrawnEachMinute } from '../shell/use-now'

export function CountAgain({ report, month, mayChange, onAsk }: { report: BenefitReport; /** The month that it is now. */ month: string; mayChange: boolean; onAsk(from: string): Promise<void> }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [from, setFrom] = useState(report.from)
  const months = monthsBefore(month)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label-sm text-secondary" data-benefit-counted={report.countedUntil ?? ''}>
      <p>
        {report.countedUntil && t('web.benefit.counted.until', { day: dayWords(report.countedUntil, locale), zone: zoneName(report.timeZone) })}{' '}
        <span role="status">{report.isCounting ? t('web.benefit.counted.now') : report.countedAt && t('web.benefit.counted.at', { when: formatRelative(report.countedAt, undefined, { locale }) })}</span>
      </p>
      {mayChange && !report.isCounting && <SecondaryButton onClick={() => { setFrom(months.includes(report.from) ? report.from : months.at(-1)!); setOpen(true) }} className={TALL} data-benefit-again="">{t('web.benefit.counted.again')}</SecondaryButton>}
      {isOpen && (
        <ConfirmDialog
          name="benefit-again" title={t('web.benefit.counted.again')} description={<p>{t('web.benefit.counted.againText')}</p>}
          confirmLabel={t('web.benefit.counted.againConfirm')} busyLabel={t('web.benefit.counted.asking')} describe={benefitProblem} onClose={() => setOpen(false)}
          onConfirm={async () => { await onAsk(from); setOpen(false) }}
        >
          <label htmlFor={`${id}-from`} className="flex flex-col gap-1.5 text-label-sm">
            <span className="font-medium">{t('web.benefit.counted.from')}</span>
            <select id={`${id}-from`} value={from} onChange={(event) => setFrom(event.target.value)} className={SELECT} data-benefit-again-from="">
              {months.map((one) => <option key={one} value={one}>{formatMonth(one, { locale })}</option>)}
            </select>
          </label>
        </ConfirmDialog>
      )}
    </div>
  )
}
