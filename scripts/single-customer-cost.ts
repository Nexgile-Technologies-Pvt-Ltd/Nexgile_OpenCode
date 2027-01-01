#!/usr/bin/env bun
/**
 * What an installation for one customer costs in a month (CTL-10, docs/cloud/single-customer.md#what-it-costs-in-a-month),
 * from the public price lists of today: Amazon's and Microsoft's own, without an account.
 *
 *   bun scripts/single-customer-cost.ts --cloud aws --region eu-central-1 [--size medium] [--no-second-copy]
 *   bun scripts/single-customer-cost.ts --cloud azure --region germanywestcentral
 *
 * The sizes are read from infra/tofu/single-customer/main.tf, so this table and the installation cannot drift apart. What people do in a month is
 * {@link USE}: an assumption, and the table says so. A price that the list does not have stops the script: a wrong sum is worse than none.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

export type Cloud = 'aws' | 'azure'
export type SizeName = 'small' | 'medium' | 'large'

/** Hours of a month, as both clouds count them. */
export const HOURS = 730

/** What people do in a month. Everybody works on 20 days, and has a workspace open for 4 hours of each. */
export const USE = {
  people: { small: 50, medium: 250, large: 1000 } as Record<SizeName, number>,
  /** The hours in which people work, all together: 20 days of 10 hours. */
  busyHours: 200,
  openHoursEach: 80,
  workspacesEach: 2,
  workspaceDiskGb: 10,
  filesGbEach: 1,
  /** What the web app sends to one person, and what leaves the installation for them: packages, models, Git. */
  pagesGbEach: 3,
  leavesGbEach: 5,
  requestsEach: 20_000,
  mailsEach: 60,
}

/** Open workspaces of the standard size on one machine (docs/cloud/capacity-and-cost.md). */
const WORKSPACES_ON: Record<string, number> = { '8-vcpu-32-gb': 7, '16-vcpu-64-gb': 15 }

export interface Size {
  database: string
  databaseGb: number
  standby: boolean
  natGateways: 'one' | 'per-zone'
  platformMin: number
  platformCpu: number
  host: string
  minHosts: number
  maxHosts: number
}

/** The three sizes as the installation has them. */
export function readSizes(tf: string, cloud: Cloud): Record<SizeName, Size> {
  const databases = tf.match(new RegExp(`^ *${cloud} *= \\{ small = "([^"]+)", medium = "([^"]+)", large = "([^"]+)" \\}`, 'm'))
  if (!databases) throw new Error(`the databases of ${cloud} are not in single-customer/main.tf`)
  const size = (name: SizeName, at: number): Size => {
    const block = tf.match(new RegExp(`^ *${name} = \\{\\n([\\s\\S]*?)\\n *\\}`, 'm'))?.[1]
    const value = (key: string) => {
      const found = block?.match(new RegExp(`\\b${key} *= *"?([\\w-]+)"?`))?.[1]
      if (found === undefined) throw new Error(`${key} of ${name} is not in single-customer/main.tf`)
      return found
    }
    return {
      database: databases[at]!,
      databaseGb: Number(value('database_gb')),
      standby: value('database_standby') === 'true',
      natGateways: value('nat_gateways') as Size['natGateways'],
      platformMin: Number(value('platform_min')),
      platformCpu: Number(value('platform_cpu')),
      host: value('host'),
      minHosts: Number(value('min_hosts')),
      maxHosts: Number(value('max_hosts')),
    }
  }
  return { small: size('small', 1), medium: size('medium', 2), large: size('large', 3) }
}

/** One line of the table. `work`: it is there only because people work. */
export interface Line {
  part: string
  what: string
  usd: number
  work?: boolean
}

/** The price of one unit in US dollars, by a name of ours. */
export type Prices = Record<string, number>

