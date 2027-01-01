/**
 * What the tests of the plugins of an organisation stand on (CTL-14): the organisations and the runner of the sets of rules, and made-up Git hosts that serve
 * real repositories.
 */
import { afterAll, beforeAll, beforeEach } from 'bun:test'
import { OrgPluginDetail, OrgPluginMarketplace, OrgPluginRules, PageOfOrgPlugins } from '@nexgile/platform-client'
import type { OpenRepositories } from '../../../../test/fakes/open-repositories.ts'
import type { SourceServer } from '../../../../test/fakes/source-server.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { openHosts } from '../../../studio/skills/from/__tests__/open-world.ts'
import { A, app, ctx, openRulesWorld, w } from '../../rule-sets/__tests__/rules-world.ts'
import { orgPluginsEnv } from '../handlers.ts'
import { lookAtDue, runLook } from '../jobs.ts'
import { PLUGIN_RULES_FLAG } from '../switch.ts'
import { type Folder, pluginFolder, tarOf } from './folders.ts'

export { A, app, B, ctx, give, make as makeSet, repository, runner, turn as turnSets, w, workspace } from '../../rule-sets/__tests__/rules-world.ts'
export * from './folders.ts'
export let hosts: OpenRepositories
export let server: SourceServer

export async function turnPlugins(on: boolean): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${PLUGIN_RULES_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  // The first may be one that read before this change
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}

const TABLES = ['org_plugin_troubles', 'org_plugin_versions', 'org_plugins', 'org_plugin_marketplaces', 'org_plugin_rules', 'workspace_rules_held', 'notifications']
let since = ''
export function openPluginsWorld(): void {
  let close: (() => Promise<void>) | null = null
  openRulesWorld()
  beforeAll(async () => {
    const opened = await openHosts(w.clock)
    hosts = opened.hosts
    server = opened.server
    close = opened.close
    await turnPlugins(true)
  })
  afterAll(async () => {
    await close?.()
  })
  beforeEach(async () => {
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
    for (const table of TABLES) await w.t.admin.unsafe(`delete from ${table}`)
    await w.t.admin`delete from jobs where kind like 'org_plugins.%'`
    await w.t.admin`delete from objects where class = 'plugin_bundle'`
  })
}

// ── the routes ───────────────────────────────────────────────────────────────

