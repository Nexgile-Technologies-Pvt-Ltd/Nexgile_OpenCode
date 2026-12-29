/**
 * EDT-6 on PostgreSQL: **Download as one file** (`GET …/spec-projects/:projectId/download/combined?module=…`) through
 * the API, with SPC-02's co-editing service for the documents' text and SPC-04's suggestions.
 *
 * - The Design page's file holds every live system design document in the page's order (overview, service, module,
 *   each by name) and none of a spec's; its contents link every document to its heading; headings move one level
 *   down. A deleted document is left out.
 * - A pending suggestion's text is not in the file; an accepted one is.
 * - The Specs page's files: most recently changed specs first, the filter's `specIds` kept, a deleted spec and one of
 *   another project left out; `requirements` holds the requirements and bugfix documents only.
 * - QAL-2: the requirements and the complete specification end with the project's features, where the rules of a system that others built stand.
 * - The Product page's file: the product documents, then the steering documents.
 * - Rights: a Viewer of the project and an organisation admin read it; an organisation member without a role on the
 *   private project, another organisation and an archived project get 404, a signed-out caller 401; a wrong module
 *   or more than 200 ids is 400. Every download is recorded without its text.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { HeadingAnchors, parseSpecMarkdown } from '@nexgile/spec-editor'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { addFolder } from '../../folders/service.ts'
import { moveFeature } from '../../feature-tree.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { archiveProject, createProject, createSpec, deleteSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createSuggestion, decideSuggestion, suggestionsEnv } from '../../suggestions.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const actor = () => ({ userId: P.owner.userId, source: 'person' as const })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cmb')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  // the documents' text is never in a log line
  expect([...(w?.lines ?? [])].join('\n')).not.toContain('The ledger keeps every entry')
  await w?.close()
}, 60_000)

let n = 0
/** A private project of A's owner, with A's viewer as a Viewer (A's editor has no role on it). */
async function newProject(): Promise<{ id: string; key: string }> {
  const i = ++n
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(), { name: `Ledger ${i}`, key: `CMB${i}`, description: 'EDT-6', visibility: 'private' })
      await putMember(tx, sctx, actor(), project.id, P.viewer.userId, 'viewer')
      return { id: project.id, key: project.key }
    },
    { userId: P.owner.userId },
  )
}

async function markdownOf(documentId: string): Promise<string> {
  const [row] = await w.t.admin`select markdown from spec_documents where id = ${documentId}`
  return (row as { markdown: string }).markdown
}

