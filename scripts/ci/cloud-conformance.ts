#!/usr/bin/env bun
/**
 * OPS-17 step 3: what .github/workflows/cloud-conformance.yml does for one cloud, kept here so it is tested without a
 * cloud (docs/cloud/infrastructure.md, "Conformance runs").
 *
 *   bun scripts/ci/cloud-conformance.ts prepare <cloud>     check the variables, name the run, write its tfvars; or,
 *                                                           with no account on the cloud yet, skip it with a notice
 *   bun scripts/ci/cloud-conformance.ts login <cloud>       log OpenTofu and the cloud's CLI in with the job's OIDC token
 *   bun scripts/ci/cloud-conformance.ts suites <cloud> --outputs <file>
 *                                                           the checks a run holds today; the suites that wait, and why
 *   bun scripts/ci/cloud-conformance.ts leftovers <cloud>   after the destroy: the cloud's own listing shows nothing of the run
 *
 * A run's env is `conf<run>`: `run` is six base-36 characters of the workflow run's id and attempt, so a re-run gets
 * names of its own as well (a Cloud SQL name stays taken for a week). Every resource carries `nexgile:expires`, 24 hours
 * on, which the clean-up job (OPS-17 step 4) reads.
 *
 * Logins use the job's GitHub OIDC token; nothing is stored but OCI's token-exchange client:
 * - GCP: an external_account credential file (Workload Identity Federation, the file google-github-actions/auth writes),
 *   which the provider and gcloud read;
 * - Azure: ARM_USE_OIDC, so the provider asks GitHub for the token itself, and `az login --federated-token`;
 * - OCI: the identity domain's token exchange (a JWT for a UPST, Oracle's "token exchange grant type") with a key pair
 *   made for the run, written as the session-token profile `conformance` the provider and the OCI CLI use. The token
 *   lasts an hour, so the workflow logs in again before the destroy.
 * Tokens, the client secret and the credential file's request token are masked before anything could print them.
 */
import { createHash, generateKeyPairSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dir, '..', '..')
export const CLOUDS = ['gcp', 'azure', 'oci'] as const
export type Cloud = (typeof CLOUDS)[number]
export const isCloud = (value: string): value is Cloud => (CLOUDS as readonly string[]).includes(value)
export type Env = Record<string, string | undefined>

/** The session-token profile the OCI provider (envs/conformance-oci/providers.tf) and the OCI CLI read. */
export const OCI_PROFILE = 'conformance'

// ---- the run ----

/** The run's id: six lowercase base-36 characters of the workflow run's id and attempt. */
export function runName(runId: string, attempt: string): string {
  if (!/^\d+$/.test(runId) || !/^\d+$/.test(attempt)) throw new Error('GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT must be numbers')
  const digest = createHash('sha256').update(`${runId}.${attempt}`).digest('hex')
  return BigInt(`0x${digest.slice(0, 16)}`).toString(36).padStart(6, '0').slice(-6)
}

/** When the clean-up job may delete what the run left: 24 hours on, to the second, in UTC (RFC 3339). */
export function expiresAt(now: Date): string {
  return new Date(Math.floor(now.getTime() / 1000) * 1000 + 24 * 3600 * 1000).toISOString().replace('.000Z', 'Z')
}

/** How a GCP label carries a tag's value (the gcp folders lowercase it and turn other characters into `_`). */
export const gcpLabelValue = (value: string) => value.toLowerCase().replace(/[^a-z0-9_-]/g, '_')

// ---- the variables (the `conformance` environment's variables and one secret, set by the account's owner) ----

