/**
 * TRC-6 against PostgreSQL: the text of a knowledge file and the passage an address leads to, through the route.
 *
 * - **Pages**: a PDF of 600 pages is read by the converter; its chunks know their pages, and a sentence of page 412 is found there.
 * - **Rows**: a sentence of an Excel file is found at its sheet and row.
 * - **Versions**: an earlier one shows its own text; the words that changed say so; a version that is not kept shows the last one.
 * - **Known no more**: an unknown passage, one of another file, and what a refused or deleted file leaves.
 * - **Rights**: whoever may read the file; another organisation, and a person outside the project, get the 404 of any other file.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KnowledgeText, KNOWLEDGE_TEXT_PARTS } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { convertPdf } from '../../__tests__/convert-pdf.ts'
import { convertXlsx } from '@nexgile/file-readers/xlsx'
import { replaceChunks, storeConversion } from '../../ingest.ts'
import { hideInQuotes } from '../../personal-data/store.ts'
import { refuseForSecret } from '../../refuse.ts'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { citedPassage } from '../cite.ts'
import { keepPassages, type CitedPassage } from '../store.ts'
import { usePassagesSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let project = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kpass')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`kpass-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  project = await inA(async (tx) => {
    const p = await createProject(tx, sctx, owner, { name: 'Passages', key: 'KPASS', description: 'TRC-6', visibility: 'private' })
    await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
    return p.id
  })
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(() => {
  w.clock.now += 3_601_000
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
/** The text a converter gave a version of the file, written as the ingest job writes it. */
const write = (fileId: string, version: number, markdown: string) =>
  inA(async (tx) => {
    await tx.named('test.version')`update knowledge_files set current_version = ${version} where id = ${fileId} and org_id = ${tx.orgId}`
    await replaceChunks(tx, { fileId, version, projectId: project, chunks: chunkMarkdown(markdown) })
  })
async function add(name: string, ...texts: string[]): Promise<string> {
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name, createdBy: P.owner.userId, chunks: [], versions: [{ version: 1 }, { version: 2 }, { version: 3 }] })
  for (const [i, text] of texts.entries()) await write(id, i + 1, text)
  return id
}
/** A requirements document of the project, for a source that names the file. */
const aDocument = () =>
  inA(async (tx) => {
    const markdown = '# Requirements: Refunds\n\n## Requirements\n\n### Requirement 1: Pay\n\n**User Story:** As a buyer, I want my money back.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL pay it back.\n'
    const spec = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, project, { name: 'Refunds', type: 'feature', description: '', markdown: { requirements: markdown } })
    return spec.documents.find((d) => d.kind === 'requirements')!.id
  })
const cite = async (p: Partial<CitedPassage> & { fileId: string }) => (await inA((tx) => keepPassages(tx, [{ version: 1, headingPath: [], quote: null, ...p }])))[0]!
const path = (fileId: string, query: Record<string, string | number | undefined> = {}) => `/api/v1/orgs/${A}/knowledge/${fileId}/text?${new URLSearchParams(Object.entries(query).map(([k, v]): [string, string] => [k, String(v)]))}`
async function read(fileId: string, query: Record<string, string | number | undefined> = {}, who: Person = P.viewer): Promise<KnowledgeText> {
  const res = await w.call(who, 'GET', path(fileId, query))
  expect(res.status, JSON.stringify(res.body)).toBe(200)
  return KnowledgeText.parse(res.body)
}
/** The words that are marked. */
function marked({ parts, passage }: KnowledgeText): string {
  const { start, end } = passage!
  if (!start || !end) return ''
  return parts.filter((p) => p.part >= start.part && p.part <= end.part).map((p) => p.text.slice(p.part === start.part ? start.at : 0, p.part === end.part ? end.at : undefined)).join(' ')
}

