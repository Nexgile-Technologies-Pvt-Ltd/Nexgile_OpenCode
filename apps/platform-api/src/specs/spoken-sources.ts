/**
 * Who said the words that a requirement rests on, and in which second of the meeting (KNW-4): for the list of sources, a suggestion's own
 * and the connections of a requirement. It is read from the text of the file as it is now, so a name that somebody corrects is right here
 * too. A project that keeps no names (`speaker-names.ts`) shows the time alone.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { BLOCK_HEADING_SQL, saidIn, type Said } from '@nexgile/file-readers/transcript-text'
import { KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES } from '@nexgile/platform-client'

const BLOCK_HEADING = new RegExp(BLOCK_HEADING_SQL)
/** Whether a passage stands under the time of a transcript, and it is worth asking who said it. */
export const isBlockHeading = (heading: string | undefined): boolean => heading !== undefined && BLOCK_HEADING.test(heading)

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** One row for each of these sources that quotes a meeting: `id`, and as `x` what `spokenBy` reads. */
export function spokenRows(tx: OrgTx, ids: readonly string[]): SqlFragment {
  // the time finds the block of a transcript: the names in its heading are given later, and changed. Another file with a time in a heading is no meeting
  const heading = (of: SqlFragment) => tx.fragment`${of}.heading_path[cardinality(${of}.heading_path)]`
  return tx.fragment`
    select r.id::text as id, jsonb_build_object('heading', coalesce(min(${heading(tx.fragment`c`)}), ${heading(tx.fragment`r`)}), 'quote', r.quote, 'text', string_agg(c.text, chr(10) order by c.ordinal),
      'named', (select p.speaker_names from spec_projects p where p.org_id = r.org_id and p.id = r.project_id)) as x
    from requirement_sources r join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id
      left join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version and split_part(${heading(tx.fragment`c`)}, ' ', 1) = split_part(${heading(tx.fragment`r`)}, ' ', 1)
    where r.org_id = ${tx.orgId} and r.id = any(${uuids(ids)}::uuid[]) and r.quote is not null and ${heading(tx.fragment`r`)} ~ ${BLOCK_HEADING_SQL}
      and (exists (select 1 from knowledge_recordings k where k.org_id = f.org_id and k.file_id = f.id)
        or exists (select 1 from knowledge_versions v where v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version and v.content_type = any(${`{${KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES.join(',')}}`}::text[])))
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
