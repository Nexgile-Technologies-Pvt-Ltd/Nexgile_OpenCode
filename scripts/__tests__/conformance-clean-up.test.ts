/**
 * OPS-17 step 4: the clean-up job (.github/workflows/cloud-conformance-clean-up.yml) and the account budgets, run by
 * scripts/ci/conformance-clean-up.ts with fakes for the clouds' CLIs and APIs.
 *
 * The listings in fixtures/conformance-clean-up/ are written by hand in the JSON each CLI prints (gcloud asset
 * search-all-resources, gcloud billing budgets list, az group list, the Consumption API's budget list, oci search
 * resource structured-search in two pages, oci iam dynamic-group list): there is no conformance account yet to record
 * them from (#378). They hold, at 2026-12-05T10:00:00Z:
 * - conf ab12cd, expired the day before: a run whose job died before its destroy, all of it still there;
 * - conf zz99yy, which expires tomorrow;
 * - on GCP conf old001's key, expired a month ago, conf or9han's network and subnet with nothing tagged left (an
 *   orphan), and conf noexp's bucket, tagged without an expiry; on Azure conf de1e7e's group already being deleted
 *   and conf gone01's budget, whose group is gone; on OCI conf de1e7e's terminated subnet and its vault pending
 *   deletion;
 * - what is not a run's: the account's own budget, the workflow's service account, the default network, a dynamic
 *   group of someone else's.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { CLOUDS, type Deps, type Env, variablesOf } from '../ci/cloud-conformance.ts'
import { checkWorkflow, loadWorkflows } from '../ci/workflow-rules.ts'
import {
  ACCOUNT_BUDGET,
  ALERTS,
  AZURE_BUDGET,
  AZURE_GROUP,
  GCP_ASSET_TYPES,
  GCP_BUDGET,
  ORDER,
  azureBudgetBody,
  azureBudgetCurrent,
  azureBudgetItems,
  azureBudgetUrl,
  azureGroupItems,
  decide,
  deleteCommand,
  gcpBudgetBody,
  gcpBudgetItems,
  gcpItems,
  main,
  monthStart,
  ociDynamicGroupItems,
  ociSearchItems,
  parseExpiry,
  runOf,
  vaultDeletionTime,
} from '../ci/conformance-clean-up.ts'

const ROOT = resolve(import.meta.dir, '../..')
const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', 'conformance-clean-up', name), 'utf8')
const NOW = new Date('2026-12-05T10:00:00Z')

const GOOD: Env = {
  NEXGILE_CONFORMANCE_BUDGET_USD: '300',
  NEXGILE_CONFORMANCE_ALERT_EMAILS: 'ops@example.invalid,oncall@example.invalid',
  NEXGILE_CONFORMANCE_GCP_PROJECT: 'nexgile-conformance',
  NEXGILE_CONFORMANCE_GCP_WORKLOAD_PROVIDER: 'projects/123456789012/locations/global/workloadIdentityPools/github/providers/nexgile-opencode',
  NEXGILE_CONFORMANCE_GCP_SERVICE_ACCOUNT: 'conformance@nexgile-conformance.iam.gserviceaccount.com',
  NEXGILE_CONFORMANCE_AZURE_TENANT_ID: '11111111-1111-1111-1111-111111111111',
  NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID: '22222222-2222-2222-2222-222222222222',
  NEXGILE_CONFORMANCE_AZURE_CLIENT_ID: '33333333-3333-3333-3333-333333333333',
  NEXGILE_CONFORMANCE_AZURE_ADMIN_OBJECT_ID: '44444444-4444-4444-4444-444444444444',
  NEXGILE_CONFORMANCE_OCI_TENANCY_ID: 'ocid1.tenancy.oc1..aaaaaaaatenancy',
  NEXGILE_CONFORMANCE_OCI_COMPARTMENT_ID: 'ocid1.compartment.oc1..aaaaaaaaconformance',
  NEXGILE_CONFORMANCE_OCI_REGION: 'us-ashburn-1',
  NEXGILE_CONFORMANCE_OCI_DOMAIN_URL: 'https://idcs-0123456789abcdef.identity.oraclecloud.com:443',
  NEXGILE_CONFORMANCE_OCI_CLIENT_ID: '0123456789abcdef0123456789abcdef',
  NEXGILE_CONFORMANCE_OCI_ADMIN_GROUP_ID: 'ocid1.group.oc1..aaaaaaaaconformance',
}

const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

type Run = (argv: string[]) => { status: number; stdout: string; stderr: string } | undefined
interface Fake {
  deps: Deps
  ran: string[][]
  fetched: Array<{ url: string; method: string; body?: unknown; auth?: string }>
  printed: string[]
  slept: number
  dir: string
}
/** A fake machine: `run` answers the commands it knows (undefined: success, no output); `respond` answers fetches. */
function fake(run: Run, respond: (url: string, method: string) => Response = () => new Response('{}')): Fake {
  const dir = mkdtempSync(join(tmpdir(), 'clean-up-'))
  dirs.push(dir)
  const f: Fake = { deps: undefined as unknown as Deps, ran: [], fetched: [], printed: [], slept: 0, dir }
  f.deps = {
    env: { ...GOOD, RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: join(dir, 'summary.md') },
    now: () => NOW,
    fetch: (async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      f.fetched.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : undefined, auth: (init.headers as Record<string, string>)?.Authorization })
      return respond(url, method)
    }) as unknown as typeof fetch,
    run: (argv) => {
      f.ran.push(argv)
      return run(argv) ?? { status: 0, stdout: '', stderr: '' }
    },
    sleep: async (ms) => {
      f.slept += ms
    },
    home: dir,
    print: (line) => f.printed.push(line),
  }
  return f
}
const ok = (stdout: unknown) => ({ status: 0, stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout), stderr: '' })
const err = (stderr: string) => ({ status: 1, stdout: '', stderr })
const has = (argv: string[], ...words: string[]) => words.every((w) => argv.includes(w))
const report = (f: Fake, cloud: string) => JSON.parse(readFileSync(join(f.dir, 'conformance', 'reports', cloud, 'clean-up.json'), 'utf8')) as {
  dryRun: boolean
  items: Array<{ type: string; name: string; run: string | null; verdict: string; result: string; reason: string }>
}
const indexOf = (f: Fake, ...words: string[]) => f.ran.findIndex((argv) => has(argv, ...words))

