/**
 * What the statements of a one-page summary rest on (PGE-7, docs/specs/one-page-summary.md): pages of the project, its phases, releases,
 * open points, feedback themes and work items, and knowledge files.
 *
 * - The agent names a source by a reference (`parseRef`): `doc:<id>#<heading>`, `phase:<id>`, `release:<id>`, `OP-3`, `THM-1`, `SHOP-12`,
 *   `kb:<id>`. In a project whose own key is OP or THM its third work item is `OP-3` too: that one is `item:OP-3`.
 * - What is kept of a source is its id, its address, which the links in the text have, and a **mark**: a hash of what a summary may say of
 *   it. Another mark later on is a change. Nothing of its words is kept.
 * - `readSources` answers with the reader's rights: one that they may not open is `hidden`, and never called changed or gone.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, themeKey, workItemKey, type OnePageSourceKind } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { relativeLink } from '@nexgile/spec-model/relative-link'
import { peopleBehind } from '../../feedback/evidence.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { knowledgeFileText } from '../../knowledge/text.ts'
import { designRoots, documentFilePath, type DesignRoots } from '../design-docs/export-path.ts'
import { uuidArray } from '../work-items/rules.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const enc = encodeURIComponent
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const cut = (text: string, max: number) => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)

export interface SourceRef {
  kind: OnePageSourceKind
  id: string
}
export interface StoredSource extends SourceRef {
  mark: string
  /** Where the links to it in the text lead, without the host. None for a document, which is found by the links that the project keeps. */
  path?: string
}
/** What is kept of a source: beside the mark, no word of it. */
export const storedOf = (s: SourceNow): StoredSource => ({ kind: s.kind, id: s.id, mark: s.mark, ...(s.kind === 'document' ? {} : { path: s.path }) })
export const keyOf = (s: SourceRef): string => `${s.kind}:${s.id}`

/** Kinds of documents that a summary can rest on: not a skill, and a knowledge note is named by its file. */
const PAGE_KINDS = ['requirements', 'bugfix', 'design', 'tasks', 'contract', 'product', 'steering', 'system_design', 'feature'] as const satisfies readonly SpecDocumentKind[]

/** One of them as it is now, for a reader who may open it. */
export interface SourceNow extends StoredSource {
  title: string
  /** What the link behind a statement says. */
  label: string
  /** Its page in the web app, from `/o/` on; no two sources have the same. */
  path: string
  /** A document's file in the repository, which other documents link. */
  file: string | null
  /** A person who has to be named beside it: who decides an open point. */
  owner: string | null
  /** When it was last changed, in whatever it has. */
  changedAt: Date
}

export interface SourcesReader {
  userId: string
  projectId: string
  /** Somebody with a part of the project: what is not there for them may well be there. */
  seesPart: boolean
}

export type SourceState = SourceNow | 'gone' | 'hidden'

// ---- references ----

export interface ParsedRef {
  kind: OnePageSourceKind
  id?: string
  /** Of an open point, a theme or a work item: its key. */
  key?: string
  /** Of a document: the slug of a heading. */
  heading?: string
}

/** A reference as the facts and the searches name it, with or without the brackets of a citation. Null: it names nothing. */
export function parseRef(written: string): ParsedRef | null {
  const ref = written.trim().replace(/^\[(.*)\]$/s, '$1').trim()
  const [, scheme, rest] = /^([a-z]+):(.+)$/is.exec(ref) ?? []
  if (scheme) {
    const [id = '', ...more] = rest!.split('#')
    const kind = ({ doc: 'document', phase: 'phase', release: 'release', kb: 'knowledge' } as const)[scheme.toLowerCase()]
    if (scheme.toLowerCase() === 'item') return itemRef(rest!.trim().toUpperCase())
    if (!kind || !UUID.test(id.trim())) return null
    const heading = more.join('#').replace(/\s*::.*$/s, '').trim()
    return { kind, id: id.trim().toLowerCase(), ...(kind === 'document' && heading ? { heading } : {}) }
  }
  const key = ref.toUpperCase()
  if (/^OP-[1-9]\d{0,8}$/.test(key)) return { kind: 'point', key }
  if (/^THM-[1-9]\d{0,8}$/.test(key)) return { kind: 'theme', key }
  return itemRef(key)
}

const itemRef = (key: string): ParsedRef | null => (/^[A-Z][A-Z0-9]{1,5}-[1-9]\d{0,5}$/.test(key) ? { kind: 'item', key } : null)