describe('pages and rows', () => {
  test('a sentence of page 412 of a PDF of 600 pages is found there, in time', async () => {
    const line = (page: number, i: number) => `On page ${page} rule ${i} says that office ${page * 7 + i} keeps the signed form for ten years.`
    const pdf = await convertPdf(pdfFile(Array.from({ length: 600 }, (_, p) => ({ lines: Array.from({ length: 24 }, (_, i) => line(p + 1, i)) }))))
    expect(pdf.filePages!.starts).toHaveLength(600)
    const id = await add('manual.pdf')
    await inA((tx) => storeConversion(tx, { fileId: id, version: 1, projectId: project, contentType: 'application/pdf' }, { markdown: pdf.markdown, filePages: pdf.filePages!, report: [], converterVersion: 1, hidden: [] }, undefined))
    const passage = await cite({ fileId: id, quote: line(412, 17) })
    const started = performance.now()
    const text = await read(id, { passage })
    expect(performance.now() - started).toBeLessThan(1500)
    expect(text.passage).toMatchObject({ state: 'marked', quote: line(412, 17) })
    expect(marked(text)).toBe(line(412, 17))
    expect([text.passage!.page! <= 412, text.passage!.pageTo! >= 412, text.passage!.pageTo! - text.passage!.page! <= 1]).toEqual([true, true, true])
    // it begins a little before the passage
    expect(text.passage!.start!.part - text.parts[0]!.part).toBe(4)
    expect(text.parts).toHaveLength(KNOWLEDGE_TEXT_PARTS)
    // page after page, from the first to the last
    const all = await w.t.admin<{ page: number }[]>`select page from knowledge_chunks where file_id = ${id} order by ordinal`
    expect(all[0]!.page).toBe(1)
    expect(all.at(-1)!.page).toBe(600)
    expect(all.every((r, i) => i === 0 || (r.page - all[i - 1]!.page >= 0 && r.page - all[i - 1]!.page <= 1))).toBe(true)
  })

  test('a row of an Excel file is found on its sheet, and a part that goes on with a table shows its heading row', async () => {
    const rows = [['Country', 'Notice period', 'Office'], ...Array.from({ length: 400 }, (_, i) => [`Country ${i + 2}`, `${(i % 20) + 10} days`, `Office ${i * 3}`])]
    const { markdown } = convertXlsx(excelFile({ sheets: [{ name: 'Terms', rows: [['Words'], ['Of use'], ['More']] }, { name: 'Notice', rows }] }), { maxChars: 1_000_000 })
    const id = await add('terms.xlsx', markdown)
    const row = markdown.split('\n').find((l) => l.startsWith('| 312 |'))!
    const text = await read(id, { passage: await cite({ fileId: id, headingPath: ['Notice'], quote: row }) })
    expect(text.passage).toMatchObject({ state: 'marked', page: null, pageTo: null })
    expect(marked(text)).toBe(row.replace(/^\| /, '').replace(/ \|$/, ''))
    const part = text.parts.find((p) => p.part === text.passage!.start!.part)!
    expect(part.text).toStartWith('| Row | Country | Notice period | Office |\n| --- |')
    expect(text.contents.map((h) => h.text)).toContain(text.contents.at(-1)!.text)
    expect(JSON.stringify(text.contents)).toContain('Notice')
  })
})

