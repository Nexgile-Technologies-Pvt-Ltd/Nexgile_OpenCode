/**
 * One Runtime with many areas (END-5; docs/agents/sizing.md). What works in the background asks once where something waits, for all areas together, and then works there alone.
 * Nobody names the rounds here: whatever asks the database in each area every few seconds while nobody does anything is found by what it calls itself.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { AREA_FEATURES } from '../features.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const AREAS = 24
const WINDOW_MS = 40_000
/** What belongs to one visit to an area: the same question within this time counts once. */
const VISIT_MS = 2_000
/** Each round looks into each area once a minute without a question, and some do what they do every half a minute. Nothing comes more often than twice in this time. */
const MOST_VISITS = 2
/** What does come more often, and why. */
const OFTEN: Record<string, string> = {
  'alerts.round': 'every 15 seconds where there is an alert: each rule is asked of the runs, budgets and approvals of its own area',
}

/** Everybody asks this before each thing they do, so it says nothing of one round. What they do then has a name of its own. */
const BEFORE_WORK = 'stops.covering'

let t: TestInstallation
const ids = Array.from({ length: AREAS }, (_, at) => `plant-${at + 1}`)
/** When each question was asked in each area, by its name. */
const asked = new Map<string, Map<string, number[]>>()
const visits = (times: readonly number[]): number => times.filter((at, i) => i === 0 || at - times[i - 1]! > VISIT_MS).length

beforeAll(async () => {
  t = await createInstallation(withFeatures(...AREA_FEATURES))
  const settings = t.settings()
  const [first] = settings.areas
  const program = await t.start({}, { ...settings, areas: ids.map((id, at) => ({ ...first!, id, name: `Plant ${at + 1}` })) })
  const { store } = program.runtime
  const { inArea } = store
  store.inArea = (area, work, name = 'no name', ...more) => {
    const areas = asked.get(name) ?? asked.set(name, new Map()).get(name)!
    areas.set(area, [...(areas.get(area) ?? []), performance.now()])
    return inArea(area, work, name, ...more)
  }
}, 120_000)
afterAll(() => t?.drop())

test('while nobody does anything, no round asks in each area again and again', async () => {
  // the first look of each round is at all of them
  await Bun.sleep(20_000)
  asked.clear()
  await Bun.sleep(WINDOW_MS)
  const often = [...asked].flatMap(([name, areas]) => {
    const inAnArea = [...areas.values()].reduce((sum, times) => sum + visits(times), 0) / AREAS
    return name !== BEFORE_WORK && inAnArea > MOST_VISITS ? [[name, inAnArea] as const] : []
  })
  expect(often.filter(([name]) => !Object.hasOwn(OFTEN, name))).toEqual([])
  // it was really listened to, in every one of them
  expect(Object.keys(OFTEN).map((name) => asked.get(name)?.size)).toEqual(Object.keys(OFTEN).map(() => AREAS))
}, 90_000)