describe('names and expiries', () => {
  test('the run is read from any name that holds nexgile-conf<run>, and from nothing else', () => {
    expect(runOf('nexgile-confab12cd')).toBe('ab12cd')
    expect(runOf('//compute.googleapis.com/projects/p/regions/r/subnetworks/nexgile-confab12cd-private-us-central1-a')).toBe('ab12cd')
    expect(runOf('nexgileconfab12cd')).toBe('ab12cd')
    expect(runOf('gke-nexgile-confab12cd-3f9a2b1c-all')).toBe('ab12cd')
    expect(runOf('nexgile confab12cd budget: ops@example.invalid')).toBe('ab12cd')
    expect(runOf('Default Security List for nexgile-confab12cd')).toBe('ab12cd')
    expect(runOf('NEXGILE-CONFAB12CD')).toBe('ab12cd')
    expect(runOf(ACCOUNT_BUDGET)).toBeNull()
    expect(runOf(`${ACCOUNT_BUDGET}: ops@example.invalid`)).toBeNull()
    expect(runOf('nexgile-staging-postgres')).toBeNull()
    expect(runOf('nexgile-confab12cd7')).toBeNull()
    expect(runOf('xnexgile-confab12cd')).toBeNull()
  })

  test("nexgile:expires is read back from each cloud's form, and nothing else passes for one", () => {
    expect(parseExpiry('2026-12-04T09:00:00Z')).toBe('2026-12-04T09:00:00Z')
    expect(parseExpiry('2026-12-04t09_00_00z')).toBe('2026-12-04T09:00:00Z')
    for (const bad of ['', '2026-12-04', '2026-12-04 09:00', '2026-13-40T09:00:00Z', 'tomorrow', 42, undefined, null]) expect(parseExpiry(bad)).toBeNull()
  })
})

describe('the listings', () => {
  test("GCP: the runs' assets with what each delete takes, and nothing that is not a run's", () => {
    const items = gcpItems(fixture('gcp-assets.json'))
    expect(items.find((i) => i.name === 'default' || i.id.startsWith('conformance@'))).toBeUndefined()
    expect(items).toHaveLength(25)
    expect(items.find((i) => i.type === 'iam.googleapis.com/ServiceAccount')).toMatchObject({ id: 'nexgile-confab12cd-api-storage@nexgile-conformance.iam.gserviceaccount.com', run: 'ab12cd', tagged: false })
    expect(items.find((i) => i.type === 'cloudkms.googleapis.com/CryptoKeyVersion' && i.run === 'ab12cd' && i.state === 'ENABLED')!.id).toBe(
      'projects/nexgile-conformance/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/data/cryptoKeyVersions/1',
    )
    expect(items.find((i) => i.type === 'monitoring.googleapis.com/NotificationChannel')!.id).toBe('projects/123456789012/notificationChannels/5551234')
    expect(items.find((i) => i.type === 'container.googleapis.com/Cluster' && i.run === 'ab12cd')).toMatchObject({ id: 'nexgile-confab12cd', tagged: true, expires: '2026-12-04T09:00:00Z', location: 'us-central1' })
    expect(items.find((i) => i.name === 'nexgile-confnoexp-objects')).toMatchObject({ tagged: true, expires: null })
    expect(gcpBudgetItems(fixture('gcp-budgets.json')).map((b) => b.name)).toEqual(['nexgile-confab12cd-monthly', 'nexgile-confzz99yy-monthly'])
    expect(gcpItems('')).toEqual([])
  })

  test("Azure: the runs' resource groups, and their budgets by name (the account's own is not one)", () => {
    expect(azureGroupItems(fixture('azure-groups.json')).map((g) => `${g.id} ${g.expires} ${g.state}`)).toEqual([
      'nexgile-confab12cd 2026-12-04T09:00:00Z Succeeded',
      'nexgile-confzz99yy 2026-12-06T08:00:00Z Succeeded',
      'nexgile-confde1e7e 2026-12-03T09:00:00Z Deleting',
    ])
    expect(azureBudgetItems(fixture('azure-budgets.json')).map((b) => b.id)).toEqual(['nexgile-confab12cd-monthly', 'nexgile-confgone01-monthly'])
  })

  test('OCI: Search in pages, whatever case it names the types in, and the dynamic groups it does not index', () => {
    const page1 = ociSearchItems(fixture('oci-search-page1.json'))
    expect(page1.next).toBe('AAAAAAAAAApage2')
    expect(page1.items[0]).toMatchObject({ type: 'clusterscluster', run: 'ab12cd', tagged: true, expires: '2026-12-04T09:00:00Z', state: 'ACTIVE' })
    expect(ociSearchItems(fixture('oci-search-page2.json')).next).toBeUndefined()
    expect(ociDynamicGroupItems(fixture('oci-dynamic-groups.json'))).toEqual([
      { type: 'dynamicgroup', id: 'ocid1.dynamicgroup.oc1..aaaaaaaaconfab12cd', name: 'nexgile-confab12cd-platform-api', run: 'ab12cd', tagged: true, expires: '2026-12-04T09:00:00Z', state: 'ACTIVE' },
    ])
  })
})

