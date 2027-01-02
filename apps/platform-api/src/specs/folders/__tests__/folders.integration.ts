/**
 * DOC-7 on PostgreSQL, through the real routes: the specification of a project in folders.
 *
 * - Folders in folders in the order that people choose; specs and documents in them; several moved at once; what a deleted folder held
 *   takes its place; a spec in the bin comes back to where it was.
 * - A structure is made in one step, with new specs, all of it or nothing, and can be made twice.
 * - Refusals: a circle, too deep, a name that is taken, a neighbour that is not there, the limits, anything of another project.
 * - Every role; a role on a part of the project, which sees its own specs and the folders on the way to them; another organisation; the
 *   kill switch. No name of a folder is in a log line, an audit entry or the activity.
 * - Two people who move at the same time make no circle, and 500 specs in 300 folders answer in time.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES, SPECS_CONTENTS_ROUTES, SPEC_CONTENTS_LIMITS, type ContentsArranged, type ContentsEntry, type ContentsHeadings, type ContentsTree, type SpecContents, type SpecFolderAdded } from '@nexgile/platform-client'
import { arrangeContents, type ContentsItem } from '@nexgile/spec-model/spec-contents'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { areaWorld, traces, type AreaWorld } from '../../areas/__tests__/world.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, deleteSpec, putMember, restoreSpec } from '../../store.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
let off: WorldApp
let viewer: Person
let commenter: Person

/** Names that must be in no log line, audit entry or activity row. */
const NAMED = ['Kärntner Kapitel', 'Bezahlen und Mahnen', 'What the secret chapter holds']

beforeAll(async () => {
  s = await areaWorld()
  viewer = s.P.admin
  commenter = s.P.nora
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.folders', { enabled: false }]])), logger: s.w.deps.logger })
  await killed.start()
  off = s.w.app({ deps: { flags: killed } })
}, 180_000)
afterAll(async () => {
  const kept = ((await s.w.t.admin`select details::text as t from audit_events where action like 'specs.contents.%' union all select data::text from spec_activity where verb like 'specs.contents.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...s.w.lines, ...off.lines].join('\n')
  await s?.w.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const name of NAMED) {
    expect(kept).not.toContain(name)
    expect(logs).not.toContain(name)
  }
}, 60_000)
beforeEach(() => {
  s.w.clock.now += 3_700_000
})

// ---- helpers ----

type RouteName = keyof typeof SPECS_CONTENTS_ROUTES
async function call(who: Person | null, name: RouteName, at: { projectId: string; folderId?: string; query?: Record<string, string>; orgId?: string }, body?: unknown, via: Pick<WorldApp, 'call'> = s.w): Promise<Answer> {
  const r = SPECS_CONTENTS_ROUTES[name]
  const path = r.path.replace(':orgId', at.orgId ?? s.A).replace(':projectId', at.projectId).replace(':folderId', at.folderId ?? '')
  const a = await via.call(who, r.method, `${path}${at.query ? `?${new URLSearchParams(at.query)}` : ''}`, body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
function good<T>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const refusal = (a: Answer): [number, string, unknown] => [a.status, a.body.error.code, a.body.error.details?.reason ?? a.body.error.details?.limit ?? null]
const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof s.w.t.db.withOrg<T>>[1]) => s.w.t.db.withOrg(s.A, fn, { userId: s.P.lead.userId })

let keys = 0
interface Shop {
  projectId: string
  /** Ids by title. */
  specs: Record<string, string>
  docs: Record<string, string>
}
async function aShop(titles: readonly string[] = ['Refunds', 'Cards', 'Search', 'Basket']): Promise<Shop> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, s.sctx, by(s.P.lead), { name: `Folders ${n}`, key: `F${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: null, visibility: 'private' })
    await putMember(tx, s.sctx, by(s.P.lead), project.id, s.P.whole.userId, 'editor')
    const specs: Record<string, string> = {}
    for (const title of titles) specs[title] = (await createSpec(tx, s.sctx, by(s.P.lead), project.id, { name: title, type: 'feature', flow: 'requirements-first' })).spec.id
    const docs: Record<string, string> = {}
    docs['Goals'] = (await createProjectDoc(tx, s.sctx, by(s.P.lead), project.id, { kind: 'steering', name: 'our-goals', title: 'Goals' })).id
    docs['Checkout'] = (await createProjectDoc(tx, s.sctx, by(s.P.lead), project.id, { kind: 'feature', name: 'checkout', title: 'Checkout' })).id
    return { projectId: project.id, specs, docs }
  })
}
const read = async (shop: { projectId: string }, who: Person = s.P.whole, via: Pick<WorldApp, 'call'> = s.w) => good<SpecContents>(await call(who, 'specs.contents.get', shop, undefined, via))
const add = async (shop: Shop, name: string, body: Record<string, unknown> = {}) => good<SpecFolderAdded>(await call(s.P.whole, 'specs.contents.addFolder', shop, { name, ...body }), 201).folderId
const move = (shop: Shop, entries: ContentsEntry[], to: string | null, at: Record<string, unknown> = {}, who: Person | null = s.P.whole) => call(who, 'specs.contents.move', shop, { entries, to, ...at })
const spec = (id: string): ContentsEntry => ({ kind: 'spec', id })
const folder = (id: string): ContentsEntry => ({ kind: 'folder', id })

