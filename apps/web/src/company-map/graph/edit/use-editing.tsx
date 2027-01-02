/**
 * Changing the map in the picture (GRF-2, docs/cloud/company-map-graph.md): what somebody has changed so far, what they are about to do, and the parts of the page that belong to it.
 * The dialogs are loaded with the first one that is opened.
 */
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { inForce, isFull, takeOut, takeOutStep } from '@nexgile/agent-ontology/edit'
import type { MapMark, Place } from '@nexgile/agent-picture/map'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { latinOf } from '@nexgile/ui/letter-key'
import { SecondaryButton } from '../../../pages/page-parts'
import { sessionStore } from '../../../shell/session'
import { letterOf } from '../../../specs/menu/letter-keys'
import { MapWords } from '../../../studio/ontology/map-text'
import { isGroup, keepUnsent, unsentOf } from '../../../studio/unsent'
import { useSources } from '../../sources'
import { COMPANY_WORDS } from '../../words'
import type { MapAnswer, MapView, Places } from '../source'
import { PickBanner } from '../PickBanner'
import type { Own } from '../picture'
import { nameOf } from '../words'
import { type About, NOTHING_ABOUT, readAbout } from './about'
import { ActsButton, MenuAt } from './BoxMenu'
import { Changes, stepWords } from './Changes'
import { Desk, type DeskState } from './desk'
import { deskCalls } from './desk-calls'
import { DeskBar } from './DeskBar'
import { type Act, type Doing, type GraphEditing, isDoing, isEnd } from './editing'
import { namesWith, withChanges } from './entries'
import { NameForm } from './NameForm'

const Dialogs = lazyPart(() => import('./Dialogs'))

export interface EditingAt {
  answer: MapAnswer
  /** Reads the map again, and is done when the picture has it. */
  again(keys?: readonly string[]): Promise<void>
  /** The open entry. */
  open: string | null
  /** Null: closes what is open. */
  onOpen(key: string | null): void
  /** These are about to go from the picture, and whoever took them out was at the first one. */
  onGone(keys: readonly string[]): void
  /** Begins to put a box somewhere else. Null: its place is not theirs to change, or it has none here. */
  putOf(key: string): (() => void) | null
  hrefOf(key: string): string
  waitingHref: string
  /** Somebody wants to see what they have changed. */
  onShowChanges(): void
}
export interface Editing {
  /** The entries as they are after the changes. */
  entries: readonly GraphEntry[]
  names: MapAnswer['names']
  own: Own
  /** They may change something here. */
  mayChange: boolean
  /** There is something to say about changes. */
  hasCard: boolean
  /** In the middle of a link or a join, the next box is the other one. True: this press was about that. */
  pick(key: string): boolean
  isPicking: boolean
  /** True: something was there to end. */
  stop(): boolean
  canDraw(key: string): boolean
  onDrawn(from: string, to: string): void
  onMenu(mark: MapMark | null, at: { x: number; y: number }, place: Place | null): void
  /** Puts these boxes there, where they are this person's own. What is left is for everybody. */
  placeOwn(view: MapView, places: Places): Places
  /** `on`: the entry at which the keyboard is, and the place for a menu. True: the key was for this. */
  onKey(event: Pressed, on: { key: string; at(): { x: number; y: number } } | null): boolean
  /** In the head of the page. */
  bar: ReactNode
  /** Above the picture. */
  banner: ReactNode
  card: ReactNode
  /** Menus and dialogs. */
  over: ReactNode
  /** Beside the open entry. */
  actsOf(entry: GraphEntry): ReactNode
  formOf(entry: GraphEntry): ReactNode
  /** The open entry as this person has changed it. Null: they have not. */
  mine: { calls: ReturnType<typeof deskCalls>; isNew: boolean } | null
  /** Somebody has changes of this entry on the desk that are not saved. */
  isChanged(key: string): boolean
  /** What a menu of the entry does. */
  act(entry: GraphEntry, what: Act): void
}

type Pressed = Parameters<typeof letterOf>[0]

