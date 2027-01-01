/**
 * Everything connected to one thing (LNK-1), read: the thing asked about, then one statement for each step away from it (at most
 * three), one for what the things are, and one for the files that the person may open. At most six for any page.
 *
 * A step goes on in the way it came: from the thing asked about towards the sources and towards the code and the tests, from
 * a design to its work and not back to another spec's (links.ts). So an answer three steps deep is still about the thing.
 *
 * Whoever calls has checked that the person has a role on the whole project; what they may not read beyond that is named in
 * `closed`, and a file that is not for them is found here and shown to nobody (answer.ts). A statement
 * that fails is an error; with `onFailure` each part is read on its own, and those that fail are `missing`.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { CONNECTION_PARTS, type ConnectionPart } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles, type ReadableKnowledgeFile } from '../../knowledge/authz.ts'
import { DEFAULT_ROOTS, designRoots, documentFilePath, firstRootsSql, type DesignRoots } from '../design-docs/export-path.ts'
import { namesFeaturePage } from '../feature-page.ts'
import type { SourceReader } from '../requirement-sources.ts'
import { noDetails, readDetails, type Details } from './details.ts'
import { documentRefSql, linksOf, passageOf, type LinkRow, type StepContext, type Way } from './links.ts'
import { idOf, kindOf, placeRef, UUID, type Start } from './refs.ts'

/** What the person may read, besides the project's specs and documents. */
export interface ConnectionsReader extends SourceReader {
  sources: boolean
  /** SOU-5: also what may be the reason of a rule and nobody looked at (`specs.full_depth`). */
  reasons?: boolean
  tests: boolean
  feedback: boolean
  /** Their token, if they came with one, may read knowledge files. */
  knowledge: boolean
  /** Whether they read the project's files, and the organisation's (null), where that is known already. */
  places?: ReadonlyMap<string | null, boolean>
}

export interface Walk {
  start: string
  project: { id: string; key: string }
  /** Each thing with the step it was found in; the thing asked about is step 0. */
  found: Map<string, number>
  rows: LinkRow[]
  details: Details
  /** Whether the person reads knowledge files at all, and those of the answer that they may open. */
  knowledge: boolean
  files: ReadonlyMap<string, ReadableKnowledgeFile>
  /** The files that something links to and that nobody can open any more: they were deleted. */
  gone: ReadonlySet<string>
  /** The repositories (`spec_project_repositories`) whose changes the person may read; null: every one (BRN-4 is off). */
  changes: ReadonlySet<string> | null
  /** A guest of the project (SGN-10): what was read from its code is not for them. */
  isGuest: boolean
  missing: ReadonlySet<ConnectionPart>
  closed: ReadonlySet<ConnectionPart>
}

interface StartDocument {
  id: string
  kind: SpecDocumentKind
  name: string | null
  specSlug: string | null
  exportPath: string | null
}
interface StartRow {
  projectKey: string
  /** BRN-4: what a change says is read with the person's own access to its repository. */
  hasPersonAccess: boolean
  isGuest: boolean
  slugs: string[]
  roots: Pick<DesignRoots, 'specsRoot' | 'steeringRoot'> | null
  thing: { ref: string; documents?: StartDocument[]; markdown?: string } | null
}

const documentsJson = (tx: OrgTx): SqlFragment => tx.fragment`jsonb_build_object('id', d.id, 'kind', d.kind, 'name', d.name, 'specSlug', s.slug, 'exportPath', d.export_path)`

