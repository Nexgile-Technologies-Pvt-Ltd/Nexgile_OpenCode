/**
 * EAS-3: what a person sees of a walk through a list (`walk-store.ts`): "4 of 12", **Previous**, **Next** and their keys K and J. It stands in the
 * bar of a page (`PageBar`, `walk`) or in a line of its own over what is open, and what could not be read is said in the page (`WalkNote`).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { isBusyElsewhere } from '../../../shell/page-heading'
import { useSession } from '../../../shell/session'
import { isSomethingOpen, letterOf, LETTER_WAIT_MS, takesLetters } from '../../menu/letter-keys'
import { useLetterKeysOn } from '../../menu/menu-choices'
import { RingAround } from '../RingAround'
import { countOf, Walk, type WalkRef, type WalkSource, type WalkState, type Way } from './walk-store'
import './walk.css'

/** Of its own, not the one of the editor: a list that is gone through loads no editor (`first-load.test.ts`). */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** The walk through the list of `source`, which stands at `key`. Another `source` is another list. */
export function useWalk<Thing>(source: WalkSource<Thing>, key: string): [Walk<Thing>, WalkState] {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `stand` tells it of another key
  const walk = useMemo(() => new Walk(source, key), [source])
  useEffect(() => walk.stand(key), [walk, key])
  useEffect(() => () => walk.stop(), [walk])
  const state = useSyncExternalStore(walk.subscribe, walk.snapshot, walk.snapshot)
  return [walk, state]
}

/** The heading of what is open takes the focus when it comes, unless the person goes on with the buttons of the walk or is elsewhere. */
export function useTitleFocus<T extends HTMLElement>(isThere: boolean) {
  const heading = useRef<T>(null)
  useEffect(() => {
    if (isThere && !isBusyElsewhere(heading.current)) heading.current?.focus({ preventScroll: true })
  }, [isThere])
  return heading
}

const KEYS: Readonly<Record<string, Way>> = { j: 'after', k: 'before' }

