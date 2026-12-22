#!/usr/bin/env bun
/**
 * LNG-2: whether a search waits while the passages indexed before LNG-2 are read again in their languages (the job
 * `search.languages`, src/text-search/rebuild.ts). Fills a database made by PLT-02's `createTestDatabase()` with one
 * organisation of `--passages` knowledge passages (100 a file) and a tenth as many of Specs, a third of them English,
 * German and Japanese each, marks them as not read, then runs the job without its time limit while `--searchers` people
 * search both, one question after the other. Prints how long the rebuild took, the p50, p95 and longest search before,
 * during and after it, how many of 10 looks a second saw a session waiting for a lock, and the most a question took
 * longer during the rebuild than its longest without it; exits 1 when that is over `--budget-ms` (1,000), or a session
 * waited for a lock. Before the rebuild the German and Japanese questions find next to nothing, so their time without
 * it is the one after it. The database is dropped at the end.
 *
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun apps/platform-api/scripts/search-languages-bench.ts
 *   … --passages 200000 --searchers 2 --budget-ms 1000
 */
import { cpus } from 'node:os'
import { createPgKnowledgeRetriever } from '../src/knowledge/retrieve.ts'
import { indexDocument } from '../src/specs/search/indexer.ts'
import { searchSpecs } from '../src/specs/search/query.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../src/specs/store.ts'
import { readUnread } from '../src/text-search/rebuild.ts'
import { orgsWorld, twoOrgs } from '../test/helpers/two-orgs.ts'

const arg = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`)
  const n = at >= 0 ? Number(process.argv[at + 1]) : fallback
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1`)
  return n
}
const PASSAGES = arg('passages', 200_000)
const SEARCHERS = arg('searchers', 2)
const BUDGET_MS = arg('budget-ms', 1000)
const PER_FILE = 100

/** Sentences with `{}` for a word of the list: 40 x 40 combinations a language, so a question finds a part of them. */
const LANGUAGES = [
  {
    sentence: 'The {} of the customer is checked by the {} team before it is sent, and a copy of it is kept for ten years. ',
    words: 'invoices refunds contracts orders receipts reminders deposits payments quotes deliveries reports audits tickets accounts licences budgets samples batches permits claims'.split(' '),
    asks: ['invoice', 'refund contract', 'customer payments', '"kept for ten years" deposit'],
  },
  {
    sentence: 'Die {} des Kunden werden vor dem Versand von der Abteilung für {} geprüft, und eine Kopie wird zehn Jahre aufbewahrt. ',
    words: 'Rechnungen Erstattungen Verträge Bestellungen Quittungen Mahnungen Kautionen Zahlungen Angebote Lieferungen Berichte Prüfungen Anfragen Konten Lizenzen Haushalte Muster Chargen Genehmigungen Forderungen'.split(' '),
    asks: ['Rechnung', 'Erstattung Vertrag', 'Kunde Zahlung', 'Mahnung or Quittung'],
  },
  {
    sentence: '顧客の{}は発送の前に{}の担当部署が確認し、写しを十年間保存する。',
    words: '請求書 返金 契約書 注文書 領収書 督促状 保証金 支払 見積書 納品書 報告書 監査 問合せ 口座 免許 予算 見本 製造番号 許可証 債権'.split(' '),
    asks: ['請求書', '返金 契約書', '顧客の支払', '十年間保存 保証金'],
  },
] as const

const text = (i: number): string => {
  const l = LANGUAGES[i % 3]!
  let out = ''
  for (let k = 0; out.length < (i % 3 === 2 ? 350 : 900); k++) out += l.sentence.replace('{}', l.words[(i * 7 + k * 3) % 20]!).replace('{}', l.words[(i * 11 + k * 5) % 20]!)
  return out.trim()
}
interface Timed {
  ms: number
  /** Which search, and the question. */
  what: string
}
const summary = (times: Timed[]): string => {
  const s = times.toSorted((a, b) => a.ms - b.ms)
  const p = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]
  return `${s.length} searches, p50 ${p(0.5)?.ms.toFixed(0)} ms, p95 ${p(0.95)?.ms.toFixed(0)} ms, longest ${p(1)?.ms.toFixed(0)} ms (${p(1)?.what})`
}

