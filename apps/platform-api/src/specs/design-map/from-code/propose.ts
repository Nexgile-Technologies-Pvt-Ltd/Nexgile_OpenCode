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
 * - **With `specs.full_depth`** (DGN-1) a part has the name that people use, with the one of its files as the block's own name, an arrow says what goes
 *   over it, and an arrow may lead into another repository. A repository that the person may not open is not read, and the answer says how many
 *   there are. A long run draws the same map by itself (recovery/draw-map.ts).
 *
 * The suggestions are the `agent` source's, made for the person who pressed, though no model is asked. What reads the hosts is in read-parts.ts.
 * Logs: `specs.design_map.from_code` with counts, `specs.design_map.repository_failed`; never a path or a name.
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_MAP_LIMITS, SUGGESTION_LIMITS, type DesignMapDocument, type DesignMapFromCode, type DesignMapKind, type DesignMapSuggested } from '@nexgile/platform-client'
import { addToComponentSource, componentNameOf, componentSource, type ComponentUse } from '@nexgile/spec-model/component-text'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { nextFreeSpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../../http/errors.ts'
import { SpecsForbidden, SpecsNotFound, type SpecsCheck } from '../../authz.ts'
import type { ProjectRepository } from '../../design-docs/code-rules.ts'
import { hostIn, projectRepositories, type CoverageEnv } from '../../design-docs/coverage.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import type { SpecsContext } from '../../store.ts'
import { createBlockSuggestion, type BlockSuggestionPlace, type SuggestionActor, type SuggestionsEnv } from '../../suggestions.ts'
import { projectWritingStandard } from '../../templates.ts'
import { blocksCalled, DEPENDS_ON, endOf, fenced, SECTIONS, SERVICES } from '../block-place.ts'
import { buildMap, nameKey, type MapBox, type MapDocument, type SystemMap } from '../build.ts'
import { readMap, type MapOptions } from '../read.ts'
import type { FoundPart } from './find.ts'
import { technicalNameOf } from './names.ts'
import { readParts, type PartsRead } from './read-parts.ts'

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
/** Whether a place as a block has it (`placeText`) is one that this part was concluded from, on whatever line it is by now. */
const isConcludedFrom = (part: Pick<FoundPart, 'concludedFrom'>, at: string): boolean => {
  const file = at.replace(/:\d+$/, '')
  return (part.concludedFrom ?? []).some((c) => file === c.path || file.toLowerCase() === `${c.repository}//${c.path}`.toLowerCase())
}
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
  // one that got its place on the map under the name of its files
  for (const p of parts) take(p, byName.get(nameKey(technicalNameOf(p) ?? p.key)))
  // what an agent concludes from one place is the same thing, whatever it calls it this time
  pair((p, b) => p.concludedFrom !== undefined && b.block?.kind === 'component' && b.kind === p.kind && (b.block.concludedFrom ?? []).some((at) => isConcludedFrom(p, at)))

  pair((p, b) => b.home.some((at) => p.code.some((c) => c.path !== '' && placeKey(c) === placeKey(at))))
  // a service's document links files: the part whose folder is the closest around all of them
  const folders = parts.flatMap((p) => p.code.map((c) => ({ p, c })))
  const around = (b: MapBox): FoundPart | null => {
    const at = b.home.map((place) => folders.filter(({ c }) => isAround(c, place)).sort((x, y) => y.c.path.length - x.c.path.length)[0]?.p ?? null)
    return at.length > 0 && at.every((p) => p !== null && p === at[0]) ? at[0]! : null
  }
  pair((p, b) => b.level === 'part' && !isOutsideWhatRuns(b.kind) && around(b) === p)
  pair((p, b) => isOutsideWhatRuns(p.kind) === isOutsideWhatRuns(b.kind) && (p.kind === 'piece') === (b.level === 'piece') && namesOf(b).some((n) => looseKey(n) === looseKey(p.name)))
  // "Orders database (PostgreSQL)", the only one of its kind
  pair((p, b) => isOutsideWhatRuns(p.kind) && b.kind === p.kind && nameKey(`${b.name} ${b.line ?? ''}`).includes(nameKey(p.product ?? p.name)))
  return out
}

