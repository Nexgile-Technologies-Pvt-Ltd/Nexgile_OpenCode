/**
 * PRV-6 (#2481), "the same question in every place": twenty questions of the made-up company whose answer is known, each asked in every place where a number of the map can be asked for. The map, the
 * rows and the person are the same, so what stands there in the end has to be the same too.
 *
 * It needs `TEST_DATABASE_URL`: `bun run test:platform company-map/__tests__/places`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { answersOf, ASKERS, readQuestions } from '../../../infra/dev/company/questions.ts'
import { scriptedAgent } from '../agent.ts'
import { type Given, openPlaces, type Place, placeQuestions } from '../places.ts'
import { type MeasuredWorld, openMeasuredWorld, readOverTheMap } from '../world.ts'

const QUESTIONS = placeQuestions()
let world: MeasuredWorld
let places: Place[]
beforeAll(async () => {
  // a program has no rows of its own, so each source gives everybody all of them
  world = await openMeasuredWorld({ way: 'map', model: null, everyRow: true, at: Date.now() })
  world.scripted!.says = scriptedAgent({ questions: readQuestions(), unanswerable: [], oneSource: [], overTheMap: readOverTheMap() })
  places = await openPlaces(world, QUESTIONS)
}, 120_000)
afterAll(async () => {
  await Promise.all((places ?? []).map((place) => place.close?.()))
  await world?.close()
}, 60_000)

test('twenty questions have one answer, wherever somebody asks them, and it is the known one', async () => {
  // the places side by side, and the questions of each one after the other, as a person asks them
  const got = new Map(await Promise.all(places.map(async (place): Promise<[string, Given[]]> => {
    const given: Given[] = []
    for (const question of QUESTIONS) given.push(await place.ask(question))
    return [place.name, given]
  })))
  expect([...got.keys()]).toEqual(['Ask', 'Cowork', 'MCP', 'API', 'Slack', 'Runtime'])

  const asked = new Set(QUESTIONS.map(({ id }) => id))
  const known = readQuestions().filter(({ id }) => asked.has(id))
  // what a program can find belongs to none where a person would still find out to whom it belongs
  const right = [answersOf(world.company, known, ASKERS[0]), answersOf(world.company, known, ASKERS[0], 'number')]
  const differ: string[] = []
  QUESTIONS.forEach((question, at) => {
    const all = [...got].map(([name, given]) => [name, sayOf(given[at]!)] as const)
    const answers = right.map((of) => { const answer = of.get(question.id)!; return 'rows' in answer ? sayOf({ values: Object.fromEntries(answer.rows.map(([name, value]) => [question.label === undefined ? '' : name === null || name === 'unknown' ? 'belongs to none' : name, value.toFixed(2)])), says: [] }) : 'nothing' })
    for (const [name, said] of all) if (!answers.includes(said)) differ.push(`${question.id}, ${name}: ${said}, and not ${answers[0]}`)
    if (new Set(all.map(([, said]) => said)).size > 1) differ.push(`${question.id} has several answers: ${all.map(([name, said]) => `${name} ${said}`).join('; ')}`)
  })
  expect(differ).toEqual([])
  expect(QUESTIONS).toHaveLength(20)
}, 110_000)

const sayOf = (given: Given): string => ('no' in given ? `no: ${given.no}` : Object.entries(given.values).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => `${name} ${value}`.trim()).join(', '))
