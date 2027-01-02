/** A stop of the area, of a connection or of a model (RTM-10) holds the models of a search too: each call asks first, whoever makes it. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import type { Stop, StopQuestion } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { readModelSettings } from '../../models/index.ts'
import { localSecrets } from '../../secrets/local.ts'
import { coveringStop } from '../../stops/index.ts'
import { type EmbeddingVendors, startEmbeddingVendors } from '../../testing/index.ts'
import { createVectorModels, QuestionVectors, SecondReader, trySorting, tryVectors, VectorProblem } from '../index.ts'

let vendors: EmbeddingVendors
beforeAll(() => {
  vendors = startEmbeddingVendors()
})
afterAll(() => vendors.close())
beforeEach(() => {
  vendors.reset()
  asked.length = 0
  stops = []
  isAway = false
})

const AREA = 'finance'
const never = new AbortController().signal
const asked: StopQuestion[] = []
let stops: Stop[] = []
/** The database does not say whether there is a stop. */
let isAway = false
const stop = (covers: Stop['covers'], id: string | null): Stop => ({ stopId: 's1', covers, id, form: 'pause', allowsReserve: true, reason: 'It costs too much.', by: 'otto', at: '2026-12-30T10:00:00Z' as Stop['at'] })

function modelsOf(roles: Record<string, unknown>) {
  const key = { env: 'KEY' }
  const connections = { own: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key }, other: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key }, here: { kind: 'on-this-machine', folder: '/nowhere/granite' } }
  const reading = readModelSettings({ connections, areas: { [AREA]: roles } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  const { settings } = reading
  return createVectorModels({
    connectionsOf: () => settings.connections, choiceOf: (area) => settings.areas[area]?.embedding, sortingChoiceOf: (area) => settings.areas[area]?.['search-sorting'],
    secrets: localSecrets({ KEY: 'made-up-key' }), network: { fetch: fetch as Fetch } as never, clock: systemClock, sortsHere: { command: ['/nowhere/program'] },
    stops: { covering: async (question) => (asked.push(question), isAway ? Promise.reject(new Error('no database')) : coveringStop(stops, question)) },
  })
}
const problemOf = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (reason: unknown) => reason)
  return error instanceof VectorProblem ? { code: error.code, message: error.message, again: error.retryAfterMs } : error
}
const EMBEDDING = { connection: 'own', model: 'bge-m3' }
const GRANITE = 'granite-embedding-311m-multilingual-r2'
const SORTING = { connection: 'other', model: 'reader-1' }
const both = () => modelsOf({ embedding: EMBEDDING, 'search-sorting': SORTING })
const callsOf = (models: ReturnType<typeof modelsOf>) => {
  const { model, uses } = models.of(AREA)!
  return {
    question: () => model.question('reimbursement', never),
    passages: () => model.passages([{ heading: '', text: 'A refund.' }], never),
    'the one before': () => models.again(AREA, model.name, uses)!.question('reimbursement', never),
    'one by its name': () => models.by(AREA, uses)!.question('reimbursement', never),
    sorting: () => models.sorting(AREA)!.scores('reimbursement', ['A refund.'], never),
  }
}

