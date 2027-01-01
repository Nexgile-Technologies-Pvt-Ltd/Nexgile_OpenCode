/**
 * What the tests of an organisation's own key stand on (CTL-9): the world of the sign-in to a cloud account (MCH-13), with a key at each of the three made-up clouds
 * that only trusts organisation A, and the jobs, run one after the other as the worker runs them.
 */
import { afterAll, afterEach, beforeAll, beforeEach } from 'bun:test'
import { createJobQueue, type OrgTx } from '@nexgile/db'
import { type CustomerKeySettings, CustomerKeyPage, customerKeySubject, type KeyCloud } from '@nexgile/platform-client'
import type { FakeKey, KeyChange } from '../../../../../../infra/dev/fake-clouds/keys.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, RetryJobAt } from '../../../jobs/registry.ts'
import { CLIENT, clouds, ISSUER, ON, PROVIDER, TENANT } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { A, app, ctx, log, w } from '../../rule-sets/__tests__/rules-world.ts'
import { registerStorageJobs } from '../../storage/jobs.ts'
import { registerCustomerKeyJobs } from '../jobs.ts'
import { CUSTOMER_KEYS_FLAG } from '../switch.ts'

export const AWS_KEY = 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab'
export const OTHER_AWS_KEY = 'arn:aws:kms:eu-central-1:123456789012:key/99999999-12ab-34cd-56ef-1234567890ab'
export const GOOGLE_KEY = 'projects/acme-keys/locations/europe-west3/keyRings/nexgile/cryptoKeys/data'
export const AZURE_KEY = 'https://acme.vault.azure.net/keys/nexgile'
export const KEYS: Record<KeyCloud, CustomerKeySettings> = {
  aws: { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/nexgile-data-key', key: AWS_KEY },
  google: { cloud: 'google', provider: PROVIDER, key: GOOGLE_KEY },
  azure: { cloud: 'azure', tenant: TENANT, client: CLIENT, key: AZURE_KEY },
}
export const CLOUDS = ['aws', 'google', 'azure'] as const

export async function turnKeys(rules: Record<string, unknown>): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${CUSTOMER_KEYS_FLAG}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}

/** What the customer entered in the three consoles. `subject`: whom they trust; `aws`: another one there, as somebody types it who lets everybody in. */
export function trustKey({ organization = ctx.orgA.slug, subject = customerKeySubject(organization), how = 'StringEquals', rights = ['kms:Encrypt', 'kms:Decrypt', 'kms:DescribeKey'] }: { organization?: string; subject?: string; how?: 'StringEquals' | 'StringLike'; rights?: string[] } = {}): void {
  const host = ISSUER.replace('https://', '')
  const pool = 'iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/nexgile'
  clouds.setup({
    aws: {
      account: '123456789012',
      providers: [{ issuer: ISSUER, audiences: ['sts.amazonaws.com'] }],
      roles: [{
        name: 'nexgile-data-key',
        trust: { Statement: [{ Effect: 'Allow', Principal: { Federated: `arn:aws:iam::123456789012:oidc-provider/${host}` }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: { StringEquals: { [`${host}:aud`]: 'sts.amazonaws.com', ...(how === 'StringEquals' && { [`${host}:sub`]: subject }) }, ...(how === 'StringLike' && { StringLike: { [`${host}:sub`]: subject } }) } }] },
        allow: rights.flatMap((action) => [AWS_KEY, OTHER_AWS_KEY].map((resource) => ({ action, resource, ...(action !== 'kms:DescribeKey' && { context: { 'nexgile:aad': `org-key:${A()}:*` } }) }))),
      }],
      buckets: [],
      keys: [AWS_KEY, OTHER_AWS_KEY],
    },
    google: {
      number: '123456789012',
      pools: [{ pool: 'nexgile', provider: 'nexgile', issuer: ISSUER, mapping: { 'google.subject': 'assertion.sub' } }],
      accounts: [],
      buckets: [],
      keys: [{ name: GOOGLE_KEY, members: rights.length ? [`principal://${pool}/subject/${subject}`] : [] }],
    },
    azure: { id: TENANT, apps: [{ client: CLIENT, federated: [{ issuer: ISSUER, subject, audiences: ['api://AzureADTokenExchange'] }] }], storage: [], keys: [{ name: AZURE_KEY, clients: rights.length ? [CLIENT] : [] }] },
  })
}
/** The key as its owner has it in front of them. */
export function keyAt(cloud: KeyCloud, name = KEYS[cloud].key): FakeKey {
  const key = clouds.clouds[cloud]?.keys.get(name)
  if (!key) throw new Error(`there is no key ${name}`)
  return key
}
export const atCloud = (cloud: KeyCloud, change: KeyChange): void => keyAt(cloud).change(change)

