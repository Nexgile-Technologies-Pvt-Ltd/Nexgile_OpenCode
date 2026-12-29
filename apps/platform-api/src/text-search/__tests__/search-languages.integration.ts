/**
 * LNG-2 against PostgreSQL: the knowledge search and Search in Specs in the language of each passage.
 *
 * - Seven languages with word rules and four written without spaces, through both searches: another form of the word is
 *   found, and a word inside a sentence; a code is found whatever the language; a file and a document that are half
 *   English and half German are found in both; excluded words, phrases and `or`; marks at the right characters.
 * - English results do not change: an English-only organisation gets from the new functions exactly the rows, order,
 *   scores and snippets of the functions of the release before (0072, 0096), over many questions.
 * - Another organisation finds nothing, a Viewer finds what an Editor finds, and only the request role may call the
 *   functions.
 * - The route: the languages found, a person's choice (its rights, its audit row, its job, back to "as found"), and a
 *   new version keeping it. The kill switch off: every passage is asked in English again.
 * - The job `search.languages`: passages indexed before LNG-2 are found as before, then in their language; a passage that
 *   cannot be read ends the work too; a search does not wait for one that is being read.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import type { KnowledgeFile, KnowledgeSearchResult, SpecsSearchPage, SpecsSearchResult } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { chunkMarkdown } from '../../knowledge/chunker.ts'
import { replaceChunks } from '../../knowledge/ingest.ts'
import { registerKnowledgeLanguageJob } from '../../knowledge/languages.ts'
import { createLogger } from '../../observability/logger.ts'
import { indexDocument, indexThread, indexWorkItem } from '../../specs/search/indexer.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { queriesOf, questionQueries } from '../store.ts'
import { readUnread } from '../rebuild.ts'
import { readQuestion } from '../words.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let owner: Person
let editor: Person
let viewer: Person

interface Place {
  orgId: string
  projectId: string
  specId: string
  documentId: string
}
/** Organisation A holds every language; B is English only. */
const at = {} as Record<'A' | 'B', Place>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'lang')
  owner = c.members.A.owner
  editor = c.members.A.editor
  viewer = c.members.A.viewer
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  for (const side of ['A', 'B'] as const) {
    const by = c.members[side].owner
    const actor = { userId: by.userId, source: 'person' as const }
    const orgId = (side === 'A' ? c.orgA : c.orgB).id
    at[side] = await w.t.db.withOrg(
      orgId,
      async (tx) => {
        const project = await createProject(tx, sctx, actor, { name: 'Languages', key: `LG${side}`, description: 'LNG-2', visibility: 'private' })
        if (side === 'A') {
          await putMember(tx, sctx, actor, project.id, editor.userId, 'editor')
          await putMember(tx, sctx, actor, project.id, viewer.userId, 'viewer')
        }
        const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Billing', type: 'feature', flow: 'requirements-first' })
        return { orgId, projectId: project.id, specId: spec.id, documentId: documents.find((d) => d.kind === 'requirements')!.id }
      },
      { userId: by.userId },
    )
  }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// uploads and changes are counted by the hour: every test starts in a new one
beforeEach(() => {
  w.clock.now += 3_601_000
})

/** A Ready knowledge file of the place's project with this text, indexed as the ingest job does. */
async function aFile(place: Place, name: string, markdown: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const objectId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, state)
    values (${objectId}, ${place.orgId}, 'knowledge', 'objects', ${`knowledge/${objectId}`}, ${id}, ${name}, 'text/markdown', 10, 'ready')`
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status) values (${id}, ${place.orgId}, ${place.projectId}, ${name}, 'file', 1, 'ready')`
  await w.t.admin`
    insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256) values (${place.orgId}, ${id}, 1, ${objectId}, 'text/markdown', 10, repeat('a', 64))`
  await index(place, id, markdown)
  return id
}
const index = (place: Place, fileId: string, markdown: string) =>
  w.t.db.withOrg(place.orgId, (tx) => replaceChunks(tx, { fileId, version: 1, projectId: place.projectId, chunks: chunkMarkdown(markdown) }))

/** The document of the place's spec with this text, indexed as the indexer does. */
async function writeDocument(place: Place, markdown: string): Promise<void> {
  await w.t.admin`update spec_documents set markdown = ${markdown} where id = ${place.documentId}`
  await w.t.db.withOrg(place.orgId, (tx) => indexDocument(tx, place.documentId))
}

async function knowledge(who: Person, q: string, place = at.A): Promise<KnowledgeSearchResult['hits']> {
  const res = await w.call(who, 'GET', `/api/v1/orgs/${place.orgId}/spec-projects/${place.projectId}/knowledge/search?${new URLSearchParams({ q, limit: '20' })}`)
  if (res.status !== 200) throw new Error(`knowledge search "${q}" answered ${res.status} ${res.text}`)
  return (res.body as KnowledgeSearchResult).hits
}
/** The files found; one may have two passages. */
const names = async (q: string, who = viewer) => [...new Set((await knowledge(who, q)).map((h) => h.name))].sort()

