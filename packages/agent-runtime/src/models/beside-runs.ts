/**
 * What models cost beside the runs: judges, questions about a run, pages that are read, checks of texts. Each of them asks with the models of `of`, which
 * write down what every answer cost, whoever set money aside for it. So an area can see all that its models cost, and not only what its runs did.
 */
import type { Clock, ModelAnswer, ModelClient } from '../contracts/index.ts'
import { addCostBesideRuns, type BesideRun, type Store } from '../store/index.ts'
import { sum } from './decimal.ts'
import { Together } from './together.ts'

export interface CostsBesideRunsOptions {
  store: Store
  clock: Clock
  /** How long the sums of an area stay. */
  keepMonths(areaId: string): number
  /** The sum misses this call: the database is away. The answer is used all the same. */
  onLost(err: unknown, lost: { areaId: string; what: BesideRun; costUsd: string | null }): void
}

type Used = Pick<ModelAnswer, 'usage' | 'costUsd'>

type Waiting = Parameters<typeof addCostBesideRuns>[1] & { calls: number }

export class CostsBesideRuns {
  private readonly together: Together<Waiting>
  constructor(private readonly options: CostsBesideRunsOptions) {
    const { store, onLost } = options
    this.together = new Together<Waiting>({
      join: (before, more) => ({
        ...before, calls: before.calls + more.calls, callsWithoutPrice: before.callsWithoutPrice + more.callsWithoutPrice, tokensIn: before.tokensIn + more.tokensIn, tokensOut: before.tokensOut + more.tokensOut, costUsd: sum([before.costUsd, more.costUsd]),
      }),
      write: (areaId, lines) => store.inArea(areaId, async (tx) => {
        for (const line of lines) await addCostBesideRuns(tx, line)
      }, 'costs.beside_runs'),
      onLost: (err, areaId, lines) => lines.forEach(({ what, costUsd }) => onLost(err, { areaId, what, costUsd })),
    })
  }

  /** These models, for something that is no run. */
  of<Models extends Pick<ModelClient, 'call'>>(models: Models, what: BesideRun): Models {
    const call: ModelClient['call'] = async (request, ...rest) => {
      const answer = await models.call(request, ...rest)
      await this.add(request.areaId, what, answer)
      return answer
    }
    // everything else is theirs, whatever it is called
    return new Proxy(models, {
      get: (of, name) => {
        if (name === 'call') return call
        const own = Reflect.get(of, name, of) as unknown
        return typeof own === 'function' ? own.bind(of) : own
      },
    })
  }

  /** What one answer cost. It never rejects. A call that the vendor did no work for is none. */
  async add(areaId: string, what: BesideRun, { usage, costUsd }: Used): Promise<void> {
    if (areaId === '' || (usage === null && Number(costUsd ?? 0) === 0)) return
    const { store, onLost } = this.options
    try {
      await store.inArea(areaId, (tx) => addCostBesideRuns(tx, this.lineOf(areaId, what, { usage, costUsd })), 'costs.beside_runs')
    } catch (err) {
      onLost(err, { areaId, what, costUsd })
    }
  }

  /** The same for what is asked so often that nobody waits until it is written. */
  count(areaId: string, what: BesideRun, used: Used): void {
    const line = this.lineOf(areaId, what, used)
    // those of two days do not go together
    if (areaId !== '') this.together.add(areaId, `${what} ${line.at.toISOString().slice(0, 16)}`, line)
  }

  /** Before the program ends. */
  settled(): Promise<void> {
    return this.together.settled()
  }

  private lineOf(areaId: string, what: BesideRun, { usage, costUsd }: Used): Waiting {
    return {
      what, calls: 1, costUsd: costUsd ?? '0', callsWithoutPrice: costUsd === null ? 1 : 0, tokensIn: usage === null ? 0 : usage.input + usage.cacheRead + usage.cacheWrite, tokensOut: usage?.output ?? 0,
      at: this.options.clock.now(), keepMonths: this.options.keepMonths(areaId),
    }
  }
}