export const keyPath = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/customer-key${rest}`
const pageOf = (answer: Answer): CustomerKeyPage => {
  if (answer.status !== 200) throw new Error(`the key answered ${answer.status} ${answer.text}`)
  return CustomerKeyPage.parse(answer.body)
}
export const owner = (): Person => ctx.members.A.owner
export const see = async (who = owner()) => pageOf(await app.call(who, 'GET', keyPath()))
export const name = async (settings: CustomerKeySettings, version: number | null = null, who = owner()) => pageOf(await app.call(who, 'PUT', keyPath(), { settings, version }))
const versionNow = async () => (await w.t.admin<{ version: number }[]>`select version from org_customer_keys where org_id = ${A()}`)[0]?.version ?? 1
export const ask = async (what: 'check' | 'use' | 'return', who = owner(), version?: number) => {
  // nobody presses twice in the same thousandth of a second
  w.clock.now += 1
  return app.call(who, 'POST', keyPath(`/${what}`), { version: version ?? (await versionNow()) })
}
export const check = async () => pageOf(await ask('check'))
export const use = async () => pageOf(await ask('use'))
export const giveBack = async () => pageOf(await ask('return'))
export const errorOf = ({ status, body }: Answer) => ({ status, code: (body as { error?: { code?: string } }).error?.code, details: (body as { error?: { details?: unknown } }).error?.details as Record<string, unknown> | undefined })

/** Named, in use, and everything changed over. */
export async function underOwnKey(cloud: KeyCloud = 'aws'): Promise<void> {
  await name(KEYS[cloud])
  await use()
  await work()
}

/** Runs what waits, whatever time it waits for, until nothing of these kinds is left. */
export async function work(kinds: RegExp = /^(customer_keys\.(move|watch_again)|storage\.)/): Promise<string[]> {
  const registry = new JobRegistry()
  registerCustomerKeyJobs(registry, () => app.deps.customerKeys)
  registerStorageJobs(registry, app.deps.objects)
  const queue = createJobQueue(w.t.db)
  const names = registry.names.filter((kind) => kinds.test(kind))
  const did: string[] = []
  for (let round = 0; round < 400; round++) {
    await w.t.admin`update jobs set run_at = now() - interval '1 second' where status in ('queued', 'failed') and kind = any(${names}::text[])`
    const jobs = await queue.claim('test', names, 20, 60, [], names.filter((kind) => registry.get(kind)?.evenLocked))
    if (jobs.length === 0) return did
    for (const job of jobs) {
      did.push(job.kind)
      try {
        await registry.get(job.kind)!.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) })
        await queue.complete(job.id, 'test')
      } catch (err) {
        if (!(err instanceof RetryJobAt)) throw err
        await queue.fail(job.id, 'test', err, { retryAt: new Date(), isNotCounted: true })
      }
    }
  }
  throw new Error('the work has no end')
}

/** A text that was encrypted with the organisation's data key, as every secret of it is. */
export interface Sealed { id: string; value: { ciphertext: Uint8Array; keyVersion: number } }
export const sealText = (text: string, orgId = A()): Promise<Sealed> =>
  w.t.db.withOrg(orgId, async (tx: OrgTx) => {
    const id = Bun.randomUUIDv7()
    return { id, value: await app.deps.keys.keyring.encrypt(tx, { label: 'test', id }, new TextEncoder().encode(text)) as Sealed['value'] }
  })
export const openText = (one: Sealed, orgId = A()): Promise<string> =>
  w.t.db.withOrg(orgId, async (tx: OrgTx) => new TextDecoder().decode(await app.deps.keys.keyring.decrypt(tx, { label: 'test', id: one.id }, one.value as never)))

/** A file as the service stores one that it made itself. */
export const putFile = (bytes: Uint8Array, fileName = 'everything.zip') =>
  app.deps.objects.putFromServer({ orgId: A(), class: 'export', fileName, contentType: 'application/zip', body: bytes, createdBy: owner().userId })
export const readFile = async (objectId: string): Promise<Uint8Array> => new Uint8Array(await new Response(await app.deps.objects.read(A(), objectId)).arrayBuffer())

export const keyEvents = async () => (await w.t.admin<{ action: string; details: Record<string, unknown> }[]>`
  select action, details from audit_events where org_id = ${A()} and action like 'customer_key.%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`).map(({ action, details }) => [action.replace('customer_key.', ''), details] as const)

