/** The company map as a graph (GRF-1, docs/cloud/company-map-graph.md): the picture or the list, what is shown of it, and the entry that is open. */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, List, ListChecks, Maximize2, Minimize2, Minus, Plus, Printer, SlidersHorizontal, Waypoints, X } from 'lucide-react'
import { aloneIn, FIRST_KINDS, GRAPH_KINDS, type GraphEntry, graphKey, graphOf } from '@nexgile/agent-ontology/graph'
import type { MapMark, Place } from '@nexgile/agent-picture/map'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '@nexgile/ui/ui/styled-dropdown'
import { formatDate, formatList, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useMedia } from '../../specs/hooks/use-media'
import '../../specs/components/print-sheet.css'
import { useSayFacts } from '../facts'
import { EmptyMap } from '../EmptyMap'
import { filterOf, isFiltered, searchOf, type Wanted, wantedOf } from './address'
import { Beside } from './Beside'
import { FindField } from './FindField'
import { useLookers, type Looker } from './lookers'
import { MapList } from './MapList'
import { MapPicture, type PictureHandle, STEP } from './MapPicture'
import './map-print.css'
import { useKeys } from './keys/use-keys'
import { linksOf, rowsIn, underOf, useNear, useShown, whereIs } from './picture'
import { EVERYTHING, ShowCard } from './ShowCard'
import type { MapAnswer, MapRead, MapView } from './source'
import { type GraphDeciding, useDeciding } from './decide/use-deciding'
import type { GraphEditing } from './edit/editing'
import { type Editing, useEditing } from './edit/use-editing'
import { printSvg, savePng, saveSvg } from './take'
import { useMoreFound } from './use-more-found'
import { useWay } from './use-way'
import { WhoLooks } from './WhoLooks'
import { betweenWord, kindWord, nameOf, sourceWord, stateWord } from './words'

export interface GraphViewProps {
  read: Omit<MapRead, 'answer'> & { answer: MapAnswer }
  /** The name of the organisation, for what somebody takes along. */
  name: string
  /** What stands behind `?` in the address. */
  search: string
  /** `isStep`: Back comes back to what was before. */
  go(search: string, isStep: boolean): void
  hrefOf(search: string): string
  /** More about the open entry. `mine`: as the person who looks at it has changed it. */
  aboutOf?(entry: GraphEntry, mine: Editing['mine']): ReactNode
  /** Left out: nobody changes anything here but the places of the boxes. */
  edit?: GraphEditing
  /** Left out: nobody decides here. They read what an entry says and go on to its page. */
  decide?: GraphDeciding
  /** The list of the entries that wait for a decision. */
  waitingHref?: string
  /** What stands here while the map has no entry. */
  empty?: ReactNode
}
/** From here on a map begins in groups: thousands of boxes on one ground are nothing that somebody finds their way in. */
const MANY = 1_500
const usualGroups = (entries: readonly GraphEntry[]): Wanted['by'] => (entries.length <= MANY ? null : entries.some(({ area }) => area !== undefined) ? 'area' : 'source')
const changesTitle = (): HTMLElement | null => document.querySelector('[data-changes-title]')
/** Beside the picture there is room for what is open. */
const WIDE = '(min-width: 64rem)'
const ROOMY = '(min-width: 40rem)'
const LOW = '(max-height: 32rem)'
const BUTTON = 'inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-raised px-2.5 text-label-sm font-medium shadow-lift-1 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11 pointer-coarse:min-w-11 aria-pressed:bg-accent-tint aria-pressed:text-accent'