async function specs(who: Person, q: string, place = at.A): Promise<SpecsSearchResult[]> {
  const res = await w.call(who, 'GET', `/api/v1/orgs/${place.orgId}/specs-search?${new URLSearchParams({ q, limit: '50' })}`)
  if (res.status !== 200) throw new Error(`search "${q}" answered ${res.status} ${res.text}`)
  return (res.body as SpecsSearchPage).items
}
const headings = async (q: string) => (await specs(viewer, q)).map((r) => r.headingPath ?? r.title).sort()
const marked = (r: SpecsSearchResult) => r.snippet.marks.map(([a, b]) => r.snippet.text.slice(a, b))

/** For each language: a policy of two paragraphs with the code RE-2024-17, and questions that must find it. */
const POLICIES: ReadonlyArray<{ language: string; text: string; asks: string[]; marks: [string, string[]] }> = [
  {
    language: 'en',
    text: 'All invoices of our suppliers are kept in the archive for ten years, as rule RE-2024-17 of the finance team says. After that they are deleted by the archive itself, and nobody may keep a copy of them on a laptop or in a mailbox.',
    asks: ['invoice', 'deleting copies'],
    marks: ['invoice', ['invoices']],
  },
  {
    language: 'de',
    text: 'Alle Rechnungen unserer Lieferanten werden zehn Jahre lang im Archiv aufbewahrt, so will es die Regel RE-2024-17 der Finanzabteilung. Danach werden sie vom Archiv selbst gelöscht, und niemand darf eine Kopie davon auf einem Laptop oder in einem Postfach behalten.',
    asks: ['Rechnung', 'Lieferant Archive', 'löschen or Rechnung'],
    marks: ['Rechnung', ['Rechnungen']],
  },
  {
    language: 'fr',
    text: "Toutes les factures de nos fournisseurs sont conservées dix ans dans les archives, comme le veut la règle RE-2024-17 du service financier. Après ce délai, elles sont supprimées par les archives, et personne ne doit en garder une copie sur un ordinateur ou dans une boîte aux lettres.",
    asks: ['facture', 'fournisseur règles', 'conserver facture'],
    marks: ['facture', ['factures']],
  },
  {
    language: 'es',
    text: 'Todas las facturas de nuestros proveedores se conservan durante diez años en el archivo, como dice la regla RE-2024-17 del departamento financiero. Después el archivo las elimina, y nadie puede guardar una copia de ellas sin aprobación en un portátil o en un buzón.',
    // "aprobación" and "aprobaciones" have one stem in Spanish and two in English
    asks: ['factura', 'proveedor reglas', 'aprobaciones'],
    marks: ['aprobaciones', ['aprobación']],
  },
  {
    language: 'it',
    text: "Tutte le fatture dei nostri fornitori sono conservate per dieci anni nell'archivio, come vuole la regola RE-2024-17 del reparto finanziario. Dopo questo periodo sono eliminate dall'archivio, e nessuno può tenere una copia di esse su un portatile o in una casella di posta.",
    asks: ['fattura', 'fornitore regole'],
    marks: ['fattura', ['fatture']],
  },
  {
    language: 'nl',
    text: 'Alle facturen van onze leveranciers worden tien jaar in het archief bewaard, zoals regel RE-2024-17 van de financiële afdeling zegt. Daarna worden ze door het archief zelf verwijderd, en niemand mag een kopie ervan op een laptop of in een postvak bewaren.',
    asks: ['factuur', 'leverancier regels'],
    marks: ['leverancier', ['leveranciers']],
  },
  {
    language: 'pt',
    text: 'Todas as faturas dos nossos fornecedores são guardadas durante dez anos no arquivo, como diz a regra RE-2024-17 do departamento financeiro. Depois disso são eliminadas pelo próprio arquivo, e ninguém pode guardar uma cópia delas sem aprovação num portátil ou numa caixa de correio.',
    asks: ['fatura', 'fornecedor regras', 'aprovações'],
    marks: ['aprovações', ['aprovação']],
  },
  {
    language: 'ja',
    text: '取引先から届いた請求書は、経理部の規則RE-2024-17に従って十年間保管庫に保存します。その後は保管庫が自動で削除するため、誰もノートパソコンや郵便受けに写しを残してはいけません。',
    asks: ['請求書', '請求書の保存', '税務 or 請求書', '"十年間保管庫"', 'ﾉｰﾄﾊﾟｿｺﾝ', '庫'],
    marks: ['請求書', ['請求書']],
  },
  {
    language: 'zh',
    text: '供应商寄来的发票按照财务部的规定RE-2024-17在档案室保存十年。之后由档案室自动删除，任何人都不得在笔记本电脑或邮箱里保留副本。这条规定适用于所有部门。',
    asks: ['发票', '档案室', '保留副本', '发票 规定'],
    marks: ['发票', ['发票']],
  },
  {
    language: 'ko',
    text: '공급업체에서 받은 청구서는 재무팀의 규칙 RE-2024-17에 따라 보관소에 십 년 동안 보관합니다. 그 후에는 보관소가 자동으로 삭제하며 누구도 노트북이나 우편함에 사본을 남겨서는 안 됩니다.',
    asks: ['청구서', '보관소', '청구서 규칙'],
    marks: ['청구서', ['청구서']],
  },
  {
    language: 'th',
    text: 'ใบแจ้งหนี้จากผู้ขายทุกฉบับต้องเก็บไว้ในคลังเอกสารเป็นเวลาสิบปีตามกฎ RE-2024-17 ของฝ่ายการเงิน หลังจากนั้นคลังเอกสารจะลบโดยอัตโนมัติ และห้ามผู้ใดเก็บสำเนาไว้ในคอมพิวเตอร์',
    asks: ['ใบแจ้งหนี้', 'คลังเอกสาร', 'สำเนา'],
    marks: ['ใบแจ้งหนี้', ['ใบแจ้งหนี้']],
  },
]