/** Machines that carry workspaces, in hours of a month: what is always there, and what people add while they work. */
export function hostHours(size: Size, people: number, heldByTheCloud: boolean): { always: number; work: number } {
  const places = WORKSPACES_ON[size.host]
  if (!places) throw new Error(`how many workspaces ${size.host} holds is not known`)
  const openAtOnce = (people * USE.openHoursEach) / USE.busyHours
  const busy = Math.min(size.maxHosts, Math.ceil(openAtOnce / places))
  // EKS Auto Mode takes an empty machine away after ten minutes and keeps none (docs/cloud/capacity-and-cost.md); AKS keeps the smallest number.
  const kept = heldByTheCloud ? size.minHosts : 0
  return { always: kept * HOURS, work: Math.max(0, busy - kept) * USE.busyHours }
}

const gb = (n: number) => `${n.toLocaleString('en-US')} GB`

export function awsLines(size: Size, people: number, second: boolean, p: Prices): Line[] {
  const hosts = hostHours(size, people, false)
  const nats = size.natGateways === 'one' ? 1 : 2
  const host = size.host === '8-vcpu-32-gb' ? 'm7i.2xlarge' : 'm7i.4xlarge'
  const node = size.platformCpu === 1 ? 'c7i.large' : 'c7i.xlarge'
  const copies = second ? 2 : 1
  const machine = (type: string) => p[type]! + p[`auto ${type}`]!
  const secrets = 14
  return [
    { part: 'Cluster', what: `EKS, and 2 c6g.large for what it needs itself`, usd: HOURS * p.cluster! + 2 * HOURS * machine('c6g.large') + 2 * 80 * p.disk! },
    { part: 'Platform', what: `${size.platformMin} ${node}, a load balancer`, usd: size.platformMin * (HOURS * machine(node) + 40 * p.disk!) + HOURS * (p.balancer! + p.balancerUnit!) },
    { part: 'Database', what: `${size.database}${size.standby ? ' with a standby' : ''}, ${gb(size.databaseGb)}`, usd: HOURS * p[size.standby ? 'database standby' : 'database']! + size.databaseGb * p[size.standby ? 'database disk standby' : 'database disk']! },
    { part: 'Backups', what: `${second ? 'in both regions' : 'in the region'}`, usd: size.databaseGb * copies * p.backup! },
    { part: 'Way out', what: `${nats} NAT gateway${nats > 1 ? 's' : ''} with fixed addresses`, usd: nats * HOURS * (p.nat! + p.address!) },
    { part: 'Keys, secrets, names', what: `8 keys, ${secrets} secrets${second ? ', each twice' : ''}, 2 zones`, usd: (6 + 2 * copies) * p.key! + secrets * copies * p.secret! + 2 * p.zone! },
    { part: 'Edge', what: '2 sites behind a firewall for the web', usd: 2 * p.firewall! + 6 * p.firewallRule! },
    { part: 'Watching', what: 'a check from outside, 3 alarms, logs of the network and the cluster', usd: p.checkOption! + 3 * p.alarm! + (10 + people / 25) * p.logs! },
    { part: 'Images', what: 'the two newest versions, 20 GB', usd: 20 * p.registry! },
    { part: 'Workspaces', what: `${host}, ${hosts.work.toLocaleString('en-US')} hours`, usd: hosts.work * (machine(host) + (80 * p.disk!) / HOURS), work: true },
    { part: 'Disks of workspaces', what: `${people * USE.workspacesEach} of ${gb(USE.workspaceDiskGb)}`, usd: people * USE.workspacesEach * USE.workspaceDiskGb * p.disk!, work: true },
    { part: 'Files', what: `${gb(people * USE.filesGbEach)}${second ? ' in two regions' : ''}`, usd: people * USE.filesGbEach * copies * p.files! + people * USE.requestsEach * 0.1 * p.filesRequest!, work: true },
    { part: 'Traffic', what: `${gb(people * USE.pagesGbEach)} to people, ${gb(people * USE.leavesGbEach)} by the way out`, usd: people * (USE.pagesGbEach * p.pages! + USE.leavesGbEach * p.natGb! + USE.requestsEach * (p.pagesRequest! + p.firewallRequest!)), work: true },
    { part: 'Email', what: `${(people * USE.mailsEach).toLocaleString('en-US')} messages`, usd: people * USE.mailsEach * p.mail!, work: true },
  ]
}

