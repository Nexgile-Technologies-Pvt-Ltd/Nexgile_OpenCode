/**
 * QAL-1 on PostgreSQL: what the options of a cloud run say of its limit before it starts. A model on a server of the organisation's own
 * that nobody entered a price for counts as 0 US dollars, so no limit stops the run; the dialog and the card of the stories say so, and
 * whatever else names a limit does not say that it holds: the first page, the setup and the page of the limits. Never by the connections
 * of another organisation.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { AgentLimits, CloudRunList, CloudRunOptions, OrgHomeResponse, OrgSetupResponse, StoryRunOptions, type AiModelDetails, type ModelsBehindWords } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'

let w: OrgsWorld
let c: TwoOrgContext
let item = ''
let specId = ''

const call = (method: string, path: string, body?: unknown) => w.call(c.members.A.owner, method, `/api/v1/orgs/${c.orgA.id}${path}`, body)
const made = async (path: string, body: unknown) => {
  const res = await call('POST', path, body)
  expect({ status: res.status, text: res.status === 201 ? '' : res.text }).toEqual({ status: 201, text: '' })
  return res.body
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wnop')
  const project = await made('/spec-projects', { name: 'Shop', key: 'SHOP', visibility: 'private' })
  specId = (await made(`/spec-projects/${project.id}/specs`, { name: 'One basket', type: 'feature' })).id
  item = (await made(`/spec-projects/${project.id}/work-items`, { title: 'Merge the baskets', specId })).key
})
afterAll(async () => w.close())
beforeEach(async () => {
  await w.t.admin`delete from org_ai_policies where org_id in (${c.orgA.id}, ${c.orgB.id})`
  await w.t.admin`delete from org_ai_connections where org_id in (${c.orgA.id}, ${c.orgB.id})`
})

interface Shared {
  slug: string
  preset?: string
  baseUrl?: string | null
  models: string[]
  details?: Record<string, AiModelDetails>
  orgId?: string
}
/** A connection that the organisation shares; `isDefault`: its first model is the default one. */
async function share({ slug, preset = 'custom', baseUrl = 'https://models.shop.test/v1', models, details = {}, orgId = c.orgA.id }: Shared, isDefault = false) {
  await w.t.admin`
    insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, base_url, models, default_model, model_details, key_ciphertext, key_last4)
    values (${crypto.randomUUID()}, ${orgId}, ${slug}, ${slug}, ${preset === 'anthropic' ? 'anthropic' : 'pi_compat'}, ${preset}, ${baseUrl}, ${models}::jsonb, ${models[0]!}, ${details}::jsonb, ${Buffer.from('x')}, 'abcd')`
  if (isDefault) await w.t.admin`insert into org_ai_policies (org_id, default_connection_slug) values (${orgId}, ${slug})`
}
const behind = (words: ModelsBehindWords) => w.t.admin`update org_ai_policies set model_words = ${words}::jsonb, model_words_version = 1, model_words_at = now() where org_id = ${c.orgA.id}`

/** The words without a price, as the dialog of an item is told them; the card of the stories is told the same, and the first page and the setup go by the usual word. */
async function told(): Promise<string[] | null> {
  const [one, stories] = [await call('GET', `/work-items/${item}/cloud-run-options`), await call('GET', `/specs/${specId}/cloud-run-options`)]
  expect([one.status, stories.status]).toEqual([200, 200])
  const words = CloudRunOptions.parse(one.body).withoutPrice
  expect(StoryRunOptions.parse(stories.body).withoutPrice).toEqual(words!)
  const [home, setup] = [await call('GET', '/home'), await call('GET', '/setup')]
  const usual = words?.includes('recommended') ?? false
  expect([OrgHomeResponse.parse(home.body).facts.withoutPrice, OrgSetupResponse.parse(setup.body).limits.withoutPrice]).toEqual([usual, usual])
  return words ?? null
}

/** The models that the page of the limits names. */
const named = async (): Promise<string[]> => AgentLimits.parse((await call('GET', '/agent-limits')).body.agentLimits).withoutPrice

