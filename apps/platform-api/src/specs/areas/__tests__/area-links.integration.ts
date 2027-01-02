/**
 * SGN-7: what somebody with a role on a part of a project is told of the things outside it that their own things lead to
 * (docs/specs/areas.md): an item that waits for another, a document that links to one, a test of two specs, a feature under a
 * folder they cannot open, a file made of a document. Each is there or says that there is something; none says what it is.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { WORK_ITEM_TABLE_COLUMNS, type FeatureTree, type SpecDocumentFile, type TestCaseAnswer, type DocumentMentionList, type WorkItemContextList, type WorkItemDetail } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { wordFile } from '../../../doc-files/__tests__/word-files.ts'

import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { MAKE_JOB } from '../../doc-files/files.ts'
import { documentFilesEnv, registerDocumentFileJobs } from '../../doc-files/routes.ts'
import { areaWorld, OURS, SECRET, traces, type AreaWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: AreaWorld
let collab: CollabService
/** The address of the project's items, and the key of one that was never there. */
let itemsAt = ''
let missingKey = ''
const log = createCapturingLogger({ env: 'test', version: 'test' })
const registry = new JobRegistry()

const call = (who: Person, method: string, path: string, body?: unknown) => s.w.call(who, method, s.org(path), body)
const item = async (who: Person, key: string) => (await call(who, 'GET', `/work-items/${key}`)).body as WorkItemDetail
const ok = async (answer: ReturnType<typeof call>) => {
  const res = await answer
  if (res.status >= 300) throw new Error(`${res.status}: ${res.text.slice(0, 300)}`)
  return res
}

beforeAll(async () => {
  s = await areaWorld()
  collab = await startCollab({ db: s.w.t.db, config: { ...s.w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }, logger: s.w.deps.logger, authenticator: s.w.deps.authenticator, audit: s.w.deps.auditSink, now: () => s.w.clock.now })
  registerDocumentFileJobs(registry, () => documentFilesEnv(s.w.deps))
  const { shipping, pricing, features, productId } = s
  // everything of theirs leads to something outside, made by somebody who sees both
  const by = s.P.whole
  const folder = ((await ok(call(by, 'POST', `/spec-projects/${s.project.id}/documents`, { kind: 'feature', name: 'catalogue', title: `Catalogue ${SECRET}` }))).body as { id: string }).id
  s.outside.push(folder)
  await ok(call(by, 'PATCH', `/documents/${features.shipping}/position`, { parentId: folder }))
  const { version } = await item(by, shipping.itemKey)
  await ok(call(by, 'PATCH', `/work-items/${shipping.itemKey}`, { version, parent: pricing.itemKey }))
  await ok(call(by, 'POST', `/work-items/${shipping.itemKey}/dependencies`, { waitsFor: pricing.itemKey }))
  await ok(call(by, 'POST', `/work-items/${shipping.itemKey}/dependencies`, { waitsFor: s.both.itemKey }))
  for (const targetId of [productId, pricing.docs.requirements!, shipping.docs.requirements!]) await ok(call(by, 'POST', `/work-items/${shipping.itemKey}/context`, { kind: 'document', targetId }))
  const { testCase } = (await call(by, 'GET', `/test-cases/${shipping.caseId}`)).body as TestCaseAnswer
  await ok(call(by, 'PATCH', `/test-cases/${shipping.caseId}`, { version: testCase.version, workItems: [shipping.itemKey, pricing.itemKey], criteria: [`${shipping.slug}:1.1`, `${pricing.slug}:1.1`] }))
  const doc = shipping.docs.requirements!
  const [{ slug, key }] = (await s.w.t.admin`select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.id = ${s.project.id}`) as [{ slug: string; key: string }]
  itemsAt = `https://app.nexgile.test/o/${slug}/specs/${key}/items`
  missingKey = `${key}-9999`
  await applyServerChange(s.A, doc, { kind: 'api', actorUserId: by.userId }, ({ doc: live, adapter, kind }) => adapter.applyMarkdown(live, `${adapter.toMarkdown(live, kind)}\nSee [the prices](../${pricing.slug}/requirements.md), [ours](../${s.both.slug}/requirements.md) and [the item](/specs/SHOP/items/${pricing.itemKey}), [${pricing.itemKey}](${itemsAt}/${pricing.itemKey}), [${missingKey}](${itemsAt}/${missingKey}).\n`, kind, 'api'))
  const end = Date.now() + 5000
  while (!((await s.w.t.admin`select markdown from spec_documents where id = ${doc}`) as [{ markdown: string }])[0].markdown.includes('the prices')) {
    if (Date.now() > end) throw new Error('the text was not kept')
    await new Promise((r) => setTimeout(r, 20))
  }
  await s.w.t.db.withOrg(s.A, (tx) => rebuildDocumentLinks(tx, doc))
}, 120_000)

