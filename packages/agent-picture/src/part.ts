/** A part of a picture: some of its steps, and the lines that go past those that are left out. */
import type { Link, Picture, PictureLane, PictureStep } from './picture.ts'

/** The steps for which `isShown` says yes, with those around them. A branch without any of them is gone too. Keys stay as they are. */
export function partOfPicture(picture: Picture, isShown: (step: PictureStep) => boolean): Picture {
  const steps: PictureStep[] = []
  const laneOf = (lane: PictureLane): PictureLane => {
    const kept = lane.steps.map(stepOf)
    const gone = new Set(lane.steps.filter((_, index) => kept[index] === null).map(({ key }) => key))
    return { ...lane, steps: kept.filter((step) => step !== null), links: linksPast(lane.links, gone) }
  }
  const stepOf = (step: PictureStep): PictureStep | null => {
    const place = steps.length
    const lanes = step.lanes.map(laneOf).filter((lane) => lane.steps.length > 0)
    const failure = step.failure && laneOf(step.failure)
    const kept = { ...step, lanes, failure: failure && failure.steps.length > 0 ? failure : null }
    if (lanes.length === 0 && kept.failure === null && !isShown(step)) return null
    // before those inside it: the order of the file
    steps.splice(place, 0, kept)
    return kept
  }
  const main = laneOf(picture.main)
  const failure = picture.failure && laneOf(picture.failure)
  return { ...picture, main, failure: failure && failure.steps.length > 0 ? failure : null, steps }
}

/** What came after a step that is gone comes after the ones before it. */
function linksPast(links: readonly Link[], gone: ReadonlySet<string>): Link[] {
  let all = [...links]
  for (const key of gone) {
    const [before, after] = [all.filter(({ to, from }) => to === key && from !== key), all.filter(({ to, from }) => from === key && to !== key)]
    all = [...all.filter(({ from, to }) => from !== key && to !== key), ...before.flatMap(({ from }) => after.map(({ to }) => ({ from, to, inCircle: false })))]
  }
  return [...new Map(all.map((link) => [`${link.from} ${link.to}`, link])).values()]
}
