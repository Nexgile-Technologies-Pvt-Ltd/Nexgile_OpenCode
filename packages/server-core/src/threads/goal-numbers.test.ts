/**
 * #2470: a number of the company map measures the goal of a workstream: it is asked in the name of whoever set the goal, a value of another meaning does not count until a person says so, a source
 * that is away for a moment is asked again, and the page of the number hears how the goal stands.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetThreadSessions } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { updateProject } from '@nexgile/shared/projects'
import { asksTheMap, type GoalInput } from '@nexgile/shared/threads/goals'
import type { GoalNumbersHost, GoalStands, NumberAnswered, NumberQuestion } from './goal-numbers'
import { MIA, until, World } from './goal-world.test-support'

const MEASURE = { kind: 'map', number: 'on-time', title: 'Delivered on time', days: 7 } as const
const ON_TIME: Partial<GoalInput> = { title: 'Nine of ten come on time', measure: MEASURE, runs: 1, unit: '%', way: 'over', target: 95 }

let dir: string
let world: World
let answers: Record<string, NumberAnswered>
let asked: NumberQuestion[]
let stands: GoalStands[]
/** How long a source takes. */
let takesMs: number
let hasMap: boolean
const numbers: GoalNumbersHost = {
  isOn: () => hasMap,
  find: async () => ({ numbers: [], isMore: false }),
  ask: async (question, signal) => {
    asked.push(question)
    if (takesMs > 0) await Bun.sleep(takesMs)
    return signal.aborted ? 'stopped' : (answers[question.number] ?? { no: 'The number is not there.', isAway: false })
  },
  stands: goal => { stands.push(structuredClone(goal)) },
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'goal-numbers-'))
  ;[answers, asked, stands, takesMs, hasMap] = [{ 'on-time': { value: 90, meaning: 'm1' } }, [], [], 0, true]
  world = new World(dir, { goals: { isOn: () => true, may: () => 'yes', numbers, clock: { now: () => world.time, settleMs: 5, askAgainMs: [20, 20], awayAgainMs: [15, 15] } } })
  addTrustedFolder(world.folder)
  world.project()
})
afterEach(() => {
  world.kill()
  forgetThreadSessions()
  removeTrustedFolder(world.folder)
  rmSync(dir, { recursive: true, force: true })
})
const values = () => world.goal.values.map(({ value, not }) => [value, not?.why ?? 'counts'])

describe('a round', () => {
  it('asks once for its number in the name of whoever set the goal, over its days and on its clock, and keeps what it means', async () => {
    await world.set({ ...ON_TIME, runs: 3 })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toEqual({
      personId: MIA.id, projectId: world.projectId, number: 'on-time', days: 7, timeZone: world.goalInput.timeZone,
      goal: { projectId: world.projectId, goalId: world.goal.goal.id, version: expect.any(Number), by: MIA.id, now: { workstream: 'Shop', slug: world.slug, way: 'over', target: 95, until: null, unit: '%', isPaused: false, numbers: [{ id: 'on-time', days: 7, isMain: true }] } },
    })
    expect(world.goal.values).toMatchObject([{ value: 90, measured: 'the number "Delivered on time" of the company map over the 7 days before', meanings: { 'on-time': 'm1' } }])
    expect(world.goal.goal.measuredAs).toMatchObject({ meanings: { 'on-time': 'm1' } })
    expect(world.asked[0]).toContain('Now: 90%')
    answers['on-time'] = { value: 96, meaning: 'm1' }
    world.script = () => 'It is done.'
    await world.days(1)
    expect(asked.at(-1)!.goal!.now!.numbers).toEqual([{ id: 'on-time', days: 7, isMain: true, meaning: 'm1' }])
    expect(world.goal.goal.over?.why).toBe('reached')
    // the channel is told nothing of its value
    expect(world.chat.flatMap(entry => (entry.kind === 'event' && entry.goal ? [entry.goal.ofMap] : []))).toEqual([true, true])
  })

  it('another meaning: the value does not count, nothing is reached with it, and it counts once a person says so', async () => {
    await world.set(ON_TIME)
    answers['on-time'] = { value: 99, meaning: 'm2' }
    world.script = () => 'I looked at it.'
    await world.days(1)
    expect(values()).toEqual([[90, 'counts'], [99, 'changed_meaning']])
    expect(world.goal.values[1]!.not).toEqual({ why: 'changed_meaning', numbers: ['Delivered on time'] })
    expect(world.goal.goal.state).toBe('active')
    expect(world.asked.at(-1)).toContain('"Delivered on time"')
    await world.days(1)
    expect(values().at(-1)).toEqual([99, 'changed_meaning'])
    await world.act('count_from_now')
    expect(world.goal.goal.measuredAs).toMatchObject({ meanings: { 'on-time': 'm2' }, by: MIA })
    expect(stands.findLast(({ now }) => now)!.now!.numbers[0]!.meaning).toBe('m2')
    // what was measured when it meant something else is no beginning for the values of now
    expect(values()).toEqual([[90, 'changed_meaning'], [99, 'counts'], [99, 'counts'], [99, 'counts']])
    expect(world.goal.values[0]!.not).toEqual({ why: 'changed_meaning', numbers: ['Delivered on time'] })
    expect(world.goal.goal.over?.why).toBe('reached')
  })

  it('a source that is away for a moment is asked again in the same round', async () => {
    answers['on-time'] = { no: 'ERP does not answer.', isAway: true }
    world.service.goals!.set('ws', world.projectId, { ...world.goalInput, ...ON_TIME }, null, MIA)
    await until(() => asked.length === 2, 'it asks again')
    answers['on-time'] = { value: 91, meaning: 'm1' }
    await world.settled()
    expect(values()).toEqual([[91, 'counts']])
    expect(world.goal.rounds).toMatchObject([{ n: 1, state: 'done' }])
    expect(world.news).toEqual(['set'])
  })

  it('one that stays away: the round says why after the last try, no value stands there, and the next day is asked as always', async () => {
    answers['on-time'] = { no: 'ERP does not answer.', isAway: true }
    await world.set(ON_TIME)
    expect(asked).toHaveLength(3)
    expect(values()).toEqual([])
    expect(world.news).toEqual(['set', 'not_measured'])
    expect(world.chat.findLast(entry => entry.kind === 'event')).toMatchObject({ detail: expect.stringContaining('ERP does not answer.') })
    answers['on-time'] = { value: 91, meaning: 'm1' }
    await world.days(1)
    expect(values()).toEqual([[91, 'counts']])
  })

  it.each<[string, NumberAnswered | undefined, number]>([
    ['whoever set it may not ask any more', { no: 'You may not ask for it.', isAway: false }, 1],
    ['the map is switched off', 'off', 1],
    ['the platform does not answer', 'unreachable', 3],
  ])('%s: there is no value, and no zero', async (_why, answer, times) => {
    answers['on-time'] = answer!
    await world.set(ON_TIME)
    expect([values(), asked.length, world.news]).toEqual([[], times, ['set', 'not_measured']])
  })

  it('a pause while it waits to ask again asks nobody', async () => {
    answers['on-time'] = { no: 'ERP does not answer.', isAway: true }
    world.service.goals!.set('ws', world.projectId, { ...world.goalInput, ...ON_TIME }, null, MIA)
    await until(() => asked.length === 1, 'it asks')
    await world.act('pause')
    const before = asked.length
    await Bun.sleep(60)
    expect(asked.length).toBe(before)
    expect(stands.at(-1)).toMatchObject({ now: { isPaused: true } })
  })

  it('what must not get worse can be a number of the map beside a command', async () => {
    answers['on-time'] = { value: 90, meaning: 'm1' }
    await world.set({ guards: [{ name: 'On time', measure: MEASURE, way: 'not_below' }] })
    expect(world.goal.values).toMatchObject([{ value: 90, guards: [{ name: 'On time', value: 90, from: 90, isKept: true }], meanings: { 'on-time': 'm1' } }])
    expect(asked[0]!.goal!.now!.numbers).toEqual([{ id: 'on-time', days: 7, isMain: false }])
    answers['on-time'] = { no: 'You may not ask for it.', isAway: false }
    world.commit('More')
    await world.days(1)
    expect(world.chat.findLast(entry => entry.kind === 'event')).toMatchObject({ detail: expect.stringContaining('"On time" could not be measured. You may not ask for it.') })
  })
})

