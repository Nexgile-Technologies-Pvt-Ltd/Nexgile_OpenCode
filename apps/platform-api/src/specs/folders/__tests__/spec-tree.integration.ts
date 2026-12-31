/**
 * PGE-4 on PostgreSQL, through the real routes: the one tree beside a document.
 *
 * - Every document the reader may open, once, with its requirements (or headings), in the order of the contents.
 * - What is open on each of them: comments of a kind, questions about sources, differences and open points; each counted once in a
 *   document and once in a spec, at the requirement it is on, and `mine` for whoever it waits for.
 * - Rights: another organisation, a role on a part, no role. What is hidden is in no sum.
 * - Two questions to the database, whatever the size; the tree without numbers when they cannot be counted.
 * - The search over names and requirement texts.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { SPEC_TREE_LIMITS, SPECS_CONTENTS_ROUTES, type OpenFlags, type SpecTree, type TreeSearch } from '@nexgile/platform-client'
import { DOCUMENT_PARTS_MAX, PART_TITLE_CHARS } from '@nexgile/spec-model/document-parts'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { areaWorld, traces, type AreaWorld } from '../../areas/__tests__/world.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, deleteSpec, putMember } from '../../store.ts'
import { outlines } from '../outlines.ts'
import { treeRows } from '../spec-tree.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
/** The names of the questions that the tree asked the database, by the app that counts them. */
const asked: string[] = []
let counting: WorldApp

beforeAll(async () => {
  s = await areaWorld()
  const db: Db = {
    ...s.w.t.db,
    withOrg: (orgId, run, options) => s.w.t.db.withOrg(orgId, (tx) => run(listening(tx)), options),
  }
  counting = s.w.app({ deps: { db } })
}, 180_000)
afterAll(async () => {
  await s?.w.close()
}, 60_000)
beforeEach(() => {
  s.w.clock.now += 3_700_000
  asked.length = 0
})

/** `tx`, whose named questions are written down. */
function listening(tx: OrgTx): OrgTx {
  return new Proxy(tx, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown
      if (key === 'named')
        return (name: string) => {
          asked.push(name)
          return target.named(name)
        }
      return typeof value === 'function' ? (value.bind(target) as unknown) : value
    },
  })
}

// ---- helpers ----