/** The reference of a source that is there, as `parseRef` reads it. */
export function refOf(s: Pick<SourceNow, 'kind' | 'id' | 'label'>): string {
  if (s.kind === 'document' || s.kind === 'knowledge') return `${s.kind === 'document' ? 'doc' : 'kb'}:${s.id}`
  if (s.kind === 'phase' || s.kind === 'release') return `${s.kind}:${s.id}`
  return s.kind === 'item' && parseRef(s.label)?.kind !== 'item' ? `item:${s.label}` : s.label
}

/** The ids of what the keys name in the project, by `nameOf`. */
export async function idsOfKeys(tx: OrgTx, projectId: string, refs: readonly ParsedRef[]): Promise<Map<string, string>> {
  const numbers = (kind: OnePageSourceKind) => `{${[...new Set(refs.flatMap((r) => (r.kind === kind && r.key ? [Number(r.key.slice(r.key.lastIndexOf('-') + 1))] : [])))].join(',')}}`
  const rows = await tx.named('specs.summaries.keys')<{ kind: 'point' | 'theme' | 'item'; id: string; number: number; projectKey: string }>`
    select 'point' as kind, o.id, o.number, '' as "projectKey" from open_points o where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.number = any(${numbers('point')}::int[])
    union all select 'theme', t.id, t.number, '' from feedback_themes t where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.number = any(${numbers('theme')}::int[])
    union all select 'item', w.id, w.number, p.key from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
      where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.number = any(${numbers('item')}::int[])`
  return new Map(rows.map((r) => [nameOf({ kind: r.kind, key: r.kind === 'point' ? openPointKey(r.number) : r.kind === 'theme' ? themeKey(r.number) : workItemKey(r.projectKey, r.number) }), r.id]))
}

/** A key with its kind: `OP-3` can be a point and a work item. */
export const nameOf = (ref: Pick<ParsedRef, 'kind' | 'key'>): string => `${ref.kind} ${ref.key}`

// ---- as they are now ----

