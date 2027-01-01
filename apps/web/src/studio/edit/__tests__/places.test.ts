/** The places of a workflow (STU-5): each "+" of the picture means the place in the file where a step then stands. */
import { describe, expect, test } from 'bun:test'
import { edit, tryMoves } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { nameOfStep, pictureOf, type Picture } from '@nexgile/agent-picture'
import { titlesOf } from '../../canvas/facts'
import { newStep } from '../new-things'
import { laneOf, lastPlace, neighbourOf, oneUpOrDown, placesAround, placesFor, placesIn, placeWords, stepAt } from '../places'
import { example } from './examples'

setupI18n()
const pictureIn = (files: PackageFiles, workflow: string): Picture => pictureOf(`workflows/${workflow}.yaml`, lookAt(files, `workflows/${workflow}.yaml`)?.value)
const EXAMPLES = ([['refund', 'refund'], ['credit', 'credit'], ['everything', 'everything']] as const).map(([name, workflow]) => {
  const files = example(name)
  return { name, workflow, files, picture: pictureIn(files, workflow) }
})

describe.each(EXAMPLES)('the places of "$name"', ({ workflow, files, picture }) => {
  const places = placesIn(picture)
  const context = { t: i18n.t, model: readPackage(files).package.model, titles: titlesOf(picture) }

  test('have a name each, and words that a person can tell apart', () => {
    expect(new Set(places.map(({ key }) => key)).size).toBe(places.length)
    // One before the first step of each list, and one after each step
    const lists = [picture.main, ...(picture.failure ? [picture.failure] : []), ...picture.steps.flatMap(({ lanes, failure }) => [...lanes, ...(failure ? [failure] : [])])]
    expect(places.length).toBe(lists.length + picture.steps.length)
    for (const place of places) expect(placeWords(context, picture, place)).toMatch(/\S/)
    expect(new Set(places.map((place) => placeWords(context, picture, place))).size).toBeGreaterThan(places.length * 0.8)
  })
  test('are where a new step stands afterwards', () => {
    for (const { key, where, after, lane } of places) {
      const done = edit(files, { do: 'addStep', workflow, where, step: newStep('wait', 'The new one') })
      if (!done.ok) throw new Error(`${key}: ${done.problem.message}`)
      const now = pictureIn(done.files, workflow)
      const added = now.steps.find((step) => step.title === 'The new one')!
      const its = laneOf(now, added)!
      const at = its.steps.indexOf(added)
      expect({ key, length: its.steps.length, at, before: its.steps[at - 1]?.id ?? '' }).toEqual({ key, length: lane.steps.length + 1, at: after ? lane.steps.indexOf(after) + 1 : 0, before: after?.id ?? '' })
    }
  })
  // One test for each step: "everything" grows with every new kind of step, and all of them together took longer than a test may
  for (const step of picture.steps) {
    test(`over which "${step.key}" can be pulled are the ones of "Move to…" and those inside itself, and each says what the command says`, () => {
      const around = placesAround(picture, step)
      const others = placesFor(picture, step)
      expect(around.filter((place) => others.some(({ key }) => key === place.key))).toEqual(others)
      const check = tryMoves(files, workflow, stepAt(picture, step))
      for (const place of around.filter((_, at) => at % 6 === step.path.length % 6 || !others.some(({ key }) => key === around[at]!.key))) {
        const done = edit(files, { do: 'moveStep', workflow, step: stepAt(picture, step), where: place.where })
        expect({ step: step.key, place: place.key, said: check(place.where) }).toEqual({ step: step.key, place: place.key, said: done.ok ? null : done.problem })
        if (!others.some(({ key }) => key === place.key)) expect(done).toMatchObject({ ok: false, problem: { code: 'into_itself' } })
      }
    })
  }
  for (const step of picture.steps) {
    test(`beside "${step.key}" leave out where it stands, and what is inside of it`, () => {
      const others = placesFor(picture, step)
      const inside = picture.steps.filter(({ key }) => key.startsWith(`${step.key}.`))
      expect(others.some(({ after }) => after === step || inside.includes(after!))).toBe(false)
      expect(others.some(({ owner }) => owner === step || inside.includes(owner!))).toBe(false)
      // A few of them for each step: all together they are nearly a thousand
      for (const { where } of others.filter((_, at) => at % 6 === step.path.length % 6)) {
        const done = edit(files, { do: 'moveStep', workflow, step: stepAt(picture, step), where })
        // Each one can be reached, unless something would be used before it is there
        if (!done.ok) expect(done.problem.code).toBe('too_early')
        else expect(done.change.size).toBeGreaterThan(0)
      }
    })
  }
  test('one up and one down stay in the list, and end at its ends', () => {
    for (const step of picture.steps) {
      const { steps } = laneOf(picture, step)!
      expect([oneUpOrDown(picture, step, -1)?.beside, oneUpOrDown(picture, step, 1)?.beside]).toEqual([steps[steps.indexOf(step) - 1], steps[steps.indexOf(step) + 1]])
    }
  })
  test('after a step is deleted there is another one to go on with', () => {
    for (const step of picture.steps) {
      const next = neighbourOf(picture, step)
      expect(next === null).toBe(picture.steps.length === 1)
      const done = edit(files, { do: 'removeStep', workflow, step: stepAt(picture, step), anyway: true })
      if (!done.ok) throw new Error(done.problem.message)
      const left = pictureIn(done.files, workflow)
      if (next) expect(left.steps.map((one) => nameOfStep(left, one))).toContain(nameOfStep(picture, next))
    }
  })
})

test('a new step for which nobody has said a place stands before the end of the run, and not behind it, where it is never reached', () => {
  const workflow = (...steps: object[]) => pictureOf('workflows/a.yaml', { id: 'a', title: 'A', steps })
  const wait = { id: 'look', title: 'Look', kind: 'wait', for: '1h' }
  const end = { id: 'done', title: 'Done', kind: 'end', result: 'answered' }
  expect(lastPlace(workflow(wait, end))?.key).toBe('after:look')
  expect(lastPlace(workflow(wait, end, { ...wait, id: 'dead' }))?.key).toBe('after:look')
  expect(lastPlace(workflow({ ...end, when: 'input.paid' }, wait))?.key).toBe('after:look')
  expect(lastPlace(workflow(wait))?.key).toBe('after:look')
  expect(lastPlace(workflow(end))).toMatchObject({ after: null, depth: 0 })
  expect(lastPlace(workflow())).toMatchObject({ after: null, depth: 0 })
})
