/**
 * SOU-1: what the answers of a long run read of what people wrote (`recovery_reads`), and what these promise that no code does
 * (`recovery_promises`, "Only on paper"). The parts are noted as the tools hand them out, so that nobody has to believe what an agent
 * says of itself. This file imports no tool and no agent, since both use it.
 */
import type { OrgTx } from '@nexgile/db'
import { mergeRanges } from '@nexgile/spec-model'
import { uuidArray } from '../work-items/rules.ts'

/** The answer of a run that reads. `areaId` null: the one that reads what no area read. */
export interface RunReader {
  runId: string
  areaId: string | null
  messageId: string
}

/** What was handed out: parts of a file in the reading they are of, or a ticket. */
export type ReadOf = { fileId: string; reading: string; parts: readonly number[] } | { trackerId: string; ticketKey: string }

/** Notes what an answer was given, and how many characters that were. */
export async function noteRunRead(tx: OrgTx, by: RunReader, what: ReadOf, chars: number): Promise<void> {
  const file = 'fileId' in what ? what : null
  const ticket = 'trackerId' in what ? what : null
  const parts = file ? `{${mergeRanges(file.parts.map((at) => ({ from: at, to: at + 1 }))).map((r) => `[${r.from},${r.to})`).join()}}` : '{}'
  await tx.named('specs.recovery.read_note')`
    insert into recovery_reads (id, org_id, run_id, area_id, message_id, file_id, reading, parts, tracker_id, ticket_key, chars, read_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${by.runId}, ${by.areaId}, ${by.messageId}, ${file?.fileId ?? null}, ${file?.reading ?? null}::bigint, ${parts}::int4multirange, ${ticket?.trackerId ?? null}, ${ticket?.ticketKey ?? null}, ${chars}, now())
    on conflict (org_id, run_id, message_id, file_id, reading, tracker_id, ticket_key) do update set parts = recovery_reads.parts + excluded.parts, chars = recovery_reads.chars + excluded.chars, read_at = now()`
}

/** How many characters of files and tickets an answer was given until now. */
export async function charsReadBy(tx: OrgTx, by: RunReader): Promise<number> {
  const [row] = await tx.named('specs.recovery.read_chars')<{ chars: number }>`
    select coalesce(sum(chars), 0)::float8 as chars from recovery_reads where org_id = ${tx.orgId} and run_id = ${by.runId} and message_id = ${by.messageId}`
  return row!.chars
}

export interface FileRead {
  fileId: string
  reading: string
  /** Half-open ranges of its parts. */
  ranges: Array<{ from: number; to: number }>
}

export interface RunReads {
  files: FileRead[]
  tickets: Array<{ trackerId: string; key: string }>
}

/** All that the answers of a run read, those of an area that was left out or failed with them. */
export async function readsOfRun(tx: OrgTx, runId: string): Promise<RunReads> {
  const files = await tx.named('specs.recovery.reads_files')<FileRead>`
    select file_id as "fileId", reading::text as reading, coalesce((select jsonb_agg(jsonb_build_object('from', lower(p), 'to', upper(p)) order by lower(p)) from unnest(range_agg(parts)) p), '[]'::jsonb) as ranges
    from recovery_reads where org_id = ${tx.orgId} and run_id = ${runId} and file_id is not null group by file_id, reading order by min(read_at), file_id`
  const tickets = await tx.named('specs.recovery.reads_tickets')<{ trackerId: string; key: string }>`
    select tracker_id as "trackerId", ticket_key as key from recovery_reads where org_id = ${tx.orgId} and run_id = ${runId} and tracker_id is not null group by tracker_id, ticket_key order by min(read_at), ticket_key`
  return { files, tickets }
}

// ---- only on paper ----

/** Where a promise stands. */
export type PromisePlace = { fileId: string; fileVersion: number | null } | { trackerId: string; ticketKey: string; comment: number | null }

export interface NewPromise {
  /** The promise in one sentence of the agent. */
  says: string
  place: PromisePlace
  /** The name of the file or the ticket. */
  label: string
  headingPath: string[]
  /** Its words there. */
  quote: string
}

