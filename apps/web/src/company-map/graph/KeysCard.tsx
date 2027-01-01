/** What each key does in the graph (GRF-4): `?` and a button below the picture open it, and nobody has to know it by heart. */
import { type ReactNode, type Ref, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { isMac } from '@/lib/platform'

const KEY = 'inline-grid h-6 min-w-6 place-items-center rounded-md border border-[var(--border-control)] bg-background px-1.5 font-mono text-[0.6875rem] font-medium text-foreground'

export interface KeysCardProps {
  /** They may change something here. */
  mayChange: boolean
  /** They may say yes or no to a proposal here. */
  mayDecide: boolean
  /** Closes it. */
  end: ReactNode
  headingRef: Ref<HTMLHeadingElement>
}
interface Row { name: 'next' | 'nearest' | 'open' | 'link' | 'join' | 'menu' | 'decide' | 'undo' | 'move' | 'list' | 'zoom' | 'back' | 'this'; keys: readonly string[]; isBoth?: true }

export function KeysCard({ mayChange, mayDecide, end, headingRef }: KeysCardProps) {
  const { t } = useTranslation()
  const heading = useId()
  const arrows = t('companyMap.graph.keys.arrows')
  // what somebody needs for the whole way stands there, and the rest behind a press
  const first: Row[] = [
    { name: 'next', keys: [arrows] }, { name: 'open', keys: [t('companyMap.graph.keys.enter')] },
    ...(mayChange ? [{ name: 'link' as const, keys: ['L'] }, { name: 'join' as const, keys: ['J'] }, { name: 'menu' as const, keys: ['M'] }] : []),
    ...(mayDecide ? [{ name: 'decide' as const, keys: ['A', 'R'] }] : []),
    ...(mayChange ? [{ name: 'undo' as const, keys: [isMac ? '⌘' : t('companyMap.graph.keys.ctrl'), 'Z'], isBoth: true as const }] : []),
    { name: 'list', keys: ['T'] },
  ]
  const others: Row[] = [
    { name: 'nearest', keys: [t('companyMap.graph.keys.shift'), arrows], isBoth: true },
    ...(mayChange ? [{ name: 'move' as const, keys: [isMac ? '⌥' : 'Alt', arrows], isBoth: true as const }] : []),
    { name: 'zoom', keys: ['+', '−', '0'] }, { name: 'back', keys: ['Esc'] }, { name: 'this', keys: ['?'] },
  ]
  return (
    <section aria-labelledby={heading} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-map-keys="">
      <div className="flex min-w-0 items-center gap-2">
        <h2 id={heading} ref={headingRef} tabIndex={-1} className="flex-1 text-label-lg font-semibold outline-none">{t('companyMap.graph.keys.title')}</h2>
        {end}
      </div>
      <Keys rows={first} />
      <details>
        <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:py-3" data-more-keys="">{t('companyMap.graph.keys.more')}</summary>
        <div className="pt-3"><Keys rows={others} /></div>
      </details>
    </section>
  )
}
function Keys({ rows }: { rows: readonly Row[] }) {
  const { t } = useTranslation()
  return (
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-label-sm">
      {rows.map(({ name, keys, isBoth }) => (
        <div key={name} className="contents" data-key-of={name}>
          <dt className="flex max-w-36 flex-wrap items-center gap-1">
            {keys.map((key, i) => <span key={key} className="inline-flex items-center gap-1">{i > 0 && <span className="text-secondary">{isBoth ? '+' : '/'}</span>}<kbd className={KEY}>{key}</kbd></span>)}
          </dt>
          <dd className="min-w-0 wrap-anywhere">{t(`companyMap.graph.keys.${name}`)}</dd>
        </div>
      ))}
    </dl>
  )
}
