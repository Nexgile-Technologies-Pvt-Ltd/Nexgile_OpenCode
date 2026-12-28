/**
 * MAP-1: "Update from the code". Reads the build and start files of the project's repositories (find.ts), compares the parts
 * they show with the map, and suggests what it does not have: a `component` block for each new part, in the overview's section
 * for its kind, and for a part that is there the arrows and the folder that its block or document does not name. One suggestion
 * for each part, so that somebody takes one and leaves another. Nothing is on the map before that, and what the code does not
 * show any more is not touched: that is what the drift check looks at.
 *
 * - **What was answered stays answered.** A part whose suggestion waits gets no second one; one that somebody rejected does not
 *   come back, nor does an arrow of a rejected suggestion. The suggestions are found by their note, which begins with the
 *   part's name.
 * - **Two at the same moment** write one suggestion: each looks into the live document, whose changes come one after the
 *   other, whether a block of this name is there by now.
 * - **A repository that cannot be read** is named in the answer, and the others are still read. A fork of another one of the
 *   project's is left out (RPO-15), as in the coverage.
 *
 * The suggestions are the `agent` source's, made for the person who pressed, though no model is asked. The parts of a commit are
 * kept in the instance's memory, so that a second press asks the hosts for their newest commit only.
 * Logs: `specs.design_map.from_code` with counts, `specs.design_map.repository_failed`; never a path or a name.
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_MAP_LIMITS, SUGGESTION_LIMITS, type DesignMapDocument, type DesignMapFromCode, type DesignMapKind, type DesignMapSuggested } from '@nexgile/platform-client'
import { blockSuggestionOf } from '@nexgile/spec-editor'
import { addToComponentSource, componentNameOf, componentSource, type ComponentUse } from '@nexgile/spec-model/component-text'
import { designBlockKindOf, parseDesignBlock } from '@nexgile/spec-model/design-blocks'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { designTemplateSections } from '@nexgile/spec-model/project-docs'
import { nextFreeSpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../../http/errors.ts'
import { SpecsForbidden, SpecsNotFound, type SpecsCheck } from '../../authz.ts'
import type { ProjectRepository } from '../../design-docs/code-rules.ts'
import { coverageErrorOf, hostIn, projectRepositories, unreadable, type CoverageEnv } from '../../design-docs/coverage.ts'
import { defaultBranchTree } from '../../design-docs/link-check.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { readFilesOnce, textOfSource } from '../../repo-sync/files-once.ts'
import type { SpecsContext } from '../../store.ts'
import { createBlockSuggestion, type BlockSuggestionPlace, type SuggestionActor, type SuggestionsEnv } from '../../suggestions.ts'
import { projectWritingStandard } from '../../templates.ts'
import { buildMap, nameKey, type MapBox, type MapDocument, type SystemMap } from '../build.ts'
import { readMap, type MapOptions } from '../read.ts'
import { FILE_BYTES, filesToRead, joined, partsOfRepository, type FoundPart } from './find.ts'

/** Who the suggestions are from. */
export const FROM_CODE = { source: 'agent', sourceRef: 'design-map:code' } as const
const SOURCE_KEY = `${FROM_CODE.source}:${FROM_CODE.sourceRef}`
const NOTE = 'From the code: '
/** Names of files in a note. */
const NOTE_FILES = 4

export interface FromCodeEnv extends CoverageEnv {
  suggestions: SuggestionsEnv
  specs: SpecsContext
  check: SpecsCheck
}

// ── what the code shows and the map does not (pure) ─────────────────────────

/** Words that a name can have or not: "Checkout" and "Checkout service" are one, when there is no other. */
const LOOSE = /(service|server|application|app|api|website|web|worker|job|database|db)$/
const looseKey = (name: string): string => {
  const key = nameKey(name)
  const less = key.replace(LOOSE, '')
  return less.length < 3 ? key : less
}
const placeKey = (p: { repository: string | null; path: string }) => `${p.repository?.toLowerCase() ?? ''}//${p.path}`
const isAround = (folder: { repository: string; path: string }, place: { repository: string | null; path: string }): boolean =>
  folder.path !== '' && folder.repository.toLowerCase() === place.repository?.toLowerCase() && (place.path === folder.path || place.path.startsWith(`${folder.path}/`))
