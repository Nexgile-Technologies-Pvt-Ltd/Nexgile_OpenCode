/**
 * What an entry of the audit log about Specs is about, in words (QAL, #2522; named-in-specs.ts, migration 0854_audit_names_of_specs.sql), on PostgreSQL and through the routes:
 * the names of today, of what is deleted and from before a rename, for the eyes of whoever asks, and what is kept of them. specs/__tests__/every-change.integration.ts asks
 * every route for it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AuditEventsPage, AuditThings, type AuditEventSummary, type KnowledgeTreePage } from '@nexgile/platform-client'
import { treeWorld, type TreeWorld } from '../../knowledge/tree/__tests__/world.ts'
import { purgeSpecs } from '../../specs/jobs.ts'
import type { Who } from '../../specs/private-areas/__tests__/world.ts'
import { SPECS_RETENTION_DAYS } from '../../specs/store.ts'
import { NAMED_IN_SPECS } from '../named-in-specs.ts'
import { sealAll } from '../sealer.ts'

setDefaultTimeout(120_000)

/** `owner` looks after all projects of the organisation; `nora` reads the log too and has a role in no project; `pia` reads it and is an Editor of "Shop", which is private. */
let t: TreeWorld
let shop = ''
beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents', 'specs.areas'] })
  shop = t.project.id
  await t.w.t.admin`update memberships set auditor = true where org_id = ${t.A} and user_id in (${t.P.nora.userId}, ${t.P.pia.userId})`
}, 120_000)
afterAll(() => t?.close(), 60_000)
beforeEach(() => {
  t.w.clock.now += 3_601_000
})

