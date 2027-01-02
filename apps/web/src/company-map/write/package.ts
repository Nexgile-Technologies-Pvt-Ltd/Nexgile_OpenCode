/**
 * The entry that somebody writes, and those that it names, as files of a package (CMP-4): the forms of Studio take the fields, the names to choose
 * from and the words about each field from there. It exists only in the page, for as long as somebody writes.
 */
import { edit } from '@nexgile/agent-spec/edit'
import { bytesOfDraft, valueOfFile, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, type Json, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import type { CompanyMapKind } from '@nexgile/platform-client'

type Content = Readonly<Record<string, unknown>>
const PARTS: Readonly<Record<CompanyMapKind, PartName>> = { object: 'objects', link: 'links', number: 'numbers', read: 'reads', rule: 'rules', action: 'actions', example: 'examples', thing: 'things', word: 'words', match: 'matches' }

/** Null: entries of this kind have no files of their own, such as the variant of a rule. */
export const partOfKind = (kind: string): PartName | null => (Object.hasOwn(PARTS, kind) ? PARTS[kind as CompanyMapKind] : null)

/** The kind of the entries in such files. Null: they are no entries of a map, such as the connections of a package. */
export const kindOfPart = (part: PartName): CompanyMapKind | null => (Object.keys(PARTS) as CompanyMapKind[]).find((kind) => PARTS[kind] === part) ?? null

/** An entry that has no name yet stands in a file of this one. */
const NEW = 'new-entry'
/** What an entry of the map does not say, and its file does. */
const AROUND = ['state', 'source', 'approved'] as const

/** The file in which an entry is read and written as text. */
export const fileOfText = (kind: CompanyMapKind): string => filePath(PARTS[kind], NEW)

export interface Draft { files: PackageFiles; file: string; part: PartName }

/** `others`: what the entries say that this one may name, by `kind/id`. */
export function draftOf(kind: CompanyMapKind, id: string | null, content: Content, others: ReadonlyMap<string, Content>): Draft | null {
  const part = partOfKind(kind)
  if (part === null) return null
  const file = filePath(part, id ?? NEW)
  const files = new Map([...others].flatMap(([name, said]) => {
    const [itsKind = '', itsId = ''] = name.split('/')
    const itsPart = partOfKind(itsKind)
    const path = itsPart && filePath(itsPart, itsId)
    return path && path !== file ? [[path, bytesOfDraft(path, { id: itsId, ...said })] as const] : []
  }))
  return { files: files.set(file, bytesOfDraft(file, { id: id ?? NEW, ...content })), file, part }
}

/** The entry with this value at this place. Null: it cannot stand there. */
export function withValue({ files, file }: Draft, path: StepPath, value: Json | undefined): Record<string, unknown> | null {
  const done = edit(files, { do: 'setField', file, path, ...(value !== undefined && { value }) })
  const next = done.ok ? valueOfFile(file, done.files.get(file)!) : null
  if (typeof next !== 'object' || next === null || Array.isArray(next)) return null
  const { id, ...said } = next as Record<string, unknown>
  for (const name of AROUND) delete said[name]
  return id === NEW ? said : { id, ...said }
}
