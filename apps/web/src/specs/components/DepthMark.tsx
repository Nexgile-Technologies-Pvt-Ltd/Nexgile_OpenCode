/** DPH-6: how complete a page is, beside its name in a tree: how many cases of its requirements have no answer, or that all of them have one. */
import { CircleCheck, ListChecks } from 'lucide-react'

/**
 * `words`: "6 cases without an answer", which the row says itself, so a screen reader does not hear them twice; `more`: "14 requirements,
 * 163 criteria", for who points at it. The number is drawn by the style and is no text, as at `SuggestionsMark`.
 */
export function DepthMark({ open, isComplete = false, words, more = '' }: { open: number; isComplete?: boolean; words: string; more?: string }) {
  const title = [words, more].filter(Boolean).join('. ')
  if (open > 0)
    return (
      <span aria-hidden="true" title={title} className="inline-flex shrink-0 items-center gap-0.5 text-caption tabular-nums text-info after:content-[attr(data-number)]" data-depth-mark={open} data-number={open > 99 ? '99+' : open}>
        <ListChecks className="size-3.5" />
      </span>
    )
  if (!isComplete) return null
  return (
    <span aria-hidden="true" title={title} className="inline-flex shrink-0 text-success" data-depth-mark="complete">
      <CircleCheck className="size-3.5" />
    </span>
  )
}