export interface Variable {
  name: string
  pattern: RegExp
  /** What it is, for the error that names a missing or malformed one. */
  what: string
  secret?: boolean
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const EMAILS = /^[^\s,@]+@[^\s,@]+\.[^\s,@]+(,[^\s,@]+@[^\s,@]+\.[^\s,@]+)*$/

const COMMON: Variable[] = [
  { name: 'NEXGILE_CONFORMANCE_BUDGET_USD', pattern: /^[1-9][0-9]{0,5}$/, what: "the conformance account's monthly budget in US dollars (a whole number)" },
  { name: 'NEXGILE_CONFORMANCE_ALERT_EMAILS', pattern: EMAILS, what: 'where budget alerts go: email addresses, comma-separated (OCI sends email only)' },
]

export const VARIABLES: Record<Cloud, Variable[]> = {
  gcp: [
    { name: 'NEXGILE_CONFORMANCE_GCP_PROJECT', pattern: /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, what: "the conformance project's id" },
    {
      name: 'NEXGILE_CONFORMANCE_GCP_WORKLOAD_PROVIDER',
      pattern: /^projects\/[0-9]+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]{4,32}\/providers\/[a-z0-9-]{4,32}$/,
      what: "the workload identity provider that trusts this repository's OIDC tokens (projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>)",
    },
    {
      name: 'NEXGILE_CONFORMANCE_GCP_SERVICE_ACCOUNT',
      pattern: /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/,
      what: 'the service account the workflow acts as (it also administers the run’s cluster)',
    },
  ],
  azure: [
    { name: 'NEXGILE_CONFORMANCE_AZURE_TENANT_ID', pattern: GUID, what: "the Microsoft Entra tenant's id" },
    { name: 'NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID', pattern: GUID, what: 'the conformance subscription’s id' },
    { name: 'NEXGILE_CONFORMANCE_AZURE_CLIENT_ID', pattern: GUID, what: "the client id of the app registration with a federated credential for this repository's workflow" },
    { name: 'NEXGILE_CONFORMANCE_AZURE_ADMIN_OBJECT_ID', pattern: GUID, what: "the object id of that app's service principal (it administers the run's cluster)" },
  ],
  oci: [
    { name: 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID', pattern: /^ocid1\.tenancy\.oc[0-9]+\.\.[a-z0-9]+$/, what: "the tenancy's OCID" },
    { name: 'NEXGILE_CONFORMANCE_OCI_COMPARTMENT_ID', pattern: /^ocid1\.compartment\.oc[0-9]+\.\.[a-z0-9]+$/, what: "the conformance compartment's OCID" },
    { name: 'NEXGILE_CONFORMANCE_OCI_REGION', pattern: /^[a-z]+-[a-z]+-[0-9]+$/, what: 'the region (us-ashburn-1)' },
    { name: 'NEXGILE_CONFORMANCE_OCI_DOMAIN_URL', pattern: /^https:\/\/[a-z0-9.-]+\.oraclecloud\.com(:443)?$/, what: "the identity domain's URL, which exchanges the job's token" },
    { name: 'NEXGILE_CONFORMANCE_OCI_CLIENT_ID', pattern: /^[A-Za-z0-9_-]{8,128}$/, what: "the client id of the domain's confidential application allowed to exchange tokens" },
    { name: 'NEXGILE_CONFORMANCE_OCI_ADMIN_GROUP_ID', pattern: /^ocid1\.(group|dynamicgroup)\.oc[0-9]+\.\.[a-z0-9]+$/, what: "the group whose members administer the run's cluster" },
    { name: 'NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET', pattern: /^\S{8,}$/, what: "that application's client secret (an Actions secret)", secret: true },
  ],
}

export const variablesOf = (cloud: Cloud): Variable[] => [...COMMON, ...VARIABLES[cloud]]

/**
 * Each variable the cloud needs that is unset or malformed; the message never repeats a value. Only the login steps
 * get the secret, so the other steps check without it (`secrets: false`).
 */
export function checkVariables(cloud: Cloud, env: Env, { secrets = true }: { secrets?: boolean } = {}): string[] {
  return variablesOf(cloud).flatMap((v) => {
    if (v.secret && !secrets) return []
    const value = (env[v.name] ?? '').trim()
    if (!value) return [`${v.name} is not set: ${v.what}`]
    if (!v.pattern.test(value)) return [`${v.name} is not in the expected form: ${v.what}`]
    return []
  })
}

export const value = (env: Env, name: string) => (env[name] ?? '').trim()

/**
 * The cloud has no conformance account yet: none of its own variables is set (the OCI secret too, where the step gets
 * it; the shared budget variables do not count, as they are not one cloud's). The daily clean-up job and the weekly
 * conformance run then skip that cloud with a notice. A cloud set up in part still fails and names each variable it
 * lacks.
 */
export function noAccount(cloud: Cloud, env: Env, { secrets = true }: { secrets?: boolean } = {}): boolean {
  return VARIABLES[cloud].every((v) => (v.secret && !secrets) || !value(env, v.name))
}

/** What the clean-up job and the conformance run say of a cloud with no account. */
export const noAccountText = (cloud: Cloud) =>
  `No conformance account on ${cloud} yet: none of ${VARIABLES[cloud]
    .filter((v) => !v.secret)
    .map((v) => v.name)
    .join(', ')} is set, so this job skips ${cloud} (docs/cloud/infrastructure.md, "Conformance runs")`

/**
 * Where the job learns its own public address. On Azure the run's Key Vault firewall admits that address alone
 * (`deployer_cidrs`, kms `allowed_cidrs`): creating the keys and secret entries, writing the database's admin password
 * and deleting them again are calls to the vault itself.
 */
export const OWN_ADDRESS_URL = 'https://checkip.amazonaws.com'

/** The job's own public IPv4 address as a /32. */
export async function ownAddress(fetchFn: typeof fetch): Promise<string> {
  const response = await fetchFn(OWN_ADDRESS_URL)
  if (!response.ok) throw new Error(`${OWN_ADDRESS_URL} answered ${response.status}`)
  const text = (await response.text()).trim()
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text)
  if (!octets || octets.slice(1).some((o) => Number(o) > 255)) throw new Error(`${OWN_ADDRESS_URL} did not answer with an IPv4 address`)
  return `${text}/32`
}

