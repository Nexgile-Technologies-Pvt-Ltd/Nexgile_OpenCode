/**
 * What models cost beside the runs: judges, questions about a run, pages that are read, checks of texts. Each of them asks with the models of `of`, which
 * write down what every answer cost, whoever set money aside for it. So an area can see all that its models cost, and not only what its runs did.
 */
import type { Clock, ModelAnswer, ModelClient } from '../contracts/index.ts'
import { addCostBesideRuns, type BesideRun, type Store } from '../store/index.ts'

export interface CostsBesideRunsOptions {
  store: Store
  clock: Clock
  /** How long the sums of an area stay. */
  keepMonths(areaId: string): number
  /** The sum misses this call: the database is away. The answer is used all the same. */
  onLost(err: unknown, lost: { areaId: string; what: BesideRun; costUsd: string | null }): void
}

type Used = Pick<ModelAnswer, 'usage' | 'costUsd'>

export class CostsBesideRuns {
  constructor(private readonly options: CostsBesideRunsOptions) {}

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
    const { store, clock, keepMonths, onLost } = this.options
    try {
      await store.inArea(areaId, (tx) => addCostBesideRuns(tx, {
        what, costUsd: costUsd ?? '0', callsWithoutPrice: costUsd === null ? 1 : 0, tokensIn: usage === null ? 0 : usage.input + usage.cacheRead + usage.cacheWrite, tokensOut: usage?.output ?? 0, at: clock.now(), keepMonths: keepMonths(areaId),
      }), 'costs.beside_runs')
    } catch (err) {
      onLost(err, { areaId, what, costUsd })
    }
  }
}
