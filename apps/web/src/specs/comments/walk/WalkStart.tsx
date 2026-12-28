/**
 * RVW-5: the way into the questions, at the lower end of the findings: "Go through all 7, one question at a time" and **Start**, or how many are
 * left and **Go on**. `isInList`: it stays in view at the lower end of a list that scrolls.
 */
import { useTranslation } from 'react-i18next'
import { PrimaryButton } from '../../../pages/page-parts'
import { FINDING_BUTTON } from '../NotAProblem'

export interface WalkStartProps {
  /** Questions that wait for the person. */
  left: number
  isUnderWay: boolean
  isBusy: boolean
  /** What went wrong at the last press: an i18n key. */
  problem?: string | null
  isInList?: boolean
  onStart(): void
}

export function WalkStart({ left, isUnderWay, isBusy, problem, isInList = false, onStart }: WalkStartProps) {
  const { t } = useTranslation()
  if (left === 0) return null
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-border bg-background p-2.5 ${isInList ? 'sticky bottom-0 z-local shadow-elev-2' : ''}`} data-walk-start="">
      <p className="min-w-0 flex-1 basis-40 text-label-sm">{t(isUnderWay ? 'specs.comments.walk.start.left' : 'specs.comments.walk.start.row', { count: left })}</p>
      <PrimaryButton className={`shrink-0 ${FINDING_BUTTON}`} disabled={isBusy} aria-busy={isBusy || undefined} onClick={onStart} data-walk-begin="">
        {t(isUnderWay ? 'specs.comments.walk.start.goOn' : 'specs.comments.walk.start.start')}
      </PrimaryButton>
      {problem && (
        <p role="alert" className="basis-full text-label-sm text-destructive">
          {t(problem)}
        </p>
      )}
    </div>
  )
}