/**
 * The run's variables for `tofu apply -var-file` (envs/conformance-<cloud>/variables.tf); the rest is in terraform.tfvars.
 * `deployer` is the job's own address (ownAddress), which only Azure's environment takes.
 */
export function tfvars(cloud: Cloud, env: Env, run: string, expires: string, deployer: string[] = []): Record<string, unknown> {
  const common = {
    run,
    expires_at: expires,
    monthly_budget_usd: Number(value(env, 'NEXGILE_CONFORMANCE_BUDGET_USD')),
    alert_recipients: value(env, 'NEXGILE_CONFORMANCE_ALERT_EMAILS').split(','),
  }
  switch (cloud) {
    case 'gcp':
      return {
        ...common,
        project: value(env, 'NEXGILE_CONFORMANCE_GCP_PROJECT'),
        admin_identities: [`serviceAccount:${value(env, 'NEXGILE_CONFORMANCE_GCP_SERVICE_ACCOUNT')}`],
      }
    case 'azure':
      return {
        ...common,
        subscription_id: value(env, 'NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID'),
        admin_identities: [value(env, 'NEXGILE_CONFORMANCE_AZURE_ADMIN_OBJECT_ID')],
        deployer_cidrs: deployer,
      }
    case 'oci':
      return {
        ...common,
        oci: {
          tenancy_id: value(env, 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID'),
          compartment_id: value(env, 'NEXGILE_CONFORMANCE_OCI_COMPARTMENT_ID'),
          region: value(env, 'NEXGILE_CONFORMANCE_OCI_REGION'),
        },
        admin_identities: [value(env, 'NEXGILE_CONFORMANCE_OCI_ADMIN_GROUP_ID')],
      }
  }
}

// ---- logins ----

/** The job's GitHub OIDC token for an audience (the job needs `permissions: id-token: write`). */
export async function githubToken(audience: string, env: Env, fetchFn: typeof fetch): Promise<string> {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL
  const token = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (!url || !token) throw new Error('No GitHub OIDC token: the job needs permissions: id-token: write')
  const response = await fetchFn(`${url}&audience=${encodeURIComponent(audience)}`, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) throw new Error(`GitHub's OIDC token request answered ${response.status}`)
  const body = (await response.json()) as { value?: unknown }
  if (typeof body.value !== 'string' || !body.value) throw new Error("GitHub's OIDC token response has no value")
  return body.value
}

/**
 * GCP's external_account credential file for Workload Identity Federation: Google's STS exchanges the job's token
 * (fetched again from GitHub whenever it is needed) and impersonates the service account.
 */
export function gcpCredentials(provider: string, serviceAccount: string, env: Env): Record<string, unknown> {
  const audience = `https://iam.googleapis.com/${provider}`
  return {
    type: 'external_account',
    audience: `//iam.googleapis.com/${provider}`,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccount}:generateAccessToken`,
    credential_source: {
      url: `${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(audience)}`,
      headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
      format: { type: 'json', subject_token_field_name: 'value' },
    },
  }
}

/** The audience Azure's federated credentials expect. */
export const AZURE_AUDIENCE = 'api://AzureADTokenExchange'

/** What the azurerm provider reads to log in with the job's OIDC token (it fetches the token itself). */
export function azureProviderEnv(env: Env): Record<string, string> {
  return {
    ARM_USE_OIDC: 'true',
    ARM_CLIENT_ID: value(env, 'NEXGILE_CONFORMANCE_AZURE_CLIENT_ID'),
    ARM_TENANT_ID: value(env, 'NEXGILE_CONFORMANCE_AZURE_TENANT_ID'),
    ARM_SUBSCRIPTION_ID: value(env, 'NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID'),
  }
}

/** A key pair for the run's OCI session: the token carries the public key, and every OCI request is signed with the private one. */
export function ociKeyPair(): { privatePem: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  // The SubjectPublicKeyInfo in base64: the body of the public key's PEM, without its header lines.
  const publicKey64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  return { privatePem, publicKey: publicKey64 }
}

/** The identity domain's token exchange: the job's JWT for a UPST that carries the run's public key. */
export function ociExchangeRequest(env: Env, jwt: string, publicKey: string): { url: string; init: RequestInit } {
  const client = `${value(env, 'NEXGILE_CONFORMANCE_OCI_CLIENT_ID')}:${value(env, 'NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET')}`
  return {
    url: `${value(env, 'NEXGILE_CONFORMANCE_OCI_DOMAIN_URL').replace(/:443$/, '')}/oauth2/v1/token`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(client).toString('base64')}` },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        requested_token_type: 'urn:oci:token-type:oci-upst',
        subject_token: jwt,
        subject_token_type: 'jwt',
        public_key: publicKey,
      }).toString(),
    },
  }
}

