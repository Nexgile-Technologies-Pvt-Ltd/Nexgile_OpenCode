/** All facts as one picture (KNW-5): a circle for each kind, and whatever is inside when somebody comes closer. It is drawn on a canvas; the keyboard goes through the same circles, and what is chosen stands below it in words. */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { circleAt, type Direction, nextIn, onScreen, openNow, type Point, seesEach, seesInto } from '../whole/camera.ts'
import { placesOf, placesOfKinds, type Spot, type WholePicture as Picture } from '../whole/layout.ts'
import { isSame, type Mark, NOTHING, type Scene, sceneOf, wayInto } from '../whole/scene.ts'
import { type Seen, Stage, STEP } from '../whole/stage.ts'
import { aboutOf } from '../whole/words.ts'
import { ChosenMark } from './ChosenMark.tsx'
import type { Way } from './WayBetween.tsx'
import type { OfWhole } from './WholeFacts.tsx'

/** Makes a file of the picture as it is seen now. Null: this browser makes none. */
export type Shot = (lines: readonly string[]) => Promise<Blob | null>
/** Where the page keeps it as long as there is a picture. */
export interface ShotRef {
  current: Shot | null
}

/** Nobody waits for the newest number here, and whatever they decide on this page asks again by itself. */
const EVERY_MS = 120_000
const ARROWS: Readonly<Record<string, Direction>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
/** Small beside the names that they stand between, and as large as a thumb where there is no mouse. */
const WAY_BUTTON = 'min-h-7! border-transparent! px-2! py-0.5! pointer-coarse:min-h-11!'
const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => b.includes(one))