type Name = 'specs.contents.tree' | 'specs.contents.search'
async function call(who: Person | null, name: Name, at: { projectId: string; orgId?: string; q?: string }, via: Pick<WorldApp, 'call'> = s.w): Promise<Answer> {
  const route = SPECS_CONTENTS_ROUTES[name]
  const path = route.path.replace(':orgId', at.orgId ?? s.A).replace(':projectId', at.projectId)
  const answer = await via.call(who, route.method, `${path}${at.q === undefined ? '' : `?${new URLSearchParams({ q: at.q })}`}`)
  if (answer.status < 300) route.response.parse(answer.body)
  return answer
}
function good<T>(a: Answer): T {
  if (a.status !== 200) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const treeOf = async (at: { projectId: string }, who: Person = s.P.whole, via?: Pick<WorldApp, 'call'>) => good<SpecTree>(await call(who, 'specs.contents.tree', at, via))
const find = async (at: { projectId: string }, q: string, who: Person = s.P.whole) => good<TreeSearch>(await call(who, 'specs.contents.search', { ...at, q }))
const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => s.w.t.db.withOrg(s.A, fn, { userId: s.P.lead.userId })
const id = () => Bun.randomUUIDv7()

const REQUIREMENTS = `# Saved basket

What the shop keeps of a basket.

## Requirements

### REQ-SAV-001: The basket survives sign-in

**User Story:** As a customer, I want to keep my basket, so that I need not search again.

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep every item of the basket.

### REQ-SAV-002: Old baskets are cleared

#### Acceptance Criteria

1. WHEN nobody opened a basket for 83 days THE SYSTEM SHALL send a reminder.
2. WHEN nobody opened a basket for 90 days THE SYSTEM SHALL empty the basket.
`
const DESIGN = '# Design\n\n## Overview\n\nThe basket is one row.\n\n### Its columns\n\nx\n\n## How long it stays\n\nIt is kept for 60 days.\n'

interface Shop {
  projectId: string
  specId: string
  /** The spec's documents by kind, and `goals`, `system`, `checkout`, `later`. */
  docs: Record<string, string>
}
let keys = 0
async function aShop(): Promise<Shop> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, s.sctx, by(s.P.lead), { name: `Tree ${n}`, key: `T${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: null, visibility: 'private' })
    await putMember(tx, s.sctx, by(s.P.lead), project.id, s.P.whole.userId, 'editor')
    const { spec, documents } = await createSpec(tx, s.sctx, by(s.P.lead), project.id, { name: 'Saved basket', type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN } })
    const docs = Object.fromEntries(documents.map((d) => [d.kind, d.id])) as Record<string, string>
    const own = async (kind: 'steering' | 'feature', name: string, title: string) => (await createProjectDoc(tx, s.sctx, by(s.P.lead), project.id, { kind, name, title })).id
    docs.goals = await own('steering', 'our-goals', 'Goals')
    docs.system = (await createProjectDoc(tx, s.sctx, by(s.P.lead), project.id, { kind: 'system_design', name: 'shop', title: 'The shop', scope: 'service' })).id
    docs.checkout = await own('feature', 'checkout', 'Checkout')
    docs.later = await own('feature', 'pay-later', 'Pay later')
    await tx.named('test.tree.below')`update spec_documents set parent_id = ${docs.checkout} where org_id = ${s.A} and id = ${docs.later}`
    return { projectId: project.id, specId: spec.id, docs }
  })
}
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const write = (documentId: string, markdown: string) =>
  s.w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha(markdown)}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`

const specOf = (tree: SpecTree, shop: Shop) => tree.specs.find((x) => x.id === shop.specId)!
const documentOf = (tree: SpecTree, documentId: string) => [...tree.specs.flatMap((x) => x.documents), ...tree.documents, ...tree.features].find((d) => d.id === documentId)
const NONE: OpenFlags = { open: 0, mine: 0 }
/** What is open, as people read the tree: the spec's number, each document's and each requirement's. */
function numbers(tree: SpecTree, shop: Shop): Record<string, string> {
  const out: Record<string, string> = {}
  const say = (name: string, f: OpenFlags | undefined) => {
    if (f && f.open > 0) out[name] = f.mine > 0 ? `${f.open} (${f.mine} mine)` : `${f.open}`
  }
  say('spec', specOf(tree, shop).openFlags)
  for (const [name, documentId] of Object.entries(shop.docs)) {
    const d = documentOf(tree, documentId)
    say(name, d?.openFlags)
    for (const part of d?.parts ?? []) say(`${name} ${part.id}`, part.openFlags)
  }
  return out
}

let points = 1000
const flags = {
  /** A comment of a kind that an agent wrote for `by`, on some words or on the document. */
  async comment(shop: Shop, documentId: string, o: { on?: string; prefix?: string; suffix?: string; kind?: string | null; startedBy?: Person; mentions?: Person } = {}): Promise<string> {
    const thread = id()
    const anchor = o.on ? { type: 'range', start: {}, end: {}, quote: { exact: o.on, prefix: o.prefix ?? '', suffix: o.suffix ?? '' } } : { type: 'document' }
    const at = new Date(s.w.clock.now)
    await s.w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, kind, created_by, created_at) values (${thread}, ${s.A}, ${shop.projectId}, ${documentId}, ${anchor}::jsonb, ${o.kind === undefined ? 'unclear' : o.kind}, ${(o.startedBy ?? s.P.lead).userId}, ${at})`
    await s.w.t.admin`insert into spec_comments (id, org_id, thread_id, body, author_user_id, source, mentions, created_at)
      values (${id()}, ${s.A}, ${thread}, 'Which day is meant?', ${(o.startedBy ?? s.P.lead).userId}, 'person', ${`{${o.mentions?.userId ?? ''}}`}::uuid[], ${at})`
    return thread
  },
  settle: (thread: string) => s.w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now() where id = ${thread}`,
  /** A difference between places in documents. */
  async difference(shop: Shop, places: Array<[kind: 'requirement' | 'design', documentId: string, anchor: string]>, of: Person | null = s.P.lead): Promise<string> {
    const difference = id()
    const sides = [...new Set(places.map(([kind]) => kind))]
    await s.w.t.admin`insert into drift_differences (id, org_id, project_id, number, question, sides, since, responsible_user_id, created_at, updated_at) values (${difference}, ${s.A}, ${shop.projectId}, ${++points}, 'How long is a basket kept?', ${`{${sides.join(',')}}`}::text[], now(), ${of?.userId ?? null}, now(), now())`
    for (const [i, [kind, documentId, anchor]] of places.entries())
      await s.w.t.admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, says) values (${s.A}, ${shop.projectId}, ${difference}, ${i + 1}, ${kind}, ${documentId}, ${anchor}, 'x', 'It is kept.')`
    return difference
  },
  /** An open point about a spec, a document or a place in one. */
  async point(shop: Shop, about: { specId?: string; documentId?: string; anchor?: string }, owner: Person | null = s.P.lead, kind = 'assumption'): Promise<string> {
    const point = id()
    await s.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, owner_user_id, source) values (${point}, ${s.A}, ${shop.projectId}, ${++points}, ${kind}, 'open', 'Do guests have a basket?', ${owner?.userId ?? null}, 'person')`
    if (about.anchor)
      await s.w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, ref_id, source, created_at, activated_at) values (${id()}, ${s.A}, ${shop.projectId}, ${about.documentId!}, ${about.anchor}, 'x', 'open_point', ${point}, 'person', now(), now())`
    else await s.w.t.admin`insert into open_point_links (id, org_id, project_id, point_id, spec_id, document_id) values (${id()}, ${s.A}, ${shop.projectId}, ${point}, ${about.specId ?? null}, ${about.documentId ?? null})`
    return point
  },
  /** A suggestion in the text of a document, as its record. */
  async suggestion(documentId: string, status: 'pending' | 'accepted' | 'rejected' | 'outdated' | 'withdrawn' = 'pending'): Promise<string> {
    const suggestion = id()
    await s.w.t.admin`insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, status, decided_at)
      select ${suggestion}, org_id, project_id, id, ${s.P.lead.userId}, 'agent', 'agent:x', 'replace', '{}'::jsonb, ${status}, ${status === 'pending' || status === 'outdated' ? null : new Date(s.w.clock.now)} from spec_documents where id = ${documentId}`
    return suggestion
  },
  /** A question about a source of a requirement, asked of `to`. */
  async question(shop: Shop, documentId: string, anchor: string, to: Person | null, conversation: { kind?: string; mentions?: Person } = {}): Promise<string> {
    const [source, thread] = [id(), await flags.comment(shop, documentId, { kind: null, ...conversation })]
    await s.w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, url, source, created_at, activated_at) values (${source}, ${s.A}, ${shop.projectId}, ${documentId}, ${anchor}, 'x', 'web', 'https://shop.test/rules', 'person', now(), now())`
    await s.w.t.admin`insert into source_questions (id, org_id, project_id, document_id, source_id, thread_id, asked_by, to_user_id, reason, asked_at) values (${id()}, ${s.A}, ${shop.projectId}, ${documentId}, ${source}, ${thread}, ${s.P.lead.userId}, ${to?.userId ?? null}, 'owner', now())`
    return thread
  },
}

