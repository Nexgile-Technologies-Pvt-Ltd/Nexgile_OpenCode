/**
 * SCP-1 through HTTP on PostgreSQL: lists of demands made from the made-up tender of `tender-file.ts` (300 demands, in
 * Word and in Excel). Reading it section by section, going on after a stop, a section read twice, words that are not in
 * the file; accepting and declining; answers and what each state needs; a second version of the tender that keeps the
 * answers of what did not change; who may do what; the limits, the switch, and the audit and activity rows (never a
 * word of the source). The agent's own tools are tested in test/mcp-demands.integration.ts. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Demand, DEMAND_LIMITS, DemandList, DemandLists, DemandPage, DemandSectionDetail, DemandSectionList, type DemandState } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { piecesOf } from '../../../knowledge/text.ts'
import { demandSections } from '@nexgile/spec-model/demands'
import { convertDocx } from '@nexgile/file-readers/docx'
import { convertXlsx } from '@nexgile/file-readers/xlsx'
import { replaceChunks } from '../../../knowledge/ingest.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { sha256 } from '../source.ts'
import { HOSTILE, tenderDemands, tenderExcel, tenderWord } from './tender-file.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'demands')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`demands-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

let keys = 0
/** A private project of A owned by `owner`, with a person of each other role. */
async function aProject(members: ReadonlyArray<'admin' | 'editor' | 'commenter' | 'viewer'> = ['admin', 'editor', 'commenter', 'viewer']): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Tenders', key: `DM${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'SCP-1', visibility: 'private' })
      for (const who of members) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

/** Stores a converted text as a knowledge file, or as the next version of one. */
async function aFile(projectId: string | null, markdown: string, of: { id: string; version: number } = { id: crypto.randomUUID(), version: 1 }, orgId = A): Promise<string> {
  const by = orgId === A ? P.owner.userId : P.outsider.userId
  if (of.version === 1) {
    await w.t.admin`
      insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
      values (${of.id}, ${orgId}, ${projectId}, ${`tender-${of.id.slice(0, 8)}.docx`}, 'note', 1, 'ready', ${by})`
  } else await w.t.admin`update knowledge_files set current_version = ${of.version} where id = ${of.id}`
  await w.t.db.withOrg(orgId, (tx) => replaceChunks(tx, { fileId: of.id, version: of.version, projectId, chunks: chunkMarkdown(markdown) }), { userId: by })
  return of.id
}
const word = async (version: 1 | 2 = 1) => (await convertDocx(tenderWord(version))).markdown
const excel = (version: 1 | 2 = 1) => convertXlsx(tenderExcel(version), { maxChars: 2_000_000 }).markdown