describe('versions', () => {
  const V1 = '# Refunds\n\nA refund is paid within 14 days. The clerk signs the form.\n\n# Office\n\nThe office is in Oslo.'
  const V2 = '# Refunds\n\nA refund is paid within 7 days. The clerk signs the form.\n\n# Office\n\nThe office is in Oslo.'

  test('an earlier version shows its own text, and the newer one says that the words changed', async () => {
    const id = await add('policy.md', V1, V2)
    const passage = await cite({ fileId: id, headingPath: ['Refunds'], quote: 'A refund is paid within 14 days.' })
    const old = await read(id, { version: 1, passage })
    expect([old.version, old.currentVersion, old.kept, old.passage!.state, marked(old)]).toEqual([1, 2, true, 'marked', 'A refund is paid within 14 days.'])
    expect(old.parts.map((p) => p.headings.map((h) => h.text))).toEqual([['Refunds'], ['Office']])
    const now = await read(id, { passage })
    expect([now.version, now.passage!.state, now.passage!.quote, marked(now)]).toEqual([2, 'changed', 'A refund is paid within 14 days.', ''])
    // what did not change is found in both, although it was read in the first
    const same = await cite({ fileId: id, headingPath: ['Refunds'], quote: 'The clerk signs the form.' })
    for (const version of [1, 2]) expect(marked(await read(id, { version, passage: same }))).toBe('The clerk signs the form.')
  })

  test('TRC-2 knows what stands there now: the changed words are marked', async () => {
    const id = await add('policy-2.md', V1, V2)
    const source = crypto.randomUUID()
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, heading_path, quote, quote_sha256, origin, source, activated_at)
      values (${source}, ${A}, ${project}, ${await aDocument()}, '1.1', 'Refunds', 'knowledge', ${id}, 1, '{Refunds}', 'A refund is paid within 14 days.', ${'a'.repeat(64)}, 'named', 'person', now())`
    expect(marked(await read(id, { version: 1, passage: source }))).toBe('A refund is paid within 14 days.')
    expect((await read(id, { passage: source })).passage).toMatchObject({ state: 'changed', start: null })
    await w.t.admin`insert into requirement_source_files (source_id, org_id, project_id, file_id, state, was, now_file_id, now_version, now_heading_path, now_passage, now_key, now_quote, changed_at)
      values (${source}, ${A}, ${project}, ${id}, 'changed', 'A refund is paid within 14 days.', ${id}, 2, '{Refunds}', 'A refund is paid within 7 days.', ${'b'.repeat(64)}, 'A refund is paid within 7 days.', now())`
    const text = await read(id, { passage: source })
    expect([text.passage!.state, text.passage!.quote, marked(text)]).toEqual(['changed', 'A refund is paid within 14 days.', 'A refund is paid within 7 days.'])
  })

  test('a version that is not kept, or not read yet, shows the last one that was read', async () => {
    const id = await add('policy-3.md', V1)
    await w.t.admin`update knowledge_files set current_version = 3 where id = ${id}`
    const text = await read(id, { version: 3 })
    expect([text.version, text.currentVersion, text.kept, text.total]).toEqual([1, 3, false, 2])
    expect([(await read(id)).kept, (await read(id, { version: 1 })).kept]).toEqual([true, true])
    const empty = await read(await add('empty.md'), { version: 2, passage: await cite({ fileId: id, quote: 'The office is in Oslo.' }) })
    expect(empty).toMatchObject({ total: 0, parts: [], contents: [], kept: false, passage: { state: 'not_kept' } })
  })
})

describe('what an address leads to', () => {
  const TEXT = '# Rules\n\nIntro.\n\n## Payment\n\nPay in 30 days with `List<Order>` and <DatePicker>.\n\n## Appendix\n\nThe appli-\ncation is kept for ten years, by the clerk.'

  test('a heading, a sentence over a line end, a search hit; the parts before and after can be read', async () => {
    const id = await add('rules.md', TEXT)
    const heading = await read(id, { passage: await cite({ fileId: id, headingPath: ['Rules', 'Payment'] }) })
    expect(heading.passage).toMatchObject({ state: 'heading', quote: null, start: { part: 1, at: 0 }, end: null })
    expect((await read(id, { passage: await cite({ fileId: id, headingPath: ['Gone'] }) })).passage!.state).toBe('changed')
    expect(marked(await read(id, { passage: await cite({ fileId: id, quote: 'The application is kept for ten years' }) }))).toBe('The appli-\ncation is kept for ten years')
    expect(marked(await read(id, { passage: await cite({ fileId: id, quote: 'with List<Order> and <DatePicker>.' }) }))).toBe('with `List<Order>` and <DatePicker>.')
    const [hit] = await w.t.admin<{ id: string }[]>`select id::text from knowledge_chunks where file_id = ${id} and ordinal = 1`
    const found = await read(id, { passage: hit!.id })
    expect([found.passage!.state, marked(found)]).toEqual(['marked', 'Pay in 30 days with `List<Order>` and <DatePicker>.'])
    await write(id, 1, TEXT)
    expect((await read(id, { passage: hit!.id })).passage!.state).toBe('not_kept')
    expect((await read(id, { from: 2 })).parts.map((p) => p.part)).toEqual([2])
    expect((await read(id, { from: 99 })).parts).toEqual([])
  })

  test('a hit of the search names its passage', async () => {
    const id = await add('found.md', '# Plants\n\nThe zebraplant needs shade.\n\n# Water\n\nThe zebraplant needs `<much>` water.')
    const hits = (await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge/search?q=zebraplant`)).body.hits as Array<{ passage: string; snippet: string }>
    expect(hits).toHaveLength(2)
    for (const hit of hits) expect(marked(await read(id, { passage: hit.passage }))).toBe(hit.snippet)
  })

  test('the same words stand twice: those under its heading are marked', async () => {
    const id = await add('twice.md', '# One\n\nValid for one year.\n\n# Two\n\nValid for one year.')
    expect((await read(id, { passage: await cite({ fileId: id, headingPath: ['Two'], quote: 'Valid for one year.' }) })).passage!.start).toEqual({ part: 1, at: 0 })
    // the same passage has one row
    expect(await cite({ fileId: id, headingPath: ['Two'], quote: 'Valid for one year.' })).toBe(await cite({ fileId: id, headingPath: ['Two'], quote: 'Valid for one year.' }))
  })

  test('an unknown passage and one of another file are known no more; the file opens', async () => {
    const [id, other] = [await add('a.md', TEXT), await add('b.md', TEXT)]
    const theirs = await cite({ fileId: other, quote: 'Pay in 30 days' })
    for (const passage of [theirs, crypto.randomUUID(), '999999999999']) {
      const text = await read(id, { passage })
      expect(text.passage).toEqual({ state: 'not_kept', quote: null, headingPath: [], page: null, pageTo: null, start: null, end: null })
      expect(text.parts.length).toBe(3)
    }
    for (const query of [{ passage: 'x' }, { version: 0 }, { from: -1 }]) expect((await w.call(P.viewer, 'GET', path(id, query))).status).toBe(400)
  })

  test('a hidden value is hidden in the passage too; a refused file leaves none', async () => {
    const id = await add('people.md', '# People\n\nPay to DE89 3704 0044 0532 0130 00 about it.')
    const passage = await cite({ fileId: id, quote: 'Pay to DE89 3704 0044 0532 0130 00 about it.' })
    await inA((tx) => hideInQuotes(tx, id, { hide: ['iban'], leaveOut: [] }, []))
    await inA((tx) => hideInQuotes(tx, id, { hide: ['iban'], leaveOut: [] }, [{ kind: 'iban', count: 1, columns: [], lines: [3] }]))
    expect((await read(id, { passage })).passage!.quote).not.toContain('3704')
    await inA((tx) => refuseForSecret(tx, undefined, { fileId: id, version: 1 }, { rule: 'aws-access-key', line: 3 }, 'test'))
    expect(await w.t.admin`select id from knowledge_passages where file_id = ${id}`).toHaveLength(0)
  })
})