describe('what is in the tree', () => {
  test('folders, specs, documents and features, each once, down to the single requirement', async () => {
    const shop = await aShop()
    const tree = await treeOf(shop)
    expect([tree.enabled, tree.mayEdit, tree.partial, tree.counted, tree.tree]).toEqual([true, true, false, true, { folders: [], places: [] }])
    const spec = specOf(tree, shop)
    expect(spec).toMatchObject({ title: 'Saved basket', slug: 'saved-basket', type: 'feature', openFlags: NONE })
    expect(spec.documents.map((d) => d.kind).sort()).toEqual(['design', 'requirements', 'tasks'])
    expect(documentOf(tree, shop.docs.requirements!)).toMatchObject({
      agreed: false,
      openFlags: NONE,
      more: 0,
      parts: [
        { id: 'REQ-SAV-001', number: '001', title: 'The basket survives sign-in' },
        { id: 'REQ-SAV-002', number: '002', title: 'Old baskets are cleared' },
      ],
    })
    // a text without requirements has its headings, those of the highest level under the title
    expect(documentOf(tree, shop.docs.design!)!.parts).toEqual([
      { id: '#overview', number: null, title: 'Overview' },
      { id: '#how-long-it-stays', number: null, title: 'How long it stays' },
    ])
    expect(documentOf(tree, shop.docs.tasks!)!.parts).toEqual([])
    expect(tree.documents.map((d) => d.title)).toEqual(expect.arrayContaining(['Goals', 'The shop']))
    expect(tree.features.map((f) => [f.title, f.parentId])).toEqual([['Checkout', null], ['Pay later', shop.docs.checkout!]])
    const ids = [...tree.specs.map((x) => x.id), ...tree.specs.flatMap((x) => x.documents.map((d) => d.id)), ...tree.documents.map((d) => d.id), ...tree.features.map((f) => f.id)]
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('the folders and places are those of the contents; what is in the bin, and a feature that the product no longer has, is not there', async () => {
    const shop = await aShop()
    const add = await s.w.call(s.P.whole, 'POST', s.org(`/spec-projects/${shop.projectId}/contents/folders`), { name: 'Buying', entries: [{ kind: 'spec', id: shop.specId }, { kind: 'document', id: shop.docs.goals! }] })
    expect(add.status).toBe(201)
    const contents = (await s.w.call(s.P.whole, 'GET', s.org(`/spec-projects/${shop.projectId}/contents`))).body
    const byId = <T extends { id: string }>(list: T[]) => list.toSorted((a, b) => (a.id < b.id ? -1 : 1))
    const before = await treeOf(shop)
    expect([before.tree.folders, byId(before.tree.places)]).toEqual([contents.tree.folders, byId(contents.tree.places)])
    expect(before.tree.places).toHaveLength(2)
    await inOrg((tx) => deleteSpec(tx, s.sctx, by(s.P.lead), shop.specId))
    await s.w.t.admin`update spec_documents set deleted_at = now() where id = ${shop.docs.system!}`
    await s.w.t.admin`update spec_documents set retired_at = now() where id = ${shop.docs.checkout!}`
    const after = await treeOf(shop)
    expect([after.specs, after.tree.places.map((p) => p.id)]).toEqual([[], [shop.docs.goals!]])
    expect(after.documents.map((d) => d.title)).not.toContain('The shop')
    // the feature below it is at the top now
    expect(after.features.map((f) => [f.title, f.parentId])).toEqual([['Pay later', null]])
  })

  test('two requirements of the same number or name, a heading of 400 letters, more parts than are listed, an empty text', async () => {
    const shop = await aShop()
    await write(shop.docs.requirements!, `# R\n\n### Requirement 1: Twice\n\n1. WHEN a THE SYSTEM SHALL b\n\n### Requirement 1: Twice\n\n1. WHEN c THE SYSTEM SHALL d\n\n### Requirement 2: ${'ä'.repeat(400)}\n`)
    await write(shop.docs.design!, `# D\n\n${Array.from({ length: 520 }, (_, i) => `## Part ${i}\n\nx\n`).join('\n')}`)
    await write(shop.docs.goals!, '')
    const tree = await treeOf(shop)
    const parts = documentOf(tree, shop.docs.requirements!)!.parts
    expect(parts.map((p) => [p.id, p.number])).toEqual([['1', '1'], ['1~2', '1'], ['2', '2']])
    expect(parts[2]!.title).toBe('ä'.repeat(SPEC_TREE_LIMITS.partTitleChars))
    const design = documentOf(tree, shop.docs.design!)!
    expect([design.parts.length, design.more]).toEqual([SPEC_TREE_LIMITS.parts, 20])
    expect(documentOf(tree, shop.docs.goals!)).toMatchObject({ parts: [], more: 0 })
    expect([DOCUMENT_PARTS_MAX, PART_TITLE_CHARS]).toEqual([SPEC_TREE_LIMITS.parts, SPEC_TREE_LIMITS.partTitleChars])
  })

  test('agreed is what the phase of the document says, and nothing where nobody has to approve', async () => {
    const shop = await aShop()
    await s.w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals}', '{"requirements": {"approvedAt": "2026-12-01T10:00:00.000Z"}}') where id = ${shop.specId}`
    const quick = await inOrg((tx) => createSpec(tx, s.sctx, by(s.P.lead), shop.projectId, { name: 'Quick one', type: 'feature', flow: 'quick' }))
    const tree = await treeOf(shop)
    expect(Object.fromEntries(specOf(tree, shop).documents.map((d) => [d.kind, d.agreed]))).toEqual({ requirements: true, design: false, tasks: false })
    expect(tree.specs.find((x) => x.id === quick.spec.id)!.documents.map((d) => d.agreed)).toEqual([null, null, null])
  })
})

describe('what is open', () => {
  test('a comment of a kind: on its requirement, its document and its spec; settled, it is gone everywhere', async () => {
    const shop = await aShop()
    const first = await flags.comment(shop, shop.docs.requirements!, { on: '90 days' })
    await flags.comment(shop, shop.docs.requirements!)
    // no finding: an ordinary comment is not counted
    await flags.comment(shop, shop.docs.requirements!, { on: '83 days', kind: null })
    await flags.comment(shop, shop.docs.checkout!)
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '2', requirements: '2', 'requirements REQ-SAV-002': '1', checkout: '1' })
    await flags.settle(first)
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '1', requirements: '1', checkout: '1' })
  })

  test('its place: by the words around it when they stand twice, by most of its words after a change, else on the document only', async () => {
    const shop = await aShop()
    const document = shop.docs.requirements!
    await flags.comment(shop, document, { on: 'THE SYSTEM SHALL' })
    await flags.comment(shop, document, { on: 'THE SYSTEM SHALL', prefix: 'signs in ', suffix: ' keep every item' })
    await flags.comment(shop, document, { on: 'nobody opened a basket for 85 days THE SYSTEM SHALL empty the basket' })
    await flags.comment(shop, document, { on: 'What the shop keeps' })
    await flags.comment(shop, document, { on: 'words that were taken out' })
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '5', requirements: '5', 'requirements REQ-SAV-001': '1', 'requirements REQ-SAV-002': '1' })
  })

  test('a difference: at each of its places, once in the spec however many places it has there', async () => {
    const shop = await aShop()
    const { requirements, design, checkout } = shop.docs as Record<string, string>
    const difference = await flags.difference(shop, [['requirement', requirements!, 'AC-SAV-002.2'], ['requirement', requirements!, 'REQ-SAV-001'], ['requirement', requirements!, 'REQ-SAV-002'], ['design', design!, '#how-long-it-stays']])
    await flags.difference(shop, [['requirement', requirements!, 'REQ-SAV-001'], ['requirement', checkout!, 'nowhere']])
    const both = { spec: '2', requirements: '2', 'requirements REQ-SAV-001': '2', 'requirements REQ-SAV-002': '1', design: '1', 'design #how-long-it-stays': '1', checkout: '1' }
    expect(numbers(await treeOf(shop), shop)).toEqual(both)
    // the passage at one of its places was taken out: it still waits, at the others
    await s.w.t.admin`update drift_difference_places set gone_at = now() where difference_id = ${difference} and position = 2`
    expect(numbers(await treeOf(shop), shop)).toEqual({ ...both, 'requirements REQ-SAV-001': '1' })
    // decided: it no longer waits
    await s.w.t.admin`update drift_differences set state = 'text_wrong', decided_at = now(), decided_by = ${s.P.lead.userId} where id = ${difference}`
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '1', requirements: '1', 'requirements REQ-SAV-001': '1', checkout: '1' })
  })

  test('the comment that marks the place of a difference is the same thing: it counts with it, and goes with it', async () => {
    const shop = await aShop()
    const { requirements, design } = shop.docs as Record<string, string>
    const difference = await flags.difference(shop, [['requirement', requirements!, 'AC-SAV-002.2'], ['design', design!, '#how-long-it-stays'], ['requirement', requirements!, 'REQ-SAV-001']], null)
    const marks = [await flags.comment(shop, requirements!, { on: 'empty the basket', kind: 'differs' }), await flags.comment(shop, design!, { kind: 'differs' })]
    for (const [i, mark] of marks.entries()) await s.w.t.admin`update drift_difference_places set thread_id = ${mark} where difference_id = ${difference} and position = ${i + 1}`
    const once = { spec: '1', requirements: '1', 'requirements REQ-SAV-001': '1', 'requirements REQ-SAV-002': '1', design: '1', 'design #how-long-it-stays': '1' }
    expect(numbers(await treeOf(shop, s.P.whole), shop)).toEqual(once)
    // a comment beside it that only looks like one is a thing of its own
    const other = await flags.comment(shop, requirements!, { on: 'empty the basket', kind: 'differs' })
    expect(numbers(await treeOf(shop, s.P.whole), shop)).toEqual({ ...once, spec: '2', requirements: '2', 'requirements REQ-SAV-002': '2' })
    await flags.settle(other)
    // somebody is asked in the conversation of the mark: the difference waits for them, and is still one
    await s.w.t.admin`insert into spec_comments (id, org_id, thread_id, body, author_user_id, source, mentions, created_at) values (${id()}, ${s.A}, ${marks[0]!}, 'Do you know?', ${s.P.lead.userId}, 'person', ${`{${s.P.whole.userId}}`}::uuid[], ${new Date(s.w.clock.now)})`
    expect(numbers(await treeOf(shop, s.P.whole), shop)).toEqual({ spec: '1 (1 mine)', requirements: '1 (1 mine)', 'requirements REQ-SAV-001': '1', 'requirements REQ-SAV-002': '1 (1 mine)', design: '1', 'design #how-long-it-stays': '1' })
    // the passage at one of its places is gone, and the mark not yet
    await s.w.t.admin`update drift_difference_places set gone_at = now() where difference_id = ${difference} and position = 1`
    expect(numbers(await treeOf(shop, s.P.whole), shop)).toEqual({ spec: '1', requirements: '1', 'requirements REQ-SAV-001': '1', design: '1', 'design #how-long-it-stays': '1' })
    // decided: nothing waits, although a job settles the marks a moment later
    await s.w.t.admin`update drift_differences set state = 'text_wrong', decided_at = now(), decided_by = ${s.P.lead.userId} where id = ${difference}`
    expect(numbers(await treeOf(shop, s.P.whole), shop)).toEqual({})
  })

  test('open points and questions about a source: at their requirement, on the document or on the spec', async () => {
    const shop = await aShop()
    const { requirements, goals } = shop.docs as Record<string, string>
    const point = await flags.point(shop, { documentId: requirements!, anchor: 'REQ-SAV-001' })
    await flags.point(shop, { documentId: goals! })
    await flags.point(shop, { specId: shop.specId })
    const question = await flags.question(shop, requirements!, 'AC-SAV-002.1', s.P.lead)
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '3', requirements: '2', 'requirements REQ-SAV-001': '1', 'requirements REQ-SAV-002': '1', goals: '1' })
    // linked to the document as well: still one
    await s.w.t.admin`insert into open_point_links (id, org_id, project_id, point_id, document_id) values (${id()}, ${s.A}, ${shop.projectId}, ${point}, ${requirements!})`
    expect(numbers(await treeOf(shop), shop)).toMatchObject({ spec: '3', requirements: '2' })
    // answered, and decided
    await s.w.t.admin`insert into spec_comments (id, org_id, thread_id, body, author_user_id, source) values (${id()}, ${s.A}, ${question}, 'The first day', ${s.P.whole.userId}, 'person')`
    await s.w.t.admin`update open_points set state = 'confirmed', decided_at = now() where id = ${point}`
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '1', goals: '1' })
  })

  test('what is open only on the design of a spec is counted there, and not on the spec', async () => {
    const shop = await aShop()
    await flags.comment(shop, shop.docs.design!, { on: 'The basket is one row' })
    await flags.comment(shop, shop.docs.tasks!)
    expect(numbers(await treeOf(shop), shop)).toEqual({ spec: '1', tasks: '1', design: '1', 'design #overview': '1' })
  })

  test('mine: what waits for the reader, or for somebody they stand in for', async () => {
    const shop = await aShop()
    const { requirements } = shop.docs as Record<string, string>
    await flags.comment(shop, requirements!, { on: '90 days', mentions: s.P.whole })
    await flags.difference(shop, [['requirement', requirements!, 'REQ-SAV-001'], ['design', shop.docs.design!, '#overview']], s.P.whole)
    await flags.point(shop, { documentId: shop.docs.goals! }, s.P.whole)
    await flags.question(shop, shop.docs.checkout!, '1', s.P.whole)
    await flags.point(shop, { documentId: requirements!, anchor: 'REQ-SAV-002' }, null)
    const whole = { spec: '3 (2 mine)', requirements: '3 (2 mine)', 'requirements REQ-SAV-001': '1 (1 mine)', 'requirements REQ-SAV-002': '2 (1 mine)', design: '1 (1 mine)', 'design #overview': '1 (1 mine)', goals: '1 (1 mine)', checkout: '1 (1 mine)' }
    expect(numbers(await treeOf(shop), shop)).toEqual(whole)
    const plain = Object.fromEntries(Object.entries(whole).map(([k, v]) => [k, v.split(' ')[0]!]))
    expect(numbers(await treeOf(shop, s.P.lead), shop)).toEqual(plain)
    // whole is away and lead stands in: what was asked of whole waits for lead; a conversation stays with whoever takes part in it
    const day = 86_400_000
    const now = s.w.clock.now
    await s.w.t.admin`insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at)
      values (${id()}, ${s.A}, ${s.P.whole.userId}, ${s.P.lead.userId}, current_date, current_date, 'UTC', ${new Date(now - day)}, ${new Date(now + day)})`
    expect(numbers(await treeOf(shop, s.P.lead), shop)).toEqual({ ...whole, spec: '3 (1 mine)', requirements: '3 (1 mine)', 'requirements REQ-SAV-002': '2' })
    await s.w.t.admin`delete from person_deputies where org_id = ${s.A}`
  })

  test('a finding that asks about a source as well is one thing, and waits for whoever either of them waits for', async () => {
    const shop = await aShop()
    await flags.question(shop, shop.docs.requirements!, 'REQ-SAV-001', s.P.lead, { kind: 'unclear', mentions: s.P.whole })
    const one = { spec: '1 (1 mine)', requirements: '1 (1 mine)', 'requirements REQ-SAV-001': '1' }
    expect(numbers(await treeOf(shop), shop)).toEqual(one)
    expect(numbers(await treeOf(shop, s.P.lead), shop)).toEqual({ ...one, 'requirements REQ-SAV-001': '1 (1 mine)' })
  })

  test('what is switched off is not counted', async () => {
    const shop = await aShop()
    await flags.difference(shop, [['requirement', shop.docs.requirements!, 'REQ-SAV-001'], ['design', shop.docs.design!, '#overview']])
    await flags.point(shop, { documentId: shop.docs.goals! })
    await flags.comment(shop, shop.docs.checkout!)
    const without = async (...keys: string[]) => {
      const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map(keys.map((key) => [key, { enabled: false }]))), logger: s.w.deps.logger })
      await killed.start()
      return s.w.app({ deps: { flags: killed } })
    }
    expect(numbers(await treeOf(shop, s.P.whole, await without('specs.drift_differences')), shop)).toEqual({ goals: '1', checkout: '1' })
    expect(numbers(await treeOf(shop, s.P.whole, await without('specs.open_points')), shop)).toEqual({ spec: '1', requirements: '1', 'requirements REQ-SAV-001': '1', design: '1', 'design #overview': '1', checkout: '1' })
    // a comment that marks a difference is a comment to whoever has no differences
    const marked = await flags.difference(shop, [['requirement', shop.docs.requirements!, 'REQ-SAV-002'], ['design', shop.docs.design!, '#overview']])
    await s.w.t.admin`update drift_difference_places set thread_id = ${await flags.comment(shop, shop.docs.requirements!, { on: 'empty the basket', kind: 'differs' })} where difference_id = ${marked} and position = 1`
    expect(numbers(await treeOf(shop, s.P.whole, await without('specs.drift_differences')), shop)).toEqual({ spec: '1', requirements: '1', 'requirements REQ-SAV-002': '1', goals: '1', checkout: '1' })
    const seen = await treeOf(shop, s.P.whole, await without('specs.folders'))
    expect([seen.enabled, seen.mayEdit, seen.specs.length]).toEqual([false, false, 1])
  })

  test('suggestions that wait for a person: at the document they are in, not counted as open; decided or outdated, they are gone', async () => {
    const shop = await aShop()
    const asked = async () => {
      const tree = await treeOf(shop)
      expect(numbers(tree, shop)).toEqual({})
      return Object.fromEntries(Object.entries(shop.docs).flatMap(([name, documentId]) => { const n = documentOf(tree, documentId)?.suggestions; return n === undefined ? [] : [[name, n]] }))
    }
    // where none waits, there is no number: an old page reads the same tree as before
    expect(await asked()).toEqual({})
    const first = await flags.suggestion(shop.docs.requirements!)
    await flags.suggestion(shop.docs.requirements!)
    for (const place of ['design', 'goals', 'system', 'later']) await flags.suggestion(shop.docs[place]!)
    for (const over of ['accepted', 'rejected', 'outdated', 'withdrawn'] as const) await flags.suggestion(shop.docs.checkout!, over)
    expect(await asked()).toEqual({ requirements: 2, design: 1, goals: 1, system: 1, later: 1 })
    await s.w.t.admin`update spec_suggestions set status = 'accepted', decided_at = now(), decided_by = ${s.P.whole.userId} where id = ${first}`
    await s.w.t.admin`update spec_suggestions set status = 'rejected', decided_at = now(), decided_by = ${s.P.whole.userId} where document_id = ${shop.docs.design!}`
    expect(await asked()).toEqual({ requirements: 1, goals: 1, system: 1, later: 1 })
    // a deleted document takes its number with it
    expect((await s.w.call(s.P.lead, 'DELETE', s.org(`/documents/${shop.docs.later!}`))).status).toBe(204)
    expect(await asked()).toEqual({ requirements: 1, goals: 1, system: 1 })
  })

  test('when they cannot be counted, the tree is there without numbers, and says so', async () => {
    const shop = await aShop()
    await flags.comment(shop, shop.docs.requirements!)
    await flags.suggestion(shop.docs.goals!)
    await s.w.t.admin`revoke select on open_points from nexgile_app`
    try {
      const tree = await treeOf(shop)
      expect([tree.counted, numbers(tree, shop), documentOf(tree, shop.docs.requirements!)!.parts.length]).toEqual([false, {}, 2])
      expect(documentOf(tree, shop.docs.goals!)).not.toHaveProperty('suggestions')
    } finally {
      await s.w.t.admin`grant select on open_points to nexgile_app`
    }
    const back = await treeOf(shop)
    expect([numbers(back, shop), documentOf(back, shop.docs.goals!)!.suggestions]).toEqual([{ spec: '1', requirements: '1' }, 1])
  })
})