describe('what goes', () => {
  test('GCP: an expired run goes whole, tagged or named; a live one stays; keys are kept; an orphan goes; no expiry needs a person', () => {
    const items = [...gcpBudgetItems(fixture('gcp-budgets.json')), ...gcpItems(fixture('gcp-assets.json'))]
    const by = (verdict: string) => decide('gcp', items, NOW).filter((d) => d.verdict === verdict).map((d) => `${d.item.run} ${d.item.type.split('/')[1]} ${d.item.name}`)
    expect(by('live')).toEqual(['zz99yy Budget nexgile-confzz99yy-monthly', 'zz99yy Cluster nexgile-confzz99yy', 'zz99yy Network nexgile-confzz99yy'])
    expect(by('kept')).toEqual(['ab12cd CryptoKey projects/nexgile-conformance/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/data'])
    expect(by('no-expiry')).toEqual(['noexp Bucket nexgile-confnoexp-objects'])
    expect(by('scheduled')).toEqual([])
    const doomed = by('delete')
    expect(doomed.filter((d) => d.startsWith('ab12cd'))).toHaveLength(17)
    expect(doomed.filter((d) => !d.startsWith('ab12cd'))).toEqual(['or9han Network nexgile-confor9han', 'or9han Subnetwork nexgile-confor9han-private-us-central1-a'])
    // conf old001's key expired a month ago: GCP keeps it, and its versions are no longer looked at.
    expect(decide('gcp', items, NOW).find((d) => d.item.run === 'old001')).toBeUndefined()
    // A destroyed key version is gone.
    expect(decide('gcp', items, NOW).find((d) => d.item.state === 'DESTROYED')).toBeUndefined()
    const reasons = Object.fromEntries(decide('gcp', items, NOW).map((d) => [`${d.item.run} ${d.item.name}`, d.reason]))
    expect(reasons['ab12cd nexgile-confab12cd-private-us-central1-a']).toBe('its run expired at 2026-12-04T09:00:00Z')
    expect(reasons['or9han nexgile-confor9han']).toBe('nothing of confor9han carries an expiry any more')
  })

  test('the expiry is exact to the second', () => {
    const item = { type: AZURE_GROUP, id: 'nexgile-confab12cd', name: 'nexgile-confab12cd', run: 'ab12cd', tagged: true, expires: '2026-12-05T10:00:01Z' }
    expect(decide('azure', [item], NOW)[0]!.verdict).toBe('live')
    expect(decide('azure', [{ ...item, expires: '2026-12-05T10:00:00Z' }], NOW)[0]!.verdict).toBe('delete')
  })

  test('Azure: the expired group and the budgets of runs whose group is gone; a group being deleted is left to Azure', () => {
    const items = [...azureBudgetItems(fixture('azure-budgets.json')), ...azureGroupItems(fixture('azure-groups.json'))]
    expect(decide('azure', items, NOW).map((d) => `${d.verdict} ${d.item.id}`)).toEqual([
      'delete nexgile-confab12cd-monthly',
      'delete nexgile-confgone01-monthly',
      'delete nexgile-confab12cd',
      'live nexgile-confzz99yy',
      'scheduled nexgile-confde1e7e',
    ])
  })

  test("OCI: keys and secrets go with their vault; what is terminated is gone; a vault pending deletion is the cloud's", () => {
    const items = [...ociSearchItems(fixture('oci-search-page1.json')).items, ...ociSearchItems(fixture('oci-search-page2.json')).items, ...ociDynamicGroupItems(fixture('oci-dynamic-groups.json'))]
    const decisions = decide('oci', items, NOW)
    expect(decisions.filter((d) => d.verdict === 'kept').map((d) => `${d.item.type} ${d.reason}`)).toEqual(['key goes with its vault', 'vaultsecret goes with its vault'])
    expect(decisions.filter((d) => d.verdict === 'scheduled').map((d) => d.item.name)).toEqual(['nexgile-confde1e7e'])
    expect(decisions.filter((d) => d.verdict === 'live').map((d) => d.item.name)).toEqual(['nexgile-confzz99yy-private-ad-1'])
    expect(decisions.find((d) => d.item.state === 'TERMINATED')).toBeUndefined()
    expect(decisions.filter((d) => d.verdict === 'delete')).toHaveLength(17)
  })
})

describe('the commands', () => {
  test("every type a run is made of has a delete command, and each cloud's order puts users before what they use", () => {
    const item = (type: string, location = 'us-central1') => ({ type, id: 'x', name: 'x', run: 'ab12cd', tagged: true, expires: null, location })
    for (const type of [GCP_BUDGET, ...GCP_ASSET_TYPES.filter((t) => t !== 'cloudkms.googleapis.com/CryptoKey')]) expect({ type, command: deleteCommand('gcp', item(type), GOOD, NOW) }).not.toMatchObject({ command: null })
    for (const type of ORDER.oci) expect({ type, command: deleteCommand('oci', item(type), GOOD, NOW) }).not.toMatchObject({ command: null })
    expect(deleteCommand('oci', item('key'), GOOD, NOW)).toBeNull()
    expect(deleteCommand('azure', item(AZURE_GROUP), GOOD, NOW)).toEqual(['az', 'group', 'delete', '--name', 'x', '--yes'])
    expect(deleteCommand('azure', item(AZURE_BUDGET), GOOD, NOW)).toEqual(['az', 'rest', '--method', 'delete', '--url', azureBudgetUrl(GOOD, 'x')])
    expect(deleteCommand('gcp', item('compute.googleapis.com/Address', 'global'), GOOD, NOW)).toContain('--global')
    expect(deleteCommand('gcp', item('compute.googleapis.com/Address'), GOOD, NOW)).toContain('--region=us-central1')
    expect(deleteCommand('gcp', item('storage.googleapis.com/Bucket'), GOOD, NOW)).toEqual(['gcloud', 'storage', 'rm', '--recursive', '--all-versions', 'gs://x'])
    const before = (cloud: 'gcp' | 'oci', a: string, b: string) => expect(ORDER[cloud].indexOf(a)).toBeLessThan(ORDER[cloud].indexOf(b))
    before('gcp', GCP_BUDGET, 'monitoring.googleapis.com/NotificationChannel')
    before('gcp', 'container.googleapis.com/Cluster', 'compute.googleapis.com/Subnetwork')
    before('gcp', 'compute.googleapis.com/Router', 'compute.googleapis.com/Address')
    before('gcp', 'compute.googleapis.com/Subnetwork', 'compute.googleapis.com/Network')
    before('oci', 'clusterscluster', 'subnet')
    before('oci', 'routetable', 'natgateway')
    before('oci', 'natgateway', 'publicip')
    before('oci', 'policy', 'dynamicgroup')
    before('oci', 'subnet', 'vcn')
  })

  test('OCI schedules a vault for the shortest wait it allows, and every OCI command uses the session-token profile', () => {
    expect(vaultDeletionTime(NOW)).toBe('2026-12-12T11:00:00Z')
    const vault = deleteCommand('oci', { type: 'vault', id: 'ocid1.vault', name: 'v', run: 'ab12cd', tagged: true, expires: null }, GOOD, NOW) as string[]
    expect(vault).toEqual(['oci', 'kms', 'management', 'vault', 'schedule-deletion', '--vault-id', 'ocid1.vault', '--time-of-deletion', '2026-12-12T11:00:00Z', '--auth', 'security_token', '--profile', 'conformance', '--region', 'us-ashburn-1'])
  })
})

