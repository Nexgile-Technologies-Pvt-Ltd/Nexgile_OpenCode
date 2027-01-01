/**
 * Entries of the company map that rest on a document of Knowledge, in the projects of Studio (CMP-5 beside DRF-3): nobody hears in a project what they may not open in the map, leaving it out is a
 * change of nobody, and nothing of it is lost when the entry comes back. Run by `bun run test:platform studio/company-map/__tests__/papers`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { from as of } from '../../../company-map/__tests__/company-world.ts'
import { putDrafts } from '../../../company-map/drafts.ts'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, fill, SMALL, type CopiesWorld } from './copies-world.ts'

setDefaultTimeout(60_000)

let t: CopiesWorld
let m: CopiesWorld['m']
beforeAll(async () => {
  t = await copiesWorld('map-papers')
  ;({ m } = t)
}, 120_000)
beforeEach(async () => {
  await t.empty()
  for (const table of ['company_map_papers', 'knowledge_files']) await m.w.t.admin.unsafe(`delete from ${table}`)
  await fill(t)
})
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})

const NUMBER = 'number/net-turnover'
const PAPER = 'Board handbook.pdf'
const SENTENCE = 'Net turnover is what the board counts after all rebates.'
const line = (quote = SENTENCE, place = 'page 4') => ({ kind: 'document' as const, ref: PAPER, place, quote })
/** Words of the document, and what it is called. */
const SAID = /board|handbook|page 4|page 9/i

/** A document that only these people may open, or everybody. */
async function paper(people: readonly Person[] | null): Promise<string> {
  const sql = m.w.t.admin
  const fileId = await addKnowledgeFile(sql, { orgId: m.c.orgA.id, projectId: null, name: PAPER, createdBy: m.owner.userId, chunks: [{ path: [], text: SENTENCE }], versions: [{ version: 1, uploadedAt: new Date(m.w.clock.now) }] } as never)
  if (people) await opensOnly(fileId, people)
  return fileId
}
const opensOnly = (fileId: string, people: readonly Person[]) => readByOnly(m.w.t.admin, { orgId: m.c.orgA.id, projectId: null, fileId, people: people.map(({ userId }) => userId) })
/** What an agent read in the document, and what a person approved then. */
async function drafted(fileId: string, content: object = {}): Promise<void> {
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  await m.inA((tx) => putDrafts({ audit: m.w.deps.auditSink, now: m.w.deps.now }, tx, act, { userId: m.owner.userId, standing: { role: 'owner' }, isPerson: false }, {
    from: 'map-agent', documents: { [PAPER]: fileId }, standing: { owner: 'role:sales', valid: { from: '2026-01-01', until: null } }, writer: null,
    finds: [{ kind: 'number', content: { id: 'net-turnover', title: 'Net turnover', description: SENTENCE, object: 'invoice', formula: 'sum(amount) * 0.9', unit: 'EUR', day: 'day', source: [line(), of('erp')], ...content } as never }],
  }))
  await m.approve(NUMBER, m.owner)
}
/** The text of the map with everything that it has, whoever may see it. */
const inMap = async () => ((await m.w.t.admin`select content from company_map_entries where org_id = ${m.c.orgA.id} and entry_id = 'net-turnover'`) as unknown as [{ content: Record<string, any> }])[0].content
const change = async (content: object, who = m.owner) => {
  const { revision, content: now } = await m.entry(NUMBER, who)
  await m.decide(NUMBER, { decision: 'change', revision, content: { ...now, ...content } } as never, who)
  m.w.clock.now += 60_000
  await m.approve(NUMBER, m.admin)
}

test('a document that everybody may open: the copy names it and its page and has its words, and the sentence itself stays in the map', async () => {
  await drafted(await paper(null))
  const id = await t.project()
  expect((await t.effect(id, [NUMBER])).withoutPaper).toBe(0)
  await t.take(id, [NUMBER])
  const file = await t.file(id, NUMBER)
  expect([file.description, file.source[0]]).toEqual([SENTENCE, { kind: 'document', ref: PAPER, place: 'page 4' }])
  for (const who of [m.editor, m.admin, m.owner]) expect(await t.states(id, who)).toEqual(['number/net-turnover same', 'object/invoice same'])
})

