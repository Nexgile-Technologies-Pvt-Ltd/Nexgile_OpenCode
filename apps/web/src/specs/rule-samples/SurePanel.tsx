/**
 * OLD-5: **How sure can we be?** The share of right rules, always with the range that the share of all rules lies in, how the goal lies to
 * it and what is still to grade. Below: what was not right, how often two experts agree, the areas, and who grades.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { RuleSample, RuleSampleHead } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_FILTER_SELECT, SPECS_PANEL } from '../components/specs-styles'
import { ProgressBar } from '../rule-checks/ProgressBar'
import { figureWords, gradedPercent, grownWords, isCertain, noFigureWords, sureWords } from './model'

const SUMMARY = 'w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The range on a line from 0 to 100 %, with the share in it and the goal. For the eye only: the words beside it say the same. */
function RangeBar({ sample: { figure, goal } }: { sample: Pick<RuleSample, 'figure' | 'goal'> }) {
  if (!figure) return null
  const at = (share: number) => `${Math.min(100, Math.max(0, share * 100))}%`
  return (
    <div aria-hidden="true" className="relative h-2.5 w-full overflow-hidden rounded-full bg-foreground/10" dir="ltr" data-sure-bar="">
      <span className="absolute inset-y-0 left-0 bg-accent-solid forced-colors:bg-[CanvasText]" style={{ width: at(figure.from) }} />
      <span className="absolute inset-y-0 border-2 border-accent-solid bg-accent-solid/25 forced-colors:bg-[GrayText]" style={{ left: at(figure.from), width: at(figure.to - figure.from) }} />
      <span className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: at(goal.share) }} />
    </div>
  )
}

export interface SurePanelProps {
  sample: RuleSample
  samples: readonly RuleSampleHead[]
  mayDraw: boolean
  onSample(id: string): void
  onDraw(): void
  onPeople(): void
  onEnd(): void
}

