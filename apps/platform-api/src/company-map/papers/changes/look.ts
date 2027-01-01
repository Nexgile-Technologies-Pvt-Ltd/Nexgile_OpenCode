/**
 * One look at a document of Knowledge on which the company map rests (DRF-3): the sentences of the entries that count are held against its text of today. An entry whose sentence stands there as it
 * did goes on, wherever in the document it is now. For any other one somebody is asked, for as long as after a change of a source (CMP-8), and after that it gives no answer.
 *
 * The text is read and compared before anything is held, because a long one takes its time. What was found is written in one transaction, and only while the document and the entries are those that
 * were compared: whatever came in between is a reason for the next look.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { SourceChange } from '@nexgile/agent-ontology/evidence'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { readableKnowledgeFiles } from '../../../knowledge/authz.ts'
import { replacementsOf } from '../../../knowledge/copies/store.ts'
import { knowledgeFilePassages } from '../../../knowledge/text.ts'
import { validityMarksOf } from '../../../knowledge/validity/store.ts'
import { versionPassages } from '../../../knowledge/version-texts.ts'
import { textArray } from '../../../modules/oauth/clients.ts'
import { IndexedText, TextChange } from '../../../specs/source-changes/passages.ts'
import { EVERYTHING } from '../../access.ts'
import { nameOf } from '../../needs.ts'
import { outdate } from '../../service.ts'
import { readHead, readTexts, type TextRow } from '../../store.ts'
import type { WatchEnv } from '../../watch/env.ts'
import { type Judged, reasonOf } from '../../watch/judge.ts'
import { asWatched, ITSELF, WATCH } from '../../watch/look.ts'
import { forgetWatched, lockWatch, putWatched, type Watched, watchedOf } from '../../watch/store.ts'
import { tellOfChanges } from '../../watch/tell.ts'
import { changeOf, judgePaper, type PaperNow, paperSource, sentencesFrom, versionOf } from './judge.ts'

/** Somebody takes a mark of a document back, or another one takes its place: nothing of that moves the version of its text, so each is looked at once a day too. */
const LOOK_EVERY_MS = 86_400_000

interface PaperRow { version: number | null; stands: string | null; changes: number; nextAt: Date | null }
async function paperRow(tx: OrgTx, fileId: string): Promise<PaperRow | null> {
  const [row] = await tx.named('company_map.paper')<PaperRow>`
    select max(read_version) as version, min(stands) as stands, min(changes)::float8 as changes, min(next_at) as "nextAt" from company_map_papers where org_id = ${tx.orgId} and file_id = ${fileId} having count(*) > 0`
  return row ? { ...row } : null
}

/** As the program sees it, whoever may open it. */
async function paperNow(tx: OrgTx, fileId: string): Promise<PaperNow> {
  const [file] = await tx.named('company_map.paper_file')<{ version: number; text: number | null; isReady: boolean }>`
    select f.current_version as version, f.status = 'ready' as "isReady", (select max(c.version) from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id) as text
    from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${fileId} and f.status <> 'deleted'`
  if (!file) return { stands: 'deleted', version: null, isOver: 'deleted' }
  const version = file.text
  const other = (await replacementsOf(tx, [fileId])).get(fileId)
  if (other) return { stands: `replaced ${other.id}`, version, isOver: 'replaced' }
  if ((await validityMarksOf(tx, [fileId])).get(fileId)?.holds === 'ended') return { stands: 'ended', version, isOver: 'ended' }
  // while a new version is being read, the text of the one before is there
  return { stands: `version ${file.isReady ? file.version : version ?? 0}`, version, isOver: null }
}

/** The version of the text that the last look read, or null when there was none. Undefined: the document is another one since then. */
export async function paperAsLooked(tx: OrgTx, fileId: string): Promise<number | null | undefined> {
  const [paper, now] = [await paperRow(tx, fileId), await tx.readFilesAs('platform', () => paperNow(tx, fileId))]
  return paper?.stands === now.stands ? now.version : undefined
}

