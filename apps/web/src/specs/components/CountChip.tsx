/** UIK-3: how many things wait at a place of the menu or the tree. Nothing waits: nothing is shown. */
export function CountChip({ count, words, tone = 'quiet' }: {
  count: number
  /** What the number counts, for a screen reader, with the whole number: "3 open flags". */
  words: string
  /** `waiting`: something is wrong or waits for a person. `quiet`: how many there are. */
  tone?: 'quiet' | 'waiting'
}) {
  if (!(count > 0)) return null
  return (
    <span data-count={count} data-tone={tone} className={`inline-flex min-w-5 shrink-0 items-center justify-center rounded-full border border-transparent px-1.5 text-caption tabular-nums ${tone === 'waiting' ? 'bg-info-tint text-info' : 'bg-foreground/[0.06] text-secondary'}`}>
      <span aria-hidden="true" title={words}>{count > 99 ? '99+' : count}</span>
      <span className="sr-only"> {words}</span>
    </span>
  )
}