export function GraphView({ read, name, search, go, hrefOf, aboutOf, edit, decide, waitingHref = '', empty }: GraphViewProps) {
  const { t } = useTranslation()
  const { answer, error, isReading, details, again, keep, look, find: findWords, lookers: line } = read
  const { mayWrite, isShort = false } = answer
  const usual = useMemo(() => usualGroups(answer.entries), [answer.entries])
  const wanted = useMemo(() => wantedOf(search, usual), [search, usual])
  const change = useCallback((to: Partial<Wanted>, isStep = false): void => go(searchOf({ ...wanted, ...to }, usual), isStep), [wanted, usual, go])
  const hrefOfEntry = useCallback((key: string): string => hrefOf(searchOf({ ...wanted, entry: key }, usual)), [wanted, usual, hrefOf])
  /** Opened with the keyboard, by looking for it, or by a link of the entry that was open and is gone: the focus goes to the entry. */
  const withKeys = useRef(false)
  /** What somebody pressed in the picture is under their hand: it moves only when the entry would lie over it. What they came to by a link, by looking for it or by Back is brought to them. */
  const pressed = useRef<string | null>(null)
  /** On a small screen: what lies over the picture beside an open entry. */
  const [lying, setLying] = useState<'show' | 'changes' | 'proposals' | null>(null)
  const isChoosing = lying === 'show'
  const editing = useEditing(edit, {
    answer, again, open: wanted.entry, hrefOf: hrefOfEntry, waitingHref,
    // what somebody does to a box is done where they are: the picture moves only when the box would not be seen
    onOpen: (key) => { withKeys.current = key !== null; pressed.current = key; if (key !== null) setLying(null); change({ entry: key }, true) },
    onShowChanges: () => {
      setLying('changes')
      setTimeout(() => { const title = changesTitle(); title?.focus(); title?.closest('section')?.scrollIntoView({ block: 'nearest' }) })
    },
  })
  const { entries, names, own } = editing
  const shownAnswer = useMemo(() => (entries === answer.entries && names === answer.names ? answer : { ...answer, entries, names }), [answer, entries, names])
  const [isWide, isRoomy, isLow] = [useMedia(WIDE), useMedia(ROOMY), useMedia(LOW)]
  const { graph, folded, scene: whole, fresh, hues } = useShown(t, shownAnswer, wanted, isWide || isRoomy ? 1.6 : 0.8, own)
  const everything = useMemo(() => graphOf(entries, { kinds: GRAPH_KINDS, isApart: wanted.isApart }), [entries, wanted.isApart])
  const alone = useMemo(() => aloneIn(everything).size, [everything])
  const view: MapView = wanted.by ?? 'none'
  const picture = useRef<PictureHandle>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const wayHeading = useRef<HTMLHeadingElement>(null)
  const way = useWay({
    wanted, entries, graph, everything, folded, hrefOf: hrefOfEntry, change, headingRef: wayHeading,
    onFound: () => { setLying(null); isNewWay.current = true },
    onFollow: () => { withKeys.current = true; pressed.current = null },
    onClose: () => {
      const from = wanted.way?.from ?? ''
      change({ way: null }, true)
      focusOn(from)
    },
  })
  const isNewWay = useRef(false)
  const [problem, setProblem] = useState<'png' | 'places' | null>(null)
  const waiting = useMemo(() => answer.entries.filter(({ state, leaving }) => state !== 'approved' || leaving).length, [answer.entries])
  useSayFacts({ entries: answer.entries.length, waiting: mayWrite ? waiting : null, mayWrite })

  const at = useMemo(() => (wanted.entry === null ? null : whereIs(entries, graph, wanted.entry, own.keys.has(wanted.entry) ? undefined : details)), [entries, graph, wanted.entry, details, own])
  useEffect(() => { if (wanted.entry !== null) look([wanted.entry]) }, [wanted.entry, look, answer])
  /** What the picture shows, and while no filter is set also what it has no place for, such as a link whose other end nobody has written yet. */
  const shownKeys = useMemo(() => new Set([...graph.boxes.flatMap(({ key, parts }) => [key, ...parts.map(graphKey)]), ...graph.lines.flatMap(({ key, entry }) => (entry ? [key] : []))]), [graph])
  const shownCount = shownKeys.size
  const inReach = useMemo(() => {
    if (!decide || GRAPH_KINDS.some((kind) => !wanted.kinds.includes(kind)) || isFiltered(wanted)) return shownKeys
    return new Set(entries.map(graphKey))
  }, [decide, shownKeys, wanted, entries])
  const deciding = useDeciding(decide, {
    entries: answer.entries, names, mayApprove: answer.mayApprove === true, shown: inReach, open: wanted.entry, hrefOf: hrefOfEntry, again, isChanged: editing.isChanged,
    onOpen: (key) => { withKeys.current = key !== null; pressed.current = key; if (key !== null) setLying(null); change({ entry: key }, true) },
    onFollow: () => { withKeys.current = true; setLying(null) },
    onShowHidden: () => change({ ...EVERYTHING, kinds: GRAPH_KINDS }),
    // beside the picture the list is there already
    onFinished: () => { if (!isWide) setLying('proposals') },
    onChange: editing.mayChange ? (entry) => editing.act(entry, 'change') : null,
  })
  const rows = useMemo(() => (isShort ? rowsIn(t, details) : undefined), [isShort, details, t])
  const more = useMoreFound(isShort ? findWords : undefined, wanted.words)
  // in a folded group, the group is what is seen of it
  const group = at?.key == null ? undefined : folded.groups.find(({ isFolded, boxes }) => isFolded && boxes.some(({ key }) => key === at.key))
  const marked = at?.key == null ? null : (group?.key ?? at.key)
  const isOpen = wanted.entry !== null
  /** On a narrow screen: what is open in the middle, with only what it is joined with around it, until somebody wants to see everything. */
  const [isWhole, setIsWhole] = useState(false)
  const mayNear = !isRoomy && !wanted.isList && at?.box !== undefined && !editing.isPicking && !way.isAsking && wanted.way === null
  const near = useNear(t, graph, mayNear && !isWhole ? at.box!.key : null, names, own.keys, hues)
  const scene = near?.scene ?? whole
  const lookers = useLookers(line, wanted.entry)
  /** At which box each of the others is: that of the entry they opened last, or the folded group that it is in. */
  const faces = useMemo((): ReadonlyMap<string, readonly Looker[]> => {
    const at = new Map<string, Looker[]>()
    for (const person of lookers.people) {
      const box = person.open.length === 0 ? undefined : whereIs(entries, graph, person.open[0]!)?.box?.key
      if (box === undefined) continue
      const key = folded.groups.find(({ isFolded, boxes: inIt }) => isFolded && inIt.some((one) => one.key === box))?.key ?? box
      at.set(key, [...(at.get(key) ?? []), person])
    }
    return at
  }, [lookers, entries, graph, folded])

  // --- Places ---------------------------------------------------------------------------------------------------------------------------------
  const keepPlaces = async (moved: ReadonlyMap<string, Place>): Promise<void> => {
    const places = editing.placeOwn(view, moved)
    if (places.size === 0) return
    unkept.current = new Map([...unkept.current, ...places])
    const all = unkept.current
    const isKept = await keep(view, all)
    if (isKept && unkept.current === all) unkept.current = new Map()
    setProblem((before) => (isKept ? (before === 'places' ? null : before) : 'places'))
  }
  /** What could not be kept, for the next try. */
  const unkept = useRef<ReadonlyMap<string, Place>>(new Map())
  useEffect(() => { unkept.current = new Map() }, [view])
  // who may write keeps where the boxes stand for everybody, so that the next new entry finds them there. Not from a small screen, whose picture is high and narrow
  const keptFor = useRef<unknown>(null)
  useEffect(() => {
    if (!mayWrite || !isWide || fresh.size === 0 || keptFor.current === fresh) return
    keptFor.current = fresh
    // nobody else knows of a box that is not saved
    const all = new Map([...fresh].filter(([key]) => !own.keys.has(key)))
    if (all.size > 0) void keep(view, all)
  }, [fresh, mayWrite, isWide, view, keep, own])

  const nearKey = near?.key ?? null
  const nearFirst = useRef<readonly string[]>([])
  useLayoutEffect(() => { nearFirst.current = near?.first ?? [] })
  // --- Where somebody is led -------------------------------------------------------------------------------------------------------------------
  const led = useRef<string | null>(null)
  const ledNear = useRef<string | null>(null)
  useEffect(() => {
    const was = ledNear.current
    ledNear.current = nearKey
    if (nearKey !== null) return void (nearKey !== was && picture.current?.goToNear(nearFirst.current))
    // back in all of the map: they see where it stands there
    if (was !== null && !wanted.isList) { led.current = marked; picture.current?.goTo(marked ?? was) }
  }, [nearKey, marked, wanted.isList])
  useEffect(() => {
    if (wanted.isList || marked === null || led.current === marked) return
    led.current = marked
    if (ledNear.current !== null) return
    if (pressed.current === wanted.entry) picture.current?.bring(marked)
    else picture.current?.goTo(marked)
  }, [marked, wanted.isList, wanted.entry])
  useEffect(() => { if (marked === null || wanted.isList) led.current = null }, [marked, wanted.isList])
  // all of a way is shown when it is found, and not again for each step of it that somebody opens
  const ledWay = useRef<string | null>(null)
  useEffect(() => {
    const name = wanted.isList ? null : way.name
    if (name !== null && name !== ledWay.current && marked === null) picture.current?.goToWay([...way.lit])
    ledWay.current = name
  }, [way.name, way.lit, wanted.isList, marked])
  // whoever chooses what is shown sees it: what they were close to may not be in the picture any more, or stand somewhere else
  const choice = JSON.stringify([filterOf(wanted), wanted.by])
  const shownChoice = useRef(choice)
  useEffect(() => {
    if (shownChoice.current === choice) return
    shownChoice.current = choice
    if (marked !== null) picture.current?.goTo(marked)
    else if (way.name !== null) picture.current?.goToWay([...way.lit])
    else picture.current?.showAll()
  }, [choice, marked, way.name, way.lit])
  useLayoutEffect(() => {
    if (isOpen && withKeys.current) heading.current?.focus()
    withKeys.current = false
  }, [wanted.entry, isOpen])
  useLayoutEffect(() => {
    if (isNewWay.current) wayHeading.current?.focus()
    isNewWay.current = false
  }, [wanted.way])
  // one question at a time: whoever begins a link does not look for a way any more
  const { isPicking } = editing
  const stopWay = useRef(way.stop)
  useEffect(() => { stopWay.current = way.stop })
  useEffect(() => { if (isPicking) stopWay.current() }, [isPicking])
  const pick = (key: string): boolean => way.pick(key) || editing.pick(key)
  const choose = (key: string | null): void => {
    if (key !== null && pick(key)) return
    pressed.current = key
    if (key === null) return void (isOpen && change({ entry: null }, true))
    const isByKeys = document.activeElement instanceof HTMLElement && document.activeElement.dataset.stop === key
    setLying(null)
    if (key === wanted.entry) return void (isByKeys && heading.current?.focus())
    withKeys.current = isByKeys
    change({ entry: key }, true)
  }
  const close = (): void => {
    change({ entry: null }, true)
    focusOn(wanted.entry ?? '')
  }
  /** Whoever closes something is where they came from: at the box, or at the row. Of a line: at the box from which it goes. Whether there is one. */
  function focusOn(key: string): boolean {
    const there = whereIs(entries, graph, key)
    const box = there?.box?.key ?? there?.line?.from
    const mark = folded.groups.find(({ isFolded, boxes: inIt }) => isFolded && inIt.some((one) => one.key === box))?.key ?? box
    if (!wanted.isList && mark !== undefined && whole.box.has(mark)) { picture.current?.focus(mark); return true }
    const row = document.querySelector<HTMLElement>(`[data-list-row="${CSS.escape(key)}"] a`)
    row?.focus()
    return row !== null
  }
  const findOne = (key: string): void => {
    if (way.pick(key)) return
    if (editing.pick(key)) return change({ words: '' })
    pressed.current = led.current = null
    setLying(null)
    if (key === wanted.entry) {
      heading.current?.focus()
      if (marked !== null) picture.current?.goTo(marked)
    } else withKeys.current = true
    change({ entry: key, words: '' }, key !== wanted.entry)
  }
  const toGroup = (key: string): void => {
    const one = folded.groups.find((other) => other.key === key)
    if (one) change({ folded: one.isFolded ? wanted.folded.filter((other) => other !== one.name) : [...wanted.folded, one.name] })
  }

  // --- What is taken along ---------------------------------------------------------------------------------------------------------------------
  const title = t('companyMap.title')
  const foot = (): string[] => [
    `${title}, ${t('companyMap.graph.take.foot', { org: name, date: formatDate(new Date(serverNow()).toISOString()) })}`,
    [...(picture.current?.isWhole() === false ? [t('companyMap.graph.take.part')] : []), ...(isFiltered(wanted) ? [t('companyMap.graph.take.shows', { shown: formatNumber(shownCount), all: formatNumber(entries.length) })] : []), ...(graph.boxes.some(({ state }) => state !== 'approved') || graph.lines.some(({ state }) => state !== 'approved') ? [t('companyMap.graph.take.broken')] : [])].join('. '),
  ].filter(Boolean)
  const fileName = `${t('companyMap.graph.take.fileName')}-${new Date(serverNow()).toISOString().slice(0, 10)}`
  const take = async (as: 'png' | 'svg' | 'print'): Promise<void> => {
    setProblem(null)
    if (as === 'png') {
      const png = await picture.current?.png(foot())
      return png ? savePng(png, fileName) : setProblem('png')
    }
    const svg = picture.current?.svg(title, foot())
    if (!svg) return
    if (as === 'svg') saveSvg(svg, fileName)
    else await printSvg(svg, title).catch(() => setProblem('png'))
  }

  const linkCount = useMemo(() => linksOf(graph), [graph])
  /** Which entry gets the focus in the other view. Null: nobody asked with a key. */
  const inOther = useRef<{ key: string | null } | null>(null)
  const toOther = (key: string | null): void => { inOther.current = { key }; setSought(key); change({ isList: !wanted.isList }, true) }
  const [sought, setSought] = useState<string | null>(null)
  useEffect(() => {
    const to = inOther.current
    inOther.current = null
    if (!to) return
    if (to.key !== null && focusOn(to.key)) return
    if (wanted.isList) document.querySelector<HTMLElement>('[data-map-list] :is([data-list-row] a, [data-list-group])')?.focus()
    else picture.current?.focusFirst()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the other view has come
  }, [wanted.isList])
  const keys = useKeys({
    entries, mayChange: editing.mayChange, mayDecide: deciding.count > 0 || (decide !== undefined && answer.mayApprove === true && waiting > 0), mayMove: mayWrite && !isFiltered(wanted),
    act: editing.act, onMenu: (entry, where) => editing.onMenu({ is: 'box', key: graphKey(entry) }, where, null), onLook: deciding.look, onOtherView: toOther,
    onBack: () => { if (!focusOn(wanted.entry ?? '')) picture.current?.focusFirst() },
  })

  if (entries.length === 0) return <>{editing.bar}{editing.over}{editing.hasCard && <div className="mx-auto max-w-md p-3">{editing.card}</div>}{empty ?? <EmptyMap />}</>

  const boxes = new Map(graph.boxes.map((box) => [box.key, box]))
  const groups = new Map(whole.boxes.filter(({ holds }) => holds !== undefined).map((box) => [box.key, box]))
  /** Who has it open, for whoever does not see the faces. */
  const openedBy = (key: string): string[] => {
    const at = faces.get(key)
    return !at ? [] : [at.length === 1 ? t('companyMap.graph.lookers.opened', { name: at[0]!.name ?? t('companyMap.graph.lookers.nameless') }) : t('companyMap.graph.lookers.openedByMany', { count: at.length })]
  }
  const labelOf = (key: string): string => {
    const box = boxes.get(key)
    const closed = groups.get(key)
    if (closed) return t('companyMap.graph.group.unfold', { name: `${closed.title}, ${closed.under}` })
    if (!box) return t('companyMap.graph.group.fold', { name: scene.groups.find((one) => one.key === key)?.title ?? '' })
    const [kind, only] = [kindWord(t, box.kind), box.sources.length === 1 ? sourceWord(box.sources[0]!, names) : null]
    return [
      nameOf(box.entry), box.sources.length === 0 ? kind : only !== null ? t('companyMap.graph.boxIn', { kind, source: only }) : t('companyMap.graph.boxInMany', { kind, count: box.sources.length }),
      t('companyMap.graph.boxLinks', { count: linkCount.get(key) ?? 0 }), stateWord(t, box.state, box.entry), ...(own.keys.has(key) ? [t('companyMap.graph.notSaved')] : []), ...(way.lit.has(key) ? [t('companyMap.graph.way.on')] : []), ...openedBy(key),
    ].join(', ')
  }
  const lineOf = (from: string, to: string): string | null => {
    const said = graph.lines.filter((line) => (line.from === from && line.to === to) || (line.from === to && line.to === from)).map((line) => `${nameOf(boxes.get(line.from)!.entry)} ${betweenWord(t, line)} ${nameOf(boxes.get(line.to)!.entry)}`)
    return said.length === 0 ? null : formatList(said)
  }
  const tipOf = (mark: MapMark): string[] => {
    if (mark.is === 'group' || groups.has(mark.key)) return [labelOf(mark.key)]
    const box = boxes.get(mark.key)
    if (box) return [nameOf(box.entry), underOf(t, box, names), stateWord(t, box.state, box.entry), ...openedBy(mark.key)]
    const line = graph.lines.find(({ key }) => key === mark.key)
    const [from, to] = [boxes.get(line?.from ?? ''), boxes.get(line?.to ?? '')]
    return line?.entry && from && to ? [`${nameOf(from.entry)} ${nameOf(line.entry)} ${nameOf(to.entry)}`, stateWord(t, line.state, line.entry)] : []
  }

  /** In the list, the row of the other one is pressed. */
  const pickRow = (event: MouseEvent): void => {
    const key = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-list-row]')?.dataset.listRow : undefined
    if (key === undefined || !pick(key)) return
    event.preventDefault()
    event.stopPropagation()
  }
  const nothing = (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center" data-map-nothing="">
      <p className="text-label text-secondary">{t('companyMap.graph.nothing')}</p>
      <SecondaryButton onClick={() => change(EVERYTHING)}>{t('companyMap.graph.showAll')}</SecondaryButton>
    </div>
  )
  const entry = isOpen && (
    <Beside
      at={at} entries={entries} isApart={wanted.isApart} names={names} hrefOf={hrefOfEntry} onClose={close} onFollow={() => { withKeys.current = true }} headingRef={heading}
      onShow={() => change({ ...EVERYTHING, kinds: at && !FIRST_KINDS.includes(at.entry.kind) ? [...FIRST_KINDS, at.entry.kind] : FIRST_KINDS })}
      {...(at && at.entry.kind !== 'link' && { onWay: () => { editing.stop(); way.ask(graphKey(at.entry)); if (!isWide) change({ entry: null }, true) } })}
      acts={at && editing.actsOf(at.entry)} form={at && editing.formOf(at.entry)}
      {...(wanted.isList && { onGraph: () => change({ isList: false }, true) })}
      decision={at && deciding.cardOf(at.entry)}
    >
      {at && !deciding.isDecided(at.entry) && aboutOf?.(at.entry, editing.mine)}
    </Beside>
  )
  const titleOf = (key: string): string | null => { const one = entries.find((other) => graphKey(other) === key); return one ? nameOf(one) : null }
  const show = (end?: ReactNode): ReactNode => <ShowCard entries={entries} names={names} wanted={wanted} groups={folded.groups} alone={alone} onChange={(to) => change(to)} end={end}><WhoLooks lookers={lookers} titleOf={titleOf} onGo={findOne} /></ShowCard>
  const shut = <button type="button" aria-label={t('companyMap.graph.filter.close')} onClick={() => setLying(null)} className="grid size-8 shrink-0 place-items-center rounded-lg text-secondary outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-close-show=""><X aria-hidden="true" className="size-4" /></button>
  const changes = editing.hasCard && editing.card
  const proposals = deciding.listOf(isWide ? undefined : shut)
  const sheet = isWide ? null
    : keys.isAsked ? keys.card
    : lying === 'changes' && changes ? <div className="relative">{changes}<div className="absolute end-2.5 top-2.5">{shut}</div></div>
    : isOpen ? (deciding.done ? <div className="flex flex-col gap-1.5">{deciding.done}{entry}</div> : entry)
    : lying === 'proposals' && proposals ? proposals
    : isChoosing ? show(shut) : way.card
  // what somebody has just asked for stands first: their changes, or the entry
  const beside = [<Fragment key="way">{way.card}</Fragment>, <Fragment key="entry">{entry}</Fragment>, <Fragment key="changes">{changes}</Fragment>]
  if (lying === 'changes') beside.reverse()
  const keysCard = <Fragment key="keys">{keys.card}</Fragment>
  // whoever asked what the keys do sees it first. It does not push away what somebody reads
  if (keys.isAsked || !isOpen) beside.unshift(keysCard)
  else beside.push(keysCard)
  beside.push(<Fragment key="proposals">{proposals}</Fragment>)
  const inset = { top: 52, left: 0, right: sheet && isRoomy ? 344 : 0, bottom: 12 }
  // max-h-[60%] of the sheet, and the space below it
  const lid = sheet && !isRoomy ? 0.62 : 0

  /** On a tablet with an entry open there is room for the signs of the buttons above the list, beside the field. */
  const words = wanted.isList && sheet && isRoomy ? 'sr-only' : ''

  const find = <FindField names={names} all={everything} shown={shownKeys} words={wanted.words} more={more} onWords={(words) => change({ words })} onFound={wanted.isList ? null : (one) => findOne(graphKey(one))} className="w-60 max-w-full" />
  const end = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className={BUTTON} aria-label={t('companyMap.graph.take.label')} title={t('companyMap.graph.take.label')} data-map-take=""><Download aria-hidden="true" className="size-4" /></button></DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end">
        <StyledDropdownMenuItem onSelect={() => void take('png')} data-take="png"><Download aria-hidden="true" />{t('companyMap.graph.take.png')}</StyledDropdownMenuItem>
        <StyledDropdownMenuItem onSelect={() => void take('svg')} data-take="svg"><Download aria-hidden="true" />{t('companyMap.graph.take.svg')}</StyledDropdownMenuItem>
        {/* the browser prints what is there when the menu has gone */}
        <StyledDropdownMenuItem onSelect={() => setTimeout(() => void take('print'))} data-take="print"><Printer aria-hidden="true" />{t('companyMap.graph.take.print')}</StyledDropdownMenuItem>
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
  const showButton = !isWide && <button type="button" className={BUTTON} aria-pressed={isChoosing && !isOpen} onClick={() => { setLying(!isChoosing || isOpen ? 'show' : null); if (isOpen) change({ entry: null }, true) }} title={t('companyMap.graph.show')} data-open-show=""><SlidersHorizontal aria-hidden="true" className="size-4" /><span className={words}>{t('companyMap.graph.show')}</span></button>
  const proposalsButton = !isWide && (deciding.count > 0 || lying === 'proposals') && (
    <button type="button" className={BUTTON} aria-pressed={lying === 'proposals' && !isOpen} onClick={() => { setLying(lying !== 'proposals' || isOpen ? 'proposals' : null); if (isOpen) change({ entry: null }, true) }} title={t('companyMap.graph.decide.open', { count: deciding.count })} data-open-proposals={deciding.count}>
      <ListChecks aria-hidden="true" className="size-4" /><span className={words}>{t('companyMap.graph.decide.open', { count: deciding.count, number: formatNumber(deciding.count) })}</span>
    </button>
  )

  const nearButton = mayNear && (
    <button type="button" className={BUTTON} aria-label={t(isWhole ? 'companyMap.graph.near.show' : 'companyMap.graph.near.all')} title={t(isWhole ? 'companyMap.graph.near.show' : 'companyMap.graph.near.all')} onClick={() => setIsWhole(!isWhole)} data-map-near={isWhole ? 'off' : 'on'}>
      {isWhole ? <Minimize2 aria-hidden="true" className="size-4" /> : <Maximize2 aria-hidden="true" className="size-4" />}
    </button>
  )

  return (
    <div
      {...((editing.isPicking || way.isAsking) && wanted.isList && { onClickCapture: pickRow })}
      className={`flex h-full min-w-0 gap-3 p-3 ${isLow ? 'min-h-[24rem]' : 'min-h-[20rem]'}`} data-map-view={wanted.isList ? 'list' : 'graph'}
      onFocus={keys.onFocus}
      onKeyDown={(event) => {
        // a dialog and a menu stand in the page elsewhere, but what is pressed in them comes by here
        if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('dialog, [role="menu"]') !== null)) return
        const isTyping = event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]') !== null
        if ((!isTyping && editing.onKey(event)) || keys.onKey(event)) return event.preventDefault()
        if (event.key !== 'Escape') return
        if (keys.isAsked) { event.preventDefault(); keys.close() }
        else if (way.stop() || editing.stop()) event.preventDefault()
        else if (isOpen || lying !== null) {
          event.preventDefault()
          if (isOpen) close()
          else setLying(null)
        } else if (wanted.way !== null) {
          event.preventDefault()
          way.close()
        }
      }}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {error !== null && <Trouble text={t('companyMap.failed.newer')} action={t('companyMap.failed.again')} isBusy={isReading} onAction={() => void again()} />}
        {problem === 'places' && <Trouble text={t('companyMap.graph.notKept')} action={t('companyMap.failed.again')} isBusy={false} onAction={() => void keepPlaces(unkept.current)} />}
        {problem === 'png' && <Notice>{t('companyMap.graph.take.failed')}</Notice>}
        {way.banner || editing.banner}
        <p role="status" className={keys.hint === '' ? 'sr-only' : 'rounded-lg bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere'} data-map-hint="">{keys.hint}</p>
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div className="absolute inset-x-2.5 top-2.5 z-10 flex min-w-0 items-start justify-between gap-2" style={sheet && isRoomy ? { right: 344 } : undefined}>
            {find}
            <div className="flex shrink-0 gap-1.5">
              {wanted.isList ? <>{proposalsButton}{showButton}<button type="button" className={BUTTON} title={t('companyMap.graph.asGraph')} onClick={() => toOther(wanted.entry)} data-map-as="graph"><Waypoints aria-hidden="true" className="size-4" /><span className={words}>{t('companyMap.graph.asGraph')}</span></button>{keys.button(BUTTON)}</> : <>{nearButton}{end}</>}
            </div>
          </div>
          {wanted.isList ? (
            <MapList graph={graph} folded={folded} by={wanted.by} words={wanted.words} more={more} all={entries.length} chosen={wanted.entry} names={names} hrefOf={hrefOfEntry} onGroup={toGroup} nothing={nothing} sought={sought} links={linkCount} mine={own.keys} />
          ) : (
            <MapPicture
              handle={picture} scene={scene} chosen={marked} way={way.lit} inset={inset} lid={lid} isInScrollingPage={isLow} canMove={mayWrite && !isFiltered(wanted) && near === null}
              {...(near && { label: t('companyMap.graph.near.label', { title: near.title, count: near.count }) })} lineOf={lineOf} labelOf={labelOf} tipOf={tipOf} onChoose={choose} onGroup={toGroup} onMoved={(key, to) => void keepPlaces(new Map([[key, to]]))}
              {...(rows && { rows, onNear: look })} faces={faces}
              {...(editing.mayChange && { canDraw: editing.canDraw, onDrawn: editing.onDrawn, onMenu: editing.onMenu })}
            >
              {scene.boxes.length === 0 && <div className="absolute inset-0 grid place-items-center">{nothing}</div>}
              <div className="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-1.25rem)] flex-wrap items-center gap-1.5">
                <button type="button" className={BUTTON} aria-label={t('companyMap.graph.closer')} title={t('companyMap.graph.closer')} onClick={() => picture.current?.closer(STEP)} data-map-closer=""><Plus aria-hidden="true" className="size-4" /></button>
                <button type="button" className={BUTTON} aria-label={t('companyMap.graph.farther')} title={t('companyMap.graph.farther')} onClick={() => picture.current?.closer(1 / STEP)} data-map-farther=""><Minus aria-hidden="true" className="size-4" /></button>
                <button type="button" className={BUTTON} aria-label={t('companyMap.graph.fitLabel')} onClick={() => picture.current?.showAll()} data-map-fit="">{t('companyMap.graph.fit')}</button>
                <button type="button" className={BUTTON} onClick={() => toOther(wanted.entry)} data-map-as="list"><List aria-hidden="true" className="size-4" />{t('companyMap.graph.asList')}</button>
                {showButton}
                {proposalsButton}
                {keys.button(BUTTON)}
              </div>
              {(isWide || (isRoomy && !sheet)) && <Legend graph={graph} />}
            </MapPicture>
          )}
          {sheet && <div className="absolute inset-x-1.5 bottom-1.5 z-10 max-h-[60%] overflow-y-auto overscroll-contain rounded-xl shadow-elev-2 sm:inset-x-auto sm:top-1.5 sm:right-1.5 sm:max-h-none sm:w-[21rem]" data-map-sheet="">{sheet}</div>}
        </div>
      </div>
      {isWide && <aside className="-m-1 flex w-80 shrink-0 flex-col gap-3 overflow-y-auto p-1" data-map-side="">{beside}{show()}</aside>}
      {editing.bar}
      {editing.over}
      {deciding.over}
    </div>
  )
}