describe('a feature is the one page of its name (DPH-7)', () => {
  const depth = async (enabled: boolean) => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.full_depth', { enabled, percent: 100 }]])), logger: s.w.deps.logger })
    await flags.start()
    return s.w.app({ deps: { flags } })
  }

  test('with specs.full_depth a spec says which features of the tree it changes; without it the answer is what it was', async () => {
    const shop = await aShop()
    await inOrg((tx) => setSpecFeatures(tx, s.sctx, by(s.P.lead), shop.specId, [shop.docs.checkout!, shop.docs.later!]))
    const loose = await inOrg(async (tx) => (await createSpec(tx, s.sctx, by(s.P.lead), shop.projectId, { name: 'Belongs to none', type: 'feature', flow: 'requirements-first' })).spec.id)
    const on = await depth(true)
    const tree = await treeOf(shop, s.P.whole, on)
    expect(tree.onePage).toBe(true)
    expect(specOf(tree, shop).featureIds!.toSorted()).toEqual([shop.docs.checkout!, shop.docs.later!].toSorted())
    expect(tree.specs.find((x) => x.id === loose)).not.toHaveProperty('featureIds')
    const off = await treeOf(shop, s.P.whole, await depth(false))
    // (`depth` is DPH-6's and `designPlaces` DGN-5's, under the same switch)
    const added = new Set(['onePage', 'featureIds', 'depth', 'designPlaces'])
    expect(off).toEqual(JSON.parse(JSON.stringify(tree), (key, value) => (added.has(key) ? undefined : value)))
    // a feature that is in the bin is none
    await s.w.t.admin`update spec_documents set deleted_at = now() where id = ${shop.docs.later!}`
    expect(specOf(await treeOf(shop, s.P.whole, on), shop).featureIds).toEqual([shop.docs.checkout!])
  })

  test('somebody with a part of the project is not told that a spec changes a feature of another part', async () => {
    const tree = good<SpecTree>(await call(s.P.sue, 'specs.contents.tree', { projectId: s.project.id }, await depth(true)))
    expect(tree.specs.find((x) => x.id === s.both.specId)!.featureIds).toEqual([s.features.shipping])
    expect(JSON.stringify(tree)).not.toContain(s.features.discounts)
  })
})

