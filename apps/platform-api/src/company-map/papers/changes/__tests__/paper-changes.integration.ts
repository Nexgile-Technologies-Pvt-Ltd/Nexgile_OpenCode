/**
 * What happens to the entries of the company map when a document of Knowledge changes on which they rest (DRF-3, #2448): each sentence is looked for in the new text, a person is asked for seven days,
 * and after that the entry gives no answer until somebody has looked. Who may not open the document hears that there is a question, and no word of it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CompanyMapPaperChangesAnswered, CompanyMapPaperChangesList, type CompanyMapPaperChanges } from '@nexgile/platform-client'
import { readByOnly } from '../../../../../test/helpers/knowledge-file.ts'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { memberNow } from '../../../../authz/own-roles.ts'
import { keepText } from '../../../../knowledge/version-texts.ts'
import { addPaper, newText } from '../../../drafting/__tests__/papers-world.ts'
import type { DraftWorld } from '../../../drafting/__tests__/draft-world.ts'
import { putFinds } from '../../../drafts.ts'
import { type WatchWorld, watchWorld } from '../../../watch/__tests__/watch-world.ts'
import { lookAtAll } from '../../../watch/jobs.ts'
import { lookAtPaper } from '../look.ts'

const DAY = 86_400_000
const CUSTOMER = 'An active customer is a company with a paid order within the last 24 months.'
const CANCELLED = 'A cancelled order is one that was taken back before it left the warehouse.'
const PALLET = 'A pallet is what sixty boxes stand on.'
const TEXT = `# Sales\n\n${CUSTOMER}\n\n${CANCELLED}\n\n# Warehouse\n\n${PALLET}\n`

let w: WatchWorld
let file: string
let count = 0
let ref = ''
beforeAll(async () => {
  w = await watchWorld('papers')
  await w.flag('specs.source_changes', true)
}, 120_000)
afterAll(async () => { await w?.w.close() }, 60_000)
const world = () => ({ x: { w: w.w, A: w.A }, P: { owner: w.owner, admin: w.admin, editor: w.editor, viewer: w.viewer } }) as unknown as DraftWorld

/** An entry whose sentence is from this document, as a draft writes it. */
async function drafted(entries: Record<string, string | null>, { owner, of = file, as = ref, from = 3 }: { owner?: Person; of?: string; as?: string; from?: number } = {}): Promise<void> {
  await w.inA(async (tx) => {
    const viewer = { userId: w.editor.userId, standing: (await memberNow(tx, w.editor.userId))!, isPerson: false }
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
    const finds = Object.entries(entries).map(([id, quote], at) => ({ kind: 'word' as const, content: { id, title: id, description: `What ${id} means here.`, source: [{ kind: 'document' as const, ref: as, ...(quote !== null && { quote, place: `page ${from + at}` }) }] } }))
    const put = await putFinds(w.env, tx, act, viewer, { from: 'agent', finds: finds as never, documents: { [as]: of }, standing: { owner: `person:${(owner ?? w.editor).email}`, valid: { from: '2026-01-01', until: null } }, writer: null })
    expect(put.placed).toEqual(Object.keys(entries).map((id) => `word/${id}`))
  })
}
const newVersion = async (text: string, of = file) => {
  const [{ version }] = (await w.sql`select current_version as version from knowledge_files where id = ${of}`) as unknown as [{ version: number }]
  await w.inA((tx) => tx.readFilesAs('platform', () => keepText(tx, { fileId: of, version: version + 1 })))
  await newText(world(), of, text)
}
const changes = async (who: Person = w.admin): Promise<CompanyMapPaperChanges[]> => CompanyMapPaperChangesList.parse((await w.w.call(who, 'GET', w.url('/paper-changes'))).body).items
/** Each change in a line: what it is, how it stands, and the entries that it hits. */
const lines = async (who: Person = w.admin) => (await changes(who)).flatMap(({ name, changes: all }) => all.map(({ code, state, hits, answers }) => `${name ?? '?'}: ${code} ${state} ${hits.entries.map(({ id }) => id).join('+')} ${answers.join()}`.trim()))
const say = async (is: 'right' | 'again', who: Person = w.admin, pick: (one: CompanyMapPaperChanges['changes'][number]) => boolean = () => true) => {
  const [paper] = await changes(who)
  return w.w.call(who, 'POST', w.url(`/paper-changes/${paper!.paper}`), { mark: paper!.mark, answers: paper!.changes.filter(pick).map(({ id }) => ({ id, is })) })
}
const said = async (is: 'right' | 'again', who?: Person, pick?: Parameters<typeof say>[2]) => { const { status, body, text } = await say(is, who, pick); expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)]); return CompanyMapPaperChangesAnswered.parse(body) }
const key = (id: string) => `word/${id}`
/** The job of a minute. */
const look = () => { w.pass(1_000); return lookAtAll(w.env) }

