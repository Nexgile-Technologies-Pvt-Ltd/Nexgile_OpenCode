/**
 * DSI-1 through HTTP on PostgreSQL, with OPS-01's fake GitHub and the co-editing service: the API contracts of a spec.
 *
 * - Adding one from a text, from a file of the connected repository and from the starter file; its text byte for byte
 *   (CRLF, no last line ending, a byte order mark, emoji); names (shape, case, taken, after an export); the limits (10 a spec,
 *   2 MB, the project's documents); who may do what, another organisation and the kill switch.
 * - The Checks tab's findings at their lines, a reference to a web address refused with nothing fetched, a reference
 *   to another contract of the project followed; hostile files answered in time.
 * - A deleted one brought back within 30 days: with its text, versions and comments; its name or its place taken since, its spec
 *   deleted, who may (while its design is approved: contracts-approval.integration.ts).
 * - Replacing the whole text: the versions before and after, open editors' edits kept (stale revision), restore.
 * - Comparing with the approved version, a version, the text a frozen release holds and the repository's file.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { BacklinkList, ContractComparisonResult, ContractName, DeletedDocumentsPage, MentionTargetList, ProjectContractList, SpecChecksResult, SpecContract, SpecContractList } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { closeSpecsChecks } from '../../checks/handlers.ts'
import { applyServerChange } from '../../collab/index.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { purgeSpecs } from '../../jobs.ts'
import { putMember } from '../../store.ts'
import { closeSpecsContracts } from '../runner.ts'
import { contractsWorld, ordersApi, type ContractsWorld } from './world.ts'

setDefaultTimeout(60_000)

let x: ContractsWorld
let viewer: Person
let commenter: Person
let stopLinks: () => void

beforeAll(async () => {
  x = await contractsWorld('ctr')
  stopLinks = startDesignDocs({ db: x.w.t.db, logger: x.w.deps.logger })
  viewer = await x.w.signIn(`ctr-viewer-${Date.now().toString(36)}@a.test`)
  commenter = await x.w.signIn(`ctr-commenter-${Date.now().toString(36)}@a.test`)
  for (const [who, role] of [[viewer, 'viewer'], [commenter, 'commenter']] as const) {
    await addMember(x.w, x.A, who, 'viewer')
    await x.w.t.db.withOrg(x.A, (tx) => putMember(tx, x.sctx, x.ownerActor, x.projectId, who.userId, role), { userId: x.owner.userId })
  }
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  closeSpecsChecks()
  closeSpecsContracts()
  await x?.close()
}, 60_000)

// 60 checks a minute a person: every test starts in a new minute
beforeEach(() => {
  x.w.clock.now += 61_000
})

const contractsOf = async (specId: string, who = x.owner) => SpecContractList.parse((await x.call(who, 'GET', `/specs/${specId}/contracts`)).body)
const add = (specId: string, body: Record<string, unknown>, who: Person | null = x.owner) => x.call(who, 'POST', `/specs/${specId}/contracts`, body)
const added = async (specId: string, body: Record<string, unknown>) => {
  const res = await add(specId, body)
  expect({ status: res.status, error: res.status === 201 ? null : res.body }).toEqual({ status: 201, error: null })
  return SpecContract.parse(res.body)
}
const textOf = async (documentId: string) => (await x.call(x.owner, 'GET', `/documents/${documentId}`)).body.markdown as string
const compare = async (documentId: string, base: string, who = x.owner) => {
  const res = await x.call(who, 'GET', `/contracts/${documentId}/compare?base=${base}`)
  expect({ status: res.status, error: res.status === 200 ? null : res.body }).toEqual({ status: 200, error: null })
  return ContractComparisonResult.parse(res.body)
}
const checksOf = async (specId: string, who = x.owner) => {
  const res = await x.call(who, 'GET', `/specs/${specId}/checks`)
  expect(res.status).toBe(200)
  return SpecChecksResult.parse(res.body)
}
const code = (res: { status: number; body: any }) => `${res.status} ${res.body?.error?.code ?? ''}`.trim()

describe('adding a contract', () => {
  test('from a text, kept byte for byte, listed by name beside the documents, which stay as they were', async () => {
    const { specId } = await x.aSpec('Orders')
    const before = (await x.call(x.owner, 'GET', `/specs/${specId}`)).body
    expect(await contractsOf(specId)).toEqual({ items: [], mayEdit: true })
    const texts = {
      'windows.yaml': ordersApi().replace(/\n/g, '\r\n'),
      'no-last-line.yml': ordersApi().trimEnd(),
      'marked.yaml': `\uFEFF${ordersApi()}`,
      'emoji.json': JSON.stringify({ openapi: '3.1.0', info: { title: 'Bestellungen 🧾 注文', version: '1' }, paths: {} }),
      'spaces.yaml': `${ordersApi()}   \n\n\t\n`,
      'not-an-api.yaml': 'just: text\n',
      'empty.yaml': '',
    }
    for (const [name, text] of Object.entries(texts)) {
      const made = await added(specId, { name, text })
      expect({ name: made.name, bytes: made.sizeBytes, revision: made.revision, lock: made.lock, approved: made.approved, repository: made.repository }).toEqual({ name, bytes: Buffer.byteLength(text), revision: 1, lock: 'none', approved: null, repository: null })
      expect(await textOf(made.id)).toBe(text)
    }
    const list = await contractsOf(specId)
    // a download has the contract's own file name and its bytes, also of a version
    const windows = list.items.find((c) => c.name === 'windows.yaml')!
    const file = await x.call(x.owner, 'GET', `/documents/${windows.id}/markdown?download=1`)
    expect([file.headers.get('content-disposition'), file.text]).toEqual([`attachment; filename="windows.yaml"; filename*=UTF-8''windows.yaml`, texts['windows.yaml']])
    // it is a file already: there is no Word file of it, as there is of the design document beside it
    const design = before.documents.find((d: { kind: string }) => d.kind === 'design')
    const word = async (id: string) => (await x.call(x.owner, 'POST', `/documents/${id}/files`, { format: 'docx' })).status
    expect([await word(windows.id), await word(design.id)]).toEqual([404, 202])
    expect(list.items.map((c) => [c.name, c.format])).toEqual([
      ['emoji.json', 'openapi'],
      ['empty.yaml', null],
      ['marked.yaml', 'openapi'],
      ['no-last-line.yml', 'openapi'],
      ['not-an-api.yaml', null],
      ['spaces.yaml', 'openapi'],
      ['windows.yaml', 'openapi'],
    ])
    const after = (await x.call(x.owner, 'GET', `/specs/${specId}`)).body
    expect(after.documents).toEqual(before.documents)
    const project = ProjectContractList.parse((await x.call(x.owner, 'GET', `/spec-projects/${x.projectId}/contracts`)).body)
    expect(project.items.filter((c) => c.specId === specId).map((c) => `${c.specSlug}/${c.name}`)).toContain('orders/emoji.json')
  })

  test('without a text it starts from a small file that passes its checks', async () => {
    const { specId } = await x.aSpec('Billing: "events" & more')
    const api = await added(specId, { name: 'billing.yaml' })
    const events = await added(specId, { name: 'billing-events.json', format: 'asyncapi' })
    expect([api.format, events.format]).toEqual(['openapi', 'asyncapi'])
    expect(await textOf(api.id)).toContain('title: "Billing: \\"events\\" & more"')
    expect((await checksOf(specId)).findings.filter((f) => f.file === 'contract')).toEqual([])
  })

  test('names: their shape, one of each whatever its case, and free again after a delete', async () => {
    const { specId } = await x.aSpec('Names')
    for (const name of ['', '.yaml', 'a.txt', 'a b.yaml', '../a.yaml', 'api/a.yaml', `${'a'.repeat(100)}.yaml`, 'ä.yaml', 'a.YAML.exe']) {
      expect({ name, answer: code(await add(specId, { name })) }).toEqual({ name, answer: '400 validation_failed' })
    }
    const first = await added(specId, { name: 'Orders.openapi.yaml' })
    expect(code(await add(specId, { name: 'orders.OPENAPI.yaml' }))).toBe('409 name_taken')
    const other = await added(specId, { name: 'other.yaml' })
    expect(code(await x.call(x.owner, 'PATCH', `/contracts/${other.id}`, { name: 'orders.openapi.yaml' }))).toBe('409 name_taken')
    const renamed = await x.call(x.owner, 'PATCH', `/contracts/${other.id}`, { name: 'items.yaml' })
    expect({ status: renamed.status, name: renamed.body.name }).toEqual({ status: 200, name: 'items.yaml' })
    expect((await x.call(x.owner, 'DELETE', `/contracts/${first.id}`)).status).toBe(204)
    expect(code(await x.call(x.owner, 'GET', `/documents/${first.id}`))).toBe('404 not_found')
    expect(code(await x.call(x.owner, 'DELETE', `/contracts/${first.id}`))).toBe('404 not_found')
    await added(specId, { name: 'orders.openapi.yaml' })
  })

  test('#2523: two people change the name or the file in the repository from the same moment: the second one is told, and nothing is replaced in silence', async () => {
    const { specId } = await x.aSpec('Same words')
    const made = await added(specId, { name: 'first.yaml' })
    const change = (who: typeof x.owner, body: object) => x.call(who, 'PATCH', `/contracts/${made.id}`, body)
    const file = (path: string) => ({ repositoryId: x.repositoryId, path })
    expect((await change(x.editor, { name: 'theirs.yaml', was: { name: 'first.yaml' } })).status).toBe(200)
    const second = await change(x.owner, { name: 'mine.yaml', was: { name: 'first.yaml' } })
    expect([code(second), second.body.error.details]).toEqual(['409 conflict', { reason: 'changed_meanwhile', now: { name: 'theirs.yaml' } }])
    expect((await change(x.owner, { name: 'mine.yaml', was: { name: 'theirs.yaml' } })).body.name).toBe('mine.yaml')
    expect((await change(x.editor, { repository: file('a.yaml'), was: { repository: null } })).status).toBe(200)
    const other = await change(x.owner, { repository: file('b.yaml'), was: { repository: null } })
    expect([code(other), other.body.error.details]).toEqual(['409 conflict', { reason: 'changed_meanwhile', now: { repository: file('a.yaml') } }])
    // the same file twice is no conflict; another field that somebody changed is none either
    expect((await change(x.owner, { repository: file('a.yaml'), was: { repository: null } })).status).toBe(200)
    expect((await change(x.owner, { repository: null, was: { name: 'first.yaml', repository: file('a.yaml') } })).body).toMatchObject({ name: 'mine.yaml', repository: null })
    expect(code(await change(x.owner, { was: { name: 'mine.yaml' } }))).toBe('400 validation_failed')
  })

  test('a spec holds 10, each at most 2 MB; two people at once never make an eleventh', async () => {
    const { specId } = await x.aSpec('Full')
    for (let i = 1; i <= 9; i++) await added(specId, { name: `c${i}.yaml` })
    const both = await Promise.all([add(specId, { name: 'ten.yaml' }), add(specId, { name: 'eleven.yaml' }, x.editor)])
    expect(both.map(code).sort()).toEqual(['201', '422 limit_reached'])
    const refused = both.find((r) => r.status === 422)!
    expect(refused.body.error.details).toEqual({ limit: 'contracts_per_spec', max: 10 })
    const { specId: other } = await x.aSpec('Large')
    const line = '# äöü\n'
    const fits = `openapi: 3.1.0\n${line.repeat(Math.floor((2 * 1024 * 1024 - 15) / Buffer.byteLength(line)))}`
    expect(Buffer.byteLength(fits)).toBeLessThanOrEqual(2 * 1024 * 1024)
    const made = await added(other, { name: 'large.yaml', text: fits })
    expect(await textOf(made.id)).toBe(fits)
    const tooLarge = await add(other, { name: 'larger.yaml', text: `${fits}${line}` })
    expect({ answer: code(tooLarge), details: tooLarge.body.error.details }).toEqual({ answer: '422 limit_reached', details: { limit: 'document_bytes', max: 2 * 1024 * 1024 } })
  })

  test('from a file of the connected repository, which it is compared with from then on; a file that is not there is refused', async () => {
    const { specId } = await x.aSpec('From the repository')
    await x.commit({ 'services/orders/openapi.yaml': ordersApi().replace(/\n/g, '\r\n'), 'services/orders/logo.yaml': 'a\u0000b', 'services/orders/readme.md': '# no' })
    const repository = { repositoryId: x.repositoryId, path: 'services/orders/openapi.yaml' }
    const made = await added(specId, { name: 'orders.yaml', repository })
    expect(made.repository).toEqual(repository)
    expect(await textOf(made.id)).toBe(ordersApi().replace(/\n/g, '\r\n'))
    for (const path of ['services/orders/other.yaml', 'services/orders/logo.yaml']) {
      const res = await add(specId, { name: 'x.yaml', repository: { ...repository, path } })
      expect({ path, answer: code(res), reason: res.body.error.details.reason }).toEqual({ path, answer: '404 not_found', reason: 'repository_file_missing' })
    }
    for (const path of ['services/orders/readme.md', '/etc/x.yaml', '../x.yaml', '.git/config.yaml', 'a//b.yaml']) expect({ path, answer: code(await add(specId, { name: 'x.yaml', repository: { ...repository, path } })) }).toEqual({ path, answer: '400 validation_failed' })
    expect(code(await add(specId, { name: 'x.yaml', text: 'a: 1', repository }))).toBe('400 validation_failed')
    expect(code(await add(specId, { name: 'x.yaml', repository: { ...repository, repositoryId: Bun.randomUUIDv7() } }))).toBe('404 not_found')
  })

  test('a link in the requirements to the file is a link to the contract, also when the link was there first, and follows a rename', async () => {
    const { specId, slug, documents } = await x.aSpec('Linked')
    const requirements = documents.requirements!
    // the longest name
    const long = `${'orders-and-returns-'.repeat(5).slice(0, 86)}.openapi.yaml`
    expect(ContractName.safeParse(`x${long}`).success).toBe(false)
    const text = `# Requirements\n\nSee [the API](api/${long}) and [the events](api/events.asyncapi.yaml).\n`
    await applyServerChange(x.A, requirements, { kind: 'api', actorUserId: x.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
    const links = async () => Object.fromEntries((await x.call(x.owner, 'GET', `/documents/${requirements}/links`)).body.items.map((l: any) => [l.href, [l.kind, l.targetDocumentId]]))
    await x.until(async () => Object.keys(await links()).length === 2)
    expect(await links()).toEqual({ [`api/${long}`]: ['code', null], 'api/events.asyncapi.yaml': ['code', null] })
    const orders = await added(specId, { name: long, text: ordersApi() })
    const events = await added(specId, { name: 'orders-events.yaml', format: 'asyncapi' })
    expect(await links()).toEqual({ [`api/${long}`]: ['document', orders.id], 'api/events.asyncapi.yaml': ['code', null] })
    expect((await x.call(x.owner, 'PATCH', `/contracts/${events.id}`, { name: 'events.asyncapi.yaml' })).status).toBe(200)
    expect((await links())['api/events.asyncapi.yaml']).toEqual(['document', events.id])
    // the contract's own page names the requirements that link to it, and `@` offers the contract with its path
    const backlinks = BacklinkList.parse((await x.call(x.owner, 'GET', `/documents/${orders.id}/backlinks`)).body)
    expect(backlinks.items.map((b) => [b.kind, b.specSlug, b.links.map((l) => l.href)])).toEqual([['requirements', slug, [`api/${long}`]]])
    const offered = MentionTargetList.parse((await x.call(x.owner, 'GET', `/spec-projects/${x.projectId}/mention-targets?q=${encodeURIComponent(long)}`)).body)
    expect(offered.items.map((m) => [m.documentKind, m.documentName, m.path?.endsWith(`/${slug}/api/${long}`)])).toEqual([['contract', long, true]])
    expect((await x.call(x.owner, 'DELETE', `/contracts/${orders.id}`)).status).toBe(204)
    expect((await links())[`api/${long}`]).toEqual(['code', null])
    // a deleted contract that is restored: the link leads to it again
    expect((await x.call(x.owner, 'POST', `/spec-projects/${x.projectId}/deleted-documents/${orders.id}/restore`)).status).toBe(200)
    expect((await links())[`api/${long}`]).toEqual(['document', orders.id])
  })

  test('the same Idempotency-Key makes one', async () => {
    const { specId } = await x.aSpec('Twice')
    const key = { 'idempotency-key': Bun.randomUUIDv7() }
    const [a, b] = [await x.call(x.owner, 'POST', `/specs/${specId}/contracts`, { name: 'a.yaml' }, key), await x.call(x.owner, 'POST', `/specs/${specId}/contracts`, { name: 'a.yaml' }, key)]
    expect([a.status, b.status, a.body.id === b.body.id]).toEqual([201, 201, true])
  })
})

describe('a deleted contract', () => {
  const remove = async (id: string) => expect((await x.call(x.owner, 'DELETE', `/contracts/${id}`)).status).toBe(204)
  const restore = (id: string, who: Person | null = x.owner) => x.call(who, 'POST', `/spec-projects/${x.projectId}/deleted-documents/${id}/restore`)
  const deletedOf = async (specTitle: string) =>
    DeletedDocumentsPage.parse((await x.call(x.owner, 'GET', `/spec-projects/${x.projectId}/deleted-documents?limit=100`)).body).items.filter((d) => d.specTitle === specTitle)

  test('is listed with its spec, and comes back with its text, versions, comments and the file it is compared with', async () => {
    const { specId } = await x.aSpec('Brought back')
    const text = ordersApi().replace(/\n/g, '\r\n')
    const made = await added(specId, { name: 'Orders.openapi.yaml', text })
    expect((await x.call(x.owner, 'PATCH', `/contracts/${made.id}`, { repository: { repositoryId: x.repositoryId, path: 'a.yaml' } })).status).toBe(200)
    expect((await x.call(x.owner, 'POST', `/documents/${made.id}/comment-threads`, { anchor: { type: 'document' }, body: 'Who calls this?' })).status).toBe(201)
    const before = (await contractsOf(specId)).items
    const versions = async () => (await x.call(x.owner, 'GET', `/documents/${made.id}/versions`)).body.items.map((v: { id: string }) => v.id)
    const had = await versions()
    await remove(made.id)
    expect((await contractsOf(specId)).items).toEqual([])
    expect(await deletedOf('Brought back')).toEqual([
      { id: made.id, kind: 'contract', name: 'Orders.openapi.yaml', title: 'Orders.openapi.yaml', specTitle: 'Brought back', deletedAt: expect.any(String), purgeAfter: expect.any(String) },
    ])
    const back = await restore(made.id)
    expect({ status: back.status, body: back.body }).toEqual({ status: 200, body: { id: made.id, kind: 'contract', name: 'Orders.openapi.yaml', title: 'Orders.openapi.yaml', subFeatures: 0 } })
    expect((await contractsOf(specId)).items.map(({ updatedAt: _, ...c }) => c)).toEqual(before.map(({ updatedAt: _, ...c }) => c))
    expect(await textOf(made.id)).toBe(text)
    expect(await versions()).toEqual(had)
    expect((await x.call(x.owner, 'GET', `/documents/${made.id}/comment-threads`)).body.items).toHaveLength(1)
    expect(await deletedOf('Brought back')).toEqual([])
    const events = await x.w.t.admin`select verb from spec_activity where document_id = ${made.id} and verb like 'specs.contract.%' order by id`
    expect(events.map((e: { verb: string }) => e.verb)).toEqual(['specs.contract.created', 'specs.contract.updated', 'specs.contract.deleted', 'specs.contract.restored'])
    // a second press, or somebody who was slower
    const again = await restore(made.id)
    expect([code(again), again.body.error.details.reason]).toEqual(['409 conflict', 'not_deleted'])
  })

  test('its name was given to another one, or the spec is full: refused, and it stays in the list', async () => {
    const { specId } = await x.aSpec('Name taken')
    const old = await added(specId, { name: 'orders.yaml' })
    await remove(old.id)
    const since = await added(specId, { name: 'ORDERS.yaml' })
    expect(code(await restore(old.id))).toBe('409 name_taken')
    expect((await deletedOf('Name taken')).map((d) => d.id)).toEqual([old.id])
    expect((await x.call(x.owner, 'PATCH', `/contracts/${since.id}`, { name: 'c0.yaml' })).status).toBe(200)
    for (let i = 1; i <= 9; i++) await added(specId, { name: `c${i}.yaml` })
    const full = await restore(old.id)
    expect([code(full), full.body.error.details]).toEqual(['422 limit_reached', { limit: 'contracts_per_spec', max: 10 }])
    await remove(since.id)
    expect((await restore(old.id)).status).toBe(200)
  })

  test('its spec is deleted: it is not listed and does not come back before the spec does; after 30 days not at all', async () => {
    const { specId } = await x.aSpec('Both gone')
    const made = await added(specId, { name: 'a.yaml' })
    const live = await added(specId, { name: 'b.yaml' })
    await remove(made.id)
    expect((await x.call(x.owner, 'DELETE', `/specs/${specId}`)).status).toBeLessThan(300)
    expect(await deletedOf('Both gone')).toEqual([])
    expect(code(await restore(made.id))).toBe('404 not_found')
    expect((await x.call(x.owner, 'POST', `/specs/${specId}/restore`)).status).toBe(200)
    expect((await deletedOf('Both gone')).map((d) => d.id)).toEqual([made.id])
    expect((await restore(made.id)).status).toBe(200)
    expect((await contractsOf(specId)).items.map((c) => c.id).sort()).toEqual([made.id, live.id].sort())
    await remove(made.id)
    await x.w.t.admin`update spec_documents set deleted_at = deleted_at - interval '30 days' where id = ${made.id}`
    expect(await deletedOf('Both gone')).toEqual([])
    expect(code(await restore(made.id))).toBe('404 not_found')
  })

  test('an Editor deletes one and does not bring it back; another organisation finds nothing', async () => {
    const { specId } = await x.aSpec('Who restores')
    const made = await added(specId, { name: 'a.yaml' })
    expect((await x.call(x.editor, 'DELETE', `/contracts/${made.id}`)).status).toBe(204)
    for (const who of [x.editor, viewer, commenter]) expect(code(await restore(made.id, who))).toBe('403 forbidden')
    expect(code(await restore(made.id, null))).toBe('401 unauthenticated')
    // the document of a spec that is no contract is not brought back here
    const design = (await x.call(x.owner, 'GET', `/specs/${specId}`)).body.documents.find((d: { kind: string }) => d.kind === 'design')
    expect(code(await restore(design.id))).toBe('404 not_found')
    // while contracts are switched off one can still be taken back
    await x.flag('specs.contracts', false)
    try {
      expect((await restore(made.id)).status).toBe(200)
    } finally {
      await x.flag('specs.contracts', true)
    }
  })
})

describe('who may', () => {
  test('editors change contracts; commenters and viewers read them; another organisation finds nothing; signed out is refused', async () => {
    const { specId } = await x.aSpec('Rights')
    const made = await added(specId, { name: 'api.yaml' })
    for (const who of [viewer, commenter]) {
      expect(await contractsOf(specId, who)).toEqual({ items: [expect.objectContaining({ id: made.id })], mayEdit: false })
      expect((await compare(made.id, 'approved', who)).state).toBe('never_approved')
      expect(code(await add(specId, { name: 'b.yaml' }, who))).toBe('403 forbidden')
      expect(code(await x.call(who, 'PATCH', `/contracts/${made.id}`, { name: 'b.yaml' }))).toBe('403 forbidden')
      expect(code(await x.call(who, 'PUT', `/contracts/${made.id}/text`, { text: 'a: 1', revision: 1 }))).toBe('403 forbidden')
      expect(code(await x.call(who, 'DELETE', `/contracts/${made.id}`))).toBe('403 forbidden')
    }
    expect((await contractsOf(specId, x.editor)).mayEdit).toBe(true)
    for (const [method, path, body] of [
      ['GET', `/specs/${specId}/contracts`],
      ['GET', `/contracts/${made.id}/compare?base=approved`],
      ['PATCH', `/contracts/${made.id}`, { name: 'b.yaml' }],
      ['PUT', `/contracts/${made.id}/text`, { text: 'a: 1', revision: 1 }],
      ['DELETE', `/contracts/${made.id}`],
    ] as const) {
      expect({ path, answer: code(await x.call(x.stranger, method, path, body)) }).toEqual({ path, answer: '404 not_found' })
      expect({ path, status: (await x.call(null, method, path, body)).status }).toEqual({ path, status: 401 })
    }
    // a document that is no contract
    const design = (await x.call(x.owner, 'GET', `/specs/${specId}`)).body.documents.find((d: { kind: string }) => d.kind === 'design')
    expect(code(await x.call(x.owner, 'DELETE', `/contracts/${design.id}`))).toBe('404 not_found')
    expect(code(await x.call(x.owner, 'GET', `/contracts/${design.id}/compare?base=approved`))).toBe('404 not_found')
  })

  test('the kill switch stops new ones and their changes; those that exist are read, checked, compared and can be deleted', async () => {
    const { specId } = await x.aSpec('Off')
    const made = await added(specId, { name: 'api.yaml' })
    await x.flag('specs.contracts', false)
    try {
      expect(code(await add(specId, { name: 'b.yaml' }))).toBe('403 feature_disabled')
      expect(code(await x.call(x.owner, 'PATCH', `/contracts/${made.id}`, { name: 'b.yaml' }))).toBe('403 feature_disabled')
      expect(code(await x.call(x.owner, 'PUT', `/contracts/${made.id}/text`, { text: 'a: 1', revision: 1 }))).toBe('403 feature_disabled')
      expect((await contractsOf(specId)).mayEdit).toBe(false)
      expect((await checksOf(specId)).documents.map((d) => d.kind)).toContain('contract')
      expect((await compare(made.id, 'approved')).state).toBe('never_approved')
      expect((await x.call(x.owner, 'DELETE', `/contracts/${made.id}`)).status).toBe(204)
    } finally {
      await x.flag('specs.contracts', true)
    }
  })
})

describe('the checks', () => {
  test('an error at its line, a credential named by its rule, the other documents as before', async () => {
    const { specId } = await x.aSpec('Checked')
    const plain = await checksOf(specId)
    const text = ordersApi().replace("description: The orders\n", "description: The orders\n          extra: 1\n")
    const line = text.split('\n').findIndex((l) => l.includes('extra: 1')) + 1
    await added(specId, { name: 'good.yaml', text: ordersApi() })
    const bad = await added(specId, { name: 'bad.yaml', text: `${text}# AKIAIOSFODNN7EXAMPLE\n` })
    const checks = await checksOf(specId)
    expect(checks.findings.filter((f) => f.file !== 'contract')).toEqual(plain.findings)
    const found = checks.findings.filter((f) => f.file === 'contract')
    expect(found.map((f) => [f.document, f.code, f.line, f.source])).toEqual([
      ['bad.yaml', 'CONTRACT_UNKNOWN', line, 'contract'],
      ['bad.yaml', 'SPEC_SECRET', text.split('\n').length, 'secret'],
    ])
    expect(JSON.stringify(found)).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(checks.documents.filter((d) => d.kind === 'contract')).toHaveLength(2)
    // a document's own checks bring the whole spec's, as before
    const own = SpecChecksResult.parse((await x.call(x.owner, 'GET', `/documents/${bad.id}/checks`)).body)
    expect(own.findings).toEqual(checks.findings)
  })

  test('a requirement a route names and the spec does not have is a warning, until the requirements or the file have it', async () => {
    const { specId, documents } = await x.aSpec('Named requirements')
    const requirements = (criteria: string[]) => `# Requirements\n\n### Requirement 1: Orders\n\n#### Acceptance criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
    const write = async (criteria: string[]) => {
      await applyServerChange(x.A, documents.requirements!, { kind: 'api', actorUserId: x.owner.userId, ref: 'ctr-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, requirements(criteria), kind, 'ctr-test'))
      await x.until(async () => ((await x.w.t.admin`select markdown from spec_documents where id = ${documents.requirements!}`)[0] as { markdown: string }).markdown.includes(criteria.at(-1)!))
      x.w.clock.now += 61_000
    }
    const strange = async () => (await checksOf(specId)).findings.filter((f) => f.file === 'contract').map((f) => [f.document, f.code, f.severity, f.line, f.values])
    const FIRST = 'WHEN a person asks for the orders THE Orders service SHALL list them.'
    const SECOND = 'WHEN a person asks for one order THE Orders service SHALL show it.'
    await write([FIRST])
    const text = ordersApi().replace('x-requirements: ["1.1"]', 'x-requirements: ["1.1", "1", "1.2"]')
    const line = text.split('\n').findIndex((l) => l.includes('x-requirements')) + 1
    await added(specId, { name: 'orders.yaml', text })
    await added(specId, { name: 'plain.yaml', text: ordersApi() })
    expect(await strange()).toEqual([['orders.yaml', 'CONTRACT_REQUIREMENT_UNKNOWN', 'warning', line, { id: '1.2', route: 'GET /orders' }]])
    // the file stays as it is, the requirements get the criterion: what was kept of the last check is not used
    await write([FIRST, SECOND])
    expect(await strange()).toEqual([])
    await write([FIRST])
    expect(await strange()).toHaveLength(1)
  })

  test('a reference to a web address is refused and nothing is fetched; one to another contract of the project is followed', async () => {
    const { specId } = await x.aSpec('Shared shapes')
    const { specId: usesId, slug } = await x.aSpec('Uses shapes')
    const shapes = await added(specId, { name: 'shapes.yaml', text: 'openapi: 3.1.0\ninfo: { title: Shapes, version: "1" }\ncomponents:\n  schemas:\n    Money: { type: object, properties: { amount: { type: integer } } }\n' })
    const ref = (target: string) => `openapi: 3.1.0\ninfo: { title: T, version: "1" }\npaths:\n  /a:\n    get:\n      responses:\n        "200":\n          description: ok\n          content:\n            application/json:\n              schema:\n                $ref: "${target}"\n`
    let asked = 0
    const listener = Bun.serve({ port: 0, fetch: () => (asked++, new Response('type: object')) })
    try {
      await added(usesId, { name: 'web.yaml', text: ref(`http://127.0.0.1:${listener.port}/shapes.yaml#/Money`) })
      await added(usesId, { name: 'metadata.yaml', text: ref('//169.254.169.254/latest/meta-data') })
      const uses = await added(usesId, { name: 'uses.yaml', text: ref('../../shared-shapes/api/shapes.yaml#/components/schemas/Money') })
      await added(usesId, { name: 'gone.yaml', text: ref('../../shared-shapes/api/other.yaml#/components/schemas/Money') })
      const found = (await checksOf(usesId)).findings.filter((f) => f.file === 'contract')
      expect(found.map((f) => [f.document, f.code, f.line])).toEqual([
        ['gone.yaml', 'CONTRACT_REF_FILE', 12],
        ['metadata.yaml', 'CONTRACT_REF_NETWORK', 12],
        ['web.yaml', 'CONTRACT_REF_NETWORK', 12],
      ])
      expect(asked).toBe(0)
      // the shared schema loses its field: the contract that uses it has a breaking change without a change of its own
      const before = await x.nameVersion(uses.id, 'Before')
      const res = await x.call(x.owner, 'PUT', `/contracts/${shapes.id}/text`, { revision: 1, text: 'openapi: 3.1.0\ninfo: { title: Shapes, version: "1" }\ncomponents:\n  schemas:\n    Money: { type: object, properties: { value: { type: string } } }\n' })
      expect(res.status).toBe(200)
      const changed = await compare(uses.id, before)
      expect({ state: changed.state, breaking: changed.changes.filter((c) => c.breaking).map((c) => [c.place, c.rule, c.message]) }).toEqual({ state: 'compared', breaking: [['Money', 'answer-field-removed', expect.stringContaining('amount')]] })
      expect(slug).toBe('uses-shapes')
    } finally {
      listener.stop(true)
    }
  })

  test('files made to use up memory or time are answered in time', async () => {
    const { specId } = await x.aSpec('Hostile')
    const laughs = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]', ...Array.from({ length: 12 }, (_, i) => `a${i + 1}: &a${i + 1} [${Array(10).fill(`*a${i}`).join(', ')}]`)].join('\n')
    await added(specId, { name: 'laughs.yaml', text: `openapi: 3.1.0\n${laughs}\n` })
    await added(specId, { name: 'deep.yaml', text: `openapi: 3.1.0\nx: ${'['.repeat(100_000)}${']'.repeat(100_000)}\n` })
    await added(specId, { name: 'circle.yaml', text: ordersApi().replace('type: object\n', 'type: object\n      allOf: [{ $ref: "#/components/schemas/Order" }]\n') })
    const memory = process.memoryUsage().rss
    const started = performance.now()
    const checks = await checksOf(specId)
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(process.memoryUsage().rss - memory).toBeLessThan(700 * 1024 * 1024)
    expect(checks.documents.filter((d) => d.kind === 'contract')).toHaveLength(3)
    for (const name of ['laughs.yaml', 'deep.yaml']) expect(checks.findings.filter((f) => f.document === name).length).toBeGreaterThan(0)
    // kept: the second answer takes no run
    const again = performance.now()
    expect((await checksOf(specId)).findings).toEqual(checks.findings)
    expect(performance.now() - again).toBeLessThan(500)
  })
})

describe('replacing the text', () => {
  test('writes the text before and after as versions, changes only the lines that differ, and can be taken back', async () => {
    const { specId } = await x.aSpec('Replaced')
    const first = ordersApi()
    const made = await added(specId, { name: 'api.yaml', text: first })
    const next = first.replace('/orders/{id}', '/orders/{orderId}').replace('name: id', 'name: orderId')
    const res = await x.call(x.owner, 'PUT', `/contracts/${made.id}/text`, { text: next, revision: 1 })
    expect({ status: res.status, error: res.status === 200 ? null : res.body }).toEqual({ status: 200, error: null })
    expect(await textOf(made.id)).toBe(next)
    const versions = (await x.call(x.owner, 'GET', `/documents/${made.id}/versions`)).body.items as Array<{ id: string; kind: string; name: string | null }>
    // (the first one has the test's own clock, so the order says nothing here)
    expect(versions.map((v) => `${v.kind} ${v.name}`).sort()).toEqual(['auto Before replace', 'auto null', 'import null'])
    expect(versions.find((v) => v.name === 'Before replace')!.id).toBe(res.body.beforeVersionId)
    // the same text again changes nothing
    const again = await x.call(x.owner, 'PUT', `/contracts/${made.id}/text`, { text: next, revision: res.body.revision })
    expect(again.body).toEqual({ documentId: made.id, revision: res.body.revision, beforeVersionId: null })
    // the revision of the person who looked at the first text is old now
    const stale = await x.call(x.editor, 'PUT', `/contracts/${made.id}/text`, { text: first, revision: 1 })
    expect({ answer: code(stale), details: stale.body.error.details }).toEqual({ answer: '409 stale_revision', details: { revision: res.body.revision } })
    const back = await x.call(x.owner, 'POST', `/document-versions/${res.body.beforeVersionId}/restore`, { revision: res.body.revision })
    expect(back.status).toBe(200)
    expect(await textOf(made.id)).toBe(first)
  })

  test('two people at once: one is applied, the other is told to look again', async () => {
    const { specId } = await x.aSpec('Race')
    const made = await added(specId, { name: 'api.yaml', text: 'openapi: 3.1.0\n' })
    const both = await Promise.all([x.owner, x.editor].map((who, i) => x.call(who, 'PUT', `/contracts/${made.id}/text`, { text: `openapi: 3.1.0\n# ${i}\n`, revision: 1 })))
    expect(both.map(code).sort()).toEqual(['200', '409 stale_revision'])
    expect(await textOf(made.id)).toBe(`openapi: 3.1.0\n# ${both.findIndex((r) => r.status === 200)}\n`)
  })

  test('what somebody else typed a moment ago, before it has a revision, is not replaced; what the person typed themselves is', async () => {
    const { specId } = await x.aSpec('Just typed')
    const first = 'openapi: 3.1.0\n'
    const next = 'openapi: 3.1.1\n'
    const typed = `${first}# a line\n`
    const justTyped = async (who: Person, name: string) => {
      const made = await added(specId, { name, text: first })
      // what is typed has the time of the database, which the clock of these tests is ahead of
      await x.w.t.admin`update spec_documents set created_at = now() where id = ${made.id}`
      const [stood] = (await x.w.t.admin`select markdown, markdown_sha256 as sha from spec_documents where id = ${made.id}`) as Array<{ markdown: string; sha: string }>
      await applyServerChange(x.A, made.id, { kind: 'import', actorUserId: who.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, typed, kind, 'import'))
      await x.until(async () => (await textOf(made.id)) === typed)
      // as it stands for two seconds after somebody typed: the letters are stored, and the document's row knows nothing of them
      await x.w.t.admin`update spec_documents set revision = 1, markdown = ${stood!.markdown}, markdown_sha256 = ${stood!.sha} where id = ${made.id}`
      return made.id
    }
    const theirs = await justTyped(x.editor, 'theirs.yaml')
    const refused = await x.call(x.owner, 'PUT', `/contracts/${theirs}/text`, { text: next, revision: 1 })
    expect({ answer: code(refused), details: refused.body.error.details }).toEqual({ answer: '409 stale_revision', details: { revision: 2 } })
    expect(((await x.call(x.owner, 'GET', `/documents/${theirs}/versions`)).body.items as Array<{ name: string | null }>).map((v) => v.name)).not.toContain('Before replace')
    // whoever looked again replaces it
    expect((await x.call(x.owner, 'PUT', `/contracts/${theirs}/text`, { text: next, revision: 2 })).status).toBe(200)
    expect(await textOf(theirs)).toBe(next)

    const own = await justTyped(x.owner, 'own.yaml')
    const done = await x.call(x.owner, 'PUT', `/contracts/${own}/text`, { text: next, revision: 1 })
    expect({ status: done.status, error: done.status === 200 ? null : done.body }).toEqual({ status: 200, error: null })
    expect(await textOf(own)).toBe(next)
  })

  test('an edit of the live document is a new revision, byte for byte', async () => {
    const { specId } = await x.aSpec('Live')
    const text = `${ordersApi().replace(/\n/g, '\r\n')}# end`
    const made = await added(specId, { name: 'api.yaml', text })
    const next = text.replace('Orders', 'Bestellungen 🧾')
    await applyServerChange(x.A, made.id, { kind: 'api', actorUserId: x.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, next, kind, 'api'))
    await x.until(async () => (await textOf(made.id)) === next)
    expect((await contractsOf(specId)).items[0]!.revision).toBe(2)
  })
})

describe('comparing', () => {
  test('with a version of it, never with one of another document', async () => {
    const { specId } = await x.aSpec('Compared')
    const made = await added(specId, { name: 'api.yaml', text: ordersApi() })
    const version = await x.nameVersion(made.id, 'Sent to partners')
    const same = await compare(made.id, version)
    expect(same).toEqual(expect.objectContaining({ state: 'compared', breaking: 0, notes: 0, changes: [], omitted: 0, complete: true, routes: { before: 2, after: 2, added: [] } }))
    expect(same.base).toEqual(expect.objectContaining({ kind: 'version', versionId: version, versionKind: 'named', versionName: 'Sent to partners', repository: null }))
    const text = ordersApi().replace('  /orders/{id}:\n', '  /orders/{id}/lines:\n')
    const replaced = await x.call(x.owner, 'PUT', `/contracts/${made.id}/text`, { text, revision: 1 })
    expect(replaced.status).toBe(200)
    const changed = await compare(made.id, version)
    expect({ revision: changed.revision, breaking: changed.breaking, rules: changed.changes.map((c) => c.rule), added: changed.routes.added }).toEqual({ revision: replaced.body.revision, breaking: 1, rules: ['route-removed'], added: ['GET /orders/{id}/lines'] })
    const other = await added(specId, { name: 'other.yaml' })
    expect(code(await x.call(x.owner, 'GET', `/contracts/${other.id}/compare?base=${version}`))).toBe('422 different_documents')
    expect(code(await x.call(x.owner, 'GET', `/contracts/${made.id}/compare?base=${Bun.randomUUIDv7()}`))).toBe('404 not_found')
    expect(code(await x.call(x.owner, 'GET', `/contracts/${made.id}/compare?base=latest`))).toBe('400 validation_failed')
    expect(code(await x.call(x.owner, 'GET', `/contracts/${made.id}/compare`))).toBe('400 validation_failed')
  })

  test('with the text a frozen release holds, and the other contracts as they were in it', async () => {
    const shapes = (fields: string) => `openapi: 3.1.0\ninfo: { title: Shapes, version: "1" }\ncomponents:\n  schemas:\n    Money: { type: object, properties: { ${fields} } }\n`
    const { specId: sharedId, slug } = await x.aSpec('Frozen shapes')
    const { specId } = await x.aSpec('Frozen')
    const shared = await added(sharedId, { name: 'shapes.yaml', text: shapes('amount: { type: integer }') })
    // the longest name a contract can have, beside a spec's id: a release's rows take both
    const long = `${'n'.repeat(94)}.yaml`
    const made = await added(specId, { name: long, text: `openapi: 3.1.0\ninfo: { title: T, version: "1" }\npaths:\n  /a:\n    get:\n      responses:\n        "200":\n          description: ok\n          content:\n            application/json:\n              schema:\n                $ref: "../../${slug}/api/shapes.yaml#/components/schemas/Money"\n` })
    expect(made.releases).toEqual([])
    // newer than the contract's own version, older than the freeze
    x.w.clock.now += 1000
    expect((await x.call(x.owner, 'PUT', `/contracts/${shared.id}/text`, { revision: 1, text: shapes('amount: { type: integer }, currency: { type: string }') })).status).toBe(200)

    const releases = `/spec-projects/${x.projectId}/releases`
    const planned = await x.call(x.owner, 'POST', releases, { name: 'Planned only', kind: 'release' })
    const frozen = await x.call(x.owner, 'POST', releases, { name: 'June "2"', kind: 'release', freeze: true, scope: { type: 'specs', specIds: [sharedId, specId] } })
    expect({ status: frozen.status, error: frozen.status === 201 ? null : frozen.body }).toEqual({ status: 201, error: null })
    const june = frozen.body.release as { id: string; frozenAt: string }
    expect((await contractsOf(specId)).items.map((c) => c.releases)).toEqual([[{ id: june.id, name: 'June "2"', at: june.frozenAt }]])
    const same = await compare(made.id, `release:${june.id}`)
    expect(same).toEqual(expect.objectContaining({ state: 'compared', breaking: 0, notes: 0, changes: [] }))
    expect(same.base).toEqual(expect.objectContaining({ kind: 'release', at: june.frozenAt, release: { id: june.id, name: 'June "2"' }, repository: null }))

    // after the freeze: the shared schema loses a field, and both files get another name
    const revision = SpecContract.parse((await contractsOf(sharedId)).items[0]).revision
    expect((await x.call(x.owner, 'PUT', `/contracts/${shared.id}/text`, { revision, text: shapes('amount: { type: integer }') })).status).toBe(200)
    expect((await x.call(x.owner, 'PATCH', `/contracts/${made.id}`, { name: 'frozen.yaml' })).status).toBe(200)
    const changed = await compare(made.id, `release:${june.id}`, viewer)
    expect({ state: changed.state, breaking: changed.changes.filter((c) => c.breaking).map((c) => [c.rule, c.message]) }).toEqual({ state: 'compared', breaking: [['answer-field-removed', expect.stringContaining('currency')]] })
    // the held shared contract is found by the name it had, also after it was renamed
    expect((await x.call(x.owner, 'PATCH', `/contracts/${shared.id}`, { name: 'forms.yaml' })).status).toBe(200)
    expect((await compare(made.id, `release:${june.id}`)).base?.release?.name).toBe('June "2"')

    // the release reads, compares and exports it as the file it was
    const heldText = `/spec-releases/${june.id}/documents/${shared.id}`
    const read = await x.call(viewer, 'GET', heldText)
    expect(read.body).toMatchObject({ kind: 'contract', name: 'shapes.yaml', path: `.nexgile/specs/${slug}/api/shapes.yaml`, markdown: shapes('amount: { type: integer }, currency: { type: string }') })
    // a contract with the longest name as well, in the list and by itself
    const contents = await x.call(viewer, 'GET', `/spec-releases/${june.id}/contents`)
    expect({ status: contents.status, names: contents.body.documents?.filter((d: { kind: string }) => d.kind === 'contract').map((d: { name: string }) => d.name).sort() }).toEqual({ status: 200, names: [long, 'shapes.yaml'] })
    const readLong = await x.call(viewer, 'GET', `/spec-releases/${june.id}/documents/${made.id}`)
    expect([readLong.status, readLong.body.name]).toEqual([200, long])
    const beside = (await x.call(viewer, 'GET', `/spec-releases/${june.id}/compare?to=current`)).body
    expect(beside.documents.find((d: { documentId: string }) => d.documentId === shared.id)).toMatchObject({ change: 'changed', kind: 'contract', title: 'forms.yaml', fromTitle: 'shapes.yaml', text: true })
    expect((await x.call(viewer, 'GET', `/spec-releases/${june.id}/compare/${shared.id}?to=current`)).body.stats).toMatchObject({ changedLines: 1, addedLines: 0, removedLines: 0 })
    const res = await x.w.app().fetch(`http://localhost:8080/api/v1/orgs/${x.A}/spec-releases/${june.id}/export.zip`, { headers: { cookie: viewer.cookie } })
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
    expect(strFromU8(files[`.nexgile/specs/${slug}/api/shapes.yaml`]!)).toBe(read.body.markdown)
    expect(strFromU8(files['CONTENTS.md']!)).toContain('shapes.yaml (API contract)')

    const later = await added(specId, { name: 'later.yaml' })
    for (const [who, id, base, answer] of [
      [x.owner, later.id, `release:${june.id}`, '404 not_found'],
      [x.owner, made.id, `release:${planned.body.release.id}`, '404 not_found'],
      [x.owner, made.id, `release:${Bun.randomUUIDv7()}`, '404 not_found'],
      [x.owner, made.id, 'release:', '400 validation_failed'],
      [x.owner, made.id, `release:${june.id}x`, '400 validation_failed'],
      [x.stranger, made.id, `release:${june.id}`, '404 not_found'],
    ] as const) expect([base, code(await x.call(who, 'GET', `/contracts/${id}/compare?base=${base}`))]).toEqual([base, answer])
    // a deleted release is no base any more
    expect((await x.call(x.owner, 'DELETE', `/spec-releases/${june.id}`, { reason: 'made for a test' })).status).toBeLessThan(300)
    expect((await contractsOf(specId)).items.map((c) => c.releases)).toEqual([[], []])
    expect(code(await x.call(x.owner, 'GET', `/contracts/${made.id}/compare?base=release:${june.id}`))).toBe('404 not_found')
  })

  test('a contract a release holds is purged 30 days after it was deleted; its text stays in the release, and a contract that refers to it is compared as before', async () => {
    const { specId: sharedId, slug } = await x.aSpec('Purged shapes')
    const { specId } = await x.aSpec('Uses purged shapes')
    const text = 'openapi: 3.1.0\ninfo: { title: Shapes, version: "1" }\ncomponents:\n  schemas:\n    Money: { type: object, properties: { amount: { type: integer } } }\n'
    const shared = await added(sharedId, { name: 'shapes.yaml', text })
    const uses = await added(specId, { name: 'uses.yaml', text: `openapi: 3.1.0\ninfo: { title: T, version: "1" }\npaths:\n  /a:\n    get:\n      responses:\n        "200":\n          description: ok\n          content:\n            application/json:\n              schema:\n                $ref: "../../${slug}/api/shapes.yaml#/components/schemas/Money"\n` })
    const frozen = await x.call(x.owner, 'POST', `/spec-projects/${x.projectId}/releases`, { name: 'Before the purge', kind: 'baseline', freeze: true })
    expect(frozen.status).toBe(201)
    const release = frozen.body.release.id as string
    const unheld = await added(sharedId, { name: 'unheld.yaml' })
    for (const id of [shared.id, unheld.id]) expect((await x.call(x.owner, 'DELETE', `/contracts/${id}`)).status).toBe(204)
    const day = 86_400_000
    expect(await purgeSpecs(x.w.t.db, x.w.clock.now - day)).toMatchObject({ kept: 0 })
    expect(await x.w.t.admin`select id from spec_documents where id in (${shared.id}, ${unheld.id})`).toHaveLength(2)
    // (documents that earlier tests deleted go too)
    expect(await purgeSpecs(x.w.t.db, x.w.clock.now + 31 * day)).toMatchObject({ specs: 0, kept: 1 })
    expect(await x.w.t.admin`select id from spec_documents where id in (${shared.id}, ${unheld.id})`).toHaveLength(0)
    const held = (await x.w.t.admin`select v.markdown from spec_release_documents h join spec_document_versions v on v.id = h.version_id where h.release_id = ${release} and h.document_id = ${shared.id}`) as Array<{ markdown: string }>
    expect(held).toEqual([{ markdown: text }])
    expect((await contractsOf(sharedId)).items).toEqual([])
    // the shared file is gone from the project now, so the field a client read is not described any more
    const result = await compare(uses.id, `release:${release}`)
    expect({ state: result.state, base: result.base?.release?.name }).toEqual({ state: 'compared', base: 'Before the purge' })
    // the name is free again
    await added(sharedId, { name: 'shapes.yaml', text })
    expect(await compare(uses.id, `release:${release}`)).toMatchObject({ state: 'compared', breaking: 0, changes: [] })
  })

  test('with its file in the repository, and the files that one refers to', async () => {
    const { specId } = await x.aSpec('Repository compared')
    const made = await added(specId, { name: 'orders.yaml', text: ordersApi() })
    expect((await compare(made.id, 'repository')).state).toBe('no_repository_file')
    const path = 'apis/orders.yaml'
    const set = await x.call(x.owner, 'PATCH', `/contracts/${made.id}`, { repository: { repositoryId: x.repositoryId, path } })
    expect({ status: set.status, repository: set.body.repository }).toEqual({ status: 200, repository: { repositoryId: x.repositoryId, path } })
    const missing = await compare(made.id, 'repository')
    expect({ state: missing.state, path: missing.base?.repository?.path }).toEqual({ state: 'repository_file_missing', path })
    const head = await x.commit({ [path]: ordersApi().replace('$ref: "#/components/schemas/Order"', '$ref: "../shared/order.yaml#/components/schemas/Order"'), 'shared/order.yaml': 'openapi: 3.1.0\ninfo: { title: Shared, version: "1" }\ncomponents:\n  schemas:\n    Order: { type: object, required: [id], properties: { id: { type: string }, note: { type: string } } }\n' })
    const result = await compare(made.id, 'repository')
    expect(result.base).toEqual(expect.objectContaining({ kind: 'repository', repository: { repositoryId: x.repositoryId, fullName: 'octo-org/alpha', path, branch: 'main', commitSha: head } }))
    // the repository's order has a note the contract no longer gives
    expect({ state: result.state, breaking: result.changes.filter((c) => c.breaking).map((c) => c.message) }).toEqual({ state: 'compared', breaking: [expect.stringContaining('note')] })
    expect((await x.call(x.owner, 'PATCH', `/contracts/${made.id}`, { repository: null })).body.repository).toBeNull()
  })

  test('a text that cannot be read, or of the other standard, is said and never called breaking', async () => {
    const { specId } = await x.aSpec('Unreadable')
    const made = await added(specId, { name: 'api.yaml', text: ordersApi() })
    const good = await x.nameVersion(made.id, 'Good')
    const broken = await x.call(x.owner, 'PUT', `/contracts/${made.id}/text`, { text: 'openapi: [', revision: 1 })
    expect(await compare(made.id, good)).toEqual(expect.objectContaining({ state: 'unreadable', breaking: 0, changes: [] }))
    const bad = await x.nameVersion(made.id, 'Bad')
    const events = await x.call(x.owner, 'PUT', `/contracts/${made.id}/text`, { text: 'asyncapi: 3.0.0\ninfo: { title: E, version: "1" }\nchannels: {}\n', revision: broken.body.revision })
    expect(events.status).toBe(200)
    expect((await compare(made.id, bad)).state).toBe('base_unreadable')
    expect((await compare(made.id, good)).state).toBe('other_format')
  })
})