const isOutsideWhatRuns = (kind: DesignMapKind) => kind === 'store' || kind === 'outside'

/**
 * The box of each part that the code shows, by its key; a part without one is new. By name first, then by the place in the code,
 * then by a name with one word more or less, and a store or a system of others by the product its box names; each only
 * where nothing else fits as well.
 */
export function boxesOfParts(parts: readonly FoundPart[], map: SystemMap): Map<string, MapBox> {
  const out = new Map<string, MapBox>()
  const taken = new Set<MapBox>()
  const namesOf = (b: MapBox) => [b.name, b.component, b.own?.name ?? null].filter((n) => n !== null)
  const take = (part: FoundPart, box: MapBox | undefined) => {
    if (box === undefined || taken.has(box) || out.has(part.key)) return
    out.set(part.key, box)
    taken.add(box)
  }
  /** Pairs what fits one to one. */
  const pair = (fits: (part: FoundPart, box: MapBox) => boolean) => {
    const open = parts.filter((p) => !out.has(p.key))
    const free = map.boxes.filter((b) => !taken.has(b))
    const found = open.map((p) => [p, free.filter((b) => fits(p, b))] as const).filter(([, boxes]) => boxes.length === 1)
    for (const [p, [box]] of found) if (found.filter(([, [other]]) => other === box).length === 1) take(p, box)
  }
  const byName = new Map<string, MapBox>()
  for (const b of map.boxes) for (const n of namesOf(b)) if (!byName.has(nameKey(n))) byName.set(nameKey(n), b)
  for (const p of parts) take(p, byName.get(p.key))

  pair((p, b) => b.code.some((at) => p.code.some((c) => c.path !== '' && placeKey(c) === placeKey(at))))
  // a service's document links files: the part whose folder is the closest around all of them
  const folders = parts.flatMap((p) => p.code.map((c) => ({ p, c })))
  const around = (b: MapBox): FoundPart | null => {
    const at = b.code.map((place) => folders.filter(({ c }) => isAround(c, place)).sort((x, y) => y.c.path.length - x.c.path.length)[0]?.p ?? null)
    return at.length > 0 && at.every((p) => p !== null && p === at[0]) ? at[0]! : null
  }
  pair((p, b) => b.level === 'part' && !isOutsideWhatRuns(b.kind) && around(b) === p)
  pair((p, b) => isOutsideWhatRuns(p.kind) === isOutsideWhatRuns(b.kind) && (p.kind === 'piece') === (b.level === 'piece') && namesOf(b).some((n) => looseKey(n) === looseKey(p.name)))
  // "Orders database (PostgreSQL)", the only one of its kind
  pair((p, b) => isOutsideWhatRuns(p.kind) && b.kind === p.kind && nameKey(`${b.name} ${b.line ?? ''}`).includes(nameKey(p.kind === 'store' ? (p.line ?? p.name) : p.name)))
  return out
}

export interface Proposal {
  part: FoundPart
  /** The box it is about; null for a new one. */
  box: MapBox | null
  /** The kind to write; null where one is written, or where the map says the same. */
  kind: DesignMapKind | null
  code: Array<{ repository: string; path: string }>
  uses: Array<{ key: string; name: string }>
}

/** What each part has that the map does not say, in the order of the parts; `known`: how many have nothing new. */
export function proposalsOf(parts: readonly FoundPart[], map: SystemMap): { proposals: Proposal[]; known: number } {
  const boxes = boxesOfParts(parts, map)
  const byId = new Map(map.boxes.map((b) => [b.id, b]))
  const topOf = (b: MapBox) => (b.parent === null ? b : (byId.get(b.parent) ?? b))
  const joinedNow = new Set(map.arrows.map((a) => `${topOf(byId.get(a.from)!).id}\n${topOf(byId.get(a.to)!).id}`))
  const byKey = new Map(parts.map((p) => [p.key, p]))
  const proposals: Proposal[] = []
  let known = 0
  for (const part of parts) {
    const box = boxes.get(part.key) ?? null
    const uses = part.uses.flatMap((key) => {
      const to = boxes.get(key)
      if (box !== null && to !== undefined && (topOf(box) === topOf(to) || joinedNow.has(`${topOf(box).id}\n${topOf(to).id}`))) return []
      const name = to ? (to.component ?? to.name) : byKey.get(key)?.name
      if (name === undefined) return []
      return [{ key, name: to ? name : (componentNameOf(name) ?? name) }]
    })
    if (box === null || !box.isWritten) {
      proposals.push({ part, box, kind: part.kind, code: part.code, uses })
      continue
    }
    const code = box.code.length === 0 ? part.code : []
    const kind = box.level === 'part' && !box.isKindSaid && box.kind !== part.kind && part.kind !== 'piece' ? part.kind : null
    if (uses.length === 0 && code.length === 0 && kind === null) known++
    else proposals.push({ part, box, kind, code, uses })
  }
  return { proposals, known }
}

