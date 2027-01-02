/**
 * DOC-4 through HTTP on PostgreSQL: mentions inside documents. What `@` writes (a link to a work item, knowledge file,
 * feedback item or theme in the web app, or to another document's heading) is stored with the document's links after
 * each new revision; the chips read what each names now; "Mentioned in" lists the documents that mention an item; the
 * picker offers the project's documents and items. Rights: a Viewer reads them all; another organisation gets 404.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix of these routes is in api.integration.ts (its MATRIX), the isolation in test/isolation.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { BacklinkList, DocumentMentionList, FEEDBACK_KEY_PATTERN, MentionTargetList, SPEC_PROJECT_KEY_PATTERN, Slug, THEME_KEY_PATTERN, type DocumentMention } from '@nexgile/platform-client'
import { MENTION_PATTERNS } from '@nexgile/spec-editor/mentions'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createLogger } from '../../../observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { itemMentionsOfLinks } from '../mentions.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let slugA = ''
let sctx: SpecsContext
let stopLinks: () => void
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
const HOST = 'https://app.example.test'

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ment')
  A = c.orgA.id
  B = c.orgB.id
  slugA = c.orgA.slug
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`ment-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  stopLinks = startDesignDocs({ db: w.t.db, logger: quiet })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

let n = 0

interface Made {
  projectId: string
  key: string
  requirementsId: string
  designId: string
  steeringId: string
}

/** A private project of A (editor and viewer members) with a spec `checkout` and a steering document `rules`. */
async function aProject(): Promise<Made> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const key = `MN${++n}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Mentions', key, description: 'DOC-4', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      const { documents } = await createSpec(tx, sctx, owner, project.id, { name: 'Checkout', type: 'feature', flow: 'requirements-first' })
      const { createProjectDoc } = await import('../../project-docs.ts')
      const steering = await createProjectDoc(tx, sctx, owner, project.id, { kind: 'steering', name: 'rules', title: 'House rules' })
      return {
        projectId: project.id,
        key,
        requirementsId: documents.find((d) => d.kind === 'requirements')!.id,
        designId: documents.find((d) => d.kind === 'design')!.id,
        steeringId: steering.id,
      }
    },
    { userId: P.owner.userId },
  )
}

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (links, mentions). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, quiet)
}

async function workItem(m: Made, title: string): Promise<string> {
  const out = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/work-items`, { title })
  expect(out.status).toBe(201)
  return (out.body as { key: string }).key
}

async function theme(m: Made, title: string): Promise<string> {
  const out = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/themes`, { title })
  expect(out.status).toBe(201)
  return (out.body as { theme: { key: string } }).theme.key
}

async function feedback(m: Made, title: string): Promise<string> {
  const out = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/feedback`, { title, body: 'Saved cards please' })
  expect(out.status).toBe(201)
  return (out.body as { item: { key: string } }).item.key
}

/** A knowledge file of the project (`projectId`), or of the organisation (null), as SAG-02 stores one. */
async function knowledgeFile(projectId: string | null, name: string, status = 'ready'): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${id}, ${A}, ${projectId}, ${name}, 'note', ${status}, ${P.owner.userId})`
  return id
}

const itemHref = (m: Made, path: string, slug = slugA) => `${HOST}/o/${slug}/specs/${m.key}/${path}`

const mentions = async (documentId: string, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${org()}/documents/${documentId}/mentions`)
  expect(out.status).toBe(200)
  expect(DocumentMentionList.safeParse(out.body).success).toBe(true)
  return (out.body as DocumentMentionList).items
}

