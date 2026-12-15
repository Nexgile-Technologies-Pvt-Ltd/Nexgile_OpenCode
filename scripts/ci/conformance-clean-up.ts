#!/usr/bin/env bun
/**
 * OPS-17 step 4: the clean-up job and the conformance accounts' budgets, run daily by
 * .github/workflows/cloud-conformance-clean-up.yml (docs/cloud/infrastructure.md, "Conformance runs").
 *
 *   bun scripts/ci/conformance-clean-up.ts clean-up <cloud> [--dry-run]
 *       delete what conformance runs left once their nexgile:expires has passed (--dry-run: list it, delete nothing)
 *   bun scripts/ci/conformance-clean-up.ts account-budget <cloud>
 *       keep the account's own budget, nexgile-conformance-account, which outlives every run
 *
 * A run's resources are found by their tag (nexgile:env = conformance and nexgile:expires) and by their name, which
 * holds nexgile-conf<run>. What carries no tag (on GCP networks, subnets, routers, firewall rules, service accounts,
 * budgets and notification channels; on Azure budgets) goes with its run: once the run's expiry has passed, or once
 * nothing of the run carries an expiry any more. The job shares each cloud's concurrency group with the conformance job,
 * so no run is live while it looks. It deletes in passes a minute apart, since nothing goes before what uses it (a
 * subnet before its cluster); what a cloud keeps by design (GCP's keys, OCI's vaults pending deletion) is reported.
 */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Cloud, type Deps, type Env, OCI_PROFILE, checkVariables, defaultDeps, isCloud, mask, noAccount, noAccountText, value, workDir, write } from './cloud-conformance.ts'

/** The account's own budget, which covers the account between runs and whatever a run leaves. */
export const ACCOUNT_BUDGET = 'nexgile-conformance-account'
/** Its alerts: the budgets module's defaults (modules/budgets, actual_thresholds and forecast_thresholds). */
export const ALERTS: ReadonlyArray<{ kind: 'actual' | 'forecast'; percent: number }> = [
  { kind: 'actual', percent: 50 },
  { kind: 'actual', percent: 80 },
  { kind: 'actual', percent: 100 },
  { kind: 'forecast', percent: 100 },
]
export const AZURE_API = '2023-05-01'
export const PASSES = 5
/** GCP never deletes a key: a run's key versions are looked at for two weeks after it expired, then no more. */
const KMS_WINDOW_MS = 14 * 24 * 3600 * 1000

// ---- what the listings hold ----

export interface Item {
  /** The cloud's own type: a Cloud Asset type, an Azure resource type, an OCI Search resource type (lowercase). */
  type: string
  /** What the delete command takes. */
  id: string
  name: string
  /** The run its name holds (nexgile-conf<run>), if any. */
  run: string | null
  /** It carries nexgile:env = conformance. */
  tagged: boolean
  /** Its nexgile:expires, read back to RFC 3339. */
  expires: string | null
  state?: string
  location?: string
}

const RUN_IN_NAME = /(?:^|[^a-z0-9])nexgile[- ]?conf([a-z0-9]{1,6})(?![a-z0-9])/

/** The run a name holds: nexgile-conf<run>; nexgileconf<run> where a name takes no hyphen (GCP's forwarding rule). */
export function runOf(text: string): string | null {
  return RUN_IN_NAME.exec(text.toLowerCase())?.[1] ?? null
}

/** nexgile:expires as each cloud carries it: RFC 3339 on Azure and OCI; on GCP lowercased with `_` for `:`. */
export function parseExpiry(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const gcp = /^(\d{4}-\d{2}-\d{2})t(\d{2})_(\d{2})_(\d{2})z$/.exec(raw)
  const iso = gcp ? `${gcp[1]}T${gcp[2]}:${gcp[3]}:${gcp[4]}Z` : raw
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(iso) && !Number.isNaN(Date.parse(iso)) ? iso : null
}

const parse = <T>(stdout: string, empty: T): T => (stdout.trim() ? (JSON.parse(stdout) as T) : empty)
const lastSegment = (path: string) => path.split('/').at(-1) ?? path
const lastLine = (text: string) => text.trim().split('\n').at(-1) ?? ''

// GCP

/**
 * The Cloud Asset types a GCP run is made of, in the order they are deleted (budgets go first: they name the
 * channels). Global addresses and forwarding rules are listed as Address and ForwardingRule, with location `global`.
 */
export const GCP_ASSET_TYPES = [
  'container.googleapis.com/Cluster',
  'sqladmin.googleapis.com/Instance',
  'compute.googleapis.com/ForwardingRule',
  'dns.googleapis.com/ManagedZone',
  'artifactregistry.googleapis.com/Repository',
  'secretmanager.googleapis.com/Secret',
  'storage.googleapis.com/Bucket',
  'monitoring.googleapis.com/NotificationChannel',
  'compute.googleapis.com/Router',
  'compute.googleapis.com/Firewall',
  'compute.googleapis.com/Address',
  'compute.googleapis.com/Subnetwork',
  'iam.googleapis.com/ServiceAccount',
  'compute.googleapis.com/Network',
  'cloudkms.googleapis.com/CryptoKey',
  'cloudkms.googleapis.com/CryptoKeyVersion',
] as const
export const GCP_BUDGET = 'billingbudgets.googleapis.com/Budget'

interface GcpAsset {
  name: string
  assetType: string
  displayName?: string
  location?: string
  labels?: Record<string, string>
  state?: string
  additionalAttributes?: Record<string, unknown>
}