/** The entries whose text that counts, or that counted until it was stopped, rests on this file. */
async function textsOn(tx: OrgTx, fileId: string): Promise<TextRow[]> {
  const keys = await tx.named('company_map.paper_texts')<CompanyMapKey>`
    select t.kind, t.entry_id as id from company_map_texts t where t.org_id = ${tx.orgId} and t.to_version is null
      and exists (select 1 from json_each_text(case when json_typeof(t.about -> 'documents') = 'object' then t.about -> 'documents' end) d where d.value = ${fileId})`
  return keys.length === 0 ? [] : readTexts(tx, EVERYTHING, { keys })
}

const nameOfText = ({ kind, content }: TextRow): string => nameOf({ kind, id: content.id })
const sentenceKey = (from: number | null, sentence: string): string => `${from ?? ''}\0${sentence}`
/** From which version of the text an entry is followed. */
const fromOf = (rows: ReadonlyMap<string, Watched>, text: TextRow, paper: PaperRow): number | null => versionOf(rows.get(nameOfText(text)) ?? null) ?? paper.version

interface Compared { now: PaperNow; /** By `sentenceKey`. */ changes: Map<string, SourceChange | null> }
/** What became of each sentence, without anything being held. Null: nothing is other than at the last look. */
async function compared(env: WatchEnv, tx: OrgTx, fileId: string, paper: PaperRow): Promise<Compared | null> {
  const now = await paperNow(tx, fileId)
  const { changes: seen } = await readHead(tx)
  if (paper.stands === now.stands && paper.changes === seen && (paper.nextAt === null || paper.nextAt.getTime() > env.now())) return null
  const changes = new Map<string, SourceChange | null>()
  if (now.isOver) return { now, changes }
  const texts = await textsOn(tx, fileId)
  const rows = new Map((await watchedOf(tx, [paperSource(fileId)])).map((row) => [nameOf(row.key), row]))
  const wanted = Map.groupBy(texts.flatMap((text) => sentencesFrom(text, fileId).map((sentence) => ({ from: fromOf(rows, text, paper), sentence }))), ({ from }) => from)
  if (wanted.size === 0) return { now, changes }
  const after = new IndexedText((await knowledgeFilePassages(tx, fileId))?.passages ?? [])
  for (const [from, sentences] of wanted) {
    const before = from === null ? null : from === now.version ? after : await versionPassages(tx, { fileId, version: from }).then((passages) => passages && new IndexedText(passages))
    const change = new TextChange(before, after)
    for (const sentence of new Set(sentences.map((one) => one.sentence))) changes.set(sentenceKey(from, sentence), await changeOf(sentence, change.follow({ quote: sentence, headingPath: [], passage: null, passageKey: null })))
  }
  return { now, changes }
}

export interface LookedAtPaper { judged: Judged[]; stopped: number }

/** Null: nothing is other than at the last look, or something changed while it was compared, and the next look begins anew. */
export async function lookAtPaper(env: WatchEnv, orgId: string, fileId: string): Promise<LookedAtPaper | null> {
  const found = await env.db.withOrg(orgId, async (tx) => {
    const paper = await paperRow(tx, fileId)
    return paper && { paper, compared: await compared(env, tx, fileId, paper) }
  }, { name: 'company_map.paper_compare', files: 'platform' })
  if (!found) return null
  return env.db.withOrg(orgId, async (tx) => {
    await lockWatch(tx)
    const at = new Date(env.now())
    if (!found.compared) { await tx.named('company_map.paper_looked_at')`update company_map_papers set looked_at = ${at} where org_id = ${tx.orgId} and file_id = ${fileId}`; return null }
    return write(env, tx, fileId, found.compared, at)
  }, { name: 'company_map.paper_watch', files: 'platform' })
}

