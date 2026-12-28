/**
 * What the scores of a step are worth (FLW-6): from 50 marked cases on, each group of scores with how often it was right, as the model said it
 * and after setting right, and the press that writes the curve into the step.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, TriangleAlert } from 'lucide-react'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import { bandHolds, bandsOf, ENOUGH_CASES, setRightByOthers, type ScoreBand } from '@nexgile/agent-spec/scores'
import { formatNumber, formatPercent } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SUMMARY } from '../layout'
import { Segments } from '../judges/parts'
import { isSetForOthers, type Worth as StepWorth } from './steps'
import { bandWords, scoreWords } from './words'

interface WorthProps {
  step: ClassifyStep
  worth: StepWorth
  /** Null: this person cannot change the project. */
  onSet: ((next: ClassifyStep['set_right']) => void) | null
  isLocked: boolean
}
type Which = 'said' | 'right'

export function Worth({ step, worth, onSet, isLocked }: WorthProps) {
  const { t } = useTranslation()
  const { compared, right, notAsked, isOfStep, setRight, isSet } = worth
  const [which, setWhich] = useState<Which>('said')
  const bands = useMemo(() => ({ said: bandsOf(compared), right: bandsOf(setRightByOthers(compared)) }), [compared])
  const count = compared.length
  const isEnough = count >= ENOUGH_CASES
  return (
    <div className="flex min-w-0 flex-col gap-3" data-worth={count} data-worth-right={right}>
      {count > 0 && !isOfStep && <Notice tone="info"><p data-other-classes="">{t('studio.classes.worth.others')}</p></Notice>}
      {count > 0 && (
        <p>
          <span className="font-semibold">{t(isEnough ? 'studio.classes.worth.share' : 'studio.classes.worth.few', { count, number: formatNumber(count), right: formatNumber(right), share: formatPercent(Math.round((right / count) * 100)) })}</span>
          {!isEnough && ` ${t('studio.classes.worth.moreNeeded', { count: ENOUGH_CASES - count, number: formatNumber(ENOUGH_CASES - count) })}`}
        </p>
      )}
      {notAsked > 0 && count > 0 && <p className="text-label-sm" data-not-asked={notAsked}>{t('studio.classes.worth.notAsked', { count: notAsked, number: formatNumber(notAsked) })}</p>}
      {isEnough && (
        <>
          <Segments<Which> name="worth" label={t('studio.classes.worth.which')} value={which} onChange={setWhich} options={[['said', t('studio.classes.worth.asSaid')], ['right', t('studio.classes.worth.asRight')]]} />
          <Bands bands={bands[which]} />
          <p className="text-label-sm text-secondary">{t(which === 'said' ? 'studio.classes.worth.aboutSaid' : 'studio.classes.worth.aboutRight')}</p>
        </>
      )}
      <SetRight step={step} setRight={setRight} isSet={isSet} onSet={onSet} isLocked={isLocked} />
    </div>
  )
}

function Bands({ bands }: { bands: readonly ScoreBand[] }) {
  const { t } = useTranslation()
  return (
    <table className="w-full table-fixed border-collapse tabular-nums" data-bands="">
      <caption className="sr-only">{t('studio.classes.worth.caption')}</caption>
      <thead>
        <tr className="border-b border-border text-label-sm text-secondary">
          <th scope="col" className="py-2 pe-2 text-start font-medium">{t('studio.classes.worth.score')}</th>
          <th scope="col" className="w-[18%] py-2 pe-2 text-end font-medium">{t('studio.classes.worth.cases')}</th>
          <th scope="col" className="w-[22%] py-2 pe-3 text-end font-medium">{t('studio.classes.worth.wereRight')}</th>
          <th scope="col" className="w-[36%] py-2 text-start font-medium">{t('studio.classes.worth.verdict')}</th>
        </tr>
      </thead>
      <tbody>
        {bands.map((band) => {
          const holds = bandHolds(band)
          const share = band.cases === 0 ? null : band.right / band.cases
          return (
            <tr key={band.from} className="border-b border-border align-top last:border-0" data-band={band.from} data-band-cases={band.cases} data-band-right={band.right} data-band-holds={String(holds)}>
              <th scope="row" className="py-2 pe-2 text-start font-normal">{bandWords(t, band)}</th>
              <td className="py-2 pe-2 text-end">{formatNumber(band.cases)}</td>
              <td className="py-2 pe-3 text-end">{share === null ? t('studio.classes.worth.none') : formatPercent(Math.round(share * 100))}</td>
              <td className="py-2 text-label-sm">
                {holds === null && <span className="text-secondary">{t(band.cases === 0 ? 'studio.classes.worth.none' : 'studio.classes.worth.tooFew')}</span>}
                {holds === true && <span className="inline-flex items-start gap-1.5"><Check aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{t('studio.classes.worth.holds')}</span>}
                {holds === false && <span className="inline-flex items-start gap-1.5 font-medium"><TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{t(share! < band.said! ? 'studio.classes.worth.less' : 'studio.classes.worth.more')}</span>}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** Whether the scores of the step are set right, and the press that does it. */
function SetRight({ step, setRight, isSet, onSet, isLocked }: Pick<StepWorth, 'setRight' | 'isSet'> & Pick<WorthProps, 'step' | 'onSet' | 'isLocked'>) {
  const { t } = useTranslation()
  const now = step.set_right
  const words = now === undefined ? t('studio.classes.set.not') : isSetForOthers(step) ? t('studio.classes.set.forOthers', { count: now.cases, number: formatNumber(now.cases) }) : t('studio.classes.set.with', { count: now.cases, number: formatNumber(now.cases) })
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg bg-sunken px-3 py-2" data-set-right={now === undefined ? 'no' : isSetForOthers(step) ? 'others' : 'yes'}>
      <p className="font-medium" role="status">{words}</p>
      {now && (
        <details className="min-w-0">
          <summary className={SUMMARY}>{t('studio.classes.set.points')}</summary>
          <ul className="mt-2 flex min-w-0 list-disc flex-col gap-0.5 ps-5 text-label-sm tabular-nums marker:text-accent">
            {now.points.map(({ said, right }) => <li key={said}>{t('studio.classes.set.point', { said: scoreWords(said / 100), right: scoreWords(right / 100) })}</li>)}
          </ul>
        </details>
      )}
      {onSet && (now !== undefined || setRight !== null) && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {setRight && !isSet && <PrimaryButton type="button" onClick={() => onSet(setRight)} disabled={isLocked} data-set-scores="">{t(now === undefined ? 'studio.classes.set.do' : 'studio.classes.set.again')}</PrimaryButton>}
          {now !== undefined && <SecondaryButton type="button" onClick={() => onSet(undefined)} disabled={isLocked} data-unset-scores="">{t('studio.classes.set.undo')}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}
