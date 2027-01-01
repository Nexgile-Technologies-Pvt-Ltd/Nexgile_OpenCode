/**
 * The way from one box to another one (GRF-5). Somebody begins at the entry that is open and presses the other end; both stand in the address. The steps are
 * said in words beside the picture, which shows them too, and each one leads to what it names.
 */
import { useId, useMemo, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Route, X } from 'lucide-react'
import { FIRST_KINDS, type Folded, type Graph, type GraphBox, type GraphEntry, GRAPH_KINDS, graphKey, type GraphKind, type Way, wayBetween, wayIn } from '@nexgile/agent-ontology/graph'
import { SecondaryButton } from '../../pages/page-parts'
import type { Wanted } from './address'
import { Sentence } from './Beside'
import { PickBanner } from './PickBanner'
import { EVERYTHING } from './ShowCard'
import { nameOf } from './words'

/** `gone`: one of the two is not in the map, or this person does not see it. `same`: both stand in one box. `isHidden`: what is shown leaves a part of it out. */
export type WayFound = { is: 'gone' | 'none' } | { is: 'same'; box: GraphBox } | { is: 'there'; way: Way; isHidden: boolean }

const boxOf = ({ boxes }: Graph, key: string): GraphBox | undefined => boxes.find((box) => box.key === key || box.parts.some((part) => graphKey(part) === key))
/** First in what is shown, so that the picture can show it. Only when there is none, in everything that the person sees. */
export function findWay(shown: Graph, everything: Graph, { from, to }: NonNullable<Wanted['way']>): WayFound {
  const [start, end] = [boxOf(everything, from), boxOf(everything, to)]
  if (!start || !end) return { is: 'gone' }
  if (start === end) return { is: 'same', box: start }
  const over = (graph: Graph): Way | null => { const [a, b] = [boxOf(graph, from), boxOf(graph, to)]; return a && b ? wayBetween(graph, a.key, b.key) : null }
  const way = over(shown)
  if (way) return { is: 'there', way, isHidden: false }
  const hidden = over(everything)
  return hidden ? { is: 'there', way: hidden, isHidden: true } : { is: 'none' }
}

export interface WayUse {
  /** The boxes and lines of the way, as the picture has them. */
  lit: ReadonlySet<string>
  /** Changes when the picture has to show another way. */
  name: string | null
  /** Somebody looks for the other end from here. */
  ask(from: string): void
  isAsking: boolean
  /** Whether what they pressed was for this. */
  pick(key: string): boolean
  /** Whether there was something to stop. */
  stop(): boolean
  close(): void
  banner: ReactNode
  card: ReactNode
}
export interface WayProps {
  wanted: Wanted
  entries: readonly GraphEntry[]
  /** What is shown, and everything that the person sees. */
  graph: Graph
  everything: Graph
  folded: Folded
  hrefOf(key: string): string
  change(to: Partial<Wanted>, isStep?: boolean): void
  /** Both ends are known. */
  onFound(): void
  /** Somebody goes on to what a step names. */
  onFollow(): void
  onClose(): void
  headingRef: Ref<HTMLHeadingElement>
}
const NOTHING_LIT: ReadonlySet<string> = new Set()

