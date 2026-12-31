/**
 * The process of the small models (`finder.ts` starts it): `bun worker.ts`. One finds names, addresses and user names, another one
 * towns, countries, regions, organisations and jobs, and two others what can hurt people.
 *
 * It opens no connection, its environment holds nothing of the Runtime, and it prints no word of a text: only where something stands. Several
 * requests take turns, so that a short one does not wait for a long document. It ends when nobody speaks to it any more.
 */
import { readFileSync } from 'node:fs'
import { findHarms, type HarmModels, readHarmModels } from '../harm/find-harms.ts'
import { findPlacesInWindows } from '../places/find-places.ts'
import { PLACES_FILE, type PlaceWeights, readPlaceWeights } from '../places/model.ts'
import { findInWindows } from './find-meanings.ts'
import { readWeights, type Weights } from './model.ts'
import { asNumbers, type FinderAnswer, type FinderRequest, placesAsNumbers } from './protocol.ts'

export const MODEL_FILE = new URL('./model.bin', import.meta.url)

/** So long it works before it looks for a new request, and so often it says that it is at work. */
const TURN_MS = 10
const SAY_MS = 1_000

interface Models {
  meanings: Weights
  harms: HarmModels
  /** Read when the first text asks for it: most areas let towns and jobs through. */
  places(): PlaceWeights
}

function* workOf(request: FinderRequest, models: Models): Generator<void, Array<readonly number[]>> {
  const found: Array<readonly number[]> = []
  for (const text of request.texts) {
    if (request.for === 'harms') found.push(yield* findHarms(text, models.harms))
    else if (request.for === 'places') found.push(placesAsNumbers(yield* findPlacesInWindows(text, models.places(), models.meanings.lists)))
    else found.push(asNumbers(yield* findInWindows(text, models.meanings)))
    yield
  }
  return found
}

async function main(): Promise<void> {
  const [meanings, harms] = await Promise.all([Bun.file(MODEL_FILE).bytes(), readHarmModels()])
  let places: PlaceWeights | undefined
  const models: Models = { meanings: readWeights(meanings), harms, places: () => (places ??= readPlaceWeights(readFileSync(PLACES_FILE))) }
  const say = (answer: FinderAnswer) => process.stdout.write(`${JSON.stringify(answer)}\n`)
  const open: Array<{ id: number; work: Generator<void, Array<readonly number[]>> }> = []
  let isWorking = false
  let said = performance.now()

  async function work(): Promise<void> {
    isWorking = true
    let since = performance.now()
    for (let next = open.shift(); next; next = open.shift()) {
      const { done, value } = next.work.next()
      if (done) say({ id: next.id, found: value })
      else open.push(next)
      const now = performance.now()
      if (done) said = now
      else if (now - said > SAY_MS) {
        say({ at: next.id })
        said = now
      }
      if (now - since > TURN_MS) {
        await new Promise((resolve) => setImmediate(resolve))
        since = performance.now()
      }
    }
    isWorking = false
  }

  say({ ready: true })
  for await (const line of console) {
    if (line === '') continue
    const request = JSON.parse(line) as FinderRequest
    open.push({ id: request.id, work: workOf(request, models) })
    if (!isWorking) void work()
  }
  process.exit(0)
}

if (import.meta.main) await main()