/** The index as people read it: `1 Payments`, `1.1 Refunds`, `- Search`. Steering documents that every project has are left out. */
function index(c: Pick<SpecContents, 'specs' | 'documents'> & { tree: ContentsTree }, only: readonly string[] = []): string[] {
  const place = new Map(c.tree.places.map((p) => [`${p.kind}:${p.id}`, p]))
  const item = (kind: 'spec' | 'document', id: string, title: string): ContentsItem => ({ kind, id, title, folderId: place.get(`${kind}:${id}`)?.folderId ?? null, position: place.get(`${kind}:${id}`)?.position ?? null })
  const items = [...c.specs.map((x) => item('spec', x.id, x.title)), ...c.documents.map((x) => item('document', x.id, x.title))]
  return arrangeContents(c.tree.folders, items)
    .filter((r) => r.number !== '' || r.item!.kind === 'spec' || only.includes(r.item!.title))
    .map((r) => `${r.number || '-'} ${r.folder?.name ?? r.item!.title}`)
}
const shown = async (shop: Shop, who?: Person) => index(await read(shop, who), ['Goals'])

describe('folders and their order', () => {
  test('a new project has none; folders are made, described, renamed and put in order with what is in them', async () => {
    const shop = await aShop()
    const first = await read(shop)
    expect([first.enabled, first.mayEdit, first.partial, first.tree]).toEqual([true, true, false, { folders: [], places: [] }])
    expect(first.specs.map((x) => [x.title, x.documents.length, x.workItems, x.finished])).toContainEqual(['Refunds', 3, { total: 0, done: 0 }, false])
    // a feature has its own tree
    expect(first.documents.map((d) => d.title)).toContain('Goals')
    expect(first.documents.map((d) => d.title)).not.toContain('Checkout')

    const pay = await add(shop, 'Bezahlen und Mahnen', { description: '  What the secret chapter holds ', entries: [spec(shop.specs.Refunds!), { kind: 'document', id: shop.docs.Goals! }] })
    const intro = await add(shop, 'Kärntner Kapitel', { before: folder(pay) })
    const cards = await add(shop, 'Karten', { parentId: pay, after: spec(shop.specs.Refunds!), entries: [spec(shop.specs.Cards!)] })
    expect(await shown(shop)).toEqual(['1 Kärntner Kapitel', '2 Bezahlen und Mahnen', '2.1 Refunds', '2.2 Karten', '2.2.1 Cards', '2.3 Goals', '- Basket', '- Search'])
    expect((await read(shop)).tree.folders.find((f) => f.id === pay)?.description).toBe('What the secret chapter holds')

    const renamed = good<ContentsTree>(await call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId: intro }, { name: 'Einleitung', description: 'x' }))
    expect(renamed.folders.find((f) => f.id === intro)).toMatchObject({ name: 'Einleitung', description: 'x' })
    good(await call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId: intro }, { description: '' }))
    expect((await read(shop)).tree.folders.find((f) => f.id === intro)).toMatchObject({ name: 'Einleitung', description: null })
    // its own name in another case is no clash with itself
    good(await call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId: intro }, { name: 'EINLEITUNG' }))

    good(await move(shop, [spec(shop.specs.Basket!), spec(shop.specs.Search!)], intro))
    good(await move(shop, [folder(cards)], null, { before: folder(intro) }))
    expect(await shown(shop)).toEqual(['1 Karten', '1.1 Cards', '2 EINLEITUNG', '2.1 Basket', '2.2 Search', '3 Bezahlen und Mahnen', '3.1 Refunds', '3.2 Goals'])
    // out of every folder
    good(await move(shop, [spec(shop.specs.Basket!), { kind: 'document', id: shop.docs.Goals! }], null))
    expect(await shown(shop)).toEqual(['1 Karten', '1.1 Cards', '2 EINLEITUNG', '2.1 Search', '3 Bezahlen und Mahnen', '3.1 Refunds', '- Goals', '- Basket'])
  })

  test('#2523: two people describe a folder from the same moment: the second one is told, and nothing is overwritten', async () => {
    const shop = await aShop([])
    const folderId = await add(shop, 'Cards')
    const change = (body: object) => call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId }, body)
    const now = async () => (await read(shop)).tree.folders.find((f) => f.id === folderId)
    const was = { name: 'Cards', description: null }
    for (let i = 0; i < 2; i++) good(await change({ description: 'What belongs here', was }))
    const late = await change({ name: 'Cards and banks', description: 'Everything about cards', was })
    expect([late.status, (late.body as any).error.details]).toEqual([409, { reason: 'changed_meanwhile', now: { description: 'What belongs here' } }])
    expect(await now()).toMatchObject({ name: 'Cards', description: 'What belongs here' })
    good(await change({ name: 'Cards and banks', was: { name: 'Cards' } }))
    expect((await change({ name: 'Money', was: { name: 'Cards' } })).status).toBe(409)
    good(await change({ name: 'Money' }))
    expect(await now()).toMatchObject({ name: 'Money', description: 'What belongs here' })
    expect((await change({ was })).status).toBe(400)
  })

  test('a deleted folder deletes nothing: what it held takes its place, and a name that is taken there gets a number', async () => {
    const shop = await aShop()
    const pay = await add(shop, 'Payments')
    await add(shop, 'Cards and banks')
    const inner = await add(shop, 'Methods', { parentId: pay, entries: [spec(shop.specs.Cards!), spec(shop.specs.Refunds!)] })
    await add(shop, 'cards and banks', { parentId: pay })
    good(await call(s.P.whole, 'specs.contents.deleteFolder', { ...shop, folderId: inner }))
    expect(await shown(shop)).toEqual(['1 Payments', '1.1 Cards', '1.2 Refunds', '1.3 cards and banks', '2 Cards and banks', '- Goals', '- Basket', '- Search'])
    good(await call(s.P.whole, 'specs.contents.deleteFolder', { ...shop, folderId: pay }))
    expect(await shown(shop)).toEqual(['1 cards and banks (2)', '2 Cards and banks', '- Goals', '- Basket', '- Cards', '- Refunds', '- Search'])
    expect((await call(s.P.whole, 'specs.contents.deleteFolder', { ...shop, folderId: pay })).status).toBe(404)
  })

  test('a spec in the bin is in no answer, and comes back to its folder, also when that moved', async () => {
    const shop = await aShop()
    const pay = await add(shop, 'Payments', { entries: [spec(shop.specs.Cards!), spec(shop.specs.Refunds!)] })
    const inner = await add(shop, 'Inner', { parentId: pay, entries: [spec(shop.specs.Search!)] })
    await inOrg((tx) => deleteSpec(tx, s.sctx, by(s.P.lead), shop.specs.Search!))
    const without = await read(shop)
    expect(JSON.stringify(without)).not.toContain(shop.specs.Search!)
    expect(refusal(await move(shop, [spec(shop.specs.Search!)], pay))).toEqual([404, 'not_found', null])
    good(await call(s.P.whole, 'specs.contents.deleteFolder', { ...shop, folderId: inner }))
    await inOrg((tx) => restoreSpec(tx, s.sctx, by(s.P.lead), shop.specs.Search!))
    expect(await shown(shop)).toEqual(['1 Payments', '1.1 Cards', '1.2 Refunds', '1.3 Search', '- Goals', '- Basket'])
  })

  test('a new spec goes into the folder it was made in; a folder of nowhere makes no spec', async () => {
    const shop = await aShop(['Refunds'])
    const pay = await add(shop, 'Payments')
    const post = (body: unknown, via: Pick<WorldApp, 'call'> = s.w) => via.call(s.P.whole, 'POST', `/api/v1/orgs/${s.A}/spec-projects/${shop.projectId}/specs`, body)
    expect((await post({ name: 'Dunning', type: 'feature', folderId: pay })).status).toBe(201)
    expect((await post({ name: 'Ghost', type: 'feature', folderId: crypto.randomUUID() })).status).toBe(404)
    expect(refusal(await post({ name: 'Ghost', type: 'feature', folderId: pay }, off)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect(await shown(shop)).toEqual(['1 Payments', '1.1 Dunning', '- Goals', '- Refunds'])
  })
})

