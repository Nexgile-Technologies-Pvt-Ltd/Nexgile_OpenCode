/**
 * The money of a round of simulated users (QUA-4). Everybody who asks a model goes through it: the agents, those who play the users, and those
 * who judge. Before each call it holds the most that the call can cost, so a round never costs more than its limit, however many work at once.
 */
import type { Decimal, ModelAnswer, ModelClient, ModelRequest } from '../contracts/index.ts'
import { compare, sum } from '../models/decimal.ts'

/** What was asked in one area, or by one of those who play and judge. */
export interface Used {
  calls: number
  tokens: number
  costUsd: Decimal
}
/** Nobody stops this call. */
const NEVER = new AbortController().signal
const NOTHING: Used = { calls: 0, tokens: 0, costUsd: '0' }

const refused = (code: 'price_unknown' | 'not_allowed' | 'canceled', message: string): ModelAnswer => ({ kind: 'failed', code, message, retryAfterMs: null, model: null, usage: null, costUsd: '0', tries: [] })

export class RoundMoney {
  /** Somebody asked for more than was left. From then on nobody gets anything. */
  isUp = false
  private readonly held = new Set<{ usd: Decimal }>()
  private readonly waiting: Array<() => void> = []
  private readonly byArea = new Map<string, Used>()
  private spent: Decimal

  /** `spentUsd`: what the round has cost before this program began. */
  constructor(
    readonly limitUsd: Decimal,
    spentUsd: Decimal = '0',
  ) {
    this.spent = spentUsd
  }

  get spentUsd(): Decimal {
    return this.spent
  }

  /** What an area has used, by the calls of its agents. */
  of(areaId: string): Used {
    return this.byArea.get(areaId) ?? NOTHING
  }

  /** Whether this much more is there beside what is held. */
  hasLeft(usd: Decimal): boolean {
    return compare(sum([this.spent, ...[...this.held].map((one) => one.usd), usd]), this.limitUsd) <= 0
  }

  around(client: ModelClient): ModelClient {
    return {
      ...(client.takesPictures && { takesPictures: (request) => client.takesPictures!(request) }),
      ...(client.hasModel && { hasModel: (request) => client.hasModel!(request) }),
      ...(client.levelsFor && { levelsFor: (request) => client.levelsFor!(request) }),
      ...(client.takeRepair && { takeRepair: (run) => client.takeRepair!(run) }),
      ...(client.comesBackIn && { comesBackIn: (request) => client.comesBackIn!(request) }),
      highestCost: (request) => client.highestCost(request),
      call: async (request, signal = NEVER, watch, inLine) => {
        const most = await client.highestCost(request)
        if (most.kind === 'price_unknown') return refused('price_unknown', `Nobody has set a price for the model "${most.model.model}", so a round with a limit of money cannot use it.`)
        const hold = await this.hold(most.usdOfTwo ?? most.usd, most.usd, signal).catch((error: unknown) => {
          if (request.tellsWhenCut && signal.aborted) return 'cut' as const
          throw error
        })
        if (hold === 'cut') return refused('canceled', 'The call was broken off while it waited for money of the round.')
        if (!hold) return refused('not_allowed', `The money of this round is used up: ${this.spent} of ${this.limitUsd} USD.`)
        // when it rejects, somebody has stopped it, and nobody knows what the vendor counts for that
        let cost: Decimal = hold.usd
        try {
          const answer = await client.call(hold.isForTwo ? request : { ...request, onePaid: true }, signal, watch, inLine)
          cost = answer.costUsd ?? hold.usd
          this.count(request, answer, cost)
          return answer
        } finally {
          this.held.delete(hold)
          this.spent = sum([this.spent, cost])
          this.wake()
        }
      },
    }
  }

  private async hold(two: Decimal, one: Decimal, signal: AbortSignal): Promise<{ usd: Decimal; isForTwo: boolean } | null> {
    for (;;) {
      signal.throwIfAborted()
      if (this.isUp) return null
      for (const [usd, isForTwo] of [[two, true], [one, compare(two, one) === 0]] as const) {
        if (!this.hasLeft(usd)) continue
        const hold = { usd, isForTwo }
        this.held.add(hold)
        return hold
      }
      // what the others hold comes back for the most part: only when nobody holds anything, there is too little
      if (this.held.size === 0) {
        this.isUp = true
        this.wake()
        return null
      }
      await this.nextChange(signal)
    }
  }

  private nextChange(signal: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    const go = () => resolve()
    this.waiting.push(go)
    signal.addEventListener('abort', go, { once: true })
    return promise.finally(() => signal.removeEventListener('abort', go))
  }

  private wake(): void {
    for (const go of this.waiting.splice(0)) go()
  }

  private count({ areaId }: ModelRequest, answer: ModelAnswer, costUsd: Decimal): void {
    this.byArea.set(areaId, withAnswer(this.of(areaId), answer, costUsd))
  }
}

const withAnswer = ({ calls, tokens, costUsd }: Used, { usage }: ModelAnswer, cost: Decimal): Used => ({
  calls: calls + 1,
  tokens: tokens + (usage ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : 0),
  costUsd: sum([costUsd, cost]),
})

/** The same models, for one who plays or judges in one conversation: it says what they have used. */
export class Counted implements Pick<ModelClient, 'call'> {
  used: Used = NOTHING

  constructor(private readonly models: Pick<ModelClient, 'call'>) {}

  async call(...[request, signal, watch]: Parameters<ModelClient['call']>): Promise<ModelAnswer> {
    const answer = await this.models.call(request, signal, watch)
    this.used = withAnswer(this.used, answer, answer.costUsd ?? '0')
    return answer
  }
}