/** The thing itself, as the database has it: null when it is not there, or is of another project. */
function thingOf(tx: OrgTx, projectId: string, start: Start): SqlFragment {
  const org = tx.orgId
  const d = tx.fragment`d`
  const one = (id: SqlFragment, number: SqlFragment) => ('project' in start ? tx.fragment`${number} = ${start.number} and (${start.project}::text is null or p.key = ${start.project})` : tx.fragment`${id} = ${'id' in start ? start.id : null}`)
  const live = tx.fragment`from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id where d.org_id = ${org} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  switch (start.kind) {
    case 'spec':
      return tx.fragment`select jsonb_build_object('ref', 'spec:' || s.id, 'documents', (select coalesce(jsonb_agg(${documentsJson(tx)}), '[]') from spec_documents d where d.org_id = s.org_id and d.spec_id = s.id and d.kind in ('requirements', 'bugfix', 'tasks') and d.deleted_at is null))
        from specs s where s.org_id = ${org} and s.project_id = ${projectId} and s.id = ${start.id} and s.deleted_at is null`
    case 'document':
      return tx.fragment`select jsonb_build_object('ref', ${documentRefSql(tx, d)}, 'documents', jsonb_build_array(${documentsJson(tx)})) ${live} and d.id = ${start.id} and (d.project_id = ${projectId} or d.kind = 'knowledge')`
    case 'place':
      return tx.fragment`select jsonb_build_object('ref', '', 'documents', jsonb_build_array(${documentsJson(tx)}), 'markdown', d.markdown) ${live} and d.id = ${start.documentId} and d.project_id = ${projectId}`
    case 'work_item':
      return tx.fragment`select jsonb_build_object('ref', 'work_item:' || i.id) from work_items i where i.org_id = ${org} and i.project_id = ${projectId} and ${one(tx.fragment`i.id`, tx.fragment`i.number`)}`
    case 'theme':
      return tx.fragment`select jsonb_build_object('ref', 'theme:' || h.id) from feedback_themes h where h.org_id = ${org} and h.project_id = ${projectId} and ${one(tx.fragment`h.id`, tx.fragment`h.number`)}`
    case 'test':
      return tx.fragment`select jsonb_build_object('ref', 'test:' || c.id) from test_cases c where c.org_id = ${org} and c.project_id = ${projectId} and ${one(tx.fragment`c.id`, tx.fragment`c.number`)} and c.deleted_at is null`
    case 'knowledge':
      // whether it is there, and whether it is theirs, is asked with the other files
      return tx.fragment`select jsonb_build_object('ref', 'knowledge:' || ${start.id}::text)`
    case 'pull_request':
      return tx.fragment`select jsonb_build_object('ref', 'pull_request:' || ${start.host}::text || '/' || ${start.repository}::text || '#' || ${String(start.number)}::text) from work_item_links l
        where l.org_id = ${org} and l.project_id = ${projectId} and l.kind = 'pull_request' and l.unlinked_at is null and l.id in (select links_of_pull_request(${start.repository}::text, ${String(start.number)}::text)) and coalesce(l.ref ->> 'provider', 'github') = ${start.host} limit 1`
  }
}

/**
 * The thing, its project, and how the statements after this one are planned. The one for the links of a step has an arm for each kind of
 * link: PostgreSQL takes 60 ms to plan it and 5 to answer it, and plans it anew each time unless it is told to keep the plan. The things
 * of a step are one JSON value to it, so a plan made for their values would be no other one.
 */
async function readStart(tx: OrgTx, projectId: string, { userId, reasons = false }: Pick<ConnectionsReader, 'userId' | 'reasons'>, start: Start): Promise<{ ref: string; context: StepContext; roots: Pick<DesignRoots, 'specsRoot' | 'steeringRoot'>; hasPersonAccess: boolean; isGuest: boolean; slugs: ReadonlySet<string> }> {
  const [row] = await tx.named('specs.connections.start')<StartRow>`
    select p.key as "projectKey", array(select g.slug from org_slugs g where g.org_id = p.org_id union select o.slug from organizations o where o.id = p.org_id) as slugs, ${firstRootsSql(tx, projectId)} as roots,
      coalesce((select g.agent_reads_person_access from org_git_settings g where g.org_id = p.org_id), false) as "hasPersonAccess",
      exists (select 1 from guest_projects(${userId}::uuid) g where g.project_id = p.id) as "isGuest",
      (${thingOf(tx, projectId, start)}) as thing, set_config('plan_cache_mode', 'force_generic_plan', true)
    from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  const thing = row?.thing
  if (!row || !thing || thing.ref === null || thing.ref.startsWith('closed:')) throw new ApiError('not_found')
  const documents = thing.documents ?? []
  let ref = thing.ref
  if (start.kind === 'place') {
    const anchor = resolveSourceAnchor(start.anchor, sourceAnchorsOf(thing.markdown ?? '', documents[0]!.kind))
    if (!anchor || anchor.kind === 'heading') throw new ApiError('not_found')
    ref = placeRef(start.documentId, anchor.id)
  }
  // a guest is shown no repository, and the files of the documents stand where they do for everybody
  const roots = row.roots ?? (row.isGuest ? await designRoots(tx, projectId) : DEFAULT_ROOTS)
  const paths = start.kind === 'place' ? [] : documents.flatMap((d) => (documentFilePath(roots, d) === null ? [] : [{ ref, documentId: d.id, path: documentFilePath(roots, d)! }]))
  return { ref, context: { projectId, projectKey: row.projectKey, paths, reasons }, roots, hasPersonAccess: row.hasPersonAccess, isGuest: row.isGuest, slugs: new Set(row.slugs) }
}

