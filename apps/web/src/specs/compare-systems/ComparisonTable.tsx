/**
 * RPO-16: the rules of two or three systems side by side. A cell holds the rules with the places in the code that say so.
 * One without a rule says "not found", or "not compared yet", and never that the system does not do it.
 *
 * On a narrow screen the table scrolls inside its own box, also from the keyboard; the page never gets wider.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ComparedEvidence, ComparedRuleOfCell, FeatureComparison } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { resultWords, rowsShown, SHOW_WORDS, SHOWS, type Show } from './model'
import { BADGE, LINK } from './parts'

const ALL_ROWS = { show: 'all' } as const

function Evidence({ evidence: e }: { evidence: ComparedEvidence }) {
  const { t } = useTranslation()
  const place = `${e.path}:${e.lineFrom}${e.lineTo > e.lineFrom ? `-${e.lineTo}` : ''}`
  return (
    <li className="min-w-0 wrap-anywhere">
      {e.url ? (
        <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className={`rounded-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${LINK}`} title={e.repository} aria-label={t('specs.compareSystems.evidenceOf', { place: `${e.repository} ${place}` })} data-compare-evidence="link">{place}</a>
      ) : (
        <span className="font-mono" title={e.repository} data-compare-evidence="text">{place}</span>
      )}
      {e.isOld && <span className="text-foreground/70"> ({t('specs.compareSystems.evidenceOld')})</span>}
    </li>
  )
}

export function RuleInCell({ rule }: { rule: ComparedRuleOfCell }) {
  const { t, i18n } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-1" data-compare-rule={rule.ref ?? ''}>
      <p className="min-w-0 wrap-anywhere">
        {rule.ref && <span className="font-mono text-foreground/70">{rule.ref} </span>}
        <span dir="auto">{rule.text}</span>
        {rule.since && <span className="text-foreground/70" data-compare-since={rule.since}> ({t(rule.since === 'gone' ? 'specs.compareSystems.ruleGone' : 'specs.compareSystems.ruleReworded')})</span>}
      </p>
      {rule.evidence.length === 0 ? (
        <p className="text-foreground/70">{t('specs.compareSystems.noEvidence')}</p>
      ) : (
        <ul role="list" className="flex min-w-0 flex-col gap-0.5">
          {rule.evidence.map((e, i) => <Evidence key={i} evidence={e} />)}
          {rule.moreEvidence > 0 && <li className="text-foreground/70">{t('specs.compareSystems.moreEvidence', { count: rule.moreEvidence, number: formatNumber(rule.moreEvidence, { locale: i18n.language || 'en' }) })}</li>}
        </ul>
      )}
    </li>
  )
}

const HEAD = 'min-w-56 border-l border-border p-3 text-left align-top font-semibold wrap-anywhere'
const CELL = 'min-w-56 border-l border-border p-3 align-top'

export function ComparisonTable({ comparison: c }: { comparison: Pick<FeatureComparison, 'systems' | 'rows'> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [{ show }, setShow] = useChoicesInAddress<{ show: Show }>(ALL_ROWS, { show: SHOWS })
  if (c.rows.length === 0) return <p className="text-label-sm" data-compare-table-empty="">{t('specs.compareSystems.table.empty')}</p>
  const rows = rowsShown(c.rows, show)
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex w-fit max-w-full min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('specs.compareSystems.table.show')}</label>
        <select id={`${id}-show`} className={SPECS_FIELD} value={show} onChange={(event) => setShow({ show: event.target.value as Show })} data-compare-show="">
          {SHOWS.map((s) => <option key={s} value={s}>{t(SHOW_WORDS[s], { number: formatNumber(rowsShown(c.rows, s).length, { locale }) })}</option>)}
        </select>
      </div>
      {rows.length === 0 ? (
        <p role="status" className="text-label-sm text-foreground/70">{t('specs.compareSystems.table.none')}</p>
      ) : (
        <div className={`${SPECS_PANEL} overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`} role="region" aria-label={t('specs.compareSystems.table.label')} tabIndex={0}>
          <table className="w-full border-collapse text-label-sm" data-compare-table={rows.length}>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="min-w-40 p-3 text-left align-top font-semibold">{t('specs.compareSystems.about')}</th>
                {c.systems.map((s) => <th key={s.project.id} scope="col" className={HEAD}><span {...nameProps(s.project.name, 80)} dir="auto" /></th>)}
                <th scope="col" className="min-w-48 border-l border-border p-3 text-left align-top font-semibold">{t('specs.compareSystems.resultHeading')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-b-0" data-compare-row={r.about} data-compare-result={r.result ?? 'none'}>
                  <th scope="row" className="p-3 text-left align-top font-medium wrap-anywhere" dir="auto">{r.about}</th>
                  {r.cells.map((x) => (
                    <td key={x.projectId} className={CELL} data-compare-cell={x.state}>
                      {x.state === 'found' ? <ul role="list" className="flex min-w-0 flex-col gap-3">{x.rules.map((rule) => <RuleInCell key={rule.id} rule={rule} />)}</ul> : <span className="text-foreground/70">{t(x.state === 'not_found' ? 'specs.compareSystems.notFound' : 'specs.compareSystems.notCompared')}</span>}
                    </td>
                  ))}
                  <td className="border-l border-border p-3 align-top">
                    <span className={r.result === 'different' ? `${BADGE} border-accent/50 bg-accent/10 font-medium` : BADGE}>{t(resultWords(r))}</span>
                    {r.note && <p className="mt-1.5 wrap-anywhere" dir="auto">{r.note}</p>}
                    {r.result === 'different' && !r.note && <p className="mt-1.5 text-foreground/80" data-compare-no-note="">{t('specs.compareSystems.noNote')}</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="max-w-3xl text-label-sm text-foreground/70" data-compare-not-found-means="">{t('specs.compareSystems.notFoundMeans')}</p>
    </div>
  )
}
