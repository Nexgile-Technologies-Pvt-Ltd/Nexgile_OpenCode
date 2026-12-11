#!/usr/bin/env bun
/**
 * The cost model (OPS-08 step 6): list prices (`prices.json`, Proposed) times what the load runs measured, for an
 * environment's sizes (OPS-02's terraform.tfvars). It gives the figures of docs/cloud/capacity-and-cost.md until the
 * billing export by the `nexgile:env`, `nexgile:org-id` and `nexgile:workspace-id` tags replaces them (#580 D).
 *
 *   bun infra/load/cost.ts --l1 <L1 result> --l3 <L3 result> [--volume-used-gib <n>] [--db-cores <n>] [--api-max-rps <n>] [--env staging]
 *
 * - **Runners per host**: RUN-09's limits are the requests (PLT-07's `RESOURCE_CLASSES`, requests equal limits), so a
 *   host fits as many runners of a class as its vCPUs and memory less the node's own share (`HOST_RESERVED`) hold.
 * - **Cost per active runner-hour**: the host's hour (instance plus Auto Mode's fee) over the runners it fits, plus the
 *   runner's volume for that hour.
 * - **Cost per idle workspace a month**: its volume (provisioned size), plus its snapshots and their copies in the
 *   backup region (OPS-06), which store the volume's used blocks once each (snapshots are incremental; an idle volume
 *   changes nothing). The used size is measured (`--volume-used-gib`).
 * - **Cost per 1,000 API requests**: L1's CPU per request at the measured rate, so the requests one API instance serves
 *   at 70 percent CPU, over that instance's hour; and the database's share the same way when its CPU was measured
 *   (`--db-cores`, the database's cores during the same L1 run). platform-api is one Bun process, whose JavaScript runs
 *   on one core (`API_PROCESS_CORES`), so an instance of more vCPUs serves no more; and when a step-up found where an
 *   instance stops keeping its latency (`--api-max-rps`, its database pool locally), that rate bounds it too.
 * - **Fixed monthly cost**: the cluster, the database, the minimum API instances and runner hosts, the load balancer
 *   and the NAT gateways (one per zone). Observability and other outside tools are left out (their plans, OPS-04).
 *
 * A local run measures one machine where everything shares the CPU, so its figures are labelled with that machine.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RESOURCE_CLASSES } from '../../apps/platform-api/src/modules/runners/provider.ts'
import { LOAD_DIR } from './result.ts'

export const HOURS_PER_MONTH = 730
/** What a runner host keeps for itself (kubelet, the Auto Mode agents, the egress gateway and collector pods): Proposed. */
export const HOST_RESERVED = { vcpus: 1, gib: 2 }
/** The share of an API instance's CPU the capacity is counted at (OPS-08 step 5). */
export const API_CPU_TARGET = 0.7
/** platform-api runs as one Bun process: its JavaScript, and so its requests, use one core at the most. */
export const API_PROCESS_CORES = 1

export interface PriceList {
  status: string
  cloud: string
  region: string
  retrieved: string
  prices: Record<string, { value: number; what: string; source: string }>
}

export interface EnvSizes {
  env: string
  hostVcpus: number
  hostGib: number
  minHosts: number
  apiVcpus: number
  apiMinInstances: number
  zones: number
  databaseStorageGb: number
}

export interface Measured {
  /** Where: "local, 4 vCPU …" or "staging". */
  where: string
  /** L1: requests a second and the API's CPU cores at that rate. */
  apiRequestsPerSecond: number
  apiCpuCores: number
  /** The database's cores during the same L1 run, when measured. */
  databaseCpuCores: number | null
  /** The highest rate one API instance kept its latency at in a step-up, when measured (requests a second). */
  apiMaxRequestsPerSecond?: number | null
  /** L3: one active runner's CPU (p95, cores) and memory (p95, MiB). */
  runnerCpuCores: number
  runnerMemoryMib: number
  /** Used blocks of one workspace volume, in GiB. */
  volumeUsedGib: number | null
}

export interface CostFigure {
  figure: string
  value: number | null
  unit: string
  how: string
  target: string
}

const price = (p: PriceList, key: string): number => {
  const v = p.prices[key]?.value
  if (typeof v !== 'number') throw new Error(`prices.json has no ${key}`)
  return v
}