/** How a step goes on from what a row found: themes and what is only named are ends. */
const wayOf = (r: LinkRow): Way => (r.x?.leaf === true || r.m === 'asked_by' && r.d === 'up' ? 'leaf' : r.d === 'up' || r.d === 'down' ? r.d : 'leaf')

/** Runs a reading statement for all parts at once, or, where one that fails is only `missing`, for each part on its own. */
class PartReader {
  readonly missing = new Set<ConnectionPart>()
  constructor(
    private readonly tx: OrgTx,
    private readonly parts: ReadonlySet<ConnectionPart>,
    private readonly onFailure: WalkOptions['onFailure'],
  ) {}

  async open(): Promise<void> {
    if (this.onFailure) await this.tx.named('specs.connections.savepoint')`savepoint connections`
  }

  async read(run: (parts: ReadonlySet<ConnectionPart>) => Promise<void>, of: ReadonlySet<ConnectionPart> = this.parts): Promise<void> {
    const parts = [...of].filter((p) => this.parts.has(p) && !this.missing.has(p))
    if (!this.onFailure) return parts.length > 0 ? run(new Set(parts)) : undefined
    for (const part of parts) {
      try {
        await run(new Set([part]))
      } catch (error) {
        if (error instanceof ApiError) throw error
        await this.tx.named('specs.connections.savepoint')`rollback to savepoint connections`
        this.missing.add(part)
        this.onFailure(part, error)
      }
    }
  }
}

export interface WalkOptions {
  depth: number
  /** What to do about a part that cannot be read, so that the others still are: without it a statement that fails is an error. */
  onFailure?: (part: ConnectionPart, error: unknown) => void
}