/** The OCI config file's session-token profile: no user or fingerprint, the token and the run's private key. */
export function ociProfile(env: Env, dir: string): string {
  return [
    `[${OCI_PROFILE}]`,
    `tenancy=${value(env, 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID')}`,
    `region=${value(env, 'NEXGILE_CONFORMANCE_OCI_REGION')}`,
    `key_file=${join(dir, 'key.pem')}`,
    `security_token_file=${join(dir, 'token')}`,
    '',
  ].join('\n')
}

// ---- suites ----

export type Status = 'passed' | 'failed' | 'skipped'
export interface SuiteResult {
  id: string
  title: string
  status: Status
  detail: string
}

/**
 * The suites OPS-17 step 3 names that a run cannot hold yet, and what each waits on. A run lists them in its report as
 * skipped with that reason; each joins the workflow when what it waits on exists on the three clouds.
 */
export const WAITING_SUITES: ReadonlyArray<{ id: string; title: string; waitsOn: string }> = [
  {
    id: 'provider-contract',
    title: 'The runner provider contract (apps/platform-api/src/modules/runners/provider-contract.ts)',
    waitsOn: "runner hosts on this cloud (runner-hosts' folder, OPS-11 M2, and OPS-17 step 2's runtime) and platform-api (api-service's folder, #416)",
  },
  {
    id: 'hosted',
    title: "hosted.test.ts' contract (apps/platform-api/src/modules/runners/providers/hosted.test.ts)",
    waitsOn: "runner hosts on this cloud (runner-hosts' folder, OPS-11 M2) and platform-api (api-service's folder, #416)",
  },
  {
    id: 'breakout',
    title: "RUN-09's break-out suite (infra/runner/breakout)",
    waitsOn: "runner hosts on this cloud (runner-hosts' folder, OPS-11 M2, and OPS-17 step 2's runtime)",
  },
  {
    id: 'in-runner',
    title: "Inside a runner: bwrap, Chromium's sandbox, the database and other runners blocked, no metadata credentials (apps/cloud-runner/scripts/in-runner-checks.ts)",
    waitsOn: "a runner on this cloud to run it in: runner hosts (runner-hosts' folder, OPS-11 M2, and OPS-17 step 2's runtime) and platform-api (api-service's folder, #416), which starts runners; it passes against a local runner",
  },
  {
    id: 'isolation',
    title: "OPS-12's isolation suite (NEXGILE_ISOLATION_TARGET=conformance-<cloud>)",
    waitsOn: "platform-api on this cloud (api-service's folder, #416) and the suite's conformance target (OPS-12 M3)",
  },
  { id: 'store', title: "PLT-19's store contract", waitsOn: "PLT-19's object store driver for this cloud" },
  {
    id: 'keys',
    title: "PLT-20's key contract (apps/platform-api/src/modules/keys/provider-contract.ts)",
    waitsOn: "the run's cloud account (#580 D) and a grant for the CI identity on the run's workspace-secrets key; PLT-20's providers pass it on LocalStack and the stand-ins",
  },
]

type Outputs = Record<string, { value?: unknown } | undefined>
const nonEmpty = (v: unknown) => (typeof v === 'string' ? v.length > 0 : typeof v === 'number' ? true : v !== null && v !== undefined)

/**
 * What `tofu output -json` must hold after the apply: the run's env, the cluster, a database closed to the internet
 * (as applied; a TCP probe proves nothing on Azure, whose gateway accepts the connection and refuses the login) and the
 * registry's and secrets' entries.
 */
export function checkOutputs(env: string, outputs: Outputs): string[] {
  const problems: string[] = []
  const out = (name: string) => outputs[name]?.value
  if (out('env') !== env) problems.push(`env is not ${env}`)
  const cluster = (out('cluster') ?? {}) as Record<string, unknown>
  for (const key of ['id', 'api_endpoint', 'ca_certificate']) if (!nonEmpty(cluster[key])) problems.push(`cluster.${key} is empty`)
  const postgres = (out('postgres') ?? {}) as Record<string, unknown>
  for (const key of ['endpoint', 'port', 'admin_secret_ref']) if (!nonEmpty(postgres[key])) problems.push(`postgres.${key} is empty`)
  if (postgres.publicly_accessible !== false) problems.push('the database is not closed to the internet (postgres.publicly_accessible is not false)')
  for (const name of ['repository_urls', 'secret_refs']) {
    const map = out(name)
    if (!map || typeof map !== 'object' || Object.keys(map).length === 0) problems.push(`${name} is empty`)
  }
  return problems
}

