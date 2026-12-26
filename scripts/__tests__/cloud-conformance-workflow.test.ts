/**
 * OPS-17 step 3: .github/workflows/cloud-conformance.yml runs on each cloud by its OIDC federation (no stored cloud
 * key), applies infra/tofu/envs/conformance-<cloud>, runs the suites, destroys even after a failure, checks the cloud
 * lists nothing of the run, and attaches the reports; scripts/ci/cloud-conformance.ts does the work, tested here with
 * fakes for GitHub, the clouds and their CLIs.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { createPublicKey } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { checkWorkflow, loadWorkflows } from '../ci/workflow-rules.ts'
import {
  AZURE_AUDIENCE,
  CLOUDS,
  OWN_ADDRESS_URL,
  type Cloud,
  type Deps,
  type Env,
  WAITING_SUITES,
  azureProviderEnv,
  checkOutputs,
  checkVariables,
  expiresAt,
  gcpCredentials,
  gcpLabelValue,
  leftoverCommand,
  main,
  ociExchangeRequest,
  ociKeyPair,
  ociDynamicGroupsCommand,
  ociDynamicGroupsLeft,
  ociProfile,
  ownAddress,
  parseLeftovers,
  runName,
  tfvars,
  variablesOf,
} from '../ci/cloud-conformance.ts'

const ROOT = resolve(import.meta.dir, '../..')
const FILE = '.github/workflows/cloud-conformance.yml'
const text = readFileSync(join(ROOT, FILE), 'utf8')

interface Step {
  id?: string
  name?: string
  run?: string
  uses?: string
  if?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
}
interface Job {
  if?: string
  'runs-on'?: string
  'timeout-minutes'?: number
  environment?: string
  permissions?: Record<string, string>
  concurrency?: { group: string; 'cancel-in-progress': boolean }
  strategy?: { 'fail-fast'?: boolean; matrix?: { cloud: string } }
  env?: Record<string, string>
  steps: Step[]
}
const workflow = yaml.load(text) as {
  on: Record<string, unknown>
  permissions: Record<string, string>
  jobs: Record<string, Job>
}
const job = workflow.jobs.conformance!
const step = (name: string) => {
  const found = job.steps.find((s) => s.name === name)
  if (!found) throw new Error(`no step ${name}`)
  return found
}

/** Only its owner may read the file. Windows keeps no POSIX permission bits (each file reads 0o666), and the workflow runs on ubuntu-latest (DSK-06). */
function expectOwnerOnly(file: string): void {
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
}

// A workspace of fixtures: RUNNER_TEMP, GITHUB_ENV, GITHUB_STEP_SUMMARY and a home for ~/.oci.
const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'conformance-'))
  dirs.push(dir)
  return { dir, githubEnv: join(dir, 'github-env'), summaryFile: join(dir, 'summary.md'), home: join(dir, 'home') }
}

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
  NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET: 'client-secret-for-tests',
  GITHUB_RUN_ID: '12345678901',
  GITHUB_RUN_ATTEMPT: '1',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.actions.example.invalid/request?api-version=2.0',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token-for-tests',
}

interface Fake {
  deps: Deps
  printed: string[]
  ran: string[][]
  fetched: Array<{ url: string; init?: RequestInit }>
  slept: number
}
function fake(env: Env, options: { responses?: Response[]; run?: (argv: string[]) => { status: number; stdout: string; stderr: string } } = {}): Fake {
  const f: Fake = { deps: undefined as unknown as Deps, printed: [], ran: [], fetched: [], slept: 0 }
  const responses = [...(options.responses ?? [])]
  f.deps = {
    env,
    now: () => new Date('2026-12-03T09:00:00.250Z'),
    fetch: (async (url: string, init?: RequestInit) => {
      f.fetched.push({ url, init })
      return responses.shift() ?? new Response('no more responses', { status: 500 })
    }) as unknown as typeof fetch,
    run: (argv) => {
      f.ran.push(argv)
      return options.run ? options.run(argv) : { status: 0, stdout: '', stderr: '' }
    },
    sleep: async (ms) => {
      f.slept += ms
    },
    home: env.HOME_FOR_TESTS ?? tmpdir(),
    print: (line) => f.printed.push(line),
  }
  return f
}