describe('who sees what', () => {
  test('signed out 401; another organisation and nobody of the project 404, the same as for a project that does not exist', async () => {
    const shop = await aShop()
    for (const name of ['specs.contents.tree', 'specs.contents.search'] as const) {
      const q = name === 'specs.contents.search' ? { q: 'basket' } : {}
      expect((await call(null, name, { ...shop, ...q })).status).toBe(401)
      const none = await call(s.P.outsider, name, { projectId: id(), ...q })
      for (const who of [s.P.outsider, s.P.nora, s.P.sue]) {
        const answer = await call(who, name, { ...shop, ...q })
        expect([answer.status, answer.body.error.code]).toEqual([404, none.body.error.code])
      }
      // the project of one organisation by the address of another
      expect((await call(s.P.outsider, name, { ...shop, orgId: s.c.orgB.id, ...q })).status).toBe(404)
    }
  })

  test('a part of the project: their documents only, with no trace and no number of the others', async () => {
    const shop: Shop = { projectId: s.project.id, specId: s.shipping.specId, docs: { requirements: s.shipping.docs.requirements!, hidden: s.pricing.docs.requirements! } }
    await flags.comment(shop, shop.docs.requirements!, { on: 'a parcel leaves' })
    await flags.comment(shop, shop.docs.hidden!, { on: 'a parcel leaves' })
    await flags.point(shop, { documentId: shop.docs.hidden! })
    for (const place of ['requirements', 'hidden', 'hidden']) await flags.suggestion(shop.docs[place]!)
    // of its two sides, sue sees the one
    await flags.difference(shop, [['requirement', shop.docs.requirements!, '1.1'], ['requirement', shop.docs.hidden!, '1.1']])
    // a folder says in a sentence what is in it: that may be about what they do not see
    const added = await s.w.call(s.P.whole, 'POST', s.org(`/spec-projects/${shop.projectId}/contents/folders`), { name: 'Parcels', description: 'How prices are made', entries: [{ kind: 'spec', id: shop.specId }] })
    expect(added.status).toBe(201)
    const { tree } = await treeOf(shop)
    expect(numbers(await treeOf(shop), shop)).toMatchObject({ requirements: '2', 'requirements 1': '2', hidden: '3' })
    const mine = await call(s.P.sue, 'specs.contents.tree', shop)
    const part = good<SpecTree>(mine)
    expect([part.partial, part.mayEdit]).toEqual([true, false])
    expect(part.specs.map((x) => x.id).sort()).toEqual([s.shipping.specId, s.both.specId].sort())
    expect([tree.folders, part.tree.folders].map((all) => all.find((f) => f.name === 'Parcels')?.description)).toEqual(['How prices are made', null])
    expect([part.documents, part.features.map((f) => f.id).sort()]).toEqual([[], [s.features.shipping, s.features.parcels].sort()])
    expect(numbers(part, shop)).toMatchObject({ requirements: '2', 'requirements 1': '2' })
    expect(numbers(part, shop)).not.toHaveProperty('hidden')
    const suggested = (of: SpecTree) => [...of.specs.flatMap((x) => x.documents), ...of.documents, ...of.features].filter((d) => d.suggestions).map((d) => [d.id, d.suggestions]).sort()
    expect(suggested(part)).toEqual([[shop.docs.requirements!, 1]])
    expect(suggested(await treeOf(shop))).toEqual([[shop.docs.requirements!, 1], [shop.docs.hidden!, 2]].sort())
    expect(traces(s, mine.text)).toEqual([])
    const found = await call(s.P.sue, 'specs.contents.search', { ...shop, q: 'parcel' })
    expect(good<TreeSearch>(found).documents.map((d) => d.id).sort()).toEqual([s.shipping.docs.requirements!, s.both.docs.requirements!].sort())
    expect(traces(s, found.text)).toEqual([])
  })
})