export function infrastructureSuite(env: string, outputs: Outputs): SuiteResult {
  const title = 'The environment: applied, its outputs complete, its database closed to the internet'
  const problems = checkOutputs(env, outputs)
  return problems.length
    ? { id: 'infrastructure', title, status: 'failed', detail: problems.join('; ') }
    : { id: 'infrastructure', title, status: 'passed', detail: 'outputs complete; the database has no public access' }
}

export function waitingResults(): SuiteResult[] {
  return WAITING_SUITES.map((s) => ({ id: s.id, title: s.title, status: 'skipped' as const, detail: `waits on ${s.waitsOn}` }))
}

export function summary(cloud: Cloud, env: string, results: SuiteResult[]): string {
  const mark: Record<Status, string> = { passed: 'passed', failed: '**failed**', skipped: 'skipped' }
  return [`### Conformance on ${cloud} (${env})`, '', '| Suite | Result | Detail |', '|---|---|---|', ...results.map((r) => `| ${r.title} | ${mark[r.status]} | ${r.detail.replace(/\|/g, '\\|')} |`), ''].join('\n')
}

// ---- leftovers ----

/** The cloud's own listing of what still carries the run's expiry (unique to the run, to the second) or its name. */
export function leftoverCommand(cloud: Cloud, env: Env, expires: string, envName: string): string[] {
  switch (cloud) {
    case 'gcp':
      // Labelled resources by the run's expiry, and the rest (subnets, service accounts) by the run's name.
      return [
        'gcloud', 'asset', 'search-all-resources', `--scope=projects/${value(env, 'NEXGILE_CONFORMANCE_GCP_PROJECT')}`,
        `--query=labels.nexgile_expires:${gcpLabelValue(expires)} OR name:${envName}`, '--format=json',
      ]
    case 'azure':
      return ['az', 'resource', 'list', '--tag', `nexgile:expires=${expires}`, '--output', 'json']
    case 'oci':
      return [
        'oci', 'search', 'resource', 'structured-search',
        '--query-text', `query all resources where (freeformTags.key = 'nexgile_expires' && freeformTags.value = '${expires}')`, '--limit', '1000',
        '--auth', 'security_token', '--profile', OCI_PROFILE, '--region', value(env, 'NEXGILE_CONFORMANCE_OCI_REGION'), '--output', 'json',
      ]
  }
}

// What a destroy cannot remove at once, and is not a leftover: GCP keeps keys (their versions are scheduled for
// destruction) and OCI keeps vaults, keys and secrets pending deletion for their deletion window.
const GCP_KEPT = new Set(['cloudkms.googleapis.com/CryptoKey', 'cloudkms.googleapis.com/CryptoKeyVersion', 'cloudkms.googleapis.com/KeyRing'])
const OCI_GONE = new Set(['DELETED', 'TERMINATED'])
const OCI_SCHEDULED = new Set(['PENDING_DELETION', 'SCHEDULING_DELETION', 'DELETING', 'TERMINATING'])

export interface Leftovers {
  left: string[]
  scheduled: string[]
}

export const ociDynamicGroupsCommand = (env: Env) => [
  'oci', 'iam', 'dynamic-group', 'list', '--compartment-id', value(env, 'NEXGILE_CONFORMANCE_OCI_TENANCY_ID'), '--all',
  '--auth', 'security_token', '--profile', OCI_PROFILE, '--region', value(env, 'NEXGILE_CONFORMANCE_OCI_REGION'), '--output', 'json',
]

/** The run's dynamic groups still there (`oci iam dynamic-group list --output json`), by the run's expiry tag. */
export function ociDynamicGroupsLeft(stdout: string, expires: string): string[] {
  const text = stdout.trim()
  const groups = (text ? (JSON.parse(text) as { data?: Array<Record<string, unknown>> }).data : undefined) ?? []
  return groups
    .filter((g) => ((g['freeform-tags'] ?? {}) as Record<string, string>).nexgile_expires === expires && !OCI_GONE.has(String(g['lifecycle-state'] ?? '').toUpperCase()))
    .map((g) => `DynamicGroup ${String(g.name)} (${String(g['lifecycle-state'] ?? 'no state')})`)
}

