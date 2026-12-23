/**
 * TRC-8: what a search says of each file beyond the passages it shows: how many more match, and in which sections. An agent
 * that reads two passages of a manual learns here that the rule goes on in ten other chapters.
 *
 * The same words are looked for in the same way (`knowledge_file_matches` asks what the search itself asks), in the files of the hits
 * only. A section is what stands under the innermost headings of a match; of one that is long, or of a text without headings,
 * it is the parts around the match. What a search finds by its meaning alone is not counted: only its nearest passages are known.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { firstLineOf } from '@nexgile/spec-model'
import { textArray } from '../../modules/oauth/clients.ts'
import type { QuestionQueries } from '../../text-search/store.ts'
import { unbreakTags } from '../chunker.ts'
import { sectionId } from './sections.ts'

/** Sections that are named for a file, and the matches of a file that are looked at for them. */
export const MORE_SECTIONS_MAX = 20
const MATCHES_PER_FILE = 300
/** Parts of a section that is named whole (about 16,000 characters); of a longer one, parts beside a match. */
const WHOLE_PARTS = 12
const BESIDE_PARTS = 2

export interface MoreHits {
  /** Passages of the file that match and are not shown. */
  count: number
  /** The sections they stand in, in the file's order; without those of the passages that are shown. */
  sections: Array<{ section: string; heading: string }>
  /** Sections beyond those. */
  sectionsLeftOut?: number
}

interface MatchRow {
  id: string
  fileId: string
  ordinal: number
  matches: number
}

interface PlaceRow {
  fileId: string
  ordinal: number
  reading: string
  headingPath: string[]
  start: string | null
  from: number
  to: number
}

export interface MatchesAsked {
  questions: QuestionQueries | null
  /** The kill switch `specs.search_languages`. */
  languages: boolean
  scopes: { org: boolean; projectId: string | null }
}

/** By file, what matches beyond `shown`; a file of which everything is shown is not in it. */
export async function moreHits(tx: OrgTx, { questions, languages, scopes }: MatchesAsked, shown: ReadonlyArray<{ fileId: string; passage: string | undefined }>): Promise<Map<string, MoreHits>> {
  const out = new Map<string, MoreHits>()
  const files = [...new Set(shown.map((s) => s.fileId))]
  if (!questions || files.length === 0) return out
  const found = await tx.named('knowledge.outline.matches')<MatchRow>`
    select m.id::text as id, m.file_id as "fileId", m.ordinal, m.matches
    from knowledge_file_matches(
      ${questions.english}::tsquery, ${languages ? questions.configs : null}::text[], ${languages ? questions.queries : null}::text[]::tsquery[],
      ${scopes.org}, ${scopes.projectId}::uuid, ${textArray(files)}::uuid[], ${MATCHES_PER_FILE}
    ) m`
  const isShown = new Set(shown.map((s) => s.passage))
  const open = found.filter((m) => !isShown.has(m.id))
  if (open.length === 0) return out
  const wanted = new Set(open.map((m) => m.fileId))
  const matches = found.filter((m) => wanted.has(m.fileId))
  const places = await tx.named('knowledge.outline.match_sections')<PlaceRow>`
    select m.file as "fileId", m.at as ordinal, first.id::text as reading, c.heading_path as "headingPath",
      case when cardinality(c.heading_path) = 0 then left(c.text, 400) end as start,
      coalesce((
        select b.ordinal + 1 from knowledge_chunks b
        where b.org_id = c.org_id and b.file_id = c.file_id and b.version = c.version and b.ordinal < c.ordinal and b.heading_path <> c.heading_path
        order by b.ordinal desc limit 1), 0) as "from",
      coalesce((
        select a.ordinal from knowledge_chunks a
        where a.org_id = c.org_id and a.file_id = c.file_id and a.version = c.version and a.ordinal > c.ordinal and a.heading_path <> c.heading_path
        order by a.ordinal limit 1), (
        select z.ordinal + 1 from knowledge_chunks z
        where z.org_id = c.org_id and z.file_id = c.file_id and z.version = c.version order by z.ordinal desc limit 1)) as "to"
    from jsonb_to_recordset(${{ list: matches.map((m) => ({ file: m.fileId, at: m.ordinal })) }}::jsonb -> 'list') as m(file uuid, at int)
    join knowledge_chunks c on c.org_id = ${tx.orgId} and c.file_id = m.file and c.ordinal = m.at
    join knowledge_chunks first on first.org_id = c.org_id and first.file_id = c.file_id and first.version = c.version and first.ordinal = 0
    order by m.file, m.at`
  const shownAt = new Set(found.filter((m) => isShown.has(m.id)).map((m) => `${m.fileId}:${m.ordinal}`))
  for (const fileId of wanted) {
    const ofFile = matches.filter((m) => m.fileId === fileId)
    const sections = sectionsOf(places.filter((p) => p.fileId === fileId)).filter((s) => !s.ordinals.some((at) => shownAt.has(`${fileId}:${at}`)))
    out.set(fileId, {
      count: ofFile[0]!.matches - ofFile.filter((m) => isShown.has(m.id)).length,
      sections: sections.slice(0, MORE_SECTIONS_MAX).map(({ section, heading }) => ({ section, heading })),
      ...(sections.length > MORE_SECTIONS_MAX ? { sectionsLeftOut: sections.length - MORE_SECTIONS_MAX } : {}),
    })
  }
  return out
}

/** The sections of a file's matches, in its order, each with the parts that match. */
function sectionsOf(places: readonly PlaceRow[]): Array<{ section: string; heading: string; ordinals: number[] }> {
  const out: Array<{ from: number; to: number; reading: string; heading: string; ordinals: number[]; run: number }> = []
  for (const p of places) {
    const isWhole = p.to - p.from <= WHOLE_PARTS
    const [from, to] = isWhole ? [p.from, p.to] : [Math.max(p.from, p.ordinal - BESIDE_PARTS), Math.min(p.to, p.ordinal + BESIDE_PARTS + 1)]
    const last = out.at(-1)
    if (last && last.run === p.from && from <= last.to) {
      last.to = Math.max(last.to, to)
      last.ordinals.push(p.ordinal)
      continue
    }
    const heading = p.headingPath.length > 0 ? p.headingPath.join(' › ') : firstLineOf(unbreakTags(p.start ?? ''))
    out.push({ from, to, reading: p.reading, heading: redactSecretsInText(heading), ordinals: [p.ordinal], run: p.from })
  }
  return out.map((s) => ({ section: sectionId(s), heading: s.heading, ordinals: s.ordinals }))
}
