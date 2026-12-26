/**
 * The agents of the run with faults as agents of another kit (ADK-7): programs outside the Runtime that give their orders through the open
 * door, all with one access key, and name their case with each call. They do what such a program does on a bad day:
 *
 * - No answer, because the Runtime lost its power, or none within the patience of the kit: the same call again, at a Runtime that is up.
 * - `not_known_yet` and "too many requests": wait, then the same call again.
 * - `failed`, because the business system is busy or away: nothing has happened. Wait a minute, then the same call again, for ten minutes.
 * - `unknown`: a person has to look. The agent stops its work there, as an agent of the Runtime is stopped.
 *
 * What they heard is the third list of the comparison (`compare.ts`).
 */
import { AREA, type Installation, until } from '../installation.ts'
import type { Told } from './compare.ts'
import { isTicket, type Plan, type Work } from './plan.ts'
import { euros } from './world.ts'

/** The agent `clerk` of the package, and the workflow whose cases its calls belong to. */
const GRANT = { package: 'faults', agent: 'clerk', workflow: 'orders' }
const DAY = 86_400_000
/** How long the kit waits for the answer to one call, on the clock of the machine. The Runtime waits longer for a slow system, so some calls are given up while they are still out. */
const PATIENCE_MS = 1_500
/** What passes by itself. For anything else, the agent hears `failed` once and goes on. */
const PASSES: ReadonlySet<string | undefined> = new Set(['too_many_calls', 'not_reachable'])
const MINUTE = 60_000
const MOST_WAITS = 10
/** How long an agent keeps asking for one order before the bench calls it a finding. */
const GIVES_UP_AFTER_MS = 180_000

interface Answer {
  state: string
  code?: string
  message?: string
}

export interface OutsideCounts {
  /** Calls that got an answer of the door. */
  answered: number
  /** The same call again, because no answer came: a Runtime was gone, or the kit ran out of patience. */
  againAfterNoAnswer: number
  /** The same call again, because the Runtime could not say yet. */
  againAfterNotKnownYet: number
  /** The same call again, because the business system was busy or away, and nothing had happened. */
  againAfterFailed: number
  /** Requests that the limit for a key sent back (429). */
  sentBack: number
  /** Works that stopped because nobody knew whether an order had happened. */
  stoppedAtUnknown: number
}

export class OutsideAgents {
  readonly counts: OutsideCounts = { answered: 0, againAfterNoAnswer: 0, againAfterNotKnownYet: 0, againAfterFailed: 0, sentBack: 0, stoppedAtUnknown: 0 }
  private readonly heard = new Map<string, Told[]>()
  private requests = 0
  private turn = 0

  private constructor(
    private readonly installation: Installation,
    private readonly plan: Plan,
    private readonly speed: number,
    private readonly key: string,
  ) {}

  /** An administrator makes the key of the agent, as for every agent of another kit. Its identity is the one of the agent `clerk`. */
  static async open(installation: Installation, plan: Plan, speed: number): Promise<OutsideAgents> {
    const made = await installation.call('operator', 'POST', '/access-keys', { name: 'The clerk of another kit', role: 'agent', agent: GRANT, endsAt: new Date(Date.now() + 300 * DAY).toISOString() })
    if (made.status !== 201) throw new Error(`The key of the outside agent was not made: ${JSON.stringify(made.body)}`)
    return new OutsideAgents(installation, plan, speed, (made.body as { key: string }).key)
  }

