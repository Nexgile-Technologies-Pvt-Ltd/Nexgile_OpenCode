/**
 * The money of a day for judging, on its way to a model (QUA-2). What a call can cost at most is set aside before it is made, so the judges
 * never spend more than the settings allow, also with several programs at once. What it really cost takes its place afterwards.
 */
import type { Decimal, ModelClient } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'

export class NoMoneyLeft extends Error {
  override readonly name = 'NoMoneyLeft'
}
/** Without a price nobody can keep to a sum of money. */
export class PriceUnknown extends Error {
  override readonly name = 'PriceUnknown'
}

export interface PurseOptions {
  models: Pick<ModelClient, 'call' | 'highestCost'>
  /** So many models are asked at once in the beginning. Without the money for all of them none is asked, because one alone gives no result. */
  atOnce: number
  /** Sets so much more aside. False: there is not so much left. */
  hold(usd: Decimal): Promise<boolean>
}

/** For one judgement. */
export class Purse implements Pick<ModelClient, 'call'> {
  private readonly spent: Decimal[] = []
  private readonly held: Decimal[] = []
  private readonly atWork = new Set<Promise<unknown>>()
  private turn: Promise<unknown> = Promise.resolve()
  /** Calls for which there is money already. */
  private paidFor = 0
  private isFirst = true

  constructor(private readonly options: PurseOptions) {}

  call: ModelClient['call'] = async (request, signal) => {
    const { models } = this.options
    const price = await models.highestCost(request)
    if (price.kind !== 'cost') throw new PriceUnknown(`Nobody knows what a call of ${price.model.model} costs.`)
    const { usd, usdOfTwo } = price
    // one after the other, else each of two could see the last money
    const taken = this.turn.then(async () => (usdOfTwo !== undefined && (await this.take(usdOfTwo)) ? 'of_two' : (await this.take(usd)) ? 'of_one' : null))
    this.turn = taken.catch(() => {})
    const money = await taken
    if (money === null) throw new NoMoneyLeft('The money of this day for judging is used up.')
    const call = models.call({ ...request, ...(usdOfTwo !== undefined && money === 'of_one' && { onePaid: true as const }) }, signal).then(
      (said) => {
        this.spent.push(said.costUsd ?? '0')
        return said
      },
      (error: unknown) => {
        // it can have been answered in this moment, and then it is paid
        this.spent.push(usdOfTwo ?? usd)
        throw error
      },
    )
    this.atWork.add(call)
    void call.catch(() => {}).finally(() => this.atWork.delete(call))
    return call
  }

  private async take(usd: Decimal): Promise<boolean> {
    if (this.paidFor > 0) {
      this.paidFor--
      return true
    }
    const calls = this.isFirst ? this.options.atOnce : 1
    const most = sum(Array.from({ length: calls }, () => usd))
    if (Number(most) > 0 && !(await this.options.hold(most))) return false
    this.held.push(most)
    this.isFirst = false
    this.paidFor = calls - 1
    return true
  }

  /** What was set aside and what it cost, when no call is under way any more. */
  async count(): Promise<{ held: Decimal; spent: Decimal }> {
    await this.turn
    await Promise.allSettled(this.atWork)
    return { held: sum(this.held), spent: sum(this.spent) }
  }
}
