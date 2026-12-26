/**
 * Work for the test of the chart (infra/tests/agent-runtime-chart.test.ts): starts many refunds with an access key, reads the list of
 * runs all the time, and says at the end whether each run came to its end, whether each refund was booked once, and for how long at most
 * a request had to be sent again. In the meantime the test kills a replica.
 *
 *   bun load.ts <how many refunds> <number of the first invoice>
 *   bun load.ts refunds <how many> <number of the first invoice>     # only says what is booked for them
 */
import { z } from 'zod'
import { DEV_LEDGERLY } from '../../dev/fake-business.ts'
import { ask, giveAccess, installExample, signIn } from '../compose/ida.ts'

const ONLY_LOOK = process.argv[2] === 'refunds'
const [COUNT, FIRST] = process.argv.slice(ONLY_LOOK ? 3 : 2).map(Number) as [number, number]
/** Each load takes invoices of its own, because an invoice that is paid back already is not paid back again. */
const INVOICES = Array.from({ length: COUNT }, (_, index) => FIRST + index)
const SERVICE = process.env.RUNTIME_SERVICE!
const GIVE_UP_MS = 60_000
/** A replica whose address is taken away with it says nothing more, not even that the connection is over: then the request is sent again. */
const ANSWER_MS = 5_000

let longestMs = 0
let again = 0

/** Sends until an answer comes, as a program of a customer does, and measures for how long it did not come. */
async function send(key: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const from = performance.now()
  for (;;) {
    try {
      const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(init.headers as Record<string, string>) }
      const response = await fetch(`${SERVICE}/api/v1/areas/finance${path}`, { ...init, headers, keepalive: false, signal: AbortSignal.timeout(ANSWER_MS) })
      const body: unknown = await response.json()
      if (response.ok) {
        longestMs = Math.max(longestMs, performance.now() - from)
        return body
      }
      // the Runtime says that it cannot now: every other refusal is a fault of this program
      if (response.status < 500) throw new Error(`stop: ${path} answered ${response.status}: ${JSON.stringify(body)}`)
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('stop: ')) throw err
    }
    if (performance.now() - from > GIVE_UP_MS) throw new Error(`No answer to ${path} in ${GIVE_UP_MS / 1000} seconds.`)
    again += 1
    await Bun.sleep(100)
  }
}

/** How often the finance system has booked each of these invoices. */
async function refunds(): Promise<{ booked: number; bookedTwice: number }> {
  const booked = new Map<string, number>()
  const Page = z.object({ items: z.array(z.object({ invoiceId: z.string() })), nextCursor: z.string().nullish() })
  for (let cursor: string | null | undefined = ''; cursor !== null && cursor !== undefined; ) {
    const response: Response = await fetch(`${process.env.LEDGERLY}/refunds?limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, { headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.readOnly } })
    const page: z.infer<typeof Page> = Page.parse(await response.json())
    for (const { invoiceId } of page.items) if (INVOICES.includes(Number(invoiceId.replace('inv-', '')))) booked.set(invoiceId, (booked.get(invoiceId) ?? 0) + 1)
    cursor = page.nextCursor
  }
  return { booked: booked.size, bookedTwice: [...booked.values()].filter((count) => count > 1).length }
}

if (ONLY_LOOK) {
  console.log(`REPORT ${JSON.stringify(await refunds())}`)
  process.exit()
}

await signIn('ida@acme.test')
await installExample()
await giveAccess()
const { key } = await ask(z.object({ key: z.string() }), '/areas/finance/access-keys', { name: 'The mailbox', role: 'operator', endsAt: new Date(Date.now() + 86_400_000).toISOString() })

console.log('The load begins.')
let isOver = false
const reads = (async () => {
  let count = 0
  for (; !isOver; count++) {
    await send(key, '/runs?limit=20')
    await Bun.sleep(100)
  }
  return count
})()

const mark = process.env.HOSTNAME ?? 'load'
const runs = await Promise.all(
  INVOICES.map(async (number, index) => {
    await Bun.sleep(index * 100)
    const input = { letterId: `${mark}-${number}`, customerId: `cus-${number}`, letter: `The pens of invoice inv-${number} are broken. I want my money back.` }
    const { runId } = z.object({ runId: z.string() }).parse(await send(key, '/workflows/refund/runs', { method: 'POST', body: JSON.stringify({ input }), headers: { 'idempotency-key': input.letterId } }))
    return runId
  }),
)

const states: Record<string, number> = {}
for (const run of runs) {
  let state = ''
  for (let left = 180; left > 0 && !['done', 'failed', 'canceled', 'overdue'].includes(state); left--) {
    if (state !== '') await Bun.sleep(1000)
    state = z.object({ state: z.string() }).parse(await send(key, `/runs/${run}`)).state
  }
  states[state] = (states[state] ?? 0) + 1
}
isOver = true

const report = { runs: new Set(runs).size, states, ...(await refunds()), reads: await reads, sentAgain: again, longestMs: Math.round(longestMs) }
console.log(`REPORT ${JSON.stringify(report)}`)