describe('Try the measurement', () => {
  it('asks in the name of whoever presses it, and keeps nothing', async () => {
    const other = { id: 'noor', name: 'Noor' }
    expect(await world.service.goals!.tryMeasure('ws', world.projectId, { ...world.goalInput, ...ON_TIME }, new AbortController().signal, other)).toMatchObject({ value: '90%' })
    expect(asked).toEqual([{ personId: 'noor', projectId: world.projectId, number: 'on-time', days: 7, timeZone: world.goalInput.timeZone, goal: null }])
    expect(stands).toEqual([])
  })
  it('says why there is nothing', async () => {
    answers['on-time'] = { no: 'Victor may not ask for it.', isAway: false }
    await expect(world.service.goals!.tryMeasure('ws', world.projectId, { ...world.goalInput, ...ON_TIME }, new AbortController().signal, MIA)).rejects.toThrow('Victor may not ask for it.')
  })
})

describe('the page of the number', () => {
  it('hears of each change and of the end, and nothing of a goal that a command measures', async () => {
    await world.set()
    await world.act('pause')
    await world.act('end')
    expect(stands).toEqual([])
    await world.set(ON_TIME)
    await world.act('pause')
    await world.act('resume')
    await world.set({ ...ON_TIME, target: 97 })
    expect(stands.map(({ now }) => now && [now.target, now.isPaused])).toEqual([[95, false], [95, true], [95, false], [97, false]])
    const versions = stands.map(({ version }) => version)
    expect(versions).toEqual([...versions].sort((a, b) => a - b))
    await world.act('end')
    expect(stands.at(-1)).toMatchObject({ goalId: world.goal.goal.id, now: null })
  })
  it('hears that the goal is measured another way', async () => {
    await world.set(ON_TIME)
    await world.set({})
    expect(asksTheMap(world.goal.goal)).toBe(false)
    expect(stands.at(-1)).toMatchObject({ now: null })
  })
  it('hears of another name, of an archive and of a workstream that is deleted, and each only once', async () => {
    await world.set(ON_TIME)
    const goals = world.service.goals!
    const saved = () => { stands = []; goals.saved('ws', [world.projectId]); goals.saved('ws', [world.projectId]); return stands.map(({ now }) => now && [now.workstream, now.isPaused]) }
    saved()
    expect(saved()).toEqual([])
    updateProject(world.root, world.slug, { name: 'The shop' })
    expect(saved()).toEqual([['The shop', false]])
    updateProject(world.root, world.slug, { archivedAt: 1 } as never)
    expect(saved()).toEqual([['The shop', true]])
    stands = []
    goals.gone('ws', world.projectId)
    expect(stands).toMatchObject([{ goalId: world.goal.goal.id, now: null }])
  })
})

it('says that numbers can measure a goal only where there are some', async () => {
  expect((await world.service.goals!.view('ws', world.projectId)).hasNumbers).toBe(true)
  hasMap = false
  expect((await world.service.goals!.view('ws', world.projectId)).hasNumbers).toBeUndefined()
})