const mentionedIn = async (m: Made, kind: string, ref: string, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${org()}/spec-projects/${m.projectId}/mentions?kind=${kind}&ref=${encodeURIComponent(ref)}`)
  expect(out.status).toBe(200)
  expect(BacklinkList.safeParse(out.body).success).toBe(true)
  return (out.body as BacklinkList).items
}

const stored = (documentId: string) =>
  w.t.admin`select target_kind as kind, target_ref as ref, href, position from spec_document_mentions where document_id = ${documentId} order by position` as Promise<
    Array<{ kind: string; ref: string; href: string; position: number }>
  >

describe('item mentions are stored with the links', () => {
  test('@NEX-41 in a requirements document: stored, a chip with its title and status, and Mentioned in on the item', async () => {
    const m = await aProject()
    const key = await workItem(m, 'Store the card token')
    const href = itemHref(m, `items/${key}`)
    await write(m.requirementsId, `# Requirements\n\nBlocked by [${key}](${href}).\n`)

    expect(await stored(m.requirementsId)).toEqual([{ kind: 'work_item', ref: key, href, position: 0 }])
    const chips = await mentions(m.requirementsId)
    expect(chips).toEqual([
      { href, target: 'work_item', ref: key, documentId: null, documentKind: null, documentName: null, specSlug: null, heading: null, title: 'Store the card token', status: 'backlog', found: true },
    ])
    // the status the chip shows is the item's now
    const patched = await w.call(P.editor, 'PATCH', `${org()}/work-items/${key}`, { version: 1, status: 'in_progress' })
    expect(patched.status).toBe(200)
    expect((await mentions(m.requirementsId))[0]!.status).toBe('in_progress')

    const where = await mentionedIn(m, 'work_item', key)
    expect(where.map((d) => [d.documentId, d.kind, d.specSlug, d.links[0]!.href])).toEqual([[m.requirementsId, 'requirements', 'checkout', href]])
  })

  test('feedback items, themes and knowledge files (the project’s and the organisation’s), each item once, in order', async () => {
    const m = await aProject()
    const fb = await feedback(m, 'Saved cards')
    const thm = await theme(m, 'Faster checkout')
    const file = await knowledgeFile(m.projectId, 'interviews.md')
    const orgFile = await knowledgeFile(null, 'brand.md', 'processing')
    const md = [
      `[${thm}](${itemHref(m, `feedback/themes/${thm}`)}) and [${fb}](${itemHref(m, `feedback/${fb}`)})`,
      `[interviews.md](${itemHref(m, `knowledge?file=${file}`)}), [brand.md](${itemHref(m, `knowledge?file=${orgFile}`)})`,
      // the same theme again through another host: once
      `again [${thm}](http://localhost:5180/o/${slugA}/specs/${m.key}/feedback/themes/${thm})`,
    ].join('\n\n')
    await write(m.steeringId, `${md}\n`)
    expect((await stored(m.steeringId)).map((r) => [r.kind, r.ref])).toEqual([
      ['theme', thm],
      ['feedback', fb],
      ['knowledge', file],
      ['knowledge', orgFile],
    ])
    const chips = await mentions(m.steeringId)
    expect(chips.map((c) => [c.target, c.title, c.status, c.found])).toEqual([
      ['theme', 'Faster checkout', 'open', true],
      ['feedback', 'Saved cards', 'new', true],
      ['knowledge', 'interviews.md', 'ready', true],
      ['knowledge', 'brand.md', 'processing', true],
    ])
    expect((await mentionedIn(m, 'theme', thm)).map((d) => d.documentId)).toEqual([m.steeringId])
    expect((await mentionedIn(m, 'feedback', fb)).map((d) => d.documentId)).toEqual([m.steeringId])
    expect((await mentionedIn(m, 'knowledge', orgFile)).map((d) => d.documentId)).toEqual([m.steeringId])
  })

  test("another organisation's or project's item is an outside link, not a mention; a gone item is a chip marked not found", async () => {
    const m = await aProject()
    const other = await aProject()
    const key = await workItem(other, 'Elsewhere')
    const mine = await workItem(m, 'Mine')
    await write(
      m.requirementsId,
      [
        `[${key}](${itemHref(other, `items/${key}`)})`,
        `[${mine}](${itemHref(m, `items/${mine}`, c.orgB.slug)})`,
        `[${m.key}-999](${itemHref(m, `items/${m.key}-999`)})`,
        `[gone](${itemHref(m, `knowledge?file=${await knowledgeFile(m.projectId, 'gone.md', 'deleted')}`)})`,
      ].join('\n\n') + '\n',
    )
    const rows = await stored(m.requirementsId)
    expect(rows.map((r) => r.ref)).toEqual([`${m.key}-999`, rows[1]!.ref])
    const chips = await mentions(m.requirementsId)
    expect(chips.map((x) => [x.target, x.title, x.found])).toEqual([
      ['work_item', null, false],
      ['knowledge', null, false],
    ])
    // the outside links are still SPC-09's links
    const links = await w.call(P.viewer, 'GET', `${org()}/documents/${m.requirementsId}/links`)
    expect((links.body as { items: Array<{ kind: string }> }).items.filter((l) => l.kind === 'external')).toHaveLength(4)
    expect(await mentionedIn(other, 'work_item', key)).toEqual([])
  })

  test('removing the mention removes it from Mentioned in; deleting the document too', async () => {
    const m = await aProject()
    const key = await workItem(m, 'Retry payments')
    const href = itemHref(m, `items/${key}`)
    await write(m.designId, `See [${key}](${href}).\n`)
    await write(m.steeringId, `Also [${key}](${href}).\n`)
    expect((await mentionedIn(m, 'work_item', key)).map((d) => d.documentId)).toEqual([m.steeringId, m.designId])
    await write(m.designId, 'No more mentions.\n')
    expect(await stored(m.designId)).toEqual([])
    expect((await mentionedIn(m, 'work_item', key)).map((d) => d.documentId)).toEqual([m.steeringId])
    const deleted = await w.call(P.owner, 'DELETE', `${org()}/documents/${m.steeringId}`)
    expect(deleted.status).toBe(204)
    expect(await mentionedIn(m, 'work_item', key)).toEqual([])
  })
})

