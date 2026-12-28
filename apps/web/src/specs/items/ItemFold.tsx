/**
 * The sections of a work item on the new screens (WRK-2): their headings, and those under the talk that are folded, with how many
 * things they hold. Where the item stands says how deep its headings are: on its page, or in a sheet that has a title of its own.
 */
import { createContext, useContext, useId, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKept } from './item-memory'

export type ItemHeadingLevel = 1 | 3
/** The level of the item's title; its sections are one deeper. */
export const ItemHeadingContext = createContext<ItemHeadingLevel>(1)

export function useSectionHeading(): 'h2' | 'h4' {
  return useContext(ItemHeadingContext) === 1 ? 'h2' : 'h4'
}

export function SectionHeading({ id, children }: { id: string; children: ReactNode }) {
  const Heading = useSectionHeading()
  return <Heading id={id} className="text-label font-semibold">{children}</Heading>
}

const isNoLoss = () => false

/** One section could not be read: it says so, and the rest of the item stands. */
export function FoldFailed({ problem, onRetry }: { problem: string; onRetry(): void }) {
  const { t } = useTranslation()
  return (
    <p role="alert" className="flex flex-wrap items-center gap-2 text-label-sm text-destructive" data-item-fold-failed="">
      {problem}
      <SecondaryButton className="h-7 !px-2 text-label-sm" onClick={onRetry}>{t('specs.workItems.context.retry')}</SecondaryButton>
    </p>
  )
}

/** `isOpen`: something in it has to be seen, so it stands open whatever the person chose before, until they fold it (a word says what; for another word it opens again). Folded or not, it is the same when the person comes back to the item. */
export function ItemFold({ name, title, count, isOpen = false, children }: { name: string; title: string; count: number | null; isOpen?: boolean | string; children: ReactNode }) {
  const id = useId()
  const Heading = useSectionHeading()
  const [chosen, choose] = useKept(`fold:${name}`, false, isNoLoss)
  const [foldedAt, setFoldedAt] = useState<boolean | string>(false)
  if (!isOpen && foldedAt) setFoldedAt(false)
  const open = isOpen ? foldedAt !== isOpen : chosen
  return (
    <section aria-labelledby={`${id}-h`} className="item-fold" data-item-fold={name} data-open={open ? '' : undefined}>
      <Heading id={`${id}-h`} className="text-label font-semibold">
        <button type="button" onClick={() => { setFoldedAt(open && isOpen); choose(!open) }} aria-expanded={open} aria-controls={id}>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span>{title}</span>
          {count !== null && <span className="item-fold-count" data-item-fold-count={count}>{formatNumber(count)}</span>}
        </button>
      </Heading>
      <div id={id} hidden={!open} className="flex min-w-0 flex-col gap-3 ps-6 pt-1 pb-2">{children}</div>
    </section>
  )
}
