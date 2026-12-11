import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { costModel, markdownTable, measuredFrom, runnersPerHost, sizesFrom, type PriceList } from '../cost.ts'
import { LOAD_DIR } from '../result.ts'

const prices = JSON.parse(readFileSync(join(LOAD_DIR, 'prices.json'), 'utf8')) as PriceList
const staging = sizesFrom(readFileSync(join(LOAD_DIR, '..', 'tofu', 'envs', 'staging', 'terraform.tfvars'), 'utf8'), 'staging')

describe('the cost model (OPS-08 step 6)', () => {
  it("reads staging's sizes from OPS-02's terraform.tfvars", () => {
    expect(staging).toEqual({ env: 'staging', hostVcpus: 8, hostGib: 32, minHosts: 1, apiVcpus: 1, apiMinInstances: 1, zones: 2, databaseStorageGb: 50 })
  })

  it('every price is Proposed, sourced and positive', () => {
    expect(prices.status).toBe('Proposed')
    for (const [key, p] of Object.entries(prices.prices)) {
      expect([key, p.value > 0, p.source.length > 0, p.what.length > 0]).toEqual([key, true, true, true])
    }
  })

  it('fits runners on a host by the class limits less what the host keeps', () => {
    expect(runnersPerHost({ hostVcpus: 8, hostGib: 32 })).toBe(7)
    expect(runnersPerHost({ hostVcpus: 8, hostGib: 32 }, 'medium')).toBe(3)
    // memory bound: 8 vCPU with 8 GiB keeps 2, leaving 6 GiB for three 2 GiB runners
    expect(runnersPerHost({ hostVcpus: 8, hostGib: 8 })).toBe(3)
  })

  it('computes each figure from the measured use', () => {
    const measured = measuredFrom(
      { metrics: { 'api.rate.achieved_per_s': 10, 'api.cpu.max_ratio': 0.04 } },
      { metrics: { 'runners.cpu.p95_cores': 0.7, 'runners.memory.p95_mib': 460 } },
      { where: 'test', volumeUsedGib: 1, databaseCpuCores: null },
    )
    const { figures, runnersPerHost: perHost, apiRequestsPerSecondAt70 } = costModel(prices, staging, measured)
    expect(perHost).toBe(7)
    expect(apiRequestsPerSecondAt70).toBe(175)
    const by = Object.fromEntries(figures.map((f) => [f.figure, f.value]))
    const hostHour = 0.4637 * 1.12
    expect(by['Cost per active runner-hour']).toBeCloseTo(hostHour / 7 + (10 * 0.08) / 730, 4)
    expect(by['Cost per idle (stopped) workspace per month']).toBeCloseTo(10 * 0.08 + 1 * 0.05 * 2, 2)
    expect(by['Cost per 1,000 API requests']).toBeCloseTo((((hostHour / 8) * 1) / (175 * 3600)) * 1000, 5)
    const fixed = 0.1 * 730 + 94 + 50 * 0.115 + (hostHour / 8) * 730 + hostHour * 730 + 0.0225 * 730 + 2 * 0.045 * 730
    expect(by['Fixed monthly cost per environment']).toBe(Math.round(fixed))
    expect(by['Model cost']).toBeNull()
    // the database's share adds to the API's when its CPU was measured
    const withDb = costModel(prices, staging, { ...measured, databaseCpuCores: 0.02 }).figures.find((f) => f.figure === 'Cost per 1,000 API requests')!
    expect(withDb.value!).toBeGreaterThan(by['Cost per 1,000 API requests']!)
    const table = markdownTable(figures, prices, 'test')
    expect(table.split('\n')).toHaveLength(2 + figures.length)
    expect(table).toContain('| Cost per idle (stopped) workspace per month |')
  })

  it('counts one core for the API, whatever its vCPUs, and the step-up\'s ceiling when there is one', () => {
    const measured = measuredFrom(
      { metrics: { 'api.rate.achieved_per_s': 600, 'api.cpu.max_ratio': 0.56 } },
      { metrics: { 'runners.cpu.p95_cores': 0.7, 'runners.memory.p95_mib': 460 } },
      { where: 'test', volumeUsedGib: 1, databaseCpuCores: null },
    )
    const one = costModel(prices, staging, measured).apiRequestsPerSecondAt70
    expect(one).toBe(Math.round((0.7 * 600) / 0.56))
    // a 2-vCPU instance: 70 percent is 1.4 cores, but one Bun process uses one
    expect(costModel(prices, { ...staging, apiVcpus: 2 }, measured).apiRequestsPerSecondAt70).toBe(Math.round(600 / 0.56))
    // the pool ran out at 600 in the step-up
    const capped = costModel(prices, staging, { ...measured, apiMaxRequestsPerSecond: 600 })
    expect(capped.apiRequestsPerSecondAt70).toBe(600)
    expect(capped.figures.find((f) => f.figure === 'Cost per 1,000 API requests')!.how).toContain('waited for its database pool')
  })

  it('says which input a result lacks', () => {
    expect(() => measuredFrom({ metrics: {} }, { metrics: {} }, { where: 'x', volumeUsedGib: null, databaseCpuCores: null })).toThrow('api.rate.achieved_per_s')
  })
})