/** J and K go on and back, as in a sheet beside a list. Not while the person writes, and not over a dialog, a menu or such a sheet. */
export function useWalkKeys(isOn: boolean, press: (way: Way) => void, isGoing: boolean): void {
  const latest = useRef({ press, isGoing })
  useEffect(() => void (latest.current = { press, isGoing }))
  useEffect(() => {
    if (!isOn) return
    // `G`, then a letter, opens a place of the project: that letter is no step
    let placeUntil = -Infinity
    const onKeyDown = (event: KeyboardEvent) => {
      const letter = letterOf(event)
      if (letter === null || takesLetters(event.target)) return
      const isOfPlace = event.timeStamp < placeUntil
      placeUntil = letter === 'g' && !event.repeat ? event.timeStamp + LETTER_WAIT_MS : -Infinity
      const way = KEYS[letter]
      if (!way || isOfPlace || isSomethingOpen() || document.querySelector('[data-side-sheet]')) return
      event.preventDefault()
      // a key that is held down goes on as fast as the page does
      if (event.repeat && latest.current.isGoing) return
      latest.current.press(way)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOn])
}

/** "4 of 12", or how many there are when what is open is not one of them. */
export function useWalkCount({ place }: WalkState): string | null {
  const { t } = useTranslation()
  if (!place) return null
  return place.isIn ? t('specs.walk.at', { at: formatNumber(place.ahead + 1), of: formatNumber(place.total) }) : t('specs.walk.outside', { count: place.total, n: formatNumber(place.total) })
}

/** The button with the focus, while the steps are taken away and drawn anew. */
let held: string | null = null

export interface WalkStepsProps {
  state: WalkState
  /** What the list is, for who does not see it: "Feedback: New, checkout". */
  label: string
  /** What is open now, once it is known: it is read out together with its place. */
  title: string | null
  onPress(way: Way): void
}

export function WalkSteps({ state, label, title, onPress }: WalkStepsProps) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [lettersOn] = useLetterKeysOn(session?.user.id ?? null)
  const count = useWalkCount(state)
  const nav = useRef<HTMLElement>(null)
  useWalkKeys(lettersOn, onPress, state.going !== null)
  // whoever goes on hears where they are; the title too, unless its heading has just taken the focus and is read by itself
  const [said, setSaid] = useState('')
  const started = useRef<string | null>(state.key)
  // some pages are drawn anew with each thing: the button that was pressed has the focus there too
  useBeforePaint(() => {
    if (held && isFocusLost()) {
      nav.current?.querySelector<HTMLElement>(`[data-walk-step="${held}"]`)?.focus({ preventScroll: true })
      started.current = null
    }
    held = null
    return () => {
      held = document.activeElement?.closest<HTMLElement>('[data-walk-step]')?.dataset.walkStep ?? null
      // no other steps came in this moment
      queueMicrotask(() => { held = null })
    }
  }, [])
  const { key, place } = state
  useEffect(() => {
    if (started.current === key || count === null) return
    const isRead = document.activeElement?.matches('h1, h2') === true
    setSaid(isRead || !title ? count : `${count}. ${title}`)
  }, [key, count, title])
  const step = (way: Way) => {
    const [Icon, words, letter, ref] = way === 'before' ? ([ChevronUp, t('specs.sheet.before'), 'K', place?.previous[0]] as const) : ([ChevronDown, t('specs.sheet.after'), 'J', place?.next[0]] as const)
    const isEnd = !place || countOf(place, way) <= 0
    const icon = state.going === way ? <RingAround><Icon className="size-4" /></RingAround> : <Icon aria-hidden="true" />
    return (
      <button
        type="button"
        className="page-bar-button walk-step"
        // not `disabled`: at the end of the list the focus stays on it
        aria-disabled={isEnd || undefined}
        aria-busy={state.going === way || undefined}
        aria-label={words}
        aria-keyshortcuts={lettersOn ? letter : undefined}
        title={hintOf(words, ref, lettersOn ? letter : null)}
        onClick={() => !isEnd && onPress(way)}
        data-walk-step={way}
      >
        {way === 'before' && icon}
        <span className="walk-words" aria-hidden="true">{words}</span>
        {way === 'after' && icon}
      </button>
    )
  }
  // in a narrow window the count gives the steps a line of their own
  const isOnTheWay = !place && state.failed !== 'list'
  const outside = place && !place.isIn ? t('specs.walk.outsideSays') : undefined
  return (
    <nav ref={nav} aria-label={t('specs.walk.label', { list: label })} className={`walk ${isOnTheWay ? 'max-sm:opacity-0' : ''}`} data-walk={place ? (place.isIn ? 'in' : 'outside') : 'unread'}>
      {count !== null && <span className="walk-count" title={outside} data-walk-count="">{count}</span>}
      {count !== null && outside && <span className="sr-only">{outside}</span>}
      {isOnTheWay && <span className="sm:hidden" data-answer-waits="" />}
      {step('before')}
      {step('after')}
      {lettersOn && <span className="walk-keys" aria-hidden="true" data-walk-keys="">{t('specs.walk.keys', { before: 'K', after: 'J' })}</span>}
      <span role="status" className="sr-only" data-walk-said="">{said}</span>
    </nav>
  )
}

const hintOf = (words: string, ref: WalkRef | undefined, letter: string | null) => `${ref?.title ? `${words}: ${ref.title}` : words}${letter ? ` (${letter})` : ''}`

/** What went wrong on the way, or that nothing is left, in the page where the person stays. */
export function WalkNote({ state, onPress, onLook, list }: { state: WalkState; onPress(way: Way): void; onLook(): void; list?: ReactNode }) {
  const { t } = useTranslation()
  const { failed, isDone } = state
  return (
    <div aria-live="polite" className="empty:sr-only" data-walk-note={failed ?? (isDone ? 'done' : '')}>
      {(failed !== null || isDone) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm">
          <span className="min-w-0 wrap-anywhere">{t(failed === null ? 'specs.walk.done' : failed === 'list' ? 'specs.walk.failed.list' : failed === 'after' ? 'specs.walk.failed.after' : 'specs.walk.failed.before')}</span>
          {failed === null ? list : <SecondaryButton className="min-h-9 text-label-sm pointer-coarse:min-h-11" onClick={() => (failed === 'list' ? onLook() : onPress(failed))} data-walk-again="">{t('specs.project.retry')}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}
