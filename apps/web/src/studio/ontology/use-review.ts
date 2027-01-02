/**
 * How a person goes through the entries of a map (ONT-6), in a Studio project and in the company map: they decide about the one that is open,
 * and the next one opens. The focus follows what they do, and stays where it is when a page opens by its address.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { focusLater, tellElsewhere, useShown, useStillAt, type TakeFocus } from '../meanwhile'
import type { DecisionsHandle } from './Decisions'
import { entryName } from './entry-name'
import type { EntrySnapshot, EntryStore } from './entry-store'
import type { MapDecide, MapEntry, MapItem, MapKey } from './map-entry'
import type { MapStore } from './map-store'
import { useMapText } from './map-text'
import { mapProblem } from './map-words'
import { keyText, sameKey } from './place'

/** After these the person is done with the entry. After the others they look at the same one again. */
const GOES_ON: ReadonlySet<MapDecide['decision']> = new Set(['approve', 'reject', 'change', 'give', 'stop', 'take_out', 'want_out', 'keep'])

interface Done { words: string; key: MapKey | null }

export interface ReviewOptions<Entry extends MapEntry> {
  list: Pick<MapStore, 'nextAfter' | 'changed'>
  one: EntryStore<Entry>
  /** The entry that the address opens. */
  openKey: MapKey | null
  /** Something else than an entry is open beside the list. */
  hasPage: boolean
  /** The entry in the address at this moment: the person may have gone on while an answer was on its way. */
  inAddress(): MapKey | null
  hrefOf(key: MapKey): string
  /** Opens this entry, or none, beside the list as it is at this moment. */
  onOpen(key: MapKey | null): void
  /** Another order than the one of the list. */
  nextAfter?(key: MapKey): MapKey | null
  /** Whether the person looks at the entry again after this decision. */
  staysAfter?(decision: MapDecide['decision']): boolean
  /** Somebody decided here. `version`: what the decision made, where the map has versions. */
  onDecided?(entry: Entry, version: number | null): void
}

export interface Review<Entry extends MapEntry> {
  shown: EntrySnapshot<Entry>
  /** The entry of the address is read. */
  isShown: boolean
  /** What the person just did, for them to read and for a screen reader to say. */
  done: Done | null
  say(done: Done | null): void
  /** Everything is decided, or nothing is open any more after a decision. */
  isFinished: boolean
  heading: RefObject<HTMLHeadingElement>
  finished: RefObject<HTMLHeadingElement>
  decisions: RefObject<DecisionsHandle>
  /** The next thing that opens is what the person pressed for now. */
  move(focus?: TakeFocus): void
  /** Entries that the person chose, by `kind/id`, to approve them together. */
  chosen: ReadonlyMap<string, MapItem>
  choose(items: readonly MapItem[], isChosen: boolean): void
  /** False: it was not taken, and the page says why. */
  decide(about: Entry, body: MapDecide): Promise<boolean>
  /**
   * Saves a change of the entry that is open, and approves it when the person wants that. False: it was not saved. `stays`: one of several small decisions about this entry, such as whose
   * field counts. The person goes on with the next one of them, so neither another entry opens nor does the focus leave where it is.
   */
  change(content: Record<string, unknown>, approve: boolean, stays?: boolean): Promise<boolean>
  later(): void
  /** The page is still there. */
  isOpen(): boolean
}

