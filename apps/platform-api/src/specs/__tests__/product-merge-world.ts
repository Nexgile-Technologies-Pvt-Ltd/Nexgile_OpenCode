/**
 * What the tests of RPL-8 share: two organisations, people with roles, made-up products with a feature tree, and calls of
 * the routes that hold every good answer against its schema.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_PARITY_ROUTES, SPECS_PRODUCT_MERGE_ROUTES, type ParityItem, type ParityPlan, type ProductMerge, type ProductMergeList, type ProductMergeRow, type ProductMergeTree } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { longRunOfAnswer } from '../agent-chat/__tests__/long-run.ts'
import { moveFeature } from '../feature-tree.ts'
import { createProjectDoc, deleteProjectDoc } from '../project-docs.ts'
import { archiveProject, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

/** `newOnly` has a role on the target only, `aOnly` on the target and the first product; `nobody` is a member without one. */
export type Who = 'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'newOnly' | 'aOnly' | 'nobody' | 'outsider' | 'solo'
const TEAM = [['admin', 'admin'], ['editor', 'editor'], ['second', 'editor'], ['viewer', 'viewer']] as const

/** Titles; a list after one holds what is below it. */
export type Tree = ReadonlyArray<string | Tree>
export interface Product {
  id: string
  key: string
  /** Its features by their titles, the first of each. */
  f: Record<string, string>
}
export interface Merge {
  projectId: string
  mergeId: string
}
type MergeOf = Merge & ProductMerge
type RouteName = keyof typeof SPECS_PRODUCT_MERGE_ROUTES
type Params = { orgId?: string; projectId: string; mergeId?: string; rowId?: string }

/** The rules of a feature that the world gives it, when a test names none. */
export const rulesFor = (title: string): string[] => [`The ${title.toLowerCase()} works.`]
export const textOf = (title: string, rules: readonly string[]) => `# ${title}\n\n## Overview\n\nWhat ${title} is for.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`

export interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of the answer
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

export type ProductMergeWorld = Awaited<ReturnType<typeof productMergeWorld>>