export interface PromiseRow {
  id: string
  areaId: string | null
  says: string
  fileId: string | null
  fileVersion: number | null
  trackerId: string | null
  ticketKey: string | null
  comment: number | null
  label: string
  headingPath: string[]
  quote: string
  /** The code does it after all: another answer found where. */
  foundAt: Date | null
}

/** The words as two answers would both copy them: without case, spaces and signs, as Markdown and a PDF differ in these. */
const wordsOf = (quote: string) => quote.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const placeKey = (p: PromisePlace) => ('fileId' in p ? `file:${p.fileId}` : `ticket:${p.trackerId}:${p.ticketKey}:${p.comment ?? 0}`)

/** Which words of which place these are: the same for every answer that names them. */
export const quoteKeyOf = (place: PromisePlace, quote: string): string => new Bun.CryptoHasher('sha256').update(`${placeKey(place)}\n${wordsOf(quote)}`).digest('hex')

/** The promises of a run in the order in which they were named. */
export async function readPromises(tx: OrgTx, runId: string, opts: { open?: boolean } = {}): Promise<PromiseRow[]> {
  return tx.named('specs.recovery.promises')<PromiseRow>`
    select id, area_id as "areaId", says, file_id as "fileId", file_version as "fileVersion", tracker_id as "trackerId", ticket_key as "ticketKey", comment, label, heading_path as "headingPath", quote, found_at as "foundAt"
    from recovery_promises where org_id = ${tx.orgId} and run_id = ${runId} and (${opts.open !== true} or found_at is null) order by created_at, id`
}

const samePlace = (row: PromiseRow, place: PromisePlace) =>
  'fileId' in place ? row.fileId === place.fileId : row.trackerId === place.trackerId && row.ticketKey === place.ticketKey && row.comment === place.comment

/** Whether two quotes of one place are the same promise: the same words, or one inside the other. */
export const sameQuote = (a: string, b: string): boolean => {
  const [x, y] = [` ${wordsOf(a)} `, ` ${wordsOf(b)} `]
  return x.includes(y) || y.includes(x)
}

/** Promises of earlier runs that are looked at, the newest first. */
const NAMED_BEFORE = 5_000

/**
 * What earlier runs called each of these promises of a run (`quoteKeyOf`), the newest first: the same words of the same place, or a little more or less of
 * them. Not only the run just before: one in between that compared nothing would have everybody decide again. One that the code did since, and does no
 * more, is a new one.
 */
export async function namedBefore(tx: OrgTx, run: { id: string; projectId: string; createdAt: Date }, ids: readonly string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map()
  const earlier = (same: ReturnType<OrgTx['fragment']>) => tx.fragment`
    select p.id, p.quote, e.quote as before, e.quote_key as key, e.found_at is not null as "isFound", r.created_at as at, r.id as run
    from recovery_promises p join recovery_promises e on e.org_id = p.org_id and ${same} join recovery_runs r on r.org_id = e.org_id and r.id = e.run_id
    where p.org_id = ${tx.orgId} and p.id in (select unnest(${uuidArray(ids)}::uuid[])) and r.project_id = ${run.projectId} and (r.created_at, r.id) < (${run.createdAt}, ${run.id}::uuid)`
  const rows = await tx.named('specs.recovery.promises_before')<{ id: string; quote: string; before: string; key: string; isFound: boolean }>`
    select id, quote, before, key, "isFound" from (
      ${earlier(tx.fragment`e.file_id = p.file_id`)} union all
      ${earlier(tx.fragment`e.tracker_id = p.tracker_id and e.ticket_key = p.ticket_key and e.comment is not distinct from p.comment`)}
    ) b order by at desc, run desc, key limit ${NAMED_BEFORE}`
  const out = new Map<string, string[]>()
  const built = new Set<string>()
  for (const r of rows) {
    if (built.has(r.id) || !sameQuote(r.quote, r.before)) continue
    if (r.isFound) built.add(r.id)
    else out.set(r.id, [...(out.get(r.id) ?? []), r.key])
  }
  return out
}

/**
 * Keeps what an answer found only on paper. A promise that another answer named already stands there once; the answer is how many are
 * new and how many were there.
 */