function Trouble({ text, action, isBusy, onAction }: { text: string; action: string; isBusy: boolean; onAction(): void }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1"><Notice>{text}</Notice></div>
      <SecondaryButton onClick={onAction} disabled={isBusy}>{action}</SecondaryButton>
    </div>
  )
}

/** Only what is in the picture is explained. */
function Legend({ graph: { boxes, lines } }: { graph: ReturnType<typeof graphOf> }) {
  const { t } = useTranslation()
  const states = new Set([...boxes, ...lines].map(({ state, entry }) => (entry?.leaving ? 'draft' : state)))
  const rows = [
    { name: 'approved', isThere: true, look: 'border-solid border-[var(--border-control)]' },
    { name: 'proposed', isThere: states.has('draft') || states.has('tested'), look: 'border-dashed border-[var(--info-solid)]' },
    { name: 'outdated', isThere: states.has('outdated'), look: 'border-dotted border-[var(--destructive-solid)]' },
  ] as const
  return (
    <ul role="list" aria-label={t('companyMap.graph.legend.label')} className="pointer-events-none absolute right-2.5 bottom-2.5 flex h-9 items-center gap-3 rounded-lg border border-border bg-raised px-3 text-label-sm shadow-lift-1" data-map-legend="">
      {rows.map(({ name, isThere, look }) => isThere && <li key={name} className="flex items-center gap-1.5"><span aria-hidden="true" className={`w-6 border-t-2 ${look}`} />{t(`companyMap.graph.legend.${name}`)}</li>)}
    </ul>
  )
}
