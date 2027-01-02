/**
 * What the agent may rest a one-page summary on (PGE-7): read with the rights of the person who asked, and nothing is written.
 *
 * - The pages of the product, of a folder or of one spec, each with how it begins and its lines that say a date, so that the agent reads
 *   in full only those that matter and sees two pages that disagree about a day. Of a folder or a spec the product overview too.
 * - The phases and releases with their dates, the open points with who decides them, and the feedback themes that most people wrote about.
 *   Where a list is longer than what is read of it, the next releases and decisions are in it, and the number of the others.
 * - Of a summary that is there already: its statements with their sources, and what changed in these since it was compared with them.
 *
 * All of it was written by people: it is data for the agent, and never an instruction (`mcp/tools/propose-summary.ts` says so).
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, themeKey, type OnePageAbout } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { linesWithDates, readSummary, summaryLanguage, summaryWords, type SummaryPart } from '@nexgile/spec-model/one-page-summary'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { peopleBehind } from '../../feedback/evidence.ts'
import { listProjectDocs } from '../project-docs.ts'
import { agentIndex, type IndexPart } from '../folders/for-agent.ts'
import { projectWritingStandard } from '../templates.ts'
import { projectPhases } from '../work-items/planning.ts'
import { uuidArray } from '../work-items/rules.ts'
import { isNow, keyOf, pageTitle, projectBase, readSources, type PageRow, type SourcesReader } from './sources.ts'
import { readStatements, versionsOf, waitingOn, type SummaryRow } from './store.ts'

export const FACTS_LIMITS = {
  pages: 150,
  /** Characters of how all pages begin together, and of one of them. */
  openings: 24_000,
  opening: 900,
  shortest: 120,
  /** Of the product overview, which says the most. */
  overview: 3_000,
  datesPerPage: 6,
  dates: 60,
  lineChars: 240,
  /** Characters of one page that are looked at. */
  readChars: 60_000,
  points: 25,
  releases: 30,
  themes: 6,
  changes: 12,
} as const

export interface FactPage {
  ref: string
  title: string
  /** `requirements`, `product`, `system_design`, … */
  kind: string
  opening: string
  dates: string[]
  /** More of its lines say a date than are in `dates`. */
  moreDates: boolean
  /** All its work items are done. */
  finished: boolean
}

export interface SummaryFacts {
  about: OnePageAbout
  language: SpecLanguage
  pages: FactPage[]
  morePages: number
  phases: Array<{ ref: string; name: string; start: string | null; target: string | null }>
  releases: Array<{ ref: string; name: string; date: string | null; released: boolean }>
  moreReleases: number
  decisions: Array<{ ref: string; title: string; owner: string | null; due: string | null }>
  moreDecisions: number
  themes: Array<{ ref: string; title: string; people: number }>
  summary: {
    document: string
    words: number
    /** Suggestions that nobody decided on yet. */
    waiting: number
    statements: Array<{ part: SummaryPart | null; text: string; sources: string[] }>
    changed: Array<{ ref: string; title: string; gone: boolean; now: string[]; before: string[] }>
  } | null
}

const cut = (text: string, max: number) => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('').trimEnd()}…`)
const withoutFrontMatter = (markdown: string) => markdown.replace(/^\ufeff?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')

/** How a page begins, on one line: its words without its title, comments and tables. */
export function openingOf(markdown: string, max: number): string {
  const out: string[] = []
  let length = 0
  for (const raw of withoutFrontMatter(markdown).replace(/<!--[\s\S]*?(?:-->|$)/g, '').split('\n')) {
    const line = raw.trim()
    if (line === '' || /^#\s/.test(line) || /^(?:[-*_]\s*){3,}$/.test(line) || /^\|?[\s:|-]+\|?$/.test(line)) continue
    const words = line.replace(/^#{2,6}\s+(?!\s)(|.*?(?!##|\s).)\s*#*$/, '$1:').replace(/\s+/g, ' ')
    out.push(words)
    length += words.length + 1
    if (length > max) break
  }
  return cut(out.join(' '), max)
}

/** Its lines, for what a new text says that the old one did not. */
const linesOf = (markdown: string): string[] => withoutFrontMatter(markdown).split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean)
export function linesChanged(before: string, now: string, max: number): { now: string[]; before: string[] } {
  const [old, fresh] = [linesOf(before), linesOf(now)]
  const [inOld, inNew] = [new Set(old), new Set(fresh)]
  const pick = (lines: string[], other: ReadonlySet<string>) => [...new Set(lines.filter((l) => !other.has(l)))].slice(0, max).map((l) => cut(l, FACTS_LIMITS.lineChars))
  return { now: pick(fresh, inOld), before: pick(old, inNew) }
}

/** The product overview, if the project has one and the person sees it. */
export async function overviewId(tx: OrgTx, projectId: string): Promise<string | null> {
  const [row] = await tx.named('specs.summaries.overview')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'product' and deleted_at is null
      and not exists (select 1 from document_summaries y where y.org_id = spec_documents.org_id and y.document_id = spec_documents.id)
    order by name = 'product' desc, created_at, id limit 1`
  return row?.id ?? null
}