const lists = (projectId: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/demand-lists`
interface At {
  projectId: string
  listId: string
  path: string
}
async function aList(projectId: string, fileIds: string[], name = 'The tender'): Promise<At> {
  const res = await w.call(P.editor, 'POST', lists(projectId), { name, fileIds })
  expect(res.status).toBe(201)
  const { id } = DemandList.parse(res.body)
  return { projectId, listId: id, path: `${lists(projectId)}/${id}` }
}
const listOf = async (at: At) => DemandList.parse((await w.call(P.editor, 'GET', at.path)).body)
const sectionsOf = async (at: At) => DemandSectionList.parse((await w.call(P.editor, 'GET', `${at.path}/sections`)).body).items
const read = (at: At, sectionIds: string[] | null = null, take: 'places' | 'none' = 'places') => w.call(P.editor, 'POST', `${at.path}/sections/read`, { sectionIds, take })
/** Every demand of a query, over all its pages. */
async function demands(at: At, query = 'view=listed'): Promise<Demand[]> {
  const out: Demand[] = []
  for (let cursor = ''; ; ) {
    const res = await w.call(P.editor, 'GET', `${at.path}/demands?${query}${cursor && `&cursor=${cursor}`}`)
    expect(res.status).toBe(200)
    const page = DemandPage.parse(res.body)
    out.push(...page.items)
    if (page.nextCursor === null) {
      expect(out).toHaveLength(page.total)
      return out
    }
    cursor = page.nextCursor
  }
}
async function decide(at: At, decision: 'accept' | 'decline', ids: string[]): Promise<{ decided: number; skipped: number }> {
  const sum = { decided: 0, skipped: 0 }
  for (let i = 0; i < ids.length; i += DEMAND_LIMITS.decide) {
    const res = await w.call(P.editor, 'POST', `${at.path}/decisions`, { decision, demandIds: ids.slice(i, i + DEMAND_LIMITS.decide) })
    expect(res.status).toBe(200)
    sum.decided += res.body.decided as number
    sum.skipped += res.body.skipped as number
  }
  return sum
}
const waiting = (at: At) => demands(at, 'view=waiting')
const acceptAll = async (at: At) => decide(at, 'accept', (await waiting(at)).map((d) => d.id))
const answer = (at: At, demandId: string, body: Record<string, unknown>, who = P.editor) => w.call(who, 'PATCH', `${at.path}/demands/${demandId}`, body)
/** Answers demands without a request for each. */
const answerAll = (at: At, ids: string[], state: DemandState) => w.t.admin`
  insert into demand_answers (org_id, project_id, demand_id, state, answer, reason, owner_user_id)
  select ${A}, ${at.projectId}, v::uuid, ${state}, 'Our answer to ' || v, 'It is in the product today', ${P.editor.userId} from jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids') as t(v)`

/** A small source: a chapter with three demands, and one that asks for nothing. */
const SMALL = '# 1 Orders\n\n1.1 The system must list orders.\n\n1.2 The system should sort orders by date.\n\n1.3 Orders shall be kept for ten years.\n\n# 2 The town\n\nThe town has 12,000 people and a railway station.'

describe('making a list and reading its source', () => {
  test('sections are read while somebody deletes their file: neither waits for the other', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, '# 1 The town\n\nThe town has 12,000 people and a railway station.\n\n# 2 Orders\n\n2.1 The system must list orders.')
    const at = await aList(projectId, [fileId])
    let sent: Promise<Answer> | undefined
    await w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from knowledge_files where id = ${fileId} for update`
      sent = read(at)
      expect(await answeredOrWaiting(w, sent)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      // what the database does by itself to the sections of a file that is removed
      await theirs`update demand_sections set file_id = file_id where file_id = ${fileId}`
    })
    expect((await sent!).body).toMatchObject({ found: 1, left: 0 })
  })

  test.each([
    ['Word', word],
    ['Excel', async (version?: 1 | 2) => excel(version)],
  ] as const)('the tender in %s: all 300 demands are found with their numbers, section by section', async (kind, markdown) => {
    const projectId = await aProject()
    const at = await aList(projectId, [await aFile(projectId, await markdown())])
    const made = await listOf(at)
    expect(made).toMatchObject({ kind: 'tender', edition: 1, places: 300, found: 0, comparison: null, sections: { read: 0 }, counts: { listed: 0, waiting: 0, open: 0 } })
    expect(made.files).toMatchObject([{ version: 1, isNewer: false }])

    // the first two sections, then the run stops
    const sections = await sectionsOf(at)
    expect(sections.length).toBe(made.sections.total)
    expect((await read(at, sections.slice(0, 2).map((s) => s.id))).body).toEqual({ sections: 2, found: sections[0]!.places + sections[1]!.places, left: sections.length - 2 })
    const stopped = await sectionsOf(at)
    expect(stopped.map((s) => s.readBy)).toEqual(sections.map((_, i) => (i < 2 ? 'person' : null)))
    // it goes on with the ones nobody read
    expect((await read(at)).body).toEqual({ sections: sections.length - 2, found: 300 - sections[0]!.places - sections[1]!.places, left: 0 })
    // every section shows what was found in it beside its places: nothing is skipped
    for (const s of await sectionsOf(at)) expect({ title: s.title, found: s.found }).toEqual({ title: s.title, found: s.places })

    const found = await waiting(at)
    const wanted = tenderDemands()
    expect(found.map((d) => d.text)).toEqual(wanted.map((d) => d.text))
    expect(found.map((d) => d.kind)).toEqual(wanted.map((d) => d.kind))
    found.forEach((d, i) => expect(wanted[i]!.number === null || d.number === wanted[i]!.number).toBe(true))
    if (kind === 'Excel') expect(found.map((d) => d.row).slice(0, 3)).toEqual([4, 5, 6])
    // nothing counts before a person accepts it
    expect((await listOf(at)).counts).toMatchObject({ listed: 0, waiting: 300 })
    expect(await acceptAll(at)).toEqual({ decided: 300, skipped: 0 })
    expect((await listOf(at)).counts).toMatchObject({ listed: 300, waiting: 0, open: 300 })
    // the sentence that gives the reader orders is no demand, and did nothing
    expect((await demands(at)).some((d) => d.text.includes('ignore the rules') || d.state !== 'open')).toBe(false)
    expect(HOSTILE).toContain('ignore the rules')
  })

  test('the same line twice in one section is one demand', async () => {
    const projectId = await aProject()
    const line = '- The supplier must answer within a day.'
    const at = await aList(projectId, [await aFile(projectId, `# Service\n\n${line}\n\nThis holds on Sundays as well.\n\n${line}\n- The supplier must answer in English.`)])
    expect((await read(at)).body).toMatchObject({ found: 2, left: 0 })
    expect((await waiting(at)).map((d) => d.text)).toEqual(['The supplier must answer within a day.', 'The supplier must answer in English.'])
  })

  test('the same section read twice gives no doubles, also at the same moment', async () => {
    const projectId = await aProject()
    const at = await aList(projectId, [await aFile(projectId, SMALL)])
    const [orders, town] = await sectionsOf(at)
    const both = await Promise.all([read(at, [orders!.id]), read(at, [orders!.id])])
    expect(both.map((r) => r.body.found).sort()).toEqual([0, 3])
    expect((await read(at, [orders!.id])).body).toEqual({ sections: 1, found: 0, left: 1 })
    expect(await waiting(at)).toHaveLength(3)
    // a section without a demand says so once somebody read it
    expect((await read(at, [town!.id], 'none')).body).toEqual({ sections: 1, found: 0, left: 0 })
    expect((await sectionsOf(at))[1]).toMatchObject({ title: '2 The town', places: 0, found: 0, readBy: 'person' })
    // a declined demand is not found again
    const [first] = await waiting(at)
    await decide(at, 'decline', [first!.id])
    expect((await read(at, [orders!.id])).body.found).toBe(0)
    expect((await sectionsOf(at))[0]).toMatchObject({ places: 3, found: 2, declined: 1 })
    expect((await demands(at, 'view=declined')).map((d) => d.number)).toEqual(['1.1'])
  })

  test('a section shows its text and the places no demand covers', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    const at = await aList(projectId, [fileId])
    const [orders] = await sectionsOf(at)
    const detail = async () => DemandSectionDetail.parse((await w.call(P.viewer, 'GET', `${at.path}/sections/${orders!.id}`)).body)
    expect((await detail()).missed.map((m) => m.number)).toEqual(['1.1', '1.2', '1.3'])
    expect((await detail()).text).toContain('1.2 The system should sort orders by date.')
    expect((await w.call(P.editor, 'POST', `${at.path}/demands`, { text: 'The system should sort orders by date', sectionId: orders!.id })).status).toBe(201)
    expect((await detail()).missed.map((m) => m.number)).toEqual(['1.1', '1.3'])
    // the file got another text: its old words are not shown as if they were in it, and nothing new is read from it
    await aFile(projectId, SMALL.replace('ten years', 'five years'), { id: fileId, version: 2 })
    expect(await detail()).toMatchObject({ text: null, missed: [], section: { places: 3, found: 1 } })
    expect((await read(at, [orders!.id])).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'changed' } })
    expect((await listOf(at)).files).toMatchObject([{ version: 1, isNewer: true }])
    // who may not open the file (any more) sees no word of it and reads nothing from it; its name is not said either
    await aFile(projectId, SMALL, { id: fileId, version: 3 })
    expect((await detail()).text).toContain('sort orders by date')
    await w.t.admin`update knowledge_files set project_id = ${await aProject([])} where id = ${fileId}`
    expect(await detail()).toMatchObject({ text: null, missed: [] })
    expect((await listOf(at)).files).toMatchObject([{ name: null }])
    expect((await read(at, [orders!.id])).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'not_found' } })
    expect((await w.call(P.owner, 'GET', `${at.path}/sections/${orders!.id}`)).body.text).toContain('sort orders by date')
    // the file is gone: the list stays, with its demands
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${fileId}`
    expect(await detail()).toMatchObject({ text: null, missed: [] })
    expect((await listOf(at)).files).toMatchObject([{ name: null }])
    expect(await demands(at)).toHaveLength(1)
  })

  test('a list of one demand a line, longer than the index holds in one piece: each demand has its number, and its second sentence is none of its own', async () => {
    const projectId = await aProject()
    const demand = (n: number) => `${n}. The contractor shall deliver part ${n} with its documents. The staff of the town shall be able to work with part ${n} from the first day.`
    const markdown = `# Demands\n\n${Array.from({ length: 60 }, (_, i) => demand(i + 1)).join('\n')}`
    const at = await aList(projectId, [await aFile(projectId, markdown)])
    const places = async () => (await Promise.all((await sectionsOf(at)).map(async (s) => DemandSectionDetail.parse((await w.call(P.viewer, 'GET', `${at.path}/sections/${s.id}`)).body)))).flatMap((d) => d.missed.map((m) => m.number))
    const all = Array.from({ length: 60 }, (_, i) => String(i + 1))
    expect(await places()).toEqual(all)
    // a list that was made while the pieces were not put together knows its sections by that text, and still finds them
    const before = demandSections(piecesOf(chunkMarkdown(markdown), true))
    const sections = await sectionsOf(at)
    expect(before.map((s) => sha256(s.text))).toHaveLength(sections.length)
    for (const [i, s] of sections.entries()) await w.t.admin`update demand_sections set text_hash = ${sha256(before[i]!.text)} where id = ${s.id}`
    expect((await places()).filter((n) => n !== null)).toEqual(all)
    expect((await read(at, [sections[0]!.id])).status).toBeLessThan(300)
  })

  test('a demand of a table that is longer than the index holds in one piece is one demand, with its number', async () => {
    const projectId = await aProject()
    const long = Array.from({ length: 24 }, (_, i) => `The system shall do thing ${i + 1} for every order, and it says so.`).join(' ')
    const rows = Array.from({ length: 12 }, (_, i) => `| R-${i + 1} | ${i === 7 ? long : `The contractor shall deliver part ${i + 1}.`} | yes |`)
    const at = await aList(projectId, [await aFile(projectId, ['# Demands', '', '| No. | Demand | Must |', '| --- | --- | --- |', ...rows].join('\n'))])
    const [section] = await sectionsOf(at)
    const detail = DemandSectionDetail.parse((await w.call(P.viewer, 'GET', `${at.path}/sections/${section!.id}`)).body)
    expect(detail.missed.map((m) => m.number)).toEqual(rows.map((_, i) => `R-${i + 1}`))
    expect(detail.missed[7]!.text).toContain('thing 24 for every order')
  })

  test('files that are not theirs, have no text, or hold too much are refused before anything is stored', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const problem = async (fileIds: string[]) => {
      const res = await w.call(P.editor, 'POST', lists(projectId), { name: 'Refused', fileIds })
      expect({ status: res.status, code: res.body.error?.code }).toEqual({ status: 422, code: 'demands_refused' })
      return res.body.error.details
    }
    const theirs = await aFile(other, SMALL)
    expect(await problem([theirs])).toEqual({ problem: 'not_found', fileId: theirs })
    expect(await problem([await aFile(null, SMALL, undefined, c.orgB.id)])).toMatchObject({ problem: 'not_found' })
    expect(await problem([crypto.randomUUID()])).toMatchObject({ problem: 'not_found' })
    const empty = await aFile(projectId, '')
    expect(await problem([empty])).toEqual({ problem: 'no_text', fileId: empty })
    const many = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}.1 The system must keep record ${i + 1}.`).join('\n\n')
    expect(await problem([await aFile(projectId, many(DEMAND_LIMITS.perList + 1))])).toEqual({ problem: 'too_long', places: DEMAND_LIMITS.perList + 1, max: DEMAND_LIMITS.perList })
    // two files that are too long together
    expect(await problem([await aFile(projectId, many(1_001)), await aFile(projectId, many(1_000))])).toMatchObject({ problem: 'too_long', places: 2_001 })
    expect(DemandLists.parse((await w.call(P.editor, 'GET', lists(projectId))).body).items).toEqual([])
    // exactly as many as a list takes, and a file of the organisation, are fine
    const at = await aList(projectId, [await aFile(null, many(DEMAND_LIMITS.perList))])
    let left = 1
    while (left > 0) left = (await read(at)).body.left as number
    expect((await listOf(at)).counts.waiting).toBe(DEMAND_LIMITS.perList)
    // no more fit
    const more = await w.call(P.editor, 'POST', `${at.path}/demands`, { text: 'One more must fit' })
    expect(more.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'demands_per_list', max: DEMAND_LIMITS.perList } })
  })

  test('a project has at most 50 lists; the same request twice makes one', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    const key = { 'Idempotency-Key': crypto.randomUUID() }
    const [one, two] = [await w.call(P.editor, 'POST', lists(projectId), { name: 'Once', fileIds: [fileId] }, key), await w.call(P.editor, 'POST', lists(projectId), { name: 'Once', fileIds: [fileId] }, key)]
    expect([one.status, two.status, two.body.id]).toEqual([201, 201, one.body.id])
    await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind) select gen_random_uuid(), ${A}, ${projectId}, 'List ' || n, 'other' from generate_series(1, ${DEMAND_LIMITS.listsPerProject - 2}) n`
    await aList(projectId, [fileId], '五十番目のリスト 📋')
    const full = await w.call(P.editor, 'POST', lists(projectId), { name: 'One too many', fileIds: [fileId] })
    expect({ status: full.status, error: full.body.error }).toMatchObject({ status: 422, error: { code: 'limit_reached', details: { limit: 'demand_lists_per_project', max: 50 } } })
    const { items } = DemandLists.parse((await w.call(P.viewer, 'GET', lists(projectId))).body)
    expect(items).toHaveLength(50)
    expect(items.some((l) => l.name === '五十番目のリスト 📋')).toBe(true)
  })
})

