/**
 * The process of the two small models (`finder.ts` starts it): `bun worker.ts`. One finds names, addresses and user names, the other one what can
 * hurt people.
 *
 * It opens no connection, its environment holds nothing of the Runtime, and it prints no word of a text: only where something stands. Several
 * requests take turns, so that a short one does not wait for a long document. It ends when nobody speaks to it any more.
 */
import { findHarms } from '../harm/find-harms.ts'
import { type HarmWeights, readHarmWeights } from '../harm/model.ts'
import { findInWindows, type FoundMeaning } from './find-meanings.ts'
import { readWeights, type Weights } from './model.ts'
import { asNumbers, type FinderAnswer, type FinderRequest } from './protocol.ts'

export const MODEL_FILE = new URL('./model.bin', import.meta.url)
export const HARM_MODEL_FILE = new URL('../harm/model.bin', import.meta.url)

/** So long it works before it looks for a new request, and so often it says that it is at work. */
const TURN_MS = 10
const SAY_MS = 1_000

interface Models {
  meanings: Weights
  harms: HarmWeights
}

function* workOf(request: FinderRequest, models: Models): Generator<void, Array<readonly number[]>> {
  const found: Array<readonly number[]> = []
  for (const text of request.texts) {
    if (request.for === 'harms') found.push(yield* findHarms(text, models.harms))
    else {
      const finds: FoundMeaning[] = yield* findInWindows(text, models.meanings)
      found.push(asNumbers(finds))
    }
    yield
  }
  return found
}

const bytesOf = async (file: URL) => new Uint8Array(await Bun.file(file).arrayBuffer())

async function main(): Promise<void> {
  const models: Models = { meanings: readWeights(await bytesOf(MODEL_FILE)), harms: readHarmWeights(await bytesOf(HARM_MODEL_FILE)) }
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
