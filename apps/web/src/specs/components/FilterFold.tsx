/**
 * The line above a list: what is chosen most stands in it (`children`), and the other filters are behind one button, which
 * says how many are set. Opened, they stand below the line; the list begins high up while they are folded.
 */
import { useId, useRef, type ReactNode } from 'react'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { formatNumber } from '../../format'
import { useKeptOpen } from '../../shell/kept-place'

interface FilterFoldProps {
  /** How many of the filters behind the button are set. */
  count: number
  /** Puts them all back; without it there is no button for it. */
  onClear?: () => void
  /** What stands in the line before the button. */
  children?: ReactNode
  /** What stands in the line after it. */
  after?: ReactNode
  /** The fields, one element each. */
  fields: ReactNode
}

export function FilterFold({ count, onClear, children, after, fields }: FilterFoldProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useKeptOpen('filters')
  const toggle = useRef<HTMLButtonElement>(null)
  // the button that puts them back goes with the last of them: the keyboard goes on at the one beside it
  const clear = () => {
    onClear?.()
    toggle.current?.focus()
  }
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {/* the search gives way before the line becomes two */}
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:[&>[data-line-search]]:w-auto sm:[&>[data-line-search]]:max-w-64 sm:[&>[data-line-search]]:flex-[1_1_10rem]">
        {children}
        <SecondaryButton ref={toggle} className="min-h-9 gap-2 !px-2.5 text-label-sm aria-expanded:border-accent/40 aria-expanded:bg-accent-tint" aria-controls={id} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} data-filters-open={count}>
          <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.search.filters.label')}
          {count > 0 && <span className="rounded-full bg-accent-tint px-1.5 font-semibold text-accent">{formatNumber(count)}</span>}
          <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 ${isOpen ? 'rotate-180' : ''}`} />
        </SecondaryButton>
        {onClear && count > 0 && <SecondaryButton className="min-h-9 !px-2.5 text-label-sm" onClick={clear} data-filters-clear="">{t('specs.feedback.filters.clear')}</SecondaryButton>}
        {after}
      </div>
      <div id={id} hidden={!isOpen} role="group" aria-label={t('specs.search.filters.label')} className="grid min-w-0 gap-3 rounded-xl border border-border bg-raised p-3 [&_select]:h-9 [&_select]:min-w-0 [&_select]:max-w-full" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr))' }} data-filter-fields="">
        {fields}
      </div>
    </div>
  )
}