export interface Proposal {
  part: FoundPart
  /** The box it is about; null for a new one. */
  box: MapBox | null
  /** The kind to write; null where one is written, or where the map says the same. */
  kind: DesignMapKind | null
  /** What it is for, in the words of the code; null where the map says something of it, or its document has the word. */
  line: string | null
  code: Array<{ repository: string; path: string }>
  uses: Array<{ key: string; name: string; word: string | null }>
}

/** The name of the block of a part that the map does not have. */
const blockNameOf = (p: FoundPart): string | null => componentNameOf(technicalNameOf(p) ?? p.name)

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
      const word = part.words?.find((w) => w.key === key)?.word ?? null
      if (to) return [{ key, name: to.component ?? to.name, word }]
      const other = byKey.get(key)
      return other ? [{ key, name: blockNameOf(other) ?? other.name, word }] : []
    })
    if (box === null || !box.isWritten) {
      proposals.push({ part, box, kind: part.kind, line: box?.line ?? part.line, code: part.code, uses })
      continue
    }
    const code = box.code.length === 0 ? part.code : []
    const kind = box.level === 'part' && !box.isKindSaid && box.kind !== part.kind && part.kind !== 'piece' ? part.kind : null
    // a page of its own says what it is for in its first sentence, which people write
    const line = box.line === null && box.own === null && box.blockKind === 'component' ? part.line : null
    if (uses.length === 0 && code.length === 0 && kind === null && line === null) known++
    else proposals.push({ part, box, kind, line, code, uses })
  }
  return { proposals, known }
}

// ── what a proposal writes ─────────────────────────────────────────────────

const usesOf = (p: Proposal): ComponentUse[] => p.uses.map((u) => ({ on: u.name, word: u.word }))
/** A place as the document's text names it: with the repository where it is not the document's own. */
export const placeText = (c: { repository: string; path: string; line?: number | null }, repository: string | null): string =>
  `${c.repository.toLowerCase() === repository?.toLowerCase() ? c.path || '.' : `${c.repository}//${c.path}`}${c.line ? `:${c.line}` : ''}`
const codeOf = (p: Proposal, repository: string | null): string[] => p.code.map((c) => placeText(c, repository))

/** The block of a part that has none. `isOwn`: in the part's own document. Null: nothing of its name is left for a block's. */
export function newBlockOf(p: Proposal, document: { repository: string | null; isOwn: boolean }): string | null {
  const { part, box } = p
  const title = box?.name ?? part.name
  const name = box ? (box.component ?? componentNameOf(title)) : blockNameOf(part)
  if (name === null) return null
  return fenced(
    componentSource({
      name,
      title,
      part: p.kind,
      // the document itself says what it is for
      responsibility: document.isOwn ? null : p.line,
      code: codeOf(p, document.repository),
      dependsOn: usesOf(p),
      concludedFrom: (part.concludedFrom ?? []).map((c) => placeText(c, document.repository)),
    }),
  )
}

/** Where the suggestion of a proposal goes, and what it writes. `document`: the overview, or the part's own. */
export function placeOfProposal(p: Proposal, document: Pick<MapDocument, 'repository' | 'title'> & { isOwn: boolean }): BlockSuggestionPlace {
  const { part, box } = p
  const title = box?.name ?? part.name
  const name = box ? (box.component ?? componentNameOf(title)) : blockNameOf(part)
  return (doc) => {
    if (name === null) return null
    const there = blocksCalled(doc, new Set([nameKey(name), nameKey(title)]))
    if (box?.component) {
      if (there.length !== 1 || there[0]!.waits) return null
      const source = addToComponentSource(there[0]!.source, { part: p.kind, responsibility: p.line, code: codeOf(p, document.repository), dependsOn: usesOf(p) })
      return source === null ? null : { from: there[0]!.from, to: there[0]!.to, markdown: fenced(source) }
    }
    if (there.length > 0) return null
    const at = document.isOwn ? endOf(doc, DEPENDS_ON) : endOf(doc, SECTIONS[part.kind], SERVICES)
    return { from: at, to: at, markdown: newBlockOf(p, document)! }
  }
}