let [customer, cancelled, pallet] = ['', '', '']
beforeEach(async () => {
  count += 1
  await w.clear()
  for (const table of ['notifications', 'org_role_grants', 'company_map_papers', 'company_map_watched']) await w.sql`delete from ${w.sql(table)}`
  ref = `Sales handbook ${count}.md`
  file = await addPaper(world(), { name: ref, text: TEXT });
  [customer, cancelled, pallet] = [`customer-${count}`, `cancelled-${count}`, `pallet-${count}`]
  await drafted({ [customer]: CUSTOMER, [cancelled]: CANCELLED, [pallet]: PALLET })
  for (const id of [customer, cancelled, pallet]) await w.approve(key(id))
  await look()
}, 60_000)

describe('a new version of a document', () => {
  test('that says the same elsewhere asks nobody anything', async () => {
    await newVersion(`# A new first chapter\n\nWe write everything down here.\n\n# Warehouse\n\n${PALLET}\n\n# Sales\n\n${CANCELLED}\n\n${CUSTOMER}\n`)
    await look()
    expect(await lines()).toEqual([])
    expect(await w.states(key(customer), key(cancelled), key(pallet))).toEqual({ [key(customer)]: 'approved', [key(cancelled)]: 'approved', [key(pallet)]: 'approved' })
    expect((await w.sql`select read_version as version, stands from company_map_papers where file_id = ${file}`).map((row: object) => ({ ...row }))).toEqual([{ version: 2, stands: 'version 2' }])
  })

  test('each sentence by itself: one says something else, one is gone, one stands there. Who may open it reads both', async () => {
    const now = CUSTOMER.replace('24 months', '12 months')
    await newVersion(TEXT.replace(CUSTOMER, now).replace(`${CANCELLED}\n\n`, ''))
    await look()
    const [paper] = await changes()
    expect([paper!.name, paper!.file, paper!.total]).toEqual([ref, file, 2])
    expect(paper!.changes.map(({ code, was, is, state, answers, hits }) => ({ code, was, is, state, answers, hits: hits.entries.map(({ id }) => id) })).sort((a, b) => (a.code < b.code ? 1 : -1))).toEqual([
      { code: 'words', was: CUSTOMER, is: now, state: 'asked', answers: ['right'], hits: [customer] },
      { code: 'gone', was: CANCELLED, is: null, state: 'asked', answers: ['right'], hits: [cancelled] },
    ])
    // they stay in use while somebody is asked
    expect(await w.states(key(customer), key(cancelled))).toEqual({ [key(customer)]: 'approved', [key(cancelled)]: 'approved' })
  })

  test('an exception further down in the same paragraph is a question too, with what the paragraph says now', async () => {
    await newVersion(TEXT.replace(CUSTOMER, `${CUSTOMER} This does not hold in France, where it is 12 months.`))
    await look()
    expect((await changes())[0]!.changes).toMatchObject([{ code: 'around', was: CUSTOMER, is: `${CUSTOMER} This does not hold in France, where it is 12 months.`, state: 'asked' }])
  })

  test('nobody answers for seven days: then it gives no answer, and the reason names no document', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    w.pass(6 * DAY)
    await look()
    expect(await w.states(key(customer))).toEqual({ [key(customer)]: 'approved' })
    w.pass(DAY)
    await look()
    expect(await w.states(key(customer), key(cancelled))).toEqual({ [key(customer)]: 'A sentence on which this entry rests says something else in its document now.', [key(cancelled)]: 'approved' })
    expect(await lines()).toEqual([`${ref}: words stopped ${customer} right`])
    // one press lets it count again, with the approval that it had, and it is not asked again about the same words
    const before = (await w.entry(key(customer))).approved
    expect(await said('right')).toMatchObject({ right: 1, open: 0, paper: null, version: { number: expect.any(Number) } })
    const after = await w.entry(key(customer))
    expect([after.state, after.approved]).toEqual(['approved', before])
    for (const _ of [1, 2]) { w.pass(2 * DAY); await look() }
    expect(await lines()).toEqual([])
  })

  test('right as it is, and then another text again: that is a new question', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    expect(await said('right')).toMatchObject({ right: 1, open: 0, paper: null, version: null })
    w.pass(8 * DAY)
    await look()
    expect([await lines(), await w.states(key(customer))]).toEqual([[], { [key(customer)]: 'approved' }])
    await newVersion(TEXT.replace('24 months', '6 months'))
    await look()
    expect((await changes())[0]!.changes).toMatchObject([{ code: 'words', is: CUSTOMER.replace('24', '6'), state: 'asked' }])
  })

  test('a change that is taken back closes the question, and what had stopped counts again with one press', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    await newVersion(TEXT)
    await look()
    expect(await lines()).toEqual([])
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    w.pass(8 * DAY)
    await look()
    await newVersion(TEXT)
    await look()
    expect([await lines(), await w.states(key(customer))]).toEqual([[`${ref}: words back ${customer} again`], { [key(customer)]: expect.stringContaining('says something else') }])
    expect(await said('again')).toMatchObject({ right: 1, paper: null })
    expect(await w.states(key(customer))).toEqual({ [key(customer)]: 'approved' })
  })

  test('two entries on one sentence are one change, and one press answers for both', async () => {
    await drafted({ [`buyer-${count}`]: CUSTOMER }, { from: 40 })
    await w.approve(key(`buyer-${count}`))
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    expect(await lines()).toEqual([`${ref}: words asked buyer-${count}+${customer} right`])
    expect(await said('right')).toMatchObject({ right: 2, open: 0 })
  })

  test('a person stops one of two entries while both are asked about: a word about the other does not let it count again', async () => {
    const second = `second-${count}`
    await drafted({ [second]: CUSTOMER }, { from: 40 })
    await w.approve(key(second))
    await look()
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    expect(await lines()).toEqual([`${ref}: words asked ${customer}+${second} right`])
    const answer = await w.send(key(second), { decision: 'stop', revision: (await w.entry(key(second))).revision, note: 'We do not want it any more' } as never, w.owner)
    expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    const only = [`${ref}: words asked ${customer} right`]
    expect(await lines()).toEqual(only)
    await look()
    expect(await lines()).toEqual(only)
    expect(await said('right')).toMatchObject({ right: 1, open: 0, paper: null })
    w.pass(2 * DAY)
    await look()
    expect([await lines(), await w.states(key(customer), key(second))]).toEqual([[], { [key(customer)]: 'approved', [key(second)]: 'We do not want it any more' }])
  })

  test('whoever approves a new text of the entry has answered with it', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    w.pass(60_000)
    const now = await w.entry(key(customer))
    await w.decide(key(customer), { decision: 'change', content: { ...now.content, description: 'One that paid in the last 12 months.' }, revision: now.revision }, w.editor)
    await w.approve(key(customer))
    w.pass(6 * 60_000)
    await look()
    expect([await lines(), await w.states(key(customer))]).toEqual([[], { [key(customer)]: 'approved' }])
  })

  test('an entry that was approved after the document had changed is held against it too, and nobody is asked about a draft', async () => {
    await drafted({ [`late-${count}`]: CUSTOMER }, { from: 40 })
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    expect(await lines()).toEqual([`${ref}: words asked ${customer} right`])
    await w.approve(key(`late-${count}`))
    w.pass(6 * 60_000)
    await look()
    expect(await lines()).toEqual([`${ref}: words asked ${customer}+late-${count} right`])
  })
})

