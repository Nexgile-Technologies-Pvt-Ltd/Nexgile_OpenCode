/** UIK-3: an empty page that says what it is for and offers the ways on: one that is best for most people, and others beside it. */
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { PieceButton, usePiecePresses, type PieceAction } from './piece-actions'
import { PieceText, SENTENCE_LIMIT, TITLE_LIMIT } from './piece-text'

export type OtherWays = readonly [PieceAction] | readonly [PieceAction, PieceAction] | readonly [PieceAction, PieceAction, PieceAction]

export type EmptyWaysProps = {
  icon: LucideIcon
  heading: string
  /** The heading is the page's own (1), or one inside the page (2). */
  level?: 1 | 2
  sentence: string
  /** Who can do it, for a person who cannot. */
  note?: string | undefined
  others?: OtherWays
  /** Below all of them, for the few who need it. */
  after?: ReactNode
} & (
  | { main: PieceAction; children?: never }
  /** A field in the place of the main way, with a main button of its own. */
  | { main?: never; children: ReactNode }
)

export function EmptyWays({ icon: Icon, heading, level = 2, sentence, note, main, others = [] as unknown as OtherWays, after, children }: EmptyWaysProps) {
  const presses = usePiecePresses()
  const Heading = level === 1 ? 'h1' : 'h2'
  return (
    <div data-empty-ways="" className="mx-auto flex w-full min-w-0 max-w-xl flex-col items-center gap-3 px-4 py-8 text-center text-foreground wrap-anywhere sm:py-10">
      <span aria-hidden="true" className="grid size-13 shrink-0 place-items-center rounded-full border border-transparent bg-accent-tint text-accent">
        <Icon className="size-6" />
      </span>
      <Heading className="text-title text-balance"><PieceText limit={TITLE_LIMIT}>{heading}</PieceText></Heading>
      <p className="max-w-sm text-label text-pretty text-secondary"><PieceText limit={SENTENCE_LIMIT}>{sentence}</PieceText></p>
      {note && <p className="max-w-sm text-label-sm text-pretty text-secondary" data-empty-note="">{note}</p>}
      {children && <div className="w-full min-w-0 pt-1 text-start">{children}</div>}
      <div className="flex min-w-0 max-w-full flex-wrap justify-center gap-2 pt-1">
        {main && <PieceButton action={main} presses={presses} main size="usual" />}
        {others.map(way => <PieceButton key={way.label} action={way} presses={presses} size="usual" />)}
      </div>
      {after}
    </div>
  )
}
