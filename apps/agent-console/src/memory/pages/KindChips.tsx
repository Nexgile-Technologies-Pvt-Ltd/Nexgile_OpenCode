/** How many entries there are of each kind, and with one press only those. What is chosen stands in the address. */
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { MayCome } from '../../ui/Page.tsx'
import type { Which } from '../from.ts'
import { kindText } from '../words.ts'

/** Asks for the entries of which nobody has said what they are. */
export const NO_KIND = '-'

export interface KindChipsProps {
  area: string
  /** From whom the page shows entries. */
  which: Which
  /** The kind that the page shows alone. Empty: all. */
  chosen: string
  /** While somebody searches, the page shows the best ones and not all, so numbers beside them would say something else. */
  isFinding: boolean
  pathOf(kind: string): string
}

export function KindChips({ area, which, chosen, isFinding, pathOf }: KindChipsProps) {
  const texts = useTexts()
  const { t, language } = texts
  const known = useAnswer('memory.kinds', { params: { area }, query: { ...which } })
  const { data } = known
  if (!data) return <MayCome known={known} />
  const chips = [
    { kind: '', name: t('memories.kinds.all'), count: data.all },
    ...data.kinds.filter(({ kind, entries }) => entries > 0 || kind === chosen).map(({ kind, entries, isOwn }) => ({ kind, name: isOwn ? t('memories.kinds.own', { kind: kindText(texts, kind) }) : kindText(texts, kind), count: entries })),
    ...(data.none > 0 || chosen === NO_KIND ? [{ kind: NO_KIND, name: t('memories.kinds.none'), count: data.none }] : []),
  ]
  // the address can name one that this area has never had
  if (chosen !== '' && !chips.some(({ kind }) => kind === chosen)) chips.push({ kind: chosen, name: kindText(texts, chosen), count: 0 })
  if (chips.length === 1 || (data.all === 0 && chosen === '')) return null
  return (
    <nav aria-label={t('memories.kinds')} className="mb-3">
      <ul className="flex flex-wrap gap-2">
        {chips.map(({ kind, name, count }) => (
          <li key={kind} className="min-w-0">
            <Link
              to={pathOf(kind)} aria-current={kind === chosen ? 'true' : undefined}
              className={`inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full border px-3 text-label pointer-coarse:min-h-11 ${kind === chosen ? 'border-accent bg-accent-tint font-semibold text-accent' : 'border-control bg-paper hover:bg-fill-hover'}`}
            >
              <span className="min-w-0 wrap-anywhere">{name}</span> {!isFinding && <span className="tabular-nums">{count.toLocaleString(language)}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