/** Waits until the document's stored Markdown passes `check` (the co-editing service writes it shortly after). */
async function until(documentId: string, check: (markdown: string) => boolean): Promise<string> {
  const end = Date.now() + 5000
  for (;;) {
    const markdown = await markdownOf(documentId)
    if (check(markdown)) return markdown
    if (Date.now() > end) throw new Error(`the document's Markdown did not change: ${JSON.stringify(markdown.slice(0, 200))}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/** Sets a document's text as a person's edit would, and waits for its Markdown. */
async function edit(documentId: string, text: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  await until(documentId, (m) => m === text)
}

async function designDoc(projectId: string, name: string, title: string, scope: 'overview' | 'service' | 'module', text: string): Promise<string> {
  const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), projectId, { kind: 'system_design', name, title, scope }), { userId: P.owner.userId })
  await edit(doc.id, text)
  return doc.id
}

async function newSpec(projectId: string, name: string, type: 'feature' | 'bugfix', markdown: Record<string, string>): Promise<{ id: string; docs: Record<string, string> }> {
  w.clock.now += 60_000
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const { spec, documents } = await createSpec(tx, sctx, actor(), projectId, { name, type, ...(type === 'feature' ? { flow: 'requirements-first' as const } : {}), markdown })
      return { id: spec.id, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])) }
    },
    { userId: P.owner.userId },
  )
}

const path = (projectId: string, query: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/download/combined?${query}`
const download = (who: Person | null, projectId: string, query: string, orgId = A) => w.call(who, 'GET', path(projectId, query, orgId))

/** The file's headings, as `#` lines. */
const headingsOf = (markdown: string) => markdown.split('\n').filter((line) => /^#{1,6} /.test(line))

/** Every link of the contents reaches a heading of the file (the anchors a Markdown reader gives them). */
function expectWorkingContents(markdown: string): string[] {
  const anchors = new HeadingAnchors()
  const { doc } = parseSpecMarkdown(markdown, 'design')
  const targets = new Set<string>()
  for (const block of doc.content ?? []) if (block.type === 'heading') targets.add(anchors.next((block.content ?? []).map((t) => t.text ?? '').join('')))
  const links = [...markdown.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]!)
  expect(links.length).toBeGreaterThan(0)
  for (const link of links) expect({ link, found: targets.has(link) }).toEqual({ link, found: true })
  expect(new Set(links).size).toBe(links.length)
  return links
}

async function lastAudit(userId: string): Promise<{ details: unknown; target_id: string; target_type: string } | undefined> {
  const rows = await w.t.admin`select details, target_id, target_type from audit_events where org_id = ${A} and action = 'specs.repo.combined_downloaded' and actor_id = ${userId} order by occurred_at desc, id desc limit 1`
  return rows[0] as never
}

describe('the Design page', () => {
  test('every live system design document in the page order with a working contents; a spec and a deleted document left out (AC1)', async () => {
    const project = await newProject()
    // made in another order than the page's
    await designDoc(project.id, 'payments', 'Payments service', 'service', '# Payments service\n\n## API\n\nThe ledger keeps every entry.\n')
    await designDoc(project.id, 'architecture', 'Architecture', 'overview', '# Architecture\n\n## Overview\n\nThree services.\n\n## API\n\nREST only.\n')
    await designDoc(project.id, 'emoji', 'Ünïcödé 🚀 module', 'module', 'No title of its own: über 🚀 text.\n')
    const gone = await designDoc(project.id, 'old', 'Old design', 'module', '# Old design\n\nRemoved.\n')
    await w.t.db.withOrg(A, (tx) => deleteProjectDoc(tx, sctx, actor(), gone), { userId: P.owner.userId })
    await newSpec(project.id, 'Checkout', 'feature', { design: '# Design Document\n\nA spec design.\n' })

    const res = await download(P.viewer, project.id, 'module=design')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toStartWith('text/markdown')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${project.key.toLowerCase()}-design.md"; filename*=UTF-8''${project.key.toLowerCase()}-design.md`)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const file = res.text
    const date = new Date(w.clock.now).toISOString().slice(0, 10)
    expect(headingsOf(file)).toEqual([`# Ledger ${n}: System design`, '## Contents', '## Architecture', '### Overview', '### API', '## Payments service', '### API', '## Ünïcödé 🚀 module'])
    expect(file).toContain(`_Downloaded on ${date}: 3 documents._`)
    expect(file).toContain('The ledger keeps every entry.')
    expect(file).toContain('No title of its own: über 🚀 text.')
    expect(file).not.toContain('Removed.')
    expect(file).not.toContain('A spec design.')
    // the contents name each document once, in order, and every link reaches its heading
    expect(expectWorkingContents(file)).toEqual(['architecture', 'payments-service', 'ünïcödé--module'])
    expect(await lastAudit(P.viewer.userId)).toEqual({ details: { module: 'design', documents: 3, bytes: Buffer.byteLength(file) }, target_id: project.id, target_type: 'spec_project' })
  })

  test('pending suggestions are not in the file; an accepted one is (AC2)', async () => {
    const project = await newProject()
    const id = await designDoc(project.id, 'ledger', 'Ledger', 'overview', '# Ledger\n\nEntries are kept for seven years. Refunds go back to the card.\n')
    const env = suggestionsEnv(w.deps)
    const who = { userId: P.owner.userId, source: 'person' as const }
    const pendingInsert = await createSuggestion(env, who, A, id, { kind: 'insert', anchor: { quote: { exact: 'seven years' } }, text: ' (PENDING-INSERT)' })
    const pendingReplace = await createSuggestion(env, who, A, id, { kind: 'replace', anchor: { quote: { exact: 'Refunds' } }, text: 'PENDING-REPLACE' })
    const accepted = await createSuggestion(env, who, A, id, { kind: 'insert', anchor: { quote: { exact: 'the card' } }, text: ' within five days' })
    await decideSuggestion(env, who, A, accepted.id, 'accept')
    await until(id, (m) => m.includes('within five days'))

    const res = await download(P.viewer, project.id, 'module=design')
    expect(res.status).toBe(200)
    expect(res.text).toContain('Entries are kept for seven years. Refunds go back to the card within five days.')
    expect(res.text).not.toContain('PENDING')
    const pending = (await w.t.admin`select id from spec_suggestions where document_id = ${id} and status = 'pending' order by id`) as Array<{ id: string }>
    expect(pending.map((r) => r.id).sort()).toEqual([pendingInsert.id, pendingReplace.id].sort())
  })

  test('a picture and a link to another document have a whole address, so that they lead somewhere from a file on a disk', async () => {
    const project = await newProject()
    const picture = `/api/v1/orgs/${A}/attachments/${Bun.randomUUIDv7()}`
    const id = await designDoc(project.id, 'ledger', 'Ledger', 'overview', `# Ledger\n\n![The plan](${picture})\n\nSee [Payments](payments.md) and [the guide](https://guide.example.test/a).\n`)
    const other = await designDoc(project.id, 'payments', 'Payments', 'service', '# Payments\n\nCards.\n')
    await w.t.admin`
      insert into spec_document_links (id, org_id, project_id, document_id, kind, href, target_path, target_document_id, position)
      values (${Bun.randomUUIDv7()}, ${A}, ${project.id}, ${id}, 'document', 'payments.md', 'payments.md', ${other}, 0) on conflict do nothing`
    const res = await download(P.viewer, project.id, 'module=design')
    expect(res.status).toBe(200)
    const base = w.deps.config.publicUrl
    expect(res.text).toContain(`![The plan](${base}${picture})`)
    expect(res.text).toContain(`[Payments](${base}/o/`)
    expect(res.text).toContain('[the guide](https://guide.example.test/a)')
    expect(res.text).not.toMatch(/\]\((?:\/|payments\.md)/)
  })

  test('a project without design documents: the title and its line only', async () => {
    const project = await newProject()
    const res = await download(P.owner, project.id, 'module=design')
    expect([res.status, headingsOf(res.text)]).toEqual([200, [`# Ledger ${n}: System design`]])
    expect(res.text).toContain(': 0 documents._')
  })
})

describe('the Specs page', () => {
  test("most recently changed first, a filter's specIds kept, deleted specs and another project's left out; requirements only", async () => {
    const project = await newProject()
    const other = await newProject()
    const first = await newSpec(project.id, 'Sign in', 'feature', { requirements: '# Requirements Document\n\n## Introduction\n\nMembers sign in.\n', design: '# Design Document\n\nA form.\n', tasks: '# Implementation Plan\n\n- [ ] 1. Build the form\n' })
    const bug = await newSpec(project.id, 'Crash on save', 'bugfix', { bugfix: '# Bugfix Requirements Document\n\n## Introduction\n\nSaving crashes.\n', design: '# Fix Design\n\nGuard the save.\n', tasks: '# Implementation Plan\n\n- [ ] 1. Add the guard\n' })
    const removed = await newSpec(project.id, 'Removed spec', 'feature', { requirements: '# Requirements Document\n\nREMOVED-SPEC\n' })
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, actor(), removed.id), { userId: P.owner.userId })
    const elsewhere = await newSpec(other.id, 'Elsewhere', 'feature', { requirements: '# Requirements Document\n\nOTHER-PROJECT\n' })

    const all = await download(P.viewer, project.id, 'module=specs')
    expect(all.status).toBe(200)
    expect(all.headers.get('content-disposition')).toBe(`attachment; filename="${project.key.toLowerCase()}-specs.md"; filename*=UTF-8''${project.key.toLowerCase()}-specs.md`)
    expect(headingsOf(all.text)).toEqual([
      `# Ledger ${n - 1}: Specs`,
      '## Contents',
      '## Crash on save',
      '### Bugfix Requirements Document',
      '#### Introduction',
      '### Fix Design',
      '### Implementation Plan',
      '## Sign in',
      '### Requirements Document',
      '#### Introduction',
      '### Design Document',
      '### Implementation Plan',
    ])
    expect(all.text).toContain(': 6 documents._')
    expect(all.text).toContain('- [ ] 1. Build the form')
    expect(all.text).not.toContain('REMOVED-SPEC')
    expect(all.text).not.toContain('OTHER-PROJECT')
    expect(expectWorkingContents(all.text)).toEqual(['crash-on-save', 'bugfix-requirements-document', 'fix-design', 'implementation-plan', 'sign-in', 'requirements-document', 'design-document', 'implementation-plan-1'])

    const requirements = await download(P.viewer, project.id, 'module=requirements')
    expect(headingsOf(requirements.text)).toEqual([`# Ledger ${n - 1}: Requirements`, '## Contents', '## Crash on save', '### Bugfix Requirements Document', '#### Introduction', '## Sign in', '### Requirements Document', '#### Introduction'])
    expect(requirements.text).not.toContain('A form.')
    expect(requirements.text).not.toContain('Guard the save.')
    expect(requirements.headers.get('content-disposition')).toBe(`attachment; filename="${project.key.toLowerCase()}-requirements.md"; filename*=UTF-8''${project.key.toLowerCase()}-requirements.md`)

    // the filter's ids, repeated or comma separated; a deleted spec, another project's and an unknown id are left out
    const filtered = await download(P.viewer, project.id, `module=requirements&specIds=${first.id},${removed.id}&specIds=${elsewhere.id}&specIds=${crypto.randomUUID()}`)
    expect(filtered.status).toBe(200)
    expect(headingsOf(filtered.text)).toEqual([`# Ledger ${n - 1}: Requirements`, '## Contents', '## Sign in', '### Requirements Document', '#### Introduction'])
    expect(filtered.text).not.toContain('OTHER-PROJECT')
    expect(await lastAudit(P.viewer.userId)).toMatchObject({ details: { module: 'requirements', documents: 1 } })
    // only the bug: its bugfix document is its requirements
    const onlyBug = await download(P.viewer, project.id, `module=requirements&specIds=${bug.id}`)
    expect(headingsOf(onlyBug.text)).toEqual([`# Ledger ${n - 1}: Requirements`, '## Contents', '## Crash on save', '### Bugfix Requirements Document', '#### Introduction'])
  })
})

describe('DOC-7: a project with folders', () => {
  const addTo = (projectId: string, name: string, parentId: string | null, description: string | null, entries: Array<{ kind: 'spec' | 'document'; id: string }>) =>
    w.t.db.withOrg(A, async (tx) => (await addFolder(tx, sctx, actor(), projectId, { name, parentId, description, entries })).folderId, { userId: P.owner.userId })
  const TEXTS = { requirements: '# Requirements Document\n\n## Introduction\n\nWords.\n', design: '# Design Document\n\nA list.\n', tasks: '# Implementation Plan\n\n- [ ] 1. Build it\n' }

  test('the complete specification in the order of the contents: a heading for each folder, numbers, what is in no folder last, an empty folder left out', async () => {
    const project = await newProject()
    const overview = await designDoc(project.id, 'overview', 'System overview', 'overview', '# System overview\n\n## Parts\n')
    const loose = await designDoc(project.id, 'billing', 'Billing service', 'service', 'Billing.\n')
    const cart = await newSpec(project.id, 'Cart', 'feature', TEXTS)
    const pay = await newSpec(project.id, 'Pay', 'feature', TEXTS)
    const later = await newSpec(project.id, 'Later', 'feature', TEXTS)
    const removed = await newSpec(project.id, 'Removed', 'feature', { requirements: '# Requirements Document\n\nREMOVED-SPEC\n' })
    const system = await addTo(project.id, 'System', null, 'How it is built.', [{ kind: 'document', id: overview }])
    const empty = await addTo(project.id, 'Nothing yet', system, null, [])
    const shop = await addTo(project.id, 'Shop', null, null, [])
    const checkout = await addTo(project.id, 'Checkout', shop, 'From the cart to the receipt.', [{ kind: 'spec', id: pay.id }, { kind: 'spec', id: removed.id }, { kind: 'spec', id: cart.id }])
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, actor(), removed.id), { userId: P.owner.userId })

    const whole = await download(P.viewer, project.id, 'module=complete')
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-disposition')).toContain(`filename="${project.key.toLowerCase()}-specification.md"`)
    const words = headingsOf(whole.text)
    expect(words).toEqual([
      `# Ledger ${n}: Specification`,
      '## Contents',
      '## 1 System',
      '### 1.1 System overview',
      '#### Parts',
      '## 2 Shop',
      '### 2.1 Checkout',
      '#### 2.1.1 Pay',
      '##### Requirements Document',
      '###### Introduction',
      '##### Design Document',
      '##### Implementation Plan',
      '#### 2.1.2 Cart',
      '##### Requirements Document',
      '###### Introduction',
      '##### Design Document',
      '##### Implementation Plan',
      ...words.slice(17),
    ])
    // in no folder: without a number, after everything that has one
    expect(words.slice(17)).toEqual(expect.arrayContaining(['## Later', '## Billing service']))
    expect(whole.text).toContain('## 1 System\n\nHow it is built.\n')
    expect(whole.text).not.toContain('Nothing yet')
    expect(whole.text).not.toContain('REMOVED-SPEC')
    expectWorkingContents(whole.text)
    expect(await lastAudit(P.viewer.userId)).toMatchObject({ details: { module: 'complete' } })

    // the specs alone have the same order and numbers
    const specs = await download(P.viewer, project.id, 'module=requirements')
    expect(headingsOf(specs.text).filter((h) => !/Introduction|Requirements Document/.test(h))).toEqual([`# Ledger ${n}: Requirements`, '## Contents', '## 2 Shop', '### 2.1 Checkout', '#### 2.1.1 Pay', '#### 2.1.2 Cart', '## Later'])
    const filtered = await download(P.viewer, project.id, `module=requirements&specIds=${cart.id},${later.id}`)
    expect(headingsOf(filtered.text).filter((h) => !/Introduction|Requirements Document/.test(h)).slice(2)).toEqual(['## 2 Shop', '### 2.1 Checkout', '#### 2.1.2 Cart', '## Later'])

    // one folder keeps the numbers it has in the whole, and says where it is
    const one = await download(P.viewer, project.id, `module=complete&folderId=${checkout}`)
    expect(headingsOf(one.text).filter((h) => !/Introduction|Document|Implementation/.test(h))).toEqual([`# Ledger ${n}: 2.1 Checkout: Specification`, '## Contents', '## 2 Shop', '### 2.1 Checkout', '#### 2.1.1 Pay', '#### 2.1.2 Cart'])
    expect(one.headers.get('content-disposition')).toContain(`filename="${project.key.toLowerCase()}-specification-2-1-checkout.md"`)
    expect(headingsOf((await download(P.viewer, project.id, `module=complete&folderId=${system}`)).text).slice(2)).toEqual(['## 1 System', '### 1.1 System overview', '#### Parts'])
    expect((await download(P.viewer, project.id, `module=complete&folderId=${empty}`)).text).toStartWith(`# Ledger ${n}: 1.2 Nothing yet: Specification\n`)
    expect(loose).toBeString()
  })

  test("another project's folder, and one that is not there, are not found; without folders the documents come first", async () => {
    const project = await newProject()
    const other = await newProject()
    await designDoc(project.id, 'overview', 'System overview', 'overview', '# System overview\n')
    await newSpec(project.id, 'Cart', 'feature', TEXTS)
    const theirs = await addTo(other.id, 'Theirs', null, null, [])
    for (const id of [theirs, crypto.randomUUID()]) expect((await download(P.owner, project.id, `module=complete&folderId=${id}`)).status).toBe(404)
    expect((await download(P.owner, project.id, 'module=complete&folderId=1')).status).toBe(400)
    const words = headingsOf((await download(P.owner, project.id, 'module=complete')).text)
    expect(words.indexOf('## System overview')).toBeGreaterThan(1)
    expect(words.slice(words.indexOf('## System overview'))).toEqual(['## System overview', '## Cart', '### Requirements Document', '#### Introduction', '### Design Document', '### Implementation Plan'])
  })
})