describe('refusals', () => {
  test('a circle, too deep, a name beside itself, a neighbour that is elsewhere, and nothing is changed', async () => {
    const shop = await aShop()
    const a = await add(shop, 'A')
    const b = await add(shop, 'B', { parentId: a })
    const before = await shown(shop)
    expect(refusal(await move(shop, [folder(a)], b))).toEqual([409, 'tree_invalid', 'cycle'])
    expect(refusal(await move(shop, [folder(a)], a))).toEqual([409, 'tree_invalid', 'cycle'])
    expect(refusal(await move(shop, [spec(shop.specs.Cards!)], a, { before: spec(shop.specs.Refunds!) }))).toEqual([409, 'tree_invalid', 'not_sibling'])
    const twin = await call(s.P.whole, 'specs.contents.addFolder', shop, { name: 'a' })
    expect(refusal(twin).slice(0, 2)).toEqual([409, 'name_taken'])
    expect(await shown(shop)).toEqual(before)
    let deepest = b
    for (let level = 3; level <= SPEC_CONTENTS_LIMITS.depth; level++) deepest = await add(shop, `L${level}`, { parentId: deepest })
    expect(refusal(await call(s.P.whole, 'specs.contents.addFolder', shop, { name: 'L6', parentId: deepest }))).toEqual([409, 'tree_invalid', 'too_deep'])
    const c = await add(shop, 'C')
    expect(refusal(await move(shop, [folder(a)], c))).toEqual([409, 'tree_invalid', 'too_deep'])
    const beside = await add(shop, 'B')
    expect(refusal(await move(shop, [folder(beside)], a)).slice(0, 2)).toEqual([409, 'name_taken'])
    expect(refusal(await call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId: beside }, { name: 'c' })).slice(0, 2)).toEqual([409, 'name_taken'])
  })

  test('what is not in the project is not there: another project, a feature, a contract, an unknown id', async () => {
    const [shop, other] = [await aShop(), await aShop()]
    const mine = await add(shop, 'Mine')
    const theirs = await add(other, 'Theirs')
    for (const entry of [spec(other.specs.Cards!), folder(theirs), { kind: 'document' as const, id: shop.docs.Checkout! }, { kind: 'document' as const, id: other.docs.Goals! }, spec(crypto.randomUUID())]) expect(refusal(await move(shop, [entry], mine))).toEqual([404, 'not_found', null])
    expect((await move(shop, [spec(shop.specs.Cards!)], theirs)).status).toBe(404)
    expect((await call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId: theirs }, { name: 'x' })).status).toBe(404)
    expect((await call(s.P.whole, 'specs.contents.deleteFolder', { ...shop, folderId: theirs })).status).toBe(404)
    expect((await call(s.P.whole, 'specs.contents.addFolder', shop, { name: 'x', parentId: theirs })).status).toBe(404)
    // the third entry is not there, so the first two did not move
    expect((await move(shop, [spec(shop.specs.Cards!), spec(shop.specs.Search!), spec(other.specs.Cards!)], mine)).status).toBe(404)
    expect((await read(shop)).tree.places).toEqual([])
  })

  test('bad input: names, both sides at once, nothing to change, no entries', async () => {
    const shop = await aShop([])
    const f = await add(shop, 'F')
    for (const name of ['', '   ', 'x'.repeat(121), 'two\nlines', 'turned \u202Earound', 7]) expect((await call(s.P.whole, 'specs.contents.addFolder', shop, { name })).status).toBe(400)
    for (const body of [{}, { name: null }, { description: 'x'.repeat(1001) }]) expect((await call(s.P.whole, 'specs.contents.changeFolder', { ...shop, folderId: f }, body)).status).toBe(400)
    expect((await move(shop, [], f)).status).toBe(400)
    expect((await move(shop, [folder(f)], null, { before: folder(f), after: folder(f) })).status).toBe(400)
    expect((await call(s.P.whole, 'specs.contents.headings', { ...shop, query: { documents: 'x' } })).status).toBe(400)
    expect((await call(s.P.whole, 'specs.contents.headings', { ...shop, query: { documents: Array.from({ length: 61 }, () => crypto.randomUUID()).join(',') } })).status).toBe(400)
  })
})