/** Runners of `resourceClass` one host fits at RUN-09's limits. */
export function runnersPerHost(sizes: Pick<EnvSizes, 'hostVcpus' | 'hostGib'>, resourceClass: keyof typeof RESOURCE_CLASSES = 'small'): number {
  const c = RESOURCE_CLASSES[resourceClass]
  const byCpu = Math.floor((sizes.hostVcpus - HOST_RESERVED.vcpus) / c.cpus)
  const byMemory = Math.floor(((sizes.hostGib - HOST_RESERVED.gib) * 1024) / c.memoryMiB)
  return Math.max(0, Math.min(byCpu, byMemory))
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

export function costModel(prices: PriceList, sizes: EnvSizes, m: Measured): { figures: CostFigure[]; runnersPerHost: number; apiRequestsPerSecondAt70: number; apiBound: 'cpu' | 'pool' } {
  const fee = 1 + price(prices, 'autoModeFeeRatio')
  const hostHour = price(prices, 'runnerHostHourUsd') * fee
  const vcpuHour = hostHour / sizes.hostVcpus
  const perHost = runnersPerHost(sizes)
  const volumeGib = RESOURCE_CLASSES.small.diskGiB
  const volumeHour = (volumeGib * price(prices, 'volumeGbMonthUsd')) / HOURS_PER_MONTH
  const runnerHour = perHost > 0 ? hostHour / perHost + volumeHour : Number.NaN

  const idle = m.volumeUsedGib === null ? null : volumeGib * price(prices, 'volumeGbMonthUsd') + m.volumeUsedGib * price(prices, 'snapshotGbMonthUsd') * 2

  const cpuPerRequest = m.apiCpuCores / Math.max(m.apiRequestsPerSecond, Number.MIN_VALUE)
  const byCpu = Math.min(API_CPU_TARGET * sizes.apiVcpus, API_PROCESS_CORES) / cpuPerRequest
  const rpsAt70 = m.apiMaxRequestsPerSecond ? Math.min(byCpu, m.apiMaxRequestsPerSecond) : byCpu
  const apiHour = sizes.apiVcpus * vcpuHour
  const databaseHour = price(prices, 'databaseMonthUsd') / HOURS_PER_MONTH
  const databaseVcpus = 2
  const dbShare = m.databaseCpuCores === null ? null : databaseHour / ((API_CPU_TARGET * databaseVcpus) / (m.databaseCpuCores / m.apiRequestsPerSecond)) / 3600
  const per1000Api = (apiHour / (rpsAt70 * 3600)) * 1000
  const per1000 = dbShare === null ? per1000Api : per1000Api + dbShare * 1000

  const fixed =
    price(prices, 'eksClusterHourUsd') * HOURS_PER_MONTH +
    price(prices, 'databaseMonthUsd') +
    sizes.databaseStorageGb * price(prices, 'databaseStorageGbMonthUsd') +
    sizes.apiMinInstances * apiHour * HOURS_PER_MONTH +
    sizes.minHosts * hostHour * HOURS_PER_MONTH +
    price(prices, 'loadBalancerHourUsd') * HOURS_PER_MONTH +
    sizes.zones * price(prices, 'natGatewayHourUsd') * HOURS_PER_MONTH

  const figures: CostFigure[] = [
    {
      figure: 'Fixed monthly cost per environment',
      value: round(fixed, 0),
      unit: 'USD a month',
      how: `cluster, ${sizes.apiMinInstances} API instance of ${sizes.apiVcpus} vCPU, ${sizes.minHosts} runner host of ${sizes.hostVcpus} vCPU, the database and ${sizes.databaseStorageGb} GB, a load balancer, ${sizes.zones} NAT gateways; observability and outside tools left out`,
      target: 'recorded, no target',
    },
    {
      figure: 'Cost per idle (stopped) workspace per month',
      value: idle === null ? null : round(idle, 2),
      unit: 'USD a month',
      how: `${volumeGib} GiB volume provisioned, plus ${m.volumeUsedGib ?? '?'} GiB used stored once as snapshots and once as their copies (OPS-06)`,
      target: 'US$1.00 or less',
    },
    {
      figure: 'Cost per active runner-hour',
      value: Number.isFinite(runnerHour) ? round(runnerHour, 4) : null,
      unit: 'USD an hour',
      how: `one host of ${sizes.hostVcpus} vCPU with Auto Mode's fee over the ${perHost} small runners it fits at RUN-09's limits, plus the volume's hour; measured use of an active runner: ${round(m.runnerCpuCores, 2)} cores and ${Math.round(m.runnerMemoryMib)} MiB (p95)`,
      target: 'US$0.10 or less',
    },
    {
      figure: 'Cost per 1,000 API requests',
      value: round(per1000, 5),
      unit: 'USD',
      how: `L1's ${round(cpuPerRequest * 1000, 2)} ms of API CPU a request at ${Math.round(m.apiRequestsPerSecond)} requests a second: ${Math.round(rpsAt70)} requests a second per ${sizes.apiVcpus}-vCPU instance (${rpsAt70 < byCpu ? 'the step-up\'s last rate before requests waited for its database pool' : 'at 70 percent CPU'})${dbShare === null ? '; the database share not measured' : `, plus the database's share at its measured CPU`}`,
      target: 'recorded',
    },
    { figure: 'Model cost', value: null, unit: '', how: 'zero while customers bring their own keys (RUN-11)', target: 'n/a' },
  ]
  return { figures, runnersPerHost: perHost, apiRequestsPerSecondAt70: Math.round(rpsAt70), apiBound: rpsAt70 < byCpu ? 'pool' : 'cpu' }
}

/** The sizes of an environment from its terraform.tfvars (OPS-02). */
export function sizesFrom(tfvars: string, env: string): EnvSizes {
  const num = (re: RegExp, what: string) => {
    const m = re.exec(tfvars)
    if (!m) throw new Error(`terraform.tfvars has no ${what}`)
    return Number(m[1])
  }
  const host = /host_size\s*=\s*"(\d+)-vcpu-(\d+)-gb"/.exec(tfvars)
  if (!host) throw new Error('terraform.tfvars has no runner_hosts.host_size')
  const zones = /zones\s*=\s*\[([^\]]*)\]/.exec(tfvars)
  return {
    env,
    hostVcpus: Number(host[1]),
    hostGib: Number(host[2]),
    minHosts: num(/min_hosts\s*=\s*(\d+)/, 'runner_hosts.min_hosts'),
    apiVcpus: num(/api\s*=\s*\{[^}]*\bcpu\s*=\s*([\d.]+)/, 'api.cpu'),
    apiMinInstances: num(/api\s*=\s*\{[^}]*min_instances\s*=\s*(\d+)/, 'api.min_instances'),
    zones: zones ? zones[1]!.split(',').filter((z) => z.trim()).length : 1,
    databaseStorageGb: num(/storage_gb\s*=\s*(\d+)/, 'postgres.storage_gb'),
  }
}