export function parseLeftovers(cloud: Cloud, stdout: string): Leftovers {
  const text = stdout.trim()
  const json = text ? JSON.parse(text) : cloud === 'oci' ? { data: { items: [] } } : []
  const out: Leftovers = { left: [], scheduled: [] }
  if (cloud === 'gcp') {
    for (const r of json as Array<{ name: string; assetType: string; state?: string }>) {
      ;(GCP_KEPT.has(r.assetType) ? out.scheduled : out.left).push(`${r.assetType} ${r.name}`)
    }
  } else if (cloud === 'azure') {
    for (const r of json as Array<{ id: string; type: string }>) out.left.push(`${r.type} ${r.id}`)
  } else {
    for (const r of (json as { data: { items: Array<Record<string, string>> } }).data.items) {
      const state = (r['lifecycle-state'] ?? '').toUpperCase()
      if (OCI_GONE.has(state)) continue
      ;(OCI_SCHEDULED.has(state) ? out.scheduled : out.left).push(`${r['resource-type']} ${r['display-name'] ?? r.identifier} (${state || 'no state'})`)
    }
  }
  return out
}

// ---- the commands ----

export interface Deps {
  env: Env
  now: () => Date
  fetch: typeof fetch
  run: (argv: string[], input?: string) => { status: number; stdout: string; stderr: string }
  sleep: (ms: number) => Promise<void>
  home: string
  print: (line: string) => void
}

export const defaultDeps: Deps = {
  env: process.env,
  now: () => new Date(),
  fetch,
  run: (argv, input) => {
    const r = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 })
    return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') }
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  home: homedir(),
  print: (line) => console.log(line),
}

export const workDir = (env: Env) => join(env.RUNNER_TEMP || join(ROOT, '.conformance'), 'conformance')

export function write(path: string, text: string, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, text, { mode })
}

function exportEnv(env: Env, values: Record<string, string>) {
  const file = env.GITHUB_ENV
  if (!file) return
  appendFileSync(file, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''))
}

/** The step's outputs (`steps.<id>.outputs.<name>` in the workflow). */
function setOutputs(env: Env, values: Record<string, string>) {
  const file = env.GITHUB_OUTPUT
  if (!file) return
  appendFileSync(file, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''))
}

/**
 * Whether prepare found an account on the cloud: its `account` output is `set` once every variable is there and well
 * formed, and `none` when the cloud has no account yet. Every step that works on the cloud's run waits for `set`.
 */
export type AccountOutput = 'set' | 'none'

export const mask = (deps: Deps, secret: string) => secret && deps.print(`::add-mask::${secret}`)

/**
 * A conformance run on a cloud with no account yet: like the clean-up job, it skips the cloud with one notice, says so
 * in the job's summary and in the report the job attaches, and names no run. Its login still runs, as the one step that
 * gets the OCI client's secret: a secret set without the variables is an account set up in part, and fails there.
 */
function skipRun(cloud: Cloud, deps: Deps): number {
  const text = noAccountText(cloud)
  const head = `### Conformance on ${cloud}`
  const dir = join(workDir(deps.env), 'reports', cloud)
  write(join(dir, 'suites.md'), `${head}\n\n${text}.\n`, 0o644)
  write(join(dir, 'suites.json'), `${JSON.stringify({ cloud, env: '', at: deps.now().toISOString(), skipped: 'no-account', results: [] }, null, 2)}\n`, 0o644)
  if (deps.env.GITHUB_STEP_SUMMARY) appendFileSync(deps.env.GITHUB_STEP_SUMMARY, `${head}\n\n${text}.\n\n`)
  exportEnv(deps.env, { NEXGILE_CONFORMANCE_SKIPPED: 'no-account' })
  setOutputs(deps.env, { account: 'none' satisfies AccountOutput })
  deps.print(`::notice title=Conformance variables::${text}`)
  return 0
}

async function prepare(cloud: Cloud, deps: Deps): Promise<number> {
  // No account on this cloud yet (#580 D): nothing to apply, test or destroy. An account set up in part still fails
  // below, naming each variable it lacks.
  if (noAccount(cloud, deps.env, { secrets: false })) return skipRun(cloud, deps)
  const problems = checkVariables(cloud, deps.env, { secrets: false })
  if (problems.length) {
    for (const p of problems) deps.print(`::error title=Conformance variables::${p} (docs/cloud/infrastructure.md, "Conformance runs")`)
    return 1
  }
  const run = runName(deps.env.GITHUB_RUN_ID ?? '', deps.env.GITHUB_RUN_ATTEMPT ?? '')
  const expires = expiresAt(deps.now())
  let deployer: string[] = []
  if (cloud === 'azure') {
    try {
      deployer = [await ownAddress(deps.fetch)]
    } catch (error) {
      deps.print(`::error title=Conformance variables::The job's own address, which the run's Key Vault firewall admits, is unknown: ${(error as Error).message}`)
      return 1
    }
  }
  const file = join(workDir(deps.env), `${cloud}.tfvars.json`)
  write(file, `${JSON.stringify(tfvars(cloud, deps.env, run, expires, deployer), null, 2)}\n`)
  exportEnv(deps.env, { NEXGILE_CONFORMANCE_RUN: run, NEXGILE_CONFORMANCE_ENV: `conf${run}`, NEXGILE_CONFORMANCE_EXPIRES: expires, NEXGILE_CONFORMANCE_TFVARS: file })
  setOutputs(deps.env, { account: 'set' satisfies AccountOutput })
  deps.print(`Conformance run conf${run} on ${cloud}; it expires at ${expires}.`)
  return 0
}