describe('the search', () => {
  test('all of the words, in the name or in the text, whatever their case and accents', async () => {
    const shop = await aShop()
    const { requirements, design } = shop.docs as Record<string, string>
    const parts = async (q: string) => (await find(shop, q)).documents.map((d) => [d.id === requirements ? 'requirements' : d.id === design ? 'design' : '?', d.parts] as const)
    expect(await parts('old baskets')).toEqual([['requirements', ['REQ-SAV-002']]])
    expect(await parts('  OLD   bäskets ')).toEqual([['requirements', ['REQ-SAV-002']]])
    expect(await parts('reminder')).toEqual([['requirements', ['REQ-SAV-002']]])
    expect(await parts('REQ-SAV-001')).toEqual([['requirements', ['REQ-SAV-001']]])
    expect((await parts('basket')).sort()).toEqual([['design', ['#overview']], ['requirements', ['REQ-SAV-001', 'REQ-SAV-002']]])
    expect(await parts('60 days')).toEqual([['design', ['#how-long-it-stays']]])
    expect(await parts('basket zebra')).toEqual([])
    // nothing to look for in it
    expect(await parts('***')).toEqual([])
    expect(await parts('%_')).toEqual([])
  })

  test('no words, too many or control characters: 400', async () => {
    const shop = await aShop()
    for (const q of ['', '   ', 'x'.repeat(SPEC_TREE_LIMITS.searchChars + 1), 'a\u0000b']) expect([q.length, (await call(s.P.whole, 'specs.contents.search', { ...shop, q })).status]).toEqual([q.length, 400])
    expect((await call(s.P.whole, 'specs.contents.search', shop)).status).toBe(400)
    expect((await find(shop, 'x'.repeat(SPEC_TREE_LIMITS.searchChars))).documents).toEqual([])
  })
})

