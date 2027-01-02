/**
 * The conversations of `bun run map:talks` (PRV-6, #2481) need a real model. What a program can check without one: that the truth of each question can be counted, and that an answer is held against it.
 *
 * It needs `TEST_DATABASE_URL`: `bun run test:platform company-map/__tests__/talks`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readQuestions, readUnanswerable } from '../../../infra/dev/company/questions.ts'
import { haveTalks, knownFor, readTalks, type Said } from '../talks.ts'
import { scriptedAgent } from '../agent.ts'
import { type MeasuredWorld, openMeasuredWorld, readOneSource, readOverTheMap } from '../world.ts'

let world: MeasuredWorld
beforeAll(async () => { world = await openMeasuredWorld({ way: 'map', model: null }) }, 300_000)
afterAll(async () => { await world?.close() }, 60_000)

test('each question of each conversation has an answer that is known', async () => {
  const talks = readTalks()
  expect(new Set(talks.map(({ talk }) => talk)).size).toBe(talks.length)
  for (const { talk, asks } of talks) for (const ask of asks) {
    const [known, is] = [await knownFor(world.truthUrl, ask), [ask.is ?? []].flat()]
    expect([talk, ask.q, known.length + is.length > 0, is.filter((one) => one !== 'no' && one !== 'ask')]).toEqual([talk, ask.q, true, []])
    for (const rows of known) expect([talk, ask.q, rows.length > 0 && rows.every(([, value]) => value !== null)]).toEqual([talk, ask.q, true])
  }
}, 60_000)

test('an answer is right, wrong or none at all, and the next question goes on from it', async () => {
  // the scripted model knows the questions of `map:measure` and nothing else
  world.scripted!.says = scriptedAgent({ questions: readQuestions(), unanswerable: readUnanswerable(), oneSource: readOneSource(), overTheMap: readOverTheMap() })
  const { question } = readQuestions().find(({ id }) => id === 'open-claims')!
  const [asksBack, saysNo] = [readUnanswerable().find(({ right }) => right === 'ask')!.question, readUnanswerable().find(({ right }) => right !== 'ask')!.question]
  const heard: Said[] = []
  const counts = await haveTalks(world, [{ talk: 'known', asks: [
    { q: question, sql: 'select count(*) from claims where is_open' }, { q: question, sql: ['select count(*) + 1 from claims where is_open', 'select count(*) + 2 from claims'] }, { q: asksBack, is: ['no', 'ask'] }, { q: saysNo, is: 'ask' },
  ] }], 1, (said) => void heard.push(...said))
  expect(heard.map(({ came }) => came)).toEqual(['right', 'wrong', 'right', 'refused'])
  expect(counts).toEqual({ right: 2, wrong: 1, refused: 1 })
  expect(heard[1]!.lines.filter((line) => line.startsWith('known'))).toHaveLength(2)
  // the last one went on from the one before it
  expect(world.scripted!.asked.at(-1)!.instructions).toContain('The person has asked before')
}, 60_000)