describe('a structure in one step', () => {
  test('makes folders with what goes into them and new specs, uses the ones that are there, and can be made twice', async () => {
    const shop = await aShop(['Refunds', 'Cards'])
    await add(shop, 'payments')
    const body = {
      folders: [
        { name: 'Payments', description: 'Everything about money', entries: [spec(shop.specs.Refunds!)], specs: [{ name: 'Dunning' }, { name: 'Wrong totals', type: 'bugfix' }] },
        { name: 'Methods', parent: 0, entries: [spec(shop.specs.Cards!)] },
        { name: 'Operations', specs: [{ name: 'Backups', flow: 'design-first', designLevel: 'low-level', description: 'Every night' }] },
      ],
    }
    const made = good<ContentsArranged>(await call(s.P.whole, 'specs.contents.arrange', shop, body))
    expect([made.foldersMade, made.specsMade.length]).toEqual([2, 3])
    const after = await read(shop)
    expect(index(after)).toEqual(['1 payments', '1.1 Refunds', '1.2 Dunning', '1.3 Wrong totals', '1.4 Methods', '1.4.1 Cards', '2 Operations', '2.1 Backups'])
    expect(after.tree.folders.find((f) => f.name === 'payments')?.description).toBe('Everything about money')
    expect(after.specs.find((x) => x.title === 'Wrong totals')?.type).toBe('bugfix')
    expect(after.specs.find((x) => x.title === 'Backups')?.workflow).toMatchObject({ flow: 'design-first', designLevel: 'low-level' })

    const again = good<ContentsArranged>(await call(s.P.whole, 'specs.contents.arrange', shop, { folders: body.folders.map(({ specs: _, ...f }) => f) }))
    expect([again.foldersMade, again.specsMade]).toEqual([0, []])
    expect((await read(shop)).tree.folders).toHaveLength(3)

    // a spec of that name is there: nothing of the structure is made
    const clash = await call(s.P.whole, 'specs.contents.arrange', shop, { folders: [{ name: 'New one', specs: [{ name: 'Fresh' }, { name: 'Backups' }] }] })
    expect([clash.status, clash.body.error.details.reason]).toEqual([409, 'slug_taken'])
    expect(JSON.stringify(await read(shop))).not.toMatch(/New one|Fresh/)
  })

  test('below a folder, five levels deep at most, a parent comes before its folder, and no more than the limits', async () => {
    const shop = await aShop([])
    const top = await add(shop, 'Top')
    const chain = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `L${i}`, parent: i === 0 ? null : i - 1 }))
    expect(refusal(await call(s.P.whole, 'specs.contents.arrange', shop, { to: top, folders: chain(5) }))).toEqual([409, 'tree_invalid', 'too_deep'])
    expect(good<ContentsArranged>(await call(s.P.whole, 'specs.contents.arrange', shop, { to: top, folders: chain(4) })).foldersMade).toBe(4)
    for (const folders of [[], [{ name: 'a', parent: 0 }], [{ name: 'a', parent: 1 }, { name: 'b' }], Array.from({ length: 101 }, (_, i) => ({ name: `n${i}` })), [{ name: 'a', specs: Array.from({ length: 30 }, (_, i) => ({ name: `s${i}` })) }, { name: 'b', specs: Array.from({ length: 30 }, (_, i) => ({ name: `t${i}` })) }]])
      expect((await call(s.P.whole, 'specs.contents.arrange', shop, { folders })).status).toBe(400)
    expect(await shown(shop)).toEqual(['1 Top', '1.1 L0', '1.1.1 L1', '1.1.1.1 L2', '1.1.1.1.1 L3', '- Goals'])
  })
})