test('a document that somebody of the project may not open: its name, its page and its words stay in the map, for whoever takes the entry as well', async () => {
  await drafted(await paper([m.editor, m.owner]))
  const id = await t.project()
  // the editor may open it, and the administrator of the same project may not
  expect((await m.entry(NUMBER, m.editor)).content.description).toBe(SENTENCE)
  expect(JSON.stringify(await m.entry(NUMBER, m.admin))).not.toMatch(SAID)
  const effect = await t.effect(id, [NUMBER])
  // a line that names no document is no mistake in the package
  expect([effect.withoutPaper, effect.findings.map(({ code }) => code)]).toEqual([1, ['NUMBER_WITHOUT_ANSWER']])
  await t.take(id, [NUMBER])
  const text = (await t.files(id)).get('ontology/numbers/net-turnover.yaml')!
  expect(text).not.toMatch(SAID)
  expect((await t.file(id, NUMBER)).source[1]).toEqual({ kind: 'document', ref: 'a document that you may not open' })
  // to leave it out is a change of nobody, whoever looks
  for (const who of [m.editor, m.admin, m.owner]) expect(await t.states(id, who)).toEqual(['number/net-turnover same', 'object/invoice same'])
  expect(await t.take(id, [NUMBER])).toMatchObject({ saved: false })

  // the map changes, and so does the project at another place: both are in the next text, and the document is in neither
  await change({ formula: 'sum(amount) * 0.8' })
  await t.edit(id, NUMBER, ['title: Net turnover', 'title: Turnover after rebates'])
  expect((await t.states(id, m.admin))[0]).toBe('number/net-turnover newer changed')
  const next = await t.effect(id, [], {}, m.admin)
  expect([next.conflicts, next.entries.map(({ becomes, changes }) => [becomes, changes])]).toEqual([[], [['joined', [{ path: ['formula'], before: 'sum(amount) * 0.9', after: 'sum(amount) * 0.8' }]]]])
  await t.take(id, [], {}, m.admin)
  const both = (await t.files(id)).get('ontology/numbers/net-turnover.yaml')!
  expect(both).not.toMatch(SAID)
  expect(await t.file(id, NUMBER)).toMatchObject({ title: 'Turnover after rebates', formula: 'sum(amount) * 0.8' })
  // everybody may open it from now on, and the text of the map is the same: whoever takes it once more brings the document along
  await m.w.t.admin`delete from company_map_papers`
  expect((await t.states(id))[0]).toBe('number/net-turnover same changed')
  await t.take(id, [NUMBER])
  expect(await t.file(id, NUMBER)).toMatchObject({ title: 'Turnover after rebates', description: SENTENCE, source: [{ ref: PAPER, place: 'page 4' }, { kind: 'database' }] })
})

test('somebody who may not open the document any more takes what else is new, and never the older words away', async () => {
  const fileId = await paper(null)
  await drafted(fileId)
  const id = await t.project()
  await t.take(id, [NUMBER])
  await opensOnly(fileId, [m.owner, m.admin])
  await change({ formula: 'sum(amount) * 0.8' })
  expect((await t.states(id))[0]).toBe('number/net-turnover newer')
  await t.take(id, [])
  expect(await t.file(id, NUMBER)).toMatchObject({ formula: 'sum(amount) * 0.8', description: SENTENCE, source: [{ ref: PAPER, place: 'page 4' }, { kind: 'database' }] })

  // another sentence stands there now: the editor hears that they see a part, and no word of it
  const other = 'The board counts net turnover before all rebates.'
  await change({ description: other, source: [line(other, 'page 9'), (await inMap()).source[1]] })
  expect((await t.states(id))[0]).toBe('number/net-turnover part')
  const effect = await t.effect(id, [NUMBER])
  expect(effect.refused).toMatchObject([{ id: 'net-turnover', why: 'part' }])
  expect(JSON.stringify([effect, await t.ofProject(id), await t.entries(id), await t.projects()])).not.toMatch(/before all rebates|page 9/)
  await t.refused(t.call(m.editor, 'POST', `/projects/${id}/company-map/take`, { entries: [{ kind: 'number', id: 'net-turnover', at: effect.map!.at }], base: effect.projectVersion }), 409, { reason: 'newer_map' })
  // somebody who may open it can take it, and the project loses words that not everybody in it may read
  expect((await t.states(id, m.admin))[0]).toBe('number/net-turnover newer')
  const open = await t.effect(id, [], {}, m.admin)
  expect([open.withoutPaper, open.entries[0]!.changes]).toMatchObject([1, [{ path: ['description'], before: SENTENCE }, { path: ['source'], after: [{ kind: 'database' }, { ref: 'a document that you may not open' }] }]])
  await t.take(id, [], {}, m.admin)
  expect((await t.files(id)).get('ontology/numbers/net-turnover.yaml')!).not.toMatch(SAID)
  for (const who of [m.editor, m.admin]) expect((await t.states(id, who))[0]).toBe('number/net-turnover same')
})