async function login(cloud: Cloud, deps: Deps): Promise<number> {
  const env = deps.env
  // The clean-up job logs in first, with no prepare before it: the login checks what it reads itself, so an account
  // not set up yet names each missing variable instead of writing GCP credentials from empty values or asking Entra
  // for a tenant called "v2.0". With none of them set, the job has no account to log in to on this cloud, and nothing
  // a run could have left there: it skips the cloud. In a conformance run, prepare has decided already: it skipped a
  // cloud with no account (NEXGILE_CONFORMANCE_SKIPPED, and its notice said so), or it checked every variable and
  // exported NEXGILE_CONFORMANCE_RUN, so a login after it never skips and names what is missing. The secret is the
  // login's alone: with it set and the cloud's variables not, the account is set up in part and the login fails.
  if (!value(env, 'NEXGILE_CONFORMANCE_RUN') && noAccount(cloud, env)) {
    const skipped = value(env, 'NEXGILE_CONFORMANCE_SKIPPED') === 'no-account'
    deps.print(skipped ? `No conformance account on ${cloud}: nothing to log in to.` : `::notice title=Conformance login::${noAccountText(cloud)}`)
    return 0
  }
  const own = new Set(VARIABLES[cloud].map((v) => v.name))
  const problems = checkVariables(cloud, env).filter((p) => own.has(p.slice(0, p.indexOf(' '))))
  if (problems.length) {
    for (const p of problems) fail(deps, `${p} (docs/cloud/infrastructure.md, "Conformance runs")`, '')
    return 1
  }
  const dir = join(workDir(env), 'credentials')
  if (cloud === 'gcp') {
    mask(deps, env.ACTIONS_ID_TOKEN_REQUEST_TOKEN ?? '')
    const file = join(dir, 'gcp.json')
    write(file, JSON.stringify(gcpCredentials(value(env, 'NEXGILE_CONFORMANCE_GCP_WORKLOAD_PROVIDER'), value(env, 'NEXGILE_CONFORMANCE_GCP_SERVICE_ACCOUNT'), env)))
    exportEnv(env, { GOOGLE_APPLICATION_CREDENTIALS: file, CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE: file, CLOUDSDK_CORE_PROJECT: value(env, 'NEXGILE_CONFORMANCE_GCP_PROJECT') })
    deps.print('GCP: Workload Identity Federation credentials written for OpenTofu and gcloud.')
    return 0
  }
  if (cloud === 'azure') {
    exportEnv(env, azureProviderEnv(env))
    const jwt = await githubToken(AZURE_AUDIENCE, env, deps.fetch)
    mask(deps, jwt)
    const r = deps.run(['az', 'login', '--service-principal', '--username', value(env, 'NEXGILE_CONFORMANCE_AZURE_CLIENT_ID'), '--tenant', value(env, 'NEXGILE_CONFORMANCE_AZURE_TENANT_ID'), '--federated-token', jwt, '--output', 'none'])
    if (r.status !== 0) return fail(deps, 'az login with the federated token failed', r.stderr)
    const s = deps.run(['az', 'account', 'set', '--subscription', value(env, 'NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID')])
    if (s.status !== 0) return fail(deps, 'az account set failed', s.stderr)
    deps.print('Azure: OpenTofu uses the OIDC token; az is logged in with it.')
    return 0
  }
  mask(deps, value(env, 'NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET'))
  const jwt = await githubToken(value(env, 'NEXGILE_CONFORMANCE_OCI_DOMAIN_URL').replace(/:443$/, ''), env, deps.fetch)
  mask(deps, jwt)
  const keys = ociKeyPair()
  const { url, init } = ociExchangeRequest(env, jwt, keys.publicKey)
  const response = await deps.fetch(url, init)
  if (!response.ok) return fail(deps, `the identity domain's token exchange answered ${response.status}`, '')
  const upst = ((await response.json()) as { token?: unknown }).token
  if (typeof upst !== 'string' || !upst) return fail(deps, "the identity domain's token exchange answered without a token", '')
  mask(deps, upst)
  const ociDir = join(deps.home, '.oci', OCI_PROFILE)
  write(join(ociDir, 'key.pem'), keys.privatePem)
  write(join(ociDir, 'token'), upst)
  write(join(deps.home, '.oci', 'config'), ociProfile(env, ociDir))
  deps.print(`OCI: session token profile ${OCI_PROFILE} written (it lasts an hour).`)
  return 0
}