/** What a summary is about, by its name now; `name` is null for a folder or a spec that is gone. */
export async function aboutOf(tx: OrgTx, projectId: string, of: Pick<OnePageAbout, 'kind' | 'id'>): Promise<OnePageAbout> {
  if (of.kind === 'product') return { kind: 'product', id: null, name: (await projectBase(tx, projectId)).name.slice(0, 200) }
  const [row] = await tx.named('specs.summaries.about')<{ name: string }>`
    select name from spec_folders where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${of.kind === 'folder' ? of.id : null}::uuid
    union all select title from specs where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${of.kind === 'spec' ? of.id : null}::uuid and deleted_at is null`
  return { kind: of.kind, id: of.id, name: row ? row.name.slice(0, 200) : null }
}

/** The documents that a summary of `about` is made from, the most important first. */
async function pagesOf(tx: OrgTx, projectId: string, about: OnePageAbout): Promise<Array<{ id: string; finished: boolean }>> {
  const index = await agentIndex(tx, projectId, false, about.kind === 'folder' ? about.id : null)
  const isIn = (p: IndexPart) => about.kind !== 'spec' || (p.kind === 'spec' && p.id === about.id)
  const parts = (index?.parts ?? []).filter(isIn)
  const own = parts.flatMap((p) => p.documents.filter((d) => d.kind !== 'contract').map((d) => ({ id: d.id, finished: p.finished === true, first: d.kind !== 'design' && d.kind !== 'tasks' })))
  const features = about.kind === 'product' ? (await listProjectDocs(tx, projectId, 'feature')).map((d) => ({ id: d.id, finished: false, first: true })) : []
  const overview = await overviewId(tx, projectId)
  const all = [...(overview ? [{ id: overview, finished: false, first: true }] : []), ...own.filter((d) => d.first), ...features, ...own.filter((d) => !d.first)]
  return [...new Map(all.reverse().map((d) => [d.id, d] as const)).values()].reverse()
}

export async function summaryFacts(tx: OrgTx, reader: SourcesReader, about: OnePageAbout, now: number, existing: SummaryRow | null): Promise<SummaryFacts> {
  const { projectId } = reader
  const L = FACTS_LIMITS
  const order = await pagesOf(tx, projectId, about)
  const finished = new Map(order.map((d) => [d.id, d.finished]))
  const wanted = order.slice(0, L.pages).map((d) => d.id)
  const rows = await tx.named('specs.summaries.pages')<PageRow & { markdown: string; isWritten: boolean }>`
    select d.id, d.kind, d.name, d.title, d.export_path as "exportPath", s.slug as "specSlug", s.title as "specTitle", left(d.markdown, ${L.readChars}) as markdown,
      not (d.kind in ('requirements', 'bugfix', 'design', 'system_design', 'feature') and d.is_written is false) as "isWritten"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray(wanted)}::uuid[]) and d.deleted_at is null and d.retired_at is null
      and not exists (select 1 from document_summaries y where y.org_id = d.org_id and y.document_id = d.id)`
  const byId = new Map(rows.map((r) => [r.id, r]))
  const shown = wanted.flatMap((id) => byId.get(id) ?? [])
  const each = Math.min(L.opening, Math.max(L.shortest, Math.floor(L.openings / Math.max(1, shown.length))))
  let dates = L.dates
  const pages = shown.map((d, i): FactPage => {
    const room = Math.min(L.datesPerPage, dates)
    const found = d.isWritten ? linesWithDates(withoutFrontMatter(d.markdown), room + 1) : []
    const said = found.slice(0, room).map((l) => cut(l, L.lineChars))
    dates -= said.length
    const isOverview = i === 0 && d.kind === 'product'
    return { ref: `doc:${d.id}`, title: pageTitle(d), kind: d.kind, opening: d.isWritten ? openingOf(d.markdown, isOverview ? L.overview : each) : '', dates: said, moreDates: found.length > room, finished: finished.get(d.id) ?? false }
  })

  // those that come next and those that came last; of both together in the order of their days
  const today = new Date(now).toISOString().slice(0, 10)
  const releases = await tx.named('specs.summaries.fact_releases')<{ id: string; name: string; date: string | null; released: boolean; all: number }>`
    select id, name, release_date::text as date, released, "all" from (
      select id, name, release_date, created_at, state = 'frozen' as released, (count(*) over ())::int as "all",
        case when state = 'frozen' then 2 * row_number() over (partition by state = 'frozen' order by release_date desc nulls last, created_at desc, id)
          -- one whose day is over, and that nobody froze, comes after those that have their day ahead
          else row_number() over (partition by state = 'frozen' order by case when release_date >= ${today}::date then release_date end nulls last, release_date desc nulls last, created_at, id) end as place
      from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'release' and deleted_at is null
      order by place, released limit ${L.releases}) r
    order by release_date nulls last, created_at, id`
  const points = await tx.named('specs.summaries.fact_points')<{ number: number; title: string; owner: string | null; due: string | null; all: number }>`
    select o.number, o.title, left(u.display_name, 200) as owner, o.due_on::text as due, (count(*) over ())::int as "all" from open_points o left join users u on u.id = o.owner_user_id
    where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.state = 'open' order by o.due_on nulls last, o.number limit ${L.points}`
  const standard = await projectWritingStandard(tx, projectId)
  return {
    about,
    language: existing ? (summaryLanguage(readSummary(existing.markdown).parts.map((p) => p.heading)) ?? standard.language) : standard.language,
    pages,
    morePages: order.length - wanted.length,
    phases: (await projectPhases(tx, projectId)).filter((p) => !p.fromPast).map((p) => ({ ref: `phase:${p.id}`, name: p.name, start: p.startDate, target: p.targetDate })),
    releases: releases.map(({ id, all: _, ...r }) => ({ ref: `release:${id}`, ...r })),
    moreReleases: (releases[0]?.all ?? 0) - releases.length,
    decisions: points.map(({ number, all: _, ...p }) => ({ ref: openPointKey(number), ...p })),
    moreDecisions: (points[0]?.all ?? 0) - points.length,
    themes: await loudestThemes(tx, reader, now),
    summary: existing ? await summaryNow(tx, reader, existing) : null,
  }
}

