/** The company map as a graph (GRF-1, docs/cloud/company-map-graph.md): the picture or the list, what is shown of it, and the entry that is open. */
import { Fragment, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, Download, Focus, Keyboard, List, ListChecks, Minus, Plus, Printer, SlidersHorizontal, Waypoints, X } from 'lucide-react'
import { aloneIn, FIRST_KINDS, type Folded, GRAPH_KINDS, type GraphEntry, graphKey, graphOf } from '@nexgile/agent-ontology/graph'
import type { MapMark, Place, Scene } from '@nexgile/agent-picture/map'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '@nexgile/ui/ui/styled-dropdown'
import { formatDate, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { steadyStorage } from '../../shell/steady-storage'
import { useMedia } from '../../specs/hooks/use-media'
import { letterOf } from '../../specs/menu/letter-keys'
import '../../specs/components/print-sheet.css'
import { useSayFacts } from '../facts'
import { EmptyMap } from '../EmptyMap'
import { filterOf, isFiltered, searchOf, type Wanted, wantedOf } from './address'
import { middleOf } from './around'
import { huesOf } from './areas'
import { Beside } from './Beside'
import { FindField } from './FindField'
import { KeysCard } from './KeysCard'
import { useLookers, type Looker } from './lookers'
import { MapList } from './MapList'
import { MapPicture, type PictureHandle, STEP } from './MapPicture'
import './map-print.css'
import { PickBanner } from './PickBanner'
import { rowsIn, underOf, useShown, whereIs } from './picture'
import { EVERYTHING, ShowCard } from './ShowCard'
import type { MapAnswer, MapRead, MapView } from './source'
import { type GraphDeciding, useDeciding } from './decide/use-deciding'
import { type GraphEditing, isEnd } from './edit/editing'
import { type Editing, useEditing } from './edit/use-editing'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { printSvg, savePng, saveSvg } from './take'
import { useMoreFound } from './use-more-found'
import { useSaidChanges } from './use-said-changes'
import { useWay } from './use-way'
import { WhoLooks } from './WhoLooks'
import { boxWords, joinedIn, nameOf, stateWord } from './words'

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
/** Loaded on a phone only. */
const AroundView = lazyPart(() => import('./AroundView'))
const NO_GROUPS: Folded = { boxes: [], groups: [], lines: [] }
/** From here on a map begins in groups: thousands of boxes on one ground are nothing that somebody finds their way in. */
const MANY = 1_500
const usualGroups = (entries: readonly GraphEntry[]): Wanted['by'] => (entries.length <= MANY ? null : entries.some(({ area }) => area !== undefined) ? 'area' : 'source')
const changesTitle = (): HTMLElement | null => document.querySelector('[data-changes-title]')
/** Beside the picture there is room for what is open. */
const WIDE = '(min-width: 64rem)'
const ROOMY = '(min-width: 40rem)'
const LOW = '(max-height: 32rem)'
const SHUT = 'grid size-8 shrink-0 place-items-center rounded-lg text-secondary outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11'
/** Whether somebody wants to see what the keys do, in this browser. */
const KEYS = 'nexgile.companyMap.keys'
const SOON_MS = 60
const keptKeys = (): boolean | null => { const kept = steadyStorage('local').getItem(KEYS); return kept === '1' ? true : kept === '0' ? false : null }
const keepKeys = (isOn: boolean): void => steadyStorage('local').setItem(KEYS, isOn ? '1' : '0')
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
  /** The card of the keys is there. Null: nobody has said whether they want it, so it comes with the first use of the keyboard. */
  const [hasKeys, setHasKeys] = useState<boolean | null>(keptKeys)
  const keysFrom = useRef<Element | null>(null)
  const keysHeading = useRef<HTMLHeadingElement>(null)
  const keysButton = useRef<HTMLButtonElement>(null)
  const isNewKeys = useRef(false)
  /** Somebody turned from the picture to the list or back, with the keyboard at this entry. */
  const [turned, setTurned] = useState<{ key: string | null } | null>(null)
  /** The next press in the picture says where this box stands. */
  const [placing, setPlacing] = useState<string | null>(null)
  const [isWide, isRoomy, isLow] = [useMedia(WIDE), useMedia(ROOMY), useMedia(LOW)]
  /** On a phone one thing stands in the middle with what goes with it. Somebody may want to see the whole map there too, and a way goes through all of it. */
  const [isWhole, setIsWhole] = useState(false)
  const isPhone = !isWide && !isRoomy
  const isAround = isPhone && !wanted.isList && !isWhole && wanted.way === null
  const mayMove = mayWrite && !wanted.isList && !isAround && !isFiltered(wanted)
  const standing = useRef<Scene['box']>(new Map())
  const editing = useEditing(edit, {
    answer, again, open: wanted.entry, hrefOf: hrefOfEntry, waitingHref,
    // what somebody does to a box is done where they are: the picture moves only when the box would not be seen
    onOpen: (key) => { withKeys.current = key !== null; pressed.current = key; if (key !== null) setLying(null); change({ entry: key }, true) },
    onGone: (keys) => {
      const next = besideGone(keys)
      if (lastMiddle.current !== null && keys.includes(lastMiddle.current)) lastMiddle.current = next
      if (next === null) return
      // before the old one is gone, or a screen reader in Firefox says nothing; and once more when a menu or a dialog has given the focus back to what is not there any more
      focusOn(next)
      setTimeout(() => focusOn(next), SOON_MS)
    },
    putOf: (key) => (mayMove && standing.current.has(key) ? () => { way.stop(); editing.stop(); setPlacing(key); if (!isWide && isOpen) change({ entry: null }, true) } : null),
    onShowChanges: () => {
      setLying('changes')
      setTimeout(() => { const title = changesTitle(); title?.focus(); title?.closest('section')?.scrollIntoView({ block: 'nearest' }) })
    },
  })
  const { entries, names, own } = editing
  const shownAnswer = useMemo(() => (entries === answer.entries && names === answer.names ? answer : { ...answer, entries, names }), [answer, entries, names])
  const { graph, folded, scene, fresh } = useShown(t, shownAnswer, wanted, isPhone ? 0.8 : 1.6, own, !isAround)
  const lastMiddle = useRef<string | null>(null)
  const middle = useMemo(() => (isAround ? middleOf(graph, wanted.entry, lastMiddle.current) : null), [isAround, graph, wanted.entry])
  useEffect(() => { if (middle !== null) lastMiddle.current = middle }, [middle])
  standing.current = scene.box
  const everything = useMemo(() => graphOf(entries, { kinds: GRAPH_KINDS, isApart: wanted.isApart }), [entries, wanted.isApart])
  const alone = useMemo(() => aloneIn(everything).size, [everything])
  const joined = useMemo(() => joinedIn(graph), [graph])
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
  /** The sheet of an entry takes most of the room, or leaves most of it to what stands around the entry. */
  const [isTall, setIsTall] = useState(false)
  const hues = useMemo(() => huesOf(entries), [entries])
  const [problem, setProblem] = useState<'png' | 'places' | null>(null)
  const waiting = useMemo(() => answer.entries.filter(({ state, leaving, proposed }) => state !== 'approved' || leaving || proposed).length, [answer.entries])
  // above every tab stands the same count, also of what has no box here
  useSayFacts({ entries: answer.entries.length + (answer.beside?.entries ?? 0), waiting: mayWrite ? waiting + (answer.beside?.waiting ?? 0) : null, mayWrite })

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
  const group = at?.key == null || isAround ? undefined : folded.groups.find(({ isFolded, boxes }) => isFolded && boxes.some(({ key }) => key === at.key))
  const marked = at?.key == null ? null : (group?.key ?? at.key)
  const isOpen = wanted.entry !== null
  const lookers = useLookers(line, wanted.entry)
  const changedByOthers = useSaidChanges(answer.entries, own.keys, deciding.isJustMine)
  /** At which box each of the others is: that of the entry they opened last, or the folded group that it is in. */
  const faces = useMemo((): ReadonlyMap<string, readonly Looker[]> => {
    const at = new Map<string, Looker[]>()
    for (const person of lookers.people) {
      const box = person.open.length === 0 ? undefined : whereIs(entries, graph, person.open[0]!)?.box?.key
      if (box === undefined) continue
      const key = (isAround ? undefined : folded.groups.find(({ isFolded, boxes: inIt }) => isFolded && inIt.some((one) => one.key === box))?.key) ?? box
      at.set(key, [...(at.get(key) ?? []), person])
    }
    return at
  }, [lookers, entries, graph, folded, isAround])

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

  // --- Where somebody is led -------------------------------------------------------------------------------------------------------------------
  const led = useRef<string | null>(null)
  useEffect(() => {
    if (wanted.isList || marked === null || led.current === marked) return
    led.current = marked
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
  useLayoutEffect(() => {
    if (isNewKeys.current) keysHeading.current?.focus()
    isNewKeys.current = false
  }, [hasKeys])
  // on a small screen the keys lie over the picture, and go when something else is asked for
  useEffect(() => { if (!isWide) setHasKeys((before) => (before ? null : before)) }, [isWide, wanted.entry, lying])
  const turnedTo = useRef(turned)
  useEffect(() => {
    if (turned === null || turned === turnedTo.current) return
    turnedTo.current = turned
    const line = graph.lines.find(({ key }) => key === turned.key)
    // a screen reader says nothing of a place that gets the focus in the moment in which the old one goes, so it gets it right after that
    const soon = setTimeout(() => { if (!focusOn((wanted.isList ? null : line?.from) ?? turned.key ?? '')) (document.querySelector<HTMLElement>(wanted.isList ? '[data-list-row] a' : '[data-stop][tabindex="0"]') ?? document.querySelector<HTMLElement>('[data-map-as]'))?.focus() }, SOON_MS)
    return () => clearTimeout(soon)
  }, [turned]) // eslint-disable-line react-hooks/exhaustive-deps -- once, when the other one has come
  // one question at a time: whoever begins a link does not look for a way any more
  const { isPicking } = editing
  const isAsked = isPicking || way.isAsking || !mayMove
  useEffect(() => { if (isAsked) setPlacing(null) }, [isAsked])
  const stopPlacing = (): boolean => { setPlacing(null); if (placing !== null) focusOn(placing); return placing !== null }
  const stopWay = useRef(way.stop)
  useEffect(() => { stopWay.current = way.stop })
  useEffect(() => { if (isPicking) stopWay.current() }, [isPicking])
  const isAskingWay = way.isAsking
  const ends = useMemo(() => ({ boxes: isAskingWay ? graph.boxes : graph.boxes.filter(({ key }) => isEnd(key)), lines: [] }), [graph, isAskingWay])
  const pick = (key: string): boolean => way.pick(key) || editing.pick(key)
  const choose = (key: string | null): void => {
    if (key !== null && pick(key)) return
    pressed.current = key
    if (key === null) return void (isOpen && change({ entry: null }, true))
    // around one thing what was pressed goes to another place, so whoever pressed it goes on to what it says
    const isByKeys = isAround || (document.activeElement instanceof HTMLElement && document.activeElement.dataset.stop === key)
    setLying(null)
    if (key === wanted.entry) return void (isByKeys && heading.current?.focus())
    withKeys.current = isByKeys
    change({ entry: key }, true)
  }
  const close = (): void => {
    change({ entry: null }, true)
    focusOn(wanted.entry ?? '')
  }
  /** Whoever closes something is where they came from: at the box, or at the row. */
  function focusOn(key: string): boolean {
    const there = whereIs(entries, graph, key)
    const box = there?.box?.key ?? (isAround ? there?.line?.key : there?.line?.from)
    const mark = (isAround ? undefined : folded.groups.find(({ isFolded, boxes: inIt }) => isFolded && inIt.some((one) => one.key === box))?.key) ?? box
    const isInPicture = !wanted.isList && mark !== undefined && (isAround || scene.box.has(mark))
    const row = document.querySelector<HTMLElement>(`[data-list-row="${CSS.escape(key)}"] a`)
    if (isInPicture) picture.current?.focus(mark)
    else row?.focus()
    return isInPicture || row !== null
  }
  /** What stands beside an entry that goes, so that whoever took it out goes on from there. */
  function besideGone(keys: readonly string[]): string | null {
    const [key = ''] = keys
    if (!wanted.isList) {
      // of a link: where it began
      const from = graph.lines.find((line) => line.key === key)?.from
      return from !== undefined && !keys.includes(from) ? from : (picture.current?.nextTo(whereIs(entries, graph, key)?.box?.key ?? key, keys) ?? null)
    }
    const rows = [...document.querySelectorAll<HTMLElement>('[data-list-row]')].map(({ dataset }) => dataset.listRow!)
    const at = rows.indexOf(key)
    return [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0)).reverse()].find((other) => !keys.includes(other)) ?? null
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
  const [taking, setTaking] = useState<'png' | 'svg' | 'print' | null>(null)
  const take = async (as: 'png' | 'svg' | 'print'): Promise<void> => {
    setProblem(null)
    // what is taken along is the whole map, so whoever takes it sees all of it first
    if (isAround) { setIsWhole(true); return setTaking(as) }
    if (as === 'png') {
      const png = await picture.current?.png(foot())
      return png ? savePng(png, fileName) : setProblem('png')
    }
    const svg = picture.current?.svg(title, foot())
    if (!svg) return
    if (as === 'svg') saveSvg(svg, fileName)
    else await printSvg(svg, title).catch(() => setProblem('png'))
  }

  const takes = useRef(take)
  useEffect(() => { takes.current = take })
  useEffect(() => {
    if (taking === null || isAround) return
    setTaking(null)
    void takes.current(taking)
  }, [taking, isAround])

  if (entries.length === 0) return <>{editing.bar}{editing.over}{editing.hasCard && <div className="mx-auto max-w-md p-3">{editing.card}</div>}{empty ?? <EmptyMap />}</>

  const boxes = new Map(graph.boxes.map((box) => [box.key, box]))
  const groups = new Map(scene.boxes.filter(({ holds }) => holds !== undefined).map((box) => [box.key, box]))
  /** Who has it open, for whoever does not see the faces. */
  const openedBy = (at: readonly Looker[] = []): string[] => {
    return at.length === 0 ? [] : [at.length === 1 ? t('companyMap.graph.lookers.opened', { name: at[0]!.name ?? t('companyMap.graph.lookers.nameless') }) : t('companyMap.graph.lookers.openedByMany', { count: at.length })]
  }
  const signsOf = (key: string): string[] => [...(way.lit.has(key) ? [t('companyMap.graph.way.on')] : []), ...openedBy(lookers.people.filter(({ open }) => open[0] === key))]
  const labelOf = (key: string): string => {
    const box = boxes.get(key)
    const closed = groups.get(key)
    if (closed) return t('companyMap.graph.group.unfold', { name: `${closed.title}, ${closed.under}` })
    if (!box) return t('companyMap.graph.group.fold', { name: scene.groups.find((one) => one.key === key)?.title ?? '' })
    return [boxWords(t, box, joined.get(key), names), ...(way.lit.has(key) ? [t('companyMap.graph.way.on')] : []), ...openedBy(faces.get(key))].join(', ')
  }
  const tipOf = (mark: MapMark): string[] => {
    if (mark.is === 'group' || groups.has(mark.key)) return [labelOf(mark.key)]
    const box = boxes.get(mark.key)
    if (box) return [nameOf(box.entry), underOf(t, box, names), stateWord(t, box.state, box.entry), ...openedBy(faces.get(mark.key))]
    const line = graph.lines.find(({ key }) => key === mark.key)
    const [from, to] = [boxes.get(line?.from ?? ''), boxes.get(line?.to ?? '')]
    if (!line || !from || !to) return []
    return line.entry ? [`${nameOf(from.entry)} ${nameOf(line.entry)} ${nameOf(to.entry)}`, stateWord(t, line.state, line.entry)] : line.kind === 'about' ? [`${nameOf(from.entry)} ${t('companyMap.graph.speaks', { titles: nameOf(to.entry) })}`] : []
  }

  /** The entry at which the keyboard is: a box, a row of the list, or the card of the open one. Keys of one letter are for these places only, and for none where somebody writes. */
  const placeOf = (target: EventTarget | null): { key: string | null; at(): { x: number; y: number } } | null => {
    const where = target instanceof Element ? target.closest<HTMLElement>('[data-stop], [data-list-row], [data-proposal-line], [data-map-entry], [data-map-picture], [data-map-around], [data-map-list]') : null
    if (!where) return null
    const { stop, listRow, proposalLine } = where.dataset
    return {
      key: stop ?? listRow ?? proposalLine ?? (where.matches('[data-map-entry]') ? wanted.entry : null),
      at: () => { const { left, bottom, width, height } = where.getBoundingClientRect(); return stop === undefined ? { x: left + 24, y: bottom - Math.max(height - 40, 0) } : { x: left + width / 2, y: bottom } },
    }
  }
  /** Somebody asks for the keys, or has enough of them. */
  const toKeys = (isOn: boolean): void => {
    keepKeys(isOn)
    setHasKeys(isOn)
    const { activeElement: now } = document
    isNewKeys.current = isOn
    if (isOn) keysFrom.current = now
    // whoever was somewhere else all the time stays there
    else if (!now?.closest('[data-map-keys]')) return
    else if (keysFrom.current instanceof HTMLElement && keysFrom.current.isConnected) keysFrom.current.focus()
    else if (wanted.entry !== null) focusOn(wanted.entry)
    else keysButton.current?.focus()
  }
  /** The same as a list, or as a picture, at the same entry. */
  const turn = (key: string | null): void => {
    setTurned({ key })
    change({ isList: !wanted.isList }, true)
  }
  /** Of a button that goes away with its press: whoever pressed it with a key goes on where it leads, and is not lost at the top of the page. */
  const turnBy = ({ detail }: MouseEvent): void => (detail === 0 ? turn(wanted.entry) : change({ isList: !wanted.isList }, true))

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
  const shut = <button type="button" aria-label={t('companyMap.graph.filter.close')} onClick={() => setLying(null)} className={SHUT} data-close-show=""><X aria-hidden="true" className="size-4" /></button>
  const keys = hasKeys && <KeysCard mayChange={editing.mayChange} mayDecide={deciding.count > 0} headingRef={keysHeading} end={<button type="button" aria-label={t('companyMap.graph.keys.close')} onClick={() => toKeys(false)} className={SHUT} data-close-keys=""><X aria-hidden="true" className="size-4" /></button>} />
  const changes = editing.hasCard && editing.card
  const proposals = deciding.listOf(isWide ? undefined : shut)
  const sheet = isWide ? null
    : keys ? keys
    : lying === 'changes' && changes ? <div className="relative">{changes}<div className="absolute end-2.5 top-2.5">{shut}</div></div>
    : isOpen ? (deciding.done ? <div className="flex flex-col gap-1.5">{deciding.done}{entry}</div> : entry)
    : lying === 'proposals' && proposals ? proposals
    : isChoosing ? show(shut) : way.card
  /** While somebody looks for the other end of a link or of a way on a phone, everything that it can be stands there, and not only what is near. */
  const isPickList = isAround && (isPicking || way.isAsking)
  /** Where there is little room, the field, what it looks through and the buttons stand below each other, and nothing lies over something else. Only the picture has all of the room. */
  const isStacked = isAround || (!isWide && wanted.isList)
  // what somebody has just asked for stands first: their changes, or the entry
  const beside = [<Fragment key="way">{way.card}</Fragment>, <Fragment key="entry">{entry}</Fragment>, <Fragment key="changes">{changes}</Fragment>]
  if (lying === 'changes') beside.reverse()
  beside.push(<Fragment key="proposals">{proposals}</Fragment>)
  const inset = { top: 52, left: 0, right: sheet && isRoomy ? 344 : 0, bottom: 12 }
  // max-h-[60%] of the sheet, and the space below it
  const lid = sheet && !isRoomy ? 0.62 : 0

  const find = <FindField names={names} all={everything} shown={shownKeys} words={wanted.words} more={more} onWords={(words) => change({ words })} onFound={wanted.isList || isPickList ? null : (one) => findOne(graphKey(one))} className={isStacked ? 'min-w-0 flex-1' : 'w-60 max-w-full'} />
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
  const showButton = !isWide && <button type="button" className={BUTTON} aria-pressed={isChoosing && !isOpen} onClick={() => { setLying(!isChoosing || isOpen ? 'show' : null); if (isOpen) change({ entry: null }, true) }} title={t('companyMap.graph.show')} data-open-show=""><SlidersHorizontal aria-hidden="true" className="size-4" /><span>{t('companyMap.graph.show')}</span></button>
  const proposalsButton = !isWide && (deciding.count > 0 || lying === 'proposals') && (
    <button type="button" className={BUTTON} aria-pressed={lying === 'proposals' && !isOpen} onClick={() => { setLying(lying !== 'proposals' || isOpen ? 'proposals' : null); if (isOpen) change({ entry: null }, true) }} title={t('companyMap.graph.decide.open', { count: deciding.count })} data-open-proposals={deciding.count}>
      <ListChecks aria-hidden="true" className="size-4" /><span>{t('companyMap.graph.decide.open', { count: deciding.count, number: formatNumber(deciding.count) })}</span>
    </button>
  )
  const toGraph = <button type="button" className={BUTTON} title={t('companyMap.graph.asGraph')} onClick={turnBy} data-map-as="graph"><Waypoints aria-hidden="true" className="size-4" /><span>{t('companyMap.graph.asGraph')}</span></button>
  const list = wanted.isList && (
    <MapList
      graph={graph} folded={folded} by={wanted.by} words={wanted.words} more={more} all={entries.length} chosen={wanted.entry} near={turned?.key ?? null} names={names} signsOf={signsOf} hrefOf={hrefOfEntry}
      onGroup={toGroup} onByKeys={() => { withKeys.current = true }} nothing={nothing} isBare={isStacked} isInScrollingPage={isStacked && isLow}
    />
  )

  return (
    <div
      {...((isPicking || way.isAsking) && (wanted.isList || isPickList) && { onClickCapture: pickRow })}
      className={`flex h-full min-w-0 gap-3 p-3 ${isLow ? 'min-h-[24rem]' : 'min-h-[20rem]'}`} data-map-view={wanted.isList ? 'list' : 'graph'}
      onKeyDown={(event) => {
        // a dialog and a menu stand in the page elsewhere, but what is pressed in them comes by here
        if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('dialog, [role="menu"]') !== null)) return
        const isTyping = event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]') !== null
        const place = isTyping ? null : placeOf(event.target)
        if (!isTyping && editing.onKey(event.nativeEvent, place?.key != null ? { key: place.key, at: place.at } : null)) return event.preventDefault()
        if (place && place.key !== null && deciding.onKey(event.nativeEvent, place.key)) return event.preventDefault()
        if (place && event.key === '?' && !event.ctrlKey && !event.metaKey) {
          event.preventDefault()
          return toKeys(!hasKeys)
        }
        if (place && letterOf(event.nativeEvent) === 't') {
          event.preventDefault()
          return turn(place.key)
        }
        if (event.key !== 'Escape') return
        if (way.stop() || editing.stop() || stopPlacing()) event.preventDefault()
        else if (hasKeys && event.target instanceof Element && event.target.closest('[data-map-keys]')) {
          event.preventDefault()
          toKeys(false)
        }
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
        {way.banner || editing.banner || (placing !== null && mayMove && <PickBanner is="put" text={t('companyMap.graph.put.now', { title: titleOf(placing) ?? '' })} onStop={() => stopPlacing()} />)}
        {isStacked ? (
          // what is open stands below it, and on a tablet beside it
          <div className={isPhone ? 'contents' : 'flex min-h-0 min-w-0 flex-1 gap-2'}>
            <div className={isPhone ? 'contents' : 'flex min-h-0 min-w-0 flex-1 flex-col gap-2'}>
              <div className="flex min-w-0 items-center gap-2">{find}{isAround && end}</div>
              {isPickList ? (
                <MapList graph={ends} folded={NO_GROUPS} by={null} words={wanted.words} more={more} all={ends.boxes.reduce((sum, { parts }) => sum + 1 + parts.length, 0)} chosen={null} near={null} names={names} signsOf={signsOf} hrefOf={hrefOfEntry} onGroup={() => undefined} onByKeys={() => undefined} nothing={nothing} isBare isInScrollingPage={isLow} />
              ) : wanted.isList ? list : middle === null ? <div className="min-h-0 flex-1">{nothing}</div> : (
                <Suspense fallback={<div className="min-h-0 flex-1" />}>
                  <AroundView
                    handle={picture} graph={graph} middle={middle} chosen={wanted.entry} names={names} hues={hues} mine={own.keys} faces={faces} isInScrollingPage={isLow} labelOf={labelOf} tipOf={tipOf} onChoose={choose}
                    {...(editing.mayChange && { onMenu: (mark: MapMark, at: { x: number; y: number }) => editing.onMenu(mark, at, null) })}
                  />
                </Suspense>
              )}
              {(!sheet || isPickList || !isPhone) && (
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {wanted.isList && toGraph}
                  {isAround && !isPickList && <button type="button" className={BUTTON} onClick={() => setIsWhole(true)} data-map-near="false"><Waypoints aria-hidden="true" className="size-4" />{t('companyMap.graph.around.whole')}</button>}
                  {isAround && !isPickList && <button type="button" className={BUTTON} onClick={turnBy} data-map-as="list"><List aria-hidden="true" className="size-4" />{t('companyMap.graph.asList')}</button>}
                  {showButton}
                  {!isPickList && proposalsButton}
                </div>
              )}
            </div>
            {sheet && !isPickList && (
              <div className={`relative min-w-0 shrink-0 rounded-xl ${isPhone ? 'shadow-elev-2' : 'w-[21rem]'} ${isLow ? '' : `overflow-y-auto overscroll-contain ${!isPhone ? '' : isTall ? 'max-h-[85%]' : 'max-h-[45%]'}`}`} data-map-sheet={isPhone && isTall ? 'tall' : 'low'}>
                {sheet}
                {isPhone && !isLow && <div className="sticky bottom-0 flex justify-center bg-raised py-1"><button type="button" aria-expanded={isTall} onClick={() => setIsTall(!isTall)} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-label-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent" data-sheet-size="">{isTall ? <ChevronDown aria-hidden="true" className="size-4" /> : <ChevronUp aria-hidden="true" className="size-4" />}{t(isTall ? 'companyMap.graph.around.smaller' : 'companyMap.graph.around.larger')}</button></div>}
              </div>
            )}
          </div>
        ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div className="absolute inset-x-2.5 top-2.5 z-10 flex min-w-0 items-start justify-between gap-2" style={sheet && isRoomy ? { right: 344 } : undefined}>
            {find}
            <div className="flex shrink-0 gap-1.5">{wanted.isList ? toGraph : end}</div>
          </div>
          {wanted.isList ? list : (
            <MapPicture
              handle={picture} scene={scene} chosen={marked} way={way.lit} inset={inset} lid={lid} isInScrollingPage={isLow} canMove={mayMove} placing={placing}
              onKeys={() => { if (isWide && hasKeys === null) setHasKeys(true) }}
              labelOf={labelOf} tipOf={tipOf} onChoose={choose} onGroup={toGroup} onMoved={(key, to) => { setPlacing(null); void keepPlaces(new Map([[key, to]])) }}
              {...(rows && { rows, onNear: look })} faces={faces}
              {...(editing.mayChange && { canDraw: editing.canDraw, onDrawn: editing.onDrawn, onMenu: editing.onMenu })}
            >
              {scene.boxes.length === 0 && <div className="absolute inset-0 grid place-items-center">{nothing}</div>}
              <div className="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-1.25rem)] flex-wrap items-center gap-1.5">
                <button type="button" className={BUTTON} aria-label={t('companyMap.graph.closer')} title={t('companyMap.graph.closer')} onClick={() => picture.current?.closer(STEP)} data-map-closer=""><Plus aria-hidden="true" className="size-4" /></button>
                <button type="button" className={BUTTON} aria-label={t('companyMap.graph.farther')} title={t('companyMap.graph.farther')} onClick={() => picture.current?.closer(1 / STEP)} data-map-farther=""><Minus aria-hidden="true" className="size-4" /></button>
                <button type="button" className={BUTTON} aria-label={t('companyMap.graph.fitLabel')} onClick={() => picture.current?.showAll()} data-map-fit="">{t('companyMap.graph.fit')}</button>
                {isPhone && wanted.way === null && <button type="button" className={BUTTON} onClick={() => setIsWhole(false)} data-map-near="true"><Focus aria-hidden="true" className="size-4" />{t('companyMap.graph.around.near')}</button>}
                <button type="button" className={BUTTON} onClick={turnBy} data-map-as="list"><List aria-hidden="true" className="size-4" />{t('companyMap.graph.asList')}</button>
                {isRoomy && <button ref={keysButton} type="button" className={BUTTON} aria-pressed={hasKeys === true} aria-label={t('companyMap.graph.keys.title')} title={t('companyMap.graph.keys.title')} onClick={() => toKeys(!hasKeys)} data-open-keys=""><Keyboard aria-hidden="true" className="size-4" /></button>}
                {showButton}
                {proposalsButton}
              </div>
              {(isWide || (isRoomy && !sheet)) && <Legend graph={graph} />}
            </MapPicture>
          )}
          {sheet && <div className="absolute inset-x-1.5 bottom-1.5 z-10 max-h-[60%] overflow-y-auto overscroll-contain rounded-xl shadow-elev-2 sm:inset-x-auto sm:top-1.5 sm:right-1.5 sm:max-h-none sm:w-[21rem]" data-map-sheet="">{sheet}</div>}
        </div>
        )}
      </div>
      {/* In a low window the page scrolls, and the picture would be as high as all that stands beside it, with its boxes in the middle of that */}
      {isWide && <aside className={`-m-1 flex w-80 shrink-0 flex-col gap-3 overflow-y-auto p-1 ${isLow ? '[contain:size]' : ''}`} data-map-side="">{isOpen ? null : keys}{beside}{isOpen && keys}{show()}</aside>}
      {editing.bar}
      {editing.over}
      {deciding.over}
      <p role="status" className="sr-only" data-said-changes="">{changedByOthers}</p>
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