describe('document and heading mentions', () => {
  test("a document of a spec is said with its spec's title now, also after the spec was renamed; one of the project has none", async () => {
    const m = await aProject()
    await write(m.designId, '# Design\n\n## Storage\n\nA table.\n')
    await write(m.requirementsId, '# Requirements\n\nSee [Checkout: Design](design.md), [Storage](design.md#storage) and [House rules](../../steering/rules.md).\n')
    const titles = async () => (await mentions(m.requirementsId)).map((x) => [x.title, x.specTitle, x.found])
    expect(await titles()).toEqual([
      ['Design', 'Checkout', true],
      ['Design', 'Checkout', true],
      ['House rules', undefined, true],
    ])
    await w.t.db.withOrg(A, (tx) => tx.sql`update specs set title = 'Pay at the end' where org_id = ${A} and project_id = ${m.projectId}`, { userId: P.owner.userId })
    expect((await titles()).map(([, specTitle]) => specTitle)).toEqual(['Pay at the end', 'Pay at the end', undefined])
    // a deleted document is said to be gone, and nothing else of it; once it is there again, it is as before
    const deleted = (at: Date | null) => w.t.db.withOrg(A, (tx) => tx.sql`update spec_documents set deleted_at = ${at} where org_id = ${A} and id = ${m.steeringId}`, { userId: P.owner.userId })
    await deleted(new Date())
    expect((await mentions(m.requirementsId)).filter((x) => !x.found)).toEqual([
      { href: '../../steering/rules.md', target: 'document', ref: null, documentId: null, documentKind: null, documentName: null, specSlug: null, heading: null, title: null, status: null, found: false },
    ])
    await deleted(null)
    expect((await titles())[2]).toEqual(['House rules', undefined, true])
  })

  test('a page that was deleted with its spec is said to be gone in the text of another one', async () => {
    const m = await aProject()
    const other = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' as const }, m.projectId, { name: 'Refunds', type: 'feature', flow: 'requirements-first' }), { userId: P.owner.userId })
    await write(m.requirementsId, '# Requirements\n\nSee [Refunds: Requirements](../refunds/requirements.md) and [its start](../refunds/requirements.md#introduction).\n')
    const said = async () => (await mentions(m.requirementsId)).map((x) => [x.href, x.documentId, x.title, x.specTitle, x.found])
    const there = await said()
    expect(there[0]).toEqual(['../refunds/requirements.md', other.documents.find((d) => d.kind === 'requirements')!.id, 'Requirements', 'Refunds', true])
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${other.spec.id}`)).status).toBe(204)
    expect(await said()).toEqual([
      ['../refunds/requirements.md', null, null, undefined, false],
      ['../refunds/requirements.md#introduction', null, null, undefined, false],
    ])
    expect((await w.call(P.owner, 'POST', `${org()}/specs/${other.spec.id}/restore`, {})).status).toBe(200)
    expect(await said()).toEqual(there)
  })

  test('a heading link is found by its slug; renaming the heading breaks it and keeps the backlink', async () => {
    const m = await aProject()
    await write(m.steeringId, '# House rules\n\n## Session timeout\n\nAfter 15 minutes.\n')
    // the spec's requirements file is .nexgile/specs/checkout/requirements.md; the steering file .nexgile/steering/rules.md
    const href = '../../steering/rules.md#session-timeout'
    await write(m.requirementsId, `# Requirements\n\nSee [Session timeout](${href}) and [House rules](../../steering/rules.md).\n`)
    const chip = (items: DocumentMention[]) => items.filter((x) => x.target === 'document').map((x) => [x.href, x.documentId, x.documentKind, x.documentName, x.title, x.heading, x.found])
    expect(chip(await mentions(m.requirementsId))).toEqual([
      [href, m.steeringId, 'steering', 'rules', 'House rules', 'session-timeout', true],
      ['../../steering/rules.md', m.steeringId, 'steering', 'rules', 'House rules', null, true],
    ])
    await write(m.steeringId, '# House rules\n\n## Idle timeout\n\nAfter 15 minutes.\n')
    expect(chip(await mentions(m.requirementsId))[0]![6]).toBe(false)
    const backlinks = await w.call(P.viewer, 'GET', `${org()}/documents/${m.steeringId}/backlinks`)
    expect((backlinks.body as BacklinkList).items.map((b) => [b.documentId, b.links.map((l) => l.href)])).toEqual([[m.requirementsId, [href, '../../steering/rules.md']]])
  })
})

