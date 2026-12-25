/**
 * The last program of `docker compose up` (../compose.yaml): Ida installs the example "refund" and starts it for the letters of three
 * customers. One refund is booked in Ledgerly, one waits for a person, and one is refused by the rule. It says what came out, and fails
 * when that is something else. At a second start the letters are there already: it only looks.
 */
import { z } from 'zod'
import { DEV_LEDGERLY } from '../../dev/fake-business.ts'
import { ask, giveAccess, installExample, signIn, Stop } from './ida.ts'
import { BUSINESS_PORT, RUNTIME } from './people.ts'

const LETTERS = [
  { letterId: 'letter-1', customerId: 'cus-1001', letter: 'One of the office chairs of invoice inv-1001 arrived broken. Please pay the 480.00 euros back.', result: 'booked' },
  { letterId: 'letter-2', customerId: 'cus-1001', letter: 'The conference table of invoice inv-1002 has a damaged leg. I would like to have 1200.00 euros back.', result: 'waits' },
  { letterId: 'letter-3', customerId: 'cus-1003', letter: 'The display units of invoice inv-1005 came much too late. I want my money back.', result: 'refused' },
]
const MOST_SECONDS = 120

const Run = z.object({ id: z.string(), state: z.string(), waitsFor: z.array(z.object({ role: z.string().nullable() })) })
const Events = z.object({ events: z.array(z.object({ event: z.looseObject({ problem: z.object({ message: z.string() }).nullish(), output: z.unknown().optional() }) })) })
const End = z.object({ result: z.string(), message: z.string() })

/** Starts the letter, waits until its run is over or waits for a person, and says what came out. */
async function send({ result: wanted, ...input }: (typeof LETTERS)[number]): Promise<void> {
  const { runId } = await ask(z.object({ runId: z.string() }), '/areas/finance/workflows/refund/runs', { input })
  let run = await ask(Run, `/areas/finance/runs/${runId}`)
  for (let left = MOST_SECONDS; ['queued', 'running'].includes(run.state) || (run.state === 'waiting' && run.waitsFor.length === 0); left--) {
    if (left === 0) throw new Stop(`${input.letterId}: nothing came out in ${MOST_SECONDS} seconds. Its run ${runId} is "${run.state}".`)
    await Bun.sleep(1000)
    run = await ask(Run, `/areas/finance/runs/${runId}`)
  }
  const page = `${RUNTIME}/areas/finance/runs/${runId}`
  if (run.state === 'waiting') {
    if (wanted !== 'waits') throw new Stop(`${input.letterId}: waits for ${run.waitsFor[0]?.role}, and not "${wanted}". ${page}`)
    return console.log(`${input.letterId}: waits for the role ${run.waitsFor[0]?.role}. Sign in as lena@acme.test to decide: ${page}`)
  }
  const { events } = await ask(Events, `/areas/finance/runs/${runId}/events`)
  const all = events.map(({ event }) => event)
  if (run.state !== 'done') throw new Stop(`${input.letterId}: its run is "${run.state}". ${all.at(-1)?.problem?.message ?? ''} ${page}`)
  // what the step of the kind "end" says
  const end = all.map(({ output }) => End.safeParse(output)).find(({ success }) => success)?.data
  // at a later start somebody may have decided about the second letter
  if (end?.result !== wanted && wanted !== 'waits') throw new Stop(`${input.letterId}: ended with "${end?.result}", and not with "${wanted}". ${page}`)
  console.log(`${input.letterId}: ${end?.result}. ${end?.message} ${page}`)
}

async function booked(): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${BUSINESS_PORT}/ledgerly/refunds?invoiceId=inv-1001`, { headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.readOnly } })
  const { items } = z.object({ items: z.array(z.object({ id: z.string(), amount: z.string(), currency: z.string() })) }).parse(await response.json())
  console.log(items.length === 0 ? 'The made-up finance system keeps its refunds in memory, and was started again since then.' : `In the finance system Ledgerly: ${items.map(({ id, amount, currency }) => `${id} of ${amount} ${currency}`).join(', ')} for inv-1001.`)
}

try {
  await signIn('ida@acme.test')
  await installExample()
  await giveAccess()
  for (const letter of LETTERS) await send(letter)
  await booked()
  console.log(`\nIt works. Open ${RUNTIME} and sign in as ida@acme.test, who started all this, or as lena@acme.test, who is asked.`)
} catch (err) {
  console.error(err instanceof Stop ? err.message : err)
  process.exitCode = 1
}