async function write(env: WatchEnv, tx: OrgTx, fileId: string, { now, changes }: Compared, at: Date): Promise<LookedAtPaper | null> {
  const paper = await paperRow(tx, fileId)
  if (!paper || (await paperNow(tx, fileId)).stands !== now.stands) return null
  const { changes: seen } = await readHead(tx)
  const texts = await textsOn(tx, fileId)
  const rows = new Map((await watchedOf(tx, [paperSource(fileId)])).map((row) => [nameOf(row.key), row]))
  const sentences = new Map(texts.map((text) => [nameOfText(text), sentencesFrom(text, fileId).map((sentence) => sentenceKey(fromOf(rows, text, paper), sentence))]))
  if (now.isOver === null && [...sentences.values()].some((own) => own.some((key) => !changes.has(key)))) return null
  const judged = texts.flatMap((text) => judgePaper(asWatched(text), rows.get(nameOfText(text)) ?? null, {
    fileId, now, isFirst: paper.version === null, at, changesOf: ({ key }) => sentences.get(nameOf(key))!.flatMap((one) => changes.get(one) ?? []),
  }) ?? [])
  const entries = judged.filter(({ stops }) => stops).map(({ key, text, finding }) => ({ key, digest: text.digest, reason: reasonOf(finding!.changes) }))
  const { stopped } = entries.length > 0 ? await outdate(env, tx, ITSELF, { from: WATCH, entries }) : { stopped: [] }
  await putWatched(tx, judged.map(asRow))
  const kept = new Set(judged.map(({ key }) => nameOf(key)))
  await forgetWatched(tx, [...rows.values()].filter(({ key }) => !kept.has(nameOf(key))))
  await tellOfPaper(env, tx, fileId, judged, at)
  const waits = judged.flatMap(({ finding }) => (finding?.state === 'asked' && finding.until ? [finding.until.getTime()] : []))
  // what this look wrote into the map is no reason for another one
  await tx.named('company_map.paper_looked')`
    update company_map_papers set read_version = coalesce(${now.version}::integer, read_version), looked_at = ${at}, stands = ${now.stands}, changes = ${stopped.length > 0 ? (await readHead(tx)).changes : seen},
      next_at = ${waits.length > 0 ? new Date(Math.min(...waits)) : null} where org_id = ${tx.orgId} and file_id = ${fileId}`
  return { judged, stopped: stopped.length }
}
/** What is kept of an entry after a look. */
export const asRow = ({ key, source, digest, tables, rightAt, finding, right, same, names, found, told, isNews, shares }: Judged): Watched => ({ key, source, digest, tables, rightAt, finding, right, same, names, found, told: finding && isNews ? `${finding.state} ${finding.seen}` : told, shares })

/** The name of a document, for those who may open it. Null for everybody else, and of one that is gone. */
export async function paperNames(tx: OrgTx, fileIds: readonly string[], userId: string | null): Promise<Map<string, string>> {
  return userId === null || fileIds.length === 0 ? new Map() : new Map([...(await readableKnowledgeFiles(tx, userId, fileIds))].map(([id, { name }]) => [id, name]))
}
const tellOfPaper = (env: WatchEnv, tx: OrgTx, fileId: string, judged: readonly Judged[], at: Date): Promise<void> =>
  tellOfChanges(env, tx, { id: fileId, key: null, nameFor: async (userId) => (await paperNames(tx, [fileId], userId)).get(fileId) ?? null }, judged, at)

/** Documents that somebody has to look at: one with another text than at the last look, one that went or came back, one whose entries changed, and one for which the time to answer is over. */
export async function papersDue(tx: Tx, orgIds: readonly string[], { at, mapSince, most }: { at: Date; mapSince: Date; most: number }): Promise<Array<{ orgId: string; fileId: string }>> {
  const rows = await tx.named('company_map.papers_due')<{ orgId: string; fileId: string }>`
    select p.org_id as "orgId", p.file_id as "fileId" from company_map_papers p join company_maps m on m.org_id = p.org_id left join knowledge_files f on f.org_id = p.org_id and f.id = p.file_id
    where p.org_id = any(${textArray(orgIds)}::uuid[]) and m.version > 0
      and (p.stands is null or p.next_at <= ${at} or p.looked_at <= ${new Date(at.getTime() - LOOK_EVERY_MS)} or (m.changes > p.changes and p.looked_at <= ${mapSince})
        or (f.id is null or f.status = 'deleted') <> (p.stands = 'deleted')
        or (f.status = 'ready' and starts_with(p.stands, 'version ') and p.stands <> 'version ' || f.current_version))
    group by p.org_id, p.file_id order by min(p.looked_at) nulls first limit ${most}`
  return rows.map((row) => ({ ...row }))
}