describe('eleven languages', () => {
  beforeAll(async () => {
    for (const p of POLICIES) await aFile(at.A, `${p.language}.md`, p.text)
    await writeDocument(at.A, `# Billing\n\n${POLICIES.map((p) => `## Part ${p.language}\n\n${p.text}`).join('\n\n')}\n`)
  })

  test('each file has its language, and the organisation keeps the ones to ask', async () => {
    const rows = (await w.t.admin`select name, languages from knowledge_files where project_id = ${at.A.projectId} order by name`) as Array<{ name: string; languages: string[] }>
    expect(rows.map((r) => [r.name, r.languages])).toEqual(POLICIES.map((p): [string, string[]] => [`${p.language}.md`, [p.language]]).sort((a, b) => (a[0] < b[0] ? -1 : 1)))
    const [org] = (await w.t.admin`select search_configs from organizations where id = ${at.A.orgId}`) as Array<{ search_configs: string[] }>
    expect(org!.search_configs.toSorted()).toEqual(['dutch', 'french', 'german', 'italian', 'portuguese', 'simple', 'spanish'])
  })

  test.each(POLICIES.map((p) => [p.language, p] as const))('%s: another form of the word, or a word inside a sentence, in both searches', async (_l, p) => {
    for (const q of p.asks) {
      expect([q, await names(q)]).toEqual([q, expect.arrayContaining([`${p.language}.md`])])
      expect([q, await headings(q)]).toEqual([q, expect.arrayContaining([`Part ${p.language}`])])
    }
  })

  test('the word is marked, in Japanese only its own characters', async () => {
    for (const p of POLICIES) {
      const [q, words] = p.marks
      const hit = (await specs(viewer, q)).find((r) => r.headingPath === `Part ${p.language}`)
      expect([q, hit && [...new Set(marked(hit))]]).toEqual([q, words])
    }
  })

  test('a code is found in every language', async () => {
    expect(await names('RE-2024-17')).toEqual(POLICIES.map((p) => `${p.language}.md`).sort())
    expect(await headings('RE-2024-17')).toEqual(POLICIES.map((p) => `Part ${p.language}`).sort())
    expect(await names('ＲＥ－２０２４－１７')).toHaveLength(POLICIES.length)
  })

  test('excluded words are excluded in the language of the passage', async () => {
    expect(await names('RE-2024-17 -Rechnung')).not.toContain('de.md')
    expect(await headings('RE-2024-17 -Rechnung')).not.toContain('Part de')
    expect(await names('RE-2024-17 -請求書')).not.toContain('ja.md')
    expect(await headings('RE-2024-17 -請求書')).not.toContain('Part ja')
    expect(await names('RE-2024-17 -Rechnung')).toContain('ja.md')
  })

  test('a word that is not there, stop words and only excluded words find nothing', async () => {
    for (const q of ['Quittung', '納品書', '書求請', 'the', 'der die das', '-Rechnung', '-請求書', '🙂']) {
      expect([q, await names(q), await headings(q)]).toEqual([q, [], []])
    }
  })

  test("another organisation finds none of it, and only the request role may ask", async () => {
    for (const q of ['Rechnung', '請求書', 'RE-2024-17']) {
      expect(await knowledge(c.members.B.owner, q, at.B)).toEqual([])
      expect(await specs(c.members.B.owner, q, at.B)).toEqual([])
      expect((await w.call(c.members.B.owner, 'GET', `/api/v1/orgs/${at.A.orgId}/specs-search?q=${encodeURIComponent(q)}`)).status).toBe(404)
    }
    // asked directly in B's transaction with A's project, and with no organisation at all
    const direct = (tx: { sql: (s: TemplateStringsArray, ...v: unknown[]) => Promise<unknown> }) =>
      tx.sql`select file_id from knowledge_search_languages('rechnung', '{german}', array['rechnung'::tsquery], true, ${at.A.projectId}::uuid, '{}'::uuid[], 2, 8)` as Promise<unknown[]>
    expect(await w.t.db.withOrg(at.A.orgId, direct)).toHaveLength(1)
    expect(await w.t.db.withOrg(at.B.orgId, direct)).toEqual([])
    expect(await w.t.db.withUser(owner.userId, direct)).toEqual([])
    const fns = (await w.t.admin`
      select p.proname as name, p.prosecdef as definer, p.proconfig as config, has_function_privilege('nexgile_app', p.oid, 'execute') as app,
        has_function_privilege('nexgile_system', p.oid, 'execute') as system, exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as public
      from pg_proc p where p.proname in ('knowledge_search_languages', 'spec_search_languages') order by 1`) as unknown[]
    // three for knowledge: the one that asks which files are hidden from the person (SRC-6.2), which is planned once for a connection
    // (#1712), REG-2's, which leaves out replaced files, and the one that the release before that asks
    const PATH = 'search_path=pg_catalog, public'
    const expected = [[PATH], [PATH], [PATH, 'plan_cache_mode=force_generic_plan', 'jit=off'], [PATH]].map((config, i) => ({ name: i < 3 ? 'knowledge_search_languages' : 'spec_search_languages', definer: true, config, app: true, system: false, public: false }))
    const inOrder = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).sort()
    expect(inOrder([...fns])).toEqual(inOrder(expected))
  })

  test('while the kill switch is off, every passage is asked in English, as before', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.search_languages', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    const ask = async (path: string, q: string) => ((await off.call(viewer, 'GET', `${path}?${new URLSearchParams({ q })}`)).body as { hits?: unknown[]; items?: unknown[] })
    const k = `/api/v1/orgs/${at.A.orgId}/spec-projects/${at.A.projectId}/knowledge/search`
    const s = `/api/v1/orgs/${at.A.orgId}/specs-search`
    expect((await ask(k, 'Rechnung')).hits).toEqual([])
    // "Rechnung" is the beginning of "Rechnungen", which the search of Specs finds in every language; the German of "Archiven" is not asked
    expect((await ask(s, 'Rechnung')).items).toHaveLength(1)
    expect((await ask(s, 'Archiven')).items).toEqual([])
    expect(await headings('Archiven')).not.toEqual([])
    expect((await ask(k, 'invoice')).hits).toHaveLength(1)
    expect((await ask(k, 'Rechnungen')).hits).toHaveLength(1)
    expect((await ask(s, 'Rechnungen')).items).toHaveLength(1)
    flags.stop()
  })
})

