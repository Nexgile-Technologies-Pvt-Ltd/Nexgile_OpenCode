/**
 * PRV-6 (#2481), "the same question in every place": twenty questions of the made-up company whose answer is known, each asked in every place where a number of the map can be asked for. The map, the
 * rows and the person are the same, so what stands there in the end has to be the same too.
 *
 * It needs `TEST_DATABASE_URL`: `bun run test:platform company-map/__tests__/places`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { answersOf, ASKERS, readQuestions } from '../../../infra/dev/company/questions.ts'
import { scriptedAgent } from '../agent.ts'
import { type Given, openPlaces, openTeams, type Place, placeQuestions } from '../places.ts'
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
  const askAll = async (place: Place): Promise<[string, Array<Given | null>]> => {
    const given: Array<Given | null> = []
    for (const question of QUESTIONS) given.push(await place.ask(question))
    return [place.name, given]
  }
  const got = new Map(await Promise.all(places.map(askAll)))
  const [slack] = places.splice(places.findIndex(({ name }) => name === 'Slack'), 1)
  await slack!.close!()
  places.push(await openTeams(world))
  got.set(...(await askAll(places.at(-1)!)))
  expect([...got.keys()]).toEqual(['Ask', 'Cowork', 'MCP', 'API', 'Desktop app', 'Terminal', 'Kept answer', 'Specs', 'Slack', 'Runtime', 'Teams'])
  // one number stands in a document, and not one for each country
  for (const [name, given] of got) expect([name, given.filter((one) => one !== null).length]).toEqual([name, name === 'Specs' ? QUESTIONS.filter(({ by }) => !by).length : 20])

  const asked = new Set(QUESTIONS.map(({ id }) => id))
  const known = readQuestions().filter(({ id }) => asked.has(id))
  // a program finds more pairs than the numbers alone, and leaves out what a person would still have to find out. A Runtime has no pairs in its package
  const [byMap, byNumber] = [answersOf(world.company, known, ASKERS[0], await world.found(ASKERS[0])), answersOf(world.company, known, ASKERS[0], 'number')]
  const differ: string[] = []
  QUESTIONS.forEach((question, at) => {
    const [right, without] = [byMap, byNumber].map((of) => {
      const answer = of.get(question.id)!
      return 'rows' in answer ? sayOf({ values: Object.fromEntries(answer.rows.map(([name, value]) => [question.label === undefined ? '' : name === null || name === 'unknown' ? 'belongs to none' : name, value.toFixed(2)])), says: [] }) : 'nothing'
    })
    for (const [name, all] of got) {
      const given = all[at]!
      if (given === null) continue
      const wanted = name === 'Runtime' ? without : right
      if (sayOf(given) !== wanted) differ.push(`${question.id}, ${name}: ${sayOf(given)}, and not ${wanted}`)
      // which rows find nobody in the other system is said beside the number: with the pairs of the map they are fewer
      const none = name === 'Runtime' ? /\b49 of 285\b/ : /\b4\b.*\b285\b/s
      if (right!.includes('belongs to none') && !('says' in given && given.says.some((one) => none.test(one)))) differ.push(`${question.id}, ${name}: it does not say how many have none: ${JSON.stringify(given)}`)
    }
  })
  expect(differ).toEqual([])
  expect(QUESTIONS).toHaveLength(20)
}, 300_000)

const sayOf = (given: Given): string => ('no' in given ? `no: ${given.no}` : Object.entries(given.values).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => `${name} ${value}`.trim()).join(', '))