export async function keepPromises(tx: OrgTx, by: RunReader, promises: readonly NewPromise[], at: Date): Promise<{ kept: PromiseRow[]; known: number }> {
  const there = await readPromises(tx, by.runId)
  const kept: PromiseRow[] = []
  let known = 0
  for (const p of promises) {
    if ([...there, ...kept].some((row) => samePlace(row, p.place) && sameQuote(row.quote, p.quote))) {
      known++
      continue
    }
    const [file, ticket] = 'fileId' in p.place ? [p.place, null] : [null, p.place]
    const row: PromiseRow = {
      id: Bun.randomUUIDv7(),
      areaId: by.areaId,
      says: p.says,
      fileId: file?.fileId ?? null,
      fileVersion: file?.fileVersion ?? null,
      trackerId: ticket?.trackerId ?? null,
      ticketKey: ticket?.ticketKey ?? null,
      comment: ticket?.comment ?? null,
      label: p.label,
      headingPath: p.headingPath,
      quote: p.quote,
      foundAt: null,
    }
    const written = await tx.named('specs.recovery.promise_keep')<{ id: string }>`
      insert into recovery_promises (id, org_id, run_id, area_id, message_id, says, file_id, file_version, tracker_id, ticket_key, comment, label, heading_path, quote, quote_key, created_at)
      values (${row.id}, ${tx.orgId}, ${by.runId}, ${row.areaId}, ${by.messageId}, ${row.says}, ${row.fileId}, ${row.fileVersion}, ${row.trackerId}, ${row.ticketKey}, ${row.comment}, ${row.label},
        array(select jsonb_array_elements_text((${{ v: row.headingPath }}::jsonb) -> 'v')), ${row.quote}, ${quoteKeyOf(p.place, p.quote)}, ${at})
      on conflict (org_id, run_id, quote_key) do nothing returning id`
    // (another area named the same words at the same moment)
    if (written.length > 0) kept.push(row)
    else known++
  }
  return { kept, known }
}

/** The code does these after all. Those of another run, and those that were found before, are not counted. */
export async function promisesFound(tx: OrgTx, runId: string, ids: readonly string[], at: Date): Promise<number> {
  if (ids.length === 0) return 0
  const rows = await tx.named('specs.recovery.promises_found')`
    update recovery_promises set found_at = ${at} where org_id = ${tx.orgId} and run_id = ${runId} and id = any(${uuidArray(ids)}::uuid[]) and found_at is null returning id`
  return rows.length
}

/** Whichever of these words, named as the source of a rule that has lines of code, stood among what is only on paper: they do so no more. */
export async function promisesWithCode(tx: OrgTx, runId: string, named: ReadonlyArray<{ place: PromisePlace; quote: string }>, at: Date): Promise<number> {
  if (named.length === 0) return 0
  const open = await readPromises(tx, runId, { open: true })
  return promisesFound(tx, runId, open.filter((row) => named.some((n) => samePlace(row, n.place) && sameQuote(row.quote, n.quote))).map((row) => row.id), at)
}

/** Two areas became one: what they read and found is of the one that stays. */
export async function moveSources(tx: OrgTx, from: string, to: string): Promise<void> {
  await tx.named('specs.recovery.reads_move')`update recovery_reads set area_id = ${to} where org_id = ${tx.orgId} and area_id = ${from}`
  await tx.named('specs.recovery.promises_move')`update recovery_promises set area_id = ${to} where org_id = ${tx.orgId} and area_id = ${from}`
}

/** The file is refused or deleted, or values in it were hidden: its words go from the runs, and that they read it. */
export async function forgetInRuns(tx: OrgTx, fileId: string): Promise<void> {
  await tx.readFilesAs('platform', async () => {
    await tx.named('specs.recovery.promises_forget')`delete from recovery_promises where org_id = ${tx.orgId} and file_id = ${fileId}`
    await tx.named('specs.recovery.orders_forget')`delete from recovery_orders where org_id = ${tx.orgId} and file_id = ${fileId}`
    await tx.named('specs.recovery.reads_forget')`delete from recovery_reads where org_id = ${tx.orgId} and file_id = ${fileId}`
  })
}
