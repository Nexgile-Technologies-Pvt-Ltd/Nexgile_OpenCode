/**
 * Lists of Specs and Knowledge that stand by name (#2528): numbers as numbers ("Step 2" before "Step 10"), without capitals, an accent next to
 * its letter. A list that is read page by page shows each row once, in the same order as read at once, whatever the size of a page.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROUTES, type RouteId } from '@nexgile/platform-client'
import { requestFor } from './helpers/isolation.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'

type Json = Record<string, unknown>

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  ctx = await twoOrgs(w, 'names-in-order')
}, 120_000)
afterAll(() => w?.close(), 60_000)

const COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** In an order that no list has by itself. `Step 02` and `step 2` are the same as `Step 2` for the rule, and each is there once. */
const NAMES = [...Array.from({ length: 60 }, (_, i) => `Step ${((i * 37) % 60) + 1}`), 'step 2 b', 'STEP 10 b', 'Étape 2', 'Etape 10', 'étape 1', 'Zone', 'apple', 'Äpfel 3', 'Apfel 12', '3 steps', '12 steps']

/** For a list that has a limit. */
const FEW = ['Step 10', 'Zone', 'Step 2', 'Apfel 12', 'step 3 b', 'Äpfel 3', '12 steps', 'Step 1', '3 steps']

/** Rows like one that is there, each with what is changed. */
async function copies(table: string, id: string, changes: readonly Json[], key = 'id'): Promise<void> {
  const columns = await w.t.admin<{ name: string }[]>`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER' and is_identity = 'NO' order by ordinal_position`
  const list = columns.map((c) => `"${c.name}"`).join(', ')
  await w.t.admin.unsafe(`insert into "${table}" (${list}) select ${columns.map((c) => `(r.x)."${c.name}"`).join(', ')} from (select jsonb_populate_record(t, c.value) as x from "${table}" t, jsonb_array_elements($1::text::jsonb) c where t."${key}" = $2) r`, [JSON.stringify(changes), id])
}
const uuid = () => Bun.randomUUIDv7()

interface List {
  route: RouteId
  query?: Json
  /** Makes the other rows out of the one of the fixture. */
  fill(input: { params: Record<string, string>; query?: Json }): Promise<void>
  nameOf(item: any): string
  /** Has no `limit`: the pages have the size that the service gives them, or there is one. */
  isWhole?: true
  names?: readonly string[]
}
async function versionsOf(fileId: string, ids: readonly string[]): Promise<void> {
  const object = await one('select object_id as id from knowledge_versions where file_id = $1 limit 1', fileId)
  const made = ids.map((id) => ({ file_id: id, object_id: uuid() }))
  await copies('objects', object, made.map((m) => ({ id: m.object_id, key: `${m.object_id}/names`, storage_key: `${m.object_id}/names` })))
  await copies('knowledge_versions', fileId, made, 'file_id')
}
/** A list whose rows are in one table: `where` finds the row of the fixture, `$1` is its project or its organisation. */
const simple = (route: RouteId, table: string, column: 'name' | 'title', { where = 'project_id = $1', extra = () => ({}), toName = (n) => n, names = NAMES, first }: { /** Makes the first one, where the fixture has none. */ first?: [RouteId, Json]; /** Fewer where a list has a limit. */ names?: readonly string[]; where?: string; extra?: (name: string, i: number) => Json; toName?: (n: string) => string } = {}): List => ({
  route,
  isWhole: true,
  names,
  async fill({ params }) {
    if (first) {
      const { method, path } = requestFor(ROUTES[first[0]], { params: { orgId: ctx.orgA.id, ...params } } as never)
      expect((await w.call(ctx.members.A.owner, method, path, first[1])).status).toBeLessThan(300)
    }
    const id = await one(`select id from ${table} where ${where} order by id desc limit 1`, where.includes('org_id') ? ctx.orgA.id : (params.projectId ?? params.specId)!)
    await copies(table, id, names.map((name, i) => ({ id: uuid(), [column]: toName(name), ...extra(name, i) })))
  },
  nameOf: (row) => names.find((n) => toName(n) === row[column]) ?? row[column],
})
const slug = (i: number) => `step-${i}-${uuid().slice(-6)}`
const one = async (sql: string, ...values: string[]) => ((await w.t.admin.unsafe(sql, values))[0] as { id: string }).id