function fail(deps: Deps, what: string, stderr: string): number {
  deps.print(`::error title=Conformance login::${what}${stderr ? `: ${stderr.trim().split('\n').at(-1)}` : ''}`)
  return 1
}

function report(cloud: Cloud, deps: Deps, name: string, results: SuiteResult[], extra: Record<string, unknown> = {}) {
  const envName = deps.env.NEXGILE_CONFORMANCE_ENV ?? ''
  const dir = join(workDir(deps.env), 'reports', cloud)
  write(join(dir, `${name}.json`), `${JSON.stringify({ cloud, env: envName, results, ...extra }, null, 2)}\n`, 0o644)
  const text = summary(cloud, envName, results)
  write(join(dir, `${name}.md`), text, 0o644)
  if (deps.env.GITHUB_STEP_SUMMARY) appendFileSync(deps.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  for (const r of results) deps.print(`${r.status.padEnd(7)} ${r.title}: ${r.detail}`)
}

async function suites(cloud: Cloud, outputsFile: string, deps: Deps): Promise<number> {
  const envName = deps.env.NEXGILE_CONFORMANCE_ENV ?? ''
  const outputs = (existsSync(outputsFile) ? JSON.parse(readFileSync(outputsFile, 'utf8') || '{}') : {}) as Outputs
  const results = [infrastructureSuite(envName, outputs), ...waitingResults()]
  report(cloud, deps, 'suites', results)
  return results.some((r) => r.status === 'failed') ? 1 : 0
}

async function leftovers(cloud: Cloud, deps: Deps, attempts = 10): Promise<number> {
  const expires = deps.env.NEXGILE_CONFORMANCE_EXPIRES ?? ''
  if (!expires) return fail(deps, 'NEXGILE_CONFORMANCE_EXPIRES is not set (prepare did not run)', '')
  const argv = leftoverCommand(cloud, deps.env, expires, deps.env.NEXGILE_CONFORMANCE_ENV ?? '')
  let found: Leftovers = { left: [], scheduled: [] }
  // The listings are indexes that lag a destroy by a few minutes: look again until nothing is left.
  for (let i = 1; i <= attempts; i++) {
    const r = deps.run(argv)
    if (r.status !== 0) return fail(deps, `${argv.slice(0, 3).join(' ')} failed`, r.stderr)
    found = parseLeftovers(cloud, r.stdout)
    if (cloud === 'azure') {
      const group = deps.run(['az', 'group', 'exists', '--name', `nexgile-${deps.env.NEXGILE_CONFORMANCE_ENV ?? ''}`])
      if (group.stdout.trim() === 'true') found.left.push(`resource group nexgile-${deps.env.NEXGILE_CONFORMANCE_ENV}`)
    }
    if (cloud === 'oci') {
      // OCI Search does not index dynamic groups: the run's one is looked up by its tag.
      const argv = ociDynamicGroupsCommand(deps.env)
      const groups = deps.run(argv)
      if (groups.status !== 0) return fail(deps, `${argv.slice(0, 4).join(' ')} failed`, groups.stderr)
      found.left.push(...ociDynamicGroupsLeft(groups.stdout, expires))
    }
    if (found.left.length === 0 || i === attempts) break
    await deps.sleep(60_000)
  }
  const title = `Nothing tagged with this run's expiry is left (${cloud}'s own listing)`
  const scheduled = found.scheduled.length ? `; scheduled for deletion by the cloud: ${found.scheduled.length}` : ''
  const result: SuiteResult = found.left.length
    ? { id: 'leftovers', title, status: 'failed', detail: `left: ${found.left.join(', ')}${scheduled}` }
    : { id: 'leftovers', title, status: 'passed', detail: `nothing left${scheduled}` }
  report(cloud, deps, 'leftovers', [result], { scheduled: found.scheduled })
  return found.left.length ? 1 : 0
}

export async function main(argv: string[], deps: Deps = defaultDeps): Promise<number> {
  const [command, cloud, ...rest] = argv
  if (!command || !cloud || !isCloud(cloud)) {
    deps.print('usage: cloud-conformance.ts prepare|login|suites|leftovers <gcp|azure|oci> [--outputs <file>]')
    return 2
  }
  try {
    switch (command) {
      case 'prepare':
        return await prepare(cloud, deps)
      case 'login':
        return await login(cloud, deps)
      case 'suites': {
        const i = rest.indexOf('--outputs')
        return await suites(cloud, i >= 0 ? rest[i + 1] ?? '' : join(workDir(deps.env), 'outputs.json'), deps)
      }
      case 'leftovers':
        return await leftovers(cloud, deps)
      default:
        deps.print(`unknown command ${command}`)
        return 2
    }
  } catch (error) {
    deps.print(`::error title=Conformance::${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
