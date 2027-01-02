/** Cowork and Studio's Runtime are two programs that keep the same facts about what models cost. Here they say the same. */
import { expect, it } from 'bun:test'
import { getModels } from '@earendil-works/pi-ai/compat'
import type { Api, Model } from '@earendil-works/pi-ai'
import * as inRuntime from '../../packages/agent-runtime/src/models/bedrock-regions.ts'
import { offPeakOf, PI_NAMES, rightedCost } from '../../packages/agent-runtime/src/models/maker-prices.ts'
import { AT_GOOGLE } from '../../packages/agent-runtime/src/models/right-prices.ts'
import * as inCowork from '../../packages/shared/src/config/bedrock-regions.ts'
import { costNow, factorOfHour, rightCost } from '../../packages/shared/src/config/list-prices.ts'

const listed = (provider: string) => getModels(provider as never) as Model<Api>[]

it('each price that one of them puts right, the other puts right too', () => {
  for (const [maker, provider] of Object.entries(PI_NAMES) as Array<[keyof typeof PI_NAMES, string]>) {
    for (const model of listed(provider)) expect([provider, model.id, rightCost(provider, model.id, model.cost)]).toEqual([provider, model.id, rightedCost(maker, model)])
  }
  for (const model of listed('google-vertex')) {
    const right = AT_GOOGLE[model.id]
    // the Runtime writes what goes into a cache as input; Cowork leaves it at nothing, as the rest of Google's list does
    expect([model.id, rightCost('google-vertex', model.id, model.cost).tiers?.map(({ input, output, cacheRead, inputTokensAbove }) => [input, output, cacheRead, inputTokensAbove])])
      .toEqual([model.id, right?.tiers?.map(({ input, output, cacheRead, inputTokensAbove }) => [input, output, cacheRead, inputTokensAbove])])
  }
})

it('DeepSeek has the same dear hours and the same prices outside of them, in every hour of a week', () => {
  for (const model of listed('deepseek')) {
    const off = offPeakOf('deepseek', model.id)
    expect([model.id, off !== null]).toEqual([model.id, true])
    const { days, hours } = off!.peak
    for (let hour = 0; hour < 7 * 24; hour++) {
      const at = new Date(Date.UTC(2027, 0, 3, hour))
      const isDear = days.includes(at.getUTCDay()) && hours.some(([from, until]) => at.getUTCHours() >= from && at.getUTCHours() < until)
      expect([at.toISOString(), factorOfHour('deepseek', at)]).toEqual([at.toISOString(), isDear ? 1 : 0.5])
    }
    const night = costNow('deepseek', model.id, model.cost, {}, new Date('2027-01-03T12:00:00Z'))
    expect([night.input, night.output, night.cacheRead]).toEqual([Number(off!.input), Number(off!.output), Number(off!.cacheRead)])
  }
})

it('the regions of Amazon Bedrock are one table, written by one script', () => {
  expect(inCowork.BEDROCK_REGIONS).toEqual(inRuntime.BEDROCK_REGIONS)
  expect(inCowork.BEDROCK_REGIONS_DAY).toBe(inRuntime.BEDROCK_REGIONS_DAY)
})
