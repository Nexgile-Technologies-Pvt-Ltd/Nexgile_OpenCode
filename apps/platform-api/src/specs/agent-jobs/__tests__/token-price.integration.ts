/**
 * QAL-2 on PostgreSQL: what a token costs the organisation's agent, before the work that is asked about measured anything: from its last jobs
 * with the model that works now, else from the price that was entered for the model, else nothing. Never from another organisation's jobs.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../store.ts'
import { priceOfQuestion, tokenPrice } from '../token-price.ts'

let w: OrgsWorld
let c: TwoOrgContext
const projects = {} as Record<'A' | 'B', string>
const orgOf = (side: 'A' | 'B') => (side === 'A' ? c.orgA.id : c.orgB.id)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tokp')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  for (const side of ['A', 'B'] as const)
    await w.t.db.withOrg(
      orgOf(side),
      async (tx) => {
        projects[side] = (await createProject(tx, sctx, { userId: c.members[side].owner.userId, source: 'person' }, { name: 'Prices', key: 'PRC', description: 'QAL-2', visibility: 'private' })).id
      },
      { userId: c.members[side].owner.userId },
    )
})
afterAll(async () => w.close())
beforeEach(async () => {
  await w.t.admin`delete from agent_jobs where org_id in (${c.orgA.id}, ${c.orgB.id})`
  await w.t.admin`delete from org_ai_policies where org_id in (${c.orgA.id}, ${c.orgB.id})`
  await w.t.admin`delete from org_ai_connections where org_id in (${c.orgA.id}, ${c.orgB.id})`
})

/** The organisation's agent works with this model. */
async function works(model: string | null, details: Record<string, { inputPrice?: number; outputPrice?: number }> = {}, at = new Date('2026-08-01T10:00:00Z')) {
  const slug = `ours-${crypto.randomUUID().slice(-6)}`
  await w.t.admin`
    insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, model_details, key_ciphertext, key_last4, created_at, updated_at)
    values (${crypto.randomUUID()}, ${c.orgA.id}, ${slug}, 'Our key', 'pi_compat', 'custom', ${[model ?? 'one']}::jsonb, ${model}, ${details}::jsonb, ${Buffer.from('x')}, 'abcd', ${at}, ${at})`
  await w.t.admin`insert into org_ai_policies (org_id, default_connection_slug, updated_at) values (${c.orgA.id}, ${slug}, ${at}) on conflict (org_id) do update set default_connection_slug = excluded.default_connection_slug, updated_at = excluded.updated_at`
}
/** Ended jobs of the agent, each with this cost. */
async function jobs(n: number, model: string | null, usd: number | null, tokens: [number, number] = [6_000, 1_000], o: { side?: 'A' | 'B'; at?: string } = {}) {
  const side = o.side ?? 'A'
  const at = new Date(o.at ?? '2026-08-02T10:00:00Z')
  for (let i = 0; i < n; i++)
    await w.t.admin`
      insert into agent_jobs (id, org_id, project_id, kind, status, base_versions, max_cost_usd, cost_usd, model, input_tokens, output_tokens, source, created_at, started_at, finished_at)
      values (${crypto.randomUUID()}, ${orgOf(side)}, ${projects[side]}, 'analyze', 'succeeded', '[]'::jsonb, 1, ${usd}, ${model}, ${tokens[0]}, ${tokens[1]}, 'automation', ${at}, ${at}, ${at})`
}
const price = async () => {
  const found = await w.t.db.withOrg(c.orgA.id, (tx) => tokenPrice(tx), { userId: c.members.A.owner.userId })
  return found === null ? null : Math.round(found * 1e6 * 1000) / 1000
}

const question = (o: Parameters<typeof priceOfQuestion>[1]) => w.t.db.withOrg(c.orgA.id, (tx) => priceOfQuestion(tx, o), { userId: c.members.A.owner.userId })

describe('what one question costs', () => {
  test('from a small model to a large one while nothing is known, and about what is known; each turn is told its task again', async () => {
    // 2,000 before it, 8,000 to read and 400 to write, which count as 1,600
    expect(await question({ read: 8_000, write: 400 })).toEqual({ lowUsd: 0.0018, highUsd: 0.0348 })
    await works('small', { small: { inputPrice: 1 } })
    expect(await question({ read: 8_000, write: 400 })).toEqual({ lowUsd: 0.0035, highUsd: 0.0174 })
    expect(await question({ read: 8_000, write: 400, turns: 3 })).toEqual({ lowUsd: 0.0047, highUsd: 0.0234 })
  })

  test('nothing is made up for a model that nobody entered a price for, also when work of before had one', async () => {
    await works('small')
    expect(await question({ read: 8_000, write: 400 })).toBeNull()
    await jobs(3, 'small', 0.002)
    expect(await question({ read: 8_000, write: 400 })).toBeNull()
    // of another organisation: its own connection is asked, and it has none
    const other = await w.t.db.withOrg(c.orgB.id, (tx) => priceOfQuestion(tx, { read: 8_000, write: 400 }), { userId: c.members.B.owner.userId })
    expect(other).toEqual({ lowUsd: 0.0018, highUsd: 0.0348 })
  })
})

describe('what a token costs', () => {
  test('nothing says it: no connection, a connection without a price, two jobs only', async () => {
    expect(await price()).toBeNull()
    await works('small')
    expect(await price()).toBeNull()
    await jobs(2, 'small', 0.002)
    expect(await price()).toBeNull()
  })

  test('from three jobs on what they cost; one that is written counts as four that are read', async () => {
    await works('small', { small: { inputPrice: 9 } })
    await jobs(2, 'small', 0.002)
    // the price that was entered, until there are enough
    expect(await price()).toBe(9)
    await jobs(1, 'small', 0.002)
    expect(await price()).toBe(0.2)
  })

  test('a job with another model, one that cost nothing and one of another organisation say nothing', async () => {
    await works('small', { small: { inputPrice: 0.3 } })
    await jobs(5, 'large', 1)
    await jobs(5, 'small', 0)
    await jobs(5, 'small', null)
    await jobs(5, 'small', 1, [0, 0])
    await jobs(5, 'small', 1, [6_000, 1_000], { side: 'B' })
    expect(await price()).toBe(0.3)
    // the name with which a workspace calls the same model
    await jobs(3, 'pi/small', 0.001)
    expect(await price()).toBe(0.1)
  })

  test('a connection that names no model: the jobs since it was chosen', async () => {
    await works(null)
    await jobs(5, 'large', 1, [6_000, 1_000], { at: '2026-07-31T10:00:00Z' })
    expect(await price()).toBeNull()
    await jobs(3, 'small', 0.001)
    expect(await price()).toBe(0.1)
  })

  test('only the last fifty jobs: a price that changed is soon known', async () => {
    await works('small')
    await jobs(10, 'small', 1, [6_000, 1_000], { at: '2026-08-01T12:00:00Z' })
    await jobs(50, 'small', 0.001)
    expect(await price()).toBe(0.1)
  })
})