// ── the request ─────────────────────────────────────────────────────────────

/** What became of the suggestions of earlier requests, by the key of their part. */
export interface EarlierAnswers {
  waiting: ReadonlySet<string>
  /** The texts that were rejected. */
  rejected: ReadonlyMap<string, string>
  /** The blocks of both that an agent concluded. */
  concluded: ReadonlyArray<{ status: 'pending' | 'rejected'; text: string }>
  /** What the rejected ones were about, as they called it. */
  rejectedNames: readonly string[]
}
export async function answersOf(tx: OrgTx, projectId: string): Promise<EarlierAnswers> {
  const rows = await tx.named('specs.design_map.earlier')<{ note: string; status: 'pending' | 'rejected'; text: string }>`
    select g.note, g.status, g.after_text as text from spec_suggestions g join spec_documents d on d.org_id = g.org_id and d.id = g.document_id
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.source_key = ${SOURCE_KEY} and g.status in ('pending', 'rejected') and g.note is not null and d.deleted_at is null
    order by g.created_at desc, g.id limit 2000`
  const waiting = new Set<string>()
  const rejected = new Map<string, string>()
  const rejectedNames = new Set<string>()
  for (const r of rows) {
    const name = /^From the code: (.+?)\. Seen in /.exec(r.note)?.[1]
    if (name === undefined) continue
    if (r.status === 'pending') waiting.add(nameKey(name))
    else {
      rejected.set(nameKey(name), `${rejected.get(nameKey(name)) ?? ''}\n${r.text}`)
      rejectedNames.add(name)
    }
  }
  return { waiting, rejected, concluded: rows.filter((r) => r.text.includes('concluded_from:')).map(({ status, text }) => ({ status, text })), rejectedNames: [...rejectedNames] }
}

/** Without what somebody rejected: all of a new part, and of one that is there the arrows and folders of the rejected suggestion. */
function withoutRejected(p: Proposal, text: string): Proposal | null {
  if (p.box === null || !p.box.isWritten) return null
  const has = (word: string) => text.includes(word)
  const all = nameKey(text)
  const left = { ...p, kind: p.kind !== null && has(p.kind) ? null : p.kind, line: p.line !== null && has(p.line) ? null : p.line, code: p.code.filter((c) => !has(c.path)), uses: p.uses.filter((u) => !has(u.name) && !all.includes(nameKey(u.name))) }
  return left.kind === null && left.line === null && left.code.length === 0 && left.uses.length === 0 ? null : left
}

const noteOf = (p: Proposal): string => {
  const files = p.part.seenIn.map((f) => f.slice(f.indexOf('//') + 2))
  const more = files.length > NOTE_FILES ? ` and ${files.length - NOTE_FILES} more` : ''
  return `${NOTE}${p.box?.name ?? p.part.name}. Seen in ${files.slice(0, NOTE_FILES).join(', ')}${more}`.slice(0, SUGGESTION_LIMITS.noteChars)
}

/** What is to be suggested, without what waits for an answer or was rejected before: also under the name that its files have. */
export function openOf(proposals: readonly Proposal[], earlier: EarlierAnswers): { open: Proposal[]; waiting: number; rejected: number } {
  const out: { open: Proposal[]; waiting: number; rejected: number } = { open: [], waiting: 0, rejected: 0 }
  /** What became of a part that was concluded from the same file, under whatever name. */
  const answerTo = (p: Proposal) => {
    const files = (p.part.concludedFrom ?? []).map((c) => c.path)
    if (p.box !== null || files.length === 0) return null
    return earlier.concluded.find(({ text }) => text.includes(`kind: ${p.part.kind}`) && files.some((path) => text.slice(text.indexOf('concluded_from:')).includes(path)))?.status ?? null
  }
  for (const p of proposals) {
    const known = answerTo(p)
    if (known !== null) {
      if (known === 'pending') out.waiting++
      else out.rejected++
      continue
    }
    const technical = technicalNameOf(p.part)
    const keys = [...new Set([p.box?.name ?? p.part.name, ...(technical === null ? [] : [technical])].map(nameKey))]
    if (keys.some((key) => earlier.waiting.has(key))) {
      out.waiting++
      continue
    }
    const texts = keys.flatMap((key) => earlier.rejected.get(key) ?? [])
    const left = texts.length === 0 ? p : withoutRejected(p, texts.join('\n'))
    if (left) out.open.push(left)
    else out.rejected++
  }
  return out
}

