/**
 * Many events of another system in a short time (RTM-7), each signed, to a load installation. A sender that gets no answer sends the same
 * event again, as every system with webhooks does.
 *
 *   bun infra/load/agents/events.ts --count 10000 --seconds 60 --programs 1     prints what came of it
 */
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { keyOfSecret, signatureOf } from '@nexgile/agent-runtime/triggers'
import { parseArgs } from 'node:util'
import { paced } from '../driver/pace.ts'
import { Samples, Tally } from '../driver/stats.ts'
import { AREA, Installation, until } from './installation.ts'

export const EVENT = 'orders.returns.from-shop'
/** A workflow of one step, so that what is measured is the start and not the work. */
export const eventFiles = (): Map<string, Uint8Array> => packageOf(workflow({ triggers: '- { id: from-shop, kind: event, proof: signature }' }))

export interface SentEvents {
  /** The run of each event that was answered with 202, by the id of the event. */
  runs: Map<string, string>
  /** From the request to the answer. */
  answers: Samples
  tally: Tally
  skipped: number
}

/** One event, once. Null: no answer. */
export async function sendEvent(installation: Installation, address: string, id: string): Promise<{ status: number; runId: string | null } | null> {
  const body = new TextEncoder().encode(JSON.stringify({ order: id }))
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = signatureOf(keyOfSecret(installation.eventSecret)!, { id, timestamp, body })
  try {
    const response = await fetch(`${address}/api/v1/events/${AREA}.${EVENT}`, {
      method: 'POST', body, signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature },
    })
    const { runId = null } = (await response.json().catch(() => ({}))) as { runId?: string }
    return { status: response.status, runId }
  } catch {
    return null
  }
}

export async function sendEvents(installation: Installation, { ratePerSecond, count, name = 'e', maxInFlight = 1_000 }: { ratePerSecond: number; count: number; name?: string; maxInFlight?: number }): Promise<SentEvents> {
  const sent: SentEvents = { runs: new Map(), answers: new Samples(), tally: new Tally(), skipped: 0 }
  const { skipped } = await paced({ ratePerSecond, durationMs: (count / ratePerSecond) * 1000 + 0.001, maxInFlight }, async (index) => {
    const id = `${name}-${index}`
    for (let attempt = 1; attempt <= 8; attempt++) {
      const { programs } = installation
      const from = performance.now()
      const answer = await sendEvent(installation, programs[(index + attempt) % programs.length]!.address, id)
      sent.tally.add(answer === null ? 'no answer' : `answer ${answer.status}`)
      if (answer?.status === 202) {
        sent.answers.add(performance.now() - from)
        sent.runs.set(id, answer.runId!)
        return
      }
      if (answer !== null && answer.status < 500 && answer.status !== 429) return
      await Bun.sleep(250 * 2 ** (attempt - 1) * (0.5 + Math.random()))
    }
  })
  return { ...sent, skipped }
}

export interface EndedRuns {
  /** Runs that came to their end `done`, of those that were asked about. */
  done: number
  /** All runs that there are of the workflow: one more than the events would be a double one. */
  all: number
}

export async function endedRuns({ owner }: Installation, runs: Iterable<string>): Promise<EndedRuns> {
  const ids = JSON.stringify([...runs])
  const [row] = await owner<Array<EndedRuns>>`
    select count(*) filter (where state = 'done' and id in (select jsonb_array_elements_text(${ids}::text::jsonb)))::int as done, count(*)::int as all from runs where workflow = 'returns'`
  return row!
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { count: { type: 'string', default: '10000' }, seconds: { type: 'string', default: '60' }, programs: { type: 'string', default: '1' } } })
  const [count, seconds, programs] = [Number(values.count), Number(values.seconds), Number(values.programs)]
  const installation = await Installation.open({ programs, files: eventFiles(), event: EVENT, log: console.log })
  try {
    const from = performance.now()
    const sent = await sendEvents(installation, { count, ratePerSecond: count / seconds })
    const sentAfter = performance.now() - from
    const { done: atOnce } = await endedRuns(installation, sent.runs.values())
    const ended = await until('the end of all runs', async () => {
      const now = await endedRuns(installation, sent.runs.values())
      return now.done === sent.runs.size && now
    }, 30 * 60_000)
    const [memory] = [(await Bun.$`ps -o rss= -p ${installation.programs.map(({ pid }) => pid).join(',')}`.text()).trim().split('\n').map((kb) => Math.round(Number(kb) / 1024))]
    console.log(JSON.stringify({
      events: count, programs, answered: sent.runs.size, answers: sent.tally.notes(), skipped: sent.skipped, answerMs: sent.answers.summary(), sentInSeconds: Math.round(sentAfter / 1000),
      doneWhenAllWereSent: atOnce, allDoneAfterSeconds: Math.round((performance.now() - from) / 1000), runs: ended.all, memoryMb: memory,
    }, null, 2))
  } finally {
    await installation.close()
  }
}
