/**
 * DFT-6: the bar under the list: how many are chosen, and the one answer for all of them (docs/specs/drift-checks.md, "One answer for
 * several"). It looks like the bar that reviews the suggestions afterwards (LIV-5).
 *
 * "Bring them up to date" is one press, because nothing counts before a person accepted it. Items are there at once and other people see
 * them, so that answer asks once. Requirements are counted apart: they are never changed together with designs.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, X } from 'lucide-react'
import type { DifferenceLine, DifferenceOverview } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { OrConnectAi } from '../agent/missing-ai'
import { usd } from '../recovery/model'
import type { SpecsProblem } from '../specs-errors'
import '../suggestions/review-dock.css'
import type { Choice } from './list-model'

type Answer = 'text_wrong' | 'code_wrong'
type T = (key: string, values?: Record<string, unknown>) => string

/** On a narrow screen a thumb presses it, also where the browser speaks of a mouse. */
const BUTTON = 'review-dock-button max-sm:!min-h-11 max-sm:!min-w-11'

export interface ChoiceBarProps {
  choice: Choice
  may: DifferenceOverview['may']
  /** So many one answer takes. */
  most: number
  costPerDesign: number
  doing: Answer | null
  problem: SpecsProblem | null
  onDecide(answer: Answer, lines: readonly DifferenceLine[]): Promise<void>
  onOneByOne(lines: readonly DifferenceLine[]): void
  onNone(): void
  onCloseProblem(): void
}

/** "13 designs and 2 requirements chosen". */
export function chosenWords({ designs, requirements }: Pick<Choice, 'designs' | 'requirements'>, t: T): string {
  if (designs.length === 0 && requirements.length === 0) return t('specs.differences.list.chosen.none')
  const [ofDesigns, ofRequirements] = [t('specs.differences.list.chosen.designs', { count: designs.length, n: formatNumber(designs.length) }), t('specs.differences.list.chosen.requirements', { count: requirements.length, n: formatNumber(requirements.length) })]
  if (requirements.length === 0 || designs.length === 0) return t('specs.differences.list.chosen.one', { what: designs.length > 0 ? ofDesigns : ofRequirements })
  return t('specs.differences.list.chosen.both', { designs: ofDesigns, requirements: ofRequirements })
}

/** What "Make items" does. The items are for the code: where a second document says something else, the agent suggests its change. */
export function itemsWords(all: Choice['all'], t: T): string {
  const says = t('specs.differences.list.items.says', { count: all.length, n: formatNumber(all.length) })
  return all.some((d) => d.sides.filter((s) => s.kind !== 'code').length > 1) ? `${says} ${t('specs.differences.list.items.others')}` : says
}

export function ChoiceBar({ choice, may, most, costPerDesign, doing, problem, onDecide, onOneByOne, onNone, onCloseProblem }: ChoiceBarProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isAsking, setAsking] = useState(false)
  const { all, designs, requirements, isTooMany } = choice
  const words = chosenWords(choice, t)
  const isMixed = designs.length > 0 && requirements.length > 0
  const isLocked = doing !== null || isTooMany
  const press = (action: () => void) => () => {
    if (!isLocked) action()
  }
  const button = { type: 'button' as const, className: BUTTON, 'aria-disabled': isLocked, 'aria-describedby': `${id}-words` }
  const n = (count: number) => ({ count, n: formatNumber(count) })
  return (
    <>
      {/* always there, so that a screen reader says each change of the number */}
      <p role="status" className="sr-only" data-choice-said="">{words}</p>
      {(all.length > 0 || problem) && (
        <div className="review-dock-area" data-choice-area="">
          <div className="review-dock dark" role="group" aria-label={t('specs.differences.list.bar')} data-choice-bar="" data-designs={designs.length} data-requirements={requirements.length}>
            {problem && (
              <div className="review-dock-line" role="alert" data-tone="bad" data-choice-problem={problem.key}>
                <OrConnectAi problem={problem}><span>{t(problem.key, problem.values)}</span></OrConnectAi>
                <button type="button" className={BUTTON} data-look="icon" onClick={onCloseProblem} aria-label={t('specs.differences.list.closeProblem')} title={t('specs.differences.list.closeProblem')}><X aria-hidden="true" /></button>
              </div>
            )}
            {all.length > 0 && (
              <>
                {isTooMany && <p className="review-dock-line" data-choice-too-many=""><span>{t('specs.differences.list.tooMany', { most: formatNumber(most) })}</span></p>}
                {isMixed && <p className="review-dock-line" data-choice-apart=""><span>{t('specs.differences.list.apart', n(requirements.length))}</span></p>}
                <div className="review-dock-row">
                  <span id={`${id}-words`} className="review-dock-words font-semibold" data-choice-words="">{words}</span>
                  {designs.length > 0 && may.changeDesigns && (
                    <button {...button} data-look="main" aria-busy={doing === 'text_wrong' || undefined} onClick={press(() => void onDecide('text_wrong', designs))} data-choice-act="designs">
                      {doing === 'text_wrong' && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
                      {isMixed ? t('specs.differences.list.act.designsOf', n(designs.length)) : t('specs.differences.list.act.designs', n(designs.length))}
                    </button>
                  )}
                  {may.makeItems && (
                    <button {...button} data-look={designs.length > 0 && may.changeDesigns ? undefined : 'main'} aria-busy={doing === 'code_wrong' || undefined} onClick={press(() => setAsking(true))} data-choice-act="items">
                      {doing === 'code_wrong' && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
                      {isMixed ? t('specs.differences.list.act.itemsAll', n(all.length)) : t(designs.length > 0 && may.changeDesigns ? 'specs.differences.list.act.itemsInstead' : 'specs.differences.list.act.items', n(all.length))}
                    </button>
                  )}
                  {requirements.length > 0 && (
                    <button {...button} aria-disabled={doing !== null} onClick={() => doing === null && onOneByOne(requirements)} data-choice-act="one-by-one">
                      {t(isMixed ? 'specs.differences.list.act.oneByOneOf' : 'specs.differences.list.act.oneByOne', n(requirements.length))}
                    </button>
                  )}
                  {designs.length > 0 && may.changeDesigns && (
                    <span className="min-w-0 flex-1 text-secondary wrap-anywhere" data-choice-cost={costPerDesign * designs.length}>
                      {t('specs.differences.list.youRead')}{costPerDesign > 0 && <> {t('specs.differences.list.about', { cost: usd(Math.max(0.01, costPerDesign * designs.length)) })}</>}
                    </span>
                  )}
                  <span className="review-dock-end">
                    <button type="button" className={BUTTON} data-look="icon" aria-disabled={doing !== null} onClick={() => doing === null && onNone()} aria-label={t('specs.differences.list.chooseNone')} title={t('specs.differences.list.chooseNone')} data-choice-none=""><X aria-hidden="true" /></button>
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {isAsking && all.length > 0 && (
        <ConfirmDialog
          name="difference-items"
          title={t('specs.differences.list.items.title', n(all.length))}
          description={itemsWords(all, t)}
          confirmLabel={t('specs.differences.list.items.yes', n(all.length))}
          busyLabel={t('specs.differences.list.items.busy')}
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            await onDecide('code_wrong', all)
            setAsking(false)
          }}
        />
      )}
    </>
  )
}