export function WholePicture({ decided, flights, way, shot, ...of }: OfWhole & { decided: number; /** So many times somebody has asked to see a thing. */ flights: number; way: Way | null; shot: ShotRef }) {
  const { area, base, view, asked, query, isAll, go, showAll } = of
  const texts = useTexts()
  const { t } = texts
  const { voice } = useConsole()
  const { thing } = asked
  const params = { area: area.id, base: base.id }
  /** The circles that are near enough to be open. */
  const [open, setOpen] = useState<string[]>([])
  /** The things of the way, and the one that somebody looks for: the picture has to know where they are, and they lie open as long. */
  const wanted = useMemo(() => [...new Set([...(way?.things ?? []), ...(thing === null ? [] : [thing])])], [way, thing])
  const first = useAnswer('knowledge_facts.whole', { params, query }, { every: EVERY_MS })
  const isDeep = open.length > 0 || wanted.length > 0
  const deep = useAnswer('knowledge_facts.whole', { params, query: { ...query, ...(open.length > 0 && { open: open.join(',') }), ...(wanted.length > 0 && { thing: wanted.join(',') }) } }, { every: EVERY_MS, waits: !isDeep })
  const again = useRef(decided)
  useEffect(() => {
    if (again.current === decided) return
    again.current = decided
    void first.refresh()
    if (isDeep) void deep.refresh()
  }, [decided])
  // while the next one is on its way, the last one with the same filters stays
  const key = JSON.stringify(query)
  const last = useRef<{ key: string; picture: Picture } | null>(null)
  const now = isDeep ? deep.data : first.data
  if (now) last.current = { key, picture: now }
  const picture = now ?? (last.current?.key === key ? last.current.picture : first.data)

  const box = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(1.6)
  const known = useRef(new Map<string, Spot[]>())
  const kinds = useMemo(() => placesOfKinds(first.data?.circles ?? [], first.data?.lines ?? [], wide), [first.data, wide])
  const scene = useMemo(() => (picture ? sceneOf(texts, view, picture, placesOf(picture.circles, kinds, known.current)) : NOTHING), [picture, kinds, texts, view])

  const stage = useRef<Stage | null>(null)
  const drawn = useRef<Scene>(NOTHING)
  const [seen, setSeen] = useState<Seen | null>(null)
  const [chosen, setChosen] = useState<Mark | null>(null)
  const [pointed, setPointed] = useState<{ mark: Mark; at: Point } | null>(null)
  /** The circle into which somebody goes with the keyboard: when it is open, the first one in it is chosen. */
  const enters = useRef<string | null>(null)
  const isLoaded = first.data !== undefined && first.data.circles.length > 0

  const press = useRef<(mark: Mark | null) => void>(() => {})
  press.current = (mark) => {
    setChosen(mark)
    letGo(mark)
    const circle = mark?.is === 'circle' ? drawn.current.byPlace.get(mark.place) : undefined
    if (circle?.opens && !circle.isOpen) stage.current?.goTo(seesInto(circle.spot, stage.current.sees().size))
  }
  const canvas = useCallback((element: HTMLCanvasElement | null) => {
    if (!element) {
      stage.current?.close()
      stage.current = shot.current = null
      return
    }
    const own = new Stage(element, {
      onPoint: (mark, at) => setPointed((before) => (mark === null ? null : before && isSame(before.mark, mark) && Math.hypot(before.at.x - at.x, before.at.y - at.y) < 3 ? before : { mark, at })),
      onPress: (mark) => press.current(mark),
      onRest(now) {
        setSeen(now)
        const next = openNow(drawn.current.circles, now.camera, now.size, now.isAll)
        setOpen((before) => (sameSet(before, next) ? before : next))
      },
    })
    stage.current = own
    own.show(drawn.current)
    shot.current = (lines) => own.saved(lines)
  }, [])
  useLayoutEffect(() => {
    if (!box.current) return
    const { width, height } = box.current.getBoundingClientRect()
    // in steps, so that the circles stay where they are when only a bar of the browser comes or goes
    setWide(Math.min(Math.max(Math.round((width / height) * 4) / 4, 0.5), 2.5))
  }, [isLoaded])
  useEffect(() => {
    drawn.current = scene
    stage.current?.show(scene)
    // what was opened for somebody who comes closer can have circles in it that are near enough, too
    const now = stage.current?.sees()
    if (now && now.size.width > 0 && !stage.current!.isMoving()) setOpen((before) => { const next = openNow(scene.circles, now.camera, now.size, now.isAll); return sameSet(before, next) ? before : next })
    const into = enters.current === null ? undefined : scene.byPlace.get(enters.current)
    if (into?.isOpen) {
      enters.current = null
      const inside = scene.circles.filter(({ inside: outer }) => outer === into.place).sort((a, b) => b.spot.r - a.spot.r)
      if (inside[0]) choose(inside[0].place)
    }
    if (chosen?.is === 'circle' && !scene.byPlace.has(chosen.place)) setChosen(null)
    if (chosen?.is === 'line' && !scene.lines.some(({ key: line }) => line === chosen.key)) setChosen(null)
  }, [scene, isLoaded])

  // what somebody looks for: the picture goes there as soon as it knows where it is, once
  const at = deep.data && wanted.length > 0 ? deep.data.at : null
  const placesOnWay = useMemo(() => way?.things.flatMap((one) => at?.find((other) => other.thing === one)?.place ?? []) ?? [], [at, way])
  const placeOfThing = thing === null ? null : (at?.find((one) => one.thing === thing)?.place ?? null)
  const flown = useRef({ way: '', thing: '' })
  useEffect(() => {
    const goals = { way: way ? `${key} ${way.things.join(',')}` : '', thing: thing === null ? '' : `${key} ${thing} ${flights}` }
    const { current: before } = flown
    const isWay = goals.way !== before.way && goals.way !== ''
    if (goals.way === '') before.way = ''
    if (goals.thing === '') before.thing = ''
    const places = isWay ? placesOnWay : goals.thing !== before.thing && placeOfThing !== null ? [placeOfThing] : []
    const spots = places.flatMap((place) => scene.byPlace.get(place)?.spot ?? [])
    if (!stage.current || spots.length === 0) return
    // a way that is there as soon as the page opens is what one looks at, and not everything else that its ends are joined with
    flown.current = isWay ? goals : { ...before, thing: goals.thing }
    stage.current.goTo(seesEach(spots, stage.current.sees().size))
    setChosen(isWay ? null : { is: 'circle', place: placeOfThing! })
  }, [placesOnWay, placeOfThing, scene, key, flights])
  const isNotThere = thing !== null && at !== null && placeOfThing === null
  useEffect(() => {
    const { left = 0, top = 0 } = box.current?.getBoundingClientRect() ?? {}
    const kept = [...(box.current?.querySelectorAll('[data-over]') ?? [])].map((one) => one.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x: x - left - 4, y: y - top - 4, width: width + 8, height: height + 8 }))
    stage.current?.mark({ chosen, pointed: pointed?.mark ?? null, way: placesOnWay, kept })
  }, [chosen, pointed, placesOnWay, way, scene, isLoaded, seen])
  useHeard(() => (isNotThere ? t('bases.whole.notThere') : null))

  /** Whoever chooses something else looks no longer for the thing that they have found. */
  function letGo(mark: Mark | null): void {
    if (thing !== null && !(mark?.is === 'circle' && mark.place === placeOfThing)) go({ thing: null })
  }
  function toAll(): void {
    stage.current?.showAll()
    letGo(null)
  }
  /** With the keyboard: it is chosen, seen, and read out. */
  function choose(place: string): void {
    const circle = drawn.current.byPlace.get(place)
    if (!circle || !stage.current) return
    setChosen({ is: 'circle', place })
    letGo({ is: 'circle', place })
    voice.say(aboutOf(texts, view, circle).join(', '), { from: stage })
    const { camera, size } = stage.current.sees()
    const { x, y } = onScreen(camera, size, circle.spot)
    const r = circle.spot.r * camera.zoom
    if (x - r < 0 || y - r < 0 || x + r > size.width || y + r > size.height) stage.current.goTo({ ...camera, x: circle.spot.x, y: circle.spot.y })
  }
  /** Where that is which somebody has chosen: of a line the middle of what is seen of it, between its two circles. */
  const spotOf = (mark: Mark | null): Point | null => {
    if (mark?.is === 'circle') return scene.byPlace.get(mark.place)?.spot ?? null
    const line = mark && scene.lines.find(({ key }) => key === mark.key)
    if (!line) return null
    const { a, b } = line
    const far = Math.hypot(b.x - a.x, b.y - a.y)
    const part = far === 0 ? 0 : (far + a.r - b.r) / 2 / far
    return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part }
  }
  const onKey = (event: React.KeyboardEvent): void => {
    const { current: own } = stage
    if (!own || event.altKey || event.ctrlKey || event.metaKey || event.target !== event.currentTarget) return
    const circle = chosen?.is === 'circle' ? scene.byPlace.get(chosen.place) : undefined
    const beside = scene.circles.filter(({ inside, place }) => inside === (circle?.inside ?? null) && place !== circle?.place)
    const direction = ARROWS[event.key]
    if (direction) {
      const next = circle ? nextIn(direction, circle.spot, beside) : [...beside].sort((a, b) => b.spot.r - a.spot.r)[0]?.place
      if (next) choose(next)
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (circle?.opens) {
        enters.current = circle.place
        own.goTo(seesInto(circle.spot, own.sees().size))
        // it can be open already, and then nothing new comes that would say so
        if (circle.isOpen) setOpen((before) => [...before])
        if (circle.isOpen) choose(scene.circles.filter(({ inside }) => inside === circle.place).sort((a, b) => b.spot.r - a.spot.r)[0]?.place ?? circle.place)
      } else if (circle?.thing) go({ view: 'one', thing: circle.thing.id }, true)
    } else if (event.key === 'Escape') {
      if (!circle) return
      if (circle.inside === null) {
        toAll()
        setChosen(null)
        voice.say(t('bases.whole.all'), { from: stage })
      } else {
        const outer = scene.byPlace.get(circle.inside)!
        if (outer.inside === null) own.showAll()
        else own.goTo(seesInto(scene.byPlace.get(outer.inside)!.spot, own.sees().size))
        choose(outer.place)
      }
    } else if (event.key === '+' || event.key === '=') own.zoomTo(STEP, spotOf(chosen))
    else if (event.key === '-') own.zoomBy(1 / STEP)
    else if (event.key === '0') toAll()
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  const id = useId()
  if (!first.data) return first.error ? <Failed {...first} /> : <Waiting isLost={first.isLost} />
  if (!isLoaded) {
    return (
      <Notice>
        <p>{t(isAll ? 'bases.whole.empty' : 'bases.whole.none')}</p>
        {!isAll && (
          <Button className="mt-2" onClick={showAll}>
            {t('bases.whole.filter.none')}
          </Button>
        )}
      </Notice>
    )
  }
  const { left, isPart, isCrowded } = picture!
  const middle = seen && circleAt(scene.circles.filter(({ isOpen }) => isOpen), { x: seen.camera.x, y: seen.camera.y })
  const here = wayInto(scene, middle?.place ?? null)
  const under = pointed && (pointed.mark.is === 'circle' ? scene.byPlace.get(pointed.mark.place) : scene.lines.find(({ key: line }) => line === (pointed.mark as { key: string }).key))
  const number = (value: number): string => new Intl.NumberFormat(texts.language).format(value)
  return (
    <div className="space-y-3">
      {isPart && <Notice>{t('bases.whole.part')}</Notice>}
      {isNotThere && <Notice>{t('bases.whole.notThere')}</Notice>}
      {isDeep && <Failed {...deep} />}
      <figure data-whole="" data-circles={scene.circles.length} data-lines={scene.lines.length} data-open={scene.circles.filter(({ isOpen }) => isOpen).length} aria-labelledby={`${id}-name`}>
        <div ref={box} className="relative h-[min(68vh,36rem)] min-h-80 overflow-hidden rounded-lg border bg-sunken has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus">
          <div tabIndex={0} role="application" aria-label={t('bases.whole.picture')} aria-describedby={`${id}-keys`} onKeyDown={onKey} className="size-full focus-visible:outline-none">
            <canvas ref={canvas} aria-hidden className="block size-full cursor-grab touch-pan-y select-none" />
          </div>
          {here.length > 0 && (
            <nav data-over="" aria-label={t('bases.whole.here')} className="absolute start-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-lg border border-subtle bg-floating p-1 text-label shadow-elev-1">
              <Button className={WAY_BUTTON} onClick={toAll}>
                {t('bases.whole.all')}
              </Button>
              {here.map((circle, i) => (
                <span key={circle.place} className="flex min-w-0 items-center gap-1">
                  <span aria-hidden className="text-secondary">
                    ›
                  </span>
                  {i === here.length - 1 ? (
                    <bdi className="px-1 font-semibold wrap-anywhere">{circle.title}</bdi>
                  ) : (
                    <Button className={WAY_BUTTON} onClick={() => stage.current?.goTo(seesInto(circle.spot, stage.current.sees().size))}>
                      <bdi className="min-w-0 wrap-anywhere">{circle.title}</bdi>
                    </Button>
                  )}
                </span>
              ))}
            </nav>
          )}
          <div data-over="" role="group" aria-label={t('bases.whole.nearer')} className="absolute end-2 bottom-2 flex gap-1">
            <Button aria-label={t('bases.whole.closer')} title={t('bases.whole.closer')} className="min-w-9 px-0! pointer-coarse:min-w-11" onClick={() => stage.current?.zoomTo(STEP, spotOf(chosen))}>
              <span aria-hidden>+</span>
            </Button>
            <Button aria-label={t('bases.whole.farther')} title={t('bases.whole.farther')} className="min-w-9 px-0! pointer-coarse:min-w-11" onClick={() => stage.current?.zoomBy(1 / STEP)}>
              <span aria-hidden>−</span>
            </Button>
            <Button onClick={toAll}>{t('bases.whole.all')}</Button>
          </div>
          {isDeep && !deep.data && !deep.error && (
            <div className="absolute start-2 bottom-2">
              <Waiting isLost={deep.isLost} />
            </div>
          )}
          {under && pointed && seen && (
            <div
              aria-hidden
              className="pointer-events-none absolute z-10 w-max max-w-64 rounded-md border border-border bg-floating px-2.5 py-1.5 text-label shadow-elev-2"
              style={{ left: Math.min(Math.max(pointed.at.x, 90), seen.size.width - 90), top: pointed.at.y, transform: `translate(-50%, ${pointed.at.y > 90 ? 'calc(-100% - 14px)' : '18px'})` }}
            >
              {aboutOf(texts, view, under, scene).map((line, i) => (
                <p key={line} className={i === 0 ? 'font-semibold wrap-anywhere' : 'text-secondary'}>
                  {line}
                </p>
              ))}
            </div>
          )}
        </div>
        <figcaption className="mt-2 space-y-1 text-label text-secondary">
          <p id={`${id}-name`}>{t('bases.whole.about')}</p>
          <p id={`${id}-keys`} className="sr-only">
            {t('bases.whole.keys')}
          </p>
          {left.lines > 0 && <p>{t('bases.whole.left', { count: left.lines, number: number(left.lines) })}</p>}
          {isCrowded && <p>{t('bases.whole.crowded')}</p>}
        </figcaption>
      </figure>
      {chosen && <ChosenMark {...of} scene={scene} mark={chosen} onMark={(mark) => press.current(mark)} onCloser={(place) => stage.current?.goTo(seesInto(scene.byPlace.get(place)!.spot, stage.current.sees().size))} />}
    </div>
  )
}
