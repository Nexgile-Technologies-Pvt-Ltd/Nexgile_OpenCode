/** From which place of a run it can be repeated, for a step that somebody has chosen on its picture. */
import type { ChosenRounds, Picture, PictureStep, RunOnPicture } from '@nexgile/agent-picture'
import type { RunTime } from '../picture/run-times.ts'

/** `step`: that with this key, which is the loop around it when the whole loop was taken over. `round`: it was done in several, and none is chosen. */
export type From = { kind: 'step'; key: string; step: PictureStep } | { kind: 'round' } | { kind: 'not_there' }

export function fromStep(on: RunOnPicture<RunTime>, step: PictureStep, chosen: ChosenRounds): From {
  const { times, state } = on.standing(step, chosen)
  if (times.length > 1) return { kind: 'round' }
  const [one] = times
  if (one) return one.endedAt !== null || one.isTaken ? { kind: 'step', key: one.key, step } : { kind: 'not_there' }
  const loop = state === 'taken' ? on.loopsOf(step).find((around) => on.standing(around, chosen).times.some(({ isTaken }) => isTaken)) : undefined
  return loop ? { kind: 'step', key: on.standing(loop, chosen).times[0]!.key, step: loop } : { kind: 'not_there' }
}

/** The lookup right before a step, whose answer a repeat can keep or ask for again. Null: there is none outside of loops. */
export function lookupBefore(on: RunOnPicture<RunTime>, picture: Picture, step: PictureStep): Extract<From, { kind: 'step' }> | null {
  const before = picture.steps.slice(0, Math.max(0, picture.steps.findIndex(({ key }) => key === step.key)))
  for (const one of before.toReversed()) {
    if (one.kind !== 'read' || on.loopsOf(one).length > 0) continue
    const from = fromStep(on, one, new Map())
    if (from.kind === 'step' && on.standing(one).state !== 'skipped') return from
  }
  return null
}
