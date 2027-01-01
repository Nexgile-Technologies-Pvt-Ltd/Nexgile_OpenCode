/** The steps of a run as cards on its picture: one run alone, or one of two beside each other. */
import { around, isLoop, type ChosenRounds, type Picture, type PlacedLane, type PlacedStep, type RunOnPicture } from '@nexgile/agent-picture'
import { RunStepBox } from '@nexgile/agent-picture/page'
import { type ReactNode, useMemo } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { lengthIn } from '../lengths.ts'
import type { Words } from '../words.ts'
import { isWork, type RunTime } from './run-times.ts'
import { kindWord, laneWords, lineOf, nameOf, stateWord } from './words.ts'

/** A step that was at work for more than half of the time of the run, and for longer than this, is where the time went. */
const SLOW_MS = 1_000

/** The step in which most of the time went by, without those that wait for people or for the time. Null: none stands out. */
export function slowStep(on: RunOnPicture<RunTime>, picture: Picture): string | null {
  const worked = picture.steps.filter(({ lanes }) => lanes.length === 0).flatMap((step) => {
    const standing = on.standing(step)
    return standing.tookMs === null || !isWork(step, standing) ? [] : [{ key: step.key, tookMs: standing.tookMs }]
  })
  const all = worked.reduce((sum, { tookMs }) => sum + tookMs, 0)
  return worked.length < 2 ? null : (worked.find(({ tookMs }) => tookMs >= SLOW_MS && tookMs * 2 > all)?.key ?? null)
}

export interface StepsOnPictureProps {
  picture: Picture
  on: RunOnPicture<RunTime>
  placed: readonly PlacedStep[]
  lanes: readonly PlacedLane[]
  chosen: ChosenRounds
  slow: ReadonlySet<string>
  /** The key of a step in the room. */
  keyOf?(key: string): string
  current: string | null
  open: string | null
  found: ReadonlySet<string>
  onActive(key: string): void
  onOpen(key: string): void
  words: Words
  /** Beside the state of a step, by its key in its picture. */
  marks?: ReadonlyMap<string, ReactNode>
  /** Whose step it is, for a screen reader. */
  whose?: string
}

const asItIs = (key: string): string => key

export function StepsOnPicture({ picture, on, placed, lanes, chosen, slow, keyOf = asItIs, current, open, found, onActive, onOpen, words, marks, whose }: StepsOnPictureProps) {
  const { t, language } = useTexts()
  /** In which branch the first step of each one stands. */
  const places = useMemo(() => {
    const firsts = lanes.flatMap(({ lane }) => (lane.steps[0] && lane.kind !== 'body' ? [[keyOf(lane.steps[0].key), lane] as const] : []))
    return new Map(firsts.map(([key, lane]) => [key, t('picture.lane.in', { lane: laneWords(t, lane, lane.key === keyOf(picture.failure?.key ?? '')).title })]))
  }, [lanes, picture, t, keyOf])
  const byKey = useMemo(() => new Map(picture.steps.map((step) => [keyOf(step.key), step])), [picture, keyOf])
  // counted over all rounds: not again for each step that somebody goes to
  const steps = useMemo(() => placed.map((one) => {
    const step = byKey.get(one.step.key)!
    return { one, step, standing: on.standing(step, chosen), loops: around(picture, step.key).filter(isLoop).length }
  }), [placed, byKey, on, chosen, picture])
  return steps.map(({ one, step, standing, loops }) => {
    const { key } = one.step
    const round = chosen.get(step.key)
    return (
      <RunStepBox
        key={key} placed={one} kind={kindWord(t, step)} title={visible(nameOf(t, step))} state={standing.state} stateWord={stateWord(t, standing.state)}
        took={standing.tookMs === null ? null : lengthIn(language, standing.tookMs)} isSlow={slow.has(key)} line={visible(lineOf(words, on, step, standing))}
        {...(isLoop(step) && { rounds: round === undefined ? t('picture.round.allShown') : t('picture.round.shown', { number: round }) })}
        mark={marks?.get(step.key)} place={[whose, places.get(key)].filter(Boolean).join(', ')} isActive={key === current} isOpen={key === open} isFound={found.has(key)} onActive={onActive} onOpen={onOpen}
        data={{ 'data-depth': String(loops) }}
      />
    )
  })
}