export function azureLines(size: Size, people: number, second: boolean, p: Prices): Line[] {
  const hosts = hostHours(size, people, true)
  const nats = size.natGateways === 'one' ? 1 : 3
  const host = size.host === '8-vcpu-32-gb' ? 'D8ds_v5' : 'D16ds_v5'
  // The smallest machine with a processor and 3 GB left for the cluster's own programs (modules/api-service/azure).
  const node = size.platformCpu === 1 ? 'D2ds_v5' : 'D4ds_v5'
  const halves = size.standby ? 2 : 1
  const vcores = Number(size.database.match(/_D(\d+)/)![1])
  return [
    { part: 'Cluster', what: 'AKS Standard, and 2 D2ds_v5 for what it needs itself', usd: HOURS * (p.cluster! + 2 * p.D2ds_v5!) + 2 * p['disk 64']! },
    { part: 'Platform', what: `${size.platformMin} ${node}, a load balancer`, usd: size.platformMin * (HOURS * p[node]! + p['disk 64']!) + HOURS * p.balancer! },
    { part: 'Database', what: `${size.database}${size.standby ? ' with a standby' : ''}, ${gb(size.databaseGb)}`, usd: halves * (HOURS * (vcores / 2) * p['database 2 vcores']! + size.databaseGb * p['database disk']!) + HOURS * p.link! },
    { part: 'Backups', what: `${second ? 'in both regions' : 'in the region'}`, usd: size.databaseGb * (second ? 2 : 1) * p.backup! },
    { part: 'Way out', what: `${nats} NAT gateway${nats > 1 ? 's' : ''} with fixed addresses`, usd: nats * HOURS * (p.nat! + p.address!) },
    { part: 'Keys, secrets, names', what: '2 keys, 2 zones', usd: 2 * p.key! + 2 * p.zone! },
    { part: 'Edge', what: 'Front Door Premium for both sites, with its firewall for the web', usd: p.edge! + HOURS * p.link! },
    { part: 'Watching', what: '5 alerts on values of the cloud (the first ten are free)', usd: 5 * p.alert! },
    { part: 'Images', what: 'a registry (Premium: the only one with a key of its own)', usd: (HOURS / 24) * p.registry! },
    { part: 'Workspaces, always there', what: `${size.minHosts} ${host}`, usd: hosts.always * p[host]! + size.minHosts * p['disk 128']! },
    { part: 'Workspaces', what: `${host}, ${hosts.work.toLocaleString('en-US')} hours more`, usd: hosts.work * (p[host]! + p['disk 128']! / HOURS), work: true },
    { part: 'Disks of workspaces', what: `${people * USE.workspacesEach} of ${gb(USE.workspaceDiskGb)} (Azure bills 16)`, usd: people * USE.workspacesEach * p['disk 16']!, work: true },
    { part: 'Files', what: `${gb(people * USE.filesGbEach)}${second ? ' in two regions' : ''}`, usd: people * USE.filesGbEach * p[second ? 'files twice' : 'files']! + people * USE.requestsEach * 0.1 * p.filesRequest!, work: true },
    { part: 'Traffic', what: `${gb(people * USE.pagesGbEach)} to people, ${gb(people * USE.leavesGbEach)} by the way out`, usd: people * (USE.pagesGbEach * p.pages! + USE.leavesGbEach * p.natGb! + USE.requestsEach * p.pagesRequest!), work: true },
    { part: 'Email', what: `${(people * USE.mailsEach).toLocaleString('en-US')} messages`, usd: people * USE.mailsEach * p.mail!, work: true },
  ]
}