/** The GCP fake: the listings, the lookups, and a subnet and a network that wait for what uses them. */
function gcpMachine() {
  let subnetTries = 0
  let networkTries = 0
  return (argv: string[]) => {
    if (has(argv, 'asset', 'search-all-resources')) return ok(fixture('gcp-assets.json'))
    if (has(argv, 'billing', 'projects', 'describe')) return ok({ billingAccountName: 'billingAccounts/000000-AAAAAA-BBBBBB', billingEnabled: true })
    if (has(argv, 'billing', 'budgets', 'list')) return ok(fixture('gcp-budgets.json'))
    if (has(argv, 'auth', 'print-access-token')) return ok('gcp-access-token\n')
    if (has(argv, 'record-sets', 'list')) return ok([{ name: 'googleapis.com.', type: 'NS' }, { name: 'googleapis.com.', type: 'SOA' }, { name: 'googleapis.com.', type: 'A' }, { name: '*.googleapis.com.', type: 'CNAME' }])
    if (has(argv, 'peerings', 'list')) return ok([{ name: 'nexgile-confab12cd', peerings: [{ name: 'servicenetworking-googleapis-com' }] }])
    if (has(argv, 'versions', 'describe')) return ok({ state: 'ENABLED' })
    if (has(argv, 'firewall-rules', 'delete')) return err('ERROR: (gcloud.compute.firewall-rules.delete) Could not fetch resource:\n - The resource was not found')
    if (has(argv, 'subnets', 'delete', 'nexgile-confab12cd-private-us-central1-a') && ++subnetTries === 1) return err("ERROR: The subnetwork resource is already being used by 'nexgile-confab12cd'")
    if (has(argv, 'networks', 'delete', 'nexgile-confab12cd') && ++networkTries === 1) return err('ERROR: The network resource is already being used by an address')
    return undefined
  }
}