describe('texts of two languages, short texts and records', () => {
  test('a file and a document that are half English and half German are found in both', async () => {
    const half = `The deposits of our tenants are held on an account of their own and paid back within six weeks.\n\nDie Kautionen unserer Mieter liegen auf einem eigenen Konto und werden innerhalb von sechs Wochen zurückgezahlt.`
    await aFile(at.A, 'half.md', half)
    // the same with each half long enough to be passages of its own
    await aFile(at.A, 'halves.md', `# Deposits\n\n${half.split('\n\n')[0]!.repeat(20)}\n\n# Kautionen\n\n${half.split('\n\n')[1]!.repeat(20)}`)
    for (const q of ['deposit', 'tenant account', 'Kaution', 'Mieter Wochen']) expect([q, await names(q)]).toEqual([q, ['half.md', 'halves.md']])
    const [row] = (await w.t.admin`select languages from knowledge_files where name = 'halves.md'`) as Array<{ languages: string[] }>
    expect(row!.languages.toSorted()).toEqual(['de', 'en'])
    // found once, though both languages match
    expect((await knowledge(viewer, 'Konto or account')).map((h) => h.name).sort()).toEqual(['half.md', 'halves.md', 'halves.md'])
  })

  test("a short comment is read in its document's language, a work item's short title in the organisation's", async () => {
    await writeDocument(at.A, `# Kündigungen\n\n${'Alle Kündigungen werden von der Verwaltung geprüft und danach bestätigt. '.repeat(5)}`)
    const base = `/api/v1/orgs/${at.A.orgId}`
    const thread = await w.call(editor, 'POST', `${base}/documents/${at.A.documentId}/comment-threads`, { anchor: { type: 'document' }, body: 'Mahngebühren fehlen' })
    expect(thread.status).toBe(201)
    await w.t.db.withOrg(at.A.orgId, (tx) => indexThread(tx, (thread.body as { id: string }).id))
    expect((await specs(viewer, 'Mahngebühr in:comments')).map(marked)).toEqual([['Mahngebühren']])
    const item = await w.call(editor, 'POST', `${base}/spec-projects/${at.A.projectId}/work-items`, { title: 'Lieferscheine exportieren' })
    expect(item.status).toBe(201)
    await w.t.db.withOrg(at.A.orgId, (tx) => indexWorkItem(tx, (item.body as { id: string }).id))
    const [hit] = await specs(viewer, 'Lieferschein in:items')
    expect(hit).toMatchObject({ title: 'Lieferscheine exportieren' })
    expect(marked(hit!)).toEqual(['Lieferscheine'])
    // its key still finds it first
    const key = (item.body as { key: string }).key
    expect((await specs(viewer, key))[0]).toMatchObject({ title: 'Lieferscheine exportieren' })
    const ja = await w.call(editor, 'POST', `${base}/spec-projects/${at.A.projectId}/work-items`, { title: '納品書を印刷する' })
    await w.t.db.withOrg(at.A.orgId, (tx) => indexWorkItem(tx, (ja.body as { id: string }).id))
    expect((await specs(viewer, '納品書')).map((r) => [r.title, marked(r)])).toEqual([['納品書を印刷する', ['納品書']]])
  })

  test('a comment as long as one may be, in Japanese, is found by its last words', async () => {
    const id = await aFile(at.A, 'long.md', `${'請求書を十年間保存する。'.repeat(3000)}最後に印紙税の扱いを述べる。`)
    expect(await names('印紙税')).toEqual(['long.md'])
    await w.t.admin`delete from knowledge_files where id = ${id}`
  })

  test('hostile questions are words, never an error', async () => {
    for (const q of ["')|('a", "請求'書 & !x:*", '" or "', '請求書 or', '-"', ':*請', "'; drop table specs; --", '\\ 請\\求', '<b>請求書</b>', '請'.repeat(490)]) {
      expect(await knowledge(viewer, q)).toBeArray()
      expect(await specs(viewer, q.slice(0, 190))).toBeArray()
    }
  })
})

