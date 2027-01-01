/**
 * The card of a tour, in a corner of the window in which it hides neither the place that it shows nor what has the focus, nor a field for a longer text, and else as few buttons as it can. It takes no focus by itself, waits while a
 * dialog is open, and goes when it is closed. F8 leads to it from anywhere on the page, and from it to the place of the step.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Guide, TourView } from './guide.ts'
import { type Corner, CORNERS, focusOn, freeCorner } from './place.ts'

const KEY = 'F8'
/** The second press of a double one comes this soon after the step that the first one has opened, and is not meant for it. */
const DOUBLE_MS = 500

/** The buttons of the card, by the name of their words. */
type Press = 'start' | 'later' | 'back' | 'next' | 'done' | 'goOn' | 'never' | 'close'
/**
 * What the card says itself. `progress`: "2 of 6". `offer`: how many steps there are, and where the tour is found later. `away`: at which step it waits, on a page
 * that is not on the way. `keys`: only heard, with the offer, how the card is reached. `stuck`: the page of the step is not there after ten seconds.
 */
export type TourSaid = Press | 'progress' | 'offer' | 'away' | 'keys' | 'reading' | 'stuck'
/** The words of the app, in its own language. */
export interface TourWords<Words extends string> {
  text(key: Words): string
  /** `number` and `of` stand in `progress`, `count` in `offer`, `number` in `away`, and `key` in `keys`. */
  say(name: TourSaid, values?: { number?: number; of?: number; count?: number; key?: string }): string
}

export interface TourCardProps<Words extends string, Need extends string> {
  guide: Guide<Words, Need>
  words: TourWords<Words>
  /** Reads a sentence out to whoever does not see the page. */
  say(sentence: string): void
}

const PLACES: Readonly<Record<Corner, string>> = { 'bottom-end': 'bottom-4 end-4', 'bottom-start': 'bottom-4 start-4', 'top-end': 'top-20 end-4', 'top-start': 'top-20 start-4' }
const CONTROLS = 'a[href], button, input, select, summary'
const SHAPE = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 py-1.5 text-label-sm font-semibold wrap-anywhere pointer-coarse:min-h-11'
const LOOKS = {
  main: `${SHAPE} bg-accent-solid text-on-accent hover:brightness-95 aria-disabled:cursor-default aria-disabled:opacity-50`,
  usual: `${SHAPE} border border-subtle bg-paper hover:bg-fill-hover aria-disabled:cursor-default aria-disabled:opacity-50`,
  link: `${SHAPE} text-accent hover:underline ms-auto`,
}

const heardOf = <Words extends string>(view: TourView<Words>, words: TourWords<Words>): string | null => {
  if (view.kind === 'none') return null
  const title = words.text(view.tour.title)
  if (view.kind === 'offer') return [title, words.text(view.tour.about), words.say('offer', { count: view.count }), words.say('keys', { key: KEY })].join(' ')
  if (view.kind === 'away') return `${title}. ${words.say('away', { number: view.number })}`
  if (view.says === null) return view.isStuck ? words.say('stuck') : null
  return `${title}, ${words.say('progress', { number: view.number, of: view.count })}. ${words.text(view.says)}`
}

/** The page's own heading, or its content. */
const pageStart = (): HTMLElement | null => document.querySelector<HTMLElement>('main h1[tabindex]') ?? document.querySelector('main')

