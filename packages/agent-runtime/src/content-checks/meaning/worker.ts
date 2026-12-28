/**
 * The process of the small model that finds names, addresses and user names (`finder.ts` starts it): `bun worker.ts`.
 *
 * It opens no connection, its environment holds nothing of the Runtime, and it prints no word of a text: only where something stands. Several
 * requests take turns, so that a short one does not wait for a long document. It ends when nobody speaks to it any more.
 */
import { findInWindows, type FoundMeaning } from './find-meanings.ts'
import { readWeights, type Weights } from './model.ts'
import { asNumbers, type FinderAnswer, type FinderRequest } from './protocol.ts'

export const MODEL_FILE = new URL('./model.bin', import.meta.url)

/** So long it works before it looks for a new request, and so often it says that it is at work. */
const TURN_MS = 10
const SAY_MS = 1_000

function* workOf({ texts }: FinderRequest, weights: Weights): Generator<void, number[][]> {
  const found: number[][] = []
  for (const text of texts) {
    const finds: FoundMeaning[] = yield* findInWindows(text, weights)
    found.push(asNumbers(finds))
    yield
  }
  return found
}

async function main(): Promise<void> {
  const weights = readWeights(new Uint8Array(await Bun.file(MODEL_FILE).arrayBuffer()))
  const say = (answer: FinderAnswer) => process.stdout.write(`${JSON.stringify(answer)}\n`)
  const open: Array<{ id: number; work: Generator<void, number[][]> }> = []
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
    open.push({ id: request.id, work: workOf(request, weights) })
    if (!isWorking) void work()
  }
  process.exit(0)
}

if (import.meta.main) await main()
