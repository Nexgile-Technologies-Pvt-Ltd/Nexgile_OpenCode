/**
 * What the calls of models cost, as their makers count it: by the connection to the account, in the days of the bill, and with the kinds of tokens that stand
 * on it. At the end of a month somebody lays it beside the bill (docs/agents/usage.md). Every question that went out is in it, whoever asked it: runs, what
 * asks beside them, the search, pictures, and also questions whose answer nobody waited for.
 */
import type { Decimal, ModelUsage } from '../contracts/index.ts'
import { addCostsByAccount, type CostOfAccount, type Store } from '../store/index.ts'
import { sum } from './decimal.ts'
import type { ConnectionKind } from './settings.ts'
import { Together } from './together.ts'

export interface CountedCall {
  areaId: string
  connection: string
  kind: ConnectionKind
  model: string
  /** When it went out. */
  at: Date
  /** Null: its maker counts nothing, or nobody can say it. */
  usage: ModelUsage | null
  /** Null: nobody has set a price. */
  costUsd: Decimal | null
  /** What a model that sorts is paid for. */
  searches?: number
  pictures?: number
  /** It went out, and no number came back: its maker may count it. */
  isUnsure?: boolean
}
/** It never throws, and whoever calls it waits for nothing. */
export type CountsCalls = (call: CountedCall) => void

/**
 * Where a day of the bill ends. Anthropic, OpenAI, AWS and Azure count in UTC, and so do the others here, as far as anybody knows; Google counts in the time
 * of California. Read on 2 January 2027: https://platform.claude.com/docs/en/manage-claude/usage-cost-api,
 * https://help.openai.com/en/articles/8554956-understanding-your-api-usage, https://repost.aws/knowledge-center/monthly-aws-billing,
 * https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/understand-cost-mgt-data and https://docs.cloud.google.com/billing/docs/how-to/reports
 */
export const zoneOfBill = (kind: string): string => (kind.startsWith('google-') ? 'America/Los_Angeles' : 'UTC')
const days = new Map<string, Intl.DateTimeFormat>()
/** `2027-01-31` */
export function dayOfBill(kind: string, at: Date): string {
  const zone = zoneOfBill(kind)
  let format = days.get(zone)
  if (!format) days.set(zone, (format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })))
  return format.format(at)
}

export interface CostsByAccountOptions {
  store: Store
  /** How long the sums of an area stay. */
  keepMonths(areaId: string): number
  /** The database did not take them. */
  onLost(err: unknown, lost: { areaId: string; calls: number }): void
}

export class CostsByAccount {
  private readonly together: Together<CostOfAccount>
  constructor({ store, keepMonths, onLost }: CostsByAccountOptions) {
    this.together = new Together<CostOfAccount>({
      join: joined,
      write: (areaId, lines) => store.inArea(areaId, (tx) => addCostsByAccount(tx, lines, keepMonths(areaId)), 'costs.by_account'),
      onLost: (err, areaId, lines) => onLost(err, { areaId, calls: lines.reduce((count, { calls }) => count + calls, 0) }),
    })
  }

  readonly count: CountsCalls = ({ areaId, connection, kind, model, at, usage, costUsd, searches = 0, pictures = 0, isUnsure = false }) => {
    const hasUsed = usage !== null && usage.input + usage.cacheRead + usage.cacheWrite + usage.output > 0
    if (areaId === '' || kind === 'on-this-machine' || (!hasUsed && searches === 0 && pictures === 0 && !isUnsure)) return
    const isCounted = hasUsed || searches > 0 || pictures > 0
    const day = dayOfBill(kind, at)
    this.together.add(areaId, JSON.stringify([day, connection, kind, model]), {
      day, connection, kind, model,
      calls: isCounted ? 1 : 0, callsWithoutPrice: isCounted && costUsd === null ? 1 : 0, callsEstimated: isCounted && usage?.estimated ? 1 : 0, callsUnsure: isCounted ? 0 : 1,
      tokensIn: usage?.input ?? 0, tokensCached: usage?.cacheRead ?? 0, tokensKept: usage?.cacheWrite ?? 0, tokensOut: usage?.output ?? 0, searches, pictures, costUsd: isCounted ? (costUsd ?? '0') : '0',
    })
  }

  /** Before the program ends. */
  settled(): Promise<void> {
    return this.together.settled()
  }
}

const joined = (before: CostOfAccount, more: CostOfAccount): CostOfAccount => ({
  ...before,
  calls: before.calls + more.calls, callsWithoutPrice: before.callsWithoutPrice + more.callsWithoutPrice, callsEstimated: before.callsEstimated + more.callsEstimated, callsUnsure: before.callsUnsure + more.callsUnsure,
  tokensIn: before.tokensIn + more.tokensIn, tokensCached: before.tokensCached + more.tokensCached, tokensKept: before.tokensKept + more.tokensKept, tokensOut: before.tokensOut + more.tokensOut,
  searches: before.searches + more.searches, pictures: before.pictures + more.pictures, costUsd: sum([before.costUsd, more.costUsd]),
})
