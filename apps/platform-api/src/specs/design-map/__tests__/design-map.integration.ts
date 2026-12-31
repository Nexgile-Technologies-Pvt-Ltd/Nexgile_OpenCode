/**
 * MAP-1 through HTTP on PostgreSQL: the map of a project's system from its design documents (`GET …/design-map?level=`), and
 * "Update from the code" (`POST …/design-map/from-code`) with OPS-01's fake GitHub.
 *
 * How a map is made of texts is unit tested in build.test.ts, and how parts are found in repositories in find.test.ts. The
 * permission matrix of both routes is in specs/__tests__/api.integration.ts, their tenant isolation in test/isolation-fixtures.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DESIGN_MAP_LIMITS, DesignMap, DesignMapFromCode, SuggestionList, type DesignMapBox } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { connectionsWorld, type ConnectionsWorld, type Project } from '../../connections/__tests__/world.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import { nameKey } from '../build.ts'
import { MADE_UP } from './repositories.ts'
import { SHOP, type ShopDocument } from './shop-documents.ts'

setDefaultTimeout(60_000)

const NAMES = ['shop', 'claims', 'visits', 'visits-app', 'visits-deploy', 'empty', 'gone', 'growing'] as const
type Name = (typeof NAMES)[number]
const full = (name: Name) => `octo-org/${name}`
const git = {} as Record<Name, string>

let gh: FakeGitHub
let x: ConnectionsWorld
let P: ConnectionsWorld['P']

/** A commit of `files` on main of a repository of the fake. */
async function pushFiles(name: Name, files: Record<string, string>): Promise<void> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const answer = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const { token } = (await answer.json()) as { token: string }
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${full(name)}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const head = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', { base_tree: head.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [head.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = NAMES.map((name, i) => ({ fullName: full(name), id: 53_000 + i, private: true, defaultBranch: 'main' }))
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: NAMES.map(full), users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  x = await connectionsWorld('dmap', { config: { github: githubConfigOf(gh) }, closed: ['specs.full_depth'] })
  P = x.P
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await x.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${x.A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [i, name] of NAMES.entries()) {
    git[name] = Bun.randomUUIDv7()
    await x.w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, removed_at)
      values (${git[name]}, ${x.A}, ${installation}, 'github', ${String(53_000 + i)}, ${full(name)}, 'main', true, ${`${gh.webUrl}/${full(name)}`}, ${`${gh.webUrl}/${full(name)}.git`}, ${now}, ${name === 'gone' ? now : null})`
  }
  // the three made-up systems, each file with a text or with none
  const [shop, claims, visits] = MADE_UP.map(([, make]) => make())
  const texts = (at: { files: { paths: ReadonlySet<string>; texts: ReadonlyMap<string, string> } }) => Object.fromEntries([...at.files.paths].map((p) => [p, at.files.texts.get(p) ?? '// nothing\n']))
  await pushFiles('shop', texts(shop!.repositories[0]!))
  await pushFiles('claims', texts(claims!.repositories[0]!))
  for (const [i, name] of (['visits', 'visits-app', 'visits-deploy'] as const).entries()) await pushFiles(name, texts(visits!.repositories[i]!))
}, 120_000)

afterAll(async () => {
  await x?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  x.w.clock.now += 7_201_000
})

// ── what the tests say ──────────────────────────────────────────────────────

const mapPath = (p: Project, level?: string) => `${x.org}/spec-projects/${p.id}/design-map${level === undefined ? '' : `?level=${encodeURIComponent(level)}`}`
async function mapOf(p: Project, level?: string, who: Person = P.viewer): Promise<DesignMap> {
  const res = await x.w.call(who, 'GET', mapPath(p, level))
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return DesignMap.parse(res.body)
}
const fromCode = (p: Project, who: Person | null = P.commenter, headers: Record<string, string> = {}) => x.w.call(who, 'POST', `${x.org}/spec-projects/${p.id}/design-map/from-code`, undefined, headers)
async function update(p: Project, who: Person = P.commenter): Promise<DesignMapFromCode> {
  const res = await fromCode(p, who)
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return DesignMapFromCode.parse(res.body)
}
const box = (map: DesignMap, name: string): DesignMapBox => {
  const found = map.boxes.filter((b) => b.name === name)
  expect([name, found.length]).toEqual([name, 1])
  return found[0]!
}
const said = (map: DesignMap) => map.boxes.map((b) => `${b.kind} ${b.name}${b.parent ? ` in ${map.boxes.find((p) => p.id === b.parent)!.name}` : ''}`).sort()
const arrowsOf = (map: DesignMap) => {
  const names = new Map(map.boxes.map((b) => [b.id, b.name]))
  return map.arrows.map((a) => `${names.get(a.from)} > ${names.get(a.to)}`).sort()
}

const connect = async (p: Project, ...names: Name[]) => {
  for (const name of names) {
    x.w.clock.now += 61_000
    if (name === 'gone') {
      await x.w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${git[name]}, '.nexgile/specs', '.nexgile/steering', now(), now())`
    } else await x.ok(P.owner, 'POST', `/spec-projects/${p.id}/repositories`, { gitRepositoryId: git[name] })
  }
}
const design = async (p: Project, d: Pick<ShopDocument, 'title' | 'name' | 'scope' | 'text'>): Promise<string> => {
  const { id } = await x.document(p, { kind: 'system_design', name: d.name, title: d.title, scope: d.scope })
  await x.write(id, `---\ninclusion: manual\nkind: system-design\nscope: ${d.scope}\n---\n\n# ${d.title}\n\n${d.text}\n`)
  return id
}
/** The made-up shop of the plan's picture. */
async function aShop(o: Parameters<ConnectionsWorld['project']>[0] = {}): Promise<{ p: Project; ids: Record<string, string> }> {
  const p = await x.project(o)
  const ids: Record<string, string> = {}
  // its links into the code are written from the repository's root, and a design document lies two folders down
  for (const d of SHOP) ids[d.name] = await design(p, { ...d, text: d.text.replace(/\]\((services|apps)\//g, '](../../$1/') })
  return { p, ids }
}
const suggestions = async (documentId: string, status = 'pending') => SuggestionList.parse(await x.ok(P.editor, 'GET', `/documents/${documentId}/suggestions?status=${status}&limit=500`)).items
const decide = (id: string, action: 'accept' | 'reject') => x.ok(P.editor, 'POST', `/suggestions/${id}/${action}`)
/** Until the document's text and its blocks follow from the change. */
async function until(is: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await is()) return
    await Bun.sleep(50)
  }
  throw new Error('it did not come')
}

// ── the map of the documents ────────────────────────────────────────────────

describe('the map', () => {
  let s: Awaited<ReturnType<typeof aShop>>
  beforeAll(async () => {
    s = await aShop({ guest: true })
  })

  test('the made-up shop is the picture: its boxes, what is in which, and its arrows with their words', async () => {
    const map = await mapOf(s.p)
    expect(map.level).toBe('system')
    expect(said(map)).toEqual([
      'application Web shop',
      'job Clearing job in Checkout service',
      'outside CardProvider',
      'person Customer',
      'piece Basket merge in Checkout service',
      'piece Orders in Checkout service',
      'piece Price check in Checkout service',
      'service Checkout service',
      'service Payment gateway',
      'store Baskets and orders',
    ])
    expect(arrowsOf(map)).toEqual(['Checkout service > Baskets and orders', 'Checkout service > CardProvider', 'Checkout service > Payment gateway', 'Customer > Web shop', 'Payment gateway > CardProvider', 'Web shop > Checkout service'])
    expect(map.arrows.find((a) => a.to === box(map, 'Payment gateway').id && a.from === box(map, 'Checkout service').id)!.word).toBe('takes the money')
    expect(map.documents.map((d) => d.title)).toEqual(['Whole system'])
    expect(map.decisions).toEqual([{ document: { id: s.ids['one-basket']!, title: 'One basket per customer', scope: 'decision', name: 'one-basket', spec: null }, status: 'Accepted', date: '2026-11-02', boxes: [s.ids['checkout-service']!] }])
  })

  test('every box has a document, or says that it has none', async () => {
    const map = await mapOf(s.p)
    for (const b of map.boxes) expect([b.name, b.documents.length > 0 !== (b.state === 'not_written')]).toEqual([b.name, true])
    expect(box(map, 'Checkout service')).toMatchObject({ id: s.ids['checkout-service'], line: 'Basket, prices and orders', pieces: 4, component: null })
    // only a name in another text: the box is there, and no document
    const p = await x.project()
    await design(p, { title: 'Billing', name: 'billing', scope: 'service', text: 'Bills.\n\n```component\nname: Billing\ndepends_on: [Ledger]\n```' })
    expect(box(await mapOf(p), 'Ledger')).toMatchObject({ id: 'name:ledger', state: 'not_written', documents: [], component: null })
  })

  test('one part: its pieces with the arrows between them, and the parts it has to do with', async () => {
    const map = await mapOf(s.p, s.ids['checkout-service'])
    expect(said(map)).toEqual(['job Clearing job in Checkout service', 'outside CardProvider', 'piece Basket merge in Checkout service', 'piece Orders in Checkout service', 'piece Price check in Checkout service', 'service Checkout service', 'service Payment gateway', 'store Baskets and orders', 'application Web shop'].sort())
    expect(arrowsOf(map)).toContain('Orders > Baskets and orders')
    expect(arrowsOf(map)).toContain('Web shop > Checkout service')
    expect(map.documents.map((d) => d.title)).toEqual(['Checkout service'])
  })

  test('another name in the document is the name on the map, with the next look and nothing else to press', async () => {
    const { p, ids } = await aShop()
    const before = await mapOf(p)
    await x.ok(P.editor, 'PATCH', `/documents/${ids['payment-gateway']}`, { title: 'Payments' })
    await x.write(ids['clearing-job']!, '# Clearing job\n\nRemoves old baskets every night.\n\n```component\nname: Clearing\ntitle: Clearing of old baskets\nkind: job\npart_of: Checkout service\n```\n')
    const after = await mapOf(p)
    expect(after.boxes.map((b) => b.name)).toContain('Payments')
    expect(after.boxes.map((b) => b.name)).not.toContain('Payment gateway')
    expect(box(after, 'Payments').id).toBe(ids['payment-gateway']!)
    expect(after.boxes.map((b) => b.name)).toContain('Clearing of old baskets')
    // nothing moves for a name
    const placeOf = (map: DesignMap, id: string) => map.boxes.find((b) => b.id === id)!.place
    for (const name of ['web-shop', 'checkout-service', 'payment-gateway']) expect(placeOf(after, ids[name]!)).toEqual(placeOf(before, ids[name]!))
  })

  test('the same place in every answer', async () => {
    const first = JSON.stringify((await mapOf(s.p)).boxes)
    for (let i = 0; i < 5; i++) expect(JSON.stringify((await mapOf(s.p)).boxes)).toBe(first)
  })

  test('what was retired, deleted or describes a past release is not on it', async () => {
    const { p, ids } = await aShop()
    await x.w.t.admin`update spec_documents set deleted_at = now() where id = ${ids['clearing-job']!}`
    const map = await mapOf(p)
    expect(map.boxes.map((b) => b.name)).not.toContain('Clearing job')
    await x.w.t.admin`update spec_documents set retired_at = now(), lock = 'approved' where id = ${ids['payment-gateway']!}`
    // the link to it stays in the text, and says where it goes no more
    expect((await mapOf(p)).boxes.map((b) => b.id)).not.toContain(ids['payment-gateway']!)
  })

  test('the design of a feature is named beside the parts it links', async () => {
    const { p, ids } = await aShop()
    const spec = await x.spec(p, 'Gift cards', { design: '# Design: Gift cards\n\nWords.\n' })
    await x.write(spec.design, `# Design: Gift cards\n\nThe [checkout](../../steering/design-checkout-service.md) takes them.\n`)
    const feature = (await mapOf(p)).features.find((f) => f.document.id === spec.design)
    expect(feature).toMatchObject({ feature: 'Gift cards', document: { spec: spec.slug, scope: null, name: null } })
    expect(feature!.boxes).toEqual([ids['checkout-service']!])
  })

  test('a new change has a design with its headings alone: it is no design of a feature before somebody writes in it', async () => {
    const p = await x.project()
    const { documents } = (await x.ok(P.editor, 'POST', `/spec-projects/${p.id}/specs`, { name: 'Keep the basket', type: 'feature' })) as { documents: { id: string; kind: string }[] }
    const id = documents.find((d) => d.kind === 'design')!.id
    expect(await mapOf(p)).toMatchObject({ boxes: [], documents: [], features: [], others: [] })
    await x.write(id, '# Design Document: Keep the basket\n\n## Overview\n\nThe basket stays for a week.\n')
    expect((await mapOf(p)).features.map((f) => [f.document.id, f.feature])).toEqual([[id, 'Keep the basket']])
  })

  test('"do not touch" stands at the part whose code it is in, with why, and goes when somebody dismisses it', async () => {
    const { p, ids } = await aShop()
    await connect(p, 'shop')
    const pointId = Bun.randomUUIDv7()
    await x.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, note, created_by) values (${pointId}, ${x.A}, ${p.id}, 4, 'oddity', 'open', 'Runs at 03:10', 'person', 'The price list is loaded at midnight.', ${P.owner.userId})`
    await x.w.t.admin`insert into open_point_code (org_id, project_id, point_id, position, repository_id, repository, path) select ${x.A}, ${p.id}, ${pointId}, 1, r.id, 'octo-org/shop', 'services/checkout/src/night.ts' from spec_project_repositories r where r.project_id = ${p.id}`
    const map = await mapOf(p)
    expect(map.marks).toMatchObject([{ pointId, number: 4, title: 'Runs at 03:10', why: 'The price list is loaded at midnight.', verdict: null, boxes: [ids['checkout-service']!] }])
    // another project of the same repository has the code too: what somebody accepted there is that project's to show
    const other = await x.project()
    await connect(other, 'shop')
    const theirs = Bun.randomUUIDv7()
    await x.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) values (${theirs}, ${x.A}, ${other.id}, 1, 'oddity', 'open', 'Counts twice', 'person', ${P.owner.userId})`
    await x.w.t.admin`insert into open_point_code (org_id, project_id, point_id, position, repository_id, repository, path) select ${x.A}, ${other.id}, ${theirs}, 1, r.id, 'octo-org/shop', 'services/checkout/src/twice.ts' from spec_project_repositories r where r.project_id = ${other.id}`
    expect((await mapOf(other)).marks).toMatchObject([{ pointId: theirs }])
    expect((await mapOf(p)).marks.map((m) => m.pointId)).toEqual([pointId])
    await x.w.t.admin`update open_points set state = 'dismissed', decided_at = now(), decided_by = ${P.owner.userId} where id = ${pointId}`
    expect((await mapOf(p)).marks).toEqual([])
  })

  test('a project without a design has an empty map, and one part of it is not there', async () => {
    const p = await x.project()
    expect(await mapOf(p)).toEqual({ level: 'system', documents: [], waiting: [], boxes: [], arrows: [], decisions: [], marks: [], features: [], others: [], truncated: false, differences: [], shows: ['state', 'work', 'tests', 'changes'], release: null, failed: [] })
    expect((await x.w.call(P.viewer, 'GET', mapPath(p, 'name:checkout'))).status).toBe(404)
  })

  test('people with a role on the project see the same; others hear nothing, not even that it exists', async () => {
    const all = await Promise.all([P.owner, P.editor, P.commenter, P.viewer, P.guest].map((who) => mapOf(s.p, undefined, who)))
    for (const map of all) expect(map).toEqual(all[0]!)
    for (const [who, status] of [[P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      const res = await x.w.call(who, 'GET', mapPath(s.p))
      expect(res.status).toBe(status)
      expect(JSON.stringify(res.body)).not.toContain('Checkout')
    }
    // the same words as for a project that never was
    const [theirs, none] = [await x.w.call(P.outsider, 'GET', mapPath(s.p)), await x.w.call(P.outsider, 'GET', mapPath({ id: Bun.randomUUIDv7(), key: 'NO' }))]
    expect(theirs.body.error.message).toBe(none.body.error.message)
  })

  test('a level that is no part, empty, or too long is refused with one sentence', async () => {
    const piece = box(await mapOf(s.p), 'Orders').id
    for (const [level, status] of [[piece, 404], ['nothing', 404], [Bun.randomUUIDv7(), 404], ['', 400], ['x'.repeat(201), 400], ["' or 1=1 --", 404]] as const) {
      const res = await x.w.call(P.viewer, 'GET', mapPath(s.p, level))
      expect([level.slice(0, 20), res.status]).toEqual([level.slice(0, 20), status])
      expect(res.body.error.message.length).toBeGreaterThan(10)
    }
    expect((await x.w.call(P.viewer, 'GET', `${mapPath(s.p)}?depth=3`)).status).toBe(400)
  })

  test('two people change the same part at the same moment while others look: whole maps, never an error', async () => {
    const { p, ids } = await aShop()
    const rename = (who: Person, title: string) => x.w.call(who, 'PATCH', `${x.org}/documents/${ids['payment-gateway']}`, { title })
    const [a, b, ...maps] = await Promise.all([rename(P.editor, 'Payments'), rename(P.owner, 'Pay desk'), ...Array.from({ length: 6 }, () => x.w.call(P.viewer, 'GET', mapPath(p)))])
    expect([a!.status, b!.status].every((st) => st < 500)).toBe(true)
    for (const m of maps) {
      expect(m.status).toBe(200)
      expect(DesignMap.parse(m.body).boxes).toHaveLength(10)
    }
    expect(['Payments', 'Pay desk']).toContain((await mapOf(p)).boxes.find((d) => d.id === ids['payment-gateway']!)!.name)
  })
})

describe('a large system', () => {
  test('60 parts with 400 pieces: under 300 ms, and every box has its own place', async () => {
    const p = await x.project()
    const parts = 60
    const pieces = 400
    const block = (...l: string[]) => ['```component', ...l, '```'].join('\n')
    await design(p, { title: 'System', name: 'system', scope: 'overview', text: 'All of it.' })
    // the documents as rows: 60 creations through the API are a test of the API
    for (let i = 0; i < parts; i++) {
      const own = Array.from({ length: pieces }, (_, k) => k).filter((k) => k % parts === i)
      const text = `---\ninclusion: manual\nkind: system-design\nscope: service\n---\n\n# Part ${i}\n\nDoes the work number ${i}.\n\n${block(`name: Part${i}`, `depends_on: [${[1, 2, 7].map((d) => `Part${(i + d) % parts}`).join(', ')}]`)}\n\n${own.map((k) => block(`name: Piece${k}`, `responsibility: Does the step ${k}`, `depends_on: [Piece${(k + parts) % pieces}, Piece${(k + 1) % pieces}]`)).join('\n\n')}\n`
      const id = Bun.randomUUIDv7()
      await x.w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope)
        values (${id}, ${x.A}, ${p.id}, 'system_design', ${`part-${i}`}, ${`Part ${i}`}, '', ${'0'.repeat(64)}, 0, 'service')`
      await x.write(id, text)
    }
    const map = await mapOf(p)
    expect(map.boxes.filter((b) => b.level === 'part')).toHaveLength(parts)
    expect(map.boxes.filter((b) => b.level === 'piece' && b.parent !== null)).toHaveLength(pieces)
    expect(new Set(map.boxes.map((b) => `${b.parent} ${b.place.column} ${b.place.band} ${b.place.row}`)).size).toBe(map.boxes.length)
    const times: number[] = []
    for (let i = 0; i < 25; i++) {
      const start = performance.now()
      const res = await x.w.call(P.viewer, 'GET', mapPath(p))
      times.push(performance.now() - start)
      expect(res.status).toBe(200)
    }
    times.sort((a, b) => a - b)
    console.log(`the map of 60 parts and 400 pieces: median ${Math.round(times[12]!)} ms, p95 ${Math.round(times[23]!)} ms`)
    expect(times[23]!).toBeLessThan(300)
  })
})

// ── from the code ───────────────────────────────────────────────────────────

describe('update from the code', () => {
  const partsOf = (at: number) => MADE_UP[at]![1]()

  test('a project without a design: an empty overview, one suggestion for each part, nothing on the map; accepted, it is the map', async () => {
    const p = await x.project({ guest: true })
    await connect(p, 'shop')
    const { parts, arrows } = partsOf(0)
    const out = await update(p, P.editor)
    expect(out).toMatchObject({ isDocumentNew: true, known: 0, waiting: 0, rejected: 0, read: 1, notRead: [], more: false })
    expect(out.suggested.map((g) => `${g.kind} ${g.name}`).sort()).toEqual(parts.map(([name, kind]) => `${kind} ${name}`).sort())
    expect(out.suggested.every((g) => g.isNew && g.seenIn.length > 0 && g.documentId === out.document!.id)).toBe(true)

    // the suggestions are the agent's, for the person, and say where the part was seen
    const waiting = await suggestions(out.document!.id)
    expect(waiting).toHaveLength(parts.length)
    const checkout = waiting.find((g) => g.note?.startsWith('From the code: Checkout.'))!
    expect(checkout).toMatchObject({ status: 'pending', source: 'agent', kind: 'insert' })
    expect(checkout.note).toContain('Seen in docker-compose.yml, services/checkout/package.json')
    expect(checkout.afterText).toContain('responsibility: Takes a basket and makes an order of it.')
    // nothing is on the map before somebody accepts, and the map says where it waits, to a reader too
    for (const who of [P.editor, P.viewer]) {
      const before = await mapOf(p, undefined, who)
      expect(before.boxes).toEqual([])
      expect(before.waiting).toEqual([{ document: out.document!, suggestionId: expect.any(String), count: parts.length }])
      expect(waiting.map((g) => g.id)).toContain(before.waiting[0]!.suggestionId)
    }
    await decide(waiting[0]!.id, 'accept')
    expect((await mapOf(p)).waiting[0]!.count).toBe(parts.length - 1)

    for (const g of waiting.slice(1)) await decide(g.id, 'accept')
    await until(async () => (await mapOf(p)).boxes.length === parts.length)
    const map = await mapOf(p)
    expect(map.waiting).toEqual([])
    expect(map.boxes.map((b) => `${b.kind} ${b.name}`).sort()).toEqual(parts.map(([name, kind]) => `${kind} ${name}`).sort())
    expect(arrowsOf(map)).toEqual(arrows.map(([from, to]) => `${from} > ${to}`).sort())
    expect(box(map, 'Checkout')).toMatchObject({ component: 'Checkout', line: 'Takes a basket and makes an order of it.', state: 'not_checked', code: [{ repository: 'octo-org/shop', path: 'services/checkout', url: expect.stringMatching(/\/octo-org\/shop\/blob\/main\/services\/checkout$/) }] })
    // each place can be opened, also of a part that only a block of the overview describes
    expect(map.boxes.flatMap((b) => b.code).filter((at) => !at.url)).toEqual([])
    // a guest hears of no repository, so there is nothing to open
    const guest = (await mapOf(p, undefined, P.guest)).boxes.flatMap((b) => b.code)
    expect([guest.length > 0, guest.filter((at) => at.url || at.repository)]).toEqual([true, []])
    expect(box(map, 'Money')).toMatchObject({ level: 'piece', parent: null, usedBy: 3 })

    // pressed again: all of it is there
    const again = await update(p, P.editor)
    expect(again).toMatchObject({ isDocumentNew: false, suggested: [], known: parts.length, waiting: 0 })
    expect(await suggestions(out.document!.id)).toEqual([])
  })

  test('the parts go where the overview has a section for them, in the order of the map', async () => {
    const p = await x.project()
    await connect(p, 'claims')
    const out = await update(p, P.editor)
    for (const g of await suggestions(out.document!.id)) await decide(g.id, 'accept')
    await until(async () => (await mapOf(p)).boxes.length === partsOf(1).parts.length)
    const { markdown } = await x.ok(P.editor, 'GET', `/documents/${out.document!.id}`)
    const at = (word: string) => markdown.indexOf(word)
    expect(at('## Services')).toBeGreaterThan(0)
    expect(at('name: Portal')).toBeGreaterThan(at('## Services'))
    expect(at('name: ClaimsAPI')).toBeGreaterThan(at('name: Portal'))
    expect(at('## Data stores')).toBeGreaterThan(at('name: LettersWorker'))
    expect(at('name: OracleDatabase')).toBeGreaterThan(at('## Data stores'))
    expect(at('## Outside systems')).toBeGreaterThan(at('name: RabbitMQ'))
    expect(at('name: Twilio')).toBeGreaterThan(at('## Outside systems'))
    expect(at('## Diagram')).toBeGreaterThan(at('name: Twilio'))
  })

  test('three repositories are one system: a part in two of them is one box with both', async () => {
    const p = await x.project()
    await connect(p, 'visits', 'visits-app', 'visits-deploy')
    const { parts } = partsOf(2)
    const out = await update(p, P.editor)
    expect(out.read).toBe(3)
    expect(out.suggested.map((g) => `${g.kind} ${g.name}`).sort()).toEqual(parts.map(([name, kind]) => `${kind} ${name}`).sort())
    expect(out.suggested.find((g) => g.name === 'Dispatcher')!.seenIn).toContain('octo-org/visits-deploy//overlays/prod/dispatcher.yaml')
    const app = (await suggestions(out.document!.id)).find((g) => g.note!.includes('Engineer app'))!
    // the overview belongs to the first repository: a folder of another one is written with its name
    expect(app.afterText).toContain('code: octo-org/visits-app//\n')
  })

  test('what the documents say already is not suggested: only what is new, in the document of the part', async () => {
    const p = await x.project()
    await connect(p, 'shop')
    const overview = await design(p, { title: 'System', name: 'system', scope: 'overview', text: '## Services\n\n| Service | Responsibility |\n| --- | --- |\n| Shop | Pages |\n\n## Data stores\n\n```component\nname: OrdersDB\nkind: store\nresponsibility: Baskets and orders\n```' })
    // the document "Checkout service" is the folder services/checkout, though its name has a word more
    const checkout = await design(p, { title: 'Checkout service', name: 'checkout', scope: 'service', text: 'Baskets.\n\n```component\nname: CheckoutService\n# asked by Ann\ndepends_on:\n  - OrdersDB\n```\n\n[Its code](../../services/checkout/)' })
    const out = await update(p, P.editor)
    expect(out.document!.id).toBe(overview)
    expect(out.isDocumentNew).toBe(false)
    const of = (name: string) => out.suggested.find((g) => g.name === name)
    expect(of('Orders DB') ?? of('OrdersDB')).toBeUndefined()
    // the part that only stands in the table gets its block, under its name there
    expect(of('Shop')).toMatchObject({ isNew: true, documentId: overview })
    expect(of('Checkout')).toBeUndefined()
    expect(of('Checkout service')).toMatchObject({ isNew: false, documentId: checkout })
    expect(of('Checkout service')!.arrows.map((a) => nameKey(a.to)).sort()).toEqual(['kafka', 'logger', 'money', 'stripe'])
    const [change] = await suggestions(checkout)
    await decide(change!.id, 'accept')
    await until(async () => (await x.ok(P.editor, 'GET', `/documents/${checkout}`)).markdown.includes('Kafka'))
    const { markdown } = await x.ok(P.editor, 'GET', `/documents/${checkout}`)
    // what people wrote in the block stays as they wrote it
    expect(markdown).toContain('name: CheckoutService\n# asked by Ann\ndepends_on:\n  - OrdersDB\n')
    expect(arrowsOf(await mapOf(p))).toContain('Checkout service > Kafka')
  })

  test('a part whose block says nothing of what it is for gets the words, once: rejected, they do not come back', async () => {
    const p = await x.project()
    await connect(p, 'shop')
    const overview = await design(p, { title: 'System', name: 'system', scope: 'overview', text: '## Services\n\n```component\nname: Checkout\nkind: service\ncode: services/checkout\n```\n\n## Data stores\n\n```component\nname: OrdersDB\nkind: store\n```' })
    const out = await update(p, P.editor)
    expect(out.suggested.find((g) => g.name === 'OrdersDB')).toMatchObject({ isNew: false, line: 'PostgreSQL', arrows: [], documentId: overview })
    const waiting = await suggestions(overview)
    const about = (name: string) => waiting.find((g) => g.note!.startsWith(`From the code: ${name}.`))!
    expect(about('OrdersDB').afterText).toContain('name: OrdersDB\nkind: store\nresponsibility: PostgreSQL')
    await decide(about('OrdersDB').id, 'reject')
    await decide(about('Checkout').id, 'accept')
    await until(async () => box(await mapOf(p), 'Checkout').line !== null)
    expect(box(await mapOf(p), 'Checkout').line).toBe('Takes a basket and makes an order of it.')
    const again = await update(p, P.editor)
    expect([again.suggested.map((g) => g.name).filter((name) => ['OrdersDB', 'Checkout'].includes(name)), again.rejected]).toEqual([[], 1])
  })

  test('a part that somebody rejected does not come back, and one that waits is not suggested twice', async () => {
    const p = await x.project()
    await connect(p, 'claims')
    const first = await update(p, P.editor)
    const waiting = await suggestions(first.document!.id)
    const twilio = waiting.find((g) => g.note!.includes('Twilio'))!
    await decide(twilio.id, 'reject')
    const second = await update(p, P.editor)
    expect(second).toMatchObject({ suggested: [], waiting: first.suggested.length - 1, rejected: 1, isDocumentNew: false })
    expect(await suggestions(first.document!.id)).toHaveLength(waiting.length - 1)
  })

  test('a part that was pushed right after the last press is there with the next one', async () => {
    const p = await x.project()
    await connect(p, 'growing')
    const part = (name: string) => ({ [`apps/${name}/package.json`]: JSON.stringify({ name, scripts: { start: 'node index.js' } }), [`apps/${name}/index.js`]: 'console.log(1)\n', [`apps/${name}/Dockerfile`]: 'FROM node\nCMD ["node", "index.js"]\n' })
    await pushFiles('growing', part('basket'))
    expect((await update(p, P.editor)).suggested.map((g) => g.name)).toEqual(['Basket'])
    await pushFiles('growing', part('returns'))
    const second = await update(p, P.editor)
    expect([second.suggested.map((g) => g.name), second.waiting]).toEqual([['Returns'], 1])
  })

  test('two people press at the same moment, and one of them twice: one overview, one suggestion for each part', async () => {
    const p = await x.project()
    await connect(p, 'shop')
    const key = { 'Idempotency-Key': `map-${p.id}` }
    const all = await Promise.all([fromCode(p, P.editor, key), fromCode(p, P.editor, key), fromCode(p, P.owner), fromCode(p, P.owner)])
    // the same request that is still running may be told so; nobody gets an error of ours
    for (const res of all) expect([200, 409]).toContain(res.status)
    expect(all.some((res) => res.status === 200)).toBe(true)
    const overviews = await x.w.t.admin`select id from spec_documents where project_id = ${p.id} and kind = 'system_design'`
    expect(overviews).toHaveLength(1)
    const names = (await suggestions(overviews[0].id)).map((g) => /^From the code: (.+?)\. /.exec(g.note!)![1]!)
    expect(names.sort()).toEqual(partsOf(0).parts.map(([name]) => name).sort())
  })

  test('a repository that cannot be read is named, and the parts of the others are still suggested', async () => {
    const p = await x.project()
    await connect(p, 'claims', 'gone')
    const out = await update(p, P.editor)
    expect(out.read).toBe(1)
    expect(out.notRead).toEqual([{ fullName: 'octo-org/gone', error: 'repository_removed' }])
    expect(out.suggested).toHaveLength(partsOf(1).parts.length)
    // the host does not answer
    const q = await x.project()
    await connect(q, 'visits-app')
    gh.fault({ path: /visits-app\/(branches|git)/, status: 502 })
    const none = await update(q, P.editor)
    expect(none).toMatchObject({ read: 0, suggested: [], document: null, isDocumentNew: false })
    expect(none.notRead.map((r) => r.fullName)).toEqual(['octo-org/visits-app'])
  })

  test('nothing to find: no document is made', async () => {
    const p = await x.project()
    expect(await update(p, P.editor)).toEqual({ document: null, isDocumentNew: false, suggested: [], known: 0, waiting: 0, rejected: 0, read: 0, notRead: [], more: false })
    await connect(p, 'empty')
    expect(await update(p, P.editor)).toMatchObject({ document: null, suggested: [], read: 1 })
    expect(await x.w.t.admin`select 1 from spec_documents where project_id = ${p.id} and kind = 'system_design'`).toHaveLength(0)
  })

  test('who may suggest may press; without an overview it takes somebody who may create documents', async () => {
    const p = await x.project()
    await connect(p, 'claims')
    const res = await fromCode(p, P.commenter)
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([409, 'conflict', { reason: 'no_overview' }])
    expect(await x.w.t.admin`select 1 from spec_documents where project_id = ${p.id} and kind = 'system_design'`).toHaveLength(0)
    await design(p, { title: 'System', name: 'system', scope: 'overview', text: 'All of it.' })
    expect((await update(p, P.commenter)).suggested).toHaveLength(partsOf(1).parts.length)
    for (const [who, status] of [[P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) expect([who?.email, (await fromCode(p, who)).status]).toEqual([who?.email, status])
  })

  test('at most a few times a minute', async () => {
    const p = await x.project()
    const statuses: number[] = []
    for (let i = 0; i <= DESIGN_MAP_LIMITS.fromCodePerMinute; i++) statuses.push((await fromCode(p, P.owner)).status)
    expect(statuses).toEqual([...Array(DESIGN_MAP_LIMITS.fromCodePerMinute).fill(200), 429])
  })
})