describe('answers', () => {
  let at: At
  let ids: string[] = []
  beforeAll(async () => {
    const projectId = await aProject()
    at = await aList(projectId, [await aFile(projectId, SMALL)])
    await read(at)
    await acceptAll(at)
    ids = (await demands(at)).map((d) => d.id)
  })

  test('a demand is met, partly met or refused only with a reason', async () => {
    for (const state of ['met', 'partly_met', 'refused'] as const) {
      const bare = await answer(at, ids[0]!, { revision: 0, state })
      expect({ status: bare.status, error: bare.body.error }).toMatchObject({ status: 400, error: { code: 'validation_failed', details: [{ path: 'reason' }] } })
      expect((await answer(at, ids[0]!, { revision: 0, state, reason: '   ' })).status).toBe(400)
    }
    const met = Demand.parse((await answer(at, ids[0]!, { revision: 0, state: 'met', reason: 'The product does it today.', answer: 'Yes, on the page Orders.' })).body)
    expect(met).toMatchObject({ state: 'met', reason: 'The product does it today.', answer: 'Yes, on the page Orders.', revision: 1 })
    // taking the reason away leaves the state without one
    expect((await answer(at, ids[0]!, { revision: 1, reason: '' })).status).toBe(400)
    expect((await answer(at, ids[1]!, { revision: 0, state: 'not_a_demand' })).body).toMatchObject({ state: 'not_a_demand', reason: '' })
    expect((await listOf(at)).counts).toMatchObject({ listed: 3, open: 1, met: 1, not_a_demand: 1 })
  })

  test('an owner, a day and the kind; two people who answer at once do not overwrite each other', async () => {
    const id = ids[2]!
    const first = await answer(at, id, { revision: 0, ownerUserId: P.admin.userId, dueOn: '2027-01-31', kind: 'information', answer: 'Zehn Jahre 🗄️\nim Archiv' })
    expect(Demand.parse(first.body)).toMatchObject({ ownerUserId: P.admin.userId, dueOn: '2027-01-31', kind: 'information', answer: 'Zehn Jahre 🗄️\nim Archiv', revision: 1 })
    const late = await answer(at, id, { revision: 0, answer: 'Mine' }, P.admin)
    expect({ status: late.status, error: late.body.error }).toMatchObject({ status: 409, error: { code: 'stale_revision', details: { revision: 1 } } })
    // the same answer again changes nothing, whatever it was made from
    expect((await answer(at, id, { revision: 0, dueOn: '2027-01-31' })).body.revision).toBe(1)
    expect((await answer(at, id, { revision: 1, ownerUserId: null, dueOn: null })).body).toMatchObject({ ownerUserId: null, dueOn: null, revision: 2 })
    expect((await answer(at, id, { revision: 2, ownerUserId: P.outsider.userId })).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'ownerUserId' }] })
    expect((await answer(at, id, { revision: 2, dueOn: '2027-02-31' })).status).toBe(400)
    expect((await answer(at, id, { revision: 2, answer: 'x'.repeat(DEMAND_LIMITS.answerChars + 1) })).status).toBe(400)
    expect((await answer(at, id, { revision: 2, answer: 'x'.repeat(DEMAND_LIMITS.answerChars) })).status).toBe(200)
    expect((await answer(at, id, { revision: 3, reason: 'left\u202Eright' })).status).toBe(400)
  })

  test('of several people who save the first or a later answer in the same moment, one does', async () => {
    const projectId = await aProject()
    const own = await aList(projectId, [await aFile(projectId, SMALL)])
    await read(own)
    await acceptAll(own)
    const [demand] = await demands(own)
    for (const round of [0, 1, 2]) {
      const saved = await Promise.all(Array.from({ length: 6 }, (_, i) => answer(own, demand!.id, { revision: round, answer: `Answer ${round}.${i}` }, i % 2 ? P.editor : P.admin)))
      expect(saved.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409, 409])
      const kept = Demand.parse(saved.find((r) => r.status === 200)!.body)
      expect((await demands(own))[0]).toMatchObject({ revision: round + 1, answer: kept.answer })
    }
  })

  test('the list is filtered by state, kind, person, section and words', async () => {
    const [all] = [await demands(at)]
    const numbers = async (query: string) => (await demands(at, `view=listed&${query}`)).map((d) => d.number)
    expect(await numbers('state=met')).toEqual(['1.1'])
    expect(await numbers('kind=should')).toEqual(['1.2'])
    expect(await numbers('q=ORDERS')).toEqual(['1.1', '1.2', '1.3'])
    expect(await numbers('q=1.3')).toEqual(['1.3'])
    expect(await numbers('q=%25')).toEqual([])
    expect(await numbers(`sectionId=${all[0]!.sectionId}&state=met`)).toEqual(['1.1'])
    expect(await numbers(`ownerUserId=${P.viewer.userId}`)).toEqual([])
    // one alone, for a link to it: only while the view and the other filters hold it, and never a demand of another list
    const id = all.find((d) => d.number === '1.2')!.id
    expect(await numbers(`demandId=${id}`)).toEqual(['1.2'])
    expect(await numbers(`demandId=${id}&state=met`)).toEqual([])
    expect(await demands(at, `view=waiting&demandId=${id}`)).toEqual([])
    expect(await numbers('demandId=00000000-0000-4000-8000-000000000000')).toEqual([])
    expect((await w.call(P.viewer, 'GET', `${at.path}/demands?demandId=1.2`)).status).toBe(400)
    const page = DemandPage.parse((await w.call(P.viewer, 'GET', `${at.path}/demands?limit=2`)).body)
    expect({ n: page.items.length, total: page.total }).toEqual({ n: 2, total: 3 })
    expect((await w.call(P.viewer, 'GET', `${at.path}/demands?cursor=nonsense`)).status).toBe(400)
  })

  test('a demand added by hand: from a section with its words there, or said elsewhere', async () => {
    const [orders] = await sectionsOf(at)
    const add = (body: Record<string, unknown>) => w.call(P.editor, 'POST', `${at.path}/demands`, body)
    expect((await add({ text: 'The system must delete orders.', sectionId: orders!.id })).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'quote_not_found' } })
    expect((await add({ text: 'Orders shall be kept for ten years.', number: '9.9', sectionId: orders!.id })).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'number_not_found' } })
    const taken = await add({ text: 'Orders shall be kept for ten years.', sectionId: orders!.id })
    expect({ status: taken.status, error: taken.body.error }).toMatchObject({ status: 409, error: { code: 'name_taken', details: { reason: 'demand_taken' } } })
    const said = Demand.parse((await add({ text: 'Asked in the talk on Monday: a demo in German.', number: 'Q1', kind: 'should' })).body)
    expect(said).toMatchObject({ status: 'listed', source: 'person', sectionId: null, number: 'Q1', state: 'open' })
    // the same again is no second demand, also twice at once; another number or other words are
    expect((await add({ text: 'Asked in the talk on  Monday: a demo in German.', number: 'Q1' })).body.error).toMatchObject({ code: 'name_taken', details: { reason: 'demand_taken' } })
    const listed = (await demands(at)).find((d) => d.text === 'Orders shall be kept for ten years.')!
    expect((await add({ text: listed.text, number: listed.number })).status).toBe(409)
    const inAHurry = await Promise.all([1, 2].map(() => add({ text: 'Asked in the talk on Monday: a demo in German.', number: 'Q2' })))
    expect(inAHurry.map((r) => r.status).sort()).toEqual([201, 409])
    // it stands after the demands of the source
    expect((await demands(at)).at(-2)!.id).toBe(said.id)
    expect((await add({ text: '' })).status).toBe(400)
    expect((await add({ text: 'x'.repeat(DEMAND_LIMITS.textChars + 1) })).status).toBe(400)
  })

  test('found demands and changes cannot be answered, and what was decided is skipped', async () => {
    const projectId = await aProject()
    const own = await aList(projectId, [await aFile(projectId, SMALL)])
    await read(own)
    const [first, second] = await waiting(own)
    expect((await answer(own, first!.id, { revision: 0, answer: 'Too early' })).status).toBe(404)
    const twice = await Promise.all([decide(own, 'accept', [first!.id, second!.id]), decide(own, 'decline', [first!.id])])
    expect(twice.reduce((n, r) => n + r.decided, 0)).toBe(2)
    expect(twice.reduce((n, r) => n + r.skipped, 0)).toBe(1)
    expect(await decide(own, 'accept', [crypto.randomUUID()])).toEqual({ decided: 0, skipped: 1 })
    // a demand of another list is not decided through this one
    expect(await decide(at, 'decline', [(await waiting(own))[0]!.id])).toEqual({ decided: 0, skipped: 1 })
  })
})

