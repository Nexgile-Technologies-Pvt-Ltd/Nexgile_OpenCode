/** An alert for whoever does not change it here: what it asks, whom it tells, how often and when not. */
import type { AreaOfMe } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Alert, againWords, ruleOf, tellWords, TIMED, minutesIn, whenMore } from '../words.ts'

export function AlertFacts({ area, one }: { area: AreaOfMe; one: Alert }) {
  const texts = useTexts()
  const { t } = texts
  const rule = ruleOf(one)
  const { quiet } = rule
  const rows: Array<[string, string[]] | null> = [
    [t('alerts.fact.asks'), [whenMore(texts, { ...rule, quiet: undefined as never }, one.titles) || t('alerts.fact.asks.area')]],
    rule.forMinutes > 0 && !TIMED.has(rule.when.kind) ? [t('alerts.form.lasts'), [minutesIn(texts, rule.forMinutes)]] : null,
    [t('alerts.form.tell'), tellWords(texts, rule.tell)],
    [t('alerts.form.again'), [againWords(texts, rule.againMinutes)]],
    quiet ? [t('alerts.form.quiet'), [...(quiet.from === undefined ? [] : [t('alerts.quiet.between', { from: quiet.from, to: quiet.to! })]), ...(quiet.weekends ? [t('alerts.quiet.weekends')] : [])]] : null,
    [t('alerts.fact.name'), [visible(one.alert)]],
  ]
  return (
    <div className="space-y-4">
      {!rule.on && <Notice>{t('alerts.isOff')}</Notice>}
      <dl className="divide-y divide-subtle text-label">
        {rows.map(
          (row) =>
            row && (
              <div key={row[0]} className="gap-4 py-3 sm:grid sm:grid-cols-[10rem_minmax(0,1fr)]">
                <dt className="text-secondary">{row[0]}</dt>
                <dd className="min-w-0 wrap-anywhere">
                  {row[1].map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                </dd>
              </div>
            ),
        )}
      </dl>
      <p className="text-label text-secondary">{t(maySee({ needs: 'alerts.save' }, area.roles) ? 'alerts.locked' : 'alerts.closed')}</p>
    </div>
  )
}