describe('the words whose run no limit stops', () => {
  test('nothing is said while nothing is shared, and of a model whose price is known by its name', async () => {
    expect(await told()).toBeNull()
    await share({ slug: 'main', preset: 'anthropic', baseUrl: null, models: ['claude-opus-5-5'] }, true)
    expect(await told()).toBeNull()
  })

  test('a model of their own server: all words until somebody enters a price, also one of 0', async () => {
    await share({ slug: 'house', models: ['house-1'] }, true)
    expect(await told()).toEqual(['recommended', 'strong', 'quick'])
    // the size of the model says nothing of what it costs
    await w.t.admin`update org_ai_connections set model_details = ${{ 'house-1': { contextWindow: 128_000 } }}::jsonb where org_id = ${c.orgA.id}`
    expect(await told()).toEqual(['recommended', 'strong', 'quick'])
    for (const price of [{ inputPrice: 3, outputPrice: 15 }, { outputPrice: 2 }, { inputPrice: 0, outputPrice: 0 }]) {
      await w.t.admin`update org_ai_connections set model_details = ${{ 'house-1': price }}::jsonb where org_id = ${c.orgA.id}`
      expect({ price, told: await told(), named: await named() }).toEqual({ price, told: null, named: [] })
    }
  })

  test("another organisation's server says nothing here", async () => {
    await share({ slug: 'theirs', models: ['theirs-1'], orgId: c.orgB.id }, true)
    expect(await told()).toBeNull()
    expect(await named()).toEqual([])
  })

  test('each word by the model that writes the code; with the words off, by the default model', async () => {
    await share({ slug: 'main', preset: 'anthropic', baseUrl: null, models: ['claude-opus-5-5'] }, true)
    await share({ slug: 'house', models: ['house-1', 'house-2'], details: { 'house-2': { inputPrice: 1 } } })
    const [known, open, priced] = [{ connection: 'main', model: 'claude-opus-5-5' }, { connection: 'house', model: 'house-1' }, { connection: 'house', model: 'house-2' }]
    // Recommended writes the code with the strong model
    await behind({ strong: known, recommended: open, quick: open })
    expect(await told()).toEqual(['quick'])
    expect(await named()).toEqual(['house-1'])
    await behind({ strong: open, recommended: known, quick: priced })
    expect(await told()).toEqual(['recommended', 'strong'])

    const set = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.model_words', () => ({ enabled: on }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `QAL-1 test: the words are ${on ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    await set(false)
    try {
      expect(await told()).toBeNull()
      await w.t.admin`update org_ai_policies set default_connection_slug = 'house' where org_id = ${c.orgA.id}`
      expect(await told()).toEqual(['recommended', 'strong', 'quick'])
    } finally {
      await set(true)
    }
  })
})

describe('a run that is at work', () => {
  const statusOf = async (id: string, status: string, spent: number | null) => w.t.admin`update work_item_runs set status = ${status}, spent_usd = ${spent}, finished_at = ${status === 'finished' ? new Date() : null} where id = ${id}`
  /** What the item's page and the first page say of the run's cost. */
  const said = async (id: string): Promise<[boolean, boolean | null]> => {
    const runs = CloudRunList.parse((await call('GET', `/work-items/${item}/cloud-runs`)).body).runs
    const atWork = OrgHomeResponse.parse((await call('GET', '/home')).body).running.find((r) => r.runId === id)
    return [runs.find((r) => r.id === id)?.hasNoPrice ?? false, atWork?.withoutPrice ?? null]
  }

  test('says from the start that its limit stops nothing, by its own word; not once something is counted, once it is over, or when somebody enters a price', async () => {
    await share({ slug: 'main', preset: 'anthropic', baseUrl: null, models: ['claude-opus-5-5'] }, true)
    await share({ slug: 'house', models: ['house-1'] })
    const [known, open] = [{ connection: 'main', model: 'claude-opus-5-5' }, { connection: 'house', model: 'house-1' }]
    await behind({ strong: known, recommended: known, quick: open })
    const [{ project, id: itemId }] = (await w.t.admin`select project_id as project, id from work_items where org_id = ${c.orgA.id} limit 1`) as Array<{ project: string; id: string }>
    const [workspace, run, installation, repository] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
      values (${installation}, ${c.orgA.id}, 'github', '7101', 'price-org', 'organization', 'selected', '{}'::jsonb, now(), now())`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repository}, ${c.orgA.id}, ${installation}, 'github', '9101', 'price-org/shop', 'main', true, 'https://github.com/price-org/shop', 'https://github.com/price-org/shop.git', now())`
    const owner = c.members.A.owner.userId
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values (${workspace}, ${c.orgA.id}, 'cloud', ${owner}, 'interactive', 'running', 'running', now(), 'fake', now())`
    await w.t.admin`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, spent_usd, status, model_word, created_at, started_at, updated_at)
      values (${run}, ${c.orgA.id}, ${project}, ${itemId}, ${workspace}, ${repository}, ${owner}, 5, null, 'running', 'quick', now(), now(), now())`
    expect(await said(run)).toEqual([true, true])
    for (const status of ['starting', 'queued']) {
      await statusOf(run, status, 0)
      expect(await said(run)).toEqual([true, true])
    }
    await statusOf(run, 'running', 0.02)
    expect(await said(run)).toEqual([false, false])
    // the usual word has a model whose price is known
    await w.t.admin`update work_item_runs set spent_usd = 0, model_word = 'recommended' where id = ${run}`
    expect(await said(run)).toEqual([false, false])
    await w.t.admin`update work_item_runs set model_word = 'quick' where id = ${run}`
    await w.t.admin`update org_ai_connections set model_details = ${{ 'house-1': { inputPrice: 3 } }}::jsonb where org_id = ${c.orgA.id} and slug = 'house'`
    expect(await said(run)).toEqual([false, false])
    await w.t.admin`update org_ai_connections set model_details = '{}'::jsonb where org_id = ${c.orgA.id} and slug = 'house'`
    expect(await said(run)).toEqual([true, true])
    await statusOf(run, 'finished', 0)
    expect(await said(run)).toEqual([false, null])
  })
})