describe('the document itself', () => {
  test('was deleted: the entries ask for a word, without its name, and who approves can say that they are right', async () => {
    await w.sql`update knowledge_files set status = 'deleted' where id = ${file}`
    await look()
    expect(await lines()).toEqual([`?: deleted asked ${[cancelled, customer, pallet].join('+')} right`])
    expect(JSON.stringify(await changes())).not.toContain('Sales handbook')
    expect(await said('right')).toMatchObject({ right: 3, paper: null })
    w.pass(8 * DAY)
    await look()
    expect(await lines()).toEqual([])
  })
  test('came back: nothing is asked any more', async () => {
    await w.sql`update knowledge_files set status = 'deleted' where id = ${file}`
    await look()
    await w.sql`update knowledge_files set status = 'ready' where id = ${file}`
    await look()
    expect(await lines()).toEqual([])
  })
  test('moved to another folder, or got another name: it is the same document', async () => {
    const folder = Bun.randomUUIDv7()
    await w.sql`insert into knowledge_folders (id, org_id, project_id, name, created_by) values (${folder}, ${w.A}, null, ${`Old papers ${count}`}, ${w.owner.userId})`
    await w.sql`update knowledge_files set folder_id = ${folder}, name = 'Handbook, second edition.md' where id = ${file}`
    w.pass(2 * DAY)
    await look()
    expect(await lines()).toEqual([])
  })
  test('does not hold any more: the entries are asked about within a day', async () => {
    await w.flag('specs.knowledge_validity', true)
    await w.sql`update knowledge_files set valid_to = current_date - 400 where id = ${file}`
    w.pass(DAY)
    await look()
    expect((await lines()).map((line) => line.split(' ').slice(3, 5).join(' '))).toEqual(['ended asked'])
  })
})

