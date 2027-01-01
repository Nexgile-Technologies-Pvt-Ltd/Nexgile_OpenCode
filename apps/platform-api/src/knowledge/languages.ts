/**
 * LNG-2: the languages of a knowledge file, and its chunks read in them (`text-search/passage.ts` says how).
 *
 * `readChunks` is what both writers of `knowledge_chunks` use: `replaceChunks` (ingest.ts, a new text) and
 * `rereadFile`, which reads the stored chunks again when a person chooses the file's language (the job
 * `knowledge.language`, queued by the PATCH) and for files indexed before LNG-2 (the job `search.languages`,
 * text-search/rebuild.ts). While a file is read again its chunks stay searchable as they were: the change is one
 * transaction, and it writes only the chunks that differ.
 */
import type { OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { detectLanguage, isTextLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'
import { fileLanguages, plainEnglish, readPassage, type SearchConfig } from '../text-search/passage.ts'
import { orgSearchConfigs, rememberConfigs } from '../text-search/store.ts'
import { textArray } from '../modules/oauth/clients.ts'
import { LANGUAGE_JOB } from './queue.ts'

/** Chunks of one update statement. */
const BATCH = 400

/** A chunk as the insert and update statements take it: `words` is null for one that `tsv` serves. */
export interface ChunkReading {
  configs: SearchConfig[]
  /** What `search_words` reads (the heading path and the text) and the pairs beside it; null when `tsv` holds them. */
  words: { text: string; runs: string | null } | null
}

/** Each chunk (its heading text and text, as they are stored) read in its languages, and the languages of the file. */
export function readChunks(chunks: ReadonlyArray<{ headingText: string; text: string }>, ctx: { chosen: TextLanguage | null; org: readonly SearchConfig[] }): { readings: ChunkReading[]; languages: TextLanguage[] } {
  const whole = detectLanguage(chunks.map((c) => c.text).join('\n\n'))
  const readings = chunks.map((c): ChunkReading => {
    // the heading path is searched with the text, as in `tsv`
    const words = `${c.headingText} ${c.text}`
    const reading = readPassage(c.text, { chosen: ctx.chosen, whole, org: ctx.org }, words)
    return { configs: reading.configs, words: plainEnglish(reading) ? null : { text: reading.plain ?? words, runs: reading.runs } }
  })
  return { readings, languages: fileLanguages(chunks.map((c) => c.text), whole) }
}

/** The file's chosen language and the organisation's configurations, to read its chunks with. */
export async function readingContext(tx: OrgTx, fileId: string): Promise<{ chosen: TextLanguage | null; org: SearchConfig[] }> {
  const [file] = await tx.named('knowledge.languages.chosen')<{ language: string | null }>`select language from knowledge_files where id = ${fileId} and org_id = ${tx.orgId}`
  return { chosen: isTextLanguage(file?.language) ? file.language : null, org: await orgSearchConfigs(tx) }
}

/** Keeps the languages found in the file, and the organisation's list of configurations. */
export async function storeLanguages(tx: OrgTx, fileId: string, languages: readonly TextLanguage[], org: readonly SearchConfig[], readings: readonly ChunkReading[]): Promise<void> {
  await tx.named('knowledge.languages.store')`
    update knowledge_files set languages = ${textArray(languages)}::text[]
    where id = ${fileId} and org_id = ${tx.orgId} and languages <> ${textArray(languages)}::text[]`
  await rememberConfigs(tx, org, readings.flatMap((r) => r.configs))
}

/** Reads the file's stored chunks again; answers how many changed, or null when the file is gone. */
export async function rereadFile(tx: OrgTx, fileId: string): Promise<number | null> {
  // the ingest job, a person's change and this one wait for each other
  const locked = await tx.named('knowledge.languages.lock')`select 1 from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted' for no key update`
  if (locked.length === 0) return null
  const chunks = await tx.named('knowledge.languages.chunks')<{ id: string; headingText: string; text: string; configs: string[] | null }>`
    select id::text as id, heading_text as "headingText", text, search_configs as configs from knowledge_chunks where file_id = ${fileId} and org_id = ${tx.orgId} order by ordinal`
  const ctx = await readingContext(tx, fileId)
  const { readings, languages } = readChunks(chunks, ctx)
  const changed = chunks.flatMap((c, i) => {
    const r = readings[i]!
    return c.configs !== null && c.configs.join() === r.configs.join() ? [] : [{ id: c.id, configs: r.configs, words: r.words?.text ?? null, runs: r.words?.runs ?? null }]
  })
  for (let i = 0; i < changed.length; i += BATCH) {
    await tx.named('knowledge.languages.reread')`
      update knowledge_chunks c set search_configs = r.configs,
        search_words = case when r.words is not null then coalesce(r.runs, '')::tsvector || search_words(r.configs, r.words) end
      from (
        select x.id, array(select jsonb_array_elements_text(x.configs)) as configs, x.words, x.runs
        from jsonb_to_recordset((${{ v: changed.slice(i, i + BATCH) }}::jsonb) -> 'v') as x(id bigint, configs jsonb, words text, runs text)
      ) r
      where c.id = r.id and c.org_id = ${tx.orgId}`
  }
  await storeLanguages(tx, fileId, languages, ctx.org, readings)
  return changed.length
}

/** Registers `knowledge.language` `{ fileId }`: a file read again after a person chose its language. */
export function registerKnowledgeLanguageJob(registry: JobRegistry): void {
  if (registry.has(LANGUAGE_JOB)) return
  registry.register(LANGUAGE_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001' },
    async handler(payload, ctx) {
      const fileId = payload.fileId
      if (typeof fileId !== 'string' || !ctx.orgId) throw new TypeError(`${LANGUAGE_JOB}: the payload needs a fileId, and the job an organisation`)
      const chunks = await ctx.db.withOrg(ctx.orgId, (tx) => rereadFile(tx, fileId), { name: 'knowledge.languages.reread', files: 'platform' })
      ctx.log.info('Knowledge file read in its language', { event: 'knowledge.language_read', file_id: fileId, chunks_changed: chunks ?? 0, ...(chunks === null ? { gone: true } : {}) })
    },
  })
}
