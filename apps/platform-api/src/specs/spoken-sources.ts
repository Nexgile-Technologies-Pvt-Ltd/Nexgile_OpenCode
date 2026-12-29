/**
 * Who said the words that a requirement rests on, and in which second of the meeting (KNW-4): for the list of sources, a suggestion's own
 * and the connections of a requirement. It is read from the text of the file as it is now, so a name that somebody corrects is right here
 * too. A project that keeps no names (`speaker-names.ts`) shows the time alone.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { BLOCK_HEADING_SQL, saidIn, shownLines, type Said } from '@nexgile/file-readers/transcript-text'
import { KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES } from '@nexgile/platform-client'

const BLOCK_HEADING = new RegExp(BLOCK_HEADING_SQL)
/** Whether a passage stands under the time of a transcript, and it is worth asking who said it. */
export const isBlockHeading = (heading: string | undefined): boolean => heading !== undefined && BLOCK_HEADING.test(heading)

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

const heading = (tx: OrgTx, of: SqlFragment) => tx.fragment`${of}.heading_path[cardinality(${of}.heading_path)]`
/** Of the sources `r` with their files `f`: those that quote a meeting. Another file with a time in a heading is none. */
const quotesMeeting = (tx: OrgTx, ids: readonly string[]): SqlFragment => tx.fragment`
  r.org_id = ${tx.orgId} and r.id = any(${uuids(ids)}::uuid[]) and r.quote is not null and ${heading(tx, tx.fragment`r`)} ~ ${BLOCK_HEADING_SQL}
    and (exists (select 1 from knowledge_recordings k where k.org_id = f.org_id and k.file_id = f.id)
      or exists (select 1 from knowledge_versions v where v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version and v.content_type = any(${`{${KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES.join(',')}}`}::text[])))`

/** One row for each of these sources that quotes a meeting: `id`, and as `x` what `spokenBy` reads. */
export function spokenRows(tx: OrgTx, ids: readonly string[]): SqlFragment {
  // the time finds the block of a transcript: the names in its heading are given later, and changed
  const [c, r] = [heading(tx, tx.fragment`c`), heading(tx, tx.fragment`r`)]
  return tx.fragment`
    select r.id::text as id, jsonb_build_object('heading', coalesce(min(${c}), ${r}), 'quote', r.quote, 'text', string_agg(c.text, chr(10) order by c.ordinal),
      'named', (select p.speaker_names from spec_projects p where p.org_id = r.org_id and p.id = r.project_id)) as x
    from requirement_sources r join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id
      left join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version and split_part(${c}, ' ', 1) = split_part(${r}, ' ', 1)
    where ${quotesMeeting(tx, ids)}
    group by r.id, r.org_id, r.project_id, r.quote, r.heading_path`
}

export function spokenBy(x: unknown): Said | null {
  const { heading, text, quote, named } = x as { heading: string; text: string | null; quote: string; named: boolean }
  const said = saidIn(heading, text, quote)
  return said && !named ? { ...said, speaker: null } : said
}

/** The same for a list of sources, by the source. The caller knows that the reader may open their files. */
export async function spokenOf(tx: OrgTx, userId: string, ids: readonly string[]): Promise<Map<string, Said>> {
  const spoken = new Map<string, Said>()
  if (ids.length === 0) return spoken
  for (const { id, x } of await tx.readFilesAs({ userId }, () => tx.named('specs.sources.spoken')<{ id: string; x: unknown }>`${spokenRows(tx, ids)}`)) {
    const said = spokenBy(x)
    if (said) spoken.set(id, said)
  }
  return spoken
}

/** What is said within this time after the quoted words can be an answer to them. */
const ANSWER_SECONDS = 60
/** So many pieces of a transcript from the quoted one on are read: a turn and what comes after it. */
const NEXT_CHUNKS = 3
/** Who speaks and when, as it stands before a turn. */
const NAME_AND_TIME = /\*\*[^*\n]+\*\* \(\d+:\d\d:\d\d\):/g
const plain = (words: string) => words.replace(/[*_`\\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** What another person says right after `quote` in these blocks of a transcript, which stand in their order; null when nobody does, or nobody knows who. */
export function answerIn(blocks: readonly { heading: string; text: string }[], quote: string): (Said & { speaker: string }) | null {
  const lines = blocks.flatMap(({ heading: at, text }) => (shownLines(at, text) ?? []).map((l) => ({ speaker: l.speaker, second: l.second, words: text.slice(l.from, l.to).trim() })))
    .map((l) => ({ ...l, plain: plain(l.words) }))
    .filter((l) => l.plain !== '')
  const asked = plain(quote.replace(NAME_AND_TIME, ' '))
  if (asked === '') return null
  let at = lines.findIndex((l) => l.plain.includes(asked))
  // a quote of some turns one after the other: what comes after the last of them
  if (at === -1) for (at = lines.findIndex((l) => asked.startsWith(l.plain)); at >= 0 && lines[at + 1] && asked.includes(lines[at + 1]!.plain); ) at++
  const by = lines[at]?.speaker ?? null
  const next = by === null ? undefined : lines.slice(at + 1).find((l) => l.speaker !== by)
  return next && next.speaker !== null && next.second - lines[at]!.second <= ANSWER_SECONDS ? { speaker: next.speaker, second: next.second, words: next.words } : null
}

/** What somebody else said right after the words that each of these sources quotes from a meeting. Not of a project that keeps no names. */
export async function answersTo(tx: OrgTx, userId: string, ids: readonly string[]): Promise<Map<string, Said & { speaker: string }>> {
  const out = new Map<string, Said & { speaker: string }>()
  if (ids.length === 0) return out
  const [c, r] = [heading(tx, tx.fragment`c`), heading(tx, tx.fragment`r`)]
  const rows = await tx.readFilesAs({ userId }, () => tx.named('specs.sources.answers')<{ id: string; quote: string; blocks: { heading: string; text: string }[] }>`
    select r.id::text as id, r.quote, jsonb_agg(jsonb_build_object('heading', ${heading(tx, tx.fragment`n`)}, 'text', n.text) order by n.ordinal) as blocks
    from requirement_sources r join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.speaker_names
      cross join lateral (select min(c.ordinal) as first from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version and split_part(${c}, ' ', 1) = split_part(${r}, ' ', 1)) b
      join knowledge_chunks n on n.org_id = f.org_id and n.file_id = f.id and n.version = f.current_version and n.ordinal between b.first and b.first + ${NEXT_CHUNKS} and cardinality(n.heading_path) > 0
    where ${quotesMeeting(tx, ids)}
    group by r.id, r.quote`)
  for (const { id, quote, blocks } of rows) {
    const said = answerIn(blocks, quote)
    if (said) out.set(id, said)
  }
  return out
}