describe('who sees it, and who may say something', () => {
  const only = (people: Person[]) => readByOnly(w.sql, { orgId: w.A, projectId: null, fileId: file, people: people.map(({ userId }) => userId) })
  const told = async () => (await w.sql`select user_id::text as "userId", payload from notifications where type like 'company_map.%' order by created_at, user_id`).map((row: object) => ({ ...row })) as Array<{ userId: string; payload: Record<string, unknown> }>

  test('who may not open it is told that a document changed, and reads no word of it. They cannot say that the entry is right all the same', async () => {
    await only([w.owner])
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    const { text, body } = await w.w.call(w.admin, 'GET', w.url('/paper-changes'))
    expect(text).not.toMatch(/Sales handbook|24 months|12 months/)
    expect(text).not.toContain(file)
    expect(CompanyMapPaperChangesList.parse(body).items).toMatchObject([{ file: null, name: null, changes: [{ code: 'words', was: null, is: null, answers: [], hits: { entries: [{ id: customer }] } }] }])
    const [paper] = await changes()
    expect((await w.w.call(w.admin, 'POST', w.url(`/paper-changes/${paper!.paper}`), { mark: paper!.mark, answers: [{ id: paper!.changes[0]!.id, is: 'right' }] })).status).toBe(409)
    expect(await said('right', w.owner)).toMatchObject({ right: 1 })
  })

  test('who may not approve sees it and has no button; a token, and somebody of another company, change nothing', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    expect([await lines(w.editor), await lines(w.viewer)]).toEqual([[`${ref}: words asked ${customer}`], [`${ref}: words asked ${customer}`]])
    const [paper] = await changes()
    const order = { mark: paper!.mark, answers: [{ id: paper!.changes[0]!.id, is: 'right' as const }] }
    const at = w.url(`/paper-changes/${paper!.paper}`)
    const other = w.c.members.B.owner
    expect([(await w.w.call(w.editor, 'POST', at, order)).status, (await w.w.call(w.viewer, 'POST', at, order)).status, (await w.w.call(other, 'POST', at, order)).status, (await w.w.call(other, 'GET', w.url('/paper-changes'))).status]).toEqual([403, 403, 404, 404])
    // a page of another moment
    expect((await w.w.call(w.admin, 'POST', at, { ...order, mark: 'another' })).status).toBe(409)
    await newVersion(TEXT.replace('24 months', '6 months'))
    expect((await w.w.call(w.admin, 'POST', at, order)).status).toBe(409)
    expect(await lines()).toEqual([`${ref}: words asked ${customer} right`])
  })

  test('whoever is responsible is told once, with the name only when they may open it', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    await look()
    expect(await told()).toEqual([{ userId: w.editor.userId, payload: { source: null, name: ref, what: 'asked', title: customer, more: 0, reason: 'A sentence on which this entry rests says something else in its document now.' } }])
    await w.sql`delete from notifications`
    await only([w.owner])
    w.pass(8 * DAY)
    await look()
    expect(await told()).toMatchObject([{ userId: w.editor.userId, payload: { source: null, name: null, what: 'stopped', title: customer } }])
    await w.sql`delete from notifications`
    await said('right', w.owner)
    expect(await told()).toMatchObject([{ userId: w.editor.userId, payload: { name: null, title: customer } }])
  })

  test('each answer of a person stands in the audit log, and no word of the document', async () => {
    await newVersion(TEXT.replace('24 months', '12 months'))
    await look()
    await said('right')
    const rows = (await w.sql`select actor_id::text as by, details from audit_events where action = 'company_map.paper_changes_answered' order by occurred_at desc limit 1`).map((row: object) => ({ ...row }))
    expect(rows).toEqual([{ by: w.admin.userId, details: { file, right: 1, again: 0, entries: 1, version: null } }])
  })
})