/** The measured inputs from an L1 and an L3 result file. */
export function measuredFrom(l1: { environment?: Record<string, unknown>; metrics: Record<string, number | null> }, l3: { metrics: Record<string, number | null> }, extra: { where: string; volumeUsedGib: number | null; databaseCpuCores: number | null; apiVcpus?: number; apiMaxRequestsPerSecond?: number | null }): Measured {
  const need = (r: { metrics: Record<string, number | null> }, key: string) => {
    const v = r.metrics[key]
    if (typeof v !== 'number') throw new Error(`the result has no ${key}`)
    return v
  }
  const rate = need(l1, 'api.rate.achieved_per_s')
  return {
    where: extra.where,
    apiRequestsPerSecond: rate,
    apiCpuCores: need(l1, 'api.cpu.max_ratio') * (extra.apiVcpus ?? 1),
    databaseCpuCores: extra.databaseCpuCores,
    runnerCpuCores: need(l3, 'runners.cpu.p95_cores'),
    runnerMemoryMib: need(l3, 'runners.memory.p95_mib'),
    volumeUsedGib: extra.volumeUsedGib,
    apiMaxRequestsPerSecond: extra.apiMaxRequestsPerSecond ?? null,
  }
}

export function markdownTable(figures: readonly CostFigure[], prices: PriceList, where: string): string {
  const fmt = (f: CostFigure) => (f.value === null ? 'n/a' : `${f.value} ${f.unit}`)
  return [
    `| Figure | How measured (${where}) | Target (${prices.status}, Aryan confirms) | Model (${prices.status}) |`,
    '|---|---|---|---|',
    ...figures.map((f) => `| ${f.figure} | ${f.how} | ${f.target} | ${fmt(f)} |`),
  ].join('\n')
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const get = (flag: string) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const l1Path = get('--l1')
  const l3Path = get('--l3')
  if (!l1Path || !l3Path) {
    console.error('Usage: bun infra/load/cost.ts --l1 <L1 result> --l3 <L3 result> [--volume-used-gib <n>] [--db-cores <n>] [--api-max-rps <n>] [--env staging] [--where <text>]')
    process.exit(2)
  }
  const env = get('--env') ?? 'staging'
  const prices = JSON.parse(readFileSync(join(LOAD_DIR, 'prices.json'), 'utf8')) as PriceList
  const sizes = sizesFrom(readFileSync(join(LOAD_DIR, '..', 'tofu', 'envs', env, 'terraform.tfvars'), 'utf8'), env)
  const optional = (v: string | undefined) => (v === undefined ? null : Number(v))
  const l1 = JSON.parse(readFileSync(l1Path, 'utf8'))
  const l3 = JSON.parse(readFileSync(l3Path, 'utf8'))
  const where = get('--where') ?? `${l1.env} runs`
  const measured = measuredFrom(l1, l3, { where, volumeUsedGib: optional(get('--volume-used-gib')), databaseCpuCores: optional(get('--db-cores')), apiMaxRequestsPerSecond: optional(get('--api-max-rps')) })
  const model = costModel(prices, sizes, measured)
  console.log(markdownTable(model.figures, prices, where))
  console.log(`\n${model.runnersPerHost} small runners per ${sizes.hostVcpus}-vCPU host; ${model.apiRequestsPerSecondAt70} requests a second per API instance (${model.apiBound === 'pool' ? 'the last rate before requests waited for its database pool' : 'at 70 percent CPU'}; ${where}); prices ${prices.cloud} ${prices.region}, read ${prices.retrieved}.`)
}