describe('the headings of the index', () => {
  test('are those of the documents that are asked for, with the block each opens at, without the title', async () => {
    const shop = await aShop([])
    const id = await inOrg(async (tx) => (await createSpec(tx, s.sctx, by(s.P.lead), shop.projectId, { name: 'Refunds', type: 'feature', flow: 'requirements-first', markdown: { requirements: '# Refunds\n\nHello\n\n## Requirements\n\n### Requirement 1: **Pay** back\n\nText\n\n```\n# no heading\n```\n\n## Glossary\n' } })).documents[0]!.id)
    const other = (await aShop(['X'])).specs.X!
    const got = good<ContentsHeadings>(await call(s.P.whole, 'specs.contents.headings', { ...shop, query: { documents: `${id},${other},${shop.docs.Checkout!}` } }))
    expect(got.documents).toEqual([{ documentId: id, specId: expect.any(String) as unknown as string, kind: 'requirements', revision: 1, more: 0, headings: [{ level: 2, text: 'Requirements', block: 2 }, { level: 3, text: 'Requirement 1: Pay back', block: 3 }, { level: 2, text: 'Glossary', block: 6 }] }])
    // from what is kept, the same
    expect(good<ContentsHeadings>(await call(s.P.whole, 'specs.contents.headings', { ...shop, query: { documents: id } })).documents[0]!.headings).toHaveLength(3)
  })
})