/** The variables an environment declares, and those without a default (envs/conformance-<cloud>/variables.tf). */
function declared(cloud: Cloud): { all: string[]; required: string[] } {
  const text = readFileSync(join(ROOT, 'infra/tofu/envs', `conformance-${cloud}`, 'variables.tf'), 'utf8')
  const blocks = text.split(/^variable "/m).slice(1)
  const all = blocks.map((b) => b.slice(0, b.indexOf('"')))
  const required = blocks.filter((b) => !/^\s{2}default\s*=/m.test(b)).map((b) => b.slice(0, b.indexOf('"')))
  return { all, required }
}
const tfvarsFileKeys = (cloud: Cloud) =>
  [...readFileSync(join(ROOT, 'infra/tofu/envs', `conformance-${cloud}`, 'terraform.tfvars'), 'utf8').matchAll(/^(\w+)\s*=/gm)].map((m) => m[1]!)

// A scheduled run's environment before any account exists: only what GitHub gives every job.
const UNSET: Env = { GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', ACTIONS_ID_TOKEN_REQUEST_URL: GOOD.ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN: GOOD.ACTIONS_ID_TOKEN_REQUEST_TOKEN }
const own = (cloud: Cloud) => variablesOf(cloud).filter((v) => v.name.includes(`_${cloud.toUpperCase()}_`))
const nothingDone = (f: Fake, ws: ReturnType<typeof workspace>, cloud: Cloud) => {
  expect({ fetched: f.fetched, ran: f.ran }).toEqual({ fetched: [], ran: [] })
  expect(existsSync(join(ws.dir, cloud, 'conformance', 'credentials'))).toBe(false)
  expect(existsSync(join(ws.dir, cloud, 'home', '.oci'))).toBe(false)
}

describe('the workflow', () => {
  test('follows the repository rules (FND-02)', () => {
    const [loaded] = loadWorkflows(join(ROOT, '.github/workflows'), ROOT).filter((w) => w.path === FILE)
    expect(checkWorkflow(loaded!)).toEqual([])
  })

  test('runs weekly and by hand, never on pull requests or pushes', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch'])
    const dispatch = workflow.on.workflow_dispatch as { inputs: { cloud: { options: string[]; default: string } } }
    expect(dispatch.inputs.cloud.options).toEqual(['all', ...CLOUDS])
    expect(dispatch.inputs.cloud.default).toBe('all')
    expect((workflow.on.schedule as Array<{ cron: string }>)[0]!.cron).toMatch(/^\d+ \d+ \* \* [0-6]$/)
  })

  test('only the job may ask for an OIDC token, in the conformance environment, one run per cloud, never cancelled', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write' })
    expect(job.environment).toBe('conformance')
    expect(job.concurrency).toEqual({ group: 'cloud-conformance-${{ matrix.cloud }}', 'cancel-in-progress': false })
    expect(job.strategy?.['fail-fast']).toBe(false)
    expect(job.strategy?.matrix?.cloud).toContain(JSON.stringify(CLOUDS))
    expect(job['timeout-minutes']).toBeGreaterThanOrEqual(120)
    expect(job.if).toContain("github.repository == 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'")
  })

  test('reads no stored cloud key: the one secret is the OCI token-exchange client, and only the login steps get it', () => {
    const secrets = [...text.matchAll(/secrets\.(\w+)/g)].map((m) => m[1])
    expect(new Set(secrets)).toEqual(new Set(['NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET']))
    const withSecret = job.steps.filter((s) => JSON.stringify(s.env ?? {}).includes('secrets.')).map((s) => s.name)
    expect(withSecret).toEqual(['Log in with the job\'s OIDC token', 'Log in again for the destroy'])
    expect(JSON.stringify(job.env)).not.toContain('secrets.')
    expect(text).not.toMatch(/ARM_CLIENT_SECRET|GOOGLE_CREDENTIALS|AWS_SECRET_ACCESS_KEY|OCI_PRIVATE_KEY|private_key_path/)
  })

  test('passes exactly the variables the script checks', () => {
    const fromVars = [...text.matchAll(/vars\.(\w+)/g)].map((m) => m[1]!).sort()
    const checked = [...new Set(CLOUDS.flatMap((c) => variablesOf(c)).filter((v) => !v.secret).map((v) => v.name))].sort()
    expect(fromVars).toEqual(checked)
    for (const name of [...checked, 'NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET']) expect(text).toContain(name)
  })

  test('prepares, logs in, applies, runs the suites, then destroys and checks for leftovers even after a failure', () => {
    const names = job.steps.map((s) => s.name ?? s.uses)
    const order = ['Check the variables and name the run', "Log in with the job's OIDC token", 'Apply', 'Suites', 'Log in again for the destroy', 'Destroy, even after a failure', 'Nothing of the run is left', 'Forget the credentials', 'Attach the reports']
    expect(names.filter((n) => order.includes(n!))).toEqual(order)
    for (const name of ['Log in again for the destroy', 'Destroy, even after a failure', 'Nothing of the run is left']) {
      expect(step(name).if).toBe("always() && steps.prepare.outputs.account == 'set'")
    }
    for (const name of ['Apply', 'Suites']) expect(step(name).if).toBe("steps.prepare.outputs.account == 'set'")
    expect(step('Forget the credentials').if).toBe('always()')
    expect(step('Attach the reports').if).toBe('always()')
    expect(step('Check the variables and name the run').id).toBe('prepare')
    expect(step('Apply').run).toContain('apply -auto-approve -var-file="$NEXGILE_CONFORMANCE_TFVARS"')
    expect(step('Destroy, even after a failure').run).toContain('init')
    expect(step('Destroy, even after a failure').run).toContain('destroy -auto-approve -var-file="$NEXGILE_CONFORMANCE_TFVARS"')
    expect(step('Attach the reports').with?.path).toBe('${{ runner.temp }}/conformance/reports/')
    for (const cloud of CLOUDS) expect(existsSync(join(ROOT, 'infra/tofu/envs', `conformance-${cloud}`))).toBe(true)
    expect(job.env?.ENV_DIR).toBe('infra/tofu/envs/conformance-${{ matrix.cloud }}')
  })

  test('with no account on the cloud, only prepare, the login and the reports run: nothing is installed, applied or destroyed', () => {
    const names = job.steps.map((s) => s.name ?? s.uses!)
    const prepareAt = names.indexOf('Check the variables and name the run')
    // prepare decides before anything is installed for the cloud.
    expect(names.slice(0, prepareAt).every((n) => n.startsWith('actions/checkout@') || n.startsWith('oven-sh/setup-bun@'))).toBe(true)
    const account = "steps.prepare.outputs.account == 'set'"
    const runWithout = job.steps.slice(prepareAt + 1).filter((s) => !(s.if ?? '').includes(account)).map((s) => s.name)
    expect(runWithout).toEqual(["Log in with the job's OIDC token", 'Forget the credentials', 'Attach the reports'])
    // The login is the one step with the OCI client's secret: it fails an account set up in part (the tests under
    // "a cloud with no account"); it has no condition of its own, so it runs only after prepare passed.
    expect(step("Log in with the job's OIDC token").if).toBeUndefined()
    for (const s of job.steps.slice(prepareAt + 1).filter((s) => /\btofu\b|oci-cli|cloud-conformance\.ts (suites|leftovers)/.test(s.run ?? ''))) {
      expect({ step: s.name, if: s.if }).toEqual({ step: s.name, if: expect.stringContaining(account) })
    }
    expect(step('Install the OCI CLI (for the leftover listing)').if).toBe(`matrix.cloud == 'oci' && ${account}`)
  })

  test('installs the OpenTofu release infra/tofu pins, checked against its SHA-256', () => {
    const pinned = readFileSync(join(ROOT, 'infra/tofu/versions.tf'), 'utf8').match(/required_version\s*=\s*"([^"]+)"/)![1]
    const install = step(`Install OpenTofu ${pinned} (infra/tofu/versions.tf)`).run!
    expect(install).toContain(`/v${pinned}/tofu_${pinned}_linux_amd64.zip`)
    expect(install).toMatch(/echo "[0-9a-f]{64} {2}\$RUNNER_TEMP\/tofu\.zip" \| sha256sum --check --strict/)
    expect(step('Install the OCI CLI (for the leftover listing)').run).toMatch(/^pipx install oci-cli==\d+\.\d+\.\d+$/)
  })
})

describe('the run', () => {
  test('is six lowercase letters and digits, its own per run and per attempt', () => {
    const a = runName('12345678901', '1')
    expect(a).toMatch(/^[a-z0-9]{6}$/)
    expect(runName('12345678901', '1')).toBe(a)
    expect(runName('12345678901', '2')).not.toBe(a)
    expect(runName('12345678902', '1')).not.toBe(a)
    expect(() => runName('', '1')).toThrow('GITHUB_RUN_ID')
    expect(() => runName('12', 'x')).toThrow('GITHUB_RUN_ID')
  })

  test('expires 24 hours on, in the form the environments accept', () => {
    expect(expiresAt(new Date('2026-12-03T09:00:00.750Z'))).toBe('2026-12-04T09:00:00Z')
    expect(expiresAt(new Date('2026-12-31T23:30:05Z'))).toBe('2027-01-01T23:30:05Z')
    expect(gcpLabelValue('2026-12-04T09:00:00Z')).toBe('2026-12-04t09_00_00z')
  })
})

