/** How many changes of a document wait for somebody to accept or reject them, beside its name in a tree. */
import { PencilLine } from 'lucide-react'

/**
 * `words`: "3 suggestions to accept or reject". The row says them itself, so a screen reader does not hear them twice. The number is drawn
 * by the style and is no text: the number of what is open can stand right beside it, and "2 1" is no part of what the row says.
 */
export function SuggestionsMark({ count, words }: { count: number; words: string }) {
  if (!(count > 0)) return null
  return (
    <span aria-hidden="true" title={words} className="inline-flex shrink-0 items-center gap-0.5 text-caption tabular-nums text-info after:content-[attr(data-number)]" data-suggestions-mark={count} data-number={count > 99 ? '99+' : count}>
      <PencilLine className="size-3.5" />
    </span>
  )
}