export function useReview<Entry extends MapEntry>({ list, one, openKey, hasPage, inAddress, hrefOf, onOpen, nextAfter, staysAfter, onDecided }: ReviewOptions<Entry>): Review<Entry> {
  const t = useMapText()
  const shown = useSyncExternalStore(one.subscribe, one.getSnapshot, one.getSnapshot)
  const [chosen, setChosen] = useState<ReadonlyMap<string, MapItem>>(new Map())
  const [done, say] = useState<Done | null>(null)

  const openText = openKey && keyText(openKey)
  const opening = useRef(openKey)
  opening.current = openKey
  // When the person leaves the page, no entry is shown any more: what fails from then on is told elsewhere
  useShown(() => {
    void one.open(opening.current)
    return () => void one.open(null)
  }, [one, openText])

  const heading = useRef<HTMLHeadingElement>(null)
  const decisions = useRef<DecisionsHandle>(null)
  /** Of the last press, until the page shows what it was for. */
  const moving = useRef<TakeFocus | null>(null)
  const move = useCallback((focus = focusLater()) => { moving.current = focus }, [])
  /** `focus`: for what nobody here pressed for. */
  const arrive = useCallback((place: HTMLElement | null, focus: TakeFocus | null = null) => {
    (moving.current ?? focus)?.(place)
    moving.current = null
  }, [])
  const isShown = shown.entry !== null && sameKey(shown.entry, openKey)
  useEffect(() => {
    if (isShown) arrive(heading.current)
  }, [arrive, isShown, openText])
  const news = shown.was !== null || shown.refused !== null
  useEffect(() => { if (news) arrive(heading.current, focusLater(null)) }, [arrive, news])
  const finished = useRef<HTMLHeadingElement>(null)
  const isFinished = done !== null && openKey === null && !hasPage
  useEffect(() => { if (isFinished) arrive(finished.current, focusLater(null)) }, [arrive, isFinished])

  const isOpen = useStillAt('')
  const isAt = (key: MapKey) => isOpen() && sameKey(inAddress(), key)
  const goOn = async (from: MapKey, focus: TakeFocus) => {
    const next = nextAfter ? nextAfter(from) : await list.nextAfter(from)
    // The person may have gone on by themselves meanwhile, or changed what the list shows
    if (!isAt(from)) return
    move(focus)
    onOpen(next)
  }
  const choose = useCallback((items: readonly MapItem[], isChosen: boolean) => setChosen((all) => {
    const next = new Map(all)
    for (const item of items) {
      if (isChosen) next.set(keyText(item), item)
      else next.delete(keyText(item))
    }
    return next
  }), [])
  const took = (entry: Entry, version: number | null, waitsForOthers = false) => {
    list.changed(entry, waitsForOthers)
    choose([entry], false)
    onDecided?.(entry, version)
  }
  /** The person may be at another entry by the time of the answer, so what is decided about is said with it. */
  const send = (about: Entry, body: MapDecide) =>
    one.decide({ kind: about.kind, id: about.id }, body, (error) => tellElsewhere(t, error, { what: about.title.trim() || about.id, to: hrefOf(about), problemOf: mapProblem }))
  const decide = async (about: Entry, body: MapDecide, focus = focusLater(), stays = false): Promise<boolean> => {
    if (!stays) move(focus)
    const decided = await send(about, body)
    if (!decided) return false
    const { entry } = decided
    const isWaiting = body.decision === 'approve' && entry.state !== 'approved'
    say({ words: t(isWaiting ? 'studio.map.done.needsMore' : `studio.map.done.${body.decision}`, { title: entryName(entry) }), key: { kind: entry.kind, id: entry.id } })
    const goesOn = !stays && GOES_ON.has(body.decision) && !staysAfter?.(body.decision)
    if (goesOn) await goOn(entry, focus)
    took(entry, decided.version, isWaiting)
    if (!goesOn && !stays && isAt(entry)) arrive(heading.current)
    return true
  }
  const change = async (content: Record<string, unknown>, approve: boolean, stays = false): Promise<boolean> => {
    const { entry } = shown
    if (!entry) return false
    if (!approve) return decide(entry, { decision: 'change', revision: entry.revision, content }, undefined, stays)
    const focus = focusLater()
    if (!stays) move(focus)
    const changed = await send(entry, { decision: 'change', revision: entry.revision, content })
    if (!changed) return false
    const { blocks, digest, revision } = changed.entry
    if (blocks.length === 0 && digest) {
      await decide(changed.entry, { decision: 'approve', seen: digest, revision }, focus, stays)
      return true
    }
    // It is saved, and the page says what is still in the way
    say({ words: t('studio.map.done.change', { title: entryName(changed.entry) }), key: null })
    took(changed.entry, changed.version)
    if (isAt(entry)) arrive(heading.current)
    return true
  }
  const later = () => {
    if (!shown.entry) return
    say(null)
    void goOn(shown.entry, focusLater())
  }
  return { shown, isShown, done, say, isFinished, heading, finished, decisions, move, chosen, choose, decide: (about, body) => decide(about, body), change, later, isOpen }
}