/** Until this copy of the service has heard what another one did. */
export async function hear(): Promise<void> {
  const name = `heard_${crypto.randomUUID().replaceAll('-', '')}`
  const { promise, resolve } = Promise.withResolvers<void>()
  const mine = await w.t.db.listen(name, () => resolve())
  await w.t.db.notify(name, '')
  await promise
  await mine.unlisten()
  await app.deps.addressLists.reread()
}

/** Everybody's sign-in is a moment old, however far the clock went. */
export const signInAgain = () => {
  const [now, until] = [new Date(w.clock.now), new Date(w.clock.now + 86_400_000)]
  return w.t.admin`update user_sessions set last_seen_at = ${now}, idle_expires_at = ${until}, absolute_expires_at = ${until}, authenticated_at = ${now}`
}

let since = ''
/** Each test begins without a key of anybody, with the switch on and the three clouds as the page says to set them. */
export function eachWithoutKey(): void {
  let heard: { unlisten(): Promise<void> } | null = null
  // as the service does when it starts: what one copy of it does, the others hear
  beforeAll(async () => {
    heard = await app.deps.keys.keyring.subscribeRotations(w.t.db)
    await app.deps.addressLists.start()
  })
  afterAll(async () => {
    await heard?.unlisten()
    await app.deps.addressLists.stop()
  })
  // what the test left encrypted with a key of the customer is opened first: with the key gone, nobody could ever
  afterEach(async () => {
    const [row] = await w.t.admin<{ state: string }[]>`select state from org_customer_keys where org_id = ${A()}`
    if (!row || row.state === 'named') return
    for (const cloud of CLOUDS) Object.assign(keyAt(cloud), { standing: 'on', slowMs: 0, failing: null })
    w.clock.now += 6_000
    await signInAgain()
    await check()
    if (row.state !== 'moving_out') await giveBack()
    await work()
  })
  beforeEach(async () => {
    await signInAgain()
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
    await w.t.admin`delete from jobs where kind like 'customer_keys.%' or kind like 'storage.%'`
    await w.t.admin`update organizations set key_locked_at = null where key_locked_at is not null`
    await w.t.admin`delete from org_customer_keys`
    await w.t.admin`delete from objects where class = 'export'`
    await w.t.admin`delete from object_seals`
    await w.t.admin`delete from org_keys where customer_key_id is not null`
    await app.deps.addressLists.reread()
    app.deps.keys.keyring.customers?.forgetAll()
    clouds.clouds.aws = clouds.clouds.google = clouds.clouds.azure = undefined as never
    trustKey()
    for (const cloud of CLOUDS) Object.assign(keyAt(cloud), { standing: 'on', slowMs: 0, failing: null })
    await turnKeys(ON)
  })
}