// ── where a block goes in the live document ─────────────────────────────────

type Doc = Parameters<BlockSuggestionPlace>[0]

const LANGUAGES: readonly SpecLanguage[] = ['en', 'de', 'fr']
const sections = (scope: 'overview' | 'service', at: number) => new Set(LANGUAGES.map((l) => designTemplateSections(scope, l)[at]!.toLowerCase()))
const SERVICES = sections('overview', 1)
const SECTIONS: Partial<Record<DesignMapKind, ReadonlySet<string>>> = { store: sections('overview', 2), outside: sections('overview', 3) }
const DEPENDS_ON = sections('service', 3)

/** The end of the first section that is called like this, else of the document. */
function endOf(doc: Doc, ...headings: Array<ReadonlySet<string> | undefined>): number {
  for (const names of headings) {
    if (names === undefined) continue
    let level = 0
    let end: number | null = null
    doc.forEach((node, offset) => {
      if (end !== null || node.type.name !== 'heading') return
      const depth = Number(node.attrs.level ?? 1)
      if (level === 0 && names.has(plainHeading(node.textContent).toLowerCase())) level = depth
      else if (level > 0 && depth <= level) end = offset
    })
    if (level > 0) return end ?? doc.content.size
  }
  return doc.content.size
}

/** The component blocks of the live document that are called like this, those that only wait to be there too. */
function blocksCalled(doc: Doc, keys: ReadonlySet<string>): Array<{ from: number; to: number; source: string; waits: boolean }> {
  const out: ReturnType<typeof blocksCalled> = []
  doc.forEach((node, offset) => {
    if (typeof node.attrs.info !== 'string' || designBlockKindOf(node.attrs.info) !== 'component') return
    const source = node.textContent
    const read = parseDesignBlock('component', source)
    // a block with somebody's suggestion inside may not read just now: its first line still says its name
    const names = read.ok && read.block.kind === 'component' ? [read.block.name, read.block.title ?? null] : [/^name:\s*(.+)$/m.exec(source)?.[1] ?? null]
    if (names.some((n) => n !== null && keys.has(nameKey(n)))) out.push({ from: offset, to: offset + node.nodeSize, source, waits: blockSuggestionOf(node) !== null })
  })
  return out
}

const fenced = (source: string) => `\`\`\`component\n${source}\n\`\`\``
const usesOf = (p: Proposal): ComponentUse[] => p.uses.map((u) => ({ on: u.name }))
/** The folders as the document's text names them: with the repository where it is not the document's own. */
const codeOf = (p: Proposal, repository: string | null): string[] => p.code.map((c) => (c.repository.toLowerCase() === repository?.toLowerCase() ? c.path || '.' : `${c.repository}//${c.path}`))