describe('the picker', () => {
  test('offers documents, work items by key or title, knowledge files, feedback and themes of the project', async () => {
    const m = await aProject()
    const key = await workItem(m, 'Checkout button')
    await workItem(m, 'Unrelated')
    const fb = await feedback(m, 'Checkout is slow')
    const thm = await theme(m, 'Checkout speed')
    const file = await knowledgeFile(m.projectId, 'checkout-interviews.md')
    await knowledgeFile(m.projectId, 'deleted-checkout.md', 'deleted')
    const out = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=checkout`)
    expect(out.status).toBe(200)
    expect(MentionTargetList.safeParse(out.body).success).toBe(true)
    const items = (out.body as MentionTargetList).items
    const docs = items.filter((i) => i.kind === 'document')
    // a requirements-first feature spec: requirements, design and tasks
    expect(docs.map((d) => d.documentKind).sort()).toEqual(['design', 'requirements', 'tasks'])
    expect(docs.every((d) => d.specSlug === 'checkout' && d.path === `.nexgile/specs/checkout/${d.documentKind}.md`)).toBe(true)
    expect(items.filter((i) => i.kind !== 'document').map((i) => [i.kind, i.ref, i.title])).toEqual([
      ['work_item', key, 'Checkout button'],
      ['knowledge', file, 'checkout-interviews.md'],
      ['feedback', fb, 'Checkout is slow'],
      ['theme', thm, 'Checkout speed'],
    ])
    // a key, or its number, finds the work item; `kind` narrows to one kind; `%` is taken literally
    const byKey = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=${key}&kind=work_item`)
    expect((byKey.body as MentionTargetList).items.map((i) => i.ref)).toEqual([key])
    // a whole key finds its own kind, not the other things of that number; the bare number finds them all
    const refs = async (q: string) => ((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=${q}`)).body as MentionTargetList).items.map((i) => i.ref)
    expect([await refs(key), await refs(fb.toLowerCase()), await refs(thm)]).toEqual([[key], [fb], [thm]])
    expect((await refs(key.split('-')[1]!)).sort()).toEqual([fb, key, thm].sort())
    const percent = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=%25`)
    expect((percent.body as MentionTargetList).items).toEqual([])
    // the words of the name the picker shows, "<spec>: <document>", each of them and in any order; `%` stands for itself
    const found = async (q: string) => ((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=${encodeURIComponent(q)}`)).body as MentionTargetList).items.map((i) => i.documentKind ?? i.ref)
    expect([await found('checkout: Requirements'), await found('checkout  design'), await found('design checkout'), await found('checkout%design'), await found('checkout slow')]).toEqual([['requirements'], ['design'], ['design'], [], [fb]])
    const steering = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=house&kind=document`)
    expect((steering.body as MentionTargetList).items.map((i) => [i.documentId, i.path])).toEqual([[m.steeringId, '.nexgile/steering/rules.md']])
    // AGT-4.3: each item comes with its row's id, which Ask the agent's references name; a document has none
    const idOf = (rows: unknown) => (rows as Array<{ id: string }>)[0]?.id
    const itemRow = idOf(await w.t.admin`select id from work_items where project_id = ${m.projectId} and title = 'Checkout button'`)
    const fbRow = idOf(await w.t.admin`select id from feedback_items where project_id = ${m.projectId} and title = 'Checkout is slow'`)
    const thmRow = idOf(await w.t.admin`select id from feedback_themes where project_id = ${m.projectId} and title = 'Checkout speed'`)
    expect([itemRow, fbRow, thmRow].every(Boolean)).toBe(true)
    expect(items.map((i) => [i.kind, i.itemId ?? null])).toEqual([
      ...docs.map(() => ['document', null]),
      ['work_item', itemRow],
      ['knowledge', file],
      ['feedback', fbRow],
      ['theme', thmRow],
    ])
  })

  test('eight of each kind, and which kinds have more', async () => {
    const m = await aProject()
    const search = async (q: string) => MentionTargetList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=${encodeURIComponent(q)}`)).body)
    for (let i = 1; i <= 8; i++) {
      await workItem(m, `Refund step ${i}`)
      await knowledgeFile(m.projectId, `refund-${i}.md`)
    }
    const eight = await search('refund')
    expect([eight.items.length, eight.more]).toEqual([16, []])
    await workItem(m, 'Refund step 9')
    const nine = await search('refund')
    expect([nine.items.filter((i) => i.kind === 'work_item').length, nine.items.filter((i) => i.kind === 'knowledge').length, nine.more]).toEqual([8, 8, ['work_item']])
    // more of the name finds the one that was left out
    const one = await search('refund step 1')
    expect([one.items.map((i) => i.title), one.more]).toEqual([['Refund step 1'], []])
    // the skills of a new project are documents too: a letter that all of them hold finds more than eight
    expect((await search('e')).more).toContain('document')
  })

  test('a file of the organisation says so, beside one of the project with the same name; no other entry has the field', async () => {
    const m = await aProject()
    const targets = async (q: string) => MentionTargetList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=${encodeURIComponent(q)}`)).body).items
    await workItem(m, 'Checkout button')
    const own = await knowledgeFile(m.projectId, 'packing-rules.pdf')
    const orgs = await knowledgeFile(null, 'packing-rules.pdf')
    expect((await targets('packing-rules')).map((i) => [i.itemId, i.title, i.ofOrganisation])).toEqual([[own, 'packing-rules.pdf', undefined], [orgs, 'packing-rules.pdf', true]])
    expect((await targets('checkout')).map((i) => ['ofOrganisation' in i, i.kind]).filter(([, kind]) => kind !== 'document')).toEqual([[false, 'work_item']])
  })

  test('a title that starts with the query comes first, a project document\'s too; one that only holds it comes after', async () => {
    // main's CI, 19 December: a new project's built-in skills ("Review design") came before the spec's Design for
    // "Design", because a project document's spec title is null and null sorted first
    const m = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const { createProjectDoc } = await import('../../project-docs.ts')
    const made = await w.t.db.withOrg(
      A,
      async (tx) => ({
        inside: (await createProjectDoc(tx, sctx, owner, m.projectId, { kind: 'steering', name: 'a-design', title: 'A design' })).id,
        starts: (await createProjectDoc(tx, sctx, owner, m.projectId, { kind: 'steering', name: 'design-notes', title: 'Design notes' })).id,
      }),
      { userId: P.owner.userId },
    )
    for (const q of ['Design', 'design', 'DESIGN']) {
      const out = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=${q}&kind=document`)
      expect(out.status).toBe(200)
      const docs = (out.body as MentionTargetList).items
      expect(docs.length).toBeLessThanOrEqual(8)
      // the spec's Design first (its spec's title is the shortest), then the project document that starts with it
      expect(docs.slice(0, 2).map((d) => d.documentId)).toEqual([m.designId, made.starts])
      // every title that starts with the query before every one that only holds it
      const starts = docs.map((d) => /^design/i.test(d.title) || /^design/i.test(d.specTitle ?? ''))
      expect(starts).toEqual([...starts].sort((a, b) => Number(b) - Number(a)))
      expect(starts.indexOf(false)).toBeGreaterThan(1)
      // "A design" is the shortest that only holds it: the first of those
      expect(docs[starts.indexOf(false)]!.documentId).toBe(made.inside)
    }
  })

  test('a feature and a skill are offered with their file, and a link to it is a mention of the document', async () => {
    const m = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const { createProjectDoc } = await import('../../project-docs.ts')
    const made = await w.t.db.withOrg(
      A,
      async (tx) => ({
        feature: (await createProjectDoc(tx, sctx, owner, m.projectId, { kind: 'feature', name: 'late-visits', title: 'Late visits' })).id,
        skill: (await createProjectDoc(tx, sctx, owner, m.projectId, { kind: 'skill', name: 'late-words', title: 'Late words' })).id,
      }),
      { userId: P.owner.userId },
    )
    const out = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=late&kind=document`)
    const paths = new Map((out.body as MentionTargetList).items.map((d) => [d.documentId, d.path]))
    expect(paths.get(made.feature)).toBe('.nexgile/features/late-visits.md')
    expect(paths.get(made.skill)).toBe('.nexgile/skills/late-words/SKILL.md')
    await write(m.requirementsId, '# Checkout\n\nSee [Late visits](../../features/late-visits.md) and [Late words](../../skills/late-words/SKILL.md).\n')
    const chips = await mentions(m.requirementsId)
    expect(chips.map((x) => [x.documentId, x.found])).toEqual([[made.feature, true], [made.skill, true]])

    // QAL (#1865): both get another short name, and somebody writes on in the text: it still says the names of before
    const rename = (documentId: string, name: string) => w.call(P.owner, 'PATCH', `${org()}/documents/${documentId}`, { name })
    for (const [id, name] of [[made.feature, 'missed-visits'], [made.skill, 'words-for-late'], [made.feature, 'no-shows']] as const) expect((await rename(id, name)).status).toBe(200)
    const text = (more: string) => `# Checkout\n\nSee [Late visits](../../features/late-visits.md) and [Late words](../../skills/late-words/SKILL.md).\n\n${more}\n`
    await write(m.requirementsId, text('One more line.'))
    const after = await mentions(m.requirementsId)
    expect(after.map((x) => [x.documentId, x.found])).toEqual([[made.feature, true], [made.skill, true]])
    expect(after[0]).toMatchObject({ documentName: 'no-shows' })
    // another feature has the name now: what was written before stays with the first one, also beside a new link, and a link of today means the new one
    const newer = await w.t.db.withOrg(A, async (tx) => (await createProjectDoc(tx, sctx, owner, m.projectId, { kind: 'feature', name: 'late-visits', title: 'Visits after six' })).id, { userId: P.owner.userId })
    await write(m.requirementsId, text('More about it is in [the design](design.md).'))
    expect((await mentions(m.requirementsId)).map((x) => [x.documentId, x.found])).toEqual([[made.feature, true], [made.skill, true], [m.designId, true]])
    await write(m.designId, '# Design\n\nSee [Late visits](../../features/late-visits.md).\n')
    expect((await mentions(m.designId)).map((x) => [x.documentId, x.found])).toEqual([[newer, true]])
  })

  test('another organisation gets 404 on every mention route; a bad query is 400', async () => {
    const m = await aProject()
    for (const path of [`documents/${m.requirementsId}/mentions`, `spec-projects/${m.projectId}/mentions?kind=work_item&ref=X-1`, `spec-projects/${m.projectId}/mention-targets?q=a`]) {
      expect((await w.call(P.outsider, 'GET', `${org()}/${path}`)).status).toBe(404)
      expect((await w.call(P.outsider, 'GET', `${org(B)}/${path}`)).status).toBe(404)
    }
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mention-targets?q=`)).status).toBe(400)
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/mentions?kind=document&ref=x`)).status).toBe(400)
  })
})