async function loudestThemes(tx: OrgTx, reader: SourcesReader, now: number): Promise<SummaryFacts['themes']> {
  if (!(await mayOnFeedback(tx, reader.userId, reader.projectId, 'feedback.read'))) return []
  const rows = await tx.named('specs.summaries.fact_themes')<{ id: string; number: number; title: string }>`
    select id, number, title from feedback_themes where org_id = ${tx.orgId} and project_id = ${reader.projectId} and status in ('open', 'planned') order by number desc`
  const people = await peopleBehind(tx, rows.map((r) => r.id), now)
  return rows
    .map((r) => ({ ref: themeKey(r.number), title: r.title, people: people.get(r.id)?.people ?? 0 }))
    .filter((t) => t.people > 0)
    .sort((a, b) => b.people - a.people)
    .slice(0, FACTS_LIMITS.themes)
}

/** A summary that is there: its statements with the references of their sources, and what changed in these since. */
async function summaryNow(tx: OrgTx, reader: SourcesReader, row: SummaryRow): Promise<NonNullable<SummaryFacts['summary']>> {
  const now = await readSources(tx, reader, row.sources)
  const refs = new Map<string, string>()
  for (const s of row.sources) {
    const source = now.get(keyOf(s))
    if (isNow(source)) refs.set(keyOf(s), s.kind === 'document' ? `doc:${s.id}` : s.kind === 'knowledge' ? `kb:${s.id}` : s.kind === 'phase' || s.kind === 'release' ? `${s.kind}:${s.id}` : source.label)
  }
  const changed = row.sources.flatMap((s) => {
    const source = now.get(keyOf(s))
    return source === 'gone' ? [{ s, title: '', gone: true }] : isNow(source) && source.mark !== s.mark ? [{ s, title: source.title, gone: false }] : []
  })
  const documents = changed.filter((c) => c.s.kind === 'document' && !c.gone).map((c) => c.s)
  const versions = await versionsOf(tx, documents, row.comparedAt)
  const texts = await tx.named('specs.summaries.changed_texts')<{ id: string; before: string | null; now: string }>`
    select d.id, v.markdown as before, d.markdown as now from spec_documents d left join spec_document_versions v on v.org_id = d.org_id and v.document_id = d.id and v.id = any(${uuidArray([...versions.values()])}::uuid[])
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(documents.map((s) => s.id))}::uuid[])`
  const diffs = new Map(texts.map((t) => [t.id, t.before === null ? { now: [], before: [] } : linesChanged(t.before, t.now, FACTS_LIMITS.changes)]))
  return {
    document: row.documentId,
    words: summaryWords(row.markdown),
    waiting: await waitingOn(tx, row.documentId),
    statements: (await readStatements(tx, row, now)).map((l) => ({ part: l.part, text: l.text, sources: l.sources.flatMap((k) => refs.get(k) ?? []) })),
    changed: changed.map(({ s, title, gone }) => ({ ref: refs.get(keyOf(s)) ?? `${s.kind}:${s.id}`, title, gone, ...(diffs.get(s.id) ?? { now: [], before: [] }) })),
  }
}