export const OVERVIEW_TITLES: Record<SpecLanguage, string> = { en: 'System overview', de: 'Systemüberblick', fr: "Vue d'ensemble du système" }

/** The document that has the parts of the system: of several overviews the one that names the most, then the oldest. */
export function overviewOf(map: SystemMap): MapDocument | null {
  const parts = (d: MapDocument) => d.facts.parts.length + map.boxes.filter((b) => b.level === 'part' && b.blockIn === d.id).length
  const all = map.input.documents.filter((d) => d.scope === 'overview').map((d) => ({ d, parts: parts(d) }))
  return all.sort((a, b) => b.parts - a.parts || a.d.createdAt.getTime() - b.d.createdAt.getTime())[0]?.d ?? null
}

/**
 * The overview, made when the project has none: by one request at a time, since the project is locked. `written` (DGN-1): a long run that a person
 * started makes it, with a text of its own.
 */
export async function requireOverview(env: Pick<FromCodeEnv, 'check' | 'specs'>, tx: OrgTx, actor: SuggestionActor & { userId: string }, projectId: string, written?: (start: string) => string): Promise<{ id: string; name: string | null; title: string; isNew: boolean }> {
  try {
    await env.check(tx, { userId: actor.userId, source: 'person' }, 'spec.create', { projectId })
  } catch (err) {
    if (!(err instanceof SpecsForbidden || err instanceof SpecsNotFound)) throw err
    throw new ApiError('conflict', 'The project has no overview of its system yet, and the parts go there. Ask somebody who may create documents.', { details: { reason: 'no_overview' } })
  }
  await tx.named('specs.design_map.lock_project')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  const rows = await tx.named('specs.design_map.names')<{ id: string; name: string; title: string; isOverview: boolean }>`
    select id, name, title, (kind = 'system_design' and design_scope = 'overview' and deleted_at is null and retired_at is null and code_release_id is null) as "isOverview"
    from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and name is not null order by created_at, id`
  const there = rows.find((r) => r.isOverview)
  if (there) return { ...there, isNew: false }
  const names = new Set(rows.map((r) => r.name))
  const { language } = await projectWritingStandard(tx, projectId)
  // the person makes it, by this press: the suggestions in it are the agent's
  const by = written ? actor : { userId: actor.userId, source: 'person' as const, ...(actor.meta ? { meta: actor.meta } : {}) }
  const doc = await createProjectDoc(tx, env.specs, by, projectId, { kind: 'system_design', scope: 'overview', name: nextFreeSpecName('system-overview', (n) => names.has(n)), title: OVERVIEW_TITLES[language], ...(written ? { compose: written } : {}) })
  // its blocks are in the registry with it, not at the next look
  if (written) await rebuildDocumentLinks(tx, doc.id)
  return { id: doc.id, name: doc.name, title: doc.title, isNew: true }
}

export const documentJson = (d: Pick<MapDocument, 'id' | 'name' | 'title' | 'scope' | 'spec'>): DesignMapDocument => ({ id: d.id, title: d.title, scope: d.scope, name: d.name, spec: d.spec })

export interface MapNow {
  /** Without the forks of others. */
  repositories: ProjectRepository[]
  map: SystemMap
  earlier: EarlierAnswers
}
export const readNow = (env: Pick<FromCodeEnv, 'db'>, { orgId, projectId }: { orgId: string; projectId: string }, userId: string, options: MapOptions): Promise<MapNow> =>
  env.db.withOrg(
    orgId,
    async (tx) => {
      const connected = await projectRepositories(tx, projectId)
      return { repositories: connected.filter((r) => !r.forkOf), map: buildMap(await readMap(tx, projectId, options)), earlier: await answersOf(tx, projectId) }
    },
    { userId, name: 'specs.design_map.from_code' },
  )