describe('who may what', () => {
  test('each role: Editors and above change, everybody who reads the project reads, the others get 404', async () => {
    const shop = await aShop()
    const f = await add(shop, 'F', { entries: [spec(shop.specs.Cards!)] })
    await inOrg(async (tx) => {
      await putMember(tx, s.sctx, by(s.P.lead), shop.projectId, viewer.userId, 'viewer')
      await putMember(tx, s.sctx, by(s.P.lead), shop.projectId, commenter.userId, 'commenter')
    })
    const calls: Array<[RouteName, unknown, Record<string, string>?]> = [
      ['specs.contents.get', undefined],
      ['specs.contents.headings', undefined, { documents: shop.docs.Goals! }],
      ['specs.contents.tree', undefined],
      ['specs.contents.search', undefined, { q: 'goals' }],
      ['specs.contents.addFolder', { name: 'New' }],
      ['specs.contents.changeFolder', { name: 'F' }],
      ['specs.contents.move', { entries: [spec(shop.specs.Cards!)], to: f }],
      ['specs.contents.arrange', { folders: [{ name: 'F' }] }],
      ['specs.contents.deleteFolder', undefined],
    ]
    expect(calls.map((c) => c[0]).sort()).toEqual((Object.keys(SPECS_CONTENTS_ROUTES) as RouteName[]).sort())
    const statuses = async (who: Person | null) => {
      const out: number[] = []
      for (const [name, body, query] of calls) out.push((await call(who, name, { ...shop, folderId: f, ...(query ? { query } : {}) }, body)).status)
      return out
    }
    expect(await statuses(null)).toEqual(calls.map(() => 401))
    for (const nobody of [s.P.sue, s.P.outsider]) expect(await statuses(nobody)).toEqual(calls.map(() => 404))
    expect(await statuses(commenter)).toEqual([200, 200, 200, 200, 403, 403, 403, 403, 403])
    expect((await read(shop, commenter)).mayEdit).toBe(false)
    // the organisation's admin has at least the role Admin, whatever the project says
    expect(await statuses(viewer)).toEqual([200, 200, 200, 200, 201, 200, 200, 200, 200])
  })

  test('somebody with a part of the project sees their specs and the folders on the way to them, and changes nothing', async () => {
    const shop: Shop = { projectId: s.project.id, specs: {}, docs: {} }
    const secret = await add(shop, 'Zarquon chapter', { entries: [spec(s.pricing.specId), spec(s.loose.specId), { kind: 'document', id: s.productId }] })
    const top = await add(shop, 'The way')
    const inner = await add(shop, 'Parcels', { parentId: top, description: 'With Zarquon in mind', entries: [spec(s.pricing.specId), spec(s.shipping.specId), spec(s.both.specId)] })
    await add(shop, 'Zarquon inside', { parentId: top })
    const all = await read(shop)
    expect(all.partial).toBe(false)
    expect(all.tree.folders).toHaveLength(4)
    const mine = await call(s.P.sue, 'specs.contents.get', shop)
    const part = good<SpecContents>(mine)
    expect([part.partial, part.mayEdit, part.tree.folders.map((f) => [f.id, f.description])]).toEqual([true, false, expect.arrayContaining([[top, null], [inner, null]]) as never])
    expect(part.tree.folders).toHaveLength(2)
    expect(part.specs.map((x) => x.id).sort()).toEqual([s.shipping.specId, s.both.specId].sort())
    expect(part.documents).toEqual([])
    expect(traces(s, mine.text)).toEqual([])
    const headings = await call(s.P.sue, 'specs.contents.headings', { ...shop, query: { documents: [s.shipping.docs.requirements!, s.pricing.docs.requirements!, s.productId].join(',') } })
    expect(good<ContentsHeadings>(headings).documents.map((d) => d.documentId)).toEqual([s.shipping.docs.requirements!])
    expect(traces(s, headings.text)).toEqual([])
    for (const who of [s.P.sue, s.P.vic, s.P.nora]) expect((await move(shop, [spec(s.shipping.specId)], secret, {}, who)).status).toBe(404)
  })

  test('the kill switch: everything is read, nothing changes', async () => {
    const shop = await aShop()
    const f = await add(shop, 'F', { entries: [spec(shop.specs.Cards!)] })
    const seen = await read(shop, s.P.whole, off)
    expect([seen.enabled, seen.mayEdit, seen.tree.folders.length, seen.tree.places.length]).toEqual([false, false, 1, 1])
    expect(refusal(await call(s.P.whole, 'specs.contents.move', shop, { entries: [spec(shop.specs.Cards!)], to: null }, off)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect((await call(s.P.whole, 'specs.contents.deleteFolder', { ...shop, folderId: f }, undefined, off)).status).toBe(403)
  })

  test('every route is of this file, and a change is in the activity and the audit log with counts only', async () => {
    expect(Object.keys(ROUTES).filter((id) => id.startsWith('specs.contents.')).sort()).toEqual(Object.keys(SPECS_CONTENTS_ROUTES).sort())
    const shop = await aShop()
    const f = await add(shop, 'Kärntner Kapitel', { entries: [spec(shop.specs.Cards!)] })
    good(await move(shop, [spec(shop.specs.Cards!), spec(shop.specs.Search!)], null))
    // where it is already: nothing is changed, so nothing is recorded
    good(await move(shop, [folder(f)], null))
    const rows = (await s.w.t.admin`select data from spec_activity where project_id = ${shop.projectId} and verb = 'specs.contents.changed' order by id`) as Array<{ data: Record<string, unknown> }>
    expect(rows.map((r) => r.data)).toEqual([
      { project_id: shop.projectId, folder_id: f, change: 'folder_added', folders: 1, specs: 1 },
      { project_id: shop.projectId, change: 'moved', specs: 2 },
    ])
    const [audit] = (await s.w.t.admin`select count(*)::int as n from audit_events where org_id = ${s.A} and action = 'specs.contents.changed' and target_id = ${shop.projectId}`) as Array<{ n: number }>
    expect(audit!.n).toBe(2)
  })
})

describe('two at once, and many', () => {
  test('folders moved into each other at the same time make no circle', async () => {
    const shop = await aShop([])
    const [a, b] = [await add(shop, 'A'), await add(shop, 'B')]
    const answers = await Promise.all([move(shop, [folder(a)], b), move(shop, [folder(b)], a, {}, s.P.lead)])
    expect(answers.map((x) => x.status).sort()).toEqual([200, 409])
    expect(await shown(shop)).toHaveLength(3)
  })

  test('300 folders with 500 specs: read, move and one more folder', async () => {
    const shop = await aShop(['Seed'])
    await s.w.t.admin`
      insert into specs (id, org_id, project_id, slug, title, type, workflow) select gen_random_uuid(), ${s.A}, ${shop.projectId}, 'many-' || n, 'Many ' || n, 'feature', (select workflow from specs where id = ${shop.specs.Seed!}) from generate_series(1, 499) n`
    const ids = Array.from({ length: 300 }, () => crypto.randomUUID())
    // 30 at the top, each with nine in it
    await s.w.t.admin`
      insert into spec_folders (id, org_id, project_id, parent_id, position, name)
      select f.id, ${s.A}, ${shop.projectId}, case when n <= 30 then null else (${`{${ids.join(',')}}`}::uuid[])[(n - 31) / 9 + 1] end, 'a' || lpad(n::text, 4, '0') || 'm', 'Folder ' || n
      from unnest(${`{${ids.join(',')}}`}::uuid[]) with ordinality as f(id, n) order by n`
    const all = await read(shop)
    expect([all.specs.length, all.tree.folders.length]).toEqual([500, 300])
    const started = performance.now()
    good(await move(shop, all.specs.map((x) => spec(x.id)), ids[299]!))
    const moved = performance.now() - started
    const again = performance.now()
    expect((await read(shop)).tree.places).toHaveLength(500)
    const reading = performance.now() - again
    console.info(`500 specs moved in ${Math.round(moved)} ms, contents of 300 folders read in ${Math.round(reading)} ms`)
    expect(moved).toBeLessThan(5_000)
    expect(reading).toBeLessThan(3_000)
    expect(refusal(await call(s.P.whole, 'specs.contents.addFolder', shop, { name: 'One more' }))).toEqual([422, 'limit_reached', 'folders_per_project'])
  })
})
