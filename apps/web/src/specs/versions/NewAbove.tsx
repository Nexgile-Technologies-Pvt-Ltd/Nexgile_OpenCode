/**
 * What came while somebody reads a list of what happened does not push their lines down: the first day says how many lines are new, and they
 * come with a press. For **Everything** (`EverythingDone.tsx`) and for **Document versions** (`ProjectHistoryPage.tsx`).
 */
import { useTranslation } from 'react-i18next'
import { ArrowUp } from 'lucide-react'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'

interface NewAboveProps {
  count: number
  /** False when there may be more than these. */
  isAll: boolean
  /** The button goes with them: afterwards the keyboard stands above the first one. */
  onShow(): void
}

/** In the head of the first day. */
export function NewAbove({ count, isAll, onShow }: NewAboveProps) {
  const { t } = useTranslation()
  if (count === 0) return null
  const number = `${formatNumber(count)}${isAll ? '' : '+'}`
  return (
    // taller than the line, and takes no more room than it: nothing below moves when it comes. For a finger it fills the head, so without an edge
    <SecondaryButton
      className="-my-2 h-7 shrink-0 gap-1 px-2 text-label-sm pointer-coarse:-my-3.5 pointer-coarse:min-h-11 pointer-coarse:border-transparent pointer-coarse:bg-transparent pointer-coarse:text-accent"
      aria-label={t('specs.versions.done.showNew', { count, number })}
      onClick={onShow}
      data-history-new={count}
    >
      <ArrowUp aria-hidden="true" className="size-3.5 shrink-0" />
      {t('specs.versions.done.new', { count, number })}
    </SecondaryButton>
  )
}

/** Always there, so that a screen reader hears what is said in it. */
export function NewAboveSaid({ count }: { count: number }) {
  const { t } = useTranslation()
  return <p role="status" className="sr-only">{count > 0 && t('specs.versions.done.hasNew')}</p>
}