describe('a clean-up run', () => {
  test('GCP: deletes in order and in passes, looks up what must go first, and fails on what needs a person', async () => {
    const f = fake(gcpMachine())
    expect(await main(['clean-up', 'gcp'], f.deps)).toBe(1)
    const deletes = f.ran.filter((a) => ['delete', 'destroy', 'rm'].some((w) => a.includes(w)))
    expect(deletes.some((a) => a.join(' ').match(/zz99yy|old001|noexp|default|conformance@/))).toBe(false)
    // Budget first, then the channel it named (REST, with the masked token), the cluster before its subnet.
    expect(indexOf(f, 'billing', 'budgets', 'delete', 'billingAccounts/000000-AAAAAA-BBBBBB/budgets/1a2b3c')).toBeGreaterThan(-1)
    expect(f.fetched).toEqual([{ url: 'https://monitoring.googleapis.com/v3/projects/123456789012/notificationChannels/5551234?force=true', method: 'DELETE', body: undefined, auth: 'Bearer gcp-access-token' }])
    expect(f.printed).toContain('::add-mask::gcp-access-token')
    expect(indexOf(f, 'clusters', 'delete', 'nexgile-confab12cd', '--location=us-central1')).toBeLessThan(indexOf(f, 'subnets', 'delete', 'nexgile-confab12cd-private-us-central1-a'))
    // The zone's own records stay with it; the others go first.
    expect(f.ran.filter((a) => has(a, 'record-sets', 'delete')).map((a) => a[4])).toEqual(['googleapis.com.', '*.googleapis.com.'])
    expect(indexOf(f, 'peerings', 'delete', 'servicenetworking-googleapis-com', '--network=nexgile-confab12cd')).toBeLessThan(indexOf(f, 'networks', 'delete', 'nexgile-confab12cd', '--quiet'))
    expect(indexOf(f, 'addresses', 'delete', 'nexgile-confab12cd-postgres-private-services', '--global')).toBeGreaterThan(-1)
    expect(indexOf(f, 'versions', 'destroy', 'projects/nexgile-conformance/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/data/cryptoKeyVersions/1')).toBeGreaterThan(-1)
    expect(indexOf(f, 'storage', 'rm', 'gs://nexgile-confab12cd-objects')).toBeGreaterThan(-1)
    // The subnet and the network waited one pass.
    expect(f.slept).toBe(60_000)
    expect(f.ran.filter((a) => has(a, 'subnets', 'delete', 'nexgile-confab12cd-private-us-central1-a'))).toHaveLength(2)
    const r = report(f, 'gcp')
    const result = (name: string) => r.items.find((i) => i.name === name)!.result
    expect(result('gke-nexgile-confab12cd-3f9a2b1c-all')).toBe('already gone')
    expect(result('nexgile-confab12cd-private-us-central1-a')).toBe('deleted')
    expect(result('projects/nexgile-conformance/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/data/cryptoKeyVersions/1')).toBe('scheduled for destruction')
    expect(result('nexgile-confzz99yy')).toBe('left until it expires')
    expect(result('nexgile-confnoexp-objects')).toBe('**needs a person**')
    expect(r.items.filter((i) => i.result.includes('failed'))).toEqual([])
    const summary = readFileSync(join(f.dir, 'summary.md'), 'utf8')
    expect(summary).toStartWith('### Conformance clean-up on gcp\n\n19 to delete (1 failed), 3 not expired, 0 scheduled by the cloud, 1 kept by the cloud, 1 without an expiry')
  })

  test('a dry run lists, deletes nothing and succeeds', async () => {
    const f = fake(gcpMachine())
    expect(await main(['clean-up', 'gcp', '--dry-run'], f.deps)).toBe(0)
    expect(f.ran.map((a) => a.slice(0, 3).join(' '))).toEqual(['gcloud asset search-all-resources', 'gcloud billing projects', 'gcloud billing budgets'])
    expect(f.fetched).toEqual([])
    const r = report(f, 'gcp')
    expect(r.dryRun).toBe(true)
    expect(r.items.filter((i) => i.result === 'would delete')).toHaveLength(19)
    expect(readFileSync(join(f.dir, 'summary.md'), 'utf8')).toStartWith('### Conformance clean-up on gcp (dry run: nothing deleted)')
  })

  test('what still fails after the last pass fails the job, with what the cloud said', async () => {
    const f = fake((argv) => (has(argv, 'sql', 'instances', 'delete') ? err('ERROR: (gcloud.sql.instances.delete) HTTPError 409: The instance is protected from deletion') : gcpMachine()(argv)))
    expect(await main(['clean-up', 'gcp'], f.deps)).toBe(1)
    expect(f.ran.filter((a) => has(a, 'sql', 'instances', 'delete'))).toHaveLength(5)
    expect(f.slept).toBe(4 * 60_000)
    expect(report(f, 'gcp').items.find((i) => i.name === 'nexgile-confab12cd-postgres')!.result).toBe(
      '**failed**: delete failed: ERROR: (gcloud.sql.instances.delete) HTTPError 409: The instance is protected from deletion',
    )
  })

  test('Azure: the locks go before the group; the budgets go by the Consumption API', async () => {
    const lock = '/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-confab12cd/providers/Microsoft.Authorization/locks/no-delete'
    const f = fake((argv) => {
      if (has(argv, 'group', 'list')) return ok(fixture('azure-groups.json'))
      if (has(argv, 'rest', '--method', 'get')) return ok(fixture('azure-budgets.json'))
      if (has(argv, 'lock', 'list')) return ok([{ id: lock, level: 'CanNotDelete', name: 'no-delete' }])
      return undefined
    })
    expect(await main(['clean-up', 'azure'], f.deps)).toBe(0)
    expect(f.ran.slice(2)).toEqual([
      ['az', 'rest', '--method', 'delete', '--url', azureBudgetUrl(GOOD, 'nexgile-confab12cd-monthly')],
      ['az', 'rest', '--method', 'delete', '--url', azureBudgetUrl(GOOD, 'nexgile-confgone01-monthly')],
      ['az', 'lock', 'list', '--resource-group', 'nexgile-confab12cd', '--output', 'json'],
      ['az', 'lock', 'delete', '--ids', lock],
      ['az', 'group', 'delete', '--name', 'nexgile-confab12cd', '--yes'],
    ])
    expect(f.ran[0]).toEqual(['az', 'rest', '--method', 'get', '--url', `https://management.azure.com/subscriptions/22222222-2222-2222-2222-222222222222/providers/Microsoft.Consumption/budgets?api-version=2023-05-01`])
    expect(f.ran[1]).toEqual(['az', 'group', 'list', '--tag', 'nexgile:env=conformance', '--output', 'json'])
  })

  test('OCI: reads every page, empties route tables before the gateways go, and a VCN takes its default security list', async () => {
    let vcnTries = 0
    const f = fake((argv) => {
      if (has(argv, 'structured-search')) return ok(fixture(argv.includes('--page') ? 'oci-search-page2.json' : 'oci-search-page1.json'))
      if (has(argv, 'dynamic-group', 'list')) return ok(fixture('oci-dynamic-groups.json'))
      if (has(argv, 'security-list', 'delete')) return err('ServiceError: {"code": "IncorrectState", "message": "Default security list cannot be deleted"}')
      if (has(argv, 'vcn', 'delete') && ++vcnTries === 1) return err('ServiceError: {"code": "Conflict", "message": "The Vcn has dependent resources"}')
      return undefined
    })
    expect(await main(['clean-up', 'oci'], f.deps)).toBe(0)
    expect(f.ran.filter((a) => has(a, 'structured-search')).map((a) => a.includes('--page') && a[a.indexOf('--page') + 1])).toEqual([false, 'AAAAAAAAAApage2'])
    for (const argv of f.ran) expect(argv.join(' ')).toContain('--auth security_token --profile conformance --region us-ashburn-1')
    expect(indexOf(f, 'route-table', 'update', '--route-rules', '[]')).toBeLessThan(indexOf(f, 'nat-gateway', 'delete'))
    expect(indexOf(f, 'ce', 'cluster', 'delete')).toBeLessThan(indexOf(f, 'subnet', 'delete'))
    expect(indexOf(f, 'iam', 'policy', 'delete')).toBeLessThan(indexOf(f, 'dynamic-group', 'delete', 'ocid1.dynamicgroup.oc1..aaaaaaaaconfab12cd'))
    expect(f.ran.some((a) => a.includes('ocid1.dynamicgroup.oc1..aaaaaaaaother') && a.includes('delete'))).toBe(false)
    expect(f.ran.find((a) => has(a, 'vault', 'schedule-deletion'))).toContain('2026-12-12T11:00:00Z')
    expect(f.slept).toBe(60_000)
    const r = report(f, 'oci')
    expect(r.items.find((i) => i.type === 'securitylist')!.result).toBe('deleted with its VCN')
    expect(r.items.find((i) => i.type === 'vault' && i.run === 'ab12cd')!.result).toBe('scheduled for deletion at 2026-12-12T11:00:00Z')
    expect(r.items.find((i) => i.type === 'vault' && i.run === 'de1e7e')!.result).toBe('scheduled by the cloud')
  })

  test("a listing that fails stops the job before anything is deleted, and says which command failed", async () => {
    const f = fake((argv) => (has(argv, 'group', 'list') ? err('ERROR: (AuthorizationFailed) The client does not have authorization') : undefined))
    expect(await main(['clean-up', 'azure'], f.deps)).toBe(1)
    expect(f.printed.at(-1)).toBe('::error title=Conformance clean-up::az group list --tag failed: ERROR: (AuthorizationFailed) The client does not have authorization')
    expect(f.ran.some((a) => a.includes('delete'))).toBe(false)
  })

  test('no account on a cloud yet: clean-up and account-budget say so in the summary and the report, and run, call and change nothing', async () => {
    for (const cloud of CLOUDS) {
      const own = variablesOf(cloud).filter((v) => v.name.includes(`_${cloud.toUpperCase()}_`) && !v.secret).map((v) => v.name)
      const text = `No conformance account on ${cloud} yet: none of ${own.join(', ')} is set, so this job skips ${cloud} (docs/cloud/infrastructure.md, "Conformance runs")`
      // With or without the shared budget variables, which are no cloud's account; blank is unset.
      const shared = [{}, { NEXGILE_CONFORMANCE_BUDGET_USD: '300', NEXGILE_CONFORMANCE_ALERT_EMAILS: 'ops@example.invalid' }, Object.fromEntries(own.map((n) => [n, ' ']))]
      for (const extra of shared) {
        for (const argv of [['clean-up', cloud], ['clean-up', cloud, '--dry-run'], ['account-budget', cloud]]) {
          const f = fake(() => undefined)
          f.deps.env = { RUNNER_TEMP: f.dir, GITHUB_STEP_SUMMARY: join(f.dir, 'summary.md'), ...extra }
          expect(await main(argv, f.deps)).toBe(0)
          expect(f.printed).toEqual([text])
          expect({ ran: f.ran, fetched: f.fetched, slept: f.slept }).toEqual({ ran: [], fetched: [], slept: 0 })
          const head = argv[0] === 'clean-up' ? `### Conformance clean-up on ${cloud}` : `### The account's budget on ${cloud}`
          expect(readFileSync(join(f.dir, 'summary.md'), 'utf8')).toBe(`${head}\n\n${text}.\n\n`)
          const reports = join(f.dir, 'conformance', 'reports', cloud)
          if (argv[0] === 'clean-up') {
            expect(readFileSync(join(reports, 'clean-up.md'), 'utf8')).toBe(`${head}\n\n${text}.\n`)
            expect(JSON.parse(readFileSync(join(reports, 'clean-up.json'), 'utf8'))).toEqual({ cloud, dryRun: argv.includes('--dry-run'), at: NOW.toISOString(), skipped: 'no-account', items: [] })
          } else expect(existsSync(reports)).toBe(false)
        }
      }
    }
  })

  test("an account set up in part still fails each step, naming what is missing, with the cloud's CLIs untouched", async () => {
    for (const cloud of CLOUDS) {
      const own = variablesOf(cloud).filter((v) => v.name.includes(`_${cloud.toUpperCase()}_`) && !v.secret)
      for (const command of ['clean-up', 'account-budget']) {
        const f = fake(() => undefined)
        f.deps.env = { RUNNER_TEMP: f.dir, [own[0]!.name]: GOOD[own[0]!.name] }
        expect(await main([command, cloud], f.deps)).toBe(1)
        // The other variables of the cloud and the two shared ones
        expect(f.printed).toHaveLength(own.length - 1 + 2)
        expect(f.printed.every((l) => l.startsWith('::error title=Conformance variables::') && l.includes(' is not set: '))).toBe(true)
        expect(f.ran).toEqual([])
        expect(existsSync(join(f.dir, 'conformance', 'reports'))).toBe(false)
      }
    }
  })

  test('the variables are checked first, without the secret only the login gets', async () => {
    const f = fake(() => undefined)
    f.deps.env = { RUNNER_TEMP: f.dir, NEXGILE_CONFORMANCE_OCI_REGION: 'us-ashburn-1' }
    expect(await main(['clean-up', 'oci'], f.deps)).toBe(1)
    expect(f.printed.every((l) => l.startsWith('::error title=Conformance variables::'))).toBe(true)
    expect(f.printed.join('\n')).not.toContain('CLIENT_SECRET')
    expect(f.printed).toHaveLength(variablesOf('oci').filter((v) => !v.secret).length - 1)
    expect(f.ran).toEqual([])
    expect(await main(['clean-up', 'aws'], f.deps)).toBe(2)
    expect(await main(['tidy', 'gcp'], f.deps)).toBe(2)
  })
})