const LISTS: List[] = [
  {
    route: 'specs.knowledge.project.list',
    async fill({ params }) {
      const file = await one(`select id from knowledge_files where project_id = $1 and status <> 'deleted' and kind = 'file' order by id limit 1`, params.projectId!)
      const made = NAMES.map((name) => ({ id: uuid(), name: `${name}.md` }))
      await copies('knowledge_files', file, made)
      await versionsOf(file, made.map((m) => m.id))
    },
    names: NAMES.map((name) => `${name}.md`),
    nameOf: (f) => f.name,
  },
  {
    route: 'specs.workItems.list',
    query: { sort: 'title' },
    async fill({ params }) {
      const item = (await w.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/spec-projects/${params.projectId}/work-items`, { title: 'First' })).body.id as string
      await copies('work_items', item, NAMES.map((title, i) => ({ id: uuid(), title, number: 1000 + i })))
    },
    nameOf: (i) => i.title,
  },
  {
    route: 'specs.projects.stage',
    async fill({ params }) {
      const spec = await one('select s.id from specs s join spec_documents d on d.spec_id = s.id where s.project_id = $1 order by s.id limit 1', params.projectId!)
      const document = await one(`select id from spec_documents where spec_id = $1 and kind in ('requirements', 'bugfix') limit 1`, spec)
      const made = NAMES.map((title, i) => ({ id: uuid(), title, slug: `step-${i}-${uuid().slice(-6)}` }))
      await copies('specs', spec, made)
      await copies('spec_documents', document, made.map((m) => ({ id: uuid(), spec_id: m.id, title: m.title })))
    },
    nameOf: (r) => r.specName ?? r.title,
  },
  {
    route: 'specs.platform.objects',
    async fill({ params }) {
      const object = await one('select id from vendor_objects where project_id = $1 limit 1', params.projectId!)
      await copies('vendor_objects', object, NAMES.map((name) => ({ id: uuid(), name, key: uuid() })))
    },
    nameOf: (o) => o.name,
  },
  {
    route: 'specs.ruleReasons.rules',
    isWhole: true,
    async fill({ params }) {
      const rule = await one('select id from feature_rules where project_id = $1 limit 1', params.projectId!)
      const document = await one('select document_id as id from feature_rules where id = $1', rule)
      const made = NAMES.map((title, i) => ({ id: uuid(), title, name: slug(i), position: null }))
      await copies('spec_documents', document, made)
      await copies('feature_rules', rule, made.map((m) => ({ id: uuid(), document_id: m.id, text_key: new Bun.CryptoHasher('sha256').update(m.id).digest('hex') })))
    },
    nameOf: (r) => r.feature,
  },
  simple('specs.skills.list', 'spec_documents', 'title', { where: "project_id = $1 and kind = 'skill'", extra: (_, i) => ({ name: slug(i) }) }),
  simple('specs.contracts.list', 'spec_documents', 'name', { first: ['specs.contracts.create', { name: 'first.yaml' }], where: "spec_id = $1 and kind = 'contract'", toName: (n) => `${n.normalize('NFD').replace(/[^a-z0-9 ]/gi, '').replaceAll(' ', '-')}.yaml`, names: FEW.slice(1) }),
  {
    route: 'specs.programmes.list',
    isWhole: true,
    names: FEW,
    async fill() {
      const { method, path } = requestFor(ROUTES['specs.programmes.create'], { params: { orgId: ctx.orgA.id } } as never)
      for (const [i, name] of FEW.entries()) expect((await w.call(ctx.members.A.owner, method, path, { name, key: `PRG${i}`, visibility: 'private' })).body.error?.message).toBeUndefined()
    },
    nameOf: (p) => p.name,
  },
  simple('specs.publishTargets.list', 'publish_targets', 'name', { where: 'org_id = $1', names: FEW }),
  simple('specs.knowledgeConnections.list', 'knowledge_connections', 'name', { where: 'org_id = $1', names: FEW }),
]

const read = async (route: RouteId, input: { params: Record<string, string>; query?: Json }, more: Json) => {
  const { method, path } = requestFor(ROUTES[route], { ...input, params: { orgId: ctx.orgA.id, ...input.params }, query: { ...input.query, ...more } } as never)
  const answer = await w.call(ctx.members.A.owner, method, path)
  expect([route, answer.status, answer.body?.error?.message]).toEqual([route, 200, undefined])
  return { items: (answer.body.items ?? answer.body.rows ?? answer.body.objects ?? answer.body.rules ?? answer.body.targets ?? answer.body.connections ?? answer.body.templates ?? answer.body.programmes ?? answer.body.skills ?? answer.body.documents ?? answer.body.automations) as any[], next: answer.body.nextCursor as string | null }
}

for (const list of LISTS)
  test(`${list.route}${list.query ? ` ${JSON.stringify(list.query)}` : ''}: by name as a person reads it, and each row once in pages of any size`, async () => {
    const made = (await (ISOLATION_FIXTURES[list.route] as Extract<IsolationFixture, { setup: unknown }>).setup(ctx)).input as unknown as { params: Record<string, string>; query?: Json }
    await list.fill(made)
    const input = { params: made.params, query: { ...made.query, ...list.query } }
    const all = async (limit: number) => {
      const found: string[] = []
      for (let cursor: string | null = null, pages = 0; pages < 200; pages++) {
        const page = await read(list.route, input, { ...(!list.isWhole && { limit: String(limit) }), ...(cursor && { cursor }) })
        found.push(...page.items.map(list.nameOf))
        if (!page.next) return found
        cursor = page.next
      }
      throw new Error('the list has no end')
    }
    const atOnce = await all(100)
    const names = list.names ?? NAMES
    const ours = atOnce.filter((n) => names.includes(n))
    expect([...ours].sort()).toEqual([...names].sort())
    if (!list.isWhole) for (const limit of [1, 7, 50]) expect(await all(limit)).toEqual(atOnce)
    const wrong = ours.flatMap((name, i) => (i > 0 && COLLATOR.compare(ours[i - 1]!, name) > 0 ? [`${ours[i - 1]} before ${name}`] : []))
    expect(wrong).toEqual([])
  }, 60_000)