test('an entry that comes back from a project loses nothing of the document, and whoever brings it back does not hear of it', async () => {
  await drafted(await paper([m.owner]))
  const before = await inMap()
  const id = await t.project()
  await t.take(id, [NUMBER])
  expect((await t.given(id, [NUMBER])).entries).toMatchObject([{ id: 'net-turnover', becomes: 'same', changes: [] }])
  await t.edit(id, NUMBER, ['* 0.9', '* 0.7'])
  const effect = await t.given(id, [NUMBER])
  expect(effect.entries).toMatchObject([{ id: 'net-turnover', becomes: 'beside', changes: [{ path: ['formula'], before: 'sum(amount) * 0.9', after: 'sum(amount) * 0.7' }] }])
  expect(JSON.stringify(effect)).not.toMatch(SAID)
  await t.give(id, [NUMBER])
  expect(JSON.stringify(await m.entry(NUMBER, m.admin))).not.toMatch(SAID)
  const { proposals: [found], revision } = await m.entry(NUMBER, m.owner)
  await m.decide(NUMBER, { decision: 'take', proposal: found!.digest, revision }, m.admin)
  const now = await inMap()
  expect([now.formula, now.description, now.source]).toEqual(['sum(amount) * 0.7', SENTENCE, before.source])
})

test('what a project read in a document itself comes to the map with its sentence, and the map asks who may open it', async () => {
  const fileId = await paper([m.editor])
  const id = await t.project([...SMALL, {
    path: 'ontology/words/net.yaml',
    content: `id: net\ntitle: Net\ndescription: ${SENTENCE}\nstate: draft\nsource: { kind: document, ref: ${PAPER}, place: page 4, quote: ${SENTENCE} }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n`,
  }])
  await t.ofProject(id)
  await m.w.t.admin`update studio_map_entries set about = (about::jsonb || ${{ documents: { [PAPER]: fileId } }}::jsonb)::json where project_id = ${id} and entry_id = 'net'`
  await t.give(id, ['word/net'])
  const [kept] = (await m.w.t.admin`select content, about::jsonb -> 'documents' as documents from company_map_entries where entry_id = 'net'`) as unknown as [{ content: Record<string, any>; documents: object }]
  expect([kept.content.description, kept.content.source.quote, kept.documents]).toEqual([SENTENCE, SENTENCE, { [PAPER]: fileId }])
  expect((await m.entry('word/net', m.editor)).content.description).toBe(SENTENCE)
  for (const who of [m.admin, m.owner]) expect(JSON.stringify(await m.entry('word/net', who))).not.toMatch(SAID)
  // without its file nobody could say who may read the sentence, so it stays in the project
  await m.w.t.admin`update studio_map_entries set about = (about::jsonb - 'documents')::json where project_id = ${id} and entry_id = 'net'`
  await t.edit(id, 'word/net', ['title: Net', 'title: Nett'])
  await t.give(id, ['word/net'])
  const [{ proposals }] = (await m.w.t.admin`select about::jsonb -> 'entry' -> 'proposals' as proposals from company_map_entries where entry_id = 'net'`) as unknown as [{ proposals: Array<{ content: Record<string, any> }> | null }]
  expect(JSON.stringify(proposals ?? [])).not.toContain('quote')
})