describe('each call of a model of the search', () => {
  test('goes out as long as nobody has stopped anything, and asks each time', async () => {
    for (const [name, call] of Object.entries(callsOf(both()))) expect([name, await problemOf(call())]).toEqual([name, null])
    expect(vendors.seen).toHaveLength(5)
    expect(asked).toEqual([...Array.from({ length: 4 }, () => ({ areaId: AREA, connection: 'own', model: 'bge-m3' })), { areaId: AREA, connection: 'other', model: 'reader-1' }])
  })

  test.each([
    ['area', null, 'Somebody has stopped this area.'],
    ['runtime', null, 'Somebody has stopped this Runtime.'],
    ['connection', 'own', 'Somebody has stopped the connection "own".'],
    ['model', 'bge-m3', 'Somebody has stopped the model "bge-m3".'],
    ['connection', 'other', 'Somebody has stopped the connection "other".'],
    ['model', 'reader-1', 'Somebody has stopped the model "reader-1".'],
  ] as const)('a stop of the %s %s holds the calls that it covers, and no other one', async (covers, id, message) => {
    stops = [stop(covers, id)]
    const isHeld = (name: string): boolean => id === null || (id === 'own' || id === 'bge-m3') !== (name === 'sorting')
    for (const [name, call] of Object.entries(callsOf(both()))) {
      vendors.reset()
      expect([name, await problemOf(call())]).toEqual([name, isHeld(name) ? { code: 'stopped', message, again: 5_000 } : null])
      expect([name, vendors.seen.length]).toEqual([name, isHeld(name) ? 0 : 1])
    }
  })

  test('holds from the next call on and goes on with the one after it, in the hands of somebody who has the model already', async () => {
    const { question } = callsOf(both())
    await question()
    stops = [stop('model', 'bge-m3')]
    expect(await problemOf(question())).toMatchObject({ code: 'stopped' })
    stops = []
    await question()
    expect(vendors.seen).toHaveLength(2)
  })

  test('when nobody can say whether there is a stop, nothing is sent', async () => {
    isAway = true
    for (const call of Object.values(callsOf(both()))) expect(await problemOf(call())).toEqual({ code: 'stopped', message: 'Nobody can say now whether it is allowed, so nothing was sent.', again: 5_000 })
    expect(vendors.seen).toEqual([])
  })

  test('the models on this machine, which all areas have together, are held by the names that the area has for them', async () => {
    const models = modelsOf({ embedding: { connection: 'here', model: GRANITE } })
    const calls = { question: () => models.of(AREA)!.model.question('reimbursement', never), sorting: () => models.sorting(AREA)!.scores('reimbursement', ['A refund.'], never) }
    expect(await problemOf(calls.question())).toMatchObject({ code: 'not_there' })
    for (const [name, id, held] of [['connection', 'here', ['question', 'sorting']], ['model', GRANITE, ['question']]] as const) {
      stops = [stop(name, id)]
      for (const [call, ask] of Object.entries(calls)) expect([name, call, (await problemOf(ask())) as unknown]).toEqual([name, call, held.some((one) => one === call) ? expect.objectContaining({ code: 'stopped' }) : expect.not.objectContaining({ code: 'stopped' })])
    }
    await models.close()
  })
})

describe('whoever asks them', () => {
  const forVendor = async <T>(_area: string, what: T): Promise<T> => what

  test('compares words, keeps the first order, and says that a person has stopped it, not that it does not answer', async () => {
    const models = both()
    const questions = new QuestionVectors({ clock: systemClock, forVendor })
    const second = new SecondReader({ clock: systemClock, models, forVendor })
    const hits = [{ place: '', text: 'A refund.' }, { place: '', text: 'A parcel.' }]
    stops = [stop('area', null)]
    expect(await questions.of({ areaId: AREA }, models.of(AREA)!.model, 'reimbursement')).toEqual({ without: 'stopped', why: 'Somebody has stopped this area.' })
    expect(await second.read({ areaId: AREA }, 'reimbursement', hits, true)).toEqual({ why: 'stopped' })
    stops = []
    expect(await questions.of({ areaId: AREA }, models.of(AREA)!.model, 'reimbursement')).toMatchObject({ savedMs: 0 })
    expect(await second.read({ areaId: AREA }, 'reimbursement', hits, true)).toMatchObject({ scores: [expect.any(Number), expect.any(Number)] })
  })

  test('a test that a person presses says so too, and sends nothing', async () => {
    stops = [stop('connection', 'own'), stop('connection', 'other')]
    expect((await tryVectors(both(), AREA, never)).problem).toEqual({ code: 'stopped', message: 'Somebody has stopped the connection "own".' })
    expect((await trySorting(both(), AREA, never)).problem).toEqual({ code: 'stopped', message: 'Somebody has stopped the connection "other".' })
    expect(vendors.seen).toEqual([])
  })
})