describe('English results do not change', () => {
  const WORDS = ['invoice', 'invoices', 'refund', 'approve', 'approved', 'approval', 'limit', 'limits', 'manager', 'the', 'of', 'payment', 'pay', 'RE-2024-17', 'late', 'fees', 'archive', 'customer', 'reports', 'monthly']
  /** The same sequence each run. */
  let seed = 7
  const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
  const words = (n: number) => Array.from({ length: n }, () => WORDS[next(WORDS.length)]!).join(' ')

  test('the same rows, order, scores and snippets as the functions of the release before, over 300 questions', async () => {
    for (let i = 0; i < 25; i++) {
      await aFile(at.B, `en-${i}.md`, Array.from({ length: 4 }, (_, k) => `# ${words(2)} ${k}\n\nWhen the ${words(12)}, it is ${words(20)}. This is ${words(8)}.`).join('\n\n'))
    }
    await writeDocument(at.B, Array.from({ length: 60 }, (_, k) => `## ${words(2)} ${k}\n\nWhen the ${words(12)}, it is ${words(20)}. This is ${words(8)}.\n`).join('\n'))
    const [org] = (await w.t.admin`select search_configs from organizations where id = ${at.B.orgId}`) as Array<{ search_configs: string[] }>
    expect(org!.search_configs).toEqual([])
    const [left] = (await w.t.admin`
      select (select count(*) from knowledge_chunks where org_id = ${at.B.orgId} and search_words is not null)::int as k,
             (select count(*) from spec_search_chunks where org_id = ${at.B.orgId} and search_words is not null)::int as s`) as Array<{ k: number; s: number }>
    expect(left).toEqual({ k: 0, s: 0 })
    let hits = 0
    let alternatives = 0
    for (let i = 0; i < 300; i++) {
      const parts = Array.from({ length: 1 + next(4) }, () => WORDS[next(WORDS.length)]!)
      const q = [parts.join(' '), `"${parts.join(' ')}"`, parts.join(' or '), `${parts.join(' ')}`][next(4)]!
      await w.t.db.withOrg(at.B.orgId, async (tx) => {
        const kq = await questionQueries(tx, readQuestion(q), { asWritten: false })
        const before = [...(await tx.sql`select * from knowledge_search(websearch_to_tsquery('english', ${q}), true, ${at.B.projectId}::uuid, '{}'::uuid[], 2, 20)`)]
        const after = kq ? [...(await tx.sql`select * from knowledge_search_languages(${kq.english}::tsquery, ${kq.configs}::text[], ${kq.queries}::text[]::tsquery[], true, ${at.B.projectId}::uuid, '{}'::uuid[], 2, 20)`)] : []
        if (kq?.english?.includes(' | ')) {
          // one of its words is enough: among passages with the same score the rarest word comes first since 0387 (#1712). The scores are the same,
          // and each row is one that the old function finds with this score when it may give all
          const all = (await tx.sql`select * from knowledge_search(websearch_to_tsquery('english', ${q}), true, ${at.B.projectId}::uuid, '{}'::uuid[], 100, 1000)`) as unknown[]
          const scores = (rows: unknown[]) => rows.map((row) => (row as { score: number }).score)
          expect([q, scores(after)]).toEqual([q, scores(before)])
          for (const row of after) expect(all).toContainEqual(row)
          alternatives += 1
        } else expect([q, after]).toEqual([q, before])
        const sq = await questionQueries(tx, readQuestion(q), { asWritten: true })
        const none = null
        const old = sq
          ? [...(await tx.sql`
              select id, heading_path, snippet from spec_search(websearch_to_tsquery('english', ${q}) || websearch_to_tsquery('simple', ${q}), ${`{${at.B.projectId}}`}::uuid[],
                ${none}::text[], ${none}::uuid[], ${none}::text[], ${none}::text[], ${none}::uuid, ${none}::boolean, ${none}::text, ${none}::uuid[], 21, 0)`)]
          : []
        const now = sq
          ? [...(await tx.sql`
              select id, heading_path, snippet from spec_search_languages(${sq.english}::tsquery, ${sq.configs}::text[], ${sq.queries}::text[]::tsquery[], false, ${`{${at.B.projectId}}`}::uuid[],
                ${none}::text[], ${none}::uuid[], ${none}::text[], ${none}::text[], ${none}::uuid, ${none}::boolean, ${none}::text, ${none}::uuid[], 21, 0)`)]
          : []
        expect([q, now]).toEqual([q, old])
        hits += now.length + after.length
      })
    }
    // the comparison compared something
    expect(hits).toBeGreaterThan(1000)
    expect(alternatives).toBeGreaterThan(40)
  })

  test('an excluded word is now excluded in each of its forms', async () => {
    await writeDocument(at.B, '## One\n\nThe draft invoice of May.\n\n## Two\n\nThe final invoice of May.\n')
    expect((await specs(c.members.B.owner, 'invoice -drafts', at.B)).map((r) => r.headingPath)).toEqual(['Two'])
  })
})