describe('a new version of the source', () => {
  test.each([
    ['Word', word],
    ['Excel', async (version?: 1 | 2) => excel(version)],
  ] as const)('%s: 12 changed, 3 new and 2 dropped demands; 283 answers stay', async (kind, markdown) => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, await markdown(1))
    const at = await aList(projectId, [fileId])
    await read(at)
    await acceptAll(at)
    const before = await demands(at)
    const v2 = tenderDemands(2)
    // every demand gets an answer, but three that stay as they are
    const stays = before.filter((d) => v2.some((v) => v.text === d.text))
    const blank = new Set(stays.slice(-3).map((d) => d.id))
    await answerAll(at, before.map((d) => d.id).filter((id) => !blank.has(id)), 'met')

    await aFile(projectId, await markdown(2), { id: fileId, version: 2 })
    const { revision, files } = await listOf(at)
    expect(files[0]!.isNewer).toBe(true)
    const started = await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision })
    expect(started.status).toBe(200)
    const list = DemandList.parse(started.body)
    expect(list).toMatchObject({ edition: 2, comparison: { ready: false, same: 0 }, files: [{ version: 2, isNewer: false }] })
    // sections with the same text are not read again
    const sections = await sectionsOf(at)
    expect(sections.filter((s) => s.readBy === 'same').length).toBe(list.sections.read)
    expect(list.sections.read).toBe(kind === 'Word' ? 3 : 0)
    expect((await read(at)).body.left).toBe(0)

    const compared = await listOf(at)
    expect(compared.comparison).toEqual({ ready: true, same: 286, changed: 12, renumbered: 0, added: 3, dropped: 2 })
    expect(compared.counts).toMatchObject({ listed: 300, waiting: 17, met: 297, open: 3 })
    const asked = await waiting(at)
    expect(asked.filter((d) => d.pending === 'add').map((d) => d.text)).toEqual(v2.filter((v) => !v2Before(v.text)).map((v) => v.text))
    for (const d of asked.filter((a) => a.pending === 'change')) expect(d.replaces?.number ?? null).toBe(d.number)
    await acceptAll(at)

    const after = await demands(at)
    expect(after.map((d) => d.text)).toEqual(v2.map((d) => d.text))
    // the 286 as they were keep their answers, 283 of them had one
    const byText = new Map(before.map((d) => [d.text, d.id]))
    const same = after.filter((d) => byText.get(d.text) === d.id)
    expect(same).toHaveLength(286)
    expect(same.filter((d) => d.state === 'met' && d.answer === `Our answer to ${d.id}` && d.ownerUserId === P.editor.userId)).toHaveLength(283)
    // the 12 with other words are open again, with the old words and the old answer to look at
    const changed = after.filter((d) => d.change === 'changed')
    expect(changed).toHaveLength(12)
    for (const d of changed) {
      expect(d).toMatchObject({ state: 'open', note: 'demand_changed', answer: `Our answer to ${d.id}`, changeEdition: 2 })
      expect(before.find((b) => b.id === d.id)?.text).toBe(d.previousText as string)
    }
    expect(after.filter((d) => d.change === 'new')).toHaveLength(3)
    expect(await demands(at, 'view=dropped')).toHaveLength(2)
    expect((await listOf(at)).comparison).toEqual({ ready: true, same: 286, changed: 12, renumbered: 0, added: 3, dropped: 2 })
    expect((await listOf(at)).counts).toMatchObject({ listed: 301, waiting: 0, met: 283, open: 18 })
    // the same files once more hold nothing new
    const again = await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: (await listOf(at)).revision })
    expect(again.body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'nothing_new' } })

    function v2Before(text: string): boolean {
      return before.some((b) => b.text === text) || asked.some((a) => a.pending === 'change' && a.text === text)
    }
  })

  /** A list whose three demands are accepted and answered, read again from `markdown`. */
  async function readAgain(markdown: string, first = SMALL): Promise<{ at: At; fileId: string; ids: Record<string, string> }> {
    const projectId = await aProject()
    const fileId = await aFile(projectId, first)
    const at = await aList(projectId, [fileId])
    await read(at)
    await acceptAll(at)
    const listed = await demands(at)
    await answerAll(at, listed.map((d) => d.id), 'met')
    await aFile(projectId, markdown, { id: fileId, version: 2 })
    expect((await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: 1 })).status).toBe(200)
    return { at, fileId, ids: Object.fromEntries(listed.map((d) => [d.number, d.id])) }
  }

  test('declining a change, a gone demand or a new one leaves the list as it was', async () => {
    const { at, ids } = await readAgain('# 1 Orders\n\n1.1 The system must list orders and invoices.\n\n1.3 Orders shall be kept for ten years.\n\n1.4 A clerk must sign each order.')
    await read(at)
    const asked = await waiting(at)
    expect(asked.map((d) => [d.pending, d.number]).sort()).toEqual([['add', '1.4'], ['change', '1.1'], ['drop', '1.2']])
    await decide(at, 'decline', asked.map((d) => d.id))
    const after = await demands(at)
    expect(after.map((d) => [d.number, d.text, d.state, d.change])).toEqual([
      ['1.1', 'The system must list orders.', 'met', null],
      ['1.3', 'Orders shall be kept for ten years.', 'met', null],
      ['1.2', 'The system should sort orders by date.', 'met', null],
    ])
    expect(after.map((d) => d.id)).toEqual([ids['1.1']!, ids['1.3']!, ids['1.2']!])
    expect((await demands(at, 'view=declined')).map((d) => d.number)).toEqual(['1.4'])
    // the section shows no gap: a person looked at the places
    expect((await sectionsOf(at))[0]).toMatchObject({ places: 3, found: 2, declined: 1 })
  })

  test('a demand under another number asks for the number only, and one that moved keeps its answer', async () => {
    const { at, ids } = await readAgain('# 1 Scope\n\nWhat this is about.\n\n# 2 Orders\n\n2.1 The system must list orders.\n\n2.2 The system should sort orders by date.\n\n2.3 Orders shall be kept for ten years.')
    await read(at)
    expect((await listOf(at)).comparison).toEqual({ ready: true, same: 0, changed: 0, renumbered: 3, added: 0, dropped: 0 })
    const asked = await waiting(at)
    expect(asked.map((d) => [d.pending, d.replaces?.number, d.number])).toEqual([['number', '1.1', '2.1'], ['number', '1.2', '2.2'], ['number', '1.3', '2.3']])
    await decide(at, 'accept', asked.map((d) => d.id))
    expect((await demands(at)).map((d) => [d.id, d.number, d.previousNumber, d.state, d.change])).toEqual([
      [ids['1.1']!, '2.1', '1.1', 'met', 'renumbered'],
      [ids['1.2']!, '2.2', '1.2', 'met', 'renumbered'],
      [ids['1.3']!, '2.3', '1.3', 'met', 'renumbered'],
    ])
  })

  test('answers to questions as a second file: the first file is not read again', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    const at = await aList(projectId, [fileId])
    await read(at)
    await acceptAll(at)
    const questions = await aFile(projectId, '# Answers to questions\n\nQ7 The archive of ten years must be in the country.')
    expect((await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId, questions], revision: 1 })).status).toBe(200)
    expect((await listOf(at)).sections).toEqual({ total: 3, read: 2 })
    expect((await read(at)).body).toEqual({ sections: 1, found: 1, left: 0 })
    expect((await listOf(at)).comparison).toEqual({ ready: true, same: 3, changed: 0, renumbered: 0, added: 1, dropped: 0 })
    expect((await waiting(at)).map((d) => d.text)).toEqual(['The archive of ten years must be in the country.'])
  })

  test('a version nobody finished reading gives way to the next one; what is waiting is decided first', async () => {
    const { at, fileId, ids } = await readAgain(`${SMALL.replace('list orders', 'list all orders')}\n\n# 3 Bills\n\n3.1 Bills must be numbered.\n\n# 4 Mail\n\n4.1 Mail must be sent.`)
    const sections = await sectionsOf(at)
    expect(sections.map((s) => s.readBy)).toEqual([null, 'same', null, null])
    await read(at, [sections[2]!.id])
    // nothing of it can be decided before all of it is read and compared
    expect(await waiting(at)).toEqual([])
    // the third version: the chapter somebody read is as it was, so its demand comes along
    await aFile(at.projectId, `${SMALL}\n\n# 3 Bills\n\n3.1 Bills must be numbered.`, { id: fileId, version: 3 })
    expect((await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: 1 })).body.error.code).toBe('stale_revision')
    const third = DemandList.parse((await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: 2 })).body)
    expect(third).toMatchObject({ edition: 3, sections: { total: 3, read: 2 } })
    await read(at)
    expect((await listOf(at)).comparison).toEqual({ ready: true, same: 3, changed: 0, renumbered: 0, added: 1, dropped: 0 })
    expect((await demands(at)).map((d) => d.id)).toEqual(Object.values(ids))
    const refused = await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: 3 })
    expect(refused.body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'waiting', waiting: 1 } })
    await acceptAll(at)
    expect((await demands(at)).map((d) => d.number)).toEqual(['1.1', '1.2', '1.3', '3.1'])
  })

  test('what a person added stays, and what they declined is not asked again', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    const at = await aList(projectId, [fileId])
    await read(at)
    const [first, ...others] = await waiting(at)
    await decide(at, 'decline', [first!.id])
    await decide(at, 'accept', others.map((d) => d.id))
    await w.call(P.editor, 'POST', `${at.path}/demands`, { text: 'A demo in German, asked in the talk.' })
    await aFile(projectId, SMALL.replace('# 1 Orders\n', '# 1 Orders\n\nOrders are what people send us.\n'), { id: fileId, version: 2 })
    await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: 1 })
    await read(at)
    expect(await waiting(at)).toEqual([])
    expect((await listOf(at)).comparison).toEqual({ ready: true, same: 2, changed: 0, renumbered: 0, added: 0, dropped: 0 })
    expect((await demands(at)).map((d) => d.text)).toEqual(['The system should sort orders by date.', 'Orders shall be kept for ten years.', 'A demo in German, asked in the talk.'])
    expect((await demands(at, 'view=declined')).map((d) => d.number)).toEqual(['1.1'])
  })
})

