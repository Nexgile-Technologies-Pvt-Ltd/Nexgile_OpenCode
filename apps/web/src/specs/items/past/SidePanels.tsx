/** PAS-2: beside the phases: what this is good for, how sure the items are, the features by year (PAS-3), what is left to build, and the work that is not told. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PAST_WORK_CERTAINTIES, type PastWork, type PastWorkLeft, type PastWorkYears } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton } from '../../../pages/page-parts'
import type { Loaded } from '../../../settings/components/use-loaded'
import { SPECS_SIDE } from '../../components/specs-styles'
import { openSheet } from '../../components/sheet-address'
import { CERTAINTY_KEYS, countOf, everyYear, LEFT_OUT_KEYS, LEFT_OUT_SHEET, type PastShow } from './model'

function Panel({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className={SPECS_SIDE} aria-labelledby={id} data-past-panel={name}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** A number with what it counts; a press shows only these. */
function Line({ label, count, isShown, onShow, ...data }: { label: string; count: number; isShown?: boolean; onShow(): void; [data: `data-${string}`]: string | undefined }) {
  const { i18n } = useTranslation()
  return (
    <li>
      <button type="button" className="past-number" aria-pressed={isShown} disabled={count === 0} onClick={onShow} {...data}>
        <span className="min-w-0 wrap-anywhere text-start">{label}</span>
        <span className="shrink-0 font-semibold tabular-nums">{formatNumber(count, { locale: i18n.language || 'en' })}</span>
      </button>
    </li>
  )
}

/** How many features each year brought: a bar for each, from the first year to the last, and its number at the end. */
function FeatureYears({ years }: PastWorkYears) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const rows = everyYear(years)
  const most = Math.max(...rows.map((r) => r.features))
  if (rows.length === 0) return null
  // a year is a name here: 2024, never 2,024
  const words = ({ year, features }: (typeof rows)[number]) => ({ year: String(year), count: features, number: formatNumber(features, { locale }) })
  return (
    <Panel name="years" title={t('specs.pastWork.years.title')}>
      {rows.length === 1 ? (
        <p className="text-label-sm" data-past-year={rows[0]!.year}>{t('specs.pastWork.years.one', words(rows[0]!))}</p>
      ) : (
        <ul className="past-years">
          {rows.map((row) => (
            <li key={row.year} data-past-year={row.year}>
              <span className="sr-only">{t('specs.pastWork.years.line', words(row))}</span>
              <span aria-hidden="true" className="text-muted-foreground tabular-nums">{row.year}</span>
              <span aria-hidden="true" className="past-year-room">
                {row.features > 0 && <span className="past-year-bar" style={{ width: `${(row.features / most) * 100}%` }} />}
                <span className="font-semibold tabular-nums">{words(row).number}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-label-sm text-muted-foreground">{t('specs.pastWork.years.text')}</p>
    </Panel>
  )
}

export function SidePanels({ past, show, onShow, years, left, canMake, onMake }: { past: PastWork; show: PastShow; onShow(show: PastShow): void; years: Loaded<PastWorkYears>; left: Loaded<PastWorkLeft>; canMake: boolean; onMake(): void }) {
  const { t, i18n } = useTranslation()
  const n = (count: number) => ({ count, number: formatNumber(count, { locale: i18n.language || 'en' }) })
  const line = (of: Exclude<PastShow, ''>, label: string) => <Line key={of} label={label} count={countOf(of, past)} isShown={show === of} onShow={() => onShow(show === of ? '' : of)} data-past-show={of} />
  const criteria = left.status === 'ready' ? left.data.criteria : 0
  return (
    <div className="past-side">
      <Panel name="gives" title={t('specs.pastWork.gives.title')}>
        <p className="text-label-sm">{t('specs.pastWork.gives.text')}</p>
      </Panel>
      <Panel name="sure" title={t('specs.pastWork.sure.title')}>
        <ul className="past-numbers">
          {PAST_WORK_CERTAINTIES.map((c) => line(c, t(CERTAINTY_KEYS[c])))}
          {past.items.withoutFeature > 0 && line('no_feature', t('specs.pastWork.sure.noFeature'))}
          {past.items.takenOut > 0 && line('taken_out', t('specs.pastWork.sure.takenOut'))}
        </ul>
        <p className="text-label-sm text-muted-foreground">{t('specs.pastWork.sure.text')}</p>
      </Panel>
      {years.status === 'ready' && <FeatureYears years={years.data.years} />}
      {criteria > 0 && left.status === 'ready' && (
        <Panel name="left" title={t('specs.pastWork.left.heading')}>
          <p className="text-label-sm" data-past-left-criteria={criteria}>{t('specs.pastWork.left.criteria', n(criteria))}</p>
          {canMake && <PrimaryButton className="self-start" onClick={onMake} data-past-make="">{t('specs.pastWork.left.make', n(left.data.items.length))}</PrimaryButton>}
        </Panel>
      )}
      {past.works.leftOut > 0 && (
        <Panel name="not-told" title={t('specs.pastWork.notTold.title')}>
          <p className="text-label-sm">{t('specs.pastWork.notTold.text', n(past.works.leftOut))}</p>
          <ul className="past-numbers">
            {past.leftOut.filter((l) => l.works > 0).map((l) => <Line key={l.reason} label={t(LEFT_OUT_KEYS[l.reason])} count={l.works} onShow={() => openSheet({ kind: LEFT_OUT_SHEET, id: l.reason })} data-past-not-told={l.reason} />)}
          </ul>
        </Panel>
      )}
      {past.hiddenRepositories > 0 && <p className="px-1 text-label-sm text-muted-foreground" data-past-hidden={past.hiddenRepositories}>{t('specs.pastWork.hiddenRepositories', { count: past.hiddenRepositories })}</p>}
    </div>
  )
}