describe('the language of a file, chosen by a person', () => {
  const file = (fileId: string, place = at.A) => `/api/v1/orgs/${place.orgId}/knowledge/${fileId}`
  const registry = new JobRegistry()
  registerKnowledgeLanguageJob(registry)

  /** Runs what is queued as the worker would; answers how many ran. */
  async function runLanguageJobs(): Promise<number> {
    const queue = createJobQueue(w.t.db)
    const jobs = await queue.claim('lang-test', ['knowledge.language'], 100, 60)
    for (const job of jobs) {
      const log = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
      await registry.get('knowledge.language')!.handler(job.payload, ctx)
      await queue.complete(job.id, 'lang-test')
    }
    return jobs.length
  }

  test('a person who may change files corrects it, the search follows, and "as found" goes back; the choice is audited and kept by a new text', async () => {
    // a list of words in no sentence, in an organisation that has nothing but English: read as English
    const by = c.members.B.owner
    const find = async (q: string) => (await knowledge(by, q, at.B)).map((h) => h.name)
    const id = await aFile(at.B, 'liste.md', 'Kostenstellen, Spesenbelege. ')
    let shown = (await w.call(by, 'GET', file(id, at.B))).body as { file: KnowledgeFile }
    expect(shown.file).toMatchObject({ languages: [], language: null })
    expect(await find('Kostenstelle')).toEqual([])

    const res = await w.call(by, 'PATCH', file(id, at.B), { language: 'de' })
    expect(res.status).toBe(200)
    expect((res.body as { file: KnowledgeFile }).file).toMatchObject({ language: 'de', status: 'ready' })
    // searched as it was until the job has read it
    expect(await find('Kostenstellen')).toEqual(['liste.md'])
    expect(await runLanguageJobs()).toBe(1)
    expect(await find('Kostenstelle')).toEqual(['liste.md'])
    // the same choice again changes nothing
    expect((await w.call(by, 'PATCH', file(id, at.B), { language: 'de' })).status).toBe(200)
    expect(await runLanguageJobs()).toBe(0)
    const audit = (await w.t.admin`select details from audit_events where target_id = ${id} and action = 'specs.knowledge.file_language_set'`) as Array<{ details: unknown }>
    expect(audit.map((a) => a.details)).toEqual([{ project_id: at.B.projectId, language: 'de' }])

    // a new text keeps it
    await index(at.B, id, 'Umlagen und Verteilungsschlüssel')
    expect(await find('Umlage')).toEqual(['liste.md'])

    expect((await w.call(by, 'PATCH', file(id, at.B), { language: null })).status).toBe(200)
    expect(await runLanguageJobs()).toBe(1)
    shown = (await w.call(by, 'GET', file(id, at.B))).body as { file: KnowledgeFile }
    expect(shown.file.language).toBeNull()
  })

  test('a Viewer, another organisation and an unknown language are refused; two choices at once end as the last', async () => {
    const id = await aFile(at.A, 'rechte.md', 'Zahlungsziele und Skonti')
    expect((await w.call(viewer, 'PATCH', file(id), { language: 'de' })).status).toBe(403)
    expect((await w.call(c.members.B.owner, 'PATCH', file(id), { language: 'de' })).status).toBe(404)
    for (const language of ['xx', 'DE', '', 7, 'german']) expect((await w.call(editor, 'PATCH', file(id), { language })).status).toBe(400)
    const both = await Promise.all([w.call(editor, 'PATCH', file(id), { language: 'fr' }), w.call(editor, 'PATCH', file(id), { language: 'de' })])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    await runLanguageJobs()
    const [row] = (await w.t.admin`select f.language, c.search_configs as configs from knowledge_files f join knowledge_chunks c on c.file_id = f.id where f.id = ${id}`) as Array<{ language: string; configs: string[] }>
    expect(row!.configs).toEqual([{ fr: 'french', de: 'german' }[row!.language]!])
    // a file deleted before the job runs: nothing to do
    expect((await w.call(editor, 'PATCH', file(id), { language: 'es' })).status).toBe(200)
    expect((await w.call(editor, 'DELETE', file(id))).status).toBe(204)
    expect(await runLanguageJobs()).toBe(1)
  })
})