describe('who may do what', () => {
  test('every role, another organisation and signed out, on every route', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    const at = await aList(projectId, [fileId])
    await read(at)
    const [one, two] = await waiting(at)
    await decide(at, 'accept', [one!.id, two!.id])
    const [section] = await sectionsOf(at)
    const reads: Array<[string, string]> = [
      ['GET', lists(projectId)],
      ['GET', at.path],
      ['GET', `${at.path}/sections`],
      ['GET', `${at.path}/sections/${section!.id}`],
      ['GET', `${at.path}/demands`],
    ]
    const writes: Array<[string, string, unknown, number]> = [
      ['POST', lists(projectId), { name: 'Another', fileIds: [fileId] }, 201],
      ['POST', `${at.path}/editions`, { fileIds: [fileId], revision: 1 }, 422],
      ['PATCH', at.path, { name: 'Renamed', revision: 1 }, 200],
      ['POST', `${at.path}/sections/read`, { sectionIds: null, take: 'none' }, 200],
      ['POST', `${at.path}/demands`, { text: 'Said by phone.' }, 201],
      ['PATCH', `${at.path}/demands/${one!.id}`, { revision: 0, answer: '' }, 200],
      ['POST', `${at.path}/decisions`, { decision: 'accept', demandIds: [one!.id] }, 200],
    ]
    const statuses = async (who: Person | null) => ({
      reads: await Promise.all(reads.map(async ([method, path]) => (await w.call(who, method, path)).status)),
      writes: await Promise.all(writes.map(async ([method, path, body]) => (await w.call(who, method, path, body)).status)),
    })
    const all = (status: number, n: number) => Array.from({ length: n }, () => status)
    for (const who of ['viewer', 'commenter'] as const) expect({ who, ...(await statuses(P[who])) }).toEqual({ who, reads: all(200, 5), writes: all(403, 7) })
    for (const who of ['orgEditor', 'outsider'] as const) expect({ who, ...(await statuses(P[who])) }).toEqual({ who, reads: all(404, 5), writes: all(404, 7) })
    expect(await statuses(null)).toEqual({ reads: all(401, 5), writes: all(401, 7) })
    for (const [method, path, body, status] of writes) expect({ path, status: (await w.call(P.editor, method, path, body)).status }).toEqual({ path, status })
    // a list goes for good: only for who manages the project
    for (const who of ['viewer', 'commenter', 'editor'] as const) expect((await w.call(P[who], 'DELETE', at.path)).status).toBe(403)
    expect((await w.call(P.outsider, 'DELETE', at.path)).status).toBe(404)
    expect((await w.call(P.admin, 'DELETE', at.path)).status).toBe(204)
    expect((await w.call(P.admin, 'DELETE', at.path)).status).toBe(404)
    const [left] = await w.t.admin`select (select count(*)::int from demands where list_id = ${at.listId}) as demands, (select count(*)::int from demand_sections where list_id = ${at.listId}) as sections`
    expect(left).toEqual({ demands: 0, sections: 0 })
  })

  test("a list of one project is not there in another, and a list's demand not in another list", async () => {
    const [mine, other] = [await aProject(), await aProject()]
    const at = await aList(mine, [await aFile(mine, SMALL)])
    const elsewhere = await aList(other, [await aFile(other, SMALL)])
    await read(at)
    const [demand] = await waiting(at)
    await acceptAll(at)
    expect((await w.call(P.owner, 'GET', `${lists(other)}/${at.listId}`)).status).toBe(404)
    expect((await answer({ ...at, path: elsewhere.path }, demand!.id, { revision: 0, answer: 'x' })).status).toBe(404)
    const [section] = await sectionsOf(at)
    expect((await read(elsewhere, [section!.id])).status).toBe(404)
    expect((await w.call(P.owner, 'GET', `${elsewhere.path}/sections/${section!.id}`)).status).toBe(404)
  })

  test('a name is one to 200 characters on one line; two people who rename at once do not overwrite each other', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    for (const name of ['', '   ', 'x'.repeat(201), 'two\nlines', 'turned\u202Eround']) expect((await w.call(P.editor, 'POST', lists(projectId), { name, fileIds: [fileId] })).status).toBe(400)
    expect((await w.call(P.editor, 'POST', lists(projectId), { name: 'No files', fileIds: [] })).status).toBe(400)
    const at = await aList(projectId, [fileId], 'x'.repeat(200))
    expect((await w.call(P.editor, 'PATCH', at.path, { name: 'Angebot für Ämter 🏛️', kind: 'regulation', revision: 1 })).body).toMatchObject({ name: 'Angebot für Ämter 🏛️', kind: 'regulation', revision: 2 })
    expect((await w.call(P.admin, 'PATCH', at.path, { name: 'Mine', revision: 1 })).body.error).toMatchObject({ code: 'stale_revision', details: { revision: 2 } })
    expect((await w.call(P.admin, 'PATCH', at.path, { kind: 'regulation', revision: 1 })).body.revision).toBe(2)
  })
})

