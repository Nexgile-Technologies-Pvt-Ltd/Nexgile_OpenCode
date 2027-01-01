/** What the tests of people's own secrets stand on (CTL-8): the world of the sets of rules, with the switch on and nobody's secret there. */
import { beforeEach } from 'bun:test'
import { type FlagKey, MyPersonalSecrets, PersonalSecret, PersonalSecretList, PersonalSecretRules } from '@nexgile/platform-client'
import { RunnerPersonalSecrets } from '@nexgile/platform-client/internal'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, app, ctx, openRulesWorld, runner, turn as turnRuleSets, w, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { registerPersonalSecretHooks } from '../hooks.ts'
import { PERSONAL_SECRETS_FLAG } from '../switch.ts'

export async function turnOwn(on: boolean, flag: FlagKey = PERSONAL_SECRETS_FLAG): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}

let since = ''
export function openOwnWorld(): void {
  openRulesWorld()
  registerPersonalSecretHooks()
  beforeEach(async () => {
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
    for (const table of ['personal_secrets', 'personal_secret_rules', 'secrets']) await w.t.admin.unsafe(`delete from ${table} where org_id is not null`)
    await turnRuleSets(false)
    await turnOwn(true)
  })
}

export const people = () => ctx.members.A
export const mine = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/me/secrets${rest}`
export const all = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/personal-secrets${rest}`
export const rules = (orgId = A()) => `/api/v1/orgs/${orgId}/personal-secret-rules`

export const own = async (who: Person) => MyPersonalSecrets.parse((await app.call(who, 'GET', mine())).body)
export const listed = async (query = '', who: Person = people().admin) => PersonalSecretList.parse((await app.call(who, 'GET', all(query))).body)
export const put = (who: Person, name: string, body: Record<string, unknown> = {}, orgId = A()) => app.call(who, 'PUT', mine(`/${name}`, orgId), { everywhere: true, endsAt: null, expectedVersion: null, ...body })
export async function save(who: Person, name: string, value: string, body: Record<string, unknown> = {}): Promise<PersonalSecret> {
  const answer = await put(who, name, { value, ...body })
  if (answer.status !== 200) throw new Error(`put answered ${answer.status} ${answer.text}`)
  return PersonalSecret.parse(answer.body.secret)
}
export async function choose(to: Partial<PersonalSecretRules>): Promise<PersonalSecretRules> {
  const { allowed, names, wins, version } = PersonalSecretRules.parse((await app.call(people().admin, 'GET', rules())).body)
  const answer = await app.call(people().admin, 'PUT', rules(), { allowed, names, wins, ...to, expectedVersion: version })
  if (answer.status !== 200) throw new Error(`rules answered ${answer.status} ${answer.text}`)
  return PersonalSecretRules.parse(answer.body)
}
export const events = () => w.t.admin<{ action: string; actor: string; target: string; details: Record<string, any> }[]>`
  select action, actor_id as actor, target_id as target, details from audit_events where org_id = ${A()} and action like 'personal_secret.%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`

/** A shared workspace: Eddie's, with these people in it, who are there now. */
export async function shared(others: Array<[Person, 'editor' | 'viewer']>, repositoryIds?: string[], by: Person = people().editor) {
  const id = await workspace(by, repositoryIds)
  for (const [who, role] of others) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A()}, ${who.userId}, ${role}, ${by.userId}, now())`
    await connect(id, who)
  }
  const its = await runner(id)
  return {
    ...its,
    id,
    version: async () => (await its.beat()).personalSecretsVersion,
    async of(who: { userId: string }): Promise<RunnerPersonalSecrets> {
      const answer = await its.ask('POST', 'personal-secrets', { person: who.userId })
      if (answer.status !== 200) throw new Error(`personal-secrets answered ${answer.status} ${JSON.stringify(answer.body)}`)
      return RunnerPersonalSecrets.parse(answer.body)
    },
    /** What every command of the workspace gets, whoever runs it. */
    forAll: () => its.ask('GET', 'secrets'),
    ask: (who: { userId: string }) => its.ask('POST', 'personal-secrets', { person: who.userId }),
  }
}
export async function connect(workspaceId: string, who: Person, closedAt: Date | null = null): Promise<void> {
  const now = new Date(w.clock.now)
  await w.t.admin`delete from gateway_connections where workspace_id = ${workspaceId} and user_id = ${who.userId}`
  await w.t.admin`insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at, closed_at) values (${crypto.randomUUID()}, ${A()}, ${workspaceId}, ${who.userId}, ${crypto.randomUUID()}, 'test', ${now}, ${now}, ${closedAt})`
}
/** A secret of the organisation that its workspaces get. */
export async function ofOrganization(name: string, value: string, body: Record<string, unknown> = {}): Promise<void> {
  const answer = await app.call(people().admin, 'PUT', `/api/v1/orgs/${A()}/secrets/${name}`, { value, kind: 'env', shareWithWorkspaces: true, ...body })
  if (answer.status >= 300) throw new Error(`secret answered ${answer.status} ${answer.text}`)
}
