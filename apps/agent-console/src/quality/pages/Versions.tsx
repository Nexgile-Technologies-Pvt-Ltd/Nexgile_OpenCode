/** The releases of an agent that were judged in these days, beside each other (EVA-2): what is critical is named before the averages, and first what the newest one did and the one before it did not. */
import { useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { nounsOf, type WorkKind } from '../kinds.ts'
import { scoreIn } from '../results.ts'
import { countOf, newlyCritical, type ScoreDays } from '../words.ts'

/** Before somebody asks for the others. */
const FIRST = 4
const CELL = 'px-3 py-2 align-top'

export function Versions({ data, kind }: { data: ScoreDays; kind: WorkKind }) {
  const texts = useTexts()
  const { t, language } = texts
  const [isAll, setAll] = useOpened('versions', false)
  const { versions } = data
  // one release alone is compared with nothing, and its score stands in the chart
  if (versions.length < 2 && versions.every(({ critical }) => critical === 0)) return null
  const isNew = newlyCritical(data)
  const quoted = (title: string): string => t('runs.quoted', { text: visible(title) })
  return (
    <div className="mb-4 space-y-3">
      {isNew && (
        <Notice kind="bad" title={t('quality.versions.new', { version: visible(isNew.version), before: visible(isNew.before) })} data-newly-critical>
          <ul>
            {isNew.found.map(({ id, title, critical }) => (
              <li key={id}>{t('quality.versions.found', { ...nounsOf(texts, kind, critical), judge: quoted(title), count: critical })}</li>
            ))}
          </ul>
        </Notice>
      )}
      <div className="overflow-x-auto rounded-lg border" tabIndex={0} role="region" aria-label={t('quality.versions')}>
        <table data-versions className="w-full min-w-md border-collapse text-label tabular-nums">
          <caption className="px-3 pt-2 text-start font-medium">{t('quality.versions')}</caption>
          <thead className="text-secondary">
            <tr>
              <th scope="col" className={`${CELL} text-start font-normal`}>{t('quality.table.releases')}</th>
              <th scope="col" className={`${CELL} text-start font-normal`}>{t('quality.versions.critical')}</th>
              <th scope="col" className={`${CELL} text-end font-normal`}>{t('quality.table.score')}</th>
              <th scope="col" className={`${CELL} text-start font-normal`}>{t('quality.table.judged')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle border-t border-subtle">
            {(isAll ? versions : versions.slice(0, FIRST)).map(({ version, critical, found, average, judged, runs }) => (
              <tr key={version} data-version={version}>
                <th scope="row" className={`${CELL} text-start font-normal wrap-anywhere`}>{visible(version)}</th>
                <td className={`${CELL} wrap-anywhere`}>
                  {critical === 0 ? <span className="text-secondary">{t('quality.versions.none')}</span> : (
                    <ul className="space-y-1">
                      {found.map(({ id, title, critical: count, isNew: isFirst }) => (
                        <li key={id}>
                          <SeverityMark severity="critical" text={t('quality.critical', { count })} /> {visible(title)}
                          {isFirst && <span className="font-medium text-destructive"> · {t('quality.versions.isNew')}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className={`${CELL} text-end`}>{average === null ? '–' : scoreIn(language, average)}</td>
                <td className={CELL}>{countOf(texts, 'quality.day.judged', kind, { judged, runs })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!isAll && versions.length > FIRST && <Button onClick={() => setAll(true)}>{t('quality.versions.more', { count: versions.length - FIRST })}</Button>}
    </div>
  )
}