/** Where the suggestion of a proposal goes, and what it writes. `document`: the overview, or the part's own. */
export function placeOfProposal(p: Proposal, document: Pick<MapDocument, 'repository' | 'title'> & { isOwn: boolean }): BlockSuggestionPlace {
  const { part, box } = p
  const title = box?.name ?? part.name
  const name = box?.component ?? componentNameOf(title)
  const code = codeOf(p, document.repository)
  return (doc) => {
    if (name === null) return null
    const there = blocksCalled(doc, new Set([nameKey(name), nameKey(title)]))
    if (box?.component) {
      if (there.length !== 1 || there[0]!.waits) return null
      const source = addToComponentSource(there[0]!.source, { part: p.kind, code, dependsOn: usesOf(p) })
      return source === null ? null : { from: there[0]!.from, to: there[0]!.to, markdown: fenced(source) }
    }
    if (there.length > 0) return null
    const at = document.isOwn ? endOf(doc, DEPENDS_ON) : endOf(doc, SECTIONS[part.kind], SERVICES)
    const markdown = fenced(
      componentSource({
        name,
        title,
        part: p.kind,
        // the document itself says what it is for
        responsibility: document.isOwn ? null : (box?.line ?? part.line),
        code,
        dependsOn: usesOf(p),
      }),
    )
    return { from: at, to: at, markdown }
  }
}

// ── the request ─────────────────────────────────────────────────────────────

/** The parts of a commit of a repository, the newest last. */
const kept = new Map<string, FoundPart[]>()
const KEPT = 100

async function partsAt(env: FromCodeEnv, orgId: string, repo: ProjectRepository): Promise<FoundPart[]> {
  const ref = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const host = env.host(orgId, repo)
  const tree = await defaultBranchTree(env, host, ref, repo, { cachedHead: true })
  const key = `${repo.id} ${repo.fullName} ${tree.commitSha}`
  const known = kept.get(key)
  if (known) {
    kept.delete(key)
    kept.set(key, known)
    return known
  }
  const paths = new Set<string>()
  for (const [path, file] of tree.files) if (file.type === 'blob' && !file.link) paths.add(path)
  const { files } = await readFilesOnce({ host, ref, tree, paths: filesToRead(paths), maxBytes: FILE_BYTES, kept: async () => new Map<string, string>(), read: async (_, bytes) => textOfSource(bytes), keep: async () => {} })
  const parts = partsOfRepository(repo.fullName, { paths, texts: new Map(files.map((f) => [f.path, f.value])) })
  kept.set(key, parts)
  for (const old of kept.keys()) {
    if (kept.size <= KEPT) break
    kept.delete(old)
  }
  return parts
}

/** What became of the suggestions of earlier requests, by the key of their part. */
async function answersOf(tx: OrgTx, projectId: string): Promise<{ waiting: Set<string>; rejected: Map<string, string> }> {
  const rows = await tx.named('specs.design_map.earlier')<{ note: string; status: 'pending' | 'rejected'; text: string }>`
    select g.note, g.status, g.after_text as text from spec_suggestions g join spec_documents d on d.org_id = g.org_id and d.id = g.document_id
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.source_key = ${SOURCE_KEY} and g.status in ('pending', 'rejected') and g.note is not null and d.deleted_at is null
    order by g.created_at desc, g.id limit 2000`
  const waiting = new Set<string>()
  const rejected = new Map<string, string>()
  for (const r of rows) {
    const name = /^From the code: (.+?)\. Seen in /.exec(r.note)?.[1]
    if (name === undefined) continue
    if (r.status === 'pending') waiting.add(nameKey(name))
    else rejected.set(nameKey(name), `${rejected.get(nameKey(name)) ?? ''}\n${r.text}`)
  }
  return { waiting, rejected }
}

/** Without what somebody rejected: all of a new part, and of one that is there the arrows and folders of the rejected suggestion. */
function withoutRejected(p: Proposal, text: string): Proposal | null {
  if (p.box === null || !p.box.isWritten) return null
  const has = (word: string) => text.includes(word)
  const left = { ...p, kind: p.kind !== null && has(p.kind) ? null : p.kind, code: p.code.filter((c) => !has(c.path)), uses: p.uses.filter((u) => !has(u.name)) }
  return left.kind === null && left.code.length === 0 && left.uses.length === 0 ? null : left
}

const noteOf = (p: Proposal): string => {
  const files = p.part.seenIn.map((f) => f.slice(f.indexOf('//') + 2))
  const more = files.length > NOTE_FILES ? ` and ${files.length - NOTE_FILES} more` : ''
  return `${NOTE}${p.box?.name ?? p.part.name}. Seen in ${files.slice(0, NOTE_FILES).join(', ')}${more}`.slice(0, SUGGESTION_LIMITS.noteChars)
}

