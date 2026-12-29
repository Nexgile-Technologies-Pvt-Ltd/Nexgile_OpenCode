/**
 * KNW-2 (#1941) on PostgreSQL: nobody learns by any way what is below a page that they may not open.
 *
 * Pia alone may open the page "Zarquon". Below it she writes pages, files, comments, a suggestion and a version, all with that word in
 * them. Then an Owner of the organisation, an Admin, an Owner of the project and an Editor of it look everywhere: at every route that
 * reads, with the ids of what is there for everybody and with those of hers; as a program that is connected for them; and at an open
 * page's events, their notices and emails.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgeTreePage } from '@nexgile/platform-client'
import { lookingAt, type Open } from '../../../specs/private-areas/__tests__/looking.ts'
import { SECRET, type NoteFile, type Who } from '../../../specs/private-areas/__tests__/world.ts'
import { treeWorld, type TreeWorld } from './world.ts'

setDefaultTimeout(120_000)

const LOOKING = ['owner', 'admin', 'lead', 'eddie'] as const satisfies readonly Who[]

let t: TreeWorld
const open = {} as Open
const everybodys = lookingAt(() => t, open)
let head: KnowledgeTreePage
let below: KnowledgeTreePage
let inside: string

const ok = async (who: Who, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) => {
  const res = await t.call(who, method, path, body)
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${res.text}`)
  return res.body
}

beforeAll(async () => {
  t = await treeWorld({ on: ['specs.knowledge_documents'] })
  const { lead, pia, eddie } = t.P
  const shop = t.project.id
  open.folder = await t.folder('Transport', null, shop, 'lead')
  open.file = await t.upload(lead, shop, 'offer.md', '# Offer\n\nThe parcels arrive on Monday.\n', open.folder)
  open.twin = await t.upload(lead, shop, 'offer of last year.md', '# Offer\n\nThe parcels arrive on Tuesday.\n')
  open.note = await t.note(lead, shop, 'Talk.md', '# Talk\n\nWe said that parcels go by train.\n')
  open.feature = (await ok('lead', 'POST', t.of(shop, '/documents'), { kind: 'feature', name: 'delivery', title: 'Delivery' })).id
  const spec = await ok('lead', 'POST', t.of(shop, '/specs'), { name: 'Delivery on Monday', type: 'feature' })
  open.spec = { id: (spec.spec ?? spec).id, slug: (spec.spec ?? spec).slug }
  const item = await ok('lead', 'POST', t.of(shop, '/work-items'), { title: 'Count the parcels' })
  open.item = (item.item ?? item).key

  // it is hers alone before there is a word in it
  head = await t.page('Contract', null, { markdown: '' })
  const list = crypto.randomUUID()
  await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${shop}, 'Contract', 'contract', true, ${`{${head.file.id}}`}::uuid[])`
  await t.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${pia.userId})`

  below = await t.page(`${SECRET} prices`, { fileId: head.file.id }, { markdown: `# ${SECRET}\n\nThe parcels of ${SECRET} cost less. See [Talk](/documents/${open.note.documentId}) and ${open.item}.\n` })
  await t.page(`${SECRET} more`, { fileId: below.file.id }, { markdown: `As in [the prices](/documents/${below.documentId}), parcels and ${SECRET}.` })
  await t.upload(pia, shop, `${SECRET} offer.md`, `# Offer\n\n${SECRET} for all parcels.\n`, below.folderId!)
  inside = await t.folder(`${SECRET} folder`, below.folderId)
  await ok('pia', 'PATCH', t.org(`/knowledge/${head.file.id}`), { name: `${SECRET} contract` })
  const threads = t.org(`/documents/${below.documentId}/comment-threads`)
  await ok('pia', 'POST', threads, { anchor: { type: 'document' }, body: `Is ${SECRET} too early?` })
  const mention = await t.call('pia', 'POST', threads, { anchor: { type: 'document' }, body: `@[Eddie](user:${eddie.userId}) look at ${SECRET}` })
  expect([201, 422]).toContain(mention.status)
  await ok('pia', 'POST', t.org(`/documents/${below.documentId}/suggestions`), { kind: 'insert', anchor: { quote: { exact: 'cost less', prefix: '', suffix: '' } }, text: `, says ${SECRET}` })
  await ok('pia', 'POST', t.org(`/documents/${below.documentId}/versions`), { name: `${SECRET} one` })
  await t.write(below.documentId!, `# Prices\n\n${SECRET} again, with parcels.\n`, pia)
  await t.runJobs()
}, 180_000)
afterAll(() => t?.close(), 60_000)

const saying = (seen: ReadonlyMap<string, string>) => [...seen].filter(([, text]) => text.includes(SECRET)).map(([id, text]) => `${id}: …${text.slice(Math.max(0, text.indexOf(SECRET) - 120), text.indexOf(SECRET) + 60)}…`)

test('no list, no search, no count by name, no event and no notice tells anybody else', async () => {
  expect((await ok('pia', 'GET', t.org(`/knowledge/${below.file.id}`))).file.name).toBe(`${SECRET} prices`)
  const streams = await Promise.all(LOOKING.map((who) => everybodys.listen(who)))
  await ok('pia', 'POST', t.org(`/documents/${below.documentId}/comment-threads`), { anchor: { type: 'document' }, body: `${SECRET} again` })
  await ok('lead', 'POST', t.org(`/documents/${open.note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: 'By train?' })
  await t.until(() => streams.every((s) => s.text().includes('data:')), 'the event of a comment for everybody')
  const seen = await everybodys.lookEverywhere(LOOKING)
  for (const [i, who] of LOOKING.entries()) {
    expect({ who, told: saying(seen[who]) }).toEqual({ who, told: [] })
    expect({ who, heard: streams[i]!.text().includes(SECRET) }).toEqual({ who, heard: false })
    await streams[i]!.close()
  }
  for (const who of ['owner', 'eddie'] as const) expect({ who, told: saying(await everybodys.toolsOf(t.P[who])) }).toEqual({ who, told: [] })
  const told = (await t.w.t.admin`select user_id as "userId", type, payload::text as payload from notifications where payload::text like ${`%${SECRET}%`} and user_id <> ${t.P.pia.userId}`) as unknown[]
  expect(told).toEqual([])
  expect((await t.w.t.admin`select 1 from email_outbox e where to_jsonb(e)::text like ${`%${SECRET}%`} and to_jsonb(e)::text not like ${`%${t.P.pia.userId}%`}`) as unknown[]).toEqual([])
})

test('every route that is asked with the id of the page, its document or its folder answers as for one that is not there', async () => {
  const hers = lookingAt(() => t, { ...open, note: { ...below.file, documentId: below.documentId! } as unknown as NoteFile })
  const nobodys = lookingAt(() => t, { ...open, note: { ...below.file, id: crypto.randomUUID(), documentId: crypto.randomUUID() } as unknown as NoteFile })
  const [answers, missing] = [await hers.lookEverywhere(['owner', 'eddie']), await nobodys.lookEverywhere(['owner', 'eddie'])]
  for (const who of ['owner', 'eddie'] as const) {
    const about = [...answers[who]].filter(([id]) => id.endsWith(' of the note'))
    expect(about.length).toBeGreaterThan(30)
    const other = about.filter(([id, text]) => text.slice(0, 3) !== missing[who].get(id)!.slice(0, 3) || text.includes(SECRET)).map(([id, text]) => `${id}: ${text.slice(0, 160)}`)
    expect({ who, other }).toEqual({ who, other: [] })
  }
  // and it is all there for her
  const own = (await hers.lookEverywhere(['pia'])).pia
  expect([...own].filter(([id, text]) => id.endsWith(' of the note') && text.startsWith('200')).length).toBeGreaterThan(15)
})

test('a folder that she deletes there, empty or with a page in it, is nobody else\'s news, and one that everybody could see is', async () => {
  const history = async (who: Who) => (await ok(who, 'GET', t.of(t.project.id, '/activity?limit=50'))).items as { verb: string; objectType: string; objectId: string; about?: { name: string } }[]
  const deleted = async (id: string, who: Who) => {
    const res = await t.remove({ folderId: id }, { who })
    if (res.status !== 201) throw new Error(JSON.stringify(res))
    return res.body.deletion.id
  }
  const empty = await deleted(inside, 'pia')
  const full = await t.folder(`${SECRET} box`, below.folderId)
  await t.page(`${SECRET} in the box`, { folderId: full })
  const withPage = await deleted(full, 'pia')
  const seen = await deleted(await t.folder('Old transport', null, t.project.id, 'lead'), 'lead')
  await t.runJobs()
  const names = (items: Awaited<ReturnType<typeof history>>, ids: string[]) => ids.map((id) => items.find((one) => one.objectType === 'knowledge_deletion' && one.objectId === id)?.about?.name ?? null)
  expect(names(await history('pia'), [empty, withPage, seen])).toEqual([`${SECRET} folder`, `${SECRET} box`, 'Old transport'])
  const after = await everybodys.lookEverywhere(LOOKING)
  for (const who of LOOKING) {
    expect({ who, names: names(await history(who), [empty, withPage, seen]) }).toEqual({ who, names: [null, null, 'Old transport'] })
    expect({ who, told: saying(after[who]) }).toEqual({ who, told: [] })
  }

  // a page that is closed goes with the folder around it, and so does what was below it: all that was in there is nobody else's any more
  const around = await t.folder('Old contracts')
  const closed = await t.page('Terms', { folderId: around }, { markdown: '' })
  const list = crypto.randomUUID()
  await t.w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${t.A}, ${t.project.id}, 'Terms', 'contract', true, ${`{${closed.file.id}}`}::uuid[])`
  await t.w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${t.A}, ${list}, ${t.P.pia.userId})`
  await t.page(`${SECRET} terms`, { fileId: closed.file.id }, { markdown: `${SECRET} for parcels` })
  const together = await deleted(around, 'pia')
  await t.runJobs()
  expect(names(await history('pia'), [together])).toEqual(['Old contracts'])
  const later = await everybodys.lookEverywhere(LOOKING)
  for (const who of LOOKING) {
    expect({ who, names: names(await history(who), [together]) }).toEqual({ who, names: [null] })
    expect({ who, told: saying(later[who]) }).toEqual({ who, told: [] })
  }
  // and it is hers again, below the page, as it was
  expect((await t.bringBack(together)).status).toBe(200)
  expect(await t.names(null, 'pia')).toContain('Old contracts (1)')
  expect(await t.names(null, 'lead')).toContain('Old contracts')
})
