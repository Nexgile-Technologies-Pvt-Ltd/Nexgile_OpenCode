/** EAS-5: with 1,000 features, 1,000 files and 20,000 messages in one project (and as much again in others) an answer is there in under a second. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { cpus } from 'node:os'
import { countOf, searchWorld, type SearchWorld } from './world.ts'

setDefaultTimeout(300_000)

let s: SearchWorld
beforeAll(async () => {
  s = await searchWorld('evl')
}, 120_000)
afterAll(() => s?.close())

const FEATURES = 1_000
const FILES = 1_000
const MESSAGES = 20_000
const LIMIT_MS = 1_000

test('p95 under a second over all kinds, and in each tab', async () => {
  const [p, other] = [await s.project('Large'), await s.project('Beside', { visibility: 'organisation' })]
  const sql = s.w.t.admin
  // words of a made-up shop: common ones in many rows, and rare ones
  const words = `(array['invoice','deputy','approve','voucher','basket','refund','parcel','supplier','customer','total','discount','return','receipt','warehouse','delivery','account','password','session','report','archive'])`
  const sentence = (n: string) => `(select string_agg(${words}[1 + (hashtext(${n}::text || k) & 1023) % 20], ' ' order by k) || ' rare' || (${n} % 500) from generate_series(1, 30) k)`
  for (const project of [p.projectId, other.projectId]) {
    await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      select gen_random_uuid(), ${s.A}, ${project}, 'feature', 'feature-' || n, 'Feature ' || n, 'x', repeat('0', 64), 1 from generate_series(1, ${FEATURES}) n`
    await sql.unsafe(`insert into spec_search_chunks (org_id, project_id, object_type, object_id, document_id, chunk_index, heading_path, anchor, text, text_hash)
      select d.org_id, d.project_id, 'document', d.id, d.id, c, d.title || ' > Rules', '{"block":0}'::jsonb, d.title || ' ' || ${sentence('(hashtext(d.id::text) % 100000 + c)')}, encode(sha256((d.id || '-' || c)::bytea), 'hex')
      from spec_documents d, generate_series(0, 4) c where d.project_id = $1::uuid and d.kind = 'feature'`, [project])
    await sql`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) select gen_random_uuid(), ${s.A}, ${project}, 'Manual ' || n || '.pdf', 'file', 1, 'ready', ${s.owner.userId} from generate_series(1, ${FILES}) n`
    await sql.unsafe(`insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
      select f.org_id, f.id, 1, f.project_id, c, array['Part ' || c], 'Part ' || c, ${sentence('(hashtext(f.id::text) + c)')} from knowledge_files f, generate_series(0, 19) c where f.project_id = $1::uuid`, [project])
    await sql`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at)
      select gen_random_uuid(), ${s.A}, ${project}, n, 'Message ' || n, 'x', 'member', '{"kind":"member"}'::jsonb, now() - n * interval '1 minute' from generate_series(1, ${MESSAGES}) n`
    await sql.unsafe(`insert into spec_search_chunks (org_id, project_id, object_type, object_id, chunk_index, heading_path, anchor, text, text_hash)
      select f.org_id, f.project_id, 'feedback', f.id, 0, f.title, '{}'::jsonb, 'FB-' || f.number || ' ' || ${sentence('f.number')}, encode(sha256(f.id::text::bytea), 'hex') from feedback_items f where f.project_id = $1::uuid`, [project])
  }
  await sql`analyze spec_search_chunks`
  await sql`analyze knowledge_chunks`
  await sql`analyze knowledge_files`
  await sql`analyze feedback_items`

  const questions = ['deputy approve invoice', 'voucher', 'rare77', 'refund parcel', '"deputy approve"', 'invoice or basket', 'FB-19999', 'Manual 512', 'customers returned receipts', 'supplier discount rare12', 'nothing of this is there', 'invoic']
  const times: number[] = []
  const slow: string[] = []
  const timed = async (q: string, extra: Record<string, string>) => {
    const started = performance.now()
    const page = await s.search(s.owner, q, { partly: 'true', ...extra })
    const ms = performance.now() - started
    times.push(ms)
    if (ms > LIMIT_MS) slow.push(`${q} ${JSON.stringify(extra)}: ${Math.round(ms)} ms`)
    return page
  }
  const first = await timed('voucher', { projectId: p.projectId })
  expect([countOf(first, 'feedback')! > 1_000, countOf(first, 'knowledge')! > 100, countOf(first, 'requirements')! > 100, new Set(first.items.map((i) => i.tab)).size]).toEqual([true, true, true, 3])
  const { projectId } = p
  const narrowed: Array<Record<string, string>> = [{ projectId }, {}, { projectId, tab: 'knowledge' }, { projectId, tab: 'feedback' }, { projectId, since: '7' }]
  for (let round = 0; round < 3; round++) for (const q of questions) for (const extra of narrowed) await timed(q, extra)
  const sorted = times.toSorted((a, b) => a - b)
  const at = (share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!)
  console.log(`${times.length} searches: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, longest ${at(1)} ms (${cpus()[0]?.model}, ${cpus().length} cores)${slow.length > 0 ? `\n${slow.join('\n')}` : ''}`)
  expect(at(0.95)).toBeLessThan(LIMIT_MS)
})