export function useWay({ wanted, entries, graph, everything, folded, hrefOf, change, onFound, onFollow, onClose, headingRef }: WayProps): WayUse {
  const { t } = useTranslation()
  const [asked, setAsking] = useState<{ from: string; isNoEnd: boolean } | null>(null)
  const { way: ends } = wanted
  const [from, to] = [ends?.from, ends?.to]
  const found = useMemo(() => (from === undefined || to === undefined ? null : findWay(graph, everything, { from, to })), [graph, everything, from, to])
  const isLit = found?.is === 'there' && !found.isHidden
  const lit = useMemo(() => (isLit ? wayIn(folded, found.way) : NOTHING_LIT), [isLit, folded, found])
  // what somebody began at may be gone meanwhile
  const asking = asked && entries.some((entry) => graphKey(entry) === asked.from) ? asked : null
  const titleOf = (key: string): string => { const one = entries.find((entry) => graphKey(entry) === key); return one ? nameOf(one) : '…' }
  return {
    lit, name: isLit ? `${from} ${to}` : null,
    ask: (key) => setAsking({ from: key, isNoEnd: false }),
    isAsking: asking !== null,
    pick: (key) => {
      if (!asking) return false
      if (key === asking.from || key.startsWith('link/') || !entries.some((entry) => graphKey(entry) === key)) setAsking({ ...asking, isNoEnd: true })
      else {
        setAsking(null)
        onFound()
        change({ way: { from: asking.from, to: key }, entry: null, words: '' }, true)
      }
      return true
    },
    stop: () => { setAsking(null); return asking !== null },
    close: onClose,
    banner: asking && <PickBanner is="way" text={t('companyMap.graph.way.ask', { title: titleOf(asking.from) })} problem={asking.isNoEnd && t('companyMap.graph.way.notThis')} onStop={() => setAsking(null)} />,
    card: ends && found && (
      <WayCard
        found={found} title={found.is === 'gone' ? null : t('companyMap.graph.way.title', { from: titleOf(ends.from), to: titleOf(ends.to) })} open={wanted.entry} hrefOf={hrefOf} onFollow={onFollow} onClose={onClose} headingRef={headingRef}
        onShow={(kinds) => change({ ...EVERYTHING, kinds })}
      />
    ),
  }
}

interface WayCardProps extends Pick<WayProps, 'hrefOf' | 'onFollow' | 'onClose' | 'headingRef'> {
  found: WayFound
  title: string | null
  /** The entry that is open stands there as text. */
  open: string | null
  /** Takes the filters away that hide a part of it. */
  onShow(kinds: readonly GraphKind[]): void
}
function WayCard({ found, title, open, hrefOf, onFollow, onClose, headingRef, onShow }: WayCardProps) {
  const { t } = useTranslation()
  const heading = useId()
  const steps = found.is === 'there' ? found.way.lines.length : 0
  const end = ({ key, entry, state }: GraphBox) => ({ key, title: nameOf(entry), state })
  return (
    <section aria-labelledby={heading} onClick={({ target }) => target instanceof Element && target.closest('[data-goes-to]') && onFollow()} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-map-way={found.is}>
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="mb-1 flex items-center gap-1 text-label-sm font-medium text-secondary"><Route aria-hidden="true" className="size-4 shrink-0" />{t('companyMap.graph.way.label')}{steps > 0 && `, ${t('companyMap.graph.way.steps', { count: steps })}`}</p>
          <h2 id={heading} ref={headingRef} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{title ?? t('companyMap.graph.way.gone')}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label={t('companyMap.graph.way.close')} className="-me-1.5 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-close-way="">
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      {found.is === 'none' && <p className="text-label-sm text-secondary">{t('companyMap.graph.way.none')}</p>}
      {found.is === 'same' && <p className="text-label-sm text-secondary wrap-anywhere">{t('companyMap.graph.way.same', { title: nameOf(found.box.entry) })}</p>}
      {found.is === 'there' && found.isHidden && (
        <div className="flex min-w-0 flex-col items-start gap-2 rounded-lg bg-sunken p-3 text-label-sm" data-way-hidden="">
          <p>{t('companyMap.graph.way.hidden')}</p>
          <SecondaryButton onClick={() => onShow(GRAPH_KINDS.filter((kind) => FIRST_KINDS.includes(kind) || found.way.boxes.some((box) => box.kind === kind)))}>{t('companyMap.graph.beside.showIt')}</SecondaryButton>
        </div>
      )}
      {found.is === 'there' && (
        <ol className="flex min-w-0 list-decimal flex-col gap-1.5 ps-5 text-label-sm pointer-coarse:leading-8 marker:text-secondary marker:tabular-nums" data-way-steps={steps}>
          {found.way.lines.map((line, i) => {
            const ends = [found.way.boxes[i]!, found.way.boxes[i + 1]!]
            return <li key={line.key} className="min-w-0 ps-0.5"><Sentence line={line} from={end(ends.find(({ key }) => key === line.from)!)} to={end(ends.find(({ key }) => key === line.to)!)} at={open} hrefOf={hrefOf} /></li>
          })}
        </ol>
      )}
    </section>
  )
}
