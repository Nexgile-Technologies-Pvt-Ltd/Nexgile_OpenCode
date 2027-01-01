/** What an installation for one customer costs in a month (CTL-10), with made-up price lists in the form of the two clouds. */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { awsLines, awsPrice, awsRows, azureLines, azurePrice, fields, hostHours, HOURS, readSizes, said, SIZES_FILE, table, USE, type AzureRow, type Prices, type SizeName } from '../single-customer-cost.ts'

const tf = readFileSync(SIZES_FILE, 'utf8')
/** Every price is `usd`; a name that no list fills would be undefined, and the sum NaN. */
const everything = (usd: number): Prices => new Proxy({} as Prices, { get: () => usd })
const NAMES: SizeName[] = ['small', 'medium', 'large']

describe('the sizes', () => {
  it('are those of the installation, for both clouds', () => {
    const aws = readSizes(tf, 'aws')
    const azure = readSizes(tf, 'azure')
    expect(aws.small).toMatchObject({ database: 'db.m7g.large', natGateways: 'one', standby: false, host: '8-vcpu-32-gb', platformMin: 2 })
    expect(azure.medium).toMatchObject({ database: 'GP_Standard_D4ds_v5', natGateways: 'per-zone', standby: true, host: '16-vcpu-64-gb', minHosts: 2 })
    for (const name of NAMES) expect({ ...aws[name], database: '' }).toEqual({ ...azure[name], database: '' })
  })

  it('a file without them stops the script', () => {
    expect(() => readSizes('locals {}', 'aws')).toThrow('the databases of aws')
    expect(() => readSizes(tf.replace(/platform_min = 2/, 'platform_few = 2'), 'aws')).toThrow('platform_min of small')
  })
})

describe('the machines of the workspaces', () => {
  const { small, large } = readSizes(tf, 'aws')
  it('are there while people work, and on Azure a few always', () => {
    // 50 people for 80 of 200 hours: 20 workspaces at once, 7 on a machine
    expect(hostHours(small, 50, false)).toEqual({ always: 0, work: 3 * USE.busyHours })
    expect(hostHours(small, 50, true)).toEqual({ always: HOURS, work: 2 * USE.busyHours })
  })
  it('are never more than the installation allows, and never less than none', () => {
    expect(hostHours(large, 100_000, false).work).toBe(large.maxHosts * USE.busyHours)
    expect(hostHours(small, 1, true)).toEqual({ always: HOURS, work: 0 })
    expect(() => hostHours({ ...small, host: '2-vcpu-8-gb' }, 50, false)).toThrow('2-vcpu-8-gb')
  })
})

describe('the sum', () => {
  for (const cloud of ['aws', 'azure'] as const) it(`has a price for every part (${cloud})`, () => {
    const lines = cloud === 'aws' ? awsLines : azureLines
    for (const name of NAMES) {
      const size = readSizes(tf, cloud)[name]
      const parts = lines(size, USE.people[name], true, everything(1))
      for (const part of parts) expect({ part: part.part, ok: Number.isFinite(part.usd) && part.usd >= 0 }).toEqual({ part: part.part, ok: true })
      const without = lines(size, USE.people[name], false, everything(1))
      const sum = (of: typeof parts) => of.reduce((n, l) => n + l.usd, 0)
      expect(sum(without)).toBeLessThan(sum(parts))
      expect(sum(lines(size, USE.people[name], true, everything(2)))).toBeCloseTo(2 * sum(parts), 4)
    }
  })

  it('a standby costs a second database', () => {
    const size = readSizes(tf, 'azure').medium
    const of = (standby: boolean) => azureLines({ ...size, standby }, 250, true, { ...everything(0), ...Object.fromEntries(['link', 'D2ds_v5'].map((k) => [k, 0])), 'database 2 vcores': 0.2, 'database disk': 0.1 } as Prices).find((l) => l.part === 'Database')!.usd
    expect(of(true)).toBeCloseTo(2 * of(false), 6)
    expect(of(false)).toBeCloseTo(HOURS * 2 * 0.2 + size.databaseGb * 0.1, 6)
  })

  it('the table says what is there when nobody works, and the usual month', () => {
    expect(table([{ part: 'Database', what: 'one', usd: 100.4 }, { part: 'Workspaces', what: '3 hours', usd: 1234.6, work: true }])).toBe([
      '| Part | What | US$ a month |', '|---|---|---|', '| Database | one | 100 |', '| **Nobody works** | | **100** |', '| Workspaces | 3 hours | 1,235 |', '| **A usual month** | | **1,335** |',
    ].join('\n'))
  })
})

