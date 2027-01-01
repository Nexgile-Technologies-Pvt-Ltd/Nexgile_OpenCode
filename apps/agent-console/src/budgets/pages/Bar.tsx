/** How much of a budget is used, as a line. The words beside it say the same, so a screen reader leaves it out. */
import { barOf, levelOf, type Part } from '../bar.ts'

const COLOURS = { free: 'bg-accent-solid', near: 'bg-info-solid', full: 'bg-destructive-solid' } as const

export function Bar({ part }: { part: Pick<Part, 'used' | 'held' | 'limit' | 'isFull'> | null }) {
  const { used, held } = part === null ? { used: 0, held: 0 } : barOf(part)
  return (
    <div aria-hidden className="flex h-2 w-full overflow-hidden rounded-full bg-fill-selected forced-colors:border">
      {part !== null && <div className={`h-full ${COLOURS[levelOf(part)]}`} style={{ width: `${used}%` }} />}
      {/* what runs at work may still use, and may give back */}
      <div className="h-full bg-foreground/30 forced-colors:bg-[GrayText]" style={{ width: `${held}%` }} />
    </div>
  )
}