describe("the account's budget", () => {
  test('GCP: an email channel per recipient, made once, and the budget made, then changed only when the variables change', async () => {
    const channels = [{ name: 'projects/nexgile-conformance/notificationChannels/1', displayName: `${ACCOUNT_BUDGET}: ops@example.invalid`, type: 'email', labels: { email_address: 'ops@example.invalid' } }]
    let budgets: Array<Record<string, unknown>> = [{ name: 'billingAccounts/000000-AAAAAA-BBBBBB/budgets/1a2b3c', displayName: 'nexgile-confab12cd-monthly' }]
    const machine = (argv: string[]) => {
      if (has(argv, 'projects', 'describe') && !argv.includes('billing')) return ok({ projectId: 'nexgile-conformance', projectNumber: '123456789012' })
      return gcpMachine()(argv)
    }
    const respond = (url: string, method: string) => {
      if (url.includes('notificationChannels') && method === 'GET') return Response.json({ notificationChannels: channels })
      if (url.includes('notificationChannels') && method === 'POST') return Response.json({ name: 'projects/nexgile-conformance/notificationChannels/2' })
      if (url.includes('/budgets?pageSize=100&pageToken=next')) return Response.json({ budgets: [] })
      if (url.includes('/budgets?pageSize=100')) return Response.json({ budgets, nextPageToken: 'next' })
      return Response.json({})
    }
    const f = fake(machine, respond)
    expect(await main(['account-budget', 'gcp'], f.deps)).toBe(0)
    const posts = f.fetched.filter((x) => x.method !== 'GET')
    expect(posts).toEqual([
      {
        url: 'https://monitoring.googleapis.com/v3/projects/nexgile-conformance/notificationChannels',
        method: 'POST',
        body: { type: 'email', displayName: `${ACCOUNT_BUDGET}: oncall@example.invalid`, labels: { email_address: 'oncall@example.invalid' } },
        auth: 'Bearer gcp-access-token',
      },
      {
        url: 'https://billingbudgets.googleapis.com/v1/billingAccounts/000000-AAAAAA-BBBBBB/budgets',
        method: 'POST',
        body: gcpBudgetBody('123456789012', 300, ['projects/nexgile-conformance/notificationChannels/1', 'projects/nexgile-conformance/notificationChannels/2']),
        auth: 'Bearer gcp-access-token',
      },
    ])
    expect(gcpBudgetBody('123456789012', 300, [])).toMatchObject({
      budgetFilter: { projects: ['projects/123456789012'], calendarPeriod: 'MONTH' },
      amount: { specifiedAmount: { currencyCode: 'USD', units: '300' } },
      thresholdRules: [
        { thresholdPercent: 0.5, spendBasis: 'CURRENT_SPEND' },
        { thresholdPercent: 0.8, spendBasis: 'CURRENT_SPEND' },
        { thresholdPercent: 1, spendBasis: 'CURRENT_SPEND' },
        { thresholdPercent: 1, spendBasis: 'FORECASTED_SPEND' },
      ],
    })

    channels.push({ name: 'projects/nexgile-conformance/notificationChannels/2', displayName: `${ACCOUNT_BUDGET}: oncall@example.invalid`, type: 'email', labels: { email_address: 'oncall@example.invalid' } })
    const current = { name: 'billingAccounts/000000-AAAAAA-BBBBBB/budgets/4d5e6f', ...gcpBudgetBody('123456789012', 300, channels.map((c) => c.name)) }
    budgets = [current]
    const same = fake(machine, respond)
    expect(await main(['account-budget', 'gcp'], same.deps)).toBe(0)
    expect(same.fetched.filter((x) => x.method !== 'GET')).toEqual([])

    budgets = [{ ...current, amount: { specifiedAmount: { currencyCode: 'USD', units: '200' } } }]
    const changed = fake(machine, respond)
    expect(await main(['account-budget', 'gcp'], changed.deps)).toBe(0)
    expect(changed.fetched.filter((x) => x.method !== 'GET').map((x) => `${x.method} ${x.url}`)).toEqual([
      'PATCH https://billingbudgets.googleapis.com/v1/billingAccounts/000000-AAAAAA-BBBBBB/budgets/4d5e6f?updateMask=amount,thresholdRules,notificationsRule',
    ])
  })

  test('GCP: more than five recipients is refused, since a budget notifies at most five channels', async () => {
    const f = fake(() => undefined)
    f.deps.env = { ...f.deps.env, NEXGILE_CONFORMANCE_ALERT_EMAILS: 'a@x.invalid,b@x.invalid,c@x.invalid,d@x.invalid,e@x.invalid,f@x.invalid' }
    expect(await main(['account-budget', 'gcp'], f.deps)).toBe(1)
    expect(f.printed.at(-1)).toContain('a GCP budget notifies at most five channels')
  })

  test('Azure: made with a PUT when missing, left alone when current, changed with its eTag and its own period', async () => {
    const url = azureBudgetUrl(GOOD, ACCOUNT_BUDGET)
    const missing = fake((argv) => (has(argv, 'rest', 'get') ? err(`ERROR: Not Found({"error":{"code":"NotFound","message":"Budget not found"}})`) : undefined))
    expect(await main(['account-budget', 'azure'], missing.deps)).toBe(0)
    const put = missing.ran.find((a) => has(a, 'rest', 'put'))!
    expect(put.slice(0, 6)).toEqual(['az', 'rest', '--method', 'put', '--url', url])
    const body = JSON.parse(put[7]!)
    expect(body).toEqual(azureBudgetBody(300, ['ops@example.invalid', 'oncall@example.invalid'], { startDate: '2026-12-01T00:00:00Z' }))
    expect(monthStart(NOW)).toBe('2026-12-01T00:00:00Z')
    expect(Object.keys(body.properties.notifications)).toEqual(ALERTS.map((a) => `${a.kind}-${a.percent}`))
    expect(body.properties.notifications['forecast-100']).toEqual({ enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 100, thresholdType: 'Forecasted', contactEmails: ['ops@example.invalid', 'oncall@example.invalid'] })

    const existing = { eTag: '"abc"', ...azureBudgetBody(300, ['oncall@example.invalid', 'ops@example.invalid'], { startDate: '2026-01-01T00:00:00Z', endDate: '2036-01-01T00:00:00Z' }) }
    expect(azureBudgetCurrent(existing, 300, ['ops@example.invalid', 'oncall@example.invalid'])).toBe(true)
    const current = fake((argv) => (has(argv, 'rest', 'get') ? ok(existing) : undefined))
    expect(await main(['account-budget', 'azure'], current.deps)).toBe(0)
    expect(current.ran).toHaveLength(1)

    const fewer = fake((argv) => (has(argv, 'rest', 'get') ? ok({ ...existing, properties: { ...existing.properties, amount: 250 } }) : undefined))
    expect(await main(['account-budget', 'azure'], fewer.deps)).toBe(0)
    expect(JSON.parse(fewer.ran.find((a) => has(a, 'rest', 'put'))![7]!)).toEqual(
      azureBudgetBody(300, ['ops@example.invalid', 'oncall@example.invalid'], { startDate: '2026-01-01T00:00:00Z', endDate: '2036-01-01T00:00:00Z' }, '"abc"'),
    )

    const denied = fake((argv) => (has(argv, 'rest', 'get') ? err('ERROR: Forbidden({"error":{"code":"AuthorizationFailed"}})') : undefined))
    expect(await main(['account-budget', 'azure'], denied.deps)).toBe(1)
    expect(denied.ran.some((a) => has(a, 'put'))).toBe(false)
  })

  test('OCI: the budget on the conformance compartment and its four alerts; later only what changed', async () => {
    const f = fake((argv) => {
      if (has(argv, 'alert-rule')) return has(argv, 'list') ? ok({ data: [] }) : undefined
      if (has(argv, 'budget', 'budget', 'list')) return ok({ data: [] })
      if (has(argv, 'budget', 'budget', 'create')) return ok({ data: { id: 'ocid1.budget.oc1..account' } })
      return undefined
    })
    expect(await main(['account-budget', 'oci'], f.deps)).toBe(0)
    const create = f.ran.find((a) => has(a, 'budget', 'budget', 'create'))!
    expect(create.slice(0, 21)).toEqual([
      'oci', 'budgets', 'budget', 'budget', 'create', '--compartment-id', 'ocid1.tenancy.oc1..aaaaaaaatenancy',
      '--amount', '300', '--reset-period', 'MONTHLY', '--target-type', 'COMPARTMENT',
      '--targets', '["ocid1.compartment.oc1..aaaaaaaaconformance"]', '--display-name', ACCOUNT_BUDGET,
      '--description', "nexgile conformance: the conformance compartment's monthly spend, whatever the runs leave", '--auth', 'security_token',
    ])
    expect(create).not.toContain('--freeform-tags')
    const rules = f.ran.filter((a) => has(a, 'alert-rule', 'create'))
    expect(rules.map((a) => `${a[a.indexOf('--type') + 1]} ${a[a.indexOf('--threshold') + 1]} ${a[a.indexOf('--recipients') + 1]}`)).toEqual([
      'ACTUAL 50 ops@example.invalid,oncall@example.invalid',
      'ACTUAL 80 ops@example.invalid,oncall@example.invalid',
      'ACTUAL 100 ops@example.invalid,oncall@example.invalid',
      'FORECAST 100 ops@example.invalid,oncall@example.invalid',
    ])

    const later = fake((argv) => {
      if (has(argv, 'alert-rule', 'list'))
        return ok({ data: [
          { id: 'r50', 'display-name': `${ACCOUNT_BUDGET}-actual-50`, recipients: 'oncall@example.invalid, ops@example.invalid' },
          { id: 'r80', 'display-name': `${ACCOUNT_BUDGET}-actual-80`, recipients: 'ops@example.invalid' },
          { id: 'r100', 'display-name': `${ACCOUNT_BUDGET}-actual-100`, recipients: 'ops@example.invalid,oncall@example.invalid' },
        ] })
      if (has(argv, 'budget', 'budget', 'list')) return ok({ data: [{ id: 'ocid1.budget.oc1..account', amount: 200, 'lifecycle-state': 'ACTIVE' }] })
      return undefined
    })
    expect(await main(['account-budget', 'oci'], later.deps)).toBe(0)
    expect(later.ran.filter((a) => a.includes('update') || a.includes('create')).map((a) => a.slice(1, 5).join(' ') + ' ' + (a.includes('--alert-rule-id') ? a[a.indexOf('--alert-rule-id') + 1] : ''))).toEqual([
      'budgets budget budget update ',
      'budgets budget alert-rule update r80',
      'budgets budget alert-rule create ',
    ])
  })
})