export function TourCard<Words extends string, Need extends string>({ guide, words, say }: TourCardProps<Words, Need>) {
  const view = useSyncExternalStore(guide.subscribe, guide.get, guide.get)
  const card = useRef<HTMLElement>(null)
  const main = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [corner, setCorner] = useState<Corner>(CORNERS[0])
  /** After a press in the card the focus stays in it, also when another page has opened. */
  const goesOnHere = useRef(false)
  const isShown = view.kind !== 'none'
  const at = view.kind === 'step' ? view.step : view.kind
  const isReading = view.kind === 'step' && view.says === null

  const latest = useRef(words)
  latest.current = words
  const heard = heardOf(view, words)
  useEffect(() => {
    const sentence = heardOf(guide.get(), latest.current)
    if (sentence !== null) say(sentence)
    // the words of another language are no other sentence
  }, [at, heard === null, isReading])

  const cameAt = useRef(0)
  // Each step begins in the first corner, and the card leaves it when something lies under it
  useLayoutEffect(() => {
    setCorner(CORNERS[0])
    cameAt.current = performance.now()
  }, [at])
  useLayoutEffect(() => {
    if (!isShown) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const own = card.current
      if (!own) return
      const box = own.getBoundingClientRect()
      // read now: on a slow computer the card can be gone when the corner is chosen
      const isRightToLeft = getComputedStyle(own).direction === 'rtl'
      const focused = document.activeElement
      const controls = () => [...document.querySelectorAll(CONTROLS)].filter((one) => !own.contains(one)).map((one) => one.getBoundingClientRect())
      const on = focused !== document.body && !own.contains(focused) ? focused : null
      // on a phone there is often no corner for both: whoever goes on with the keyboard looks at what has the focus, everybody else at the place
      const first = on?.matches(':focus-visible') ? [on, guide.at()] : [guide.at(), on]
      const boxes = [...first, ...document.querySelectorAll('textarea')].filter((one) => one !== null).map((one) => one.getBoundingClientRect())
      setCorner((now) => freeCorner(box, boxes, { width: document.documentElement.clientWidth, height: window.innerHeight }, { first: now, isRightToLeft, controls }))
    }
    const soon = (): void => void (frame ||= requestAnimationFrame(measure))
    measure()
    // a page that is drawn anew, or a list that grows, moves the place and says nothing of it
    const again = setInterval(soon, 400)
    const tells = [guide.subscribe(soon), () => clearInterval(again)]
    for (const event of ['scroll', 'resize', 'focusin'] as const) {
      window.addEventListener(event, soon, { capture: true, passive: true })
      tells.push(() => window.removeEventListener(event, soon, { capture: true }))
    }
    return () => {
      cancelAnimationFrame(frame)
      for (const end of tells) end()
    }
  }, [guide, isShown, at])

  useEffect(() => {
    if (!isShown) return
    const press = (event: KeyboardEvent): void => {
      if (event.key !== KEY || event.defaultPrevented) return
      event.preventDefault()
      const place = guide.at() ?? pageStart()
      if (!card.current?.contains(document.activeElement)) main.current?.focus()
      else if (place) focusOn(place)
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [guide, isShown])

  useEffect(() => {
    const { isAsked } = guide
    if (!(goesOnHere.current || isAsked) || !isShown || isReading) return
    goesOnHere.current = guide.isAsked = false
    const { activeElement: now } = document
    // whoever types by now, or was led to a field, stays there
    if (isAsked || now === null || now === document.body || now.matches('main, h1, h2, [tabindex="-1"]')) main.current?.focus({ preventScroll: true })
  }, [guide, view, isShown, isReading])

  if (view.kind === 'none') return null
  const goes = (act: () => void) => () => {
    goesOnHere.current = true
    act()
  }
  /** The card goes, and the focus does not go with it. */
  const ends = (act: () => void) => () => {
    const place = guide.at() ?? pageStart()
    act()
    if (place) focusOn(place)
  }
  const close = ends(() => guide.close())
  const press = (name: Press, look: keyof typeof LOOKS, act: () => void, isOff = false): ReactNode => (
    <button key={name} ref={look === 'main' ? main : undefined} type="button" className={LOOKS[look]} data-tour-press={name} aria-disabled={isOff || undefined} onClick={({ detail }) => { if (detail < 2 || performance.now() - cameAt.current > DOUBLE_MS) act() }}>{words.say(name)}</button>
  )
  const never = press('never', 'link', ends(() => guide.finish(true)))
  const title = words.text(view.tour.title)
  const [head, text, buttons] = view.kind === 'offer'
    ? [title, `${words.text(view.tour.about)} ${words.say('offer', { count: view.count })}`, [press('start', 'main', () => guide.take(view.tour.id)), press('later', 'usual', close), never]]
    : [
        `${words.say('progress', { number: view.number, of: view.count })} · ${title}`,
        view.kind === 'away' ? words.say('away', { number: view.number }) : view.says === null ? words.say(view.isStuck ? 'stuck' : 'reading') : words.text(view.says),
        view.kind === 'away'
          ? press('goOn', 'main', goes(() => guide.goOn()))
          : [press('back', 'usual', goes(() => guide.back()), view.isFirst), view.isLast ? press('done', 'main', ends(() => guide.finish())) : press('next', 'main', goes(() => guide.next()), !view.hasNext), never],
      ]
  return createPortal(
    <section
      ref={card}
      aria-labelledby={id}
      aria-keyshortcuts={KEY}
      data-tour-card={view.kind}
      data-tour-step={view.kind === 'step' ? view.step : undefined}
      data-tour-corner={corner}
      className={`fixed z-panel w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-accent bg-paper p-4 text-label text-foreground shadow-elev-3 in-[:root:is([data-keyboard],.has-keyboard)]:hidden print:hidden ${PLACES[corner]}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
    >
      <div className="flex items-start gap-2">
        <h2 id={id} className="min-w-0 flex-1 text-label font-semibold wrap-anywhere">{head}</h2>
        <button type="button" aria-label={words.say('close')} title={words.say('close')} data-tour-press="close" onClick={close} className="-me-2 -mt-2 inline-flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-fill-hover pointer-coarse:size-11">
          {/* one of lucide alone would bring the code of all of them into the Console, which has none */}
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-4"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
      <p className="mt-1 wrap-anywhere" aria-busy={isReading || undefined}>{text}</p>
      {view.kind !== 'offer' && (
        <div aria-hidden="true" className="mt-3 h-1.5 overflow-hidden rounded-full bg-fill-selected">
          <div data-tour-bar="" className="h-full rounded-e-full bg-accent-solid" style={{ width: `${(view.number / view.count) * 100}%` }} />
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">{buttons}</div>
    </section>,
    document.body,
  )
}