  /** Gives each case, so many at once, and in each case so many agents at once. A case is closed when its agents are done. */
  async giveCases(casesAtOnce: number, agentsAtOnce: number, log: (line: string) => void): Promise<void> {
    const waiting = [...this.plan.cases]
    let given = 0
    const one = async (): Promise<void> => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { key, works } = next
        const left = [...works]
        await Promise.all(Array.from({ length: agentsAtOnce }, async () => {
          for (let work = left.shift(); work; work = left.shift()) await this.work(key, work)
        }))
        const closed = await this.ask(key, 'close_case', {})
        // "nothing is open": an earlier try of this call closed the case, and its answer did not come back
        if (closed.state !== 'done' && closed.code !== 'not_valid') throw new Error(`The case ${key} was not closed: ${JSON.stringify(closed)}`)
        if (++given % 25 === 0) log(`${given} of ${this.plan.cases.length} cases were given through the door`)
      }
    }
    await Promise.all(Array.from({ length: casesAtOnce }, one))
  }

  /** What the agents heard, in the order of their works. `nothing`: the agent never got to the order, because its work had stopped before. */
  told(): Told[] {
    return this.plan.cases.flatMap(({ works }) => works.flatMap(({ id, orders }) => orders.map((order, at): Told => this.heard.get(id)?.[at] ?? { order, said: 'nothing', code: null })))
  }

  private async work(caseKey: string, { id, orders }: Work): Promise<void> {
    const heard: Told[] = []
    this.heard.set(id, heard)
    for (const order of orders) {
      const { action, cents, account } = this.plan.orders.get(order)!
      const { state, code = null } = await this.ask(caseKey, action, isTicket(action) ? { order } : { order, amount: euros(cents), account })
      if (state === 'done') heard.push({ order, said: 'done', code: null })
      else if (state === 'refused' || state === 'failed') heard.push({ order, said: state, code })
      else if (state === 'unknown') {
        heard.push({ order, said: 'unknown', code: null })
        this.counts.stoppedAtUnknown++
        return
      } else throw new Error(`No order of this run waits for a person or an account, and ${order} was answered with "${state}".`)
    }
  }

  /** One call of a tool, again and again with the same words until the door gives an answer that says how it stands. */
  private async ask(caseKey: string, tool: string, input: Record<string, unknown>): Promise<Answer> {
    const body = JSON.stringify({ jsonrpc: '2.0', id: ++this.requests, method: 'tools/call', params: { name: tool, arguments: input } })
    let waits = 0
    return until(`an answer for ${tool} ${JSON.stringify(input)} in ${caseKey}`, async () => {
      const program = this.installation.programs[this.turn++ % Math.max(1, this.installation.programs.length)]
      // every Runtime is gone at this moment
      if (!program) return this.later('againAfterNoAnswer', 200)
      const response = await fetch(`${program.address}/api/v1/door/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.key}`, 'nexgile-case': caseKey, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body,
        signal: AbortSignal.timeout(PATIENCE_MS),
      }).catch(() => null)
      if (response === null) return this.later('againAfterNoAnswer', 100)
      const text = await response.text().catch(() => null)
      if (text === null) return this.later('againAfterNoAnswer', 100)
      // the seconds of the answer are those of the Runtime's clock, which runs faster here
      if (response.status === 429) return this.later('sentBack', (Number(response.headers.get('retry-after') ?? 1) * 1000) / this.speed)
      // a Runtime that starts or ends, or one that cannot reach its database
      if (response.status >= 500) return this.later('againAfterNoAnswer', 200)
      if (response.status !== 200) throw new Error(`The door answered ${response.status} in the area ${AREA}: ${text.slice(0, 300)}`)
      const answer = answerIn(text)
      if (!answer) throw new Error(`The door answered without a state: ${text.slice(0, 300)}`)
      if (answer.state === 'not_known_yet') return this.later('againAfterNotKnownYet', 300)
      if (answer.state === 'failed' && PASSES.has(answer.code) && waits++ < MOST_WAITS) return this.later('againAfterFailed', MINUTE / this.speed)
      this.counts.answered++
      return answer
    }, GIVES_UP_AFTER_MS)
  }

  private async later(why: keyof OutsideCounts, ms: number): Promise<null> {
    this.counts[why]++
    await Bun.sleep(ms)
    return null
  }
}

/** The answer of a tool in a message of the protocol, which comes as JSON or as the one event of a stream. */
export function answerIn(text: string): Answer | null {
  const json = text.startsWith('{') ? text : text.split('\n').find((line) => line.startsWith('data: '))?.slice('data: '.length)
  if (json === undefined) return null
  try {
    const { result } = JSON.parse(json) as { result?: { structuredContent?: Answer } }
    return typeof result?.structuredContent?.state === 'string' ? result.structuredContent : null
  } catch {
    return null
  }
}
