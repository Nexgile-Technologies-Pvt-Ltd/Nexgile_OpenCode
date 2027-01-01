/** The same as the picture, as a list (GRF-1): made of the same graph, so that neither has anything that the other does not have. */
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { entriesIn, findIn, type Folded, type Graph, type GraphBox, type GraphEntry, graphKey, type GraphLine, type GroupBy } from '@nexgile/agent-ontology/graph'
import { collator, formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { SecondaryButton } from '../../pages/page-parts'
import { Sentence, State } from './Beside'
import type { MoreFound } from './use-more-found'
import { among, groupWord, type Joined, joinedIn, joinedWords, KIND_ICON, kindWord, nameOf, type Names, sourceWord } from './words'

export interface MapListProps {
  graph: Graph
  folded: Folded
  by: GroupBy | null
  words: string
  more: MoreFound
  /** All entries that the person may see. */
  all: number
  chosen: string | null
  /** The one to which the keyboard goes from the picture: it is there too, however far below. */
  near: string | null
  names: Names | undefined
  /** What the picture shows beside its box: who else has it open, and that it is on the way. */
  signsOf(key: string): string[]
  hrefOf(key: string): string
  onGroup(key: string): void
  /** An entry is opened with a key: then whoever pressed it goes on to it. */
  onByKeys(): void
  nothing: ReactNode
  /** The field and the buttons stand above it, and do not lie over it. */
  isBare?: boolean
  /** The page has little height and scrolls, so the list is as long as it is. */
  isInScrollingPage?: boolean
}
/** So many rows at once: a browser shows them in a moment, and nobody reads more without looking for something. */
const PAGE = 200

/** One press of an arrow key is one row, as in the picture it is one box. What a row leads to besides stays with Tab. */
const STOPS = '[data-list-row] > div > a, [data-list-group], [data-list-more]'
const STEPS: Readonly<Record<string, (at: number, last: number) => number>> = { ArrowDown: (at, last) => Math.min(at + 1, last), ArrowUp: (at) => Math.max(at - 1, 0), Home: () => 0, End: (_, last) => last }
function onKey(event: KeyboardEvent<HTMLElement>): void {
  const step = STEPS[event.key]
  if (!step || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)]
  const row = (event.target as HTMLElement).closest('[data-list-row]')
  const at = stops.findIndex((stop) => stop === event.target || (row !== null && row.contains(stop)))
  if (at < 0) return
  event.preventDefault()
  stops[step(at, stops.length - 1)]?.focus()
}
/** Firefox counts Enter on a link as one press of the mouse, but it has no place on the screen. */
export const isByKey = ({ detail, clientX, clientY }: Pick<MouseEvent, 'detail' | 'clientX' | 'clientY'>): boolean => detail === 0 || (clientX === 0 && clientY === 0)

interface Row {
  key: string
  entry: GraphEntry
  /** Of a link: what it joins. */
  line?: GraphLine
  /** Of a part: it stands below its thing. */
  isPart?: true
  sources: readonly string[]
  /** What it speaks about. */
  about: readonly GraphLine[]
}

