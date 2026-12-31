/** What the tests of the settings API stand on (CLI-10): two organisations with their people, every switch on, and tokens of every kind. */
import { afterAll, beforeAll, beforeEach } from 'bun:test'
import { API_TOKEN_SCOPES, FLAG_KEYS, SETTINGS_AREAS, settingsScopes, SettingsItem, SettingsItems, type FlagKey, type OrgRole, type SettingsArea, type SettingsKind } from '@nexgile/platform-client'
import type { DbObserver } from '@nexgile/db'
import { orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import devPlans from '../../../../test/fixtures/plans/dev-plans.json'
import { createAuditSink } from '../../../audit/sink.ts'
import type { PlatformConfig } from '../../../config.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { createSsoMetrics } from '../../sso/metrics.ts'
import { PlansFile } from '../../usage/limits.ts'
import { assignPlan, upsertPlans } from '../../usage/plans.ts'

export let w: OrgsWorld
export let ctx: TwoOrgContext
export let app: WorldApp
export const A = () => ctx.orgA.id
export const B = () => ctx.orgB.id
export const FLAG = 'cloud.settings_api'
export const ALL_SCOPES = API_TOKEN_SCOPES.filter((s) => s.scope.startsWith('settings_') && s.mostDays === undefined).map((s) => s.scope)
export const EVERYTHING = [...ALL_SCOPES, 'settings_protected:write']

export async function turn(key: FlagKey, on: boolean, only?: string): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: 100, ...(only && { orgs: [only] }) }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  // the first may be one that read before this change
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}

/** The most connections of the pool that were in use at once: more than one while a change shares one transaction means that a page opened another one inside it. */
export const inUse = { most: 0 }
let since = ''
export function openSettingsWorld(options: { observer?: DbObserver; deps?: (w: OrgsWorld) => Partial<AppDeps> | Promise<Partial<AppDeps>>; config?: Partial<PlatformConfig> } = {}): void {
  beforeAll(async () => {
    w = await orgsWorld({ observer: { ...options.observer, onPool: (pool, now) => void (pool === 'app' && (inUse.most = Math.max(inUse.most, now))) } })
    ctx = await twoOrgs(w, 'settings')
    app = w.app({
      config: { hostedModel: { apiKey: guardedValue(), models: ['claude-opus-5-5'], dailyCostUsd: 2.5, fakeUrl: 'http://fake-llm.test/v1' }, ...options.config },
      deps: { sso: { dns: { resolveTxt: async () => [] }, metrics: createSsoMetrics(new MetricsRegistry()) }, ...(await options.deps?.(w)) },
    })
    await upsertPlans(w.t.db, PlansFile.parse(devPlans))
    await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: A(), planId: 'sso-test', overrides: {}, operator: 'test' })
    await w.t.admin`insert into feature_flags ${w.t.admin(FLAG_KEYS.filter((key) => key !== 'cloud.beta_allowlist').map((key) => ({ key, rules: { enabled: true, percent: 100 }, updated_at: new Date(), updated_by: 'test' })), 'key', 'rules', 'updated_at', 'updated_by')} on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await app.deps.flags.refresh()
    await app.deps.flags.refresh()
  })
  afterAll(() => w?.close())
  beforeEach(async () => {
    // each test has its own minute for the limits on how often somebody may ask
    w.clock.now += 60_000
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
  })
}

export interface Token {
  id: string
  name: string
  token: string
  orgId: string
}
/** A person may make a few tokens an hour, so the tests of a file share the one that may do everything. */
const ofPerson = new Map<string, Promise<Token>>()
export const everything = (who: Person = ctx.members.A.owner): Promise<Token> => {
  const there = ofPerson.get(who.userId) ?? token(who, EVERYTHING)
  ofPerson.set(who.userId, there)
  return there
}
let made = 0
/** A token as a person makes it on the page: `role` makes it one of the organisation. */
export async function token(who: Person, scopes: readonly string[] = ALL_SCOPES, { role, orgId = A(), name = `infra-repo ${++made}` }: { role?: OrgRole; orgId?: string; name?: string } = {}): Promise<Token> {
  const answer = await app.call(await app.signIn(who.email), 'POST', `/api/v1/orgs/${orgId}/${role ? 'api-tokens' : 'me/api-tokens'}`, { name, scopes, ...(role && { role }), expiresInDays: 1 })
  if (answer.status !== 201) throw new Error(`the token was refused: ${answer.status} ${answer.text}`)
  return { id: answer.body.apiToken.id, name, token: answer.body.token, orgId }
}
export const areaToken = (who: Person, area: SettingsArea, what: 'read' | 'write' = 'write') => token(who, [settingsScopes(area)[what]])
export { SETTINGS_AREAS }

/** A request with a token, as a program sends it: no cookie, no page. */
export async function ask(who: Pick<Token, 'token'> & { orgId?: string }, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  return app.call(null, method, `/api/v1/orgs/${who.orgId ?? A()}/config${path}`, body, { authorization: `Bearer ${who.token}`, ...headers })
}
const good = (answer: Answer, status: number, what: string): Answer => {
  if (answer.status !== status) throw new Error(`${what} answered ${answer.status} ${answer.text.slice(0, 1500)}`)
  return answer
}

export async function every(who: Token, kind: SettingsKind): Promise<SettingsItem[]> {
  const all: SettingsItem[] = []
  let cursor: string | null = null
  do {
    const page: { items: SettingsItem[]; nextCursor: string | null } = SettingsItems.parse(good(await ask(who, 'GET', `/${kind}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`), 200, `the list of ${kind}`).body)
    all.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return all
}
export const read = async (who: Token, kind: SettingsKind, id = 'org') => SettingsItem.parse(good(await ask(who, 'GET', `/${kind}/${id}`), 200, `${kind}/${id}`).body)
export const tryCreate = (who: Token, kind: SettingsKind, value: Record<string, unknown>, more: Record<string, unknown> = {}) => ask(who, 'POST', `/${kind}`, { value, ...more })
export const create = async (who: Token, kind: SettingsKind, value: Record<string, unknown>, more: Record<string, unknown> = {}) => SettingsItem.parse(good(await tryCreate(who, kind, value, more), 201, `a new one of ${kind}`).body)
export const tryChange = (who: Token, kind: SettingsKind, id: string, value: Record<string, unknown>, etag = '*', more: Record<string, unknown> = {}) => ask(who, 'PATCH', `/${kind}/${id}`, { value, ...more }, { 'if-match': etag })
export const change = async (who: Token, kind: SettingsKind, id: string, value: Record<string, unknown>, etag = '*', more: Record<string, unknown> = {}) => SettingsItem.parse(good(await tryChange(who, kind, id, value, etag, more), 200, `the change of ${kind}/${id}`).body)
export const remove = (who: Token, kind: SettingsKind, id: string, etag = '*') => ask(who, 'DELETE', `/${kind}/${id}`, undefined, { 'if-match': etag })

export const events = (orgId = A()) =>
  w.t.admin<{ action: string; actor_type: string; actor_id: string; target_type: string; target_id: string; outcome: string; details: Record<string, unknown> }[]>`
    select action, actor_type, actor_id, target_type, target_id, outcome, details from audit_events where org_id = ${orgId} and occurred_at >= ${since}::text::timestamptz and action not like 'auth.%' and action not like 'api_token.%' order by occurred_at, id`

export async function member(name: string, role: OrgRole = 'viewer', orgId = A()): Promise<Person> {
  const who = await app.signIn(uniqueEmail(name))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${who.userId}, ${role})`
  return who
}