export function SurePanel({ sample: s, samples, mayDraw, onSample, onDraw, onPeople, onEnd }: SurePanelProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const words = s.figure && figureWords(s.figure, locale)
  const isOpen = s.state === 'open'
  const grown = grownWords(s, locale)
  const notRight = (['nearly', 'wrong', 'handbook'] as const).filter((a) => s.answers[a] > 0)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-sure={s.state} data-sure-sample={s.id}>
      <h3 id={id} className="text-label-lg font-semibold">{t('specs.ruleSamples.sure.title')}</h3>
      {words ? (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5" data-sure-figure={`${words.share} ${words.from} ${words.to}`}>
          <span className="text-3xl font-bold tabular-nums">{words.share}</span>{' '}
          <span className="min-w-0 text-label wrap-anywhere">{isCertain(s.figure!) ? t('specs.ruleSamples.sure.certain') : t('specs.ruleSamples.sure.range', { from: words.from, to: words.to })}</span>
        </p>
      ) : (
        <p className="text-label-sm" data-sure-none="">{t(...noFigureWords(s, locale))}</p>
      )}
      {words ? <RangeBar sample={s} /> : <ProgressBar done={s.graded} of={s.size} label={t('specs.ruleSamples.sure.graded')} text={t('specs.ruleSamples.sure.gradedOf', { graded: formatNumber(s.graded, { locale }), size: formatNumber(s.size, { locale }) })} />}
      <p className="text-label-sm" data-sure-graded={`${s.graded}/${s.size}`}>{isOpen ? t('specs.ruleSamples.sure.gradedOf', { graded: formatNumber(s.graded, { locale }), size: formatNumber(s.size, { locale }) }) : t('specs.ruleSamples.sure.of', { ...n(s.graded), population: formatNumber(s.population, { locale }) })}</p>
      {grown && <p className="min-w-0 text-label-sm wrap-anywhere" data-sure-grown={`${s.firstSize}/${s.size}`}>{t(grown.key, grown.values)}</p>}
      <p className="min-w-0 text-label-sm wrap-anywhere" data-sure-words={s.stand ?? ''}>{sureWords(s, locale).map((w) => t(w.key, w.values)).join(' ')}</p>
      {s.unknown > 0 && <p className="text-label-sm" data-sure-unknown={s.unknown}>{t(s.size < s.population ? 'specs.ruleSamples.sure.unknown' : 'specs.ruleSamples.sure.unknownOfAll', n(s.unknown))}</p>}
      {isOpen && s.reworded > 0 && <p className="min-w-0 text-label-sm wrap-anywhere" data-sure-reworded={s.reworded}>{t('specs.ruleSamples.sure.reworded', n(s.reworded))}</p>}
      {notRight.length > 0 && (
        <div className="min-w-0 text-label-sm" data-sure-answers={`${s.answers.right}/${s.answers.nearly}/${s.answers.wrong}/${s.answers.handbook}`}>
          <p>{t('specs.ruleSamples.sure.notRight')}</p>
          <ul role="list" className="mt-0.5 flex min-w-0 flex-col">
            {notRight.map((a) => <li key={a}>{t(APART[a], n(s.answers[a]))}</li>)}
          </ul>
        </div>
      )}
      {s.twice.graded > 0 && <p className="text-label-sm" data-sure-twice={`${s.twice.agree}/${s.twice.graded}`}>{t('specs.ruleSamples.sure.twice', { ...n(s.twice.graded), agree: formatNumber(s.twice.agree, { locale }) })}</p>}
      <details className="min-w-0 text-label-sm" data-sure-layers={s.layers.length}>
        <summary className={SUMMARY}>{t('specs.ruleSamples.sure.byArea')}</summary>
        <ul role="list" className="mt-2 flex min-w-0 flex-col divide-y divide-border">
          {s.layers.map((l, i) => {
            const own = l.figure && figureWords(l.figure, locale)
            return (
              <li key={i} className="flex min-w-0 flex-col gap-0.5 py-1.5" data-sure-layer={`${l.graded}/${l.size}/${l.rules}`}>
                <span className="min-w-0 font-medium wrap-anywhere"><span dir="auto">{l.title ?? t('specs.ruleSamples.sure.small')}</span>{l.money && <span className="font-normal text-foreground/70"> · {t('specs.ruleSamples.sure.money')}</span>}</span>
                <span className="min-w-0 text-foreground/80 wrap-anywhere">
                  {l.size === 0 ? (
                    t('specs.ruleSamples.sure.areaNone', n(l.rules))
                  ) : (
                    <>
                      {own ? (isCertain(l.figure!) ? t('specs.ruleSamples.sure.areaCertain', { share: own.share }) : t('specs.ruleSamples.sure.areaRange', { ...own })) : t('specs.ruleSamples.sure.areaFew')}{' '}
                      {t('specs.ruleSamples.sure.areaGraded', { ...n(l.rules), graded: formatNumber(l.graded, { locale }), size: formatNumber(l.size, { locale }) })}
                    </>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      </details>
      {s.people.length + s.experts.length > 0 && (
        <details className="min-w-0 text-label-sm" data-sure-people={s.people.length}>
          <summary className={SUMMARY}>{t('specs.ruleSamples.sure.people', n(s.people.length + s.experts.length))}</summary>
          <ul role="list" className="mt-2 flex min-w-0 flex-col gap-1">
            {s.people.map((p) => (
              <li key={p.id} className="flex min-w-0 flex-wrap justify-between gap-x-3" data-sure-person={p.graded}>
                <span className="min-w-0 wrap-anywhere"><bdi>{p.name ?? t('specs.members.unnamed')}</bdi>{!p.mayGrade && isOpen && <span className="text-foreground/70"> · {t('specs.ruleSamples.sure.noLonger')}</span>}</span>
                <span className="tabular-nums">{t('specs.ruleSamples.sure.personGraded', n(p.graded))}</span>
              </li>
            ))}
            {s.experts.map((e) => (
              <li key={`expert:${e.name}`} className="flex min-w-0 flex-wrap justify-between gap-x-3" data-sure-expert={e.graded}>
                <span className="min-w-0 wrap-anywhere"><bdi>{e.name}</bdi><span className="text-foreground/70"> · {t('specs.verdictFiles.by.excel')}</span></span>
                <span className="tabular-nums">{t('specs.ruleSamples.sure.personGraded', n(e.graded))}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="min-w-0 text-label-sm" data-sure-how="">
        <summary className={SUMMARY}>{t('specs.ruleSamples.sure.how')}</summary>
        <div className="mt-2 flex min-w-0 flex-col gap-2 text-foreground/80">
          <p>{t('specs.ruleSamples.sure.howRange')}</p>
          <p>{t('specs.ruleSamples.sure.howDraw', { population: formatNumber(s.population, { locale }), date: formatDate(s.createdAt, { locale }) })}</p>
          <p className="min-w-0 break-all">{t('specs.ruleSamples.sure.seed')} <span className="font-mono" data-sure-seed="">{s.seed}</span></p>
        </div>
      </details>
      {samples.length > 1 && (
        <label className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
          {t('specs.ruleSamples.sure.which')}
          <select className={`${SPECS_FILTER_SELECT} min-w-0 max-w-full truncate`} value={s.id} onChange={(event) => onSample(event.target.value)} data-sure-samples={samples.length}>
            {samples.map((one) => {
              const own = one.figure && figureWords(one.figure, locale)
              const name = { number: formatNumber(one.number, { locale }), date: formatDate(one.createdAt, { locale }) }
              return <option key={one.id} value={one.id}>{own ? t('specs.ruleSamples.sure.option', { ...name, ...own }) : t('specs.ruleSamples.sure.optionFew', { ...name, percent: formatNumber(gradedPercent(one), { locale }) })}</option>
            })}
          </select>
        </label>
      )}
      {mayDraw && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {isOpen && <SecondaryButton onClick={onPeople} data-sure-act="people">{t('specs.ruleSamples.people.button')}</SecondaryButton>}
          {isOpen && <SecondaryButton onClick={onEnd} data-sure-act="end">{t('specs.ruleSamples.end.button')}</SecondaryButton>}
          <SecondaryButton onClick={onDraw} data-sure-act="draw">{t('specs.ruleSamples.draw.again')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

const APART = { nearly: 'specs.ruleSamples.sure.nearly', wrong: 'specs.ruleSamples.sure.wrong', handbook: 'specs.ruleSamples.sure.handbook' } as const