export async function productMergeWorld(prefix: string) {
  const w: OrgsWorld = await orgsWorld()
  await ensureInternalAgentClient(w.t.db)
  const c: TwoOrgContext = await twoOrgs(w, prefix)
  const A = c.orgA.id
  const P = { owner: c.members.A.owner, outsider: c.members.B.owner } as Record<Who, Person>
  for (const who of ['admin', 'editor', 'second', 'viewer', 'newOnly', 'aOnly', 'nobody'] as const) {
    P[who] = await w.signIn(`${prefix}-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  /** The app with one switch off for everybody. */
  const without = async (flag: string): Promise<WorldApp> => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    return w.app({ deps: { flags } })
  }
  const off = await without('specs.product_merge')

  const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
  const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })

  async function call(who: Who | null, name: RouteName, params: Params, body?: unknown, opts: { via?: WorldApp; query?: Record<string, string> } = {}): Promise<Answer> {
    const r = SPECS_PRODUCT_MERGE_ROUTES[name]
    const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : (params as unknown as Record<string, string>)[k]!))
    const a = await (opts.via ?? w).call(who === null ? null : P[who], r.method, opts.query ? `${path}?${new URLSearchParams(opts.query)}` : path, body)
    if (a.status < 300 && a.status !== 204) r.response.parse(a.body)
    return a
  }
  const good = (a: Answer, status = 200): Answer => {
    if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}${a.status === 500 ? ` ${w.lines.findLast((l) => l.includes('"error"'))?.slice(0, 2_000)}` : ''}`)
    return a
  }
  const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]
  const pathsOf = (a: Answer): unknown => [a.status, a.body.error?.details?.map?.((d: { path: string }) => d.path)]

  let count = 0
  const key = () => `M${String.fromCharCode(65 + (++count % 26))}${String.fromCharCode(65 + (Math.floor(count / 26) % 26))}`

  /** A private project with these features: the team has a role on it, and `more`. */
  async function product(name: string, tree: Tree, opts: { rules?: (title: string) => string[]; more?: Who[] } = {}): Promise<Product> {
    const made = { id: '', key: key(), f: {} as Record<string, string> }
    await inOrg(async (tx) => {
      made.id = (await createProject(tx, sctx, person(P.owner), { name, key: made.key, description: 'RPL-8', visibility: 'private' })).id
      for (const [who, role] of TEAM) await putMember(tx, sctx, person(P.owner), made.id, P[who].userId, role)
      for (const who of opts.more ?? []) await putMember(tx, sctx, person(P.owner), made.id, P[who].userId, 'editor')
      let n = 0
      const plant = async (list: Tree, parentId: string | null) => {
        let last: string | null = null
        for (const entry of list) {
          if (typeof entry !== 'string') {
            await plant(entry, last)
            continue
          }
          const doc = await createProjectDoc(tx, sctx, person(P.owner), made.id, { kind: 'feature', name: `feature-${++n}`, title: entry })
          await writeMarkdown(tx, doc.id, textOf(entry, (opts.rules ?? rulesFor)(entry)))
          if (parentId) await moveFeature(tx, sctx, person(P.owner), doc.id, { parentId })
          made.f[entry] ??= doc.id
          last = doc.id
        }
      }
      await plant(tree, null)
    })
    return made
  }
  const add = (projectId: string, title: string, parentId?: string, rules = rulesFor(title)) =>
    inOrg(async (tx) => {
      const doc = await createProjectDoc(tx, sctx, person(P.owner), projectId, { kind: 'feature', name: `later-${++count}`, title })
      await writeMarkdown(tx, doc.id, textOf(title, rules))
      if (parentId) await moveFeature(tx, sctx, person(P.owner), doc.id, { parentId })
      return doc.id
    })
  const move = (id: string, parentId: string | null) => inOrg((tx) => moveFeature(tx, sctx, person(P.owner), id, { parentId }))
  const rewrite = (id: string, title: string, rules: readonly string[]) => inOrg((tx) => writeMarkdown(tx, id, textOf(title, rules)))
  const remove = (id: string) => inOrg((tx) => deleteProjectDoc(tx, sctx, person(P.owner), id))

  /** The two shops of the story: 40 features each, 25 of them common, in trees of their own. The names of the common ones are written another way in B. */
  async function shops(more: Who[] = []): Promise<{ target: string; sides: string[]; a: Product; b: Product }> {
    const common = Array.from({ length: 25 }, (_, n) => `Till ${n + 1}`)
    const alone = (side: string) => Array.from({ length: 15 }, (_, n) => `Only ${side} ${n + 1}`)
    const a = await product('Shop A', [...common.slice(0, 10), common.slice(10, 20), ...common.slice(20), alone('A')], { more })
    const b = await product('Shop B', [...alone('B').slice(0, 5), ...common.toReversed().map((t) => t.toUpperCase().replace(' ', ' - ')), alone('B').slice(5)])
    const target = await product('New shop', [], { more })
    return { target: target.id, sides: [a.id, b.id], a, b }
  }

  async function start(s: { target: string; sides: string[]; folders?: Array<string | null>; targetFolder?: string }, name = 'One shop of two', who: Who = 'editor'): Promise<MergeOf> {
    const body = { name, sides: s.sides.map((projectId, n) => ({ projectId, folderId: s.folders?.[n] ?? null })), targetFolderId: s.targetFolder ?? null }
    const merge = good(await call(who, 'specs.productMerges.create', { projectId: s.target }, body), 201).body as ProductMerge
    return { ...merge, projectId: s.target, mergeId: merge.id }
  }
  const at = ({ projectId, mergeId }: Merge) => ({ projectId, mergeId })
  const get = async (merge: Merge, who: Who = 'editor'): Promise<ProductMerge> => good(await call(who, 'specs.productMerges.get', at(merge))).body
  const list = async (projectId: string, who: Who = 'editor'): Promise<ProductMergeList> => good(await call(who, 'specs.productMerges.list', { projectId })).body
  async function rows(merge: Merge, query: Record<string, string> = {}, who: Who = 'editor'): Promise<ProductMergeRow[]> {
    const out: ProductMergeRow[] = []
    let cursor: string | null = null
    do {
      const page = good(await call(who, 'specs.productMerges.rows', at(merge), undefined, { query: { limit: '100', ...query, ...(cursor ? { cursor } : {}) } })).body as { items: ProductMergeRow[]; nextCursor: string | null; total: number }
      out.push(...page.items)
      cursor = page.nextCursor
      if (!cursor) expect(out).toHaveLength(page.total)
    } while (cursor)
    return out
  }
  /** The first row that is called so, or has a feature that is; without a title the first one. */
  async function row(merge: Merge, title: string | undefined, who: Who = 'editor'): Promise<ProductMergeRow> {
    const all = await rows(merge, {}, who)
    const found = title === undefined ? all[0] : (all.find((r) => r.name === title) ?? all.find((r) => r.features.some((f) => f.title === title)))
    if (!found) throw new Error(`no row ${title}`)
    return found
  }
  const ref = (r: Pick<ProductMergeRow, 'id' | 'version'>) => ({ id: r.id, version: r.version })
  /** Chooses for the rows of these names, or for the given ones. */
  async function choose(merge: Merge, which: readonly string[] | readonly ProductMergeRow[], body: Record<string, unknown>, who: Who = 'editor'): Promise<ProductMergeRow[]> {
    const all = await rows(merge, {}, who)
    const wanted = which.map((x) => (typeof x === 'string' ? all.find((r) => r.name === x)! : x))
    const out: ProductMergeRow[] = []
    for (let n = 0; n < wanted.length; n += 100) out.push(...(good(await call(who, 'specs.productMerges.choose', at(merge), { rows: wanted.slice(n, n + 100).map(ref), ...body })).body.rows as ProductMergeRow[]))
    return out
  }
  async function change(merge: Merge, title: string, body: Record<string, unknown>, who: Who = 'editor'): Promise<ProductMergeRow> {
    const r = await row(merge, title, who)
    return good(await call(who, 'specs.productMerges.updateRow', { ...at(merge), rowId: r.id }, { version: r.version, ...body })).body.rows[0]
  }
  const tree = async (merge: Merge, who: Who = 'editor'): Promise<ProductMergeTree> => good(await call(who, 'specs.productMerges.tree', at(merge))).body
  const make = async (merge: Merge, body: Record<string, unknown> = {}, who: Who = 'editor') => call(who, 'specs.productMerges.make', at(merge), { version: (await get(merge)).version, ...body })

  // ---- the parity lists of the sides ----

  const parityPath = (projectId: string, rest = '') => `${SPECS_PARITY_ROUTES['specs.parity.list'].path.replace(':orgId', A).replace(':projectId', projectId)}${rest}`
  const plans = async (projectId: string, who: Who = 'editor') => good(await w.call(P[who], 'GET', parityPath(projectId))).body.items as Array<{ id: string; name: string }>
  const plan = async (merge: Merge, planId: string, who: Who = 'editor'): Promise<ParityPlan> => good(await w.call(P[who], 'GET', parityPath(merge.projectId, `/${planId}`))).body
  /** The items of a side's list. */
  async function items(merge: Merge, planId: string, query: Record<string, string> = {}, who: Who = 'editor'): Promise<ParityItem[]> {
    const out: ParityItem[] = []
    let cursor: string | null = null
    do {
      const page = good(await w.call(P[who], 'GET', parityPath(merge.projectId, `/${planId}/items?${new URLSearchParams({ limit: '100', ...query, ...(cursor ? { cursor } : {}) })}`))).body as { items: ParityItem[]; nextCursor: string | null }
      out.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    return out
  }

  const refs = (list: readonly ParityItem[]) => list.map((i) => ({ id: i.id, version: i.version }))
  /** `who` agrees to the drops of a side's list. */
  const agree = (merge: Merge, planId: string, list: readonly ParityItem[], who: Who) => w.call(P[who], 'POST', parityPath(merge.projectId, `/${planId}/second`), { items: refs(list), agree: true })
  /** `who` does not agree: the features are open again in the side's list. */
  const refuse = (merge: Merge, planId: string, list: readonly ParityItem[], reason: string, who: Who) => w.call(P[who], 'POST', parityPath(merge.projectId, `/${planId}/second`), { items: refs(list), agree: false, reason })
  const pair = (merge: Merge, planId: string, item: ParityItem, ids: readonly string[]) => w.call(P.editor, 'PUT', parityPath(merge.projectId, `/${planId}/items/${item.id}/pairs`), { version: item.version, with: ids })
  const deletePlan = (merge: Merge, planId: string, who: Who) => w.call(P[who], 'DELETE', parityPath(merge.projectId, `/${planId}`))

  /** The project is archived, and purged later. */
  async function purge(projectId: string): Promise<void> {
    await inOrg((tx) => archiveProject(tx, sctx, person(P.owner), projectId))
    await w.t.admin`delete from spec_projects where id = ${projectId}`
  }
  /** Fills a project with features, faster than one after another. */
  const fill = (projectId: string, n: number) =>
    w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, position, markdown, markdown_sha256, size_bytes)
      select gen_random_uuid(), ${A}, ${projectId}, 'feature', 'big-' || n, 'Big ' || n, 'a' || lpad(n::text, 4, '0') || '1', '', repeat('0', 64), 0 from generate_series(1, ${n}) n`

  /** A contract of a project, whose clauses name these documents. */
  async function contract(projectId: string, name: string, clauses: ReadonlyArray<{ number: string; body: string; documents: readonly string[]; state?: string; status?: string }>): Promise<{ id: string; demands: string[] }> {
    const made = { id: crypto.randomUUID() as string, demands: [] as string[] }
    await inOrg(async (tx) => {
      await tx.named('test.list')`insert into demand_lists (id, org_id, project_id, name, kind, created_by) values (${made.id}, ${tx.orgId}, ${projectId}, ${name}, 'contract', ${P.owner.userId})`
      for (const [n, x] of clauses.entries()) {
        const id = crypto.randomUUID()
        made.demands.push(id)
        await tx.named('test.clause')`
          insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, status, source)
          values (${id}, ${tx.orgId}, ${made.id}, 1, ${n}, ${x.number}, ${x.number}, ${x.body}, ${n.toString(16).padStart(64, '0')}, 'must', 'listed', 'person')`
        if (x.state) await tx.named('test.answer')`insert into demand_answers (org_id, project_id, demand_id, state, answer, reason) values (${tx.orgId}, ${projectId}, ${id}, ${x.state}, '', 'Not ours')`
        for (const documentId of x.documents)
          await tx.named('test.link')`
            insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, status, source) values (${crypto.randomUUID()}, ${tx.orgId}, ${projectId}, ${id}, ${documentId}, 'Overview', ${x.status ?? 'accepted'}, 'person')`
      }
    })
    return made
  }
  /** Only `who` reads the contract from now on. */
  const limitTo = (listId: string, who: Who) =>
    inOrg(async (tx) => {
      await tx.named('test.limit')`update demand_lists set is_limited = true where org_id = ${tx.orgId} and id = ${listId}`
      await tx.named('test.member')`insert into demand_list_members (org_id, list_id, user_id) values (${tx.orgId}, ${listId}, ${P[who].userId})`
    })

  /** What `setup` makes in the personal space of a new person, and calls of theirs. */
  async function personal<T>(setup: (create: (name: string, titles: readonly string[]) => Promise<string>) => Promise<T>) {
    const solo = await w.signIn(`${prefix}-solo-${Date.now().toString(36)}@solo.test`)
    const orgId = good(await w.call(solo, 'POST', '/api/v1/me/personal-space', {})).body.org.id as string
    const create = (name: string, titles: readonly string[]) =>
      w.t.db.withOrg(
        orgId,
        async (tx) => {
          const { id } = await createProject(tx, sctx, person(solo), { name, key: key(), visibility: 'private' })
          for (const [n, title] of titles.entries()) await createProjectDoc(tx, sctx, person(solo), id, { kind: 'feature', name: `feature-${n}`, title })
          return id
        },
        { userId: solo.userId },
      )
    P.solo = solo
    return { ...(await setup(create)), call: (name: RouteName, params: Params, body?: unknown) => call('solo', name, { ...params, orgId }, body) }
  }

  /** The features of a project as its tree has them: level and title. */
  const features = async (projectId: string) =>
    ((await w.t.admin`
      with recursive t as (
        select id, title, 1 as level, array[position] as path from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null and parent_id is null
        union all select d.id, d.title, t.level + 1, t.path || d.position from spec_documents d join t on d.parent_id = t.id where d.deleted_at is null
      ) select id, title, level from t order by path collate "C"`) as Array<{ id: string; title: string; level: number }>)
  const markdownOf = async (id: string): Promise<string> => ((await w.t.admin`select markdown from spec_documents where id = ${id}`) as Array<{ markdown: string }>)[0]!.markdown
  /** What the audit log and the activity say of a merge. */
  const told = async (mergeId: string) => ({
    audits: ((await w.t.admin`select details from audit_events where action = 'specs.product_merge.changed' and target_id = ${mergeId} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details),
    activity: ((await w.t.admin`select data from spec_activity where verb = 'specs.product_merge.changed' and object_id = ${mergeId} order by id`) as Array<{ data: Record<string, unknown> }>).map((r) => r.data),
  })

  const tokens: string[] = []
  /** Calls `propose_merge` as an answer of Ask the agent in the target, for `who`. */
  async function asAgent(projectId: string, who: Who, args: Record<string, unknown>, opts: { via?: WorldApp; scopes?: string[] } = {}): Promise<ToolResult & { listed: boolean }> {
    const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${P[who].userId})`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
    const issued = await issueInternalAgentToken(w.t.db, { userId: P[who].userId, orgId: A, projectId, scopes: opts.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
    tokens.push(issued.accessToken)
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => (opts.via ?? w).fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
    try {
      const r = (await client.callTool({ name: 'propose_merge', arguments: args })) as ToolResult
      if (!r.isError) SPECS_MCP_TOOLS.propose_merge.output.parse(r.structuredContent)
      if (!r.isError) expect(await longRunOfAnswer(w.t.db, { orgId: A, userId: P[who].userId, projectId, messageId })).toBe('merge')
      return { ...r, listed: (await client.listTools()).tools.some((t) => t.name === 'propose_merge') }
    } finally {
      await client.close()
    }
  }

  /** The rules of a feature, in the order of its text. */
  const rulesIn = (documentId: string) => w.t.admin`select id, ref, text from feature_rules where document_id = ${documentId} and gone_at is null order by position` as Promise<Array<{ id: string; ref: string | null; text: string }>>
  /** The place in the code that a rule of a feature rests on. */
  async function evidence(product: Product, documentId: string, ref: string, path: string, line: number): Promise<void> {
    const id = crypto.randomUUID()
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      values (${id}, ${A}, ${product.id}, ${documentId}, ${ref}, 'x', 'code', ${id.replaceAll('-', '').repeat(2)}, 'agent', now(), now())`
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      values (${id}, ${A}, ${product.id}, 'acme/shop', ${path}, ${line}, ${line + 2}, ${'c'.repeat(40)}, 'x', 'checked', now())`
  }

  /** Closes the world; `secrets` are words that must never be in a log line, an audit entry or an activity row. */
  async function close(secrets: readonly string[], apps: readonly WorldApp[] = []): Promise<void> {
    const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.%' union all select data::text from spec_activity where verb like 'specs.product_merge%' or verb like 'specs.parity%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
    const logs = [w, off, ...apps].flatMap((x) => x.lines).join('\n')
    await w.close()
    expect(kept).toContain('"change"')
    for (const secret of [...secrets, ...tokens]) {
      expect(kept).not.toContain(secret)
      expect(logs).not.toContain(secret)
    }
  }

  return { w, c, A, P, sctx, off, without, person, inOrg, call, good, reasonOf, pathsOf, product, add, move, rewrite, remove, shops, start, get, list, rows, row, ref, choose, change, tree, make, plans, plan, items, agree, refuse, pair, deletePlan, purge, fill, contract, limitTo, personal, features, markdownOf, told, asAgent, rulesIn, evidence, close }
}
