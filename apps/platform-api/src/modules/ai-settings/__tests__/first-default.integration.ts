/**
 * Whoever connects the organisation's first model has connected it for the agents too: it becomes the default shared connection by itself
 * (docs/cloud/organisation-ai.md, "The first connection is the default"). QAL-1's walk (#1954) found that they had to choose it a second
 * time, in a list further down, and that nothing told them. Run by `bun run test:platform ai-settings`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { AiPolicy } from '@nexgile/platform-client'
import { setDefaultAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'

setDefaultTimeout(60_000)
let w: OrgsWorld

beforeAll(async () => {
  w = await orgsWorld()
}, 120_000)
afterAll(async () => {
  await w?.close()
})

const NOTHING = { allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: true, defaultConnectionSlug: null }
const body = (slug: string, workspaceIds?: string[]) => ({
  slug, name: slug, presetId: 'deepseek', providerType: 'pi', models: ['deepseek-chat'], defaultModel: 'deepseek-chat', apiKey: guardedValue(),
  ...(workspaceIds ? { workspaceScope: 'selected', workspaceIds } : { workspaceScope: 'all' }),
})
const policyOf = async (app: Pick<OrgsWorld, 'call'>, who: Person, org: string) => AiPolicy.parse((await app.call(who, 'GET', `/api/v1/orgs/${org}/ai-policy`)).body.policy)
const add = (app: Pick<OrgsWorld, 'call'>, who: Person, org: string, ...of: Parameters<typeof body>) => app.call(who, 'POST', `/api/v1/orgs/${org}/ai-connections`, body(...of))
const audited = async (org: string) =>
  (await w.t.admin`select details from audit_events where org_id = ${org} and action = 'ai_policy.updated' order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>
const both = async (name: string): Promise<{ A: string; owner: Person; admin: Person; c: TwoOrgContext }> => {
  const c = await twoOrgs(w, name)
  return { A: c.orgA.id, owner: c.members.A.owner, admin: c.members.A.admin, c }
}

test('the first one is the default at once; the second is not; the policies still wait for somebody who looks at them', async () => {
  const { A, owner, admin, c } = await both('fd1')
  expect(await policyOf(w, admin, A)).toMatchObject({ version: 0, updatedAt: null, defaultConnectionSlug: null })
  expect((await add(w, admin, A, 'first')).status).toBe(201)
  expect(await policyOf(w, admin, A)).toMatchObject({ ...NOTHING, version: 1, updatedAt: null, defaultConnectionSlug: 'first' })
  expect((await audited(A)).map((one) => one.details)).toEqual([expect.objectContaining({ changed: ['default_connection_slug'], default_connection_slug: 'first' })])
  const limits = async () => (await w.call(owner, 'GET', `/api/v1/orgs/${A}/setup`)).body.limits.policySaved as boolean
  expect(await limits()).toBe(false)

  expect((await add(w, owner, A, 'second')).status).toBe(201)
  expect((await policyOf(w, admin, A)).defaultConnectionSlug).toBe('first')
  expect(await policyOf(w, c.members.B.owner, c.orgB.id), 'nothing in the other organisation').toMatchObject({ version: 0, defaultConnectionSlug: null })

  // "Keep the defaults": the same policies once more, and now somebody has looked at them
  const { version, updatedAt: _never, ...same } = await policyOf(w, admin, A)
  expect((await w.call(admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...same, expectedVersion: version })).status).toBe(200)
  expect(await limits()).toBe(true)
  expect((await policyOf(w, admin, A)).updatedAt).not.toBeNull()
})

test('one for chosen workspaces is not the default; one that follows the deleted last one is', async () => {
  const { A, owner } = await both('fd2')
  const workspace = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspace}, ${A}, 'fd2', ${owner.userId}, 'interactive', 'stopped', 'stopped', now(), 'fake', now())`
  const chosen = await add(w, owner, A, 'chosen', [workspace])
  expect([chosen.status, (await policyOf(w, owner, A)).defaultConnectionSlug]).toEqual([201, null])
  // with one there already, whoever adds the next one chooses
  expect((await add(w, owner, A, 'for-all')).status).toBe(201)
  expect((await policyOf(w, owner, A)).defaultConnectionSlug).toBeNull()

  const { items } = (await w.call(owner, 'GET', `/api/v1/orgs/${A}/ai-connections`)).body as { items: Array<{ id: string }> }
  for (const { id } of items) expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${id}`)).status).toBeLessThan(300)
  expect((await add(w, owner, A, 'again')).status).toBe(201)
  expect((await policyOf(w, owner, A)).defaultConnectionSlug).toBe('again')
})

test('what an admin saved before stays: only the default is added; and a form that was open does not take it away unseen', async () => {
  const { A, owner, admin } = await both('fd3')
  const put = (who: Person, policy: object) => w.call(who, 'PUT', `/api/v1/orgs/${A}/ai-policy`, policy)
  expect((await put(admin, { ...NOTHING, allowedModels: ['deepseek-*'], expectedVersion: 0 })).status).toBe(200)
  const saved = await policyOf(w, admin, A)
  expect((await add(w, owner, A, 'first')).status).toBe(201)
  expect(await policyOf(w, admin, A)).toMatchObject({ allowedModels: ['deepseek-*'], defaultConnectionSlug: 'first', version: saved.version + 1 })
  expect((await policyOf(w, admin, A)).updatedAt).not.toBeNull()
  expect((await put(admin, { ...NOTHING, expectedVersion: saved.version })).body.error?.details).toMatchObject({ reason: 'version_conflict' })

  // nobody has saved a policy: a form read before the connection was there says "none", which nobody chose
  const other = await both('fd4')
  const url = `/api/v1/orgs/${other.A}/ai-policy`
  expect((await add(w, other.owner, other.A, 'first')).status).toBe(201)
  expect((await w.call(other.admin, 'PUT', url, { ...NOTHING, expectedVersion: 0 })).status).toBe(409)
  // a program that names the default itself, without reading first, is right as before
  expect((await w.call(other.admin, 'PUT', url, { ...NOTHING, defaultConnectionSlug: 'first', expectedVersion: 0 })).status).toBe(200)
  // and "none" can be chosen
  await setDefaultAiConnection(w, other.admin, other.A, null)
  expect((await policyOf(w, other.owner, other.A)).defaultConnectionSlug).toBeNull()
})

test("while Nexgile's own model answers, the first one waits until somebody chooses it; two at the same moment: one of them", async () => {
  const { A, owner } = await both('fd5')
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.hosted_model', { enabled: true, allowOrgs: [A] }]])), logger: w.deps.logger, refreshMs: 3_600_000 })
  await flags.refresh()
  const hosted = w.app({ config: { hostedModel: { apiKey: guardedValue(), models: ['claude-opus-5-5'], dailyCostUsd: 5, fakeUrl: null } }, deps: { flags } })
  expect((await add(hosted, owner, A, 'own')).status).toBe(201)
  expect((await policyOf(w, owner, A)).defaultConnectionSlug).toBeNull()

  const two = await both('fd6')
  const answers = await Promise.all(['one', 'two'].map((slug) => add(w, two.owner, two.A, slug)))
  expect(answers.map((one) => one.status)).toEqual([201, 201])
  expect(['one', 'two']).toContain((await policyOf(w, two.owner, two.A)).defaultConnectionSlug!)
  expect(await audited(two.A)).toHaveLength(1)
})