export function MapList({ graph, folded, by, words, more, all, chosen, near, names, signsOf, hrefOf, onGroup, onByKeys, nothing, isBare = false, isInScrollingPage = false }: MapListProps) {
  const { t } = useTranslation()
  const [most, setMost] = useState(PAGE)
  const boxes = useMemo(() => new Map(graph.boxes.map((box) => [box.key, box])), [graph])
  const joined = useMemo(() => joinedIn(graph), [graph])
  const fits = useMemo(() => (words.trim() === '' ? null : new Set(findIn(graph, words, more.keys).map(({ entry }) => graphKey(entry)))), [graph, words, more.keys])
  const rows = useMemo(() => {
    const { compare } = collator(undefined, { numeric: true, sensitivity: 'base' })
    const about = Map.groupBy(graph.lines.filter(({ entry }) => !entry), ({ from }) => from)
    const byName = (a: GraphBox, b: GraphBox): number => compare(nameOf(a.entry), nameOf(b.entry))
    const ofBox = (box: GraphBox): Row[] => [
      { key: box.key, entry: box.entry, sources: box.sources, about: about.get(box.key) ?? [] },
      ...box.parts.map((entry): Row => ({ key: graphKey(entry), entry, sources: entry.sources, isPart: true, about: [] })),
    ]
    const ofLines = (lines: readonly GraphLine[]): Row[] => lines.flatMap((line): Row[] => (line.entry ? [{ key: line.key, entry: line.entry, line, sources: line.entry.sources, about: [] }] : []))
    const isLeft = ({ key }: Row): boolean => fits === null || fits.has(key)
    if (by === null) return [{ key: '', title: '', isFolded: false, rows: [...[...graph.boxes].sort(byName).flatMap(ofBox), ...ofLines(graph.lines)].filter(isLeft) }]
    // a link stands in the group of what it goes out from
    const home = new Map(folded.groups.flatMap(({ key, boxes: inside }) => inside.map((box) => [box.key, key] as const)))
    const links = Map.groupBy(graph.lines, ({ from }) => home.get(from) ?? '')
    return folded.groups.map(({ key, name, isFolded, boxes: inside }) => ({ key, title: groupWord(t, by, name, names), isFolded: isFolded && fits === null, rows: [...[...inside].sort(byName).flatMap(ofBox), ...ofLines(links.get(key) ?? [])].filter(isLeft) })).filter(({ rows: own }) => own.length > 0)
  }, [graph, folded, by, fits, t, names])
  const shown = rows.reduce((sum, { rows: own }) => sum + own.length, 0)
  // a row that is open stands there, however far below it is
  const place = useMemo(() => rows.flatMap(({ rows: own, isFolded }) => (isFolded ? [] : own)).findLastIndex(({ key }) => key === chosen || key === near), [rows, chosen, near])
  const until = Math.max(most, place + 1)
  useEffect(() => setMost(PAGE), [graph, fits])

  let left = until
  let rest = 0
  return (
    <div className={`flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-raised ${isInScrollingPage ? '' : 'min-h-0'}`} data-map-list={shown}>
      <p role="status" className={`border-b border-border px-4 pb-2 text-label-sm text-secondary ${isBare ? 'pt-2' : 'pt-14'}`}>{t('companyMap.graph.list.count', { shown: formatNumber(shown), all: formatNumber(all) })}{more.state !== 'done' && `. ${t(more.state === 'asking' ? 'companyMap.graph.find.asking' : 'companyMap.graph.find.partly')}`}</p>
      <div className={isInScrollingPage ? '' : 'min-h-0 flex-1 overflow-y-auto'} data-keeps-place="map-list" onKeyDown={onKey} onClickCapture={(event) => { if (isByKey(event) && (event.target as Element).closest('a')) onByKeys() }}>
        {shown === 0 && nothing}
        {rows.map(({ key, title, isFolded, rows: own }) => {
          const some = isFolded ? [] : own.slice(0, Math.max(left, 0))
          if (!isFolded) {
            left -= own.length
            rest += own.length - some.length
          }
          const Sign = isFolded ? ChevronRight : ChevronDown
          return (
            <section key={key} aria-label={by === null ? t('companyMap.graph.list.label') : title}>
              {by !== null && (some.length > 0 || isFolded) && (
                <h2 className="sticky top-0 z-10 border-b border-border bg-sunken">
                  <button type="button" aria-expanded={!isFolded} onClick={() => onGroup(key)} className="flex min-h-9 w-full min-w-0 items-center gap-2 px-3 py-1.5 text-start text-label-sm font-semibold outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent pointer-coarse:min-h-11" data-list-group={key}>
                    <Sign aria-hidden="true" className="size-4 shrink-0" /><span dir="auto" className="min-w-0 truncate">{title}</span> <span className="shrink-0 font-normal text-secondary">{t('companyMap.facts.entries', { count: own.length })}</span>
                  </button>
                </h2>
              )}
              {some.length > 0 && <ul role="list" className="divide-y divide-border">{some.map((row) => <ListRow key={row.key} row={row} signs={signsOf(row.key)} joined={joined.get(row.key)} isOpen={row.key === chosen} boxes={boxes} names={names} hrefOf={hrefOf} />)}</ul>}
            </section>
          )
        })}
        {rest > 0 && <div className="flex justify-center p-4"><SecondaryButton onClick={() => setMost(until + PAGE)} data-list-more="">{t('companyMap.graph.list.more', { count: Math.min(rest, PAGE) })}</SecondaryButton></div>}
      </div>
    </div>
  )
}

/** A finger presses all of the row: the name reaches over it, and the links in it lie above that. */
function ListRow({ row: { key, entry, line, isPart, sources, about }, signs, joined, isOpen, boxes, names, hrefOf }: { row: Row; signs: readonly string[]; joined: Joined | undefined; isOpen: boolean; boxes: ReadonlyMap<string, GraphBox>; names: Names | undefined; hrefOf(key: string): string }) {
  const { t } = useTranslation()
  const Icon = KIND_ICON[entry.kind]
  const id = useId()
  const end = (of: string): { key: string; title: string; state: GraphEntry['state'] } => ({ key: of, title: nameOf(boxes.get(of)!.entry), state: boxes.get(of)!.state })
  return (
    <li className={`relative flex min-w-0 items-start gap-2.5 px-4 py-2 data-[open]:bg-accent-tint ${isPart ? 'ps-10' : ''}`} data-list-row={key} data-open={isOpen || undefined}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <ShellLink dir="auto" href={hrefOf(key)} aria-describedby={`${id}what ${id}state`} aria-current={isOpen ? 'true' : undefined} className="text-label font-medium hover:text-accent wrap-anywhere pointer-coarse:after:absolute pointer-coarse:after:inset-0">{nameOf(entry)}</ShellLink>
        <p id={`${id}what`} className="text-label-sm text-secondary wrap-anywhere">{[kindWord(t, entry.kind), ...sources.map((source) => among(sourceWord(source, names))), ...joinedWords(t, joined)].join(', ')}</p>
        {signs.length > 0 && <p dir="auto" className="text-label-sm text-accent wrap-anywhere" data-list-signs="">{signs.join(', ')}</p>}
        {line && <p className="text-label-sm"><Sentence line={{ ...line, entry: undefined }} from={end(line.from)} to={end(line.to)} at={null} hrefOf={hrefOf} /></p>}
        {about.map((one) => <p key={one.key} className="text-label-sm"><Sentence line={one} from={{ ...end(one.from), key }} to={end(one.to)} at={key} hrefOf={hrefOf} /></p>)}
      </div>
      <span id={`${id}state`} className="shrink-0 text-label-sm"><State entry={entry} /></span>
    </li>
  )
}