it('a part without a price stops the script', () => {
  expect(() => table(awsLines(readSizes(tf, 'aws').small, 50, true, { disk: 1 }))).toThrow('there is no price for a part of "Cluster"')
})

describe("Amazon's list", () => {
  const lines = async function* () {
    yield '"FormatVersion","v1.0"'
    yield '"SKU","TermType","PriceDescription","StartingRange","Unit","PricePerUnit","usageType","operation"'
    yield '"A","OnDemand","$0.10 per key, the ""first"" one","0","Keys","0.1000000000","EUC1-Thing","One"'
    yield '"A","OnDemand","later ones","100","Keys","0.0500000000","EUC1-Thing","One"'
    yield '"A","Reserved","for a year","0","Keys","0.0100000000","EUC1-Thing","One"'
    yield '"B","OnDemand","free for everybody","0","Keys","0.0000000000","Global-Thing","One"'
    yield '"C","OnDemand","another","0","Keys","0.3000000000","EUC1-Thing","Two"'
    yield '"D","OnDemand","another","0","Keys","0.4000000000","eu-central-1-Other",""'
    yield '"E","OnDemand","another","0","Keys","0.5000000000","Boxes","One"'
  }
  it('gives the first step of what is paid as it is used', async () => {
    const rows = await awsRows(lines(), /Thing|Other|Boxes/)
    expect(awsPrice(rows, 'Thing', 'One')).toBe(0.1)
    expect(awsPrice(rows, 'Other')).toBe(0.4)
    expect(awsPrice(rows, 'Boxes')).toBe(0.5)
  })
  it('stops when a price is not there, or when it could be two', async () => {
    const rows = await awsRows(lines(), /Thing/)
    expect(() => awsPrice(rows, 'Thing')).toThrow('2 prices for Thing')
    expect(() => awsPrice(rows, 'Nothing')).toThrow('0 prices for Nothing')
  })
  it('a field may hold commas and quotes', () => {
    expect(fields('"a","b, ""c""",,d')).toEqual(['a', 'b, "c"', '', 'd'])
  })
})

describe("Microsoft's list", () => {
  const row = (meterName: string, retailPrice: number, more: Partial<AzureRow> = {}): AzureRow => ({ productName: 'Product', skuName: 'Sku', meterName, tierMinimumUnits: 0, retailPrice, armRegionName: 'x', ...more })
  it('gives the first step, and stops when it could be two', () => {
    const rows = [row('Gateway', 0.045), row('Gateway', 0.03, { tierMinimumUnits: 100 }), row('Disk', 5), row('Disk', 6, { productName: 'Old' })]
    expect(azurePrice(rows, 'Gateway')).toBe(0.045)
    expect(azurePrice(rows, 'Disk', 'Sku', /^Product$/)).toBe(5)
    expect(() => azurePrice(rows, 'Disk')).toThrow('2 prices for Disk')
    expect(() => azurePrice(rows, 'Disk', 'Other')).toThrow('0 prices for Disk (Other)')
  })
})

it('a part that a region does not sell is told in one sentence, with what to do', () => {
  let reason: unknown
  try { azurePrice([], 'Hot ZRS Data Stored') } catch (e) { reason = e }
  expect(said(reason, 'azure', 'germanynorth')).toBe('error: Microsoft\'s list has 0 prices for Hot ZRS Data Stored, in the region germanynorth of Azure. If the region does not have it, see "A region without one of the services" in docs/cloud/single-customer.md.')
  expect(readFileSync(new URL('../../docs/cloud/single-customer.md', import.meta.url), 'utf8')).toContain('\n## A region without one of the services\n')
})