const markOf = (...parts: ReadonlyArray<string | number | null>): string => new Bun.CryptoHasher('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)

export async function projectBase(tx: OrgTx, projectId: string): Promise<{ base: string; key: string; name: string }> {
  const [at] = await tx.named('specs.summaries.project')<{ slug: string; key: string; name: string }>`
    select o.slug, p.key, p.name from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return { base: `/o/${enc(at?.slug ?? '')}/specs/${enc(at?.key ?? '')}`, key: at?.key ?? '', name: at?.name ?? '' }
}

export interface PageRow {
  id: string
  kind: (typeof PAGE_KINDS)[number]
  name: string | null
  title: string
  exportPath: string | null
  specSlug: string | null
  specTitle: string | null
}

const PATH_PARTS: Partial<Record<PageRow['kind'], string>> = { feature: 'features', system_design: 'design' }

export const pagePath = (base: string, d: PageRow): string =>
  d.specSlug ? `${base}/s/${enc(d.specSlug)}/${d.kind}${d.kind === 'contract' && d.name ? `/${enc(d.name)}` : ''}` : `${base}/${PATH_PARTS[d.kind] ?? 'product'}/${enc(d.name ?? '')}`

/** What people call it: a spec by its name, which its first document has too, and another document of it beside that. */
export const pageTitle = (d: Pick<PageRow, 'kind' | 'title' | 'specTitle'>): string => (d.specTitle === null ? d.title : d.kind === 'requirements' || d.kind === 'bugfix' ? d.specTitle : `${d.specTitle}: ${d.title}`)

type Rows = Map<string, SourceState>

/** Each source as it is now; one that has no answer cannot be a source. */
export async function readSources(tx: OrgTx, reader: SourcesReader, wanted: readonly SourceRef[]): Promise<Rows> {
  const out: Rows = new Map()
  const { projectId } = reader
  const { base } = await projectBase(tx, projectId)
  const ids = (kind: OnePageSourceKind) => [...new Set(wanted.filter((s) => s.kind === kind).map((s) => s.id))]
  const none = reader.seesPart ? 'hidden' : 'gone'
  for (const s of wanted) out.set(keyOf(s), none)
  const put = (s: Omit<SourceNow, 'file' | 'owner'> & Partial<Pick<SourceNow, 'file' | 'owner'>>) => out.set(keyOf(s), { file: null, owner: null, ...s })

  const documents = ids('document')
  if (documents.length > 0) {
    const roots = await designRoots(tx, projectId)
    const rows = await tx.named('specs.summaries.documents')<PageRow & { sha: string; isGone: boolean; changedAt: Date }>`
      select d.id, d.kind, d.name, d.title, d.export_path as "exportPath", s.slug as "specSlug", s.title as "specTitle", d.markdown_sha256 as sha, coalesce(d.text_changed_at, d.updated_at) as "changedAt",
        (d.deleted_at is not null or d.retired_at is not null or s.deleted_at is not null) as "isGone"
      from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray(documents)}::uuid[]) and d.kind = any(${`{${PAGE_KINDS.join(',')}}`}::text[])`
    for (const d of rows) {
      if (d.isGone) out.set(`document:${d.id}`, 'gone')
      else put({ kind: 'document', id: d.id, mark: d.sha, title: pageTitle(d), label: pageTitle(d), path: pagePath(base, d), file: documentFilePath(roots, d), changedAt: d.changedAt })
    }
  }

  const phases = ids('phase')
  if (phases.length > 0) {
    const rows = await tx.named('specs.summaries.phases')<{ id: string; name: string; start: string | null; target: string | null; changedAt: Date }>`
      select id, name, start_date::text as start, target_date::text as target, updated_at as "changedAt" from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(phases)}::uuid[])`
    for (const p of rows) put({ kind: 'phase', id: p.id, mark: markOf(p.name, p.start, p.target), title: p.name, label: `Phase ${p.name}`, path: `${base}/items/roadmap#phase-${p.id}`, changedAt: p.changedAt })
  }

  const releases = ids('release')
  if (releases.length > 0) {
    const rows = await tx.named('specs.summaries.releases')<{ id: string; name: string; date: string | null; state: string; isGone: boolean; changedAt: Date }>`
      select id, name, release_date::text as date, state, deleted_at is not null as "isGone", updated_at as "changedAt" from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(releases)}::uuid[])`
    for (const r of rows) {
      if (r.isGone) out.set(`release:${r.id}`, 'gone')
      else put({ kind: 'release', id: r.id, mark: markOf(r.name, r.date, r.state), title: r.name, label: `Release ${r.name}`, path: r.state === 'frozen' ? `${base}/releases/${r.id}` : `${base}/releases#release-${r.id}`, changedAt: r.changedAt })
    }
  }

  const points = ids('point')
  if (points.length > 0) {
    const rows = await tx.named('specs.summaries.points')<{ id: string; number: number; title: string; state: string; due: string | null; decision: string | null; ownerId: string | null; owner: string | null; changedAt: Date }>`
      select o.id, o.number, o.title, o.state, o.due_on::text as due, o.decision, o.owner_user_id as "ownerId", left(u.display_name, 200) as owner, o.updated_at as "changedAt"
      from open_points o left join users u on u.id = o.owner_user_id where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.id = any(${uuidArray(points)}::uuid[])`
    for (const p of rows) {
      const key = openPointKey(p.number)
      put({ kind: 'point', id: p.id, mark: markOf(p.title, p.state, p.due, p.decision, p.ownerId), title: `${key} ${p.title}`, label: key, path: `${base}/open-points/${key}`, owner: p.owner, changedAt: p.changedAt })
    }
  }

  const themes = ids('theme')
  if (themes.length > 0) {
    const mayRead = await mayOnFeedback(tx, reader.userId, projectId, 'feedback.read')
    const rows = await tx.named('specs.summaries.themes')<{ id: string; number: number; title: string; status: string; changedAt: Date }>`
      select id, number, title, status, updated_at as "changedAt" from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(themes)}::uuid[])`
    for (const t of rows) {
      const key = themeKey(t.number)
      if (mayRead) put({ kind: 'theme', id: t.id, mark: markOf(t.title, t.status), title: `${key} ${t.title}`, label: key, path: `${base}/feedback/themes/${key}`, changedAt: t.changedAt })
      else out.set(`theme:${t.id}`, 'hidden')
    }
  }

  const items = ids('item')
  if (items.length > 0) {
    // whether work began says nothing to those who decide; that it is done, or will not be done, does
    const rows = await tx.named('specs.summaries.items')<{ id: string; number: number; key: string; title: string; status: string; isGone: boolean; changedAt: Date }>`
      select w.id, w.number, p.key, w.title, case when w.status in ('done', 'canceled') then w.status else 'open' end as status, s.deleted_at is not null as "isGone", w.updated_at as "changedAt"
      from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id left join specs s on s.org_id = w.org_id and s.id = w.spec_id
      where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = any(${uuidArray(items)}::uuid[])`
    for (const w of rows) {
      const key = workItemKey(w.key, w.number)
      if (w.isGone) out.set(`item:${w.id}`, 'gone')
      else put({ kind: 'item', id: w.id, mark: markOf(w.title, w.status), title: `${key} ${w.title}`, label: key, path: `${base}/items/${key}`, changedAt: w.changedAt })
    }
  }

  const files = ids('knowledge')
  if (files.length > 0) {
    const readable = await readableKnowledgeFiles(tx, reader.userId, files, { countingIn: projectId })
    // whether it is there at all is the same for everybody; its name is for who may read it
    const rows = await tx.readFilesAs('platform', () => tx.named('specs.summaries.files')<{ id: string; version: number; sourceState: string | null; isGone: boolean; changedAt: Date }>`
      select f.id, f.current_version as version, f.source_state as "sourceState", f.status = 'deleted' as "isGone", f.updated_at as "changedAt" from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${uuidArray(files)}::uuid[])`)
    for (const f of rows) {
      const file = readable.get(f.id)
      if (f.isGone) out.set(`knowledge:${f.id}`, 'gone')
      else if (file) put({ kind: 'knowledge', id: f.id, mark: markOf(f.version, f.sourceState), title: file.name, label: file.name, path: `${base}/knowledge?file=${f.id}`, changedAt: f.changedAt })
      else out.set(`knowledge:${f.id}`, 'hidden')
    }
  }
  return out
}

