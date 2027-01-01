/**
 * A file of Knowledge that had to go (SRC-19, docs/specs/removed-files.md) takes its sentences out of the company map with it: out of the sources of each entry, out of what an entry says in the
 * words of the file, out of the texts of earlier versions, and out of a draft that is being made. Nobody can open the file any more, so nobody would see that they still stand there. Words that
 * a person wrote are left, and the report of the file names them. What counts goes on counting: who approved it, approved the rest as well.
 */
import { type EntryContent, type MapEntry, meaningText, newsText, textDigest } from '@nexgile/agent-ontology/entry'
import { holdsSentence, sentencesOf } from '@nexgile/agent-ontology/papers'
import type { Source } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapKind } from '@nexgile/platform-client'
import { digestOf } from '../../studio/ontology/store.ts'
import type { MapTable } from '../access.ts'
import { beginWrite, endWrite, lockMap, wordsOf } from '../store.ts'
import { paperSource } from './changes/judge.ts'

const IN_WORDS = ['description', 'note'] as const

/** What an entry calls a file that is gone, because its name can say as much as a sentence of it. `gone` is an id of no file, so nobody may open it. */
const nameOfGone = (gone: string) => `deleted ${gone}`

/** The entry without what it has from this document but that there is one. `refs`: from what it calls the document to what it calls it now. The same object when it has nothing. */
function without(content: EntryContent, refs: ReadonlyMap<string, string>): EntryContent {
  const isOf = (one: Source): boolean => one.kind === 'document' && refs.has(one.ref)
  const all: Source[] = Array.isArray(content.source) ? content.source : content.source ? [content.source as Source] : []
  if (!all.some((one) => isOf(one) && (one.quote !== undefined || one.place !== undefined || refs.get(one.ref) !== one.ref))) return content
  const sentences = sentencesOf(content, (ref) => refs.has(ref))
  const bare = (one: Source): Source => { if (!isOf(one)) return one; const { quote: _quote, place: _place, ...rest } = one; return { ...rest, ref: refs.get(one.ref)! } as Source }
  const left: Record<string, unknown> = { ...content, source: Array.isArray(content.source) ? content.source.map(bare) : bare(content.source as Source) }
  for (const name of IN_WORDS) if (typeof left[name] === 'string' && holdsSentence(left[name], sentences)) delete left[name]
  return left as unknown as EntryContent
}

/** What the program found last (`newsText` of the package), without the file. Words that are none of this form are left out: nobody could say what of the file is in them. */
function foundWithout(text: string, refs: ReadonlyMap<string, string>): string {
  try {
    const old = JSON.parse(text) as EntryContent
    const now = without(old, refs)
    return now === old ? text : newsText(now as Parameters<typeof newsText>[0])
  } catch {
    return [...refs.keys()].some((ref) => text.includes(ref)) ? '' : text
  }
}
/** Where the program found it (`originOf` of the package: the kind, the kind of the source, which one, where in it, the sentence). Each keeps one of its own, so that two entries of one file are not taken for the same. */
function originWithout(text: string, refs: ReadonlyMap<string, string>, id: string): string {
  const end = text.lastIndexOf(']') + 1
  try {
    const [kind, sourceKind, ref] = JSON.parse(text.slice(0, end)) as [string, string, string]
    return sourceKind === 'document' && refs.has(ref) ? JSON.stringify([kind, sourceKind, refs.get(ref), id, '']) : text
  } catch {
    return [...refs.keys()].some((ref) => text.includes(ref)) ? JSON.stringify([id]) : text
  }
}

interface Row { kind: CompanyMapKind; id: string; version: number; content: string; about: string }
interface Changed { kind: CompanyMapKind; id: string; version: number; content: string; about: string; digest: string; words: string; meaning: string; before: string[]; after: string[]; names: string[][] }

/** What a row says without the file. Every digest of a content that changes is exchanged as well, or an approval would be one of something else. */
async function forgotten({ kind, id, version, content, about }: Row, fileId: string, gone: string | null): Promise<Changed | null> {
  const beside = JSON.parse(about) as { documents?: Record<string, string> } & Record<string, unknown>
  const refs = new Map(Object.entries(beside.documents ?? {}).flatMap(([ref, file]): [string, string][] => (file === fileId ? [[ref, gone === null ? ref : nameOfGone(gone)]] : [])))
  const digests: [string, string][] = []
  const next = async (old: EntryContent): Promise<EntryContent> => {
    const now = without(old, refs)
    if (now !== old) digests.push([(await digestOf({ kind, content: old } as MapEntry))!, (await digestOf({ kind, content: now } as MapEntry))!])
    return now
  }
  const inside = async (value: unknown): Promise<unknown> => {
    if (Array.isArray(value)) return Promise.all(value.map(inside))
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([name, one]) => [name, await field(name, one)])))
  }
  const field = async (name: string, one: unknown): Promise<unknown> => {
    if (name === 'content' && typeof one === 'object' && one !== null) return next(one as EntryContent)
    if (typeof one !== 'string') return inside(one)
    // what a program remembers of an entry, so that it finds it again, is written as text, and says as much as the entry did
    return name === 'lastFound' ? foundWithout(one, refs) : name === 'origin' ? originWithout(one, refs, id) : one
  }
  const now = await next(JSON.parse(content) as EntryContent)
  const around = await inside({ ...beside, documents: Object.fromEntries(Object.entries(beside.documents ?? {}).map(([ref, file]) => [refs.get(ref) ?? ref, file === fileId ? gone ?? file : file])) })
  const said = JSON.stringify(around)
  if (digests.length === 0 && [...refs].every(([old, one]) => old === one) && said === JSON.stringify(beside)) return null
  const text = digests.reduce((whole, [old, one]) => whole.replaceAll(old, one), said)
  return { kind, id, version, content: JSON.stringify(now), about: text, digest: (await digestOf({ kind, content: now } as MapEntry))!, words: wordsOf(now), meaning: await textDigest(meaningText(kind, now)), before: digests.map(([old]) => old), after: digests.map(([, one]) => one), names: [...refs].filter(([old, one]) => old !== one).map(([old, one]) => [`document ${old}`, `document ${one}`]) }
}

