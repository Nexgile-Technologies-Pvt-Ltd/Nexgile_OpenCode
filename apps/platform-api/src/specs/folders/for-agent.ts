/**
 * DOC-7: the specification in folders, for an agent: the index as it reads it (`read_spec_index`, and the start of each answer of Ask
 * the agent), and what it proposes for it: a structure (`propose_structure`) and the folder of a new document (`propose_document`).
 *
 * - The agent names folders by their names from the top, as people do (`Shop / Checkout`). A folder that is there under that name, in any
 *   case, is the one it means; one that is not there is made when the person presses **Create**.
 * - What Create does with a structure is in agent-chat/structure.ts.
 */
import type { OrgTx } from '@nexgile/db'
import type { ContentsEntry } from '@nexgile/platform-client'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar'
import { arrangeContents, contentsKey, folderPath, sameFolderName, type ContentsFolder } from '@nexgile/spec-model/spec-contents'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { allSpecs, getSpecBySlug } from '../reads.ts'
import { liveSpecSlugWithTitle, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { arrangeProject, contentsTree, progressOf } from './service.ts'
import { readFolders, readItems, readProjectDocuments } from './store.ts'

export interface IndexFolder {
  id: string
  number: string
  /** Its names from the top. */
  path: string[]
  description: string | null
}

export interface IndexPart {
  /** Empty: in no folder. */
  number: string
  folder: string | null
  kind: 'spec' | 'product' | 'steering' | 'system_design'
  id: string
  slug?: string
  name?: string
  title: string
  finished?: boolean
  documents: Array<{ id: string; kind: string }>
}

export interface AgentIndex {
  folders: IndexFolder[]
  parts: IndexPart[]
  /** The rows in the order of the index: a folder, then what is in it. */
  rows: Array<{ folder: IndexFolder } | { part: IndexPart }>
}

/** The index as the person reads it. `partial`: somebody with a part of the project, whose numbers are not everybody's and who is not told what a folder is for. */
export async function agentIndex(tx: OrgTx, projectId: string, partial: boolean, within: string | null = null): Promise<AgentIndex | null> {
  const [tree, specs, documents, progress] = [await contentsTree(tx, projectId, partial), await allSpecs(tx, projectId), await readProjectDocuments(tx, projectId), await progressOf(tx, projectId)]
  const places = new Map(tree.places.map((p) => [contentsKey(p), p]))
  const at = (kind: 'spec' | 'document', id: string) => ({ folderId: places.get(contentsKey({ kind, id }))?.folderId ?? null, position: places.get(contentsKey({ kind, id }))?.position ?? null })
  const items = [
    ...specs.map((s) => ({ kind: 'spec' as const, id: s.spec.id, title: s.spec.title, ...at('spec', s.spec.id), part: { kind: 'spec' as const, slug: s.spec.slug, finished: progress.get(s.spec.id)?.finished ?? false, documents: s.documents.map((d) => ({ id: d.id, kind: d.kind })) } })),
    ...documents.map((d) => ({ kind: 'document' as const, id: d.id, title: d.title, ...at('document', d.id), part: { kind: d.kind, name: d.name, documents: [{ id: d.id, kind: d.kind }] } })),
  ]
  if (within !== null && !tree.folders.some((f) => f.id === within)) return null
  const isWithin = (folderId: string | null) => within === null || folderPath(tree.folders, folderId).some((f) => f.id === within)
  const folders: IndexFolder[] = []
  const parts: IndexPart[] = []
  const rows: AgentIndex['rows'] = []
  for (const row of arrangeContents(tree.folders, items)) {
    const number = partial ? '' : row.number
    if (row.folder) {
      if (!isWithin(row.folder.id)) continue
      const folder = { id: row.folder.id, number, path: folderPath(tree.folders, row.folder.id).map((f) => f.name), description: row.folder.description }
      folders.push(folder)
      rows.push({ folder })
    } else {
      const item = row.item!
      if (!isWithin(item.folderId)) continue
      const part: IndexPart = { number, folder: item.folderId, id: item.id, title: item.title, ...item.part }
      parts.push(part)
      rows.push({ part })
    }
  }
  return { folders, parts, rows }
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const KIND_WORDS: Record<IndexPart['kind'], string> = { spec: 'spec', product: 'product document', steering: 'steering document', system_design: 'system design' }

/** One line of the index: `2.1 Checkout/ (what belongs in it)`, `2.1.3 Guest checkout (spec guest-checkout)`. */
export function indexLine(row: AgentIndex['rows'][number]): string {
  if ('folder' in row) {
    const { folder } = row
    return `${'  '.repeat(folder.path.length - 1)}${folder.number ? `${folder.number} ` : ''}${flat(folder.path.at(-1)!)}/${folder.description ? ` (${flat(folder.description)})` : ''}`
  }
  const { part } = row
  const level = part.number === '' ? 0 : part.number.split('.').length - 1
  const what = part.kind === 'spec' ? `spec ${part.slug}${part.finished ? ', finished' : ''}` : `${KIND_WORDS[part.kind]} ${part.name}`
  return `${'  '.repeat(level)}${part.number ? `${part.number} ` : ''}${flat(part.title)} (${what})`
}

/** What the index may take of an answer's instructions. */
export const PROMPT_INDEX_CHARS = 12_000

/**
 * The index for the start of an answer, within `PROMPT_INDEX_CHARS`: every folder with its description and everything in it; when that
 * is too long, the folders without what is in them, and at last without their descriptions.
 */
export function indexForPrompt(index: AgentIndex, max = PROMPT_INDEX_CHARS): { folders: number; rows: string[]; left: number } {
  const folders = index.folders.length
  if (folders === 0) return { folders, rows: [], left: index.parts.length }
  const fits = (rows: readonly string[]) => rows.reduce((n, r) => n + r.length + 1, 0) <= max
  const all = index.rows.map(indexLine)
  if (fits(all)) return { folders, rows: all, left: 0 }
  const only = index.folders.map((folder) => indexLine({ folder }))
  if (fits(only)) return { folders, rows: only, left: index.parts.length }
  const rows: string[] = []
  let room = max
  for (const folder of index.folders) {
    const line = indexLine({ folder: { ...folder, description: null } })
    room -= line.length + 1
    if (room < 0) break
    rows.push(line)
  }
  return { folders, rows, left: index.parts.length }
}

// ---- what a proposal says about folders ----

const childNamed = <F extends ContentsFolder>(folders: readonly F[], parent: string | null, name: string): F | undefined => folders.find((f) => f.parentId === parent && sameFolderName(f.name, name))

/** The names of `path` as the folders that are there write them. */
export function knownPath(folders: readonly ContentsFolder[], path: readonly string[]): { names: string[]; there: number; folderId: string | null } {
  const names: string[] = []
  let parent: string | null = null
  let there = 0
  for (const [i, name] of path.entries()) {
    const found: ContentsFolder | undefined = there === i ? childNamed(folders, parent, name) : undefined
    names.push(found?.name ?? name)
    if (!found) continue
    there++
    parent = found.id
  }
  return { names, there, folderId: there === path.length ? parent : null }
}

/** The folders of `path` in the project, without holding anything. */
export const pathInProject = async (tx: OrgTx, projectId: string, path: readonly string[]) => knownPath(await readFolders(tx, projectId), path)

/** Puts something the caller has just made into the folder of `path`, last in it, and makes the folders that are not there. */
export async function placeAtPath(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, path: readonly string[], entry: ContentsEntry & { kind: 'spec' | 'document' }): Promise<void> {
  const folders = path.map((name, i) => ({ parent: i === 0 ? null : i - 1, name, entries: i === path.length - 1 ? [entry] : [], specs: [] }))
  await arrangeProject(tx, ctx, actor, projectId, { to: null, folders }, () => Promise.reject(new Error('no specs here')))
}

/** The live spec that a new one titled `title` would be: of the same address, or, for a title without Latin letters, of the same title. */
export async function specNamed(tx: OrgTx, projectId: string, title: string): Promise<{ id: string; slug: string } | null> {
  const latin = slugifySpecName(title)
  const slug = SPEC_NAME_REGEX.test(latin) ? latin : await liveSpecSlugWithTitle(tx, projectId, title)
  const spec = slug ? await getSpecBySlug(tx, projectId, slug) : null
  return spec ? { id: spec.id, slug: spec.slug } : null
}

/** The folders named by their paths as a tree in order, parents first; the same path twice is one folder. */
export function structureTree<T extends { path: readonly string[] }>(given: readonly T[]): Array<{ path: string[]; parent: number | null; given: T[] }> {
  const out: Array<{ path: string[]; parent: number | null; given: T[] }> = []
  const find = (path: readonly string[]) => out.findIndex((f) => f.path.length === path.length && f.path.every((name, i) => sameFolderName(name, path[i]!)))
  for (const folder of given) {
    let parent: number | null = null
    for (let depth = 1; depth <= folder.path.length; depth++) {
      const path = folder.path.slice(0, depth)
      let at = find(path)
      if (at < 0) at = out.push({ path: [...path], parent, given: [] }) - 1
      if (depth === folder.path.length) out[at]!.given.push(folder)
      parent = at
    }
  }
  return out
}
