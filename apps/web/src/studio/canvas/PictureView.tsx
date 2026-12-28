/**
 * The workflow as a picture. It scrolls like any page, with a wheel, a finger or the keyboard, and dragging its background moves it.
 *
 * One step at a time can be reached with Tab. The arrow keys go to the others (`moveFrom`), and Enter opens the side page.
 */
import { memo, useCallback, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, TriangleAlert } from 'lucide-react'
import { around, CARD, isWrong, moveFrom, nameOfStep, rem, type Arrangement, type Box, type FactName, type Move, type Picture, type PictureLane, type PlacedStep, type Point } from '@nexgile/agent-picture'
import { boxStyle, clamp, FACT_ICONS, PictureRoom, START_ICON, StartBox, StepBox } from '@nexgile/agent-picture/page'
import type { PictureWithNotes, PlaceOnPicture } from '../notes/model'
import { NoteCards, NoteLinesToSteps, type NotesOnPicture } from '../notes/NoteCards'
import { factsInWords, kindWord, laneWords, startWords, type Context } from './facts'
import { markOf } from './pull'
import { isInHand, PullMark, useHeldKey } from './PullMarks'

/** A place for a new step: after a step, or as the first one of a lane, both by their keys. */
export interface InsertPlace {
  key: string
  label: string
  after: string | null
  lane: string
}

export interface StepsViewProps {
  picture: Picture
  context: Context
  /** A word on a step by its key (`StepMarks`). */
  words: ReadonlyMap<string, string>
  /** What a step came to in the newest try, by its key: it stands in place of what the step does. */
  came: ReadonlyMap<string, ReactNode>
  /** The step that the keyboard is on. */
  active: string | null
  /** The step whose side page is open. */
  open: string | null
  found: ReadonlySet<string>
  onActive(key: string): void
  onOpen(key: string): void
  /** Who may change the workflow has a "+" at each place, and opens the form of the workflow by its start. */
  places?: readonly InsertPlace[]
  onInsert?(key: string): void
  onStart?(): void
}

const INSERT = 24
/** The line at a place for the step that somebody pulls. It is as thick in a small picture as in a large one. */
const PULL = { part: 0.8, height: 4, above: 9 } as const
/** In a smaller picture there is no room for them between the steps. The bar has a button that does the same. */
const INSERT_ZOOM = 0.6
/** From a box down to the middle of its "+": on the line, and above its point. */
const ABOVE_ARROW = 14
const INSERT_BUTTON = 'grid size-6 place-items-center rounded-full border border-[color:var(--border-control)] bg-[var(--surface-raised)] text-secondary outline-none hover:border-accent hover:text-accent focus-visible:border-accent focus-visible:text-accent focus-visible:ring-2 focus-visible:ring-accent'
export function InsertButton({ place, onInsert, tabIndex, className = '', style }: { place: InsertPlace; onInsert(key: string): void; tabIndex?: number; className?: string; style?: CSSProperties }) {
  return (
    <button type="button" tabIndex={tabIndex} aria-label={place.label} title={place.label} onClick={() => onInsert(place.key)} className={`${INSERT_BUTTON} ${className}`} style={style} data-insert={place.key}>
      <Plus aria-hidden="true" className="size-3.5" />
    </button>
  )
}

const STROKE: Partial<Record<string, string>> = { action: 'stroke-[var(--accent-solid)]', ask: 'stroke-[var(--info-solid)]' }

export function FactIcon({ name }: { name: FactName }) {
  const Icon = FACT_ICONS[name]
  return Icon ? <Icon aria-hidden="true" className="me-1 inline-block size-3.5 align-[-0.15em]" /> : null
}

/** The word of `StepMarks`. */
export const Mark = ({ word }: { word: string }) => <span className="shrink-0 rounded border border-accent bg-[color-mix(in_srgb,var(--accent-solid)_14%,var(--surface-raised))] px-1.5 font-semibold text-foreground" data-mark="">{word}</span>

const StepCard = memo(function StepCard({ placed, context, word, came, isActive, isOpen, isFound, isHeld, place, onActive, onOpen }: {
  placed: PlacedStep; context: Context; word: string | undefined; came: ReactNode; isActive: boolean; isOpen: boolean; isFound: boolean; isHeld: boolean; place: string; onActive(key: string): void; onOpen(key: string): void
}) {
  const { step } = placed
  const wrong = isWrong(step)
  const own = step.known && STROKE[step.known]
  return (
    <StepBox
      placed={placed} kind={kindWord(context.t, step)} title={step.title || context.t('studio.canvas.noTitle')} place={place} isActive={isActive} isOpen={isOpen} isFound={isFound} onActive={onActive} onOpen={onOpen}
      aside={(word || wrong) && <>{word && <Mark word={word} />}{wrong && <TriangleAlert aria-hidden="true" className="size-4 text-destructive" />}</>}
      facts={factsInWords(context, step).map(({ name, lines, text }) => ({ name, lines, text: <><FactIcon name={name} />{(name === 'what' && came) || text}</>, look: name === 'circle' || name === 'finding' ? 'text-destructive' : 'text-secondary' }))}
      stroke={wrong ? 'stroke-[var(--destructive-solid)]' : (own ?? 'stroke-[var(--border-control)]')} strokeWidth={wrong || own ? 2 : 1.25}
      // In the hand it leaves a hole behind: its words stay readable, so nothing is faded
      dashes={isHeld ? '1 5' : step.known ? undefined : '6 4'} roundDashes={isHeld} {...(isHeld && { fill: 'fill-[var(--surface-sunken)]' })}
      data={{ 'data-in-hand': isHeld || undefined }}
    />
  )
})