describe('passages indexed before LNG-2 (the job search.languages)', () => {
  /** The rows as the release before wrote them. */
  const forget = async () => {
    await w.t.admin`update knowledge_chunks set search_configs = null, search_words = null where org_id = ${at.A.orgId}`
    await w.t.admin`update spec_search_chunks set search_configs = null, search_words = null where org_id = ${at.A.orgId}`
    await w.t.admin`update knowledge_files set languages = '{}' where org_id = ${at.A.orgId}`
    await w.t.admin`update organizations set search_configs = '{}' where id = ${at.A.orgId}`
  }
  const waiting = async () => {
    const [r] = (await w.t.admin`select (select count(*) from knowledge_chunks where search_configs is null)::int + (select count(*) from spec_search_chunks where search_configs is null)::int as n`) as Array<{ n: number }>
    return r!.n
  }

  test('they are searched as before, then read until none is left, and found in their language', async () => {
    await writeDocument(at.A, `# Billing\n\n${POLICIES.map((p) => `## Part ${p.language}\n\n${p.text}`).join('\n\n')}\n`)
    await forget()
    expect(await names('Rechnungen')).toEqual(['de.md'])
    expect(await names('Rechnung')).toEqual([])
    expect(await headings('invoice')).toContain('Part en')
    // no time left: it stops, and the next run goes on
    expect(await readUnread(w.t.db, { runMs: 0 })).toEqual({ objects: 0, failed: 0, finished: false })
    const done = await readUnread(w.t.db)
    expect(done).toMatchObject({ failed: 0, finished: true })
    expect(done.objects).toBeGreaterThan(POLICIES.length)
    expect(await waiting()).toBe(0)
    expect(await names('Rechnung')).toEqual(['de.md'])
    expect(await headings('請求書')).toContain('Part ja')
    const [row] = (await w.t.admin`select languages from knowledge_files where name = 'de.md'`) as Array<{ languages: string[] }>
    expect(row!.languages).toEqual(['de'])
    expect(await readUnread(w.t.db)).toEqual({ objects: 0, failed: 0, finished: true })
  })

  test('one that cannot be read stays English and does not come back', async () => {
    await forget()
    await w.t.admin.unsafe(`
      create function refuse_words() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$;
      create trigger refuse_words before update on spec_search_chunks for each row when (new.object_type = 'comment' and new.search_words is not null) execute function refuse_words()`)
    const warnings: unknown[] = []
    const done = await readUnread(w.t.db, { log: { warn: (_m: string, fields?: unknown) => void warnings.push(fields) } as never })
    expect(done.finished).toBe(true)
    expect(done.failed).toBe(1)
    expect(warnings).toHaveLength(1)
    expect(await waiting()).toBe(0)
    await w.t.admin.unsafe('drop trigger refuse_words on spec_search_chunks; drop function refuse_words()')
    expect((await specs(viewer, 'Mahngebühren in:comments')).map(marked)).toEqual([['Mahngebühren']])
  })

  test('a search does not wait for a passage that is being read', async () => {
    await forget()
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    let writing = () => {}
    const wrote = new Promise<void>((resolve) => (writing = resolve))
    const rebuild = w.t.db.withOrg(at.A.orgId, async (tx) => {
      await indexDocument(tx, at.A.documentId)
      writing()
      await held
    })
    await wrote
    const started = performance.now()
    expect(await headings('invoice')).toContain('Part en')
    expect(performance.now() - started).toBeLessThan(1000)
    release()
    await rebuild
    await readUnread(w.t.db)
    expect(await headings('Rechnung')).toContain('Part de')
  })
})

test('a question that needs one of its words: in each language the rarest word comes first among passages with the same score (#1712)', async () => {
  const by = c.members.B.owner
  // twelve older files with the common word, then one with the other
  for (let i = 0; i < 12; i++) await aFile(at.B, `mahnung-${i}.md`, `Die Mahnung ${i} liegt noch immer bei der Abteilung im zweiten Stock, und niemand hat sie bis heute gelesen oder beantwortet.`)
  await aFile(at.B, 'quittung.md', 'Die Quittung liegt noch immer bei der Abteilung im zweiten Stock, und niemand hat sie bis heute gelesen oder beantwortet.')
  await aFile(at.B, 'parrot.md', 'The parrot is still with the department on the second floor, and nobody has read or answered it until today.')
  const found = (await knowledge(by, 'Mahnungen or Quittungen or parrots', at.B)).map((h) => h.name)
  expect(found.slice(0, 2).sort()).toEqual(['parrot.md', 'quittung.md'])
  expect(found.slice(2)).toEqual(Array.from({ length: 12 }, (_, i) => `mahnung-${i}.md`))
  // a question of one word, and one that needs both, as ever: the oldest file first
  expect((await knowledge(by, 'Mahnungen', at.B)).map((h) => h.name)).toEqual(Array.from({ length: 12 }, (_, i) => `mahnung-${i}.md`))
  expect((await knowledge(by, 'Mahnungen Abteilung', at.B)).map((h) => h.name)).toHaveLength(12)
})

test('queriesOf gives PostgreSQL arrays of the same length, and English apart', () => {
  expect(queriesOf([{ config: 'german', query: "'a\"b'" }])).toEqual({ english: null, configs: '{"german"}', queries: '{"\'a\\"b\'"}' })
})

test('a word is found that a file or a document has in other characters than people type: a soft hyphen, letters written apart, joined letters', async () => {
  const text = 'The re\u00ADtention of the U\u0308bersicht is con\uFB01rmed in the o\uFB03ce under the number QX\u20119917, as the auditors have asked for it.'
  await aFile(at.A, 'looks-the-same.md', `# Other characters\n\n${text}`)
  await writeDocument(at.A, `# Requirements\n\n## Other characters\n\n${text}`)
  for (const q of ['retention Übersicht', 'confirm office', 'QX-9917', 'U\u0308bersicht con\uFB01rm']) {
    expect([q, await names(q), (await specs(viewer, q)).length]).toEqual([q, ['looks-the-same.md'], 1])
  }
  const [hit] = await knowledge(viewer, 'retention')
  expect(hit!.snippet.replaceAll('\u00AD', '')).toContain('The retention of')
})

test('a word is found with and without its accents, in both searches, whichever way the text has it, and marked there', async () => {
  const german = '# Fluggutscheine\n\nDie Größe der Rückerstattung wird in der Straßenkasse geprüft, und im Café am Flughafen nimmt man den Gutschein nicht an, wenn die Buchung schon älter als zwölf Monate ist.'
  const old = '# KUNDENSTAMM\n\nDas Feld GROESSE der alten Tabelle wird bei der Rueckerstattung nicht gelesen, und die Aenderung der Adresse kommt erst am naechsten Tag an, weil der Lauf in der Nacht nicht ueber die Kasse geht.'
  const french = '# Virements\n\nLe prélèvement de la société est refusé quand le crédit du client a été dépassé, et le guichet à l’aéroport ne paie pas les virements qui ont été reçus après la clôture de la journée.'
  const english = '# Desserts\n\nThe crème brûlée of the café is not part of the voucher that the passenger is given for a delay, and Müller has to sign for it at the desk.'
  await aFile(at.A, 'zz-german.md', german)
  await aFile(at.A, 'zz-old.md', old)
  await aFile(at.A, 'zz-french.md', french)
  await aFile(at.A, 'zz-english.md', english)
  const found = async (q: string) => (await names(q)).filter((name) => name.startsWith('zz-'))
  for (const [q, files] of [
    // the umlaut as two letters, both ways
    ['Rückerstattung', ['zz-german.md', 'zz-old.md']],
    ['Rueckerstattung', ['zz-german.md', 'zz-old.md']],
    ['ruckerstattungen', ['zz-german.md']],
    ['groesse rueckerstattung', ['zz-german.md', 'zz-old.md']],
    ['Größe Rückerstattung', ['zz-german.md', 'zz-old.md']],
    // left out in each form
    ['Rückerstattung -Größe', []],
    ['Rueckerstattung -Tabelle', ['zz-german.md']],
    // no accent typed, and one typed for a text without it
    ['cafe', ['zz-english.md', 'zz-german.md']],
    ['prelevement refuse', ['zz-french.md']],
    ['cloture', ['zz-french.md']],
    ['"creme brulee"', ['zz-english.md']],
    ['Mueller', ['zz-english.md']],
    ['Muller', ['zz-english.md']],
    ['adrèsse', ['zz-old.md']],
  ] as const) expect([q, await found(q)]).toEqual([q, [...files]])

  await writeDocument(at.A, `# Requirements\n\n## Gutscheine\n\n${german.slice(18)}\n\n## Kundenstamm\n\n${old.slice(15)}\n\n## Virements\n\n${french.slice(13)}`)
  for (const [q, heading, words] of [
    ['cafe', 'Gutscheine', ['Café']],
    ['Groesse', 'Gutscheine', ['Größe']],
    ['prelevement', 'Virements', ['prélèvement']],
    ['Größe Tabelle', 'Kundenstamm', ['GROESSE', 'Tabelle']],
  ] as const) {
    const hit = (await specs(viewer, q)).find((r) => r.headingPath?.endsWith(heading))
    expect([q, hit && marked(hit)]).toEqual([q, [...words]])
  }
})
