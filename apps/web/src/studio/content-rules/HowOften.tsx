/** The card "How often the model is right" (GRD-4): of the texts that say themselves whether they are against a rule. It stands beside the rule before the rule holds. */
import { useTranslation } from 'react-i18next'
import { GOOD_ENOUGH } from '@nexgile/agent-spec/content-rules'
import type { StudioRuleMeasure } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { measureProblem, measureWords, ruleName, VERDICT_TONES } from './judged-words'
import { Card, Refused, SMALL_BUTTON } from './parts'
import { Mark } from './TriedText'
import type { Judging, Measuring } from './use-judging'

/** Measured here a moment ago, or told by the Runtime: the newer one. */
const newestOf = (told: StudioRuleMeasure | undefined, here: StudioRuleMeasure | null | undefined): StudioRuleMeasure | null => (!here ? (told ?? null) : told && told.at > here.at ? told : here)

export function HowOften({ judging, measuring }: { judging: Judging; measuring: Measuring }) {
  const { t } = useTranslation()
  const { measures, told, place, project } = judging
  const { running, waiting, problem } = measuring
  const questions = measures?.questions ?? []
  const byRule = new Map((told?.measured ?? []).map(({ rule, measure }) => [rule, measure]))
  const lines = questions.map(({ rule, texts }) => ({ rule, texts, measure: newestOf(byRule.get(rule), measuring.measured.get(rule)?.measure) }))
  const mayMeasure = place !== null && project !== null
  const open = lines.filter(({ texts, measure }) => texts > 0 && (measure?.of ?? 0) < texts).map(({ rule }) => rule)
  return (
    <Card title={t('studio.contentRules.judged.often.title')} name="judged-often">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.judged.often.about', { right: formatNumber(GOOD_ENOUGH.right), wrong: formatNumber(GOOD_ENOUGH.wrongAlarms) })}</p>
      {measures && questions.length === 0 && <p className="text-label-sm" data-judged-often="none">{t('studio.contentRules.judged.often.none')}</p>}
      {lines.length > 0 && (
        <div className="max-h-[32rem] min-w-0 overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={t('studio.contentRules.judged.often.title')} tabIndex={0}>
          <table className="w-full border-collapse text-start text-label-sm" data-judged-often={lines.length}>
            <thead className="sticky -top-px bg-raised"><tr className="text-secondary">{(['question', 'right'] as const).map((column) => <th key={column} scope="col" className="py-2 pe-3 text-start font-normal">{t(`studio.contentRules.judged.often.column.${column}`)}</th>)}</tr></thead>
            <tbody>
              {lines.map(({ rule, texts, measure }) => {
                const isRunning = running === rule
                const isWhole = measure !== null && measure.of >= texts
                const words = measure && measureWords(t, measure)
                return (
                  <tr key={rule} className="border-t border-border align-top" data-judged-measure={rule} data-verdict={isWhole ? measure.verdict : undefined}>
                    <th scope="row" dir="auto" className="min-w-0 py-2.5 pe-3 text-start font-normal wrap-anywhere">{ruleName(rule)}</th>
                    <td className="min-w-0 py-2.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        {measure && <span className="font-semibold tabular-nums">{t('studio.contentRules.judged.often.of', { right: formatNumber(measure.right), of: formatNumber(measure.of) })}</span>}
                        {isWhole && <Mark tone={VERDICT_TONES[measure.verdict]}>{t(`studio.contentRules.judged.often.verdict.${measure.verdict}`)}</Mark>}
                        {isRunning && <span className="text-secondary">{t('studio.contentRules.judged.often.running', { of: formatNumber(measure?.of ?? 0), texts: formatNumber(texts) })}</span>}
                        {!isRunning && waiting.includes(rule) && <span className="text-secondary">{t('studio.contentRules.judged.often.waits')}</span>}
                        {!isRunning && running === null && !isWhole && measure && <span className="text-secondary">{t('studio.contentRules.judged.often.stopped', { texts: formatNumber(texts) })}</span>}
                        {texts === 0 && <span className="text-secondary">{t('studio.contentRules.judged.often.noTexts')}</span>}
                        {!measure && !isRunning && texts > 0 && !waiting.includes(rule) && <span className="text-secondary">{t('studio.contentRules.judged.often.notYet')}</span>}
                      </div>
                      {words && <p className="text-secondary">{words}</p>}
                      {problem?.rule === rule && ('what' in problem
                        ? <p role="alert" className="text-destructive" data-judged-problem={problem.what}>{t(`studio.contentRules.judged.often.problem.${problem.what}`)}</p>
                        : <Refused error={problem.error} problemOf={measureProblem} stays />)}
                      {mayMeasure && texts > 0 && running === null && (
                        <button type="button" className="mt-0.5 min-h-8 rounded-md font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent max-md:min-h-11" aria-label={t(isWhole ? 'studio.contentRules.judged.often.againOf' : 'studio.contentRules.judged.often.measureOf', { name: ruleName(rule) })} onClick={() => measuring.start([rule], isWhole)} data-judged-start={rule}>
                          {t(isWhole ? 'studio.contentRules.judged.often.again' : 'studio.contentRules.judged.often.measure')}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {lines.length > 0 && mayMeasure && (running !== null
        ? <SecondaryButton onClick={measuring.stop} className={`${SMALL_BUTTON} self-start`} data-judged-stop="">{t('studio.contentRules.judged.often.stop')}</SecondaryButton>
        : open.length > 1 && <SecondaryButton onClick={() => measuring.start(open, false)} className={`${SMALL_BUTTON} self-start`} data-judged-start-all={open.length}>{t('studio.contentRules.judged.often.all', { count: open.length, number: formatNumber(open.length) })}</SecondaryButton>)}
    </Card>
  )
}