describe('QAL-2: a system that others built, whose rules stand in its features', () => {
  const RULES = (title: string, code: string, says: string) => `# ${title}\n\n## Overview\n\nWhat it does today.\n\n## Requirements\n\n${code}-001: ${says}\n`
  async function feature(projectId: string, name: string, title: string, text: string): Promise<string> {
    const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), projectId, { kind: 'feature', name, title }), { userId: P.owner.userId })
    await edit(doc.id, text)
    return doc.id
  }
  const under = (documentId: string, parentId: string) => w.t.db.withOrg(A, (tx) => moveFeature(tx, sctx, actor(), documentId, { parentId }), { userId: P.owner.userId })

  test('requirements and the complete specification hold every feature with its rules, in the order of the tree; a deleted one, a filter and one folder hold none', async () => {
    const project = await newProject()
    const claims = await feature(project.id, 'claims', 'Claims', RULES('Claims', 'REQ-CLM', 'A claim is paid within 30 days.'))
    await feature(project.id, 'reminders', 'Reminders', RULES('Reminders', 'REQ-DUE', 'A first reminder is sent after 14 days.'))
    const letters = await feature(project.id, 'claim-letters', 'Claim letters', RULES('Claim letters', 'REQ-LET', 'A letter names the contract.'))
    await under(letters, claims)
    const gone = await feature(project.id, 'gone', 'Gone', RULES('Gone', 'REQ-OLD', 'REMOVED-RULE'))
    await w.t.db.withOrg(A, (tx) => deleteProjectDoc(tx, sctx, actor(), gone), { userId: P.owner.userId })

    const FEATURES = ['## Features', ...['Claims', 'Claim letters', 'Reminders'].flatMap((title) => [`### ${title}`, '#### Overview', '#### Requirements'])]
    const rules = await download(P.viewer, project.id, 'module=requirements')
    expect(headingsOf(rules.text)).toEqual([`# Ledger ${n}: Requirements`, '## Contents', ...FEATURES])
    expect(rules.text).toContain(': 3 documents.')
    for (const says of ['REQ-CLM-001: A claim is paid within 30 days.', 'REQ-DUE-001: A first reminder is sent after 14 days.', 'REQ-LET-001: A letter names the contract.']) expect(rules.text).toContain(says)
    expect(rules.text).not.toContain('REMOVED-RULE')
    expectWorkingContents(rules.text)
    expect(await lastAudit(P.viewer.userId)).toMatchObject({ details: { module: 'requirements', documents: 3 } })

    // beside specs and folders they come last, whatever else there is
    const overview = await designDoc(project.id, 'overview', 'System overview', 'overview', '# System overview\n')
    const cart = await newSpec(project.id, 'Cart', 'feature', { requirements: '# Requirements Document\n' })
    const system = await w.t.db.withOrg(A, async (tx) => (await addFolder(tx, sctx, actor(), project.id, { name: 'System', parentId: null, description: null, entries: [{ kind: 'document', id: overview }] })).folderId, { userId: P.owner.userId })
    const whole = headingsOf((await download(P.viewer, project.id, 'module=complete')).text)
    expect(whole.slice(2, 4)).toEqual(['## 1 System', '### 1.1 System overview'])
    expect(whole.slice(-FEATURES.length)).toEqual(FEATURES)
    expect(whole).toContain('## Cart')
    expect(headingsOf((await download(P.viewer, project.id, 'module=requirements')).text)).toEqual([`# Ledger ${n}: Requirements`, '## Contents', '## Cart', '### Requirements Document', ...FEATURES])

    for (const query of [`module=requirements&specIds=${cart.id}`, `module=complete&folderId=${system}`, 'module=specs', 'module=design']) expect((await download(P.viewer, project.id, query)).text).not.toContain('REQ-DUE-001')
  })
})