export function PictureView({ picture, context, words, came, arrangement, zoom, onZoom, active, open, found, onActive, onOpen, places: inserts, onInsert, onStart, notes, onPlace }: StepsViewProps & {
  arrangement: Arrangement; zoom: number; onZoom(zoom: number): void; notes: { of: PictureWithNotes; on: NotesOnPicture } | null; /** A press on a free place chooses it. */ onPlace: ((at: PlaceOnPicture) => void) | null
}) {
  const { t } = useTranslation()
  const room = useRef<HTMLDivElement>(null)
  const { start, steps, lanes } = arrangement
  const current = active ?? picture.steps[0]?.key ?? null
  const held = useHeldKey()
  const wordsOfLane = useCallback((lane: PictureLane) => laneWords(context, lane, lane === picture.failure), [context, picture])

  const places = useMemo(() => new Map(lanes.flatMap(({ lane }) => (lane.steps[0] && lane.kind !== 'body' ? [[lane.steps[0].key, laneWords(context, lane, lane === picture.failure)] as const] : []))), [lanes, context, picture])
  const placeOf = (key: string) => {
    const lane = places.get(key)
    const owner = lane && around(picture, key).at(-1)
    return lane ? t('studio.canvas.inLane', { lane: [owner?.title, lane.title, lane.when].filter(Boolean).join(', ') }) : ''
  }
  const starts = startWords(t, picture.value)
  /** The step or the start above a place, with everything inside it. */
  const boxAbove = (lane: string, after: string | null): Box | undefined => {
    const placed = after === null ? undefined : steps.find(({ step }) => step.key === after)
    return placed ? (placed.frame ?? placed) : after === null && lane === picture.main.key ? start : undefined
  }
  /** On the line below a step, below the start, or on the edge of a lane without a step. The first place of any other lane is chosen by words. */
  const pointOf = ({ after, lane }: InsertPlace): Point | null => {
    const box = boxAbove(lane, after)
    if (box) return { x: box.x + box.width / 2, y: box.y + box.height + ABOVE_ARROW }
    const empty = lanes.find((one) => one.lane.key === lane && one.lane.steps.length === 0)
    return empty ? { x: empty.x + empty.width / 2, y: empty.y + empty.height } : null
  }
  /** The line for a step that is pulled, at every place: also above the first step of a lane. */
  const pullMark = (lane: PictureLane, after: string | null) => {
    const first = lane.steps[0] && steps.find(({ step }) => step === lane.steps[0])
    const point = pointOf({ key: '', label: '', lane: lane.key, after }) ?? (first ? { x: first.x + first.width / 2, y: first.y - PULL.above } : null)
    const width = Math.min(boxAbove(lane.key, after)?.width ?? CARD.width, CARD.width * 3) * PULL.part
    return point && (
      <PullMark key={markOf(lane.key, after)} lane={lane.key} after={after} style={{ left: rem(point.x - width / 2), top: rem(point.y - PULL.height / 2 / zoom), width: rem(width), height: rem(PULL.height / zoom) }} />
    )
  }

  return (
    <PictureRoom
      id={picture.id} label={t('studio.canvas.pictureOf', { title: picture.title })} keys={t('studio.canvas.keys')} arrangement={arrangement} size={notes?.of} zoom={zoom} onZoom={onZoom}
      current={current} moveTo={(move: Move) => moveFrom(picture, current, move)} onActive={onActive} isBusy={held !== null} onPlace={onPlace} laneWords={wordsOfLane} room={room}
    >
      {notes && <NoteLinesToSteps of={notes.of} open={notes.on.open} />}
      <StartBox box={start} onClick={onStart} title={t('studio.edit.openWorkflow')}>
        <span className="flex items-center justify-center gap-1.5 text-[0.75rem] font-medium text-accent"><START_ICON aria-hidden="true" className="size-4" />{t('studio.canvas.start.word')}</span>
        <span dir="auto" className="text-[0.8125rem] whitespace-pre-line text-foreground" style={{ ...clamp(2), lineHeight: rem(17) }} title={starts.join('\n')}>{starts.length > 2 ? t('studio.canvas.start.more', { first: starts[0], count: starts.length - 1 }) : starts.join('\n')}</span>
      </StartBox>
      {steps.map((placed) => (
        <StepCard
          key={nameOfStep(picture, placed.step)} placed={placed} context={context} word={words.get(placed.step.key)} came={came.get(placed.step.key)} place={placeOf(placed.step.key)}
          isActive={placed.step.key === current} isOpen={placed.step.key === open} isFound={found.has(placed.step.key)}
          isHeld={isInHand(held, placed.step.key)} onActive={onActive} onOpen={onOpen}
        />
      ))}
      {onInsert && zoom >= INSERT_ZOOM && inserts?.map((place) => {
        const point = pointOf(place)
        return point && <InsertButton key={place.key} place={place} onInsert={onInsert} tabIndex={place.after === current || (current === null && place.after === null) ? 0 : -1} className="absolute" style={{ left: rem(point.x - INSERT / 2), top: rem(point.y - INSERT / 2), transform: zoom < 1 ? `scale(${1 / zoom})` : undefined }} />
      })}
      {notes && <NoteCards of={notes.of} on={notes.on} arrangement={arrangement} zoom={zoom} room={room} />}
      {held !== null && [picture.main, ...lanes.map(({ lane }) => lane)].flatMap((lane) => [null, ...lane.steps.map(({ key }) => key)].map((after) => pullMark(lane, after)))}
    </PictureRoom>
  )
}