describe('what an answer of the agent cites', () => {
  const TEXT = '# Refunds\n\nThe buyer writes to the office first. A refund is paid within\n14 days of the request. The clerk signs the form afterwards.\n\n## Gifts\n\n- A gift is paid back to the giver only.\n- Nothing else.\n\n# Rates\n\n| Row | Country | Days |\n| --- | --- | --- |\n| 2 | France | 14 |\n| 3 | Germany | 30 |'
  const cites = async (id: string, section: string | null, words: string | null) => {
    const out = await inA((tx) => citedPassage(tx, id, { section, words }))
    if (!('passage' in out)) return null
    const text = await read(id, { version: out.version!, passage: out.passage! })
    return [text.passage!.state, text.passage!.headingPath.join(' > '), text.passage!.state === 'marked' ? marked(text) : null]
  }

  test('the whole sentence, item or row that begins with the words, under the heading above it', async () => {
    const id = await add('cited.md', TEXT)
    expect(await cites(id, 'Refunds', 'A refund is paid within 14')).toEqual(['marked', 'Refunds', 'A refund is paid within\n14 days of the request.'])
    expect(await cites(id, null, 'refund is PAID within 14')).toEqual(['marked', 'Refunds', 'A refund is paid within\n14 days of the request.'])
    expect(await cites(id, 'Gifts', 'gift is paid back')).toEqual(['marked', 'Refunds > Gifts', 'A gift is paid back to the giver only.'])
    expect((await cites(id, 'Rates', '3 Germany 30'))!.slice(0, 2)).toEqual(['marked', 'Rates'])
    expect((await cites(id, 'Rates', '3 Germany 30'))![2]).toContain('Germany | 30')
    expect((await cites(id, 'Rates', '3 Germany 30'))![2]).not.toContain('France')
  })

  test('words that the file does not have lead to the section, never to a passage; without a section, to the file', async () => {
    const id = await add('cited-2.md', TEXT)
    expect(await cites(id, 'Gifts', 'A gift is paid to nobody')).toEqual(['heading', 'Refunds > Gifts', null])
    expect(await cites(id, 'Refunds', null)).toEqual(['heading', 'Refunds', null])
    expect(await cites(id, 'gifts', 'it')).toEqual(['heading', 'Refunds > Gifts', null])
    expect(await cites(id, 'Nowhere', 'A gift is paid to nobody')).toBeNull()
    expect(await cites(id, null, 'Not in the file')).toBeNull()
    expect(await cites(id, null, null)).toBeNull()
    expect(await cites(await add('unread.md'), 'Gifts', 'A gift')).toBeNull()
  })

  test('a sentence too long to keep is kept as far as it was named; nothing is kept while the switch is off', async () => {
    const id = await add('long.md', `# Long\n\nThis sentence goes on and on ${'and it does not end '.repeat(60)}at all.`)
    expect((await cites(id, 'Long', 'This sentence goes on'))![2]).toBe('This sentence goes on')
    usePassagesSwitch(() => false)
    try {
      expect(await cites(id, 'Long', 'This sentence goes on')).toBeNull()
    } finally {
      usePassagesSwitch(() => true)
    }
  })
})

describe('who may', () => {
  test('readers of the file; another organisation, a person outside the project and nobody signed in may not', async () => {
    const id = await add('rights.md', '# A\n\nThe secret plan is here.')
    const passage = await cite({ fileId: id, quote: 'The secret plan is here.' })
    for (const who of [P.owner, P.viewer]) expect((await read(id, { passage }, who)).passage!.state).toBe('marked')
    const no = await w.call(P.member, 'GET', path(id, { passage }))
    expect([no.status, no.body.error.code]).toEqual([404, 'not_found'])
    expect(no.body.error.message).toBe((await w.call(P.member, 'GET', path(crypto.randomUUID()))).body.error.message)
    expect((await w.call(P.outsider, 'GET', path(id, { passage }))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', path(id).replace(A, c.orgB.id))).status).toBe(404)
    expect((await w.call(null, 'GET', path(id))).status).toBe(401)
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${id}`
    expect((await w.call(P.viewer, 'GET', path(id))).status).toBe(404)
  })

  test('the kill switch closes the route', async () => {
    const id = await add('switch.md', '# A\n\nWords.')
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_passages', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const res = await w.app({ deps: { flags } }).call(P.viewer, 'GET', path(id))
    expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    w.app()
  })
})