test('with the switch off no document is looked at', async () => {
  await newVersion(TEXT.replace('24 months', '12 months'))
  await w.flag('cloud.company_map', false)
  try { await look() } finally { await w.flag('cloud.company_map', true) }
  expect(await lines()).toEqual([])
})

test('a document of 400 pages with 200 entries is looked at in a few seconds, and an unchanged one is not read', async () => {
  const sentence = (at: number) => `The code ${at} means that the goods number ${at} wait for a free place in hall ${at % 7}.`
  const book = (changed: number) => Array.from({ length: 1_200 }, (_, at) => `## Code ${at}\n\n${sentence(at)}${at < changed ? ' Except on Sundays.' : ''}\n\n${`In chapter ${at} we say how the people of the warehouse work with it, step by step. `.repeat(12)}\n`).join('\n')
  const long = await addPaper(world(), { name: 'long.md', text: book(0) })
  const entries = Object.fromEntries(Array.from({ length: 200 }, (_, at) => [`code-${at}`, sentence(at * 5)]))
  await drafted(entries, { of: long, as: 'long.md' })
  const keys = Object.keys(entries)
  for (const [at, id] of keys.entries()) {
    if (at % 50 === 0) w.pass(DAY)
    await w.approve(key(id))
  }
  await lookAtPaper(w.env, w.A, long)
  await newVersion(book(50), long)
  const begun = performance.now()
  const found = await lookAtPaper(w.env, w.A, long)
  const took = performance.now() - begun
  expect([found!.judged.length, found!.judged.filter(({ finding }) => finding !== null).length]).toEqual([200, 10])
  expect(took).toBeLessThan(15_000)
  const again = performance.now()
  expect(await lookAtPaper(w.env, w.A, long)).toBeNull()
  expect(performance.now() - again).toBeLessThan(500)
}, 120_000)