const NOBODY: DeskState = { base: new Map(), now: new Map(), work: { steps: [], at: 0 }, nets: [], note: '', clashes: new Map(), meanwhile: null, saving: null, problem: null, wrong: [], outcome: null, lag: [], isLoose: false }
const NO_DESK = { subscribe: () => () => undefined, getSnapshot: () => NOBODY }
type OwnPlaces = Partial<Record<MapView, Record<string, Place>>>
const isPlaces = (kept: unknown): kept is OwnPlaces => isGroup(kept) && Object.values(kept).every((places) => isGroup(places) && Object.values(places).every((place) => isGroup(place) && typeof place.x === 'number' && typeof place.y === 'number'))

export function useEditing(edit: GraphEditing | undefined, { answer, again, open, onOpen, onGone, putOf, hrefOf, waitingHref, onShowChanges }: EditingAt): Editing {
  const { t } = useTranslation()
  const reads = useRef(again)
  reads.current = again
  const desk = useMemo(() => (edit ? new Desk(edit, (keys) => reads.current(keys)) : null), [edit])
  const store = desk ?? NO_DESK
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const { work, nets, lag, saving, outcome } = state
  const steps = inForce(work)
  const mayChange = desk !== null && answer.mayWrite

  // --- What is known beside the entries ---------------------------------------------------------------------------------------------------------
  const [about, setAbout] = useState<About | null>(null)
  const asked = useRef<Promise<About> | null>(null)
  const askAbout = useCallback((): Promise<About> => {
    if (!edit) return Promise.resolve(NOTHING_ABOUT)
    const reading = (asked.current ??= readAbout(edit.calls))
    reading.then((found) => { if (asked.current === reading) setAbout(found) }, () => { if (asked.current === reading) asked.current = null })
    return reading
  }, [edit])
  useEffect(() => { asked.current = null; setAbout(null) }, [edit])
  const hasWork = work.steps.length > 0
  useEffect(() => { if (mayChange) void askAbout().catch(() => undefined) }, [mayChange, askAbout])
  const [last, setLast] = useState<number | null>(null)
  const isAlone = about?.isAlone === true
  useEffect(() => {
    if (!edit || !isAlone || !hasWork) return
    const stop = new AbortController()
    edit.lastVersion(stop.signal).then((number) => { if (!stop.signal.aborted) setLast(number) }, () => { if (!stop.signal.aborted) setLast(null) })
    return () => stop.abort()
  }, [edit, isAlone, hasWork])

  // what was sent before a reload or before the line was lost, and what others did meanwhile
  useEffect(() => {
    if (!desk) return
    desk.goOn()
    window.addEventListener('online', desk.goOn)
    return () => window.removeEventListener('online', desk.goOn)
  }, [desk])
  const entriesNow = answer.entries
  useEffect(() => { void desk?.look().catch(() => undefined) }, [desk, entriesNow])

  // --- The picture with the changes ---------------------------------------------------------------------------------------------------------------
  const entries = useMemo(() => withChanges(entriesNow, nets, lag), [entriesNow, nets, lag])
  // whoever writes the first entry of theirs is responsible for it, and nobody has told the page yet what they are called
  const user = useSyncExternalStore(sessionStore.subscribe, sessionStore.snapshot).session?.user
  const { all: sources } = useSources()
  const names = useMemo(() => (edit && user ? namesWith(answer.names, user, sources ?? []) : answer.names), [edit, user, sources, answer.names])
  const keep = edit ? `map.${edit.name}.graph` : ''
  const [places, setPlaces] = useState<OwnPlaces>(() => (edit ? (unsentOf(`${keep}.places`, isPlaces) ?? {}) : {}))
  const there = useMemo(() => new Set<string>(entriesNow.map(graphKey)), [entriesNow])
  const keepPlaces = (next: OwnPlaces): void => {
    setPlaces(next)
    keepUnsent(`${keep}.places`, Object.values(next).some((some) => Object.keys(some).length > 0) ? next : null)
  }
  const own = useMemo<Own>(() => ({ keys: new Set(nets.map(({ key }) => key)), places: Object.fromEntries(Object.entries(places).map(([view, some]) => [view, new Map(Object.entries(some))])) }), [nets, places])
  // the map gives a new entry another id when somebody else has it: its box stays where it is
  useEffect(() => {
    const ids = new Map<string, string>((outcome?.saved.entries ?? []).flatMap(({ kind, id, was }) => (was === null || was === id ? [] : [[`${kind}/${was}`, `${kind}/${id}`] as const])))
    if (ids.size > 0) keepPlaces(Object.fromEntries(Object.entries(places).map(([view, some]) => [view, Object.fromEntries(Object.entries(some).map(([key, place]) => [ids.get(key) ?? key, place]))])))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each answer
  }, [outcome])
  const placeOwn = (view: MapView, moved: Places): Places => {
    const [mine, others] = [new Map([...moved].filter(([key]) => desk !== null && !there.has(key) && own.keys.has(key))), new Map(moved)]
    for (const key of mine.keys()) others.delete(key)
    // what is in the map by now has its place there
    if (mine.size > 0) keepPlaces({ ...places, [view]: { ...Object.fromEntries(Object.entries(places[view] ?? {}).filter(([key]) => !there.has(key))), ...Object.fromEntries(mine) } })
    return others
  }

  // --- What somebody is about to do ----------------------------------------------------------------------------------------------------------------
  const [doing, setDoing] = useState<Doing | null>(() => (edit ? unsentOf(`${keep}.doing`, isDoing) : null))
  /** The entry whose name form has just closed. */
  const cameFrom = useRef<string | null>(null)
  const start = useCallback((next: Doing | null): void => { keepUnsent(`${keep}.doing`, next); setDoing(next) }, [keep])
  const [picking, setPicking] = useState<{ is: 'link' | 'join'; from: string } | null>(null)
  const [isNoEnd, setIsNoEnd] = useState(false)
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; entry: GraphEntry | null; place: Place | null; isByKeys?: true } | null>(null)
  const [looking, setLooking] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  const isAtEnd = isFull(work)
  const titleOf = (key: string): string => { const entry = entries.find((one) => graphKey(one) === key); return entry ? nameOf(entry) : '' }
  const openEntry = open === null ? null : (entries.find((one) => graphKey(one) === open) ?? null)

  const pickFor = (is: 'link' | 'join', from: string): void => { setIsNoEnd(false); setPicking({ is, from }) }
  const pick = (key: string): boolean => {
    if (!picking) return false
    if (!isEnd(key) || (picking.is === 'join' && key === picking.from)) { setIsNoEnd(true); return true }
    setPicking(null)
    start(picking.is === 'link' ? { is: 'link', from: picking.from, to: key } : { is: 'join', into: key, from: picking.from })
    return true
  }
  const gone = (out: readonly string[]): void => { onGone(out); if (open !== null && out.includes(open)) onOpen(null) }
  const look = useRef<AbortController | null>(null)
  useEffect(() => () => look.current?.abort(), [])
  /** With nothing that hangs on it, it goes at once: Undo brings it back. */
  const out = async (key: string): Promise<void> => {
    if (!desk) return
    look.current?.abort()
    const stop = (look.current = new AbortController())
    setLooking(key)
    try {
      await desk.read([key], stop.signal)
      const { now } = desk.getSnapshot()
      if (stop.signal.aborted || !now.has(key)) return
      const plan = takeOut(now, [key])
      if (plan.effects.length > 0 || desk.closedIn(plan).length > 0) return start({ is: 'out', key })
      if (desk.step((map, id) => takeOutStep(map, key, id))) gone([key])
    } catch {
      if (!stop.signal.aborted) start({ is: 'out', key })
    } finally {
      if (look.current === stop) setLooking(null)
    }
  }
  const act = (entry: GraphEntry, what: Act, other?: GraphEntry): void => {
    const key = graphKey(entry)
    setPicking(null)
    if (isAtEnd || saving !== null) return onShowChanges()
    if (what === 'name') { if (open !== key) onOpen(key); return start({ is: 'name', key }) }
    if (what === 'out') return void out(key)
    if (what === 'link') return pickFor('link', key)
    if (what === 'join') return other ? start({ is: 'join', into: graphKey(other), from: key }) : pickFor('join', key)
    start({ is: what, key })
  }
  const make = (kind: CompanyMapKind, place: Place | null = null): void => { setPicking(null); if (isAtEnd || saving !== null) onShowChanges(); else start({ is: 'new', kind, place, first: null }) }

  const save = async (): Promise<void> => {
    if (!desk) return
    onShowChanges()
    const found = await askAbout().catch(() => null)
    await desk.save(found?.isAlone === true)
    setLast((before) => desk.getSnapshot().outcome?.saved.version?.number ?? before)
  }
  /** What is open may go with a step that is taken back or made again: then nobody is told that it is not in the map. */
  const closeGone = (): void => {
    if (!desk || open === null || openEntry === null) return
    const net = desk.getSnapshot().nets.find(({ key }) => key === open)
    if (net ? net.after === null : !there.has(open)) gone([open])
  }
  const undo = (): void => { const step = steps.at(-1); if (!desk || !step || saving !== null) return; desk.undo(); closeGone(); setSaid(t('companyMap.graph.edit.undone', { what: stepWords(t, step.what) })) }
  const redo = (): void => { const step = work.steps[work.at]; if (!desk || !step || saving !== null) return; desk.redo(); closeGone(); setSaid(t('companyMap.graph.edit.redone', { what: stepWords(t, step.what) })) }

  // each step is said once it is taken. Undo and Redo say it in their own words
  const taken = useRef(work)
  useEffect(() => {
    const before = taken.current
    taken.current = work
    const step = work.steps[work.at - 1]
    if (step && work.at > before.at && work.steps !== before.steps && !before.steps.includes(step)) setSaid(t('companyMap.graph.edit.taken', { what: stepWords(t, step.what) }))
    // saved, or all of it taken back: "not saved yet" stays nowhere for somebody who reads the page with a screen reader
    else if (work.at === 0 && before.at > 0 && work.steps !== before.steps) setSaid('')
  }, [work, t])

  const change = open === null ? undefined : nets.find(({ key }) => key === open)
  const isNew = change?.before === null
  const changed = change?.after ?? null
  // a new object when the text changes, so that what it says is read again
  const mine = useMemo(() => (edit && desk && changed ? { calls: deskCalls(edit.calls, desk), isNew } : null), [edit, desk, changed, isNew])

  const isChanged = (key: string): boolean => nets.some((net) => net.key === key)
  const nothing = { entries, names, own, mayChange, isChanged, act, hasCard: false, pick, isPicking: false, stop: () => false, canDraw: () => false, onDrawn: () => undefined, onMenu: () => undefined, placeOwn, onKey: () => false, bar: null, banner: null, card: null, over: null, actsOf: () => null, formOf: () => null, mine }
  const isSaid = outcome !== null || state.meanwhile !== null
  if (!edit || !desk || (!mayChange && !hasWork && !isSaid)) return nothing
  const dialog = doing !== null && doing.is !== 'name' ? doing : null
  return {
    ...nothing,
    hasCard: hasWork || isSaid || saving !== null,
    isPicking: picking !== null,
    stop: () => { const was = picking !== null || looking !== null; setPicking(null); look.current?.abort(); setLooking(null); return was },
    canDraw: (key) => mayChange && isEnd(key),
    onDrawn: (from, to) => { setPicking(null); if (isAtEnd || saving !== null) onShowChanges(); else start({ is: 'link', from, to }) },
    onMenu: (mark, at, place) => {
      const entry = mark === null ? null : (entries.find((one) => graphKey(one) === mark.key) ?? null)
      if (mayChange && (mark === null || entry !== null)) setMenu({ at, entry, place })
    },
    onKey: (event, on) => {
      const { ctrlKey, metaKey, altKey, shiftKey } = event
      if ((ctrlKey || metaKey) && !altKey) {
        const letter = latinOf(event)
        if (letter === 'z' && !shiftKey && steps.length > 0) { undo(); return true }
        if (((letter === 'z' && shiftKey) || (letter === 'y' && !shiftKey)) && work.at < work.steps.length) { redo(); return true }
        return false
      }
      const letter = letterOf(event)
      const entry = letter === null || on === null || !mayChange ? undefined : entries.find((one) => graphKey(one) === on.key)
      if (!entry) return false
      if (letter === 'm') { setMenu({ at: on!.at(), entry, place: null, isByKeys: true }); return true }
      if ((letter !== 'l' && letter !== 'j') || !isEnd(on!.key)) return false
      act(entry, letter === 'l' ? 'link' : 'join')
      return true
    },
    bar: (
      <>
        <DeskBar state={state} version={isAlone && last !== null ? last + 1 : null} mayNew={mayChange} onShow={onShowChanges} onSave={() => void save()} onUndo={undo} onRedo={redo} onNew={(kind) => make(kind)} />
        <p role="status" className="sr-only" data-desk-said="">{said}</p>
      </>
    ),
    banner: (picking || looking !== null) && (
      <PickBanner
        is={picking?.is ?? ''} text={picking ? t(`companyMap.graph.edit.pick.${picking.is}`, { title: titleOf(picking.from) }) : t('companyMap.graph.edit.looking', { title: titleOf(looking!) })}
        problem={picking !== null && isNoEnd && t('companyMap.graph.edit.pick.notThis')} onStop={() => { setPicking(null); look.current?.abort(); setLooking(null) }}
      >
        {picking?.is === 'link' && <SecondaryButton onClick={() => pick(picking.from)} data-pick-itself="">{t('companyMap.graph.edit.pick.itself')}</SecondaryButton>}
      </PickBanner>
    ),
    card: (
      <MapWords.Provider value={COMPANY_WORDS}>
        <Changes desk={desk} state={state} editing={edit} isAlone={isAlone} isFull={isAtEnd} hrefOf={hrefOf} waitingHref={waitingHref} onSave={() => void save()} onCompare={() => start({ is: 'compare' })} />
      </MapWords.Provider>
    ),
    over: (
      <>
        {menu && <MenuAt at={menu.at} isByKeys={menu.isByKeys === true} entry={menu.entry} open={openEntry} onPut={menu.entry && putOf(graphKey(menu.entry))} onAct={act} onNew={(kind) => make(kind, menu.place)} onClosed={() => setMenu(null)} />}
        {dialog && (
          <Suspense fallback={null}>
            <MapWords.Provider value={COMPANY_WORDS}>
              <Dialogs
                key={JSON.stringify(dialog)} doing={dialog} desk={desk} state={state} editing={edit} about={about ?? NOTHING_ABOUT} names={names}
                onInstead={(next) => start(next)} onClose={() => start(null)}
                onDone={(done) => {
                  start(null)
                  if (!done) return
                  if (done.key !== undefined && dialog.is === 'new' && dialog.place) keepPlaces({ ...places, none: { ...places.none, [done.key]: dialog.place } })
                  if (done.out) gone(done.out)
                  if (done.key !== undefined) onOpen(done.key)
                }}
              />
            </MapWords.Provider>
          </Suspense>
        )}
      </>
    ),
    actsOf: (entry) => mayChange && !(doing?.is === 'name' && doing.key === graphKey(entry)) && <ActsButton entry={entry} onPut={putOf(graphKey(entry))} onAct={(what) => act(entry, what)} isBack={() => { const is = cameFrom.current === graphKey(entry); cameFrom.current = null; return is }} />,
    formOf: (entry) => mayChange && doing?.is === 'name' && doing.key === graphKey(entry) && <MapWords.Provider value={COMPANY_WORDS}><NameForm key={doing.key} desk={desk} entry={doing.key} place={`${keep}.name.${doing.key}`} onDone={() => { cameFrom.current = doing.key; start(null) }} /></MapWords.Provider>,
  }
}