const org = (rest: string, orgId = A()) => `/api/v1/orgs/${orgId}/${rest}`
type Answer = Awaited<ReturnType<typeof app.call>>
const good = <T>(schema: { parse: (value: unknown) => T }, answer: Pick<Answer, 'status' | 'text' | 'body'>, status = 200): T => {
  if (answer.status !== status) throw new Error(`answered ${answer.status} ${answer.text.slice(0, 600)}`)
  return schema.parse(answer.body)
}
export const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', rest: string, body?: unknown, who: Person = ctx.members.A.admin, orgId = A()) => app.call(who, method, org(rest, orgId), body)
export const rules = async () => good(OrgPluginRules, await call('GET', 'plugin-rules'))
export const list = async (query = '') => good(PageOfOrgPlugins, await call('GET', `plugins${query}`))
export const get = async (id: string) => good(OrgPluginDetail, await call('GET', `plugins/${id}`))
export const allow = async (allowed: 'all' | 'list' | 'none') => good(OrgPluginRules, await call('PATCH', 'plugin-rules', { allowed, expectedVersion: (await rules()).revision }))
export async function sendFile(bytes: Uint8Array, fileName: string, { who = ctx.members.A.admin, orgId = A(), type = 'application/zip' }: { who?: Person; orgId?: string; type?: string } = {}) {
  const headers = { ...authHeaders(who, new URL(BASE).origin), 'content-type': type }
  const answer = await app.fetch(`${BASE}${org(`plugins/from-file?fileName=${encodeURIComponent(fileName)}`, orgId)}`, { method: 'POST', headers, body: bytes as Uint8Array<ArrayBuffer> })
  const text = await answer.text()
  return { status: answer.status, text, body: (text ? JSON.parse(text) : null) as Record<string, any>, headers: answer.headers }
}
export const fromFile = async (name: string, files: Folder = pluginFolder(name)) => good(OrgPluginDetail, await sendFile(tarOf(name, files), `${name}.tar`), 201)
export const fromRepository = async (address: string, at: { ref?: string; path?: string } = {}) => good(OrgPluginDetail, await call('POST', 'plugins/from-repository', { address, ...at }), 201)
/** What holds for a plugin from now on, with its newest version where none is used yet. */
export async function say(id: string, standing: 'everybody' | 'recommended' | 'allowed' | 'forbidden', use?: number): Promise<OrgPluginDetail> {
  const { plugin } = await get(id)
  const number = use ?? (plugin.used ? undefined : plugin.news?.number)
  return good(OrgPluginDetail, await call('PATCH', `plugins/${id}`, { standing, ...(number !== undefined && { use: number }), expectedVersion: plugin.revision }))
}
export const addMarket = async (address: string, forbid = false) => good(OrgPluginMarketplace, await call('POST', 'plugin-marketplaces', { address, forbid }), 201)
export const marketNow = async (id: string) => (await rules()).marketplaces.find((one) => one.id === id)!
export const sayMarket = async (id: string, standing: 'allowed' | 'forbidden') => good(OrgPluginMarketplace, await call('PATCH', `plugin-marketplaces/${id}`, { standing, expectedVersion: (await marketNow(id)).revision }))

// ── what runs by itself ──────────────────────────────────────────────────────

/** The looks that wait, run to the end as the worker would: its job stays, done. */
export async function looks(): Promise<number> {
  let ran = 0
  for (;;) {
    const waiting = await w.t.admin<{ id: string; orgId: string; payload: { pluginId?: string; marketplaceId?: string; only?: string } }[]>`
      update jobs set status = 'done', finished_at = now() where kind = 'org_plugins.look' and status = 'queued' returning id::text as id, org_id::text as "orgId", payload`
    if (waiting.length === 0) return ran
    for (const { orgId, payload } of waiting) await runLook(orgPluginsEnv(app.deps), orgId, payload, AbortSignal.timeout(60_000))
    ran += waiting.length
  }
}
/** So much later: what is due is looked at. */
export async function later(hours: number): Promise<number> {
  w.clock.now += hours * 3_600_000
  const [now, end] = [new Date(w.clock.now), new Date(w.clock.now + 7 * 24 * 3_600_000)]
  await w.t.admin`update user_sessions set last_seen_at = ${now}, idle_expires_at = ${end}, absolute_expires_at = ${end}`
  const { looked } = await lookAtDue({ env: { ...orgPluginsEnv(app.deps), now: () => w.clock.now }, isOn: () => true, signal: AbortSignal.timeout(60_000), log: { warn: (_words, about) => { throw new Error(`a look failed: ${JSON.stringify(about)}`) } } })
  return looked + (await looks())
}
export const events = () => w.t.admin<{ action: string; actor_id: string; target_type: string; target_id: string; details: Record<string, unknown> }[]>`
  select action, actor_id, target_type, target_id, details from audit_events where org_id = ${A()} and action like 'org_plugin%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`
/** The bundles that are kept. */
export const bundles = async () => (await w.t.admin<{ ref: string }[]>`select owner_ref as ref from objects where org_id = ${A()} and class = 'plugin_bundle' and state = 'ready' order by id`).map(({ ref }) => ref)
/** What people were told: to whom, and what. */
export const told = () => w.t.admin<{ type: string; userId: string; payload: Record<string, unknown> }[]>`select type, user_id::text as "userId", payload from notifications where org_id = ${A()} and type like 'plugins.%' order by created_at, type, user_id`
