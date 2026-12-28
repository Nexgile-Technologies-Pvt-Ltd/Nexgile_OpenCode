/**
 * The card of a tour, in a corner of the window in which it hides neither the place that it shows nor what has the focus. It takes no focus by itself, waits while a
 * dialog is open, and goes when it is closed. F8 leads to it from anywhere on the page, and from it to the place of the step.
 */
import { X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Guide, TourView } from './guide.ts'
import { type Corner, CORNERS, focusOn, freeCorner } from './place.ts'

const KEY = 'F8'

/** What the app says in its own language. */
export interface TourWords<Words extends string> {
  text(key: Words): string
  /** `2 of 6`. */
  progress(number: number, count: number): string
  /** Under the offer: how many steps there are, and where the tour is found later. */
  offer(count: number): string
  /** Where the tour waits, on a page that is not on the way. */
  away(number: number): string
  /** Only heard, with the offer: how the card is reached. */
  keys(key: string): string
  reading: string
  /** The page of the step is not there after ten seconds. */
  stuck: string
  start: string
  later: string
  back: string
  next: string
  done: string
  goOn: string
  never: string
  close: string
}

export interface TourCardProps<Words extends string, Need extends string> {
  guide: Guide<Words, Need>
  words: TourWords<Words>
  /** Reads a sentence out to whoever does not see the page. */
  say(sentence: string): void
}

const PLACES: Readonly<Record<Corner, string>> = { 'bottom-end': 'bottom-4 end-4', 'bottom-start': 'bottom-4 start-4', 'top-end': 'top-20 end-4', 'top-start': 'top-20 start-4' }
const SHAPE = 'inline-flex min-h-9 items-center justify-center rounded-lg px-3 py-1.5 text-label-sm font-semibold wrap-anywhere pointer-coarse:min-h-11'
const LOOKS = {
  main: `${SHAPE} bg-accent-solid text-on-accent hover:brightness-95 aria-disabled:cursor-default aria-disabled:opacity-50`,
  usual: `${SHAPE} border border-subtle bg-paper hover:bg-fill-hover aria-disabled:cursor-default aria-disabled:opacity-50`,
  link: `${SHAPE} text-accent hover:underline ms-auto`,
}

const heardOf = <Words extends string>(view: TourView<Words>, words: TourWords<Words>): string | null => {
  if (view.kind === 'none') return null
  const title = words.text(view.tour.title)
  if (view.kind === 'offer') return [title, words.text(view.tour.about), words.offer(view.count), words.keys(KEY)].join(' ')
  if (view.kind === 'away') return `${title}. ${words.away(view.number)}`
  if (view.says === null) return view.isStuck ? words.stuck : null
  return `${title}, ${words.progress(view.number, view.count)}. ${words.text(view.says)}`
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

  // Each step begins in the first corner, and the card leaves it when something lies under it
  useLayoutEffect(() => setCorner(CORNERS[0]), [at])
  useLayoutEffect(() => {
    if (!isShown) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const box = card.current?.getBoundingClientRect()
      if (!box) return
      const focused = document.activeElement
      const boxes = [guide.at(), focused !== document.body && !card.current!.contains(focused) ? focused : null].filter((one) => one !== null).map((one) => one.getBoundingClientRect())
      setCorner((now) => freeCorner(box, boxes, { width: document.documentElement.clientWidth, height: window.innerHeight }, { first: now, isRightToLeft: getComputedStyle(card.current!).direction === 'rtl' }))
    }
    const soon = (): void => void (frame ||= requestAnimationFrame(measure))
    measure()
    const tells = [guide.subscribe(soon)]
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
  const never = <button type="button" className={LOOKS.link} data-tour-press="never" onClick={ends(() => guide.finish(true))}>{words.never}</button>
  const body = ((): { head: string; text: ReactNode; buttons: ReactNode } => {
    const title = words.text(view.tour.title)
    if (view.kind === 'offer') {
      return {
        head: title,
        text: <>{words.text(view.tour.about)} {words.offer(view.count)}</>,
        buttons: (
          <>
            <button ref={main} type="button" className={LOOKS.main} data-tour-press="start" onClick={() => guide.take(view.tour.id)}>{words.start}</button>
            <button type="button" className={LOOKS.usual} data-tour-press="later" onClick={close}>{words.later}</button>
            {never}
          </>
        ),
      }
    }
    const head = `${words.progress(view.number, view.count)} · ${title}`
    if (view.kind === 'away') return { head, text: words.away(view.number), buttons: <button ref={main} type="button" className={LOOKS.main} data-tour-press="go-on" onClick={goes(() => guide.goOn())}>{words.goOn}</button> }
    return {
      head,
      text: view.says === null ? (view.isStuck ? words.stuck : words.reading) : words.text(view.says),
      buttons: (
        <>
          <button type="button" className={LOOKS.usual} data-tour-press="back" aria-disabled={view.isFirst || undefined} onClick={goes(() => guide.back())}>{words.back}</button>
          {view.isLast
            ? <button ref={main} type="button" className={LOOKS.main} data-tour-press="done" onClick={ends(() => guide.finish())}>{words.done}</button>
            : <button ref={main} type="button" className={LOOKS.main} data-tour-press="next" aria-disabled={!view.hasNext || undefined} onClick={goes(() => guide.next())}>{words.next}</button>}
          {never}
        </>
      ),
    }
  })()
  return createPortal(
    <section
      ref={card}
      aria-labelledby={id}
      aria-keyshortcuts={KEY}
      data-tour-card={view.kind}
      data-tour-step={view.kind === 'step' ? view.step : undefined}
      data-tour-corner={corner}
      className={`fixed z-panel w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-accent bg-paper p-4 text-label text-foreground shadow-elev-3 print:hidden ${PLACES[corner]}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
    >
      <div className="flex items-start gap-2">
        <h2 id={id} className="min-w-0 flex-1 text-label font-semibold wrap-anywhere">{body.head}</h2>
        <button type="button" aria-label={words.close} title={words.close} data-tour-press="close" onClick={close} className="-me-2 -mt-2 inline-flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-fill-hover pointer-coarse:size-11">
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      <p className="mt-1 wrap-anywhere" aria-busy={isReading || undefined}>{body.text}</p>
      {view.kind !== 'offer' && <progress aria-hidden="true" max={view.count} value={view.number} className="tour-progress mt-3 block h-1.5 w-full" />}
      <div className="mt-3 flex flex-wrap items-center gap-2">{body.buttons}</div>
    </section>,
    document.body,
  )
}