afterAll(async () => {
  await collab?.close()
  const logs = [...(s?.w.lines ?? []), ...log.lines].join('\n')
  for (const t of [SECRET, OURS]) expect({ t, inLogs: logs.includes(t) }).toEqual({ t, inLogs: false })
  await s?.w.close()
}, 60_000)

/** What the text of the document says, which is there for whoever reads the document. */
const written = () => `../${s.pricing.slug}/requirements.md /items/${s.pricing.itemKey}"`

describe('an item', () => {
  test('its parent, what it waits for and what it was given to read: only what is in the part', async () => {
    const { shipping, pricing, both, productId } = s
    const [all, theirs] = [await item(s.P.whole, shipping.itemKey), await item(s.P.sue, shipping.itemKey)]
    expect([all.parentKey, all.waitsFor.map((d) => d.key).sort()]).toEqual([pricing.itemKey, [pricing.itemKey, both.itemKey].sort()])
    expect([theirs.parentKey, theirs.parentId, theirs.waitsFor.map((d) => d.key)]).toEqual([null, null, [both.itemKey]])
    const context = async (who: Person) => ((await call(who, 'GET', `/work-items/${shipping.itemKey}/context`)).body as WorkItemContextList).links.map((l) => l.targetId)
    expect((await context(s.P.whole)).sort()).toEqual([productId, pricing.docs.requirements!, shipping.docs.requirements!].sort())
    expect(await context(s.P.sue)).toEqual([shipping.docs.requirements!])
    for (const path of ['', '/context', '/events', '/comments']) {
      const at = `/work-items/${shipping.itemKey}${path}`
      expect({ path, told: traces(s, (await call(s.P.sue, 'GET', at)).text) }).toEqual({ path, told: [] })
    }
    expect(traces(s, (await call(s.P.whole, 'GET', `/work-items/${shipping.itemKey}/events`)).text)).not.toEqual([])
  })

  test('lists, a board and an export of items say no more', async () => {
    const at = `/spec-projects/${s.project.id}/work-items`
    for (const path of [`${at}?fields=title,parentKey,parentId,waitsFor,labels,blockedBy`, `${at}?limit=100`, `${at}/export.csv?columns=${WORK_ITEM_TABLE_COLUMNS.join(',')}`]) {
      const res = await call(s.P.sue, 'GET', path)
      expect({ path, status: res.status, told: traces(s, res.text), theirs: res.text.includes(s.shipping.itemKey) }).toEqual({ path, status: 200, told: [], theirs: true })
    }
  })

  test('a circle that leads through an item outside is refused, and that item is not named', async () => {
    const { shipping, pricing, both } = s
    await ok(call(s.P.whole, 'POST', `/work-items/${pricing.itemKey}/dependencies`, { waitsFor: both.itemKey }))
    const circle = async (who: Person) => {
      const res = await call(who, 'POST', `/work-items/${both.itemKey}/dependencies`, { waitsFor: shipping.itemKey })
      return { status: res.status, path: (res.body as { error: { details: { path: string[] } } }).error.details.path, told: who === s.P.sue ? traces(s, res.text) : [] }
    }
    // the short way round, shipping → both → shipping, is not the one here
    await ok(call(s.P.whole, 'DELETE', `/work-items/${shipping.itemKey}/dependencies/${both.itemKey}`))
    expect(await circle(s.P.whole)).toEqual({ status: 409, path: [both.itemKey, shipping.itemKey, pricing.itemKey, both.itemKey], told: [] })
    expect(await circle(s.P.sue)).toEqual({ status: 409, path: [both.itemKey, shipping.itemKey, both.itemKey], told: [] })
    await ok(call(s.P.whole, 'POST', `/work-items/${shipping.itemKey}/dependencies`, { waitsFor: both.itemKey }))
  })

  test('a change of theirs keeps what they do not see of it', async () => {
    const { version } = await item(s.P.sue, s.shipping.itemKey)
    const changed = await call(s.P.sue, 'PATCH', `/work-items/${s.shipping.itemKey}`, { version, priority: 'high' })
    expect([changed.status, traces(s, changed.text)]).toEqual([200, []])
    const all = await item(s.P.whole, s.shipping.itemKey)
    expect([all.priority, all.parentKey, all.waitsFor.length]).toEqual(['high', s.pricing.itemKey, 2])
    // and they cannot tell from an answer whether an item outside is there
    for (const waitsFor of [s.pricing.itemKey, `${s.project.key}-9999`]) {
      const res = await call(s.P.sue, 'POST', `/work-items/${s.shipping.itemKey}/dependencies`, { waitsFor })
      expect([res.status, res.text.replaceAll(waitsFor, 'X').replace(/"request_?[iI]d":"[^"]*"/, '')]).toEqual([(await call(s.P.sue, 'POST', `/work-items/${s.shipping.itemKey}/dependencies`, { waitsFor: `${s.project.key}-9998` })).status, expect.any(String)])
      expect(traces(s, res.text, waitsFor + '"')).toEqual([])
    }
  })
})

describe('a label', () => {
  test('that the project has outside their part is the same label when they write its name', async () => {
    const { version } = await item(s.P.sue, s.both.itemKey)
    const name = `label-${SECRET.toLowerCase()}`
    const changed = await call(s.P.sue, 'PATCH', `/work-items/${s.both.itemKey}`, { version, labels: [name, 'Fragile'] })
    expect([changed.status, (changed.body as WorkItemDetail).labels.map((l) => l.name).sort()]).toEqual([200, ['Fragile', name]])
    const labels = (await s.w.t.admin`select count(*)::int as n from work_item_labels where project_id = ${s.project.id} and lower(name) = ${name}`) as [{ n: number }]
    expect(labels[0].n).toBe(1)
    await ok(call(s.P.whole, 'PATCH', `/work-items/${s.both.itemKey}`, { version: version + 1, labels: [] }))
    // a new item of theirs comes after every other, and its number is the next of the project
    const made = await call(s.P.sue, 'POST', `/spec-projects/${s.project.id}/work-items`, { title: 'Weigh it', specId: s.shipping.specId, labels: ['fragile'] })
    expect([made.status, (made.body as WorkItemDetail).labels.map((l) => l.name)]).toEqual([201, ['Fragile']])
  })
})

describe('a test', () => {
  test('of two specs: the criteria and items of theirs, and a history without the rest', async () => {
    const at = `/test-cases/${s.shipping.caseId}`
    const read = async (who: Person) => ((await call(who, 'GET', at)).body as TestCaseAnswer).testCase
    const [all, theirs] = [await read(s.P.whole), await read(s.P.sue)]
    expect([all.criteria.length, all.workItems.length]).toEqual([2, 2])
    expect([theirs.criteria.length, theirs.workItems.map((i) => i.key)]).toEqual([1, [s.shipping.itemKey]])
    for (const path of ['', '/history', '/comments']) expect({ path, told: traces(s, (await call(s.P.sue, 'GET', `${at}${path}`)).text) }).toEqual({ path, told: [] })
    const list = await call(s.P.sue, 'GET', `/spec-projects/${s.project.id}/test-cases`)
    expect([list.status, traces(s, list.text)]).toEqual([200, []])
  })
})

describe('a feature', () => {
  test('under a folder they cannot open is at the top for them, and nothing says that there is a folder', async () => {
    const tree = await call(s.P.sue, 'GET', `/spec-projects/${s.project.id}/features/tree`)
    expect([tree.status, traces(s, tree.text)]).toEqual([200, []])
    expect((tree.body as FeatureTree).items.map((f) => [f.title, f.parentId])).toEqual([[`Shipping ${OURS}`, null], [`Parcels ${OURS}`, s.features.shipping]])
    for (const path of [`/documents/${s.features.shipping}`, `/spec-projects/${s.project.id}/documents`, `/specs/${s.both.specId}/features`]) {
      const res = await call(s.P.sue, 'GET', path)
      expect({ path, status: res.status, told: traces(s, res.text) }).toEqual({ path, status: 200, told: [] })
    }
  })
})

describe('a document', () => {
  test('its links: one to something outside says that they cannot open it, and not what it is', async () => {
    const at = `/documents/${s.shipping.docs.requirements!}/links`
    const read = async (who: Person) => {
      const res = await call(who, 'GET', at)
      expect(res.status).toBe(200)
      return { text: res.text, items: (res.body as { items: Array<{ href: string; status: string; targetDocumentId: string | null; targetPath: string | null; closed?: true; document?: unknown }> }).items }
    }
    const [all, theirs] = [await read(s.P.whole), await read(s.P.sue)]
    expect(all.items.map((l) => l.closed)).toEqual(all.items.map(() => undefined))
    expect(all.items.filter((l) => l.targetDocumentId !== null).length).toBe(2)
    expect(traces(s, theirs.text, written())).toEqual([])
    expect(theirs.items.find((l) => l.href.includes(s.pricing.slug))).toMatchObject({ targetDocumentId: null, targetPath: null, closed: true })
    const ours = theirs.items.find((l) => l.href.includes(s.both.slug))!
    expect([ours.targetDocumentId, ours.closed, ours.document]).toEqual([s.both.docs.requirements!, undefined, { kind: 'requirements', name: null, specSlug: s.both.slug }])
    expect(theirs.items.filter((l) => l.closed).map((l) => l.document)).toEqual([undefined])
  })

  test('its mentions: what is outside is something they cannot open, and leads nowhere', async () => {
    const at = `/documents/${s.shipping.docs.requirements!}/mentions`
    const read = async (who: Person) => ((await call(who, 'GET', at)).body as DocumentMentionList).items
    const [all, theirs] = [await read(s.P.whole), await read(s.P.sue)]
    expect(all.some((m) => m.closed)).toBe(false)
    const [was] = all.filter((m) => m.target === 'document' && m.href.includes(s.pricing.slug))
    expect([was?.title !== null, was?.found]).toEqual([true, true])
    expect(theirs.find((m) => m.href === was!.href)).toEqual({ href: was!.href, target: 'document', ref: null, documentId: null, documentKind: null, documentName: null, specSlug: null, heading: null, title: null, status: null, found: false, closed: true })
    expect(theirs.filter((m) => !m.closed).every((m) => m.found)).toBe(true)
    // an item: found, or not there, for who sees the whole project; for the other the two cannot be told apart
    const items = (list: DocumentMentionList['items']) => list.filter((m) => m.target === 'work_item').map((m) => [m.ref, m.title !== null, m.found, m.closed])
    expect(items(all)).toEqual([[s.pricing.itemKey, true, true, undefined], [missingKey, false, false, undefined]])
    expect(items(theirs)).toEqual([[s.pricing.itemKey, false, false, true], [missingKey, false, false, true]])
  })

  test('what links to it and which items it names: nothing of the rest', async () => {
    for (const id of [s.shipping.docs.requirements!, s.features.shipping, s.both.docs.requirements!]) {
      for (const path of ['backlinks', 'mentions', 'mention-targets?q=', 'sources']) {
        const res = await call(s.P.sue, 'GET', `/documents/${id}/${path}`)
        expect({ path, told: traces(s, res.text, written()) }).toEqual({ path, told: [] })
      }
    }
  })

  test('as a file: the link stays words, and they cannot download it once their role is gone', async () => {
    const queue = createJobQueue(s.w.t.db)
    const file = async (who: Person, documentId = s.shipping.docs.requirements!) => {
      const asked = await call(who, 'POST', `/documents/${documentId}/files`, { format: 'docx', include: ['comments', 'suggestions', 'approvals', 'sources'], timeZone: 'Europe/Berlin' })
      expect([asked.status, asked.text.slice(0, 200)]).toEqual([202, expect.any(String)])
      const { id } = asked.body as SpecDocumentFile
      for (const job of await queue.claim('areas', [MAKE_JOB], 10, 600)) {
        const ctx: JobContext = { jobId: job.id, kind: MAKE_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: s.w.t.db, queue, now: () => new Date(s.w.clock.now) }
        await registry.get(MAKE_JOB)!.handler(job.payload, ctx)
        await queue.complete(job.id, 'areas')
      }
      const made = (await call(who, 'GET', `/document-files/${id}`)).body as SpecDocumentFile
      expect({ status: made.status, failure: made.failure }).toEqual({ status: 'ready', failure: null })
      expect((await call(who, 'GET', `/document-files/${id}/download`)).status).toBe(302)
      const [row] = (await s.w.t.admin`select object_id as id from spec_document_files where id = ${id}`) as [{ id: string }]
      return { id, word: wordFile(new Uint8Array(await new Response(await s.w.deps.objects.read(s.A, row.id)).arrayBuffer())) }
    }
    const [all, theirs] = [await file(s.P.whole), await file(s.P.sue)]
    const to = (word: typeof all.word, slug: string) => word.links.filter((l) => l.includes(`/s/${slug}/`)).length
    expect([to(all.word, s.pricing.slug), to(all.word, s.both.slug)]).toEqual([1, 1])
    expect([to(theirs.word, s.pricing.slug), to(theirs.word, s.both.slug)]).toEqual([0, 1])
    expect(theirs.word.text).toContain('the prices')
    expect(traces(s, theirs.word.xml('word/document.xml'), written())).toEqual([])
    expect((await s.w.call(s.P.lead, 'DELETE', s.of(`/area-members/${s.P.sue.userId}`))).status).toBe(204)
    expect((await call(s.P.sue, 'GET', `/document-files/${theirs.id}/download`)).status).toBe(404)
    await s.give(s.P.sue, 'editor', [s.features.shipping])
  })
})

test('#2552: another project is wholly theirs: there they read what everybody with their role reads', async () => {
  const { sue, whole, lead } = s.P
  const other = ((await ok(call(s.P.owner, 'POST', '/spec-projects', { name: 'Another shop', key: 'OTHER', visibility: 'private' }))).body as { id: string }).id
  await s.w.t.admin`insert into spec_project_members (org_id, project_id, user_id, role, added_by) select ${s.A}::uuid, ${other}::uuid, p, 'editor', ${lead.userId}::uuid from unnest(array[${sue.userId}, ${whole.userId}]::uuid[]) p`
  const at = `/spec-projects/${other}`
  const spec = (await ok(call(whole, 'POST', `${at}/specs`, { name: 'Gift cards', type: 'feature' }))).body as { id: string; documents: Array<{ id: string }> }
  const gift = (await ok(call(whole, 'POST', `${at}/work-items`, { title: 'Sell one', specId: spec.id }))).body as WorkItemDetail
  await ok(call(whole, 'POST', `/work-items/${gift.key}/context`, { kind: 'document', targetId: spec.documents[0]!.id }))
  const linked = async (who: Person) => ((await ok(call(who, 'GET', `${at}/activity`))).body as { items: Array<{ verb: string; data: { targetId?: string } }> }).items.find((a) => a.verb === 'specs.work_item.context_linked')?.data.targetId
  const connect = async (who: Person) => ((await ok(call(who, 'GET', `/specs/${spec.id}/plan/tickets`))).body as { connect: boolean }).connect
  for (const who of [whole, sue]) expect([await linked(who), await connect(who)]).toEqual([spec.documents[0]!.id, true])
  // in the project of which they have a part the plan's tickets are not for them, and a link outside it names nothing
  expect((await call(sue, 'GET', `/specs/${s.shipping.specId}/plan/tickets`)).status).toBe(404)
  const ofPart = (await ok(call(sue, 'GET', `/spec-projects/${s.project.id}/activity?limit=100`))).body as { items: Array<{ verb: string; data: object }> }
  const links = ofPart.items.filter((a) => a.verb === 'specs.work_item.context_linked')
  expect([links.length > 0, links.some((a) => 'targetId' in a.data)]).toEqual([true, false])
})
