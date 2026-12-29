/** One card for each database that this Runtime can read, with the ways to sign in there. The form of the chosen one stands below. */
import { type ReactNode, useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Card } from '../cards.ts'

/** The colours take turns, so that a name is found again by more than its first letter. They mean nothing. */
const COLORS = ['bg-accent-tint text-accent', 'bg-info-tint text-info', 'bg-kind-differs-tint text-kind-differs']

export interface CardsProps {
  cards: readonly Card[]
  /** The names that the Runtime gives them. */
  titles: ReadonlyMap<string, string>
  /** One of the systems of a card. Null: nobody has chosen yet. */
  chosen: string | null
  onChoose(system: string): void
  /** The question that they answer, when they are no databases. */
  label?: string
  /** Beside the name. Usually its first letter. */
  mark?(system: string): ReactNode
}

export function Cards({ cards, titles, chosen, onChoose, label, mark }: CardsProps) {
  const { t } = useTexts()
  const name = useId()
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label ?? t('database.which')}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3">
        {cards.map(({ systems, title, ways }, at) => {
          const [first] = systems
          const words = title ? t(title) : visible(titles.get(first) ?? first)
          const isChosen = chosen !== null && systems.includes(chosen)
          return (
            <label key={first} className={`relative flex min-h-11 flex-col gap-1 rounded-xl border bg-paper px-4 py-3 hover:bg-fill-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${isChosen ? 'border-accent ring-1 ring-accent' : 'border-subtle'}`}>
              <input type="radio" name={name} value={first} checked={isChosen} onChange={() => onChoose(first)} className="absolute inset-0 cursor-pointer appearance-none rounded-xl outline-none" />
              <span className="flex items-center gap-3">
                {mark?.(first) ?? (
                  <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-lg text-label-lg font-semibold ${COLORS[at % COLORS.length]}`}>
                    {[...words][0]?.toUpperCase()}
                  </span>
                )}
                <span className="min-w-0 font-semibold break-words">{words}</span>
              </span>
              {ways && <span className="text-label break-words text-secondary">{t(ways)}</span>}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
