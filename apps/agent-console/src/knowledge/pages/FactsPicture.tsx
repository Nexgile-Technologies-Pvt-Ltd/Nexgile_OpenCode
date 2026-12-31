/** One thing with what its facts lead to, as a picture (KBS-9), and the way that the answer has gone. It is for whoever sees it and uses a mouse or a finger: the list below it says the same to everybody. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { calledIn, drawnOf, type Drawn, type DrawnThing, isTheirs, kindName, type Kinds, type Linked } from '../facts.ts'

/** So many stand below each other where a level is a column. Where it is a row, its width says how many. */
const IN_COLUMN = 10
const [LEAST_IN_ROW, MOST_IN_ROW, THING_WIDTH] = [3, 6, 112]
/** In pixels: a column with a thing and the words of a link beside it. With less, the levels stand below each other. */
const COLUMN = 170
const [ROW, LEVEL] = [60, 96]

interface PictureProps {
  map: Kinds
  centre: { id: string; kind: string; name: string }
  around: readonly Linked[]
  way: readonly Linked[]
  /** So many facts about it are not in `around`, because there are very many. */
  more: number
  onPress(thing: string): void
}

export function FactsPicture({ map, centre, around, way, more, onPress }: PictureProps) {
  const { t, language } = useTexts()
  const box = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const measure = (): void => setRoom(Math.round(box.current!.getBoundingClientRect().width))
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [])
  const { drawn, isAcross } = useMemo(() => {
    const across = drawnOf(map, centre, around, way, IN_COLUMN)
    if (room >= (across.last - across.first + 1) * COLUMN) return { drawn: across, isAcross: true }
    return { drawn: drawnOf(map, centre, around, way, Math.min(Math.max(Math.floor(room / THING_WIDTH), LEAST_IN_ROW), MOST_IN_ROW)), isAcross: false }
  }, [map, centre, around, way, room])
  const left = drawn.left + more
  const levels = drawn.last - drawn.first + 1
  const height = isAcross ? Math.max(drawn.most * ROW, 4 * ROW) : levels * LEVEL
  /** Percent of the width, and pixels from the top. */
  const placeOf = ({ level, at, of }: DrawnThing): [number, number] => {
    const [along, across] = [(level - drawn.first + 0.5) / levels, (at + 0.5) / of]
    return isAcross ? [along * 100, across * height] : [across * 100, along * height]
  }
  const places = new Map(drawn.things.map((thing) => [thing.id, placeOf(thing)]))
  const width = isAcross ? `min(11rem, calc(${100 / levels}% - 5.5rem))` : `min(11rem, calc(${100 / drawn.most}% - 0.5rem))`
  // nearer to the farther one, where the lines of one thing are apart
  const lead = isAcross ? 0.5 : 0.62
  return (
    <figure className="min-w-0">
      <div aria-hidden data-picture={isAcross ? 'across' : 'down'} className="overflow-hidden rounded-lg border bg-sunken [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:1.25rem_1.25rem] py-3">
        <div ref={box} className="relative" style={{ height }}>
          <svg className="absolute inset-0 size-full" focusable="false">
            {drawn.links.map(({ from, to, isOnWay }) => {
              const [[x1, y1], [x2, y2]] = [places.get(from)!, places.get(to)!]
              return <line key={`${from} ${to}`} x1={`${x1}%`} y1={y1} x2={`${x2}%`} y2={y2} className={isOnWay ? 'stroke-(--accent)' : 'stroke-(--border-control)'} strokeWidth={isOnWay ? 2.5 : 1.25} />
            })}
          </svg>
          {drawn.links.map(({ from, to, words }) => {
            const [[x1, y1], [x2, y2]] = [places.get(from)!, places.get(to)!]
            // where the levels are rows, the words stand over the thing to which only they lead, so that they never cover those of the one beside it
            const isAlone = !isAcross && drawn.links.filter((one) => one.to === to).length === 1
            return (
              <span key={`${from} ${to}`} title={arrowed(words, isAcross)} className="absolute -translate-x-1/2 -translate-y-1/2 truncate rounded bg-sunken px-1 text-label text-secondary" style={{ left: `${isAlone ? x2 : x1 + (x2 - x1) * lead}%`, top: y1 + (y2 - y1) * lead, maxWidth: isAcross ? '9rem' : `calc(${100 / drawn.most}% - 4px)` }}>
                {arrowed(words, isAcross)}
              </span>
            )
          })}
          {drawn.things.map((thing) => {
            const [x, y] = places.get(thing.id)!
            return (
              <button
                key={thing.id}
                type="button"
                tabIndex={-1}
                title={calledIn(map, thing)}
                data-on-way={thing.isOnWay ? '' : undefined}
                data-in-middle={thing.id === centre.id ? '' : undefined}
                disabled={isTheirs(thing.id)}
                onClick={() => onPress(thing.id)}
                style={{ left: `${x}%`, top: y, width }}
                className="absolute min-h-9 -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-control bg-paper px-2.5 py-1 text-center text-label leading-tight enabled:hover:border-accent disabled:border-dashed data-in-middle:font-semibold data-on-way:border-2 data-on-way:border-accent data-on-way:[background-image:linear-gradient(var(--accent-tint),var(--accent-tint))]"
              >
                <span className="block truncate font-normal text-secondary">{kindName(map, thing.kind)}</span>
                <bdi className="block truncate">{visible(thing.name)}</bdi>
              </button>
            )
          })}
        </div>
      </div>
      <figcaption className="mt-1 text-label text-secondary empty:hidden">
        {[way.length > 0 && t('bases.facts.picture.way'), left > 0 && t('bases.facts.picture.left', { count: left, number: new Intl.NumberFormat(language).format(left) })].filter(Boolean).join(' ')}
      </figcaption>
    </figure>
  )
}

/** The arrow says which way round the words are read. */
function arrowed(words: Drawn['links'][number]['words'], isAcross: boolean): string {
  const [on, back] = isAcross ? ['→', '←'] : ['↓', '↑']
  return words.map(({ text, isOnward }) => (isOnward ? `${text} ${on}` : isAcross ? `${back} ${text}` : `${text} ${back}`)).join(', ')
}
