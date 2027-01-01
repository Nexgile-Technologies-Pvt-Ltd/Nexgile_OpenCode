/** The keys of the graph (GRF-4), for whoever goes through it without a mouse: what each does with the entry that has the focus. */
import { type ReactNode, type Ref, useId } from 'react'
import { useTranslation } from 'react-i18next'

const KEY = 'inline-flex min-h-6 min-w-20 items-center justify-center rounded-full border border-border bg-raised px-2 font-mono text-mono-ui whitespace-nowrap'

export function KeysCard({ mayWrite, mayDecide, mayMove, end, headingRef }: {
  mayWrite: boolean
  /** They may approve, and something waits. */
  mayDecide: boolean
  /** All of the map is there, so a box can be moved for everybody. */
  mayMove: boolean
  /** At the end of its head: what closes it. */
  end: ReactNode
  headingRef: Ref<HTMLHeadingElement>
}) {
  const { t } = useTranslation()
  const title = useId()
  const plus = (keys: string): string => t('companyMap.graph.keys.withCtrl', { keys })
  const rows: Array<readonly [string, string] | false> = [
    [t('companyMap.graph.keys.arrows'), 'companyMap.graph.keys.go'], [t('companyMap.graph.keys.page'), 'companyMap.graph.keys.all'], ['Enter', 'companyMap.graph.keys.open'],
    mayWrite && ['L', 'companyMap.graph.keys.link'], mayWrite && ['J', 'companyMap.graph.keys.join'], mayDecide && ['A / R', 'companyMap.graph.keys.decide'],
    mayWrite && ['M', 'companyMap.graph.keys.menu'], mayWrite && [plus('Z'), 'companyMap.graph.keys.undo'], ['T', 'companyMap.graph.keys.list'],
    mayMove && [t('companyMap.graph.keys.withAlt'), 'companyMap.graph.keys.move'], ['+ / − / 0', 'companyMap.graph.keys.near'], ['Esc', 'companyMap.graph.keys.close'],
  ]
  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-raised p-3.5" data-map-keys="">
      <div className="flex min-w-0 items-start justify-between gap-2"><h2 id={title} ref={headingRef} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('companyMap.graph.keys.title')}</h2>{end}</div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-label-sm">
        {rows.map((row) => row && <div key={row[0]} className="contents" data-key={row[1].slice('companyMap.graph.keys.'.length)}><dt><kbd className={KEY}>{row[0]}</kbd></dt><dd className="min-w-0 wrap-anywhere">{t(row[1])}</dd></div>)}
      </dl>
      <p className="text-caption text-secondary">{t('companyMap.graph.keys.about')}</p>
    </section>
  )
}