/** `gcloud asset search-all-resources --format=json`: what is the runs'. */
export function gcpItems(stdout: string): Item[] {
  return parse<GcpAsset[]>(stdout, []).flatMap((a) => {
    const labels = a.labels ?? {}
    const email = typeof a.additionalAttributes?.email === 'string' ? a.additionalAttributes.email : ''
    const run = runOf(`${a.name} ${a.displayName ?? ''} ${email}`)
    const tagged = labels.nexgile_env === 'conformance'
    if (!run && !tagged) return []
    // KMS versions and channels are named by their path; a service account by its email where the listing gives it.
    const byPath = a.assetType.startsWith('cloudkms.') || a.assetType === 'monitoring.googleapis.com/NotificationChannel'
    const id = byPath ? a.name.replace(/^\/\/[^/]+\//, '') : a.assetType === 'iam.googleapis.com/ServiceAccount' && email ? email : lastSegment(a.name)
    return [{ type: a.assetType, id, name: byPath ? id : a.displayName || id, run, tagged, expires: parseExpiry(labels.nexgile_expires), state: a.state, location: a.location }]
  })
}

/** `gcloud billing projects describe --format=json`: the billing account's id, or '' when billing is off. */
export function gcpBillingAccount(stdout: string): string {
  return lastSegment(parse<{ billingAccountName?: string }>(stdout, {}).billingAccountName ?? '')
}

/** `gcloud billing budgets list --format=json`: the runs' budgets (the account's own is not a run's). */
export function gcpBudgetItems(stdout: string): Item[] {
  return parse<Array<{ name: string; displayName?: string }>>(stdout, []).flatMap((b) => {
    const run = runOf(b.displayName ?? '')
    return run ? [{ type: GCP_BUDGET, id: b.name, name: b.displayName!, run, tagged: false, expires: null }] : []
  })
}

// Azure

export const AZURE_GROUP = 'Microsoft.Resources/resourceGroups'
export const AZURE_BUDGET = 'Microsoft.Consumption/budgets'

const subscription = (env: Env) => value(env, 'NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID')
export const azureBudgetsUrl = (env: Env) =>
  `https://management.azure.com/subscriptions/${subscription(env)}/providers/Microsoft.Consumption/budgets?api-version=${AZURE_API}`
export const azureBudgetUrl = (env: Env, name: string) =>
  `https://management.azure.com/subscriptions/${subscription(env)}/providers/Microsoft.Consumption/budgets/${name}?api-version=${AZURE_API}`

/** `az group list --tag nexgile:env=conformance --output json`: each run's resource group holds all of the run. */
export function azureGroupItems(stdout: string): Item[] {
  return parse<Array<{ name: string; location?: string; tags?: Record<string, string> | null; properties?: { provisioningState?: string } }>>(stdout, []).flatMap((g) => {
    const tags = g.tags ?? {}
    const run = runOf(g.name)
    const tagged = tags['nexgile:env'] === 'conformance'
    if (!run && !tagged) return []
    return [{ type: AZURE_GROUP, id: g.name, name: g.name, run, tagged, expires: parseExpiry(tags['nexgile:expires']), state: g.properties?.provisioningState, location: g.location }]
  })
}

/** The subscription's budgets (`az rest` on the Consumption API): the runs' ones, which carry no tags. */
export function azureBudgetItems(stdout: string): Item[] {
  return (parse<{ value?: Array<{ name: string }> }>(stdout, {}).value ?? []).flatMap((b) => {
    const run = runOf(b.name)
    return run ? [{ type: AZURE_BUDGET, id: b.name, name: b.name, run, tagged: false, expires: null }] : []
  })
}

// OCI

export const OCI_DYNAMIC_GROUP = 'dynamicgroup'
export const OCI_SEARCH_QUERY = "query all resources where (freeformTags.key = 'nexgile_env' && freeformTags.value = 'conformance')"
export const ociAuth = (env: Env) => ['--auth', 'security_token', '--profile', OCI_PROFILE, '--region', value(env, 'NEXGILE_CONFORMANCE_OCI_REGION')]

/** One page of `oci search resource structured-search --output json`, and the next page's token. */
export function ociSearchItems(stdout: string): { items: Item[]; next?: string } {
  const out = parse<{ data?: { items?: Array<Record<string, unknown>> }; 'opc-next-page'?: string }>(stdout, {})
  const items = (out.data?.items ?? []).map((r) => {
    const tags = (r['freeform-tags'] ?? {}) as Record<string, string>
    const name = String(r['display-name'] ?? r.identifier ?? '')
    return {
      type: String(r['resource-type'] ?? '').toLowerCase(),
      id: String(r.identifier ?? ''),
      name,
      run: runOf(name),
      tagged: tags.nexgile_env === 'conformance',
      expires: parseExpiry(tags.nexgile_expires),
      state: String(r['lifecycle-state'] ?? '').toUpperCase(),
    }
  })
  return { items, next: out['opc-next-page'] }
}

/** `oci iam dynamic-group list --output json`: Search does not index dynamic groups, so they are listed apart. */
export function ociDynamicGroupItems(stdout: string): Item[] {
  return (parse<{ data?: Array<Record<string, unknown>> }>(stdout, {}).data ?? []).flatMap((g) => {
    const tags = (g['freeform-tags'] ?? {}) as Record<string, string>
    const name = String(g.name ?? '')
    const run = runOf(name)
    const tagged = tags.nexgile_env === 'conformance'
    if (!run && !tagged) return []
    return [{ type: OCI_DYNAMIC_GROUP, id: String(g.id ?? ''), name, run, tagged, expires: parseExpiry(tags.nexgile_expires), state: String(g['lifecycle-state'] ?? '').toUpperCase() }]
  })
}

// ---- what to do with each ----

const GONE: Record<Cloud, ReadonlySet<string>> = { gcp: new Set(['DESTROYED']), azure: new Set(), oci: new Set(['DELETED', 'TERMINATED']) }
const SCHEDULED: Record<Cloud, ReadonlySet<string>> = {
  gcp: new Set(['DESTROY_SCHEDULED', 'STOPPING']),
  azure: new Set(['DELETING']),
  oci: new Set(['PENDING_DELETION', 'SCHEDULING_DELETION', 'DELETING', 'TERMINATING']),
}
/** What a cloud keeps by design once its run is over: nothing to delete, and nothing left either. */
const KEPT: Record<Cloud, Readonly<Record<string, string>>> = {
  gcp: { 'cloudkms.googleapis.com/CryptoKey': 'GCP never deletes a key; its versions are destroyed' },
  azure: {},
  oci: { key: 'goes with its vault', vaultsecret: 'goes with its vault' },
}

export type Verdict = 'delete' | 'live' | 'scheduled' | 'kept' | 'no-expiry'
export interface Decision {
  item: Item
  verdict: Verdict
  reason: string
}

/**
 * What the clean-up does with each item at `now`. An item goes once its own nexgile:expires, or its run's, has passed;
 * an item that has neither goes when nothing tagged of its run is left (an orphan: the run is over, since no run is live
 * while the job looks); a tagged item without a readable expiry is left for a person.
 */
export function decide(cloud: Cloud, items: Item[], now: Date): Decision[] {
  const expiry = new Map<string, string>()
  const unreadable = new Set<string>()
  for (const i of items) {
    if (!i.run) continue
    if (i.expires) {
      const known = expiry.get(i.run)
      if (!known || i.expires > known) expiry.set(i.run, i.expires)
    } else if (i.tagged) unreadable.add(i.run)
  }
  const decisions: Decision[] = []
  for (const item of items) {
    const state = (item.state ?? '').toUpperCase()
    if (GONE[cloud].has(state)) continue
    const expires = item.expires ?? (item.run ? (expiry.get(item.run) ?? null) : null)
    if (cloud === 'gcp' && item.type.startsWith('cloudkms.') && expires && now.getTime() - Date.parse(expires) > KMS_WINDOW_MS) continue
    const at = (verdict: Verdict, reason: string) => decisions.push({ item, verdict, reason })
    const kept = KEPT[cloud][item.type]
    if (SCHEDULED[cloud].has(state)) at('scheduled', `${state.toLowerCase().replace(/_/g, ' ')}: the cloud removes it`)
    else if (expires && Date.parse(expires) > now.getTime()) at('live', `its run expires at ${expires}`)
    else if (expires) kept ? at('kept', kept) : at('delete', `its run expired at ${expires}`)
    else if (item.tagged || (item.run && unreadable.has(item.run))) at('no-expiry', 'tagged conformance without a readable nexgile:expires: a person deletes it once its run is over')
    else kept ? at('kept', kept) : at('delete', `nothing of conf${item.run} carries an expiry any more`)
  }
  return decisions
}

// ---- deleting ----

export type Command = string[] | { method: 'DELETE'; url: string }

const regionOrGlobal = (location?: string) => (!location || location === 'global' ? '--global' : `--region=${location}`)

const OCI_DELETE: Readonly<Record<string, (id: string) => string[]>> = {
  clusterscluster: (id) => ['oci', 'ce', 'cluster', 'delete', '--cluster-id', id, '--force', '--wait-for-state', 'SUCCEEDED', '--max-wait-seconds', '1800'],
  postgresqldbsystem: (id) => ['oci', 'psql', 'db-system', 'delete', '--db-system-id', id, '--force', '--wait-for-state', 'SUCCEEDED', '--max-wait-seconds', '1800'],
  bastion: (id) => ['oci', 'bastion', 'bastion', 'delete', '--bastion-id', id, '--force'],
  containerrepo: (id) => ['oci', 'artifacts', 'container', 'repository', 'delete', '--repository-id', id, '--force'],
  vsscontainerscantarget: (id) => ['oci', 'vulnerability-scanning', 'container', 'scan', 'target', 'delete', '--container-scan-target-id', id, '--force'],
  vsscontainerscanrecipe: (id) => ['oci', 'vulnerability-scanning', 'container', 'scan', 'recipe', 'delete', '--container-scan-recipe-id', id, '--force'],
  budget: (id) => ['oci', 'budgets', 'budget', 'budget', 'delete', '--budget-id', id, '--force'],
  policy: (id) => ['oci', 'iam', 'policy', 'delete', '--policy-id', id, '--force'],
  dynamicgroup: (id) => ['oci', 'iam', 'dynamic-group', 'delete', '--dynamic-group-id', id, '--force'],
  networksecuritygroup: (id) => ['oci', 'network', 'nsg', 'delete', '--nsg-id', id, '--force'],
  subnet: (id) => ['oci', 'network', 'subnet', 'delete', '--subnet-id', id, '--force'],
  routetable: (id) => ['oci', 'network', 'route-table', 'delete', '--rt-id', id, '--force'],
  securitylist: (id) => ['oci', 'network', 'security-list', 'delete', '--security-list-id', id, '--force'],
  natgateway: (id) => ['oci', 'network', 'nat-gateway', 'delete', '--nat-gateway-id', id, '--force'],
  internetgateway: (id) => ['oci', 'network', 'internet-gateway', 'delete', '--ig-id', id, '--force'],
  servicegateway: (id) => ['oci', 'network', 'service-gateway', 'delete', '--service-gateway-id', id, '--force'],
  publicip: (id) => ['oci', 'network', 'public-ip', 'delete', '--public-ip-id', id, '--force'],
  vcn: (id) => ['oci', 'network', 'vcn', 'delete', '--vcn-id', id, '--force'],
}

/** The order each cloud deletes in: what uses a resource goes before it. Unknown types go last. */
export const ORDER: Record<Cloud, readonly string[]> = {
  gcp: [GCP_BUDGET, ...GCP_ASSET_TYPES],
  azure: [AZURE_BUDGET, AZURE_GROUP],
  oci: ['clusterscluster', 'postgresqldbsystem', 'bastion', 'containerrepo', 'vsscontainerscantarget', 'vsscontainerscanrecipe', 'budget', 'policy', 'dynamicgroup', 'vault', 'networksecuritygroup', 'subnet', 'routetable', 'securitylist', 'natgateway', 'internetgateway', 'servicegateway', 'publicip', 'vcn'],
}
const rank = (cloud: Cloud, type: string) => {
  const i = ORDER[cloud].indexOf(type)
  return i < 0 ? ORDER[cloud].length : i
}

/** OCI deletes a vault no sooner than seven days on: a run's vault is scheduled for seven days and an hour. */
export function vaultDeletionTime(now: Date): string {
  return new Date(Math.floor(now.getTime() / 1000) * 1000 + (7 * 24 + 1) * 3600 * 1000).toISOString().replace('.000Z', 'Z')
}

/** The command that deletes an item, once the lookups some types need are done (records, peerings, locks, routes). */
export function deleteCommand(cloud: Cloud, item: Item, env: Env, now: Date): Command | null {
  const { id, location } = item
  if (cloud === 'azure') {
    if (item.type === AZURE_GROUP) return ['az', 'group', 'delete', '--name', id, '--yes']
    if (item.type === AZURE_BUDGET) return ['az', 'rest', '--method', 'delete', '--url', azureBudgetUrl(env, id)]
    return null
  }
  if (cloud === 'oci') {
    if (item.type === 'vault') return ['oci', 'kms', 'management', 'vault', 'schedule-deletion', '--vault-id', id, '--time-of-deletion', vaultDeletionTime(now), ...ociAuth(env)]
    const command = OCI_DELETE[item.type]
    return command ? [...command(id), ...ociAuth(env)] : null
  }
  switch (item.type) {
    case GCP_BUDGET:
      return ['gcloud', 'billing', 'budgets', 'delete', id, '--quiet']
    case 'container.googleapis.com/Cluster':
      return ['gcloud', 'container', 'clusters', 'delete', id, `--location=${location}`, '--quiet']
    case 'sqladmin.googleapis.com/Instance':
      return ['gcloud', 'sql', 'instances', 'delete', id, '--quiet']
    case 'compute.googleapis.com/ForwardingRule':
      return ['gcloud', 'compute', 'forwarding-rules', 'delete', id, regionOrGlobal(location), '--quiet']
    case 'dns.googleapis.com/ManagedZone':
      return ['gcloud', 'dns', 'managed-zones', 'delete', id, '--quiet']
    case 'artifactregistry.googleapis.com/Repository':
      return ['gcloud', 'artifacts', 'repositories', 'delete', id, `--location=${location}`, '--quiet']
    case 'secretmanager.googleapis.com/Secret':
      return ['gcloud', 'secrets', 'delete', id, '--quiet']
    case 'storage.googleapis.com/Bucket':
      return ['gcloud', 'storage', 'rm', '--recursive', '--all-versions', `gs://${id}`]
    case 'monitoring.googleapis.com/NotificationChannel':
      return { method: 'DELETE', url: `https://monitoring.googleapis.com/v3/${id}?force=true` }
    case 'compute.googleapis.com/Router':
      return ['gcloud', 'compute', 'routers', 'delete', id, `--region=${location}`, '--quiet']
    case 'compute.googleapis.com/Firewall':
      return ['gcloud', 'compute', 'firewall-rules', 'delete', id, '--quiet']
    case 'compute.googleapis.com/Address':
      return ['gcloud', 'compute', 'addresses', 'delete', id, regionOrGlobal(location), '--quiet']
    case 'compute.googleapis.com/Subnetwork':
      return ['gcloud', 'compute', 'networks', 'subnets', 'delete', id, `--region=${location}`, '--quiet']
    case 'iam.googleapis.com/ServiceAccount':
      return ['gcloud', 'iam', 'service-accounts', 'delete', id, '--quiet']
    case 'compute.googleapis.com/Network':
      return ['gcloud', 'compute', 'networks', 'delete', id, '--quiet']
    case 'cloudkms.googleapis.com/CryptoKeyVersion':
      return ['gcloud', 'kms', 'keys', 'versions', 'destroy', id, '--quiet']
  }
  return null
}

export interface Outcome {
  ok: boolean
  detail: string
}

/** What GCP and Azure answer for something already gone (OCI's NotAuthorizedOrNotFound could be either, so not there). */
const ALREADY_GONE: Record<Cloud, RegExp | null> = {
  gcp: /was not found|NOT_FOUND|\b404\b/,
  azure: /ResourceGroupNotFound|could not be found|\(NotFound\)|Not Found/,
  oci: null,
}

async function deleteItem(cloud: Cloud, item: Item, deps: Deps, token: () => string): Promise<Outcome> {
  const env = deps.env
  const run = (argv: string[]) => deps.run(argv[0] === 'oci' && !argv.includes('--profile') ? [...argv, ...ociAuth(env)] : argv)
  const failed = (r: { stderr: string }, what: string): Outcome => ({ ok: false, detail: `${what}: ${lastLine(r.stderr) || 'no message'}` })

  // The lookups some types need before they can go.
  if (item.type === 'dns.googleapis.com/ManagedZone') {
    const r = run(['gcloud', 'dns', 'record-sets', 'list', `--zone=${item.id}`, '--format=json'])
    if (r.status !== 0) return failed(r, 'listing its records')
    for (const record of parse<Array<{ name: string; type: string }>>(r.stdout, [])) {
      if (record.type === 'NS' || record.type === 'SOA') continue
      const d = run(['gcloud', 'dns', 'record-sets', 'delete', record.name, `--type=${record.type}`, `--zone=${item.id}`, '--quiet'])
      if (d.status !== 0) return failed(d, `deleting its ${record.type} record ${record.name}`)
    }
  } else if (item.type === 'compute.googleapis.com/Network') {
    // The peering Cloud SQL's private services access left blocks the network.
    const r = run(['gcloud', 'compute', 'networks', 'peerings', 'list', `--network=${item.id}`, '--format=json'])
    if (r.status !== 0) return failed(r, 'listing its peerings')
    for (const network of parse<Array<{ peerings?: Array<{ name: string }> }>>(r.stdout, [])) {
      for (const peering of network.peerings ?? []) {
        const d = run(['gcloud', 'compute', 'networks', 'peerings', 'delete', peering.name, `--network=${item.id}`, '--quiet'])
        if (d.status !== 0) return failed(d, `deleting its peering ${peering.name}`)
      }
    }
  } else if (item.type === 'cloudkms.googleapis.com/CryptoKeyVersion') {
    const r = run(['gcloud', 'kms', 'keys', 'versions', 'describe', item.id, '--format=json'])
    if (r.status !== 0) return failed(r, 'reading its state')
    const state = parse<{ state?: string }>(r.stdout, {}).state ?? ''
    if (state !== 'ENABLED' && state !== 'DISABLED') return { ok: true, detail: `already ${state.toLowerCase().replace(/_/g, ' ') || 'inactive'}` }
  } else if (item.type === AZURE_GROUP) {
    const r = run(['az', 'lock', 'list', '--resource-group', item.id, '--output', 'json'])
    if (r.status !== 0) return failed(r, 'listing its locks')
    const locks = parse<Array<{ id: string }>>(r.stdout, []).map((l) => l.id)
    if (locks.length) {
      const d = run(['az', 'lock', 'delete', '--ids', ...locks])
      if (d.status !== 0) return failed(d, 'deleting its locks')
    }
  } else if (cloud === 'oci' && item.type === 'routetable') {
    // A gateway cannot go while a route points at it.
    const u = run(['oci', 'network', 'route-table', 'update', '--rt-id', item.id, '--route-rules', '[]', '--force'])
    if (u.status !== 0) return failed(u, 'emptying its rules')
  }

  const command = deleteCommand(cloud, item, env, deps.now())
  if (!command) return { ok: false, detail: `no delete command for ${item.type}: a person deletes it` }
  if (!Array.isArray(command)) {
    const response = await deps.fetch(command.url, { method: command.method, headers: { Authorization: `Bearer ${token()}` } })
    if (response.ok) return { ok: true, detail: 'deleted' }
    return response.status === 404 ? { ok: true, detail: 'already gone' } : { ok: false, detail: `${command.method} answered ${response.status}` }
  }
  const r = run(command)
  if (r.status === 0) {
    if (item.type === 'vault') return { ok: true, detail: `scheduled for deletion at ${vaultDeletionTime(deps.now())}` }
    if (item.type === 'cloudkms.googleapis.com/CryptoKeyVersion') return { ok: true, detail: 'scheduled for destruction' }
    return { ok: true, detail: 'deleted' }
  }
  if (ALREADY_GONE[cloud]?.test(r.stderr)) return { ok: true, detail: 'already gone' }
  return failed(r, 'delete failed')
}

/**
 * Deletes in passes, a minute apart: whatever failed because something still used it is tried again once the user has
 * gone. On OCI a VCN takes its default route table and security list with it.
 */
export async function deleteInPasses(cloud: Cloud, items: Item[], deps: Deps, token: () => string): Promise<Map<Item, Outcome>> {
  const outcomes = new Map<Item, Outcome>()
  const vcnGone = new Set<string>()
  const withVcn = (i: Item) => cloud === 'oci' && (i.type === 'routetable' || i.type === 'securitylist') && i.run !== null && vcnGone.has(i.run)
  let pending = [...items].sort((a, b) => rank(cloud, a.type) - rank(cloud, b.type))
  for (let pass = 1; pending.length; pass++) {
    const failed: Item[] = []
    for (const item of pending) {
      if (withVcn(item)) {
        outcomes.set(item, { ok: true, detail: 'deleted with its VCN' })
        continue
      }
      const outcome = await deleteItem(cloud, item, deps, token)
      outcomes.set(item, outcome)
      if (outcome.ok && item.type === 'vcn' && item.run) vcnGone.add(item.run)
      if (!outcome.ok) failed.push(item)
    }
    pending = failed.filter((i) => {
      if (!withVcn(i)) return true
      outcomes.set(i, { ok: true, detail: 'deleted with its VCN' })
      return false
    })
    if (!pending.length || pass === PASSES) break
    await deps.sleep(60_000)
  }
  return outcomes
}

// ---- the listing ----

function must(deps: Deps, argv: string[]): string {
  const r = deps.run(argv)
  if (r.status !== 0) throw new Error(`${argv.slice(0, 4).join(' ')} failed: ${lastLine(r.stderr) || 'no message'}`)
  return r.stdout
}

/** Everything of the runs the cloud lists: tagged, or named nexgile-conf<run>. */
export async function list(cloud: Cloud, deps: Deps): Promise<Item[]> {
  const env = deps.env
  if (cloud === 'gcp') {
    const project = value(env, 'NEXGILE_CONFORMANCE_GCP_PROJECT')
    const assets = gcpItems(must(deps, ['gcloud', 'asset', 'search-all-resources', `--scope=projects/${project}`, `--asset-types=${GCP_ASSET_TYPES.join(',')}`, '--format=json']))
    const account = gcpBillingAccount(must(deps, ['gcloud', 'billing', 'projects', 'describe', project, '--format=json']))
    const budgets = account ? gcpBudgetItems(must(deps, ['gcloud', 'billing', 'budgets', 'list', `--billing-account=${account}`, '--format=json'])) : []
    return [...budgets, ...assets]
  }
  if (cloud === 'azure') {
    const budgets = azureBudgetItems(must(deps, ['az', 'rest', '--method', 'get', '--url', azureBudgetsUrl(env)]))
    return [...budgets, ...azureGroupItems(must(deps, ['az', 'group', 'list', '--tag', 'nexgile:env=conformance', '--output', 'json']))]
  }
  const items: Item[] = []
  let page: string | undefined
  do {
    const out = ociSearchItems(
      must(deps, ['oci', 'search', 'resource', 'structured-search', '--query-text', OCI_SEARCH_QUERY, '--limit', '1000', ...(page ? ['--page', page] : []), ...ociAuth(env), '--output', 'json']),
    )
    items.push(...out.items)
    page = out.next
  } while (page)
  const groups = must(deps, ['oci', 'iam', 'dynamic-group', 'list', '--compartment-id', value(env, 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID'), '--all', ...ociAuth(env), '--output', 'json'])
  return [...items, ...ociDynamicGroupItems(groups)]
}

// ---- the report ----

function result(decision: Decision, outcome: Outcome | undefined, dryRun: boolean): { text: string; failed: boolean } {
  switch (decision.verdict) {
    case 'delete':
      if (dryRun) return { text: 'would delete', failed: false }
      if (!outcome) return { text: 'not tried', failed: true }
      return outcome.ok ? { text: outcome.detail, failed: false } : { text: `**failed**: ${outcome.detail}`, failed: true }
    case 'live':
      return { text: 'left until it expires', failed: false }
    case 'scheduled':
      return { text: 'scheduled by the cloud', failed: false }
    case 'kept':
      return { text: 'kept by the cloud', failed: false }
    case 'no-expiry':
      return { text: '**needs a person**', failed: !dryRun }
  }
}

function cleanUpReport(cloud: Cloud, deps: Deps, decisions: Decision[], outcomes: Map<Item, Outcome>, dryRun: boolean): number {
  const rows = decisions.map((d) => ({ d, r: result(d, outcomes.get(d.item), dryRun) }))
  const count = (v: Verdict) => decisions.filter((d) => d.verdict === v).length
  const failed = rows.filter((x) => x.r.failed).length
  const head = `### Conformance clean-up on ${cloud}${dryRun ? ' (dry run: nothing deleted)' : ''}`
  const totals = `${count('delete')} to delete${dryRun ? '' : ` (${failed} failed)`}, ${count('live')} not expired, ${count('scheduled')} scheduled by the cloud, ${count('kept')} kept by the cloud, ${count('no-expiry')} without an expiry`
  const table = rows.length
    ? ['| Resource | Type | Run | Result | Why |', '|---|---|---|---|---|', ...rows.map(({ d, r }) => `| ${d.item.name} | ${d.item.type} | ${d.item.run ? `conf${d.item.run}` : ''} | ${r.text} | ${d.reason} |`)]
    : ['Nothing of a conformance run is left.']
  const text = [head, '', totals, '', ...table, ''].join('\n')
  const dir = join(workDir(deps.env), 'reports', cloud)
  write(join(dir, 'clean-up.md'), text, 0o644)
  const json = rows.map(({ d, r }) => ({ type: d.item.type, name: d.item.name, run: d.item.run, verdict: d.verdict, reason: d.reason, result: r.text }))
  write(join(dir, 'clean-up.json'), `${JSON.stringify({ cloud, dryRun, at: deps.now().toISOString(), items: json }, null, 2)}\n`, 0o644)
  if (deps.env.GITHUB_STEP_SUMMARY) appendFileSync(deps.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  deps.print(totals)
  for (const { d, r } of rows) deps.print(`${r.text}: ${d.item.type} ${d.item.name}${d.item.run ? ` (conf${d.item.run})` : ''}: ${d.reason}`)
  return failed ? 1 : 0
}

/** A GCP access token for the REST calls gcloud has no command for, masked before anything prints it. */
function gcpToken(deps: Deps): () => string {
  let token = ''
  return () => {
    if (!token) {
      token = must(deps, ['gcloud', 'auth', 'print-access-token']).trim()
      mask(deps, token)
    }
    return token
  }
}

export async function cleanUp(cloud: Cloud, deps: Deps, dryRun: boolean): Promise<number> {
  const items = await list(cloud, deps)
  const decisions = decide(cloud, items, deps.now())
  const doomed = decisions.filter((d) => d.verdict === 'delete').map((d) => d.item)
  const outcomes = dryRun ? new Map<Item, Outcome>() : await deleteInPasses(cloud, doomed, deps, gcpToken(deps))
  return cleanUpReport(cloud, deps, decisions, outcomes, dryRun)
}

// ---- the account's budget ----

const recipients = (env: Env) =>
  value(env, 'NEXGILE_CONFORMANCE_ALERT_EMAILS')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
const budgetUsd = (env: Env) => Number(value(env, 'NEXGILE_CONFORMANCE_BUDGET_USD'))
const sameSet = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')
const alertName = (a: { kind: string; percent: number }) => `${a.kind}-${a.percent}`

/** The first of this month, which a new Azure budget starts on. */
export const monthStart = (now: Date) => `${now.toISOString().slice(0, 7)}-01T00:00:00Z`

export function gcpBudgetBody(projectNumber: string, usd: number, channels: string[]) {
  return {
    displayName: ACCOUNT_BUDGET,
    budgetFilter: { projects: [`projects/${projectNumber}`], calendarPeriod: 'MONTH' },
    amount: { specifiedAmount: { currencyCode: 'USD', units: String(usd) } },
    thresholdRules: ALERTS.map((a) => ({ thresholdPercent: a.percent / 100, spendBasis: a.kind === 'actual' ? 'CURRENT_SPEND' : 'FORECASTED_SPEND' })),
    // The billing account's administrators are told as well: this budget covers the whole account.
    notificationsRule: { monitoringNotificationChannels: channels, disableDefaultIamRecipients: false },
  }
}

export function azureBudgetBody(usd: number, emails: string[], timePeriod: { startDate: string; endDate?: string }, eTag?: string) {
  return {
    ...(eTag ? { eTag } : {}),
    properties: {
      category: 'Cost',
      amount: usd,
      timeGrain: 'Monthly',
      timePeriod,
      notifications: Object.fromEntries(
        ALERTS.map((a) => [
          alertName(a),
          { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: a.percent, thresholdType: a.kind === 'actual' ? 'Actual' : 'Forecasted', contactEmails: emails },
        ]),
      ),
    },
  }
}

interface AzureNotification {
  enabled?: boolean
  operator?: string
  threshold?: number
  thresholdType?: string
  contactEmails?: string[]
}

/** The existing Azure budget already says what the variables say. */
export function azureBudgetCurrent(existing: { properties?: { amount?: number; notifications?: Record<string, AzureNotification> } }, usd: number, emails: string[]): boolean {
  const notifications = existing.properties?.notifications ?? {}
  if (existing.properties?.amount !== usd || Object.keys(notifications).length !== ALERTS.length) return false
  return ALERTS.every((a) => {
    const n = notifications[alertName(a)]
    return !!n && n.enabled !== false && n.threshold === a.percent && n.thresholdType === (a.kind === 'actual' ? 'Actual' : 'Forecasted') && sameSet(n.contactEmails, emails)
  })
}

async function gcpAccountBudget(deps: Deps): Promise<string[]> {
  const env = deps.env
  const project = value(env, 'NEXGILE_CONFORMANCE_GCP_PROJECT')
  const emails = recipients(env)
  if (emails.length > 5) throw new Error('NEXGILE_CONFORMANCE_ALERT_EMAILS lists more than five addresses: a GCP budget notifies at most five channels')
  const number = String(parse<{ projectNumber?: string }>(must(deps, ['gcloud', 'projects', 'describe', project, '--format=json']), {}).projectNumber ?? '')
  const account = gcpBillingAccount(must(deps, ['gcloud', 'billing', 'projects', 'describe', project, '--format=json']))
  if (!number || !account) throw new Error(`the project ${project} has no project number or no billing account`)
  const token = gcpToken(deps)
  const api = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
    const response = await deps.fetch(url, { ...init, headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' } })
    if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${url.split('?')[0]} answered ${response.status}`)
    return (await response.json()) as T
  }
  const done: string[] = []

  const channelsUrl = `https://monitoring.googleapis.com/v3/projects/${project}/notificationChannels`
  type Channel = { name: string; displayName?: string; type?: string; labels?: Record<string, string> }
  const existing = (await api<{ notificationChannels?: Channel[] }>(`${channelsUrl}?pageSize=1000`)).notificationChannels ?? []
  const channels: string[] = []
  for (const email of emails) {
    const displayName = `${ACCOUNT_BUDGET}: ${email}`
    const found = existing.find((c) => c.type === 'email' && c.displayName === displayName && c.labels?.email_address === email)
    if (found) {
      channels.push(found.name)
      continue
    }
    const created = await api<Channel>(channelsUrl, { method: 'POST', body: JSON.stringify({ type: 'email', displayName, labels: { email_address: email } }) })
    channels.push(created.name)
    done.push(`created the email channel ${displayName}`)
  }

  const budgetsUrl = `https://billingbudgets.googleapis.com/v1/billingAccounts/${account}/budgets`
  type Budget = { name: string; displayName?: string; amount?: { specifiedAmount?: { units?: string } }; notificationsRule?: { monitoringNotificationChannels?: string[] } }
  const budgets: Budget[] = []
  let page = ''
  do {
    const out = await api<{ budgets?: Budget[]; nextPageToken?: string }>(`${budgetsUrl}?pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`)
    budgets.push(...(out.budgets ?? []))
    page = out.nextPageToken ?? ''
  } while (page)
  const body = gcpBudgetBody(number, budgetUsd(env), channels)
  const budget = budgets.find((b) => b.displayName === ACCOUNT_BUDGET)
  if (!budget) {
    await api(budgetsUrl, { method: 'POST', body: JSON.stringify(body) })
    done.push(`created the budget ${ACCOUNT_BUDGET} (USD ${budgetUsd(env)} a month)`)
  } else if (budget.amount?.specifiedAmount?.units !== String(budgetUsd(env)) || !sameSet(budget.notificationsRule?.monitoringNotificationChannels, channels)) {
    await api(`https://billingbudgets.googleapis.com/v1/${budget.name}?updateMask=amount,thresholdRules,notificationsRule`, { method: 'PATCH', body: JSON.stringify(body) })
    done.push(`updated the budget ${ACCOUNT_BUDGET} (USD ${budgetUsd(env)} a month)`)
  }
  return done
}

async function azureAccountBudget(deps: Deps): Promise<string[]> {
  const env = deps.env
  const url = azureBudgetUrl(env, ACCOUNT_BUDGET)
  const got = deps.run(['az', 'rest', '--method', 'get', '--url', url])
  if (got.status !== 0 && !/Not Found|NotFound|\b404\b/.test(got.stderr)) throw new Error(`az rest --method get failed: ${lastLine(got.stderr)}`)
  const existing = got.status === 0 ? parse<{ eTag?: string; properties?: { amount?: number; timePeriod?: { startDate: string; endDate?: string }; notifications?: Record<string, AzureNotification> } }>(got.stdout, {}) : null
  const usd = budgetUsd(env)
  const emails = recipients(env)
  if (existing && azureBudgetCurrent(existing, usd, emails)) return []
  const body = azureBudgetBody(usd, emails, existing?.properties?.timePeriod ?? { startDate: monthStart(deps.now()) }, existing?.eTag)
  must(deps, ['az', 'rest', '--method', 'put', '--url', url, '--body', JSON.stringify(body)])
  return [`${existing ? 'updated' : 'created'} the budget ${ACCOUNT_BUDGET} (USD ${usd} a month)`]
}

async function ociAccountBudget(deps: Deps): Promise<string[]> {
  const env = deps.env
  const auth = ociAuth(env)
  const usd = budgetUsd(env)
  const emails = recipients(env).join(',')
  const done: string[] = []
  const listed = parse<{ data?: Array<{ id: string; amount?: number; 'lifecycle-state'?: string }> }>(
    must(deps, ['oci', 'budgets', 'budget', 'budget', 'list', '--compartment-id', value(env, 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID'), '--display-name', ACCOUNT_BUDGET, '--target-type', 'COMPARTMENT', '--all', ...auth, '--output', 'json']),
    {},
  ).data ?? []
  let budget = listed.find((b) => (b['lifecycle-state'] ?? 'ACTIVE') === 'ACTIVE')
  if (!budget) {
    const created = parse<{ data?: { id: string } }>(
      must(deps, [
        'oci', 'budgets', 'budget', 'budget', 'create', '--compartment-id', value(env, 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID'),
        '--amount', String(usd), '--reset-period', 'MONTHLY', '--target-type', 'COMPARTMENT',
        '--targets', JSON.stringify([value(env, 'NEXGILE_CONFORMANCE_OCI_COMPARTMENT_ID')]),
        '--display-name', ACCOUNT_BUDGET, '--description', "nexgile conformance: the conformance compartment's monthly spend, whatever the runs leave",
        ...auth, '--output', 'json',
      ]),
      {},
    )
    if (!created.data?.id) throw new Error('oci budgets budget budget create answered without an id')
    budget = { id: created.data.id, amount: usd }
    done.push(`created the budget ${ACCOUNT_BUDGET} (USD ${usd} a month)`)
  } else if (Number(budget.amount) !== usd) {
    must(deps, ['oci', 'budgets', 'budget', 'budget', 'update', '--budget-id', budget.id, '--amount', String(usd), '--force', ...auth, '--output', 'json'])
    done.push(`updated the budget ${ACCOUNT_BUDGET} to USD ${usd} a month`)
  }
  const rules = parse<{ data?: Array<{ id: string; 'display-name'?: string; recipients?: string }> }>(
    must(deps, ['oci', 'budgets', 'budget', 'alert-rule', 'list', '--budget-id', budget.id, '--all', ...auth, '--output', 'json']),
    {},
  ).data ?? []
  for (const a of ALERTS) {
    const name = `${ACCOUNT_BUDGET}-${alertName(a)}`
    const rule = rules.find((r) => r['display-name'] === name)
    if (!rule) {
      must(deps, [
        'oci', 'budgets', 'budget', 'alert-rule', 'create', '--budget-id', budget.id, '--type', a.kind === 'actual' ? 'ACTUAL' : 'FORECAST',
        '--threshold', String(a.percent), '--threshold-type', 'PERCENTAGE', '--recipients', emails, '--display-name', name,
        '--message', `nexgile conformance: ${a.kind} spend reached ${a.percent}% of the account's monthly budget.`, ...auth, '--output', 'json',
      ])
      done.push(`created the alert ${name}`)
    } else if (!sameSet((rule.recipients ?? '').split(',').map((e) => e.trim()).filter(Boolean), recipients(env))) {
      must(deps, ['oci', 'budgets', 'budget', 'alert-rule', 'update', '--budget-id', budget.id, '--alert-rule-id', rule.id, '--recipients', emails, '--force', ...auth, '--output', 'json'])
      done.push(`updated the recipients of ${name}`)
    }
  }
  return done
}

export async function accountBudget(cloud: Cloud, deps: Deps): Promise<number> {
  const done = cloud === 'gcp' ? await gcpAccountBudget(deps) : cloud === 'azure' ? await azureAccountBudget(deps) : await ociAccountBudget(deps)
  const text = done.length ? done.map((d) => `- ${d}`).join('\n') : `- ${ACCOUNT_BUDGET} already says what the variables say`
  if (deps.env.GITHUB_STEP_SUMMARY) appendFileSync(deps.env.GITHUB_STEP_SUMMARY, `### The account's budget on ${cloud}\n\n${text}\n\n`)
  deps.print(text)
  return 0
}

/**
 * A cloud with no account yet: the step says so in the job's summary and, for the clean-up, in the report the job
 * attaches, then passes. It runs, calls and changes nothing.
 */
function skipped(cloud: Cloud, command: string, deps: Deps, dryRun: boolean): number {
  const text = noAccountText(cloud)
  const head = command === 'clean-up' ? `### Conformance clean-up on ${cloud}` : `### The account's budget on ${cloud}`
  if (command === 'clean-up') {
    const dir = join(workDir(deps.env), 'reports', cloud)
    write(join(dir, 'clean-up.md'), `${head}\n\n${text}.\n`, 0o644)
    write(join(dir, 'clean-up.json'), `${JSON.stringify({ cloud, dryRun, at: deps.now().toISOString(), skipped: 'no-account', items: [] }, null, 2)}\n`, 0o644)
  }
  if (deps.env.GITHUB_STEP_SUMMARY) appendFileSync(deps.env.GITHUB_STEP_SUMMARY, `${head}\n\n${text}.\n\n`)
  deps.print(text)
  return 0
}

export async function main(argv: string[], deps: Deps = defaultDeps): Promise<number> {
  const [command, cloud, ...rest] = argv
  if (!command || !cloud || !isCloud(cloud) || !['clean-up', 'account-budget'].includes(command)) {
    deps.print('usage: conformance-clean-up.ts clean-up <gcp|azure|oci> [--dry-run] | account-budget <gcp|azure|oci>')
    return 2
  }
  // No account on this cloud yet (the login skipped it too): nothing a run could have left, and no budget to keep.
  if (noAccount(cloud, deps.env, { secrets: false })) return skipped(cloud, command, deps, rest.includes('--dry-run'))
  const problems = checkVariables(cloud, deps.env, { secrets: false })
  if (problems.length) {
    for (const p of problems) deps.print(`::error title=Conformance variables::${p} (docs/cloud/infrastructure.md, "Conformance runs")`)
    return 1
  }
  try {
    return command === 'clean-up' ? await cleanUp(cloud, deps, rest.includes('--dry-run')) : await accountBudget(cloud, deps)
  } catch (error) {
    deps.print(`::error title=Conformance ${command}::${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