const ok = async <T = Record<string, unknown> & { id: string }>(who: Who, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: object): Promise<T> => {
  const answer = await t.call(who, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${answer.text.slice(0, 400)}`)
  return answer.body as T
}
const entries = async (who: Who, filters: Record<string, string>): Promise<AuditEventSummary[]> =>
  AuditEventsPage.parse(await ok(who, 'GET', t.org(`/audit-events?${new URLSearchParams({ limit: '100', ...filters })}`))).items
/** What the entries about a thing say, oldest first: the action, and the name of the target. */
const about = async (who: Who, id: string): Promise<unknown[][]> => (await entries(who, { targetId: id })).reverse().map(({ action, target, names }) => [action, names?.[target!.id] ?? null])
const last = async (who: Who, id: string) => (await about(who, id)).at(-1)![1]
const things = async (who: Who, q: string) => AuditThings.parse(await ok(who, 'GET', t.org(`/audit-events/things?${new URLSearchParams({ q })}`))).items.map(({ id, named }) => [id, named])
const kept = async (id: string) => (await t.w.t.admin`select name, is_gone from audit_names where id = ${id} order by until`) as Array<{ name: string; is_gone: boolean }>
const project = async (name: string, key: string, visibility: 'private' | 'organisation') => (await ok('owner', 'POST', t.org('/spec-projects'), { name, key, visibility })).id
const spec = async (projectId: string, name: string) => (await ok('owner', 'POST', t.of(projectId, '/specs'), { name, type: 'feature', flow: 'requirements-first' })).id
/** What has waited long enough in the bin is deleted for good. */
const purge = async () => {
  const purged = await purgeSpecs(t.w.t.db, t.w.clock.now + (SPECS_RETENTION_DAYS + 1) * 86_400_000)
  expect(purged.failed).toEqual([])
  return purged
}
const file = async (who: Who, targetId: string) => {
  await sealAll(t.w.t.db, { budgetMs: 20_000 })
  const range = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString() }
  return (await t.call(who, 'POST', t.org('/audit-events/export'), { format: 'csv', ...range, filters: { targetId } })).text
}

describe('the names of what an entry about Specs is about', () => {
  test('a spec that got another name, went into the bin and was deleted for good: each entry says what it was called then and last', async () => {
    const id = await spec(shop, 'Pay by card')
    const [requirements] = (await t.w.t.admin`select id from spec_documents where spec_id = ${id} and kind = 'requirements'`) as [{ id: string }]
    await ok('owner', 'PATCH', t.org(`/specs/${id}`), { title: 'Pay by card or voucher' })
    const named = (more: object) => [['specs.spec.created', { name: 'Pay by card or voucher', was: 'Pay by card', ...more }], ['specs.spec.updated', { name: 'Pay by card or voucher', was: 'Pay by card', ...more }]]
    expect(await about('owner', id)).toEqual(named({}))
    await ok('owner', 'DELETE', t.org(`/specs/${id}`))
    const gone = [...named({ isGone: true }), ['specs.spec.deleted', { name: 'Pay by card or voucher', isGone: true }]]
    expect(await about('owner', id)).toEqual(gone)
    expect(await file('owner', id)).toContain('Pay by card or voucher')
    expect((await purge()).specs).toBe(1)
    expect(await about('owner', id)).toEqual(gone)
    expect(await kept(id)).toEqual([{ name: 'Pay by card', is_gone: false }, { name: 'Pay by card or voucher', is_gone: true }])
    // a document has the name of its spec, also when both go together
    expect(await kept(requirements.id)).toEqual([{ name: 'Pay by card or voucher: Requirements', is_gone: true }])
  })

  test('a ticket and a test case: with the number that people know them by', async () => {
    const ticket = await ok<{ id: string; key: string }>('pia', 'POST', t.of(shop, '/work-items'), { title: 'Print the label' })
    expect(await last('owner', ticket.id)).toEqual({ name: `${ticket.key} Print the label` })
    await ok('owner', 'DELETE', t.org(`/work-items/${ticket.key}`))
    expect(await last('owner', ticket.id)).toMatchObject({ name: `${ticket.key} Print the label` })

    const { testCase: kase } = await ok<{ testCase: { id: string; number: number; version: number } }>('pia', 'POST', t.of(shop, '/test-cases'), { title: 'A label is printed', steps: [{ action: 'Press Print', expected: 'A label comes out' }] })
    await ok('pia', 'PATCH', t.org(`/test-cases/${kase.id}`), { version: kase.version, title: 'Two labels are printed' })
    expect((await about('owner', kase.id))[0]![1]).toEqual({ name: `TC-${kase.number} Two labels are printed`, was: `TC-${kase.number} A label is printed` })
    await ok('owner', 'DELETE', t.org(`/test-cases/${kase.id}`))
    expect(await last('owner', kase.id)).toEqual({ name: `TC-${kase.number} Two labels are printed`, isGone: true })
  })

  test('a project that the reader may not open: neither it nor what is in it has a name, in the list, in the search and in the file; with a role there it has', async () => {
    const id = await spec(shop, 'Dismissals in spring')
    for (const who of ['owner', 'pia'] as const) expect(await last(who, id)).toEqual({ name: 'Dismissals in spring' })
    expect((await entries('pia', { targetId: id }))[0]!.names![shop]).toEqual({ name: 'Shop' })
    const list = await entries('nora', { targetId: id })
    expect(list).toHaveLength(1)
    expect(list[0]!.names![id]).toBeUndefined()
    expect(list[0]!.names![shop]).toBeUndefined()
    // what it was called before is no way in either
    await ok('owner', 'PATCH', t.org(`/specs/${id}`), { title: 'Dismissals in summer' })
    expect(JSON.stringify(await entries('nora', { targetId: id }))).not.toContain('Dismissals')
    expect(await things('nora', 'dismissals')).toEqual([])
    expect(await things('nora', id)).toEqual([])
    expect(await file('nora', id)).not.toContain('Dismissals')
    expect(await things('pia', 'dismissals in spring')).toEqual([[id, { name: 'Dismissals in summer', was: 'Dismissals in spring' }]])
    expect(await things('owner', 'summer')).toEqual([[id, { name: 'Dismissals in summer' }]])

    await ok('owner', 'PUT', t.of(shop, `/members/${t.P.nora.userId}`), { role: 'viewer' })
    expect((await about('nora', id))[0]![1]).toEqual({ name: 'Dismissals in summer', was: 'Dismissals in spring' })
    await ok('owner', 'DELETE', t.of(shop, `/members/${t.P.nora.userId}`))
    expect(await last('nora', id)).toBeNull()
  })

  test('a role on a part of a project opens the pages of the part, and no name in the log: not of the rest, and not of the part', async () => {
    const feature = (title: string) => ok('owner', 'POST', t.of(shop, '/documents'), { kind: 'feature', name: title.toLowerCase(), title })
    const [shipping, pricing] = [await feature('Shipping'), await feature('Pricing')]
    for (const one of [shipping, pricing]) await ok('owner', 'PATCH', t.org(`/documents/${one.id}`), { title: `${one.title as string} and more` })
    await ok('owner', 'PUT', t.of(shop, `/area-members/${t.P.nora.userId}`), { role: 'viewer', documentIds: [shipping.id] })
    expect(await last('owner', pricing.id)).toMatchObject({ name: 'Pricing and more' })
    for (const id of [shipping.id, pricing.id]) expect(JSON.stringify(await entries('nora', { targetId: id }))).not.toMatch(/Shipping|Pricing|Shop/)
    for (const word of ['shipping', 'pricing']) expect(await things('nora', word)).toEqual([])
    await ok('owner', 'DELETE', t.of(shop, `/area-members/${t.P.nora.userId}`))
  })

  test("somebody's private area: its person reads the names there, and nobody else, whatever they look after", async () => {
    const area = await t.areaOf(t.P.pia)
    const page = await t.page('Salary of Eddie', null, { placeId: area })
    const folder = await t.folder('Wages', null, area)
    for (const id of [page.file.id, folder]) {
      expect((await entries('pia', { targetId: id })).length).toBeGreaterThan(0)
      expect(JSON.stringify(await entries('pia', { targetId: id }))).toMatch(/Salary of Eddie|Wages/)
      for (const who of ['owner', 'nora'] as const) expect(JSON.stringify(await entries(who, { targetId: id }))).not.toMatch(/Salary|Wages/)
    }
    await ok('pia', 'DELETE', t.org(`/knowledge-folders/${folder}`))
    expect(await kept(folder)).toEqual([])
    expect(await things('owner', 'wages')).toEqual([])
  })

  test('a page of Knowledge that only some may read, and the folder below it', async () => {
    const page = await t.page('Dismissal plan')
    const below = await t.page('Names of the plan', { fileId: page.file.id })
    const folder = (await t.folderOf(page.file.id))!
    expect(await things('owner', 'dismissal plan')).toContainEqual([page.file.id, { name: 'Dismissal plan' }])
    await onlyFor(page, 'lead')
    for (const id of [page.file.id, below.file.id, folder]) expect(JSON.stringify(await entries('owner', { targetId: id }))).not.toMatch(/Dismissal plan|Names of the plan/)
    expect(await things('owner', 'dismissal plan')).toEqual([])
    expect(await things('owner', 'names of the plan')).toEqual([])
  })
})

/** From now on only these people read the page. */
async function onlyFor(page: KnowledgeTreePage, ...people: Who[]): Promise<void> {
  const list = crypto.randomUUID()
  await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, 'Contract', 'contract', true, ${`{${page.file.id}}`}::uuid[])`
  for (const who of people) await t.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P[who].userId})`
}

describe('what is kept of them', () => {
  test('a project that everybody could open keeps its own name when it is deleted for good, and a private one nothing; what was in them goes with them', async () => {
    const [open, shut] = [await project('Invoices', 'INV', 'organisation'), await project('Merger', 'MRG', 'private')]
    for (const id of [open, shut]) await ok('owner', 'PATCH', t.of(id), { name: id === open ? 'Invoices 2' : 'Merger 2' })
    const [inOpen, inShut] = [await spec(open, 'Send an invoice'), await spec(shut, 'Buy the other one')]
    for (const id of [inOpen, inShut]) await ok('owner', 'PATCH', t.org(`/specs/${id}`), { title: 'Something else' })
    expect(await last('nora', open)).toEqual({ name: 'Invoices 2', was: 'Invoices' })
    expect(await last('nora', shut)).toBeNull()
    for (const id of [open, shut]) await ok('owner', 'DELETE', t.of(id))
    expect(await last('nora', open)).toEqual({ name: 'Invoices 2', isGone: true })
    expect((await purge()).projects).toBe(2)
    expect(await kept(open)).toEqual([{ name: 'Invoices 2', is_gone: true }])
    expect(await last('nora', open)).toEqual({ name: 'Invoices 2', isGone: true })
    for (const id of [shut, inOpen, inShut]) {
      expect(await kept(id)).toEqual([])
      expect((await about('owner', id)).every(([, named]) => named === null)).toBe(true)
    }
  })

  test('not the words of customers, not what a file was called that somebody deleted, and not a list of demands that only some people see', async () => {
    const page = await t.page('Forget me')
    await t.remove({ fileId: page.file.id })
    await ok('pia', 'DELETE', t.org(`/knowledge/${(await t.page('Forget me too')).file.id}`))
    const lists = [crypto.randomUUID(), crypto.randomUUID()]
    for (const [i, id] of lists.entries()) {
      await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited) values (${id}, ${t.A}, ${shop}, ${`Contract ${i}`}, 'contract', ${i === 1})`
      await t.w.t.admin`delete from demand_lists where id = ${id}`
    }
    expect(await kept(lists[0]!)).toEqual([{ name: 'Contract 0', is_gone: true }])
    expect(await kept(lists[1]!)).toEqual([])
    expect(await t.w.t.admin`select name from audit_names where name like 'Forget me%'`).toHaveLength(0)
  })

  test('a requirement of the quality list that the organisation wrote keeps its name; one of the product that it changed is as it was again', async () => {
    const entry = (name: object) => ({ topic: 'cost', name, systems: ['web_shop'], question: 'What may it cost?', sentence: { en: 'THE {system} SHALL cost at most {cost} EUR per month' }, blanks: [{ id: 'cost', label: 'Euros a month', kind: 'number', example: '200' }], usual: [], proof: 'The invoice.' })
    const { entryId } = await ok<{ entryId: string }>('owner', 'POST', t.org('/quality-entries'), { entry: entry({ en: 'What it costs', de: 'Was es kostet' }) })
    await ok('owner', 'PUT', t.org(`/quality-entries/${entryId}`), { revision: 1, hidden: false, entry: entry({ en: 'Costs a month', de: 'Was es kostet' }) })
    expect((await about('nora', entryId))[0]![1]).toEqual({ name: 'Costs a month', was: 'What it costs' })
    await ok('owner', 'DELETE', t.org(`/quality-entries/${entryId}`))
    expect(await last('nora', entryId)).toEqual({ name: 'Costs a month', isGone: true })

    await ok('owner', 'PUT', t.org('/quality-entries/answer-time'), { revision: 0, hidden: true, entry: null })
    await ok('owner', 'DELETE', t.org('/quality-entries/answer-time'))
    expect(await last('nora', 'answer-time')).toBeNull()
  })

  test('of every kind of thing that the log names, unless it is said here why not: a new table needs its triggers', async () => {
    const NOT_KEPT: Record<string, string> = {
      knowledge_files: 'somebody may have deleted one to have it forgotten',
      spec_attachments: 'the same',
      feedback_items: 'the words of a customer',
      library_skills: 'a skill of the library is never deleted for good',
      repositories: 'one is taken out of a project and not deleted; that of an import goes with the import, whose name is kept',
      spec_project_repositories: 'the same: the entry names the repository too, which is still there',
      design_standards: 'a file of Knowledge',
    }
    const without: Record<string, string> = {}
    for (const [kind, named] of Object.entries(NAMED_IN_SPECS)) {
      // the tables that it is read from: the thing itself, and for some its project or its spec
      const tables = await t.w.t.db.withOrg(t.A, async (tx) => {
        const { from } = named(tx, shop)
        const [{ plan }] = (await tx.sql`explain (format json) select * from ${from} t limit 1`.then((rows) => rows.map((row) => ({ plan: JSON.stringify(row) })))) as [{ plan: string }]
        return [...new Set([...plan.replaceAll('\\"', '"').matchAll(/"Relation Name": ?"([a-z_]+)"/g)].map(([, name]) => name!))]
      }, { userId: t.P.owner.userId })
      const triggers = (await t.w.t.admin`select tgname as name from pg_trigger where tgrelid::regclass::text = any(${`{${tables.join(',')}}`}::text[]) and tgname like 'audit_name_keep%'`) as Array<{ name: string }>
      if (triggers.length === 0) without[tables[0]!] = kind
    }
    expect(Object.keys(without).sort()).toEqual(Object.keys(NOT_KEPT).sort())
  })

  test('nobody who is served by the app writes them, and a change that changes no name keeps none', async () => {
    const id = await spec(shop, 'Quiet')
    await ok('owner', 'PATCH', t.org(`/specs/${id}`), { title: 'Quiet' })
    expect(await kept(id)).toEqual([])
    const write = t.w.t.db.withOrg(t.A, (tx) => tx.sql`insert into audit_names (org_id, id, until, name, is_gone) values (${t.A}, ${id}, now(), 'Loud', false)`, { userId: t.P.owner.userId })
    await expect(write).rejects.toThrow()
  })
})
