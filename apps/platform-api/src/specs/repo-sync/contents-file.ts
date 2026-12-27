/**
 * DOC-7: the folders of the specification in a repository, beside the spec folders. An export of a project with folders, and its
 * download, write two files under the specs root:
 *
 * - `contents.md`, the index for people: every folder with its number and its line, and in it the specs and documents, each a link;
 * - `contents.json`, the same for programs: the folders with what each holds, a spec by its folder's name and a document by its path.
 *
 * The spec folders stay where they are (`<specs root>/<slug>/`): a branch, a link or a tool that reads them is not disturbed when somebody
 * moves a spec to another folder of the specification.
 *
 * Both are written from the project, which is where the folders are changed: the next export writes them again. An import reads
 * `contents.json` and **adds**: it makes the folders the project does not have and puts in them what is in no folder here. What has its
 * place here keeps it, so that nobody's order is undone by a file. What the file names and the project does not have is passed over.
 *
 * A project without folders writes neither. In `contents.md` a spec or document that this export does not take, and that is not in the
 * repository yet, is named without a link.
 */
import { posix } from 'node:path'
import { arrangeContents, sameFolderName, MAX_SPEC_FOLDERS_PER_PROJECT, SPEC_FOLDER_DESCRIPTION_MAX_CHARS, SPEC_FOLDER_MAX_DEPTH, SPEC_FOLDER_NAME_MAX_CHARS, type ContentsRow } from '@nexgile/spec-model/spec-contents'
import { z } from 'zod'
import type { PlaceFolder } from '../folders/service.ts'
import type { FolderRow, ItemRow } from '../folders/store.ts'
import { INDEX_FILE } from './paths.ts'

/** A thousand specs and documents in 300 folders are a tenth of it. */
export const CONTENTS_FILE_MAX_BYTES = 2 * 1024 * 1024

/** The line that says the export wrote `contents.md`: a file without it is the team's own. */
export const INDEX_MARKER = "<!-- Written by Nexgile Specs from the folders of the specification. Change them in Specs: the next export writes this file again. -->"

/** What the files are made of. */
export interface ContentsInput {
  folders: readonly FolderRow[]
  items: readonly ItemRow[]
}

/** Where a spec or document of the contents is in the repository. */
export interface ContentsPaths {
  /** The name of a spec's folder, by its id. */
  slugs: ReadonlyMap<string, string>
  /** A spec's documents in the order they are read, by the spec's id: what each is called, and its path. */
  specFiles: ReadonlyMap<string, ReadonlyArray<{ title: string; path: string }>>
  /** The path of a project document, by its id. */
  documents: ReadonlyMap<string, string>
}

