/** Where a step can stand in a workflow: for the "+" in the picture, for the choice of a place, and for moving with the keyboard. */
import type { TFunction } from 'i18next'
import type { StepAt, Where } from '@nexgile/agent-spec/edit'
import type { StepPath } from '@nexgile/agent-spec/schema'
import { nameOfStep, type Picture, type PictureLane, type PictureStep } from '@nexgile/agent-picture'
import { laneWords, type Context } from '../canvas/facts'

export interface StepPlace {
  /** Names the place as long as its neighbour is there, also after somebody else changed something else. */
  key: string
  where: Where
  /** How deep it is inside other steps. */
  depth: number
  lane: PictureLane
  /** The step whose lane it is. Null for the steps of the workflow itself, and for its way for failure. */
  owner: PictureStep | null
  /** The step before it. Null: the place is the first one of its lane. */
  after: PictureStep | null
}

/** The place in the file of a key, which is this place with points in between. */
const pathOf = (key: string): StepPath => key.split('.').map((name) => (/^\d+$/.test(name) ? Number(name) : name))

/** The name of a step for a command: its id, or its place when the id does not say which one. */
export const stepAt = (picture: Picture, step: PictureStep): StepAt => (nameOfStep(picture, step) === step.id ? step.id : step.path)
const keyOf = (picture: Picture, step: PictureStep) => nameOfStep(picture, step)

/** Every place, in the order of the file. */
export function placesIn(picture: Picture): StepPlace[] {
  const places: StepPlace[] = []
  const walk = (lane: PictureLane, owner: PictureStep | null, depth: number) => {
    const path = pathOf(lane.key)
    places.push({
      key: owner ? `in:${keyOf(picture, owner)}:${path.slice(owner.path.length).join('.')}` : `in::${lane.key}`, depth, lane, owner, after: null,
      where: { startOf: owner ? { step: stepAt(picture, owner), path: path.slice(owner.path.length) } : { path } },
    })
    for (const step of lane.steps) {
      for (const inside of [...step.lanes, ...(step.failure ? [step.failure] : [])]) walk(inside, step, depth + 1)
      places.push({ key: `after:${keyOf(picture, step)}`, depth, lane, owner, after: step, where: { after: stepAt(picture, step) } })
    }
  }
  walk(picture.main, null, 0)
  if (picture.failure) walk(picture.failure, null, 1)
  return places
}

/** Where a new step stands when nobody has said it: last, but before the step in which the run always ends. Behind that one nothing is done. */
export function lastPlace(picture: Picture): StepPlace | undefined {
  const { steps } = picture.main
  const end = steps.findIndex(({ known, when }) => known === 'end' && when === null)
  const before = (end < 0 ? steps.at(-1) : steps[end - 1]) ?? null
  return placesIn(picture).find(({ depth, after }) => depth === 0 && after === before)
}

const titleOf = (t: TFunction, step: PictureStep) => step.title || t('studio.canvas.noTitle')

/** The place in words, such as "After “Read the letter”". */
export function placeWords(context: Context, picture: Picture, { after, lane, owner }: StepPlace): string {
  const { t } = context
  if (after) return t('studio.edit.place.after', { title: titleOf(t, after) })
  if (lane === picture.main) return t('studio.edit.place.first')
  const { title, when } = laneWords(context, lane, lane === picture.failure)
  const name = title || when
  if (!owner) return t('studio.edit.place.firstOf', { lane: name })
  return name && lane.kind !== 'body' ? t('studio.edit.place.firstIn', { lane: name, title: titleOf(t, owner) }) : t('studio.edit.place.firstInside', { title: titleOf(t, owner) })
}

/** Every place where a step does not stand already, for who pulls it over them: also inside itself, where it is told why not. */
export function placesAround(picture: Picture, step: PictureStep): StepPlace[] {
  const lane = laneOf(picture, step)
  const before = lane?.steps[lane.steps.indexOf(step) - 1] ?? null
  return placesIn(picture).filter((place) => place.after !== step && !(place.lane === lane && place.after === before))
}

/** Where else a step can go: not into itself, and not where it already stands. */
export function placesFor(picture: Picture, step: PictureStep): StepPlace[] {
  const isInside = (one: PictureStep | null) => one !== null && (one === step || one.key.startsWith(`${step.key}.`))
  return placesAround(picture, step).filter((place) => !isInside(place.after) && !isInside(place.owner))
}

/** The lane in which a step stands. */
export function laneOf(picture: Picture, step: PictureStep): PictureLane | undefined {
  const all = [picture.main, ...(picture.failure ? [picture.failure] : []), ...picture.steps.flatMap(({ lanes, failure }) => [...lanes, ...(failure ? [failure] : [])])]
  return all.find(({ steps }) => steps.includes(step))
}

/** One place up or down in its own lane. Null at the end of the lane. */
export function oneUpOrDown(picture: Picture, step: PictureStep, by: 1 | -1): { where: Where; beside: PictureStep } | null {
  const steps = laneOf(picture, step)?.steps ?? []
  const beside = steps[steps.indexOf(step) + by]
  return beside ? { where: by === 1 ? { after: stepAt(picture, beside) } : { before: stepAt(picture, beside) }, beside } : null
}

/** The step that has the attention after this one is gone: the one before it, or after it, or the one around it, or the last one of the workflow. */
export function neighbourOf(picture: Picture, step: PictureStep): PictureStep | null {
  const steps = laneOf(picture, step)?.steps ?? []
  const at = steps.indexOf(step)
  return steps[at - 1] ?? steps[at + 1] ?? picture.steps.findLast((one) => step.key.startsWith(`${one.key}.`)) ?? picture.main.steps.findLast((one) => one !== step) ?? null
}