/** 404 for a thing that is not there, is of another project, or that the person may not open. */
export async function walkConnections(tx: OrgTx, reader: ConnectionsReader, projectId: string, start: Start, o: WalkOptions): Promise<Walk> {
  const closed = new Set<ConnectionPart>([...(reader.sources ? [] : (['sources'] as const)), ...(reader.tests ? [] : (['tests'] as const)), ...(reader.feedback ? [] : (['feedback'] as const))])
  if ((start.kind === 'test' && !reader.tests) || (start.kind === 'theme' && !reader.feedback)) throw new ApiError('not_found')
  const open = new Set(CONNECTION_PARTS.filter((p) => !closed.has(p)))
  const parts = new PartReader(tx, open, o.onFailure)
  const { ref, context, roots, hasPersonAccess, isGuest, slugs } = await readStart(tx, projectId, reader, start)
  await parts.open()

  const found = new Map<string, number>([[ref, 0]])
  const rows: LinkRow[] = []
  let step: Array<{ ref: string; way: Way }> = [{ ref, way: 'start' }]
  for (let i = 1; i <= o.depth && step.length > 0; i++) {
    const links: LinkRow[] = []
    await parts.read(async (of) => void links.push(...(await linksOf(tx, context, step, of))))
    const isOfFeature = (l: LinkRow) => typeof l.x?.page === 'string' && namesFeaturePage(l.x.page, slugs, context.projectKey, String(l.x.name))
    const known = new Set(links.flatMap((l) => (isOfFeature(l) ? [l.x!.page] : l.x?.kind === 'web' && l.x.link !== true ? [l.x.url] : [])))
    /** An address that is a thing already is not another one, and a text that links to its own file links to nothing. */
    const isNoLink = (l: LinkRow) => {
      if (l.x?.link === true) {
        const item = parseItemMention(String(l.x.url))
        return known.has(l.x.url) || (item !== null && item.projectKey === context.projectKey && slugs.has(item.orgSlug))
      }
      return l.x?.inFile ? documentFilePath(roots, l.x.inFile as Parameters<typeof documentFilePath>[1]) === l.x.targetPath : false
    }
    /** The number of an open point is one of this project only in an address of this organisation. */
    const isOfOtherOrg = (l: LinkRow) => l.x?.link === true && l.x.label != null && !slugs.has(/^https?:\/\/[^/]+\/o\/([^/]+)\//i.exec(String(l.x.url))?.[1] ?? '')
    const next = new Map<string, Way>()
    for (const l of links) {
      if ((typeof l.x?.page === 'string' && !isOfFeature(l)) || isNoLink(l)) continue
      const t = l.t.startsWith('place:') ? placeRef(idOf(l.t).slice(0, 36), idOf(l.t).slice(37)) : l.t
      if (t === l.f) continue
      rows.push(isOfOtherOrg(l) ? { ...l, t, x: { ...l.x, label: null } } : { ...l, t })
      const way = wayOf(l)
      if (!found.has(t)) found.set(t, i)
      // found twice in one step: it goes on if one of the links says so
      if (found.get(t) === i && (next.get(t) ?? 'leaf') === 'leaf') next.set(t, way)
    }
    step = [...next].flatMap(([t, way]) => (way === 'leaf' ? [] : [{ ref: t, way }]))
  }

  const details = noDetails()
  const refs = [...found.keys()]
  await parts.read((of) =>
    readDetails(tx, { projectId, userId: reader.userId }, {
      refs,
      specsOfTests: rows.flatMap((r) => (typeof r.x?.spec === 'string' && typeof r.x.key === 'string' ? [r.x.spec] : [])),
      said: rows.flatMap((r) => (r.x?.kind === 'comment' || r.x?.kind === 'attachment' ? [String(r.x.id)] : [])),
      passages: reader.knowledge ? rows.flatMap((r) => passageOf(r) ?? []) : [],
    }, of, details),
  )

  let files: ReadonlyMap<string, ReadableKnowledgeFile> = new Map()
  const fileIds = refs.flatMap((r) => (kindOf(r) === 'knowledge' ? [idOf(r)] : []))
  let gone: ReadonlySet<string> = new Set()
  // what is deleted is nothing that only this person may not open: whether a file is there says nothing of what is in it
  const readGone = async () => {
    const shut = [...new Set(fileIds.filter((id) => !files.has(id)))]
    if (shut.length === 0) return
    const ids = `{${shut.filter((id) => UUID.test(id)).join(',')}}`
    const there = await tx.readFilesAs('platform', () => tx.named('specs.connections.files_there')<{ id: string }>`
      select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${ids}::uuid[]) and f.status <> 'deleted'`)
    gone = new Set(shut.filter((id) => !there.some((f) => f.id === id)))
  }
  const readFiles = async () => {
    files = await readableKnowledgeFiles(tx, reader.userId, fileIds, { countingIn: projectId, ...(reader.places ? { places: reader.places } : {}) })
  }
  if (kindOf(ref) === 'knowledge') {
    if (reader.knowledge) await readFiles()
    const file = files.get(idOf(ref))
    // one of another project is known here only by what rests on it
    if (!file || (file.projectId !== null && file.projectId !== projectId && rows.length === 0)) throw new ApiError('not_found')
  } else if (reader.knowledge && fileIds.length > 0) await parts.read(readFiles, new Set(['sources']))
  if (fileIds.length > 0) await parts.read(readGone, new Set(['sources']))
  const changes = isGuest ? new Set<string>() : hasPersonAccess ? new Set(rows.flatMap((r) => (r.x?.kind === 'change' && typeof r.x.repositoryId === 'string' && reader.opens?.has(r.x.repositoryId) ? [String(r.x.refId)] : []))) : null
  return { start: ref, project: { id: projectId, key: context.projectKey }, found, rows, details, knowledge: reader.knowledge, files, gone, changes, isGuest, missing: parts.missing, closed }
}