// ── The price lists ─────────────────────────────────────────────────────────

/** One row of Amazon's list: `usage` without the region in front of it. */
export interface AwsRow { usage: string; operation: string; from: number; usd: number }

/** The fields of one line of a CSV file. */
export function fields(line: string): string[] {
  const out: string[] = []
  for (let i = 0; i < line.length; ) {
    if (line[i] !== '"') {
      const end = line.indexOf(',', i)
      out.push(line.slice(i, end < 0 ? line.length : end))
      i = end < 0 ? line.length : end + 1
      continue
    }
    let text = ''
    for (i++; i < line.length; i++) {
      if (line[i] !== '"') text += line[i]
      else if (line[i + 1] === '"') text += line[i++]
      else break
    }
    out.push(text)
    i += 2
  }
  return out
}

/** Reads the rows whose usage type is wanted, line by line: EC2's list of one region has hundreds of megabytes. */
export async function awsRows(lines: AsyncIterable<string>, wanted: RegExp): Promise<AwsRow[]> {
  const rows: AwsRow[] = []
  let at: Record<'term' | 'usage' | 'operation' | 'from' | 'usd', number> | undefined
  for await (const line of lines) {
    if (!at) {
      if (!line.startsWith('"SKU"')) continue
      const names = fields(line)
      at = { term: names.indexOf('TermType'), usage: names.indexOf('usageType'), operation: names.indexOf('operation'), from: names.indexOf('StartingRange'), usd: names.indexOf('PricePerUnit') }
      continue
    }
    if (!wanted.test(line)) continue
    const row = fields(line)
    // "Global" at nothing is the free amount of an account, which is no price
    if (row[at.term] !== 'OnDemand' || (row[at.usage]!.startsWith('Global-') && Number(row[at.usd]) === 0)) continue
    rows.push({ usage: row[at.usage]!.replace(/^(?:[A-Z]{2,4}\d?|[a-z]{2}-[a-z]+-\d|Global|EU)-(?=[A-Z])/, ''), operation: row[at.operation] ?? '', from: Number(row[at.from] || 0), usd: Number(row[at.usd]) })
  }
  return rows
}

/** The price of the first step of a usage type. Several rows for one usage have to agree, else the operation has to say which. */
export function awsPrice(rows: readonly AwsRow[], usage: string, operation?: string): number {
  const found = [...new Set(rows.filter((r) => r.usage === usage && r.from === 0 && (operation === undefined || r.operation === operation)).map((r) => r.usd))]
  if (found.length !== 1) throw new Error(`Amazon's list has ${found.length} prices for ${usage}${operation ? ` (${operation})` : ''}`)
  return found[0]!
}

const AWS = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws'
async function* linesOf(url: string): AsyncGenerator<string> {
  const answer = await fetch(url)
  if (!answer.ok || !answer.body) throw new Error(`${url} answered ${answer.status}`)
  let rest = ''
  const decoder = new TextDecoder()
  for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
    const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = parts.pop()!
    yield* parts
  }
  if (rest) yield rest
}