const TITLES: Record<SpecLanguage, string> = { en: 'System overview', de: 'Systemüberblick', fr: "Vue d'ensemble du système" }

/** The document that has the parts of the system: of several overviews the one that names the most, then the oldest. */
export function overviewOf(map: SystemMap): MapDocument | null {
  const parts = (d: MapDocument) => d.facts.parts.length + map.boxes.filter((b) => b.level === 'part' && b.blockIn === d.id).length
  const all = map.input.documents.filter((d) => d.scope === 'overview').map((d) => ({ d, parts: parts(d) }))
  return all.sort((a, b) => b.parts - a.parts || a.d.createdAt.getTime() - b.d.createdAt.getTime())[0]?.d ?? null
}

/** The overview, made when the project has none: by one request at a time, since the project is locked. */
async function requireOverview(env: FromCodeEnv, tx: OrgTx, actor: SuggestionActor & { userId: string }, projectId: string): Promise<{ id: string; name: string | null; title: string; isNew: boolean }> {
  try {
    await env.check(tx, { userId: actor.userId, source: 'person' }, 'spec.create', { projectId })
  } catch (err) {
    if (!(err instanceof SpecsForbidden || err instanceof SpecsNotFound)) throw err
    throw new ApiError('conflict', 'The project has no overview of its system yet, and the parts go there. Ask somebody who may create documents.', { details: { reason: 'no_overview' } })
  }
  await tx.named('specs.design_map.lock_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for update`
  const rows = await tx.named('specs.design_map.names')<{ id: string; name: string; title: string; isOverview: boolean }>`
    select id, name, title, (kind = 'system_design' and design_scope = 'overview' and deleted_at is null and retired_at is null and code_release_id is null) as "isOverview"
    from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and name is not null order by created_at, id`
  const there = rows.find((r) => r.isOverview)
  if (there) return { ...there, isNew: false }
  const names = new Set(rows.map((r) => r.name))
  const { language } = await projectWritingStandard(tx, projectId)
  // the person makes it, by this press: the suggestions in it are the agent's
  const by = { userId: actor.userId, source: 'person' as const, ...(actor.meta ? { meta: actor.meta } : {}) }
  const doc = await createProjectDoc(tx, env.specs, by, projectId, { kind: 'system_design', scope: 'overview', name: nextFreeSpecName('system-overview', (n) => names.has(n)), title: TITLES[language] })
  return { id: doc.id, name: doc.name, title: doc.title, isNew: true }
}

const documentJson = (d: Pick<MapDocument, 'id' | 'name' | 'title' | 'scope' | 'spec'>): DesignMapDocument => ({ id: d.id, title: d.title, scope: d.scope, name: d.name, spec: d.spec })

/** Suggests what the code of the project's repositories shows and the map does not have (see the file comment). */
export async function updateFromCode(env: FromCodeEnv, actor: SuggestionActor & { userId: string }, input: { orgId: string; projectId: string }, options: MapOptions): Promise<DesignMapFromCode> {
  const { orgId, projectId } = input
  const { userId } = actor
  const { repositories, map, earlier } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const connected = await projectRepositories(tx, projectId)
      return { repositories: connected.filter((r) => !r.forkOf), map: buildMap(await readMap(tx, projectId, options)), earlier: await answersOf(tx, projectId) }
    },
    { userId, name: 'specs.design_map.from_code' },
  )
  const out: DesignMapFromCode = { document: null, isDocumentNew: false, suggested: [], known: 0, waiting: 0, rejected: 0, read: 0, notRead: [], more: false }
  const read = await Promise.all(
    repositories.map(async (repo): Promise<FoundPart[]> => {
      const why = unreadable(env, orgId, repo)
      if (why) {
        out.notRead.push({ fullName: repo.fullName, ...hostIn(repo), error: why })
        return []
      }
      try {
        const parts = await partsAt(env, orgId, repo)
        out.read++
        return parts
      } catch (err) {
        const f = coverageErrorOf(err, env.now())
        env.logger.warn('A repository could not be read for the map of the system', { event: 'specs.design_map.repository_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
        out.notRead.push({ fullName: repo.fullName, ...hostIn(repo), error: f.error })
        return []
      }
    }),
  )
  out.notRead.sort((a, b) => (a.fullName < b.fullName ? -1 : 1))

  const { proposals, known } = proposalsOf(joined(read.flat()), map)
  out.known = known
  const open: Proposal[] = []
  for (const p of proposals) {
    const key = nameKey(p.box?.name ?? p.part.name)
    const text = earlier.rejected.get(key)
    if (earlier.waiting.has(key)) out.waiting++
    else {
      const left = text === undefined ? p : withoutRejected(p, text)
      if (left) open.push(left)
      else out.rejected++
    }
  }
  const overview = overviewOf(map)
  if (overview) out.document = documentJson(overview)
  if (open.length === 0) return logged(env, input, out)

  let to = overview && { id: overview.id, title: overview.title, repository: overview.repository }
  const mayChange = new Map<string, boolean>()
  const allowed = async (documentId: string): Promise<boolean> => {
    if (!mayChange.has(documentId)) {
      mayChange.set(
        documentId,
        await env.db.withOrg(
          orgId,
          (tx) =>
            env.check(tx, { userId, source: 'agent' }, 'document.suggest', { projectId, documentId }).then(
              () => true,
              (err) => {
                if (err instanceof SpecsForbidden || err instanceof SpecsNotFound) return false
                throw err
              },
            ),
          { userId, name: 'specs.design_map.may_suggest' },
        ),
      )
    }
    return mayChange.get(documentId)!
  }

  for (const p of open) {
    if (out.suggested.length === DESIGN_MAP_LIMITS.proposed) {
      out.more = true
      break
    }
    // the document its block is in, else its own, else the overview
    const documents = map.input.documents
    const own = p.box === null || !p.box.isWritten ? null : (documents.find((d) => d.id === (p.box!.blockIn ?? p.box!.own?.id)) ?? null)
    if (!own && !to) {
      const made = await env.db.withOrg(orgId, (tx) => requireOverview(env, tx, actor, projectId), { userId, name: 'specs.design_map.overview' })
      out.document = { id: made.id, title: made.title, scope: 'overview', name: made.name, spec: null }
      out.isDocumentNew = made.isNew
      to = { id: made.id, title: made.title, repository: repositories[0]?.fullName ?? null }
    }
    const document = own ?? to!
    if (!(await allowed(document.id))) continue
    let made: Awaited<ReturnType<typeof createBlockSuggestion>>
    try {
      made = await createBlockSuggestion(env.suggestions, actor, orgId, document.id, { note: noteOf(p), place: placeOfProposal(p, { repository: document.repository, title: document.title, isOwn: own !== null }) })
    } catch (err) {
      // what was suggested stays, and the rest is offered again: a document full of suggestions, a pause, one deleted just now
      if (!(err instanceof ApiError) || out.suggested.length === 0) throw err
      out.more = true
      break
    }
    if ('skipped' in made) {
      // somebody else's request wrote it in this moment, or the block is being changed
      out.waiting++
      continue
    }
    out.suggested.push(suggestedJson(p, made.row.id, document.id))
  }
  return logged(env, input, out)
}

function suggestedJson(p: Proposal, suggestionId: string, documentId: string): DesignMapSuggested {
  return {
    suggestionId,
    documentId,
    name: p.box?.name ?? p.part.name,
    kind: p.kind ?? p.box?.kind ?? p.part.kind,
    line: p.box?.line ?? p.part.line,
    isNew: p.box === null || !p.box.isWritten,
    arrows: p.uses.slice(0, 100).map((u) => ({ to: u.name.slice(0, 200), word: null })),
    seenIn: p.part.seenIn.slice(0, DESIGN_MAP_LIMITS.code),
  }
}

function logged(env: FromCodeEnv, { orgId, projectId }: { orgId: string; projectId: string }, out: DesignMapFromCode): DesignMapFromCode {
  env.logger.info('The parts of a system were looked up in its code', { event: 'specs.design_map.from_code', org_id: orgId, project_id: projectId, read: out.read, not_read: out.notRead.length, suggestions: out.suggested.length, known: out.known, waiting: out.waiting, rejected: out.rejected })
  return out
}