describe('many', () => {
  /** `specs` specs of eight requirements in `folders` folders, and something open on each tenth. */
  async function aLarge(folders: number, specs: number): Promise<Shop> {
    const shop = await aShop()
    const text = (i: number) =>
      `# Requirements\n\n${Array.from({ length: 8 }, (_, r) => `### REQ-L${i}-00${r + 1}: Part ${r + 1} of ${i}\n\n**User Story:** As a customer, I want part ${r + 1}, so that I can go on.\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks THE SYSTEM SHALL answer within ${r + 1} seconds.\n2. WHEN nobody asks THE SYSTEM SHALL wait.\n`).join('\n')}`
    const rows = Array.from({ length: specs }, (_, i) => ({ i, id: id(), doc: id(), thread: id(), text: text(i), sha: sha(text(i)) }))
    const o = s.w.t.admin
    await o`insert into spec_folders (id, org_id, project_id, parent_id, position, name) select gen_random_uuid(), ${s.A}, ${shop.projectId}, null, 'a' || lpad(n::text, 5, '0') || '5', 'Folder ' || n from generate_series(1, ${folders}::int) n`
    await o`insert into specs (id, org_id, project_id, slug, title, type, workflow) select r.id, ${s.A}, ${shop.projectId}, 'large-' || r.i, 'Large ' || r.i, 'feature', '{"version": 1, "flow": "requirements-first", "approvals": {}}'::jsonb
      from jsonb_to_recordset((${{ v: rows.map(({ i, id }) => ({ i, id })) }}::jsonb) -> 'v') as r(i int, id uuid)`
    for (let at = 0; at < rows.length; at += 200)
      await o`insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes) select r.doc, ${s.A}, ${shop.projectId}, r.id, 'requirements', 'Large ' || r.i, r.text, r.sha, octet_length(r.text)
        from jsonb_to_recordset((${{ v: rows.slice(at, at + 200) }}::jsonb) -> 'v') as r(i int, id uuid, doc uuid, text text, sha text)`
    await o`insert into spec_folder_items (id, org_id, project_id, folder_id, spec_id, position)
      select gen_random_uuid(), ${s.A}, ${shop.projectId}, f.id, x.id, 'b' || lpad(x.n::text, 5, '0') || '5'
      from (select id, row_number() over (order by position) as n from spec_folders where project_id = ${shop.projectId}) f
      join (select id, row_number() over (order by id) as n from specs where project_id = ${shop.projectId} and title like 'Large%') x on x.n % ${folders}::int = f.n - 1`
    await o`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, kind) select r.thread, ${s.A}, ${shop.projectId}, r.doc, jsonb_build_object('type', 'range', 'start', '{}'::jsonb, 'end', '{}'::jsonb, 'quote', jsonb_build_object('exact', 'answer within 3 seconds', 'prefix', '', 'suffix', '')), 'unclear'
      from jsonb_to_recordset((${{ v: rows.map(({ i, doc, thread }) => ({ i, doc, thread })) }}::jsonb) -> 'v') as r(i int, doc uuid, thread uuid) where r.i % 10 = 0`
    for (const table of ['spec_documents', 'specs', 'spec_folders', 'spec_folder_items', 'spec_comment_threads']) await o.unsafe(`analyze ${table}`)
    return shop
  }

  test('three questions to the database, whatever the size, and one more for the texts that were not read before', async () => {
    const own = () => asked.filter((name) => name.startsWith('specs.tree.') || name.startsWith('specs.suggestions.'))
    const small = await aShop()
    const large = await aLarge(20, 300)
    for (const shop of [small, large]) {
      outlines.forget()
      for (const round of ['cold', 'warm']) {
        asked.length = 0
        await treeOf(shop, s.P.whole, counting)
        expect([round, own()]).toEqual([round, ['specs.tree.read', ...(round === 'cold' ? ['specs.tree.texts'] : []), 'specs.tree.flags', 'specs.suggestions.pending_by_document']])
      }
      // and the texts need not come along another time
      const { rows } = await s.w.t.db.withOrg(s.A, async (tx) => ({ rows: await treeRows(tx, shop.projectId) }), { userId: s.P.whole.userId })
      expect(rows.documents.filter((d) => d.markdown !== null)).toEqual([])
      asked.length = 0
      good(await call(s.P.whole, 'specs.contents.search', { ...shop, q: 'answer' }, counting))
      expect(own()).toEqual(['specs.tree.read'])
    }
  })

  test('the numbers of 20 documents with anything open on them are what the lists of each document hold', async () => {
    const shop = await aLarge(5, 20)
    const documents = (await treeOf(shop)).specs.filter((x) => x.title.startsWith('Large')).map((x) => x.documents[0]!)
    const seed = Math.floor(Math.random() * 2 ** 31)
    let state = seed
    // a small generator whose run can be repeated from the seed that a failure names
    const under = (n: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
      return Math.floor((state / 0x80000000) * n)
    }
    for (const document of documents)
      for (let left = under(7); left > 0; left--) {
        const part = document.parts[under(8)]!
        const other = documents[under(documents.length)]!
        const whose = [s.P.whole, s.P.lead, null][under(3)]!
        const what = under(6)
        if (what === 0) await flags.comment(shop, document.id, { on: `Part ${under(8) + 1} of`, kind: ['unclear', 'missing', 'contradicts'][under(3)]! })
        else if (what === 1) await flags.comment(shop, document.id, { kind: null })
        else if (what === 2) await flags.settle(await flags.comment(shop, document.id))
        else if (what === 3) await flags.point(shop, { documentId: document.id, anchor: part.id }, whose)
        else if (what === 4) await flags.point(shop, { documentId: document.id }, whose)
        else {
          const difference = await flags.difference(shop, [['requirement', document.id, part.id], ['requirement', other.id, other.parts[under(8)]!.id]], whose)
          if (under(2) === 0) await s.w.t.admin`update drift_difference_places set thread_id = ${await flags.comment(shop, document.id, { kind: 'differs' })} where difference_id = ${difference} and position = 1`
        }
      }

    const list = async (path: string) => good<{ items: Array<{ id: string; kind?: string | null }>; nextCursor?: string | null }>(await s.w.call(s.P.whole, 'GET', `/api/v1/orgs/${s.A}${path}`)).items
    const tree = await treeOf(shop)
    const [shown, held]: [string[], string[]] = [[], []]
    for (const { id: documentId } of documents) {
      const [threads, differences, points, mineOfDifferences, mineOfPoints] = await Promise.all([
        list(`/documents/${documentId}/comment-threads`),
        ...['differences?', 'open-points?', 'differences?mine=true&', 'open-points?owner=me&'].map((path) => list(`/spec-projects/${shop.projectId}/${path}documentId=${documentId}`)),
      ])
      // the comment that marks a difference is not one more: it carries the difference's kind
      const comments = threads!.filter((x) => x.kind !== null && x.kind !== 'differs')
      const flagged = documentOf(tree, documentId)!.openFlags
      shown.push(`${flagged.open} (${flagged.mine})`)
      held.push(`${comments.length + differences!.length + points!.length} (${mineOfDifferences!.length + mineOfPoints!.length})`)
    }
    expect(shown, `seed ${seed}`).toEqual(held)
    expect(new Set(shown).size).toBeGreaterThan(3)
  })

  test('300 folders, 1,000 documents and 8,000 requirements answer in time, with every number where it belongs', async () => {
    const shop = await aLarge(300, 1000)
    outlines.forget()
    const took = async (run: () => Promise<unknown>) => {
      const from = performance.now()
      await run()
      return performance.now() - from
    }
    const cold = await took(() => treeOf(shop))
    const warm: number[] = []
    for (let i = 0; i < 5; i++) warm.push(await took(() => treeOf(shop)))
    const search = await took(() => find(shop, 'within 3 seconds'))
    const tree = await treeOf(shop)
    const size = JSON.stringify(tree).length
    console.log(`[tree] 1,000 documents: cold ${Math.round(cold)} ms, warm ${warm.map((n) => Math.round(n)).join(', ')} ms, search ${Math.round(search)} ms, ${Math.round(size / 1000)} kB`)
    const large = tree.specs.filter((x) => x.title.startsWith('Large'))
    expect([tree.tree.folders.length, large.length, large.reduce((n, x) => n + x.documents[0]!.parts.length, 0)]).toEqual([300, 1000, 8000])
    const flagged = large.filter((x) => x.openFlags.open > 0)
    expect(flagged).toHaveLength(100)
    expect(flagged.every((x) => x.documents[0]!.openFlags.open === 1 && x.documents[0]!.parts.filter((p) => p.openFlags).map((p) => p.number).join() === '003')).toBe(true)
    const found = await find(shop, 'within 3 seconds')
    expect([found.documents.length, found.more]).toEqual([SPEC_TREE_LIMITS.found, 800])
    expect(warm.toSorted((a, b) => a - b)[2]!).toBeLessThan(1500)
  })

  test('texts that do not fit in one answer are read in parts; what was thrown out is read again', async () => {
    const shop = await aShop()
    const long = (n: number) => `# Long ${n}\n\n${Array.from({ length: 40 }, (_, i) => `## Chapter ${n}.${i}\n\n${'words of the shop '.repeat(700)}\n`).join('\n')}`
    const ids = await inOrg(async (tx) => {
      const made: string[] = []
      for (let i = 0; i < 60; i++) made.push((await createProjectDoc(tx, s.sctx, by(s.P.lead), shop.projectId, { kind: 'steering', name: `long-${i}`, title: `Long ${i}` })).id)
      return made
    })
    for (const [i, documentId] of ids.entries()) await write(documentId, long(i))
    outlines.forget()
    asked.length = 0
    const tree = await treeOf(shop, s.P.whole, counting)
    expect(ids.map((x) => documentOf(tree, x)!.parts.length)).toEqual(ids.map(() => 40))
    expect(asked.filter((name) => name === 'specs.tree.texts').length).toBeGreaterThan(0)
    expect(ids.map((x, i) => documentOf(tree, x)!.parts[3]!.title === `Chapter ${i}.3`)).toEqual(ids.map(() => true))
  })
})