describe('itemMentionsOfLinks', () => {
  test('only the project and organisation given; each item once; references are never mentions', () => {
    const found = [
      { href: `${HOST}/o/acme/specs/NEX/items/NEX-1`, referencePath: null },
      { href: `${HOST}/o/acme-old/specs/NEX/items/NEX-1`, referencePath: null },
      { href: `${HOST}/o/acme-old/specs/NEX/items/NEX-2`, referencePath: null },
      { href: `${HOST}/o/other/specs/NEX/items/NEX-3`, referencePath: null },
      { href: `${HOST}/o/acme/specs/OPS/items/OPS-4`, referencePath: null },
      { href: `#[[file:${HOST}/o/acme/specs/NEX/items/NEX-5]]`, referencePath: `${HOST}/o/acme/specs/NEX/items/NEX-5` },
    ]
    expect(itemMentionsOfLinks(found, new Set(['acme', 'acme-old']), 'NEX').map((x) => x.ref)).toEqual(['NEX-1', 'NEX-2'])
  })

  test("the editor package's patterns are the platform client's", () => {
    expect(MENTION_PATTERNS.projectKey.source).toBe(SPEC_PROJECT_KEY_PATTERN.source)
    expect(MENTION_PATTERNS.feedback.source).toBe(FEEDBACK_KEY_PATTERN.source)
    expect(MENTION_PATTERNS.theme.source).toBe(THEME_KEY_PATTERN.source)
    for (const slug of ['acme', 'acme-dev', 'a1b', 'x'.repeat(40), 'ab', '-acme', 'acme-', 'Acme', 'x'.repeat(41)]) expect(MENTION_PATTERNS.orgSlug.test(slug)).toBe(Slug.safeParse(slug).success)
  })
})