describe('the variables', () => {
  test('each missing or malformed one is named, and no value is repeated', () => {
    for (const cloud of CLOUDS) {
      expect(checkVariables(cloud, GOOD)).toEqual([])
      const missing = checkVariables(cloud, {})
      expect(missing).toHaveLength(variablesOf(cloud).length)
      expect(missing.every((m) => m.includes(' is not set: '))).toBe(true)
    }
    const bad = { ...GOOD, NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID: 'not-a-guid', NEXGILE_CONFORMANCE_BUDGET_USD: '0' }
    const problems = checkVariables('azure', bad)
    expect(problems).toEqual([
      expect.stringContaining('NEXGILE_CONFORMANCE_BUDGET_USD is not in the expected form'),
      expect.stringContaining('NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID is not in the expected form'),
    ])
    expect(problems.join()).not.toContain('not-a-guid')
    const secret = checkVariables('oci', { ...GOOD, NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET: 'short' })
    expect(secret).toEqual([expect.stringContaining('NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET is not in the expected form')])
    expect(secret.join()).not.toContain('short')
  })

  test("the run's tfvars set only variables the environment declares, and with terraform.tfvars every one it requires", () => {
    for (const cloud of CLOUDS) {
      const vars = tfvars(cloud, GOOD, 'ab12cd', '2026-12-04T09:00:00Z')
      const { all, required } = declared(cloud)
      expect({ cloud, undeclared: Object.keys(vars).filter((k) => !all.includes(k)) }).toEqual({ cloud, undeclared: [] })
      const given = new Set([...Object.keys(vars), ...tfvarsFileKeys(cloud)])
      expect({ cloud, unset: required.filter((r) => !given.has(r)) }).toEqual({ cloud, unset: [] })
      expect(vars).toMatchObject({ run: 'ab12cd', expires_at: '2026-12-04T09:00:00Z', monthly_budget_usd: 300, alert_recipients: ['ops@example.invalid', 'oncall@example.invalid'] })
    }
    expect(tfvars('gcp', GOOD, 'ab12cd', 'x')).toMatchObject({ project: 'nexgile-conformance', admin_identities: ['serviceAccount:conformance@nexgile-conformance.iam.gserviceaccount.com'] })
    expect(tfvars('azure', GOOD, 'ab12cd', 'x')).toMatchObject({ subscription_id: '22222222-2222-2222-2222-222222222222', admin_identities: ['44444444-4444-4444-4444-444444444444'] })
    expect(tfvars('oci', GOOD, 'ab12cd', 'x')).toMatchObject({
      oci: { tenancy_id: 'ocid1.tenancy.oc1..aaaaaaaatenancy', compartment_id: 'ocid1.compartment.oc1..aaaaaaaaconformance', region: 'us-ashburn-1' },
      admin_identities: ['ocid1.group.oc1..aaaaaaaaconformance'],
    })
  })

  test('prepare refuses without them, and otherwise writes the tfvars and exports the run', async () => {
    const ws = workspace()
    // One of the cloud's variables set: an account set up in part (with none set, prepare skips the cloud, below).
    const missing = fake({ GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', RUNNER_TEMP: ws.dir, NEXGILE_CONFORMANCE_GCP_PROJECT: GOOD.NEXGILE_CONFORMANCE_GCP_PROJECT })
    expect(await main(['prepare', 'gcp'], missing.deps)).toBe(1)
    expect(missing.printed.every((l) => l.startsWith('::error title=Conformance variables::'))).toBe(true)
    expect(missing.printed).toHaveLength(variablesOf('gcp').length - 1)

    const ok = fake({ ...GOOD, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv })
    expect(await main(['prepare', 'oci'], ok.deps)).toBe(0)
    const run = runName(GOOD.GITHUB_RUN_ID!, '1')
    const file = join(ws.dir, 'conformance', 'oci.tfvars.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(tfvars('oci', GOOD, run, '2026-12-04T09:00:00Z'))
    expectOwnerOnly(file)
    expect(readFileSync(ws.githubEnv, 'utf8')).toBe(
      `NEXGILE_CONFORMANCE_RUN=${run}\nNEXGILE_CONFORMANCE_ENV=conf${run}\nNEXGILE_CONFORMANCE_EXPIRES=2026-12-04T09:00:00Z\nNEXGILE_CONFORMANCE_TFVARS=${file}\n`,
    )
    expect(ok.printed.join('\n')).not.toContain('client-secret-for-tests')
    expect(await main(['prepare', 'aws'], ok.deps)).toBe(2)
  })

  test("on Azure, prepare records the job's own address, which the run's Key Vault firewall admits, or stops", async () => {
    const ws = workspace()
    const ok = fake({ ...GOOD, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv }, { responses: [new Response('203.0.113.7\n')] })
    expect(await main(['prepare', 'azure'], ok.deps)).toBe(0)
    expect(ok.fetched.map((f) => f.url)).toEqual([OWN_ADDRESS_URL])
    const run = runName(GOOD.GITHUB_RUN_ID!, '1')
    const written = JSON.parse(readFileSync(join(ws.dir, 'conformance', 'azure.tfvars.json'), 'utf8'))
    expect(written).toEqual(tfvars('azure', GOOD, run, '2026-12-04T09:00:00Z', ['203.0.113.7/32']))
    expect(written.deployer_cidrs).toEqual(['203.0.113.7/32'])

    for (const response of [new Response('down', { status: 503 }), new Response('<html>blocked</html>'), new Response('203.0.113.999')]) {
      const failed = fake({ ...GOOD, RUNNER_TEMP: join(ws.dir, 'failed'), GITHUB_ENV: ws.githubEnv }, { responses: [response] })
      expect(await main(['prepare', 'azure'], failed.deps)).toBe(1)
      expect(failed.printed.at(-1)).toStartWith("::error title=Conformance variables::The job's own address, which the run's Key Vault firewall admits, is unknown:")
      expect(existsSync(join(ws.dir, 'failed', 'conformance', 'azure.tfvars.json'))).toBe(false)
    }

    const gcp = fake({ ...GOOD, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv })
    expect(await main(['prepare', 'gcp'], gcp.deps)).toBe(0)
    expect(gcp.fetched).toEqual([])
  })

  test('the own address is one IPv4 address, as a /32', async () => {
    const answer = (text: string, status = 200) => (async () => new Response(text, { status })) as unknown as typeof fetch
    expect(await ownAddress(answer(' 198.51.100.20\n'))).toBe('198.51.100.20/32')
    await expect(ownAddress(answer('2001:db8::1'))).rejects.toThrow('did not answer with an IPv4 address')
    await expect(ownAddress(answer('198.51.100.20, 203.0.113.7'))).rejects.toThrow('did not answer with an IPv4 address')
    await expect(ownAddress(answer('', 500))).rejects.toThrow(`${OWN_ADDRESS_URL} answered 500`)
  })

  test("prepare runs without the OCI client's secret, which only the login steps get, and the login names it", async () => {
    const ws = workspace()
    const { NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET: _secret, ...withoutSecret } = GOOD
    expect(checkVariables('oci', withoutSecret, { secrets: false })).toEqual([])
    expect(checkVariables('oci', withoutSecret)).toEqual([expect.stringContaining('NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET is not set')])
    const f = fake({ ...withoutSecret, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv })
    expect(await main(['prepare', 'oci'], f.deps)).toBe(0)
    const login = fake({ ...withoutSecret, RUNNER_TEMP: ws.dir, HOME_FOR_TESTS: join(ws.dir, 'no-secret-home') })
    expect(await main(['login', 'oci'], login.deps)).toBe(1)
    expect(login.printed.at(-1)).toStartWith('::error title=Conformance login::NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET is not set')
    expect(login.fetched).toEqual([])
  })
})

describe('logins', () => {
  test("GCP: an external_account file that fetches the job's token for the provider's audience and impersonates the service account", async () => {
    const credentials = gcpCredentials(GOOD.NEXGILE_CONFORMANCE_GCP_WORKLOAD_PROVIDER!, GOOD.NEXGILE_CONFORMANCE_GCP_SERVICE_ACCOUNT!, GOOD)
    expect(credentials).toEqual({
      type: 'external_account',
      audience: '//iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/github/providers/nexgile-opencode',
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: 'https://sts.googleapis.com/v1/token',
      service_account_impersonation_url:
        'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/conformance@nexgile-conformance.iam.gserviceaccount.com:generateAccessToken',
      credential_source: {
        url: `${GOOD.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent('https://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/github/providers/nexgile-opencode')}`,
        headers: { Authorization: 'Bearer request-token-for-tests' },
        format: { type: 'json', subject_token_field_name: 'value' },
      },
    })
    const ws = workspace()
    const f = fake({ ...GOOD, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv })
    expect(await main(['login', 'gcp'], f.deps)).toBe(0)
    const file = join(ws.dir, 'conformance', 'credentials', 'gcp.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(credentials)
    expectOwnerOnly(file)
    expect(f.printed[0]).toBe('::add-mask::request-token-for-tests')
    expect(readFileSync(ws.githubEnv, 'utf8')).toBe(`GOOGLE_APPLICATION_CREDENTIALS=${file}\nCLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=${file}\nCLOUDSDK_CORE_PROJECT=nexgile-conformance\n`)
  })

  test('Azure: the provider uses OIDC itself; az logs in with a federated token, masked first', async () => {
    expect(azureProviderEnv(GOOD)).toEqual({
      ARM_USE_OIDC: 'true',
      ARM_CLIENT_ID: '33333333-3333-3333-3333-333333333333',
      ARM_TENANT_ID: '11111111-1111-1111-1111-111111111111',
      ARM_SUBSCRIPTION_ID: '22222222-2222-2222-2222-222222222222',
    })
    const ws = workspace()
    const f = fake({ ...GOOD, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv }, { responses: [Response.json({ value: 'github-jwt' })] })
    expect(await main(['login', 'azure'], f.deps)).toBe(0)
    expect(f.fetched[0]!.url).toBe(`${GOOD.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(AZURE_AUDIENCE)}`)
    expect((f.fetched[0]!.init!.headers as Record<string, string>).Authorization).toBe('Bearer request-token-for-tests')
    expect(f.printed[0]).toBe('::add-mask::github-jwt')
    expect(f.ran[0]).toEqual(['az', 'login', '--service-principal', '--username', '33333333-3333-3333-3333-333333333333', '--tenant', '11111111-1111-1111-1111-111111111111', '--federated-token', 'github-jwt', '--output', 'none'])
    expect(f.ran[1]).toEqual(['az', 'account', 'set', '--subscription', '22222222-2222-2222-2222-222222222222'])
    expect(readFileSync(ws.githubEnv, 'utf8')).toContain('ARM_USE_OIDC=true\n')

    const refused = fake({ ...GOOD, RUNNER_TEMP: ws.dir }, { responses: [Response.json({ value: 'github-jwt' })], run: () => ({ status: 1, stdout: '', stderr: 'AADSTS700213: No matching federated identity record found' }) })
    expect(await main(['login', 'azure'], refused.deps)).toBe(1)
    expect(refused.printed.at(-1)).toBe('::error title=Conformance login::az login with the federated token failed: AADSTS700213: No matching federated identity record found')
  })


  test("no account on a cloud yet: the clean-up job's login skips it with one notice, and calls, runs and writes nothing", async () => {
    const ws = workspace()
    for (const cloud of CLOUDS) {
      // The shared budget variables are no cloud's account, and blank values are unset values.
      const blanks = Object.fromEntries(own(cloud).map((v) => [v.name, '  ']))
      for (const env of [UNSET, { ...UNSET, NEXGILE_CONFORMANCE_BUDGET_USD: '300', NEXGILE_CONFORMANCE_ALERT_EMAILS: 'ops@example.invalid' }, { ...UNSET, ...blanks }]) {
        const f = fake({ ...env, RUNNER_TEMP: join(ws.dir, cloud), GITHUB_ENV: ws.githubEnv, HOME_FOR_TESTS: join(ws.dir, cloud, 'home') })
        expect(await main(['login', cloud], f.deps)).toBe(0)
        expect(f.printed).toEqual([
          `::notice title=Conformance login::No conformance account on ${cloud} yet: none of ${own(cloud)
            .filter((v) => !v.secret)
            .map((v) => v.name)
            .join(', ')} is set, so this job skips ${cloud} (docs/cloud/infrastructure.md, "Conformance runs")`,
        ])
        nothingDone(f, ws, cloud)
      }
    }
    expect(existsSync(ws.githubEnv)).toBe(false)
  })

  test('an account set up in part: the login names each variable its cloud lacks, and calls, runs and writes nothing', async () => {
    const ws = workspace()
    for (const cloud of CLOUDS) {
      // Any one of the cloud's variables set, the OCI secret included, is an account being set up, not no account.
      for (const set of own(cloud)) {
        const f = fake({ ...UNSET, [set.name]: GOOD[set.name], RUNNER_TEMP: join(ws.dir, cloud), GITHUB_ENV: ws.githubEnv, HOME_FOR_TESTS: join(ws.dir, cloud, 'home') })
        expect(await main(['login', cloud], f.deps)).toBe(1)
        const missing = own(cloud).filter((v) => v.name !== set.name).map((v) => v.name)
        expect(f.printed).toEqual(missing.map((n) => expect.stringMatching(new RegExp(`^::error title=Conformance login::${n} is not set: .+ \\(docs/cloud/infrastructure\\.md, "Conformance runs"\\)$`))))
        expect(f.printed.join('\n')).not.toContain('BUDGET_USD')
        expect(f.printed.join('\n')).not.toContain(GOOD[set.name]!)
        nothingDone(f, ws, cloud)
      }
    }
    expect(existsSync(ws.githubEnv)).toBe(false)
  })

  test('a login after prepare, in a conformance run, never skips: with nothing set it names every variable its cloud lacks', async () => {
    const ws = workspace()
    for (const cloud of CLOUDS) {
      const f = fake({ ...UNSET, NEXGILE_CONFORMANCE_RUN: '1x1', RUNNER_TEMP: join(ws.dir, cloud), GITHUB_ENV: ws.githubEnv, HOME_FOR_TESTS: join(ws.dir, cloud, 'home') })
      expect(await main(['login', cloud], f.deps)).toBe(1)
      expect(f.printed).toEqual(own(cloud).map((v) => expect.stringMatching(new RegExp(`^::error title=Conformance login::${v.name} is not set: `))))
      nothingDone(f, ws, cloud)
    }
    expect(existsSync(ws.githubEnv)).toBe(false)
  })

  test('a malformed variable: the login names it without its value, and calls and runs nothing', async () => {
    const ws = workspace()
    const malformed = fake({ ...GOOD, NEXGILE_CONFORMANCE_AZURE_TENANT_ID: 'v2.0', RUNNER_TEMP: ws.dir }, { responses: [Response.json({ value: 'github-jwt' })] })
    expect(await main(['login', 'azure'], malformed.deps)).toBe(1)
    expect(malformed.printed).toHaveLength(1)
    expect(malformed.printed[0]).toStartWith('::error title=Conformance login::NEXGILE_CONFORMANCE_AZURE_TENANT_ID is not in the expected form:')
    expect(malformed.printed[0]).not.toContain('v2.0')
    expect({ fetched: malformed.fetched, ran: malformed.ran }).toEqual({ fetched: [], ran: [] })
  })

  test("without id-token: write there is no token, and the login says what the job needs", async () => {
    const f = fake({ ...GOOD, ACTIONS_ID_TOKEN_REQUEST_URL: undefined })
    expect(await main(['login', 'azure'], f.deps)).toBe(1)
    expect(f.printed.at(-1)).toBe('::error title=Conformance::No GitHub OIDC token: the job needs permissions: id-token: write')
  })

  test("OCI: the job's token is exchanged for a session token that carries the run's own public key", async () => {
    const keys = ociKeyPair()
    expect(keys.privatePem).toStartWith('-----BEGIN PRIVATE KEY-----')
    const publicKey = createPublicKey({ key: Buffer.from(keys.publicKey, 'base64'), format: 'der', type: 'spki' })
    expect(publicKey.asymmetricKeyType).toBe('rsa')
    expect(publicKey.asymmetricKeyDetails?.modulusLength).toBe(2048)

    const { url, init } = ociExchangeRequest(GOOD, 'github-jwt', 'PUBLICKEY')
    expect(url).toBe('https://idcs-0123456789abcdef.identity.oraclecloud.com/oauth2/v1/token')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from('0123456789abcdef0123456789abcdef:client-secret-for-tests').toString('base64')}`,
    })
    expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requested_token_type: 'urn:oci:token-type:oci-upst',
      subject_token: 'github-jwt',
      subject_token_type: 'jwt',
      public_key: 'PUBLICKEY',
    })
    // The host's separators: the workflow runs on ubuntu-latest, where this is /home/runner/.oci/conformance/key.pem
    const home = '/home/runner/.oci/conformance'
    expect(ociProfile(GOOD, home)).toBe(
      `[conformance]\ntenancy=ocid1.tenancy.oc1..aaaaaaaatenancy\nregion=us-ashburn-1\nkey_file=${join(home, 'key.pem')}\nsecurity_token_file=${join(home, 'token')}\n`,
    )

    const ws = workspace()
    const f = fake({ ...GOOD, RUNNER_TEMP: ws.dir, HOME_FOR_TESTS: ws.home }, { responses: [Response.json({ value: 'github-jwt' }), Response.json({ token: 'oci-upst' })] })
    expect(await main(['login', 'oci'], f.deps)).toBe(0)
    expect(f.fetched[0]!.url).toBe(`${GOOD.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent('https://idcs-0123456789abcdef.identity.oraclecloud.com')}`)
    expect(f.fetched[1]!.url).toBe('https://idcs-0123456789abcdef.identity.oraclecloud.com/oauth2/v1/token')
    const sentKey = new URLSearchParams(f.fetched[1]!.init!.body as string).get('public_key')!
    expect(createPublicKey({ key: Buffer.from(sentKey, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType).toBe('rsa')
    expect(f.printed.slice(0, 3)).toEqual(['::add-mask::client-secret-for-tests', '::add-mask::github-jwt', '::add-mask::oci-upst'])
    const dir = join(ws.home, '.oci', 'conformance')
    expect(readFileSync(join(dir, 'token'), 'utf8')).toBe('oci-upst')
    expectOwnerOnly(join(dir, 'key.pem'))
    expect(readFileSync(join(ws.home, '.oci', 'config'), 'utf8')).toBe(ociProfile(GOOD, dir))

    const refused = fake({ ...GOOD, RUNNER_TEMP: ws.dir, HOME_FOR_TESTS: join(ws.dir, 'other-home') }, { responses: [Response.json({ value: 'github-jwt' }), new Response('{"error":"invalid_client"}', { status: 401 })] })
    expect(await main(['login', 'oci'], refused.deps)).toBe(1)
    expect(refused.printed.at(-1)).toBe("::error title=Conformance login::the identity domain's token exchange answered 401")
    expect(existsSync(join(ws.dir, 'other-home', '.oci'))).toBe(false)
  })
})

const OUTPUTS = {
  env: { value: 'confab12cd' },
  cluster: { value: { id: 'nexgile-confab12cd', api_endpoint: '10.40.0.2', ca_certificate: 'CERT' } },
  postgres: { value: { endpoint: '10.40.0.5', port: 5432, admin_secret_ref: 'projects/p/secrets/x', publicly_accessible: false } },
  repository_urls: { value: { 'platform-api': 'us-central1-docker.pkg.dev/p/nexgile-confab12cd/platform-api' } },
  secret_refs: { value: { DATABASE_URL: 'projects/p/secrets/nexgile-confab12cd-DATABASE_URL' } },
}

/**
 * The job's steps for one cloud, in order, as GitHub runs them: each step's `if` (the forms this workflow uses), the
 * secret only where a step's env names it, GITHUB_ENV carried to the steps after, prepare's GITHUB_OUTPUT as its
 * outputs. The script's steps call main() with fakes; any other step is recorded as run.
 */
async function walkJob(cloud: Cloud, env: Env, secrets: Env = {}): Promise<{ ran: string[]; failed: string[]; printed: string[]; ws: ReturnType<typeof workspace>; fakes: Fake[] }> {
  const ws = workspace()
  const ran: string[] = []
  const failed: string[] = []
  const printed: string[] = []
  const fakes: Fake[] = []
  const outputs: Record<string, string> = {}
  let jobEnv: Env = { ...env, CLOUD: cloud, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv, GITHUB_STEP_SUMMARY: ws.summaryFile, HOME_FOR_TESTS: join(ws.dir, 'home') }
  const condition = (expression: string): boolean => {
    const terms = expression.split(' && ').map((t) => t.trim())
    return terms.every((t) => {
      if (t === 'always()') return true
      if (t === 'success()') return failed.length === 0
      const m = /^(steps\.prepare\.outputs\.(\w+)|matrix\.cloud) == '([^']*)'$/.exec(t)
      if (!m) throw new Error(`the walk does not know the condition ${t}`)
      return (m[2] ? outputs[m[2]] ?? '' : cloud) === m[3]
    })
  }
  for (const s of job.steps) {
    const name = s.name ?? s.uses!
    if (!condition(s.if ?? 'success()')) continue
    ran.push(name)
    const script = /^bun scripts\/ci\/cloud-conformance\.ts (\w+) "\$CLOUD"/.exec(s.run ?? '')
    if (!script) continue
    const stepEnv: Env = { ...jobEnv }
    for (const [k, v] of Object.entries(s.env ?? {})) {
      const secret = /^\$\{\{ secrets\.(\w+) \}\}$/.exec(v)
      stepEnv[k] = secret ? secrets[secret[1]!] ?? '' : v
    }
    const outputFile = join(ws.dir, `output-${ran.length}`)
    const f = fake({ ...stepEnv, GITHUB_OUTPUT: outputFile })
    fakes.push(f)
    const status = await main([script[1]!, cloud], f.deps)
    printed.push(...f.printed)
    if (status !== 0) failed.push(name)
    if (s.id && existsSync(outputFile)) {
      for (const line of readFileSync(outputFile, 'utf8').split('\n').filter(Boolean)) outputs[line.slice(0, line.indexOf('='))] = line.slice(line.indexOf('=') + 1)
    }
    if (existsSync(ws.githubEnv)) {
      const exported = Object.fromEntries(readFileSync(ws.githubEnv, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
      jobEnv = { ...jobEnv, ...exported }
    }
  }
  return { ran, failed, printed, ws, fakes }
}

describe('a cloud with no account (the weekly run)', () => {
  const shared = { NEXGILE_CONFORMANCE_BUDGET_USD: '300', NEXGILE_CONFORMANCE_ALERT_EMAILS: 'ops@example.invalid' }
  const text = (cloud: Cloud) =>
    `No conformance account on ${cloud} yet: none of ${own(cloud)
      .filter((v) => !v.secret)
      .map((v) => v.name)
      .join(', ')} is set, so this job skips ${cloud} (docs/cloud/infrastructure.md, "Conformance runs")`

  test('prepare skips it with one notice, says so in the summary and the report, and names no run', async () => {
    for (const cloud of CLOUDS) {
      // The shared budget variables are no cloud's account, and blank values are unset values.
      const blanks = Object.fromEntries(own(cloud).map((v) => [v.name, ' \t ']))
      for (const env of [UNSET, { ...UNSET, ...shared }, { ...UNSET, ...blanks }]) {
        const ws = workspace()
        const output = join(ws.dir, 'output')
        const f = fake({ ...env, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv, GITHUB_STEP_SUMMARY: ws.summaryFile, GITHUB_OUTPUT: output })
        expect(await main(['prepare', cloud], f.deps)).toBe(0)
        expect(f.printed).toEqual([`::notice title=Conformance variables::${text(cloud)}`])
        expect(readFileSync(output, 'utf8')).toBe('account=none\n')
        expect(readFileSync(ws.githubEnv, 'utf8')).toBe('NEXGILE_CONFORMANCE_SKIPPED=no-account\n')
        const reports = join(ws.dir, 'conformance', 'reports', cloud)
        expect(JSON.parse(readFileSync(join(reports, 'suites.json'), 'utf8'))).toEqual({ cloud, env: '', at: '2026-12-03T09:00:00.250Z', skipped: 'no-account', results: [] })
        expect(readFileSync(join(reports, 'suites.md'), 'utf8')).toBe(`### Conformance on ${cloud}\n\n${text(cloud)}.\n`)
        expect(readFileSync(ws.summaryFile, 'utf8')).toBe(`### Conformance on ${cloud}\n\n${text(cloud)}.\n\n`)
        // Nothing asked or written for a run: not even Azure's own address.
        expect({ fetched: f.fetched, ran: f.ran }).toEqual({ fetched: [], ran: [] })
        expect(existsSync(join(ws.dir, 'conformance', `${cloud}.tfvars.json`))).toBe(false)
      }
    }
  })

  test('the whole job passes with prepare, the login, forgetting the credentials and the reports, and nothing else', async () => {
    for (const cloud of CLOUDS) {
      for (const env of [UNSET, { ...UNSET, ...shared }]) {
        const walk = await walkJob(cloud, env)
        expect(walk.failed).toEqual([])
        expect(walk.ran.filter((n) => !/^(actions\/checkout|oven-sh\/setup-bun)@/.test(n))).toEqual([
          'Check the variables and name the run',
          "Log in with the job's OIDC token",
          'Forget the credentials',
          'Attach the reports',
        ])
        // One notice, from prepare; the login, told the cloud was skipped, says it has nothing to log in to.
        expect(walk.printed).toEqual([`::notice title=Conformance variables::${text(cloud)}`, `No conformance account on ${cloud}: nothing to log in to.`])
        for (const f of walk.fakes) expect({ fetched: f.fetched, ran: f.ran }).toEqual({ fetched: [], ran: [] })
        expect(existsSync(join(walk.ws.dir, 'home', '.oci'))).toBe(false)
        expect(existsSync(join(walk.ws.dir, 'conformance', 'credentials'))).toBe(false)
        expect(existsSync(join(walk.ws.dir, 'conformance', 'reports', cloud, 'suites.json'))).toBe(true)
      }
    }
  })

  test('an account set up in part fails at prepare, naming each variable it lacks, and the run goes no further', async () => {
    for (const cloud of CLOUDS) {
      for (const set of own(cloud).filter((v) => !v.secret)) {
        for (const base of [UNSET, { ...UNSET, ...shared }]) {
          const walk = await walkJob(cloud, { ...base, [set.name]: GOOD[set.name] })
          expect(walk.failed).toEqual(['Check the variables and name the run'])
          const lacking = [...(base === UNSET ? Object.keys(shared) : []), ...own(cloud).filter((v) => !v.secret && v.name !== set.name).map((v) => v.name)]
          expect(walk.printed).toEqual(lacking.map((n) => expect.stringMatching(new RegExp(`^::error title=Conformance variables::${n} is not set: `))))
          expect(walk.printed.join('\n')).not.toContain(GOOD[set.name]!)
          expect(walk.ran.slice(-2)).toEqual(['Forget the credentials', 'Attach the reports'])
          expect(walk.ran).not.toContain("Log in with the job's OIDC token")
          expect(existsSync(join(walk.ws.dir, 'conformance', 'reports'))).toBe(false)
          expect(existsSync(walk.ws.githubEnv)).toBe(false)
        }
      }
    }
  })

  test("OCI: the client's secret set without the variables is an account set up in part, and the login fails on it", async () => {
    const walk = await walkJob('oci', { ...UNSET, ...shared }, { NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET: GOOD.NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET })
    expect(walk.failed).toEqual(["Log in with the job's OIDC token"])
    // prepare cannot see the secret, so it skipped the cloud; the login, which gets it, names every variable it lacks.
    expect(walk.printed[0]).toBe(`::notice title=Conformance variables::${text('oci')}`)
    expect(walk.printed.slice(1)).toEqual(own('oci').filter((v) => !v.secret).map((v) => expect.stringMatching(new RegExp(`^::error title=Conformance login::${v.name} is not set: `))))
    expect(walk.printed.join('\n')).not.toContain(GOOD.NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET!)
    expect(walk.ran).not.toContain('Apply')
    expect(walk.ran.slice(-2)).toEqual(['Forget the credentials', 'Attach the reports'])
    for (const f of walk.fakes) expect({ fetched: f.fetched, ran: f.ran }).toEqual({ fetched: [], ran: [] })
  })

  test('with every variable the run goes on as before: account=set, then the login, apply, suites, destroy and leftovers', async () => {
    for (const cloud of CLOUDS) {
      const ws = workspace()
      const output = join(ws.dir, 'output')
      const f = fake({ ...GOOD, RUNNER_TEMP: ws.dir, GITHUB_ENV: ws.githubEnv, GITHUB_OUTPUT: output }, { responses: [new Response('203.0.113.7\n')] })
      expect(await main(['prepare', cloud], f.deps)).toBe(0)
      expect(readFileSync(output, 'utf8')).toBe('account=set\n')
      expect(readFileSync(ws.githubEnv, 'utf8')).not.toContain('NEXGILE_CONFORMANCE_SKIPPED')
      expect(f.printed.join('\n')).not.toContain('::notice')
    }
    const names = job.steps.map((s) => s.name ?? s.uses!)
    const account = "steps.prepare.outputs.account == 'set'"
    // Every step after prepare runs once it says set, in the order the earlier test checks.
    expect(job.steps.slice(names.indexOf('Check the variables and name the run') + 1).every((s) => !s.if || s.if.includes(account) || s.if === 'always()')).toBe(true)
  })

  test('a login after prepare skipped the cloud never writes credentials, even when the job gives it a token', async () => {
    for (const cloud of CLOUDS) {
      const ws = workspace()
      const f = fake({ ...UNSET, NEXGILE_CONFORMANCE_SKIPPED: 'no-account', RUNNER_TEMP: join(ws.dir, cloud), GITHUB_ENV: ws.githubEnv, HOME_FOR_TESTS: join(ws.dir, cloud, 'home') }, { responses: [Response.json({ value: 'github-jwt' })] })
      expect(await main(['login', cloud], f.deps)).toBe(0)
      expect(f.printed).toEqual([`No conformance account on ${cloud}: nothing to log in to.`])
      nothingDone(f, ws, cloud)
      expect(existsSync(ws.githubEnv)).toBe(false)
    }
  })
})

describe('suites', () => {
  test('the suites OPS-17 names that wait are listed with what they wait on', () => {
    expect(WAITING_SUITES.map((s) => s.id)).toEqual(['provider-contract', 'hosted', 'breakout', 'in-runner', 'isolation', 'store', 'keys'])
    for (const s of WAITING_SUITES) expect(s.waitsOn.length).toBeGreaterThan(4)
  })

  test('the outputs must be complete, of the run, with a database closed to the internet', () => {
    expect(checkOutputs('confab12cd', OUTPUTS)).toEqual([])
    expect(checkOutputs('confzzzzzz', OUTPUTS)).toEqual(['env is not confzzzzzz'])
    expect(checkOutputs('confab12cd', { ...OUTPUTS, postgres: { value: { ...OUTPUTS.postgres.value, publicly_accessible: true } } })).toEqual([
      'the database is not closed to the internet (postgres.publicly_accessible is not false)',
    ])
    expect(checkOutputs('confab12cd', {})).toEqual([
      'env is not confab12cd',
      'cluster.id is empty',
      'cluster.api_endpoint is empty',
      'cluster.ca_certificate is empty',
      'postgres.endpoint is empty',
      'postgres.port is empty',
      'postgres.admin_secret_ref is empty',
      'the database is not closed to the internet (postgres.publicly_accessible is not false)',
      'repository_urls is empty',
      'secret_refs is empty',
    ])
  })

  test('a run writes its report and the job summary, and fails on a failed check', async () => {
    const ws = workspace()
    const outputsFile = join(ws.dir, 'outputs.json')
    await Bun.write(outputsFile, JSON.stringify(OUTPUTS))
    const f = fake({ RUNNER_TEMP: ws.dir, GITHUB_STEP_SUMMARY: ws.summaryFile, NEXGILE_CONFORMANCE_ENV: 'confab12cd' })
    expect(await main(['suites', 'gcp', '--outputs', outputsFile], f.deps)).toBe(0)
    const report = JSON.parse(readFileSync(join(ws.dir, 'conformance', 'reports', 'gcp', 'suites.json'), 'utf8'))
    expect(report.results.map((r: { id: string; status: string }) => `${r.id} ${r.status}`)).toEqual([
      'infrastructure passed',
      'provider-contract skipped',
      'hosted skipped',
      'breakout skipped',
      'in-runner skipped',
      'isolation skipped',
      'store skipped',
      'keys skipped',
    ])
    const summaryText = readFileSync(ws.summaryFile, 'utf8')
    expect(summaryText).toStartWith('### Conformance on gcp (confab12cd)')
    expect(summaryText).toContain("| PLT-20's key contract (apps/platform-api/src/modules/keys/provider-contract.ts) | skipped | waits on the run's cloud account (#580 D)")

    await Bun.write(outputsFile, JSON.stringify({ ...OUTPUTS, env: { value: 'confother' } }))
    expect(await main(['suites', 'gcp', '--outputs', outputsFile], fake({ RUNNER_TEMP: ws.dir, NEXGILE_CONFORMANCE_ENV: 'confab12cd' }).deps)).toBe(1)
  })
})

describe('leftovers', () => {
  test("each cloud's own listing is asked for the run's expiry (and on GCP its name too)", () => {
    expect(leftoverCommand('gcp', GOOD, '2026-12-04T09:00:00Z', 'confab12cd')).toEqual([
      'gcloud', 'asset', 'search-all-resources', '--scope=projects/nexgile-conformance',
      '--query=labels.nexgile_expires:2026-12-04t09_00_00z OR name:confab12cd', '--format=json',
    ])
    expect(leftoverCommand('azure', GOOD, '2026-12-04T09:00:00Z', 'confab12cd')).toEqual(['az', 'resource', 'list', '--tag', 'nexgile:expires=2026-12-04T09:00:00Z', '--output', 'json'])
    const oci = leftoverCommand('oci', GOOD, '2026-12-04T09:00:00Z', 'confab12cd')
    expect(oci).toContain("query all resources where (freeformTags.key = 'nexgile_expires' && freeformTags.value = '2026-12-04T09:00:00Z')")
    expect(oci.slice(-8)).toEqual(['--auth', 'security_token', '--profile', 'conformance', '--region', 'us-ashburn-1', '--output', 'json'])
  })

  test("what the cloud keeps by design (GCP's keys, OCI's pending deletions) is scheduled, not left", () => {
    expect(parseLeftovers('gcp', JSON.stringify([
      { name: '//cloudkms.googleapis.com/projects/p/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/data', assetType: 'cloudkms.googleapis.com/CryptoKey' },
      { name: '//compute.googleapis.com/projects/p/regions/us-central1/subnetworks/nexgile-confab12cd-private-us-central1-a', assetType: 'compute.googleapis.com/Subnetwork' },
    ]))).toEqual({
      left: ['compute.googleapis.com/Subnetwork //compute.googleapis.com/projects/p/regions/us-central1/subnetworks/nexgile-confab12cd-private-us-central1-a'],
      scheduled: ['cloudkms.googleapis.com/CryptoKey //cloudkms.googleapis.com/projects/p/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/data'],
    })
    expect(parseLeftovers('gcp', '')).toEqual({ left: [], scheduled: [] })
    expect(parseLeftovers('azure', JSON.stringify([{ id: '/subscriptions/s/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/publicIPAddresses/nat', type: 'Microsoft.Network/publicIPAddresses' }]))).toEqual({
      left: ['Microsoft.Network/publicIPAddresses /subscriptions/s/resourceGroups/nexgile-confab12cd/providers/Microsoft.Network/publicIPAddresses/nat'],
      scheduled: [],
    })
    expect(parseLeftovers('oci', JSON.stringify({ data: { items: [
      { 'resource-type': 'Vault', 'display-name': 'nexgile-confab12cd', 'lifecycle-state': 'PENDING_DELETION' },
      { 'resource-type': 'Subnet', 'display-name': 'nexgile-confab12cd-private-ad-1', 'lifecycle-state': 'TERMINATED' },
      { 'resource-type': 'NetworkSecurityGroup', 'display-name': 'nexgile-confab12cd-platform-api', 'lifecycle-state': 'AVAILABLE' },
    ] } }))).toEqual({ left: ['NetworkSecurityGroup nexgile-confab12cd-platform-api (AVAILABLE)'], scheduled: ['Vault nexgile-confab12cd (PENDING_DELETION)'] })
  })

  test('the listing is asked again while the index catches up, and a leftover fails the run', async () => {
    const ws = workspace()
    const env = { ...GOOD, RUNNER_TEMP: ws.dir, NEXGILE_CONFORMANCE_ENV: 'confab12cd', NEXGILE_CONFORMANCE_EXPIRES: '2026-12-04T09:00:00Z' }
    let listings = 0
    const settles = fake(env, {
      run: (argv) => {
        if (argv[1] === 'group') return { status: 0, stdout: 'false\n', stderr: '' }
        listings++
        return { status: 0, stdout: listings === 1 ? JSON.stringify([{ id: '/x/nat', type: 'Microsoft.Network/publicIPAddresses' }]) : '[]', stderr: '' }
      },
    })
    expect(await main(['leftovers', 'azure'], settles.deps)).toBe(0)
    expect(listings).toBe(2)
    expect(settles.slept).toBe(60_000)
    expect(settles.ran).toContainEqual(['az', 'group', 'exists', '--name', 'nexgile-confab12cd'])

    const stays = fake(env, { run: (argv) => (argv[1] === 'group' ? { status: 0, stdout: 'true\n', stderr: '' } : { status: 0, stdout: '[]', stderr: '' }) })
    expect(await main(['leftovers', 'azure'], stays.deps)).toBe(1)
    const report = JSON.parse(readFileSync(join(ws.dir, 'conformance', 'reports', 'azure', 'leftovers.json'), 'utf8'))
    expect(report.results[0]).toMatchObject({ id: 'leftovers', status: 'failed', detail: 'left: resource group nexgile-confab12cd' })
    expect(stays.slept).toBe(9 * 60_000)

    const broken = fake(env, { run: () => ({ status: 1, stdout: '', stderr: 'ERROR: (gcloud.asset) PERMISSION_DENIED' }) })
    expect(await main(['leftovers', 'gcp'], broken.deps)).toBe(1)
    expect(broken.printed.at(-1)).toBe('::error title=Conformance login::gcloud asset search-all-resources failed: ERROR: (gcloud.asset) PERMISSION_DENIED')

    expect(await main(['leftovers', 'oci'], fake({ ...GOOD, RUNNER_TEMP: ws.dir }).deps)).toBe(1)
  })

  test("on OCI the run's dynamic group, which Search does not index, is looked up by its expiry tag", async () => {
    const ws = workspace()
    const env = { ...GOOD, RUNNER_TEMP: ws.dir, NEXGILE_CONFORMANCE_ENV: 'confab12cd', NEXGILE_CONFORMANCE_EXPIRES: '2026-12-04T09:00:00Z' }
    const group = (state: string, expires = '2026-12-04T09:00:00Z') => ({
      id: 'ocid1.dynamicgroup.oc1..aaaaaaaagroup',
      name: 'nexgile-confab12cd-platform-api',
      'lifecycle-state': state,
      'freeform-tags': { nexgile_env: 'conformance', nexgile_expires: expires },
    })
    const listing = JSON.stringify({ data: [group('ACTIVE'), group('ACTIVE', '2026-12-05T09:00:00Z'), group('DELETED')] })
    expect(ociDynamicGroupsLeft(listing, '2026-12-04T09:00:00Z')).toEqual(['DynamicGroup nexgile-confab12cd-platform-api (ACTIVE)'])
    expect(ociDynamicGroupsLeft('', '2026-12-04T09:00:00Z')).toEqual([])
    const f = fake(env, { run: (argv) => ({ status: 0, stdout: argv[1] === 'iam' ? JSON.stringify({ data: [group('ACTIVE')] }) : JSON.stringify({ data: { items: [] } }), stderr: '' }) })
    expect(await main(['leftovers', 'oci'], f.deps)).toBe(1)
    expect(f.ran).toContainEqual(ociDynamicGroupsCommand(env))
    expect(ociDynamicGroupsCommand(env)).toContain('--all')
    expect(f.slept).toBe(9 * 60_000)
  })
})