describe('the workflow', () => {
  const FILE = '.github/workflows/cloud-conformance-clean-up.yml'
  const text = readFileSync(join(ROOT, FILE), 'utf8')
  const workflow = yaml.load(text) as { on: Record<string, unknown>; permissions: Record<string, string>; jobs: Record<string, { [k: string]: unknown; steps: Array<{ name?: string; run?: string; if?: string; env?: Record<string, string>; id?: string }> }> }
  const job = workflow.jobs['clean-up']!
  const step = (name: string) => job.steps.find((s) => s.name === name)!

  test('follows the repository rules (FND-02)', () => {
    const [loaded] = loadWorkflows(join(ROOT, '.github/workflows'), ROOT).filter((w) => w.path === FILE)
    expect(checkWorkflow(loaded!)).toEqual([])
  })

  test("runs daily and by hand, in the conformance job's concurrency group, so never beside a live run", () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch'])
    expect((workflow.on.schedule as Array<{ cron: string }>)[0]!.cron).toMatch(/^\d+ \d+ \* \* \*$/)
    const inputs = (workflow.on.workflow_dispatch as { inputs: Record<string, { type: string; options?: string[]; default: unknown }> }).inputs
    expect(inputs.cloud!.options).toEqual(['all', ...CLOUDS])
    expect(inputs.dry_run).toMatchObject({ type: 'boolean', default: false })
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
    expect(job.environment).toBe('conformance')
    const conformance = yaml.load(readFileSync(join(ROOT, '.github/workflows/cloud-conformance.yml'), 'utf8')) as { jobs: { conformance: { concurrency: unknown } } }
    expect(job.concurrency).toEqual(conformance.jobs.conformance.concurrency)
    expect(job.concurrency).toEqual({ group: 'cloud-conformance-${{ matrix.cloud }}', 'cancel-in-progress': false })
  })

  test('logs in like the conformance job, keeps the budget, then cleans up even if the budget failed, and forgets the credentials', () => {
    const names = job.steps.map((s) => s.name).filter(Boolean)
    expect(names).toEqual([
      'Install the OCI CLI',
      "Log in with the job's OIDC token",
      "Keep the account's budget",
      'Delete what expired runs left',
      'Forget the credentials',
      'Attach the report',
    ])
    expect(step("Log in with the job's OIDC token").run).toBe('bun scripts/ci/cloud-conformance.ts login "$CLOUD"')
    expect(step("Log in with the job's OIDC token").env).toEqual({ NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET: '${{ secrets.NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET }}' })
    expect(step("Keep the account's budget").if).toBe('inputs.dry_run != true')
    expect(step('Delete what expired runs left').if).toBe("always() && steps.login.outcome == 'success'")
    expect(step('Delete what expired runs left').run).toContain('bun scripts/ci/conformance-clean-up.ts clean-up "$CLOUD"')
    expect(step('Delete what expired runs left').env).toEqual({ DRY_RUN: '${{ inputs.dry_run }}' })
    expect(step('Forget the credentials').if).toBe('always()')
    expect([...text.matchAll(/secrets\.(\w+)/g)].map((m) => m[1])).toEqual(['NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET'])
    const fromVars = [...new Set([...text.matchAll(/vars\.(\w+)/g)].map((m) => m[1]!))].sort()
    expect(fromVars).toEqual([...new Set(CLOUDS.flatMap((c) => variablesOf(c)).filter((v) => !v.secret).map((v) => v.name))].sort())
  })
})