export const isNow = (s: SourceState | undefined): s is SourceNow => typeof s === 'object'

// ---- links to them ----

export interface LinkPlace {
  roots: DesignRoots
  /** The summary's own file, which its links to other documents start from. */
  file: string
  /** The address of the web app: what is no document has its whole address. */
  publicUrl: string
}

/** The address of a source in the text: of a document its file from the summary's, as `@` writes it, and of all else its page. */
export function hrefOf(source: Pick<SourceNow, 'file' | 'path'>, at: LinkPlace, heading?: string): string {
  if (source.file) return `${relativeLink(at.file, source.file)}${heading ? `#${encodeURIComponent(heading)}` : ''}`
  return `${at.publicUrl.replace(/\/$/, '')}${source.path}`
}

/** The label of a link: the page, and the heading where the statement names one. */
export const labelOf = (source: Pick<SourceNow, 'label'>, heading?: string): string => cut(flat(heading ? `${source.label}, ${heading}` : source.label), 80)

// ---- what they say ----

/** The words of each source, for the numbers and dates that a statement takes from it. */
export async function textsOf(tx: OrgTx, reader: SourcesReader, sources: readonly SourceNow[], now: number): Promise<Map<string, string>> {
  const out = new Map(sources.map((s) => [keyOf(s), s.title]))
  const add = (kind: OnePageSourceKind, rows: ReadonlyArray<{ id: string; text: string | null }>) => rows.forEach((r) => out.set(`${kind}:${r.id}`, `${out.get(`${kind}:${r.id}`) ?? ''}\n${r.text ?? ''}`))
  const ids = (kind: OnePageSourceKind) => uuidArray(sources.filter((s) => s.kind === kind).map((s) => s.id))
  add('document', await tx.named('specs.summaries.document_texts')`select id, markdown as text from spec_documents where org_id = ${tx.orgId} and id = any(${ids('document')}::uuid[])`)
  add('phase', await tx.named('specs.summaries.phase_texts')`select id, concat_ws(E'\n', start_date, target_date) as text from spec_project_phases where org_id = ${tx.orgId} and id = any(${ids('phase')}::uuid[])`)
  add('release', await tx.named('specs.summaries.release_texts')`select id, concat_ws(E'\n', release_date, note) as text from spec_releases where org_id = ${tx.orgId} and id = any(${ids('release')}::uuid[])`)
  add('point', await tx.named('specs.summaries.point_texts')`
    select id, concat_ws(E'\n', note, assumed, how_to_check, if_wrong, decision, reason, due_on) as text from open_points where org_id = ${tx.orgId} and id = any(${ids('point')}::uuid[])`)
  const themes = sources.filter((s) => s.kind === 'theme').map((s) => s.id)
  if (themes.length > 0) {
    add('theme', await tx.named('specs.summaries.theme_texts')`select id, concat_ws(E'\n', description, brief) as text from feedback_themes where org_id = ${tx.orgId} and id = any(${ids('theme')}::uuid[])`)
    add('theme', [...(await peopleBehind(tx, themes, now))].map(([id, p]) => ({ id, text: `${p.people} people, ${p.thisWeek} in the last seven days` })))
  }
  add('item', await tx.named('specs.summaries.item_texts')`
    select id, concat_ws(E'\n', purpose, out_of_scope, acceptance::text, due_date) as text from work_items where org_id = ${tx.orgId} and id = any(${ids('item')}::uuid[])`)
  for (const s of sources) {
    if (s.kind !== 'knowledge') continue
    const file = await tx.readFilesAs({ userId: reader.userId }, () => knowledgeFileText(tx, s.id))
    add('knowledge', [{ id: s.id, text: file?.markdown ?? '' }])
  }
  return out
}