export async function awsPrices(region: string, instance: string): Promise<Prices> {
  // RDS bills db.m7g.2xlarge as db.m7g.2xl
  const database = instance.replace(/xlarge$/, 'xl')
  const list = (offer: string, wanted: RegExp, where = `${region}/`) => awsRows(linesOf(`${AWS}/${offer}/current/${where}index.csv`), wanted)
  const machines = ['c6g.large', 'c7i.large', 'c7i.xlarge', 'm7i.2xlarge', 'm7i.4xlarge']
  const [ec2, eks, rds, elb, vpc, s3, kms, secrets, logs, ecr, cdn, waf, dns, mail] = await Promise.all([
    list('AmazonEC2', new RegExp(`BoxUsage:(${machines.map((m) => m.replace('.', '\\.')).join('|')})"|NatGateway-|EBS:VolumeUsage\\.gp3"`)),
    list('AmazonEKS', /EKS-Auto:|AmazonEKS-Hours:perCluster/),
    list('AmazonRDS', new RegExp(`Usage:${database.replaceAll('.', '\\.')}"|GP3-Storage"|RDS:ChargedBackupUsage"`)),
    list('AWSELB', /LoadBalancerUsage|LCUUsage/),
    list('AmazonVPC', /PublicIPv4:InUseAddress/),
    list('AmazonS3', /TimedStorage-ByteHrs"|Requests-Tier1"/),
    list('awskms', /KMS-Keys/),
    list('AWSSecretsManager', /Secrets"/),
    list('AmazonCloudWatch', /VendedLog-Bytes"|CW:AlarmMonitorUsage"/),
    list('AmazonECR', /TimedStorage-ByteHrs"/),
    list('AmazonCloudFront', /EU-DataTransfer-Out-Bytes"|EU-Requests-Tier2-HTTPS"/, ''),
    list('awswaf', /Global-(WebACLV2|RuleV2|RequestV2-Tier1)"/, ''),
    list('AmazonRoute53', /"HostedZone"|"Health-Check-Option-AWS"/, ''),
    list('AmazonSES', /Recipients/),
  ])
  const prices: Prices = {
    disk: awsPrice(ec2, 'EBS:VolumeUsage.gp3'), nat: awsPrice(ec2, 'NatGateway-Hours', 'NatGateway'), natGb: awsPrice(ec2, 'NatGateway-Bytes', 'NatGateway'),
    cluster: awsPrice(eks, 'AmazonEKS-Hours:perCluster'),
    // 0014 is PostgreSQL
    database: awsPrice(rds, `InstanceUsage:${database}`, 'CreateDBInstance:0014'), 'database standby': awsPrice(rds, `Multi-AZUsage:${database}`, 'CreateDBInstance:0014'),
    'database disk': awsPrice(rds, 'RDS:GP3-Storage', 'CreateDBInstance:0014'), 'database disk standby': awsPrice(rds, 'RDS:Multi-AZ-GP3-Storage', 'CreateDBInstance:0014'), backup: awsPrice(rds, 'RDS:ChargedBackupUsage', 'CreateDBInstance:0014'),
    balancer: awsPrice(elb, 'LoadBalancerUsage', 'LoadBalancing:Application'), balancerUnit: awsPrice(elb, 'LCUUsage', 'LoadBalancing:Application'),
    address: awsPrice(vpc, 'PublicIPv4:InUseAddress'), files: awsPrice(s3, 'TimedStorage-ByteHrs'), filesRequest: awsPrice(s3, 'Requests-Tier1'),
    key: awsPrice(kms, 'KMS-Keys'), secret: awsPrice(secrets, 'AWSSecretsManager-Secrets'), logs: awsPrice(logs, 'VendedLog-Bytes'), alarm: awsPrice(logs, 'CW:AlarmMonitorUsage'), registry: awsPrice(ecr, 'TimedStorage-ByteHrs'),
    pages: awsPrice(cdn, 'DataTransfer-Out-Bytes'), pagesRequest: awsPrice(cdn, 'Requests-Tier2-HTTPS'), firewall: awsPrice(waf, 'WebACLV2'), firewallRule: awsPrice(waf, 'RuleV2'), firewallRequest: awsPrice(waf, 'RequestV2-Tier1'),
    zone: awsPrice(dns, 'HostedZone'), checkOption: awsPrice(dns, 'Health-Check-Option-AWS'), mail: awsPrice(mail, 'Recipients'),
  }
  for (const m of machines) {
    prices[m] = awsPrice(ec2, `BoxUsage:${m}`, 'RunInstances')
    prices[`auto ${m}`] = awsPrice(eks, `EKS-Auto:${m}-management-hours`)
  }
  return prices
}

export interface AzureRow { productName: string; skuName: string; meterName: string; tierMinimumUnits: number; retailPrice: number; armRegionName: string }

/** The price of the first step of a meter. */
export function azurePrice(rows: readonly AzureRow[], meter: string, sku?: string, product?: RegExp): number {
  const found = [...new Set(rows.filter((r) => r.meterName === meter && r.tierMinimumUnits === 0 && (sku === undefined || r.skuName === sku) && (!product || product.test(r.productName))).map((r) => r.retailPrice))]
  if (found.length !== 1) throw new Error(`Microsoft's list has ${found.length} prices for ${meter}${sku ? ` (${sku})` : ''}`)
  return found[0]!
}

export async function azurePrices(region: string, zone = 'Zone 1'): Promise<Prices> {
  const list = async (filter: string, where = region): Promise<AzureRow[]> => {
    const rows: AzureRow[] = []
    let next: string | null = `https://prices.azure.com/api/retail/prices?currencyCode='USD'&$filter=${encodeURIComponent(`armRegionName eq '${where}' and priceType eq 'Consumption' and ${filter}`)}`
    while (next) {
      let answer: Response = await fetch(next)
      // it allows a few questions a minute
      for (let i = 0; answer.status === 429 && i < 8; i++) {
        await Bun.sleep(Math.min(60, Number(answer.headers.get('retry-after')) || 10) * 1000)
        answer = await fetch(next)
      }
      if (!answer.ok) throw new Error(`Microsoft's price list answered ${answer.status}`)
      const page = (await answer.json()) as { Items: AzureRow[]; NextPageLink: string | null }
      rows.push(...page.Items)
      next = page.NextPageLink
    }
    return rows
  }
  // one after the other
  const machines = await list(`serviceName eq 'Virtual Machines' and productName eq 'Virtual Machines Ddsv5 Series'`)
  const disks = await list(`productName eq 'Premium SSD Managed Disks'`)
  const aks = await list(`productName eq 'Azure Kubernetes Service'`)
  const database = await list(`serviceName eq 'Azure Database for PostgreSQL'`)
  const blob = await list(`productName eq 'General Block Blob v2'`)
  const registry = await list(`serviceName eq 'Container Registry' and skuName eq 'Premium'`)
  const vault = await list(`productName eq 'Key Vault'`)
  const address = await list(`productName eq 'IP Addresses' and skuName eq 'Standard'`)
  const mail = await list(`serviceName eq 'Email'`)
  const alerts = await list(`serviceName eq 'Azure Monitor' and skuName eq 'Alerts'`)
  const nat = await list(`serviceName eq 'NAT Gateway'`, 'Global')
  const balancer = await list(`serviceName eq 'Load Balancer'`, 'Global')
  const link = await list(`productName eq 'Virtual Network Private Link'`, 'Global')
  const edge = await list(`productName eq 'Azure Front Door'`, zone)
  const dns = await list(`serviceName eq 'Azure DNS'`, zone)
  const disk = (name: string) => azurePrice(disks, `${name} LRS Disk`)
  const prices: Prices = {
    cluster: azurePrice(aks, 'Standard Uptime SLA'), 'disk 16': disk('P3'), 'disk 64': disk('P6'), 'disk 128': disk('P10'),
    'database 2 vcores': azurePrice(database, 'vCore', '2 vCore', /Flexible Server General Purpose Ddsv5 Series Compute$/), 'database disk': azurePrice(database, 'Storage Data Stored', 'Storage', /Flex Server Storage/), backup: azurePrice(database, 'Backup Storage LRS Data Stored', undefined, /Flexible Server Backup Storage/),
    files: azurePrice(blob, 'Hot ZRS Data Stored'), 'files twice': azurePrice(blob, 'Hot GZRS Data Stored'), filesRequest: azurePrice(blob, 'Hot GZRS Write Operations') / 10_000,
    registry: azurePrice(registry, 'Premium Registry Unit'), key: azurePrice(vault, 'Premium HSM-protected RSA 2048-bit key', 'Premium'), address: azurePrice(address, 'Standard IPv4 Static Public IP'), mail: azurePrice(mail, 'Basic Sent Email'),
    alert: azurePrice(alerts, 'Alerts Metric Monitored'), nat: azurePrice(nat, 'Standard Gateway'), natGb: azurePrice(nat, 'Standard Data Processed'), balancer: azurePrice(balancer, 'Standard Included LB Rules and Outbound Rules', 'Standard'),
    link: azurePrice(link, 'Standard Private Endpoint'), edge: azurePrice(edge, 'Premium Base Fees'), pages: azurePrice(edge, 'Premium Data Transfer Out'), pagesRequest: azurePrice(edge, 'Premium Requests') / 10_000, zone: azurePrice(dns, 'Public Zone'),
  }
  for (const m of ['D2ds', 'D4ds', 'D8ds', 'D16ds']) prices[`${m}_v5`] = azurePrice(machines, `${m} v5`, `Standard_${m}_v5`)
  return prices
}

// ── The table ───────────────────────────────────────────────────────────────

const money = (n: number) => (n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US'))
export function table(lines: readonly Line[]): string {
  for (const line of lines) if (!Number.isFinite(line.usd)) throw new Error(`there is no price for a part of "${line.part}"`)
  const sum = (of: readonly Line[]) => of.reduce((n, line) => n + line.usd, 0)
  const row = (line: Line) => `| ${line.part} | ${line.what} | ${money(line.usd)} |`
  const always = lines.filter((line) => !line.work)
  return [
    '| Part | What | US$ a month |', '|---|---|---|', ...always.map(row), `| **Nobody works** | | **${money(sum(always))}** |`,
    ...lines.filter((line) => line.work).map(row), `| **A usual month** | | **${money(sum(lines))}** |`,
  ].join('\n')
}

export const SIZES_FILE = join(import.meta.dir, '..', 'infra', 'tofu', 'single-customer', 'main.tf')

/** What the person at the command reads when a price is missing: a region does not sell everything. */
export function said(reason: unknown, cloud: 'aws' | 'azure', region: string): string {
  const words = reason instanceof Error ? reason.message : String(reason)
  return `error: ${words}, in the region ${region} of ${cloud === 'aws' ? 'AWS' : 'Azure'}. If the region does not have it, see "A region without one of the services" in docs/cloud/single-customer.md.`
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { cloud: { type: 'string' }, region: { type: 'string' }, size: { type: 'string' }, 'no-second-copy': { type: 'boolean' } } })
  const { cloud, region } = values
  if ((cloud !== 'aws' && cloud !== 'azure') || !region || !/^[a-z0-9-]+$/.test(region)) {
    console.error('bun scripts/single-customer-cost.ts --cloud aws|azure --region <region> [--size small|medium|large] [--no-second-copy]')
    process.exit(2)
  }
  const stop = (reason: unknown): never => {
    console.error(said(reason, cloud, region))
    process.exit(1)
  }
  const sizes = readSizes(readFileSync(SIZES_FILE, 'utf8'), cloud)
  const names = (Object.keys(sizes) as SizeName[]).filter((name) => !values.size || name === values.size)
  const azure = cloud === 'azure' ? await azurePrices(region).catch(stop) : undefined
  for (const name of names) {
    const lines = azure
      ? azureLines(sizes[name], USE.people[name], !values['no-second-copy'], azure)
      : awsLines(sizes[name], USE.people[name], !values['no-second-copy'], await awsPrices(region, sizes[name].database).catch(stop))
    console.log(`\n### ${name}, ${USE.people[name]} people, ${cloud === 'aws' ? 'AWS' : 'Azure'} ${region}, ${new Date().toISOString().slice(0, 10)}\n\n${table(lines)}`)
  }
}
