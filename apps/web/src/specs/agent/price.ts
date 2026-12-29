/** What a question to an agent costs that starts with one press, said beside that press. */
import type { AgentPrice } from '@nexgile/platform-client'
import { usd } from '../recovery/model'

/** Up to the next cent, and most of them cost less than one. */
export function priceWords({ lowUsd, highUsd }: AgentPrice): { key: string; values?: Record<string, string> } {
  const cents = (n: number) => Math.max(1, Math.ceil(n * 100 - 1e-6)) / 100
  if (highUsd < 0.01) return { key: 'specs.agent.price.less', values: { most: usd(0.01) } }
  const [low, high] = [cents(lowUsd), cents(highUsd)]
  return low === high ? { key: 'specs.agent.price.about', values: { high: usd(high) } } : { key: 'specs.agent.price.range', values: { low: usd(low), high: usd(high) } }
}
