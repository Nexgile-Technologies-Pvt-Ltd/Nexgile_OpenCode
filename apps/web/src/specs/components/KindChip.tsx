/** UIK-3: what kind of problem a finding is. Each kind has its own word, symbol and colour, so that it is told apart without the colour. */
import { CircleQuestionMark, Copy, EqualNot, OctagonX, SquareDashed, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/** The heaviest first, as a list of findings is sorted. */
export const FINDING_KINDS = ['contradicts', 'missing', 'unclear', 'twice', 'differs'] as const
export type FindingKind = (typeof FINDING_KINDS)[number]

/** The colours of a kind: `box` for a chip or a card, `line` for a whole line of a text. */
export const KIND_LOOK: Record<FindingKind, { icon: LucideIcon; box: string; line: string; word: string; count: string }> = {
  contradicts: { icon: OctagonX, box: 'bg-destructive-tint text-destructive', line: 'bg-destructive-tint', word: 'specs.pieces.kind.contradicts', count: 'specs.pieces.kindCount.contradicts' },
  missing: { icon: SquareDashed, box: 'bg-info-tint text-info', line: 'bg-info-tint', word: 'specs.pieces.kind.missing', count: 'specs.pieces.kindCount.missing' },
  unclear: { icon: CircleQuestionMark, box: 'bg-kind-unclear-tint text-kind-unclear', line: 'bg-kind-unclear-tint', word: 'specs.pieces.kind.unclear', count: 'specs.pieces.kindCount.unclear' },
  twice: { icon: Copy, box: 'bg-foreground/[0.06] text-secondary', line: 'bg-foreground/[0.04]', word: 'specs.pieces.kind.twice', count: 'specs.pieces.kindCount.twice' },
  differs: { icon: EqualNot, box: 'bg-kind-differs-tint text-kind-differs', line: 'bg-kind-differs-tint', word: 'specs.pieces.kind.differs', count: 'specs.pieces.kindCount.differs' },
}

/** "Contradicts", or with a number "2 contradict". None of a kind shows nothing. */
export function KindChip({ kind, count }: { kind: FindingKind; count?: number }) {
  const { t } = useTranslation()
  const { icon: Icon, box, word, count: counted } = KIND_LOOK[kind]
  if (count !== undefined && !(count > 0)) return null
  return (
    // The clear border is the chip's edge in a contrast theme of the system, which draws no background
    <span data-kind={kind} className={`inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1.5 py-0.5 text-label-sm font-medium ${box}`}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {count === undefined ? t(word) : t(counted, { count })}
    </span>
  )
}