type JsonEntry = { spec: string } | { document: string } | JsonFolder
interface JsonFolder {
  folder: string
  about?: string | undefined
  contains: JsonEntry[]
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
/** Words of people as plain Markdown text in a line. */
const plain = (text: string) => oneLine(text).replace(/[\\`*_{}[\]<>#|~]/g, '\\$&')
const linkTo = (from: string, path: string) => posix.relative(from, path).split('/').map(encodeURIComponent).join('/')

/** The two files; null for a project without folders. */
export function contentsFiles(specsRoot: string, contents: ContentsInput | null, paths: ContentsPaths): { json: string; index: string } | null {
  if (!contents || contents.folders.length === 0) return null
  const rows = arrangeContents(contents.folders, contents.items.filter((i) => i.live))
  return { json: contentsJson(rows, paths), index: contentsIndex(specsRoot, rows, paths) }
}

function contentsJson(rows: ReadonlyArray<ContentsRow<FolderRow, ItemRow>>, paths: ContentsPaths): string {
  const top: JsonEntry[] = []
  const open = new Map<string | null, JsonEntry[]>([[null, top]])
  for (const row of rows) {
    const into = open.get(row.parentId)!
    if (row.folder) {
      const own: JsonFolder = { folder: row.folder.name, ...(row.folder.description ? { about: row.folder.description } : {}), contains: [] }
      into.push(own)
      open.set(row.folder.id, own.contains)
    } else if (row.parentId !== null) {
      const { kind, id } = row.item!
      const name = kind === 'spec' ? paths.slugs.get(id) : paths.documents.get(id)
      if (name !== undefined) into.push(kind === 'spec' ? { spec: name } : { document: name })
    }
  }
  return `${JSON.stringify({ about: 'The folders of the specification, written by Nexgile Specs. Change them in Specs: the next export writes this file again.', version: 1, contains: top }, null, 2)}\n`
}

function contentsIndex(specsRoot: string, rows: ReadonlyArray<ContentsRow<FolderRow, ItemRow>>, paths: ContentsPaths): string {
  const lines = [INDEX_MARKER, '', '# Index of the specification', '']
  let loose = false
  for (const row of rows) {
    const indent = '  '.repeat(row.level - 1)
    if (row.folder) {
      lines.push(`${indent}- **${row.number} ${plain(row.folder.name)}**${row.folder.description ? `: ${plain(row.folder.description)}` : ''}`)
      continue
    }
    if (row.number === '' && !loose) {
      loose = true
      lines.push('', '## Not in a folder', '')
    }
    const item = row.item!
    const title = plain(`${row.number} ${item.title}`)
    if (item.kind === 'document') {
      const path = paths.documents.get(item.id)
      lines.push(`${indent}- ${path === undefined ? title : `[${title}](${linkTo(specsRoot, path)})`}`)
      continue
    }
    const [first, ...others] = paths.specFiles.get(item.id) ?? []
    lines.push(`${indent}- ${first ? `[${title}](${linkTo(specsRoot, first.path)})` : title}${others.length > 0 ? ` (${others.map((d) => `[${plain(d.title)}](${linkTo(specsRoot, d.path)})`).join(', ')})` : ''}`)
  }
  return `${lines.join('\n')}\n`
}

/** Whether a repository's `contents.md` is the export's own (its marker, whatever line ends Git gave it). */
export const isExportedIndex = (markdown: string): boolean => markdown.split(/\r?\n/).some((l) => l.trim() === INDEX_MARKER)

/** Whether the file at `path` of a repository is one that an export wrote. */
export const isExportedContents = (path: string, text: string): boolean => (path.endsWith(`/${INDEX_FILE}`) ? isExportedIndex(text) : parseContentsFile(text) !== null)

// ── reading `contents.json` ─────────────────────────────────────────────────

const Name = z.string().trim().min(1).max(SPEC_FOLDER_NAME_MAX_CHARS).refine((name) => !/[\p{Cc}]/u.test(name))
const FileEntry: z.ZodType<JsonEntry> = z.lazy(() =>
  z.union([
    z.object({ folder: Name, about: z.string().trim().max(SPEC_FOLDER_DESCRIPTION_MAX_CHARS).optional(), contains: z.array(FileEntry) }),
    z.object({ spec: z.string().min(1).max(64) }),
    z.object({ document: z.string().min(1).max(400) }),
  ]),
)
const File = z.object({ version: z.literal(1), contains: z.array(FileEntry) })

/** A folder of the file with what it holds, in order. */
export interface FileFolder {
  name: string
  description: string | null
  contains: FileContains[]
}
export type FileContains = { folder: FileFolder } | { spec: string } | { document: string }

/** The folders of a `contents.json`; null for text that is not one, or that has more or deeper folders than a project can have. */
export function parseContentsFile(text: string | null | undefined): FileFolder[] | null {
  if (!text) return null
  let read: z.infer<typeof File>
  try {
    const value = JSON.parse(text) as unknown
    if (depthOf(value) > 2 * SPEC_FOLDER_MAX_DEPTH + 4) return null
    const parsed = File.safeParse(value)
    if (!parsed.success) return null
    read = parsed.data
  } catch {
    return null
  }
  let folders = 0
  let deepest = 0
  const folderOf = (entry: JsonFolder, level: number): FileFolder => {
    folders += 1
    deepest = Math.max(deepest, level)
    return { name: entry.folder, description: entry.about || null, contains: entry.contains.map((e) => ('folder' in e ? { folder: folderOf(e, level + 1) } : e)) }
  }
  const top = read.contains.flatMap((entry) => ('folder' in entry ? [folderOf(entry, 1)] : []))
  return folders > MAX_SPEC_FOLDERS_PER_PROJECT || deepest > SPEC_FOLDER_MAX_DEPTH ? null : top
}

/** How deep a value of JSON goes, without calling itself: a file that is a thousand brackets is refused, not read. */
function depthOf(value: unknown): number {
  let level: unknown[] = [value]
  let depth = 0
  while (level.length > 0 && depth < 100) {
    level = level.flatMap((v) => (v !== null && typeof v === 'object' ? Object.values(v) : []))
    depth += 1
  }
  return depth
}

// ── what an import does with it ─────────────────────────────────────────────

/** Finds what an entry of the file is here: its id, `new` for one that the same import makes, null for one that is not here. */
export type FindEntry = (entry: { spec: string } | { document: string }) => string | 'new' | null

/** How many folders an import of `file` would make, and how many specs and documents it would put into one. */
export function placesOf(file: readonly FileFolder[], here: ContentsInput, find: FindEntry): { folders: number; entries: number } {
  const ids = new Set(here.folders.map((f) => f.id))
  const loose = new Set(here.items.filter((i) => i.live && (i.folderId === null || !ids.has(i.folderId))).map((i) => i.id))
  let folders = 0
  let entries = 0
  const walk = (folder: FileFolder, parent: string | null | undefined): void => {
    const there = parent === undefined ? undefined : here.folders.find((f) => f.parentId === parent && sameFolderName(f.name, folder.name))
    if (!there) folders += 1
    for (const entry of folder.contains) {
      if ('folder' in entry) walk(entry.folder, there?.id)
      else {
        const id = find(entry)
        // named twice, it goes to the first place
        if (id === 'new' || (id !== null && loose.delete(id))) entries += 1
      }
    }
  }
  for (const folder of file) walk(folder, null)
  return { folders, entries }
}

/** The folders of `file` with the specs and documents that are here, for `placeImported` (folders/service.ts). */
export function foldersToPlace(file: readonly FileFolder[], find: (entry: { spec: string } | { document: string }) => string | null): PlaceFolder[] {
  return file.map(({ name, description, contains }) => ({
    name,
    description,
    contains: contains.flatMap((entry): PlaceFolder['contains'] => {
      if ('folder' in entry) return [{ folder: foldersToPlace([entry.folder], find)[0]! }]
      const id = find(entry)
      return id === null ? [] : [{ entry: { kind: 'spec' in entry ? 'spec' : 'document', id } }]
    }),
  }))
}
