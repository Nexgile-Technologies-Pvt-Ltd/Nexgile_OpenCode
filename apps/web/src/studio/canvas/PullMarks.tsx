/** What a person sees while they pull a step (`use-pull.ts`): a line at each place that takes it, and the step beside the pointer. */
import { createContext, forwardRef, useCallback, useContext, useSyncExternalStore, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { markOf, type HeldStep, type MarkLook, type PullStore } from './pull'

/** Null: nothing can be pulled here. */
export const PullContext = createContext<PullStore | null>(null)

const NEVER = () => () => {}
const NOTHING = () => null

/** The step that is held now. */
function useHeld(): HeldStep | null {
  const store = useContext(PullContext)
  return useSyncExternalStore(store?.subscribe ?? NEVER, store?.getHeld ?? NOTHING, NOTHING)
}

/** Its key alone, for who has nothing to do with the place that it is over. */
export function useHeldKey(): string | null {
  const store = useContext(PullContext)
  const keyNow = useCallback(() => store?.getHeld()?.key ?? null, [store])
  return useSyncExternalStore(store?.subscribe ?? NEVER, keyNow, keyNow)
}
/** The step that is held, and what is inside of it. */
export const isInHand = (held: string | null, key: string): boolean => held !== null && (key === held || key.startsWith(`${held}.`))

const LOOKS: Readonly<Record<Exclude<MarkLook, 'none'>, string>> = {
  waits: 'opacity-0',
  refuses: 'opacity-0',
  free: 'border-accent opacity-60',
  over: 'border-accent outline-4 outline-[color-mix(in_srgb,var(--accent-solid)_35%,transparent)]',
  refused: 'border-dashed border-destructive',
}

/** The line at a place. It is no control: with the keyboard and with a screen reader, "Move to…" says the same places. */
export function PullMark({ lane, after, className = '', style }: { lane: string; after: string | null; className?: string; style?: CSSProperties }) {
  const store = useContext(PullContext)
  const mark = markOf(lane, after)
  const lookNow = useCallback((): MarkLook => store?.lookOf(mark) ?? 'none', [store, mark])
  const look = useSyncExternalStore(store?.subscribe ?? NEVER, lookNow, lookNow)
  if (look === 'none') return null
  return <span aria-hidden="true" className={`pointer-events-none absolute z-10 rounded-full border-2 ${LOOKS[look]} ${className}`} style={style} data-pull-mark={mark} data-pull-look={look} />
}

/** Follows the pointer (`place` of `use-pull.ts`), and says where the step would stand, or why it cannot. */
export const HeldCard = forwardRef<HTMLDivElement>(function HeldCard(_, ref) {
  const { t } = useTranslation()
  const held = useHeld()
  if (!held) return null
  const { over } = held
  return (
    <div
      ref={ref} aria-hidden="true" data-held-step={held.key} data-held-over={over ? (over.problem === null ? 'free' : 'refused') : undefined}
      className="pointer-events-none fixed start-0 top-0 z-50 flex w-max max-w-72 flex-col gap-0.5 rounded-lg border border-[color:var(--border-control)] bg-raised px-3 py-2 shadow-dragging"
      style={{ left: 0 }}
    >
      <span dir="auto" className="line-clamp-2 text-label font-semibold wrap-anywhere">{held.title || t('studio.canvas.noTitle')}</span>
      <span dir="auto" className={`text-label-sm wrap-anywhere ${over?.problem ? 'text-destructive' : 'text-secondary'}`} data-held-words="">{over ? (over.problem ?? over.words) : t('studio.edit.pull.hint')}</span>
    </div>
  )
})
