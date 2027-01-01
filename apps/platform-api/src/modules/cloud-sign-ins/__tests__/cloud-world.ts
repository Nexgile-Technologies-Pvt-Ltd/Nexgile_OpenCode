/**
 * What the tests of the sign-in to a cloud account stand on (MCH-13): the world of the sets of rules, with the made-up clouds of `infra/dev/fake-clouds.ts`,
 * which read the two public documents of this platform over HTTP as real ones do.
 */
import { afterAll, beforeEach } from 'bun:test'
import { CloudSignIn, type CloudSignInCheck, CloudSignInList } from '@nexgile/platform-client'
import { RunnerIdentityTokens } from '@nexgile/platform-client/internal'
import { type FakeClouds, startFakeClouds } from '../../../../../../infra/dev/fake-clouds.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, app, ctx, openRulesWorld, runner, w, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { IDENTITY_FLAG } from '../switch.ts'

export let clouds: FakeClouds
/** As the documents say it; nothing answers there, so the made-up clouds read them at `documents`. */
export const ISSUER = 'https://id.nexgile.example'
let documents: { url: URL; stop(force?: boolean): unknown }

export async function turnIdentity(rules: Record<string, unknown>): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${IDENTITY_FLAG}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}
export const ON = { enabled: true, percent: 100 }

let since = ''
export function openCloudWorld(): void {
  openRulesWorld(() => {
    documents = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => app.request(new URL(request.url).pathname) })
    clouds = startFakeClouds({ now: () => w.clock.now })
    clouds.setup({ readAt: { [ISSUER]: documents.url.origin } })
    return { identityIssuer: ISSUER, cloudsFakeUrl: clouds.url }
  })
  afterAll(async () => {
    await clouds?.stop()
    documents?.stop(true)
  })
  beforeEach(async () => {
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
    await w.t.admin`delete from cloud_sign_ins where org_id is not null`
    await turnIdentity(ON)
  })
}

export const signIns = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/cloud-sign-ins${rest}`
export const listIns = async (who: Person = ctx.members.A.admin) => CloudSignInList.parse((await app.call(who, 'GET', signIns())).body)
export async function makeIn(body: Record<string, unknown>, who: Person = ctx.members.A.admin): Promise<CloudSignIn> {
  const answer = await app.call(who, 'POST', signIns(), { name: 'aws', settings: AWS, ...body })
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return CloudSignIn.parse(answer.body)
}
/** The body of a change: everything as it is, and `to`. */
export const bodyOf = ({ name, settings, audience, minutes, outside, repositories, ruleSets, version }: CloudSignIn, to: Record<string, unknown> = {}) => ({
  expectedVersion: version, name, settings, audience, minutes, outside, repositoryIds: repositories.map(({ id }) => id), ruleSetIds: ruleSets.map(({ id }) => id), ...to,
})
export const changeIn = (one: CloudSignIn, to: Record<string, unknown>, who: Person = ctx.members.A.admin) => app.call(who, 'PUT', signIns(`/${one.id}`), bodyOf(one, to))
export async function checkIn(one: { id: string }, body: Record<string, unknown> = {}, who: Person = ctx.members.A.admin): Promise<CloudSignInCheck> {
  const answer = await app.call(who, 'POST', signIns(`/${one.id}/check`), body)
  if (answer.status !== 200) throw new Error(`check answered ${answer.status} ${answer.text}`)
  return answer.body as unknown as CloudSignInCheck
}
export const eventsOf = () => w.t.admin<{ action: string; actor_type: string; target_id: string; details: Record<string, any> }[]>`
  select action, actor_type, target_id, details from audit_events where org_id = ${A()} and action like 'cloud_sign_in.%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`

export const AWS = { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/nexgile-readonly', region: 'eu-central-1' }
export const PROVIDER = 'projects/123456789012/locations/global/workloadIdentityPools/nexgile/providers/nexgile'
export const TENANT = '7e1c2f0a-1111-4222-8333-444455556666'
export const CLIENT = '9b1c2f0a-1111-4222-8333-444455556666'
export const VAULT = 'https://vault.acme.test:8200'
/** What somebody would type in the four consoles, for one subject. */
export function trust(subject: string, organizationId: string): void {
  const pool = 'iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/nexgile'
  const host = ISSUER.replace('https://', '')
  clouds.setup({
    aws: {
      account: '123456789012',
      providers: [{ issuer: ISSUER, audiences: ['sts.amazonaws.com'] }],
      roles: [
        {
          name: 'nexgile-readonly',
          trust: { Statement: [{ Effect: 'Allow', Principal: { Federated: `arn:aws:iam::123456789012:oidc-provider/${host}` }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: { StringEquals: { [`${host}:aud`]: 'sts.amazonaws.com', [`${host}:sub`]: subject } } }] },
          allow: [{ action: 's3:*Object', resource: 'arn:aws:s3:::shop-demo-reports/*' }, { action: 's3:ListBucket', resource: 'arn:aws:s3:::shop-demo-reports' }],
        },
      ],
      buckets: ['shop-demo-reports'],
    },
    google: {
      number: '123456789012',
      pools: [{ pool: 'nexgile', provider: 'nexgile', issuer: ISSUER, mapping: { 'google.subject': 'assertion.sub', 'attribute.repository': 'assertion.repository' }, condition: `assertion.organization_id == '${organizationId}'` }],
      accounts: [{ email: 'reader@shop-demo.iam.gserviceaccount.com', users: [`principal://${pool}/subject/${subject}`] }],
      buckets: [{ name: 'shop-demo-reports', members: ['serviceAccount:reader@shop-demo.iam.gserviceaccount.com', `principal://${pool}/subject/${subject}`] }],
    },
    azure: {
      id: TENANT,
      apps: [{ client: CLIENT, federated: [{ issuer: ISSUER, subject, audiences: ['api://AzureADTokenExchange'] }] }],
      storage: [{ account: 'shopdemo', containers: ['reports'], clients: [CLIENT] }],
    },
    vault: {
      host: 'vault.acme.test:8200',
      mount: 'jwt',
      issuer: ISSUER,
      roles: [{ name: 'nexgile', bound_audiences: [VAULT], bound_subject: subject, bound_claims: { organization_id: organizationId }, user_claim: 'sub', policies: ['shop-demo'], ttl: 900 }],
      policies: { 'shop-demo': [{ path: 'secret/data/shop-demo/*', capabilities: ['read'] }] },
      secrets: { 'shop-demo/database': { user: 'reader' } },
    },
  })
}

/** The runner of a workspace, as far as it asks for tokens. */
export async function machine(repositoryIds: string[], by?: Person) {
  const id = await workspace(by, repositoryIds)
  const its = await runner(id)
  return {
    ...its,
    id,
    async tokens(body: { thread?: string | null; from?: string[]; repository?: { id: string; branch: string | null } | null; audience?: string }): Promise<RunnerIdentityTokens> {
      const answer = await its.ask('POST', 'identity-tokens', { thread: 'th_1', from: [`person:${ctx.members.A.editor.userId}`], repository: { id: repositoryIds[0], branch: null }, ...body })
      if (answer.status !== 200) throw new Error(`identity-tokens answered ${answer.status} ${JSON.stringify(answer.body)}`)
      return RunnerIdentityTokens.parse(answer.body)
    },
  }
}