const PART = 200

/** Takes the sentences of this file out of the map of its organisation, and its name when the file `isGone`. How many entries and earlier texts had one. */
export async function forgetPaper(tx: OrgTx, fileId: string, { now, isGone }: { now: Date; isGone: boolean }): Promise<number> {
  const [known] = await tx.named('company_map.paper_known')`select 1 from company_map_papers where org_id = ${tx.orgId} and file_id = ${fileId} limit 1`
  if (!known) return 0
  // what the looks found in it, with what stood there instead of a sentence (changes/look.ts)
  await tx.named('company_map.paper_looks_forget')`delete from company_map_watched where org_id = ${tx.orgId} and source = ${paperSource(fileId)}`
  const write = beginWrite(await lockMap(tx), now.getTime())
  const gone = isGone ? crypto.randomUUID() : null
  let n = 0
  for (const table of ['entries', 'texts'] as const satisfies readonly MapTable[]) {
    const isHere = tx.fragment`exists (select 1 from json_each_text(case when json_typeof(x.about -> 'documents') = 'object' then x.about -> 'documents' end) d where d.value = ${fileId})`
    const rows = table === 'entries'
      ? await tx.named('company_map.paper_in_entries')<Row>`select x.kind, x.entry_id as id, 0 as version, x.content::text as content, x.about::text as about from company_map_entries x where x.org_id = ${tx.orgId} and ${isHere}`
      : await tx.named('company_map.paper_in_texts')<Row>`select x.kind, x.entry_id as id, x.from_version as version, x.content::text as content, x.about::text as about from company_map_texts x where x.org_id = ${tx.orgId} and ${isHere}`
    const changed: Changed[] = []
    for (const row of rows) { const now = await forgotten(row, fileId, gone); if (now) changed.push(now) }
    n += changed.length
    for (let from = 0; from < changed.length; from += PART) {
      const part = JSON.stringify(changed.slice(from, from + PART))
      const these = tx.fragment`jsonb_to_recordset(${part}::text::jsonb) as r(kind text, id text, version int, content text, about text, digest text, words text, meaning text, names jsonb)`
      const sources = tx.fragment`array(select coalesce((select n ->> 1 from jsonb_array_elements(r.names) n where n ->> 0 = s.name limit 1), s.name) from unnest(x.sources) with ordinality s(name, at) order by s.at)`
      if (table === 'entries') await tx.named('company_map.paper_out_of_entries')`
        update company_map_entries x set content = r.content::json, about = r.about::json, digest = r.digest, words = r.words, sources = ${sources}, changed = ${write.changed} from ${these} where x.org_id = ${tx.orgId} and x.kind = r.kind and x.entry_id = r.id`
      else await tx.named('company_map.paper_out_of_texts')`
        update company_map_texts x set content = r.content::json, about = r.about::json, digest = r.digest, words = r.words, meaning = r.meaning, sources = ${sources}, changed = ${write.changed} from ${these} where x.org_id = ${tx.orgId} and x.kind = r.kind and x.entry_id = r.id and x.from_version = r.version`
      await tx.named('company_map.paper_out_of_decisions')`
        with r as (select r.kind, r.id, b.old, b.now from jsonb_to_recordset(${part}::text::jsonb) as r(kind text, id text, before jsonb, after jsonb)
          cross join lateral (select o.value as old, n.value as now from jsonb_array_elements_text(r.before) with ordinality o join jsonb_array_elements_text(r.after) with ordinality n using (ordinality)) b)
        update company_map_decisions d set digest = coalesce((select r.now from r where r.kind = d.kind and r.id = d.entry_id and r.old = d.digest limit 1), d.digest),
          digest_after = coalesce((select r.now from r where r.kind = d.kind and r.id = d.entry_id and r.old = d.digest_after limit 1), d.digest_after)
        where d.org_id = ${tx.orgId} and exists (select 1 from r where r.kind = d.kind and r.id = d.entry_id and r.old in (d.digest, d.digest_after))`
    }
  }
  if (gone !== null) await tx.named('company_map.paper_name_out')`
    with old as (delete from company_map_papers where org_id = ${tx.orgId} and file_id = ${fileId} returning dated)
    insert into company_map_papers (org_id, ref, file_id) select distinct ${tx.orgId}::uuid, ${nameOfGone(gone)}, ${gone}::uuid from old`
  if (n > 0) await endWrite(tx, write, { by: null, decision: 'forget', entries: n, note: '' })
  return n
}

/** What a draft that is being made has of the file, and what it quoted of it in a question to a person. */
export async function forgetInDrafts(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('company_map.draft_paper_forget')`
    delete from company_draft_work w where w.org_id = ${tx.orgId} and (w.part = ${`paper ${fileId}`} or starts_with(w.part, ${`piece ${fileId} `}))`
  await tx.named('company_map.draft_quotes_forget')`
    update company_draft_questions q set question = jsonb_set(q.question, '{papers}', coalesce((select jsonb_agg(p) from jsonb_array_elements(q.question -> 'papers') p where p ->> 'fileId' <> ${fileId}), '[]'::jsonb))
    where q.org_id = ${tx.orgId} and q.question -> 'papers' @> jsonb_build_array(jsonb_build_object('fileId', ${fileId}::text))`
}
