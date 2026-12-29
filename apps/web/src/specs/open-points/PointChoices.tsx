/**
 * The answers to an open point about a rule, an oddity or an old handbook, each beside what happens when it is chosen.
 * None of them stands out: which one is right is the question.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { OpenPoint } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { isAheadOfCode, isOtherThanCode } from './RuleOfPoint'

export type PointChoiceName = 'code' | 'handbook' | 'expert' | 'keep' | 'fix' | 'unknown'

export interface PointChoice {
  opens: PointChoiceName
  label: string
  /** What happens then, in a sentence. */
  does: string
  /** What the sentence names. */
  values?: Record<string, string | number>
}

/** OLD-4: the point waits for the same decision as a difference of an old handbook. */
export const HANDBOOK_CHOICES: readonly PointChoice[] = [
  { opens: 'code', label: 'specs.oldSpecs.difference.decide.code', does: 'specs.oldSpecs.difference.decide.textCode', values: { count: 1 } },
  { opens: 'handbook', label: 'specs.oldSpecs.difference.decide.handbook', does: 'specs.oldSpecs.difference.decide.textHandbook', values: { count: 1 } },
  { opens: 'expert', label: 'specs.oldSpecs.difference.decide.expert', does: 'specs.oldSpecs.difference.decide.textExpert', values: { count: 1 } },
]

/** The bug of a point that nobody has closed yet; it is told what is right. */
export const openBugOf = (point: Pick<OpenPoint, 'fix'>): { key: string } | null =>
  point.fix?.bug && (point.fix.bug.status === 'unresolved' || point.fix.bug.status === 'planned') ? point.fix.bug : null

const FIX_DOES = {
  rule: { files: 'specs.openPoints.fixRule.intro', tells: 'specs.openPoints.fixRule.introBug', none: 'specs.openPoints.fixRule.introNoBugs' },
  ahead: { files: 'specs.openPoints.fixRule.introAhead', tells: 'specs.openPoints.fixRule.introAheadBug', none: 'specs.openPoints.fixRule.introAheadNoBugs' },
  other: { files: 'specs.openPoints.fixRule.introOther', tells: 'specs.openPoints.fixRule.introOtherBug', none: 'specs.openPoints.fixRule.introOtherNoBugs' },
  oddity: { files: 'specs.oddities.fix.intro', tells: 'specs.oddities.fix.introBug', none: 'specs.oddities.fix.introNoBugs' },
} as const

/** What "Fix the code" does with this point: files a bug, tells the one there is, or files none while bugs are turned off. */
export function fixDoes(point: Pick<OpenPoint, 'kind' | 'rule' | 'fix'>, bugsOn: boolean): Pick<PointChoice, 'does' | 'values'> {
  const bug = openBugOf(point)
  const of = FIX_DOES[point.kind === 'oddity' ? 'oddity' : isAheadOfCode(point.rule) ? 'ahead' : isOtherThanCode(point.rule) ? 'other' : 'rule']
  return bug ? { does: of.tells, values: { bug: bug.key } } : { does: bugsOn ? of.files : of.none }
}

/** What "Keep the rule" does: of a rule that the code does not do today, that they go on saying different things. */
export const keepDoes = (point: Pick<OpenPoint, 'kind' | 'rule'>): string => (point.kind === 'oddity' ? 'specs.oddities.keep.intro' : isOtherThanCode(point.rule) ? 'specs.openPoints.keep.introOther' : 'specs.openPoints.keep.intro')

/** RUL-4 and IMP-7: what the product does stays, or the code is to be changed. */
export function keepOrFix(point: Pick<OpenPoint, 'kind' | 'rule' | 'fix'>, bugsOn: boolean): PointChoice[] {
  const oddity = point.kind === 'oddity'
  return [
    { opens: 'keep', label: oddity ? 'specs.oddities.keep.submit' : 'specs.openPoints.keep.submit', does: keepDoes(point) },
    { opens: 'fix', label: 'specs.openPoints.fixRule.submit', ...fixDoes(point, bugsOn) },
  ]
}

export function PointChoices({ choices, busy, onChoose }: { choices: readonly PointChoice[]; busy: boolean; onChoose(choice: PointChoiceName): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="@container flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3 sm:p-4" data-point-choices={choices.length}>
      <p id={`${id}-title`} className="text-label font-semibold">{t('specs.openPoints.page.choices')}</p>
      {choices.map((c) => (
        <div key={c.opens} className="grid min-w-0 gap-x-4 gap-y-1 @lg:grid-cols-[11rem_minmax(0,1fr)] @lg:items-start">
          <SecondaryButton onClick={() => onChoose(c.opens)} disabled={busy} aria-describedby={`${id}-${c.opens}`} data-point-action={c.opens}>{t(c.label)}</SecondaryButton>
          <p id={`${id}-${c.opens}`} className="min-w-0 self-center text-label-sm text-foreground/70 wrap-anywhere" data-point-does={c.opens}>{t(c.does, c.values)}</p>
        </div>
      ))}
    </div>
  )
}