/** `deep`: with `specs.full_depth`; `readable`: the repositories (ids in small letters) that the person may open, null where nobody asks. */
export interface FromCodeOptions extends MapOptions {
  deep: { readable: ReadonlySet<string> | null } | null
}

export interface SystemNow extends PartsRead, MapNow {
  /** Those that the person may open, and how many more there are. */
  mayOpen: ProjectRepository[]
  hidden: number
}

/** The parts that the code of a project shows to this person, and the map as its documents have it now: what the button and a long run (recovery/draw-map.ts) begin with. */
export async function readSystem(env: Pick<FromCodeEnv, 'db'> & CoverageEnv, input: { orgId: string; projectId: string }, userId: string, { deep, ...options }: FromCodeOptions): Promise<SystemNow> {
  const now = await readNow(env, input, userId, options)
  const mayOpen = now.repositories.filter((r) => !deep?.readable || deep.readable.has(r.gitRepositoryId.toLowerCase()))
  return { ...now, ...(await readParts(env, input.orgId, mayOpen, { deep: deep !== null })), mayOpen, hidden: now.repositories.length - mayOpen.length }
}

/** Suggests what the code of the project's repositories shows and the map does not have (see the file comment). */
export async function updateFromCode(env: FromCodeEnv, actor: SuggestionActor & { userId: string }, input: { orgId: string; projectId: string }, options: FromCodeOptions): Promise<DesignMapFromCode> {
  const now = await readSystem(env, input, actor.userId, options)
  const { parts, read, notRead, broken, mayOpen } = now
  const { proposals, known } = proposalsOf(parts, now.map)
  const { open, waiting, rejected } = openOf(proposals, now.earlier)
  const out: DesignMapFromCode = {
    ...(await suggestParts(env, actor, input, { open, map: now.map, repository: mayOpen[0]?.fullName ?? null, most: DESIGN_MAP_LIMITS.proposed })),
    known,
    rejected,
    read,
    notRead: notRead.map(({ repository, error }) => ({ fullName: repository.fullName, ...hostIn(repository), error })),
    ...(options.deep ? { broken: broken.slice(0, DESIGN_MAP_LIMITS.broken), hidden: now.hidden } : {}),
  }
  out.waiting += waiting
  env.logger.info('The parts of a system were looked up in its code', { event: 'specs.design_map.from_code', org_id: input.orgId, project_id: input.projectId, read: out.read, not_read: out.notRead.length, suggestions: out.suggested.length, known: out.known, waiting: out.waiting, rejected: out.rejected })
  return out
}

/** Writes a suggestion for each of these, at most `most`. `repository`: where the paths of an overview that is made now are. `waiting`: what somebody else suggested meanwhile. */
export async function suggestParts(
  env: FromCodeEnv,
  actor: SuggestionActor & { userId: string },
  { orgId, projectId }: { orgId: string; projectId: string },
  { open, map, repository, most }: { open: readonly Proposal[]; map: SystemMap; repository: string | null; most: number },
): Promise<Pick<DesignMapFromCode, 'document' | 'isDocumentNew' | 'suggested' | 'waiting' | 'more'>> {
  const { userId } = actor
  const overview = overviewOf(map)
  const out: Awaited<ReturnType<typeof suggestParts>> = { document: overview && documentJson(overview), isDocumentNew: false, suggested: [], waiting: 0, more: false }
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
    if (out.suggested.length === most) {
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
      to = { id: made.id, title: made.title, repository }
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
  return out
}

function suggestedJson(p: Proposal, suggestionId: string, documentId: string): DesignMapSuggested {
  return {
    suggestionId,
    documentId,
    name: p.box?.name ?? p.part.name,
    kind: p.kind ?? p.box?.kind ?? p.part.kind,
    line: p.box?.line ?? p.part.line,
    isNew: p.box === null || !p.box.isWritten,
    arrows: p.uses.slice(0, 100).map((u) => ({ to: u.name.slice(0, 200), word: u.word })),
    seenIn: p.part.seenIn.slice(0, DESIGN_MAP_LIMITS.code),
  }
}