const w = await orgsWorld()
let code = 0
try {
  const { orgA, members } = await twoOrgs(w, 'langbench')
  const owner = members.A.owner
  const actor = { userId: owner.userId, source: 'person' as const }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(orgA.id, fn, { userId: owner.userId })
  const projectId = await inOrg(async (tx) => (await createProject(tx, sctx, actor, { name: 'Bench', key: 'BNC', description: '', visibility: 'private' })).id)

  const seeding = performance.now()
  const files = Math.ceil(PASSAGES / PER_FILE)
  await w.t.admin`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status)
    select gen_random_uuid(), ${orgA.id}, ${projectId}, 'f-' || n, 'file', 1, 'ready' from generate_series(0, ${files - 1}::int) n`
  const texts = Array.from({ length: 1200 }, (_, i) => text(i))
  await w.t.admin`create table bench_texts as select (i - 1)::int as id, t from jsonb_array_elements_text(${JSON.stringify(texts)}::text::jsonb) with ordinality as x(t, i)`
  // the organisation's rows as the release before LNG-2 wrote them
  await w.t.admin`
    insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
    select ${orgA.id}, f.id, 1, ${projectId}, n % ${PER_FILE}, array['Section ' || n % 40], 'Section ' || n % 40, t.t
    from generate_series(0, ${PASSAGES - 1}::int) n
    join (select id, substr(name, 3)::int as k from knowledge_files where org_id = ${orgA.id}) f on f.k = n / ${PER_FILE}
    join bench_texts t on t.id = n % 1200`
  const documents = Math.ceil(PASSAGES / 10 / PER_FILE)
  for (let d = 0; d < documents; d++) {
    await inOrg(async (tx) => {
      const { documents: made } = await createSpec(tx, sctx, actor, projectId, { name: `Spec ${d}`, type: 'feature', flow: 'requirements-first' })
      const id = made.find((x) => x.kind === 'requirements')!.id
      const markdown = Array.from({ length: PER_FILE }, (_, k) => `## Part ${k}\n\n${texts[(d * PER_FILE + k) % 1200]}\n`).join('\n')
      await tx.sql`update spec_documents set markdown = ${markdown} where id = ${id}`
      await indexDocument(tx, id)
    })
  }
  await w.t.admin`update spec_search_chunks set search_configs = null, search_words = null`
  await w.t.admin`update organizations set search_configs = '{}'`
  await w.t.admin.unsafe('vacuum analyze knowledge_chunks; ')
  await w.t.admin.unsafe('vacuum analyze spec_search_chunks')
  const [n] = (await w.t.admin`select (select count(*) from knowledge_chunks where search_configs is null)::int as k, (select count(*) from spec_search_chunks where search_configs is null)::int as s`) as Array<{ k: number; s: number }>
  console.log(`${n!.k} knowledge passages in ${files} files and ${n!.s} of Specs, not read yet (made in ${((performance.now() - seeding) / 1000).toFixed(0)} s; ${cpus()[0]?.model}, ${cpus().length} cores)`)

  const retriever = createPgKnowledgeRetriever()
  const asks = LANGUAGES.flatMap((l) => [...l.asks])
  let at = 0
  const one = async (): Promise<Timed> => {
    // each question in both searches, over the rounds
    const q = asks[at % asks.length]!
    const knowledge = (at + Math.floor(at / asks.length)) % 2 === 0
    at++
    const started = performance.now()
    if (knowledge) await inOrg((tx) => retriever.search(tx, { projectId, viewerId: owner.userId, query: q }))
    else await inOrg((tx) => searchSpecs(tx, { userId: owner.userId, orgRole: 'owner' }, { q }))
    return { ms: performance.now() - started, what: `${knowledge ? 'Knowledge' : 'Specs'}: ${q}` }
  }
  const rounds = async (count: number) => {
    const times: Timed[] = []
    for (let i = 0; i < count; i++) times.push(await one())
    return times
  }
  await rounds(24)
  const quiet = await rounds(72)
  console.log(`before: ${summary(quiet)}`)

  let done = false
  const during: Timed[] = []
  let looks = 0
  const waits: string[] = []
  const watcher = (async () => {
    while (!done) {
      const rows = (await w.t.admin`
        select left(query, 80) as query from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`) as Array<{ query: string }>
      looks++
      waits.push(...rows.map((r) => r.query))
      await Bun.sleep(100)
    }
  })()
  const searchers = Array.from({ length: SEARCHERS }, async () => {
    while (!done) during.push(await one())
  })
  const started = performance.now()
  const result = await readUnread(w.t.db, { runMs: 3_600_000 })
  const seconds = (performance.now() - started) / 1000
  done = true
  await Promise.all([...searchers, watcher])
  console.log(`rebuild: ${result.objects} files and documents, ${result.failed} failed, ${seconds.toFixed(0)} s (${Math.round((n!.k + n!.s) / seconds)} passages a second)`)
  console.log(`during: ${summary(during)}`)
  console.log(`waiting for a lock: ${waits.length} sessions in ${looks} looks${waits.length > 0 ? `: ${[...new Set(waits)].join('; ')}` : ''}`)
  const after = await rounds(72)
  console.log(`after: ${summary(after)}`)
  const longest = (times: readonly Timed[], what: string) => Math.max(0, ...times.filter((t) => t.what === what).map((t) => t.ms))
  const added = during.map((t) => ({ what: t.what, ms: t.ms - longest([...quiet, ...after], t.what) })).toSorted((a, b) => b.ms - a.ms)[0]!
  console.log(`the most the rebuild added to a search: ${added.ms.toFixed(0)} ms (${added.what})`)
  const found = await inOrg((tx) => retriever.search(tx, { projectId, viewerId: owner.userId, query: 'Rechnung' }))
  if (!result.finished || result.failed > 0 || found.length === 0 || waits.length > 0) code = 1
  if (added.ms > BUDGET_MS) {
    console.error(`the rebuild made a search wait longer than ${BUDGET_MS} ms`)
    code = 1
  }
} finally {
  await w.close()
}
process.exit(code)