describe('the Product page', () => {
  test('the product documents, then the steering documents, each by name', async () => {
    const project = await newProject()
    const make = async (kind: 'product' | 'steering', name: string, title: string, text: string) => {
      const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), project.id, { kind, name, title }), { userId: P.owner.userId })
      await edit(doc.id, text)
    }
    await make('steering', 'tech', 'Tech', '---\ninclusion: always\n---\n\n# Tech\n\nBun and PostgreSQL.\n')
    await make('product', 'vision', 'Vision', '# Vision\n\nPay anyone.\n')
    await make('product', 'audience', 'Audience', '# Audience\n\nShops.\n')
    const res = await download(P.viewer, project.id, 'module=product')
    expect(res.status).toBe(200)
    expect(headingsOf(res.text)).toEqual([`# Ledger ${n}: Product documents`, '## Contents', '## Audience', '## Vision', '## Tech'])
    // front matter is settings, not text
    expect(res.text).not.toContain('inclusion')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${project.key.toLowerCase()}-product.md"; filename*=UTF-8''${project.key.toLowerCase()}-product.md`)
  })
})

describe('rights and refusals', () => {
  test('a Viewer and an organisation admin read it; no role on the private project, another organisation and an archived project 404; signed out 401', async () => {
    const project = await newProject()
    await designDoc(project.id, 'architecture', 'Architecture', 'overview', '# Architecture\n\nSECRET-DESIGN\n')
    expect((await download(P.viewer, project.id, 'module=design')).status).toBe(200)
    expect((await download(P.admin, project.id, 'module=design')).status).toBe(200)
    for (const [who, orgId] of [
      [P.editor, A],
      [P.outsider, A],
      [P.outsider, c.orgB.id],
    ] as const) {
      const res = await download(who, project.id, 'module=design', orgId)
      expect([res.status, res.text.includes('SECRET-DESIGN')]).toEqual([404, false])
    }
    expect((await download(null, project.id, 'module=design')).status).toBe(401)
    // nothing was recorded for the refused callers
    expect(await lastAudit(P.editor.userId)).toBeUndefined()
    expect(await lastAudit(P.outsider.userId)).toBeUndefined()

    await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, actor(), project.id), { userId: P.owner.userId })
    expect((await download(P.owner, project.id, 'module=design')).status).toBe(404)
  })

  test('a wrong module, an id that is not one, an empty list or more than 200 ids: 400', async () => {
    const project = await newProject()
    for (const query of ['module=features', '', 'module=specs&specIds=not-an-id', 'module=specs&specIds=', `module=specs&specIds=${Array.from({ length: 201 }, () => crypto.randomUUID()).join(',')}`]) {
      const res = await download(P.owner, project.id, query)
      expect({ query: query.slice(0, 40), status: res.status }).toEqual({ query: query.slice(0, 40), status: 400 })
    }
    // 200 ids are allowed (none of them is a spec of the project: an empty file)
    const many = await download(P.owner, project.id, `module=specs&specIds=${Array.from({ length: 200 }, () => crypto.randomUUID()).join(',')}`)
    expect([many.status, many.text.includes(': 0 documents._')]).toEqual([200, true])
  })
})