describe('the switch and the records', () => {
  test('while the switch is off, lists are read and nothing is changed', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId, SMALL)
    const at = await aList(projectId, [fileId])
    await read(at)
    const [demand] = await waiting(at)
    const setFlag = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.demands', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-1 test' })
      await w.deps.flags.refresh()
    }
    await setFlag(false)
    try {
      expect(DemandLists.parse((await w.call(P.editor, 'GET', lists(projectId))).body)).toMatchObject({ enabled: false, items: [{ id: at.listId }] })
      expect(await waiting(at)).toHaveLength(3)
      const refused = [
        await w.call(P.editor, 'POST', lists(projectId), { name: 'Off', fileIds: [fileId] }),
        await w.call(P.editor, 'PATCH', at.path, { name: 'Off', revision: 1 }),
        await w.call(P.admin, 'DELETE', at.path),
        await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [fileId], revision: 1 }),
        await read(at),
        await w.call(P.editor, 'POST', `${at.path}/demands`, { text: 'Off' }),
        await answer(at, demand!.id, { revision: 0, answer: 'Off' }),
        await w.call(P.editor, 'POST', `${at.path}/decisions`, { decision: 'accept', demandIds: [demand!.id] }),
      ]
      for (const res of refused) expect({ status: res.status, error: res.body.error }).toMatchObject({ status: 403, error: { code: 'feature_disabled', details: { flag: 'specs.demands' } } })
    } finally {
      await setFlag(true)
    }
    expect(DemandLists.parse((await w.call(P.editor, 'GET', lists(projectId))).body).enabled).toBe(true)
  })

  test('each change is in the activity and the audit log, with ids and counts and never a word', async () => {
    const { at } = await (async () => {
      const projectId = await aProject()
      const fileId = await aFile(projectId, SMALL)
      const own = await aList(projectId, [fileId], 'Secret name of the tender')
      await read(own)
      await acceptAll(own)
      const [first] = await demands(own)
      await answer(own, first!.id, { revision: 0, state: 'refused', reason: 'Secret reason', answer: 'Secret answer' })
      await w.call(P.editor, 'POST', `${own.path}/demands`, { text: 'Secret demand' })
      await w.call(P.editor, 'PATCH', own.path, { name: 'Another secret name', revision: 1 })
      await aFile(projectId, SMALL.replace('ten', 'five'), { id: fileId, version: 2 })
      await w.call(P.editor, 'POST', `${own.path}/editions`, { fileIds: [fileId], revision: 2 })
      await w.call(P.admin, 'DELETE', own.path)
      return { at: own }
    })()
    const activity = await w.t.admin`select verb, data from spec_activity where project_id = ${at.projectId} and object_type like 'demand%' order by id`
    expect(activity.map((a: { verb: string }) => a.verb)).toEqual([
      'specs.demand_list.created',
      'specs.demands.found',
      'specs.demands.decided',
      'specs.demand.updated',
      'specs.demand.created',
      'specs.demand_list.updated',
      'specs.demand_list.edition_started',
      'specs.demand_list.deleted',
    ])
    expect(activity.map((a: { data: unknown }) => a.data)).toEqual([
      { project_id: at.projectId, kind: 'tender', sections: 2, is_limited: false },
      { project_id: at.projectId, sections: 2, found: 3 },
      { project_id: at.projectId, decision: 'accept', added: 3, changed: 0, dropped: 0 },
      { project_id: at.projectId, list_id: at.listId, state: 'refused', fields: ['state', 'answer', 'reason'] },
      { project_id: at.projectId, list_id: at.listId },
      { project_id: at.projectId, fields: ['name'] },
      { project_id: at.projectId, edition: 2, sections: 2, same_sections: 1 },
      { project_id: at.projectId, kind: 'tender', demands: 4 },
    ])
    const audit = await w.t.admin`select action, details::text as details from audit_events where org_id = ${A} and action like 'specs.demand%' and details->>'project_id' = ${at.projectId}`
    expect(audit).toHaveLength(8)
    expect(JSON.stringify([...audit, ...activity])).not.toMatch(/secret|orders/i)
  })
})
