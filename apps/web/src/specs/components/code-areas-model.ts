/**
 * RPO-6: what **Folders to index first** (`CodeAreas.tsx`) works out: the changed list, the sentence of the index, whether
 * a repository needs a list at all, and why a save was refused.
 */
import { CODE_AREA_LIMITS, CODE_RULE_LIMITS, type CodeArea, type CodeAreas, type ProposedCodeArea } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { HOST_ACCESS_REASONS } from '../../shell/git-host-name'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { FOLDERS_ERROR_KEYS } from './CodeFolders'

export interface AreaText {
  key: string
  values?: Record<string, string | number>
}

export const sameFolders = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((folder, i) => folder === b[i])

/** The list with one folder a place up (-1) or down (1). */
export function moved(folders: readonly string[], folder: string, by: -1 | 1): string[] {
  const from = folders.indexOf(folder)
  const to = from + by
  if (from < 0 || to < 0 || to >= folders.length) return [...folders]
  const out = [...folders]
  out.splice(from, 1)
  out.splice(to, 0, folder)
  return out
}

/** A typed folder as the server keeps it; '' when there is none. */
export const typedFolder = (text: string): string => text.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+|\/+$/g, '')

/** Whether a repository could have such a folder: the server refuses the whole list for one that none can. */
export const couldBeFolder = (folder: string): boolean =>
  folder.length <= CODE_RULE_LIMITS.folderChars && folder.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')

/** The list with more folders at its end, each once, and no more than one repository can have. */
export function withFolders(folders: readonly string[], more: readonly string[]): string[] {
  return [...new Set([...folders, ...more])].slice(0, CODE_AREA_LIMITS.areas)
}

/** Whether the repository may have more files than there is room for: else no folder has to come first. */
export function needsAreas(view: Pick<CodeAreas, 'files' | 'index' | 'areas'>): boolean {
  if (view.areas.length > 0) return true
  if (view.index) return view.index.truncated
  return view.files === null || view.files > CODE_AREA_LIMITS.alwaysIndexed
}

/** How much of the repository is indexed. */
export function indexText(view: Pick<CodeAreas, 'files' | 'index' | 'areas'>): AreaText {
  const { files, index } = view
  const values = { count: files ?? 0, files: formatNumber(index?.files ?? 0), total: files === null ? '' : formatNumber(files) }
  if (!index) return { key: files === null ? 'specs.codeAreas.indexUnknown' : needsAreas(view) ? 'specs.codeAreas.indexNone' : 'specs.codeAreas.indexRoom', values }
  if (!index.truncated) return { key: 'specs.codeAreas.indexAll', values: { count: index.files, total: formatNumber(index.files) } }
  if (files === null) return { key: 'specs.codeAreas.indexPart', values }
  if (view.areas.length === 0) return { key: 'specs.codeAreas.indexRoot', values }
  // the workspace said its numbers with this very list, or follows it at its next refresh
  return { key: view.areas.some(a => a.indexed !== null) ? 'specs.codeAreas.indexAreas' : 'specs.codeAreas.indexFollows', values }
}

/** The folder above `folders[at]` in the list that holds it: its files come with that one, so it adds nothing where it is. */
export function holderOf(folders: readonly string[], at: number): string | null {
  return folders.slice(0, at).find((folder) => folders[at]!.startsWith(`${folder}/`)) ?? null
}

/**
 * What a folder of the list says of its files. `known`: the folder as the server or a proposal has it; `holder`: the one
 * above it that holds it, which the server counts its files for.
 */
export function folderText(known: Pick<CodeArea, 'files' | 'indexed'> | Pick<ProposedCodeArea, 'files'> | undefined, view: Pick<CodeAreas, 'error' | 'truncated'>, holder: string | null = null): AreaText | null {
  if (holder !== null) return { key: 'specs.codeAreas.inside', values: { folder: holder } }
  if (!known) return { key: 'specs.codeAreas.notSaved' }
  if (known.files === null) return null
  const indexed = 'indexed' in known ? known.indexed : null
  const values = { count: known.files, files: formatNumber(known.files), indexed: formatNumber(indexed ?? 0) }
  if (known.files === 0) return { key: view.error === null && !view.truncated ? 'specs.codeAreas.gone' : 'specs.codeAreas.noFiles', values }
  if (indexed === null) return { key: 'specs.codeAreas.files', values }
  return { key: indexed < known.files ? 'specs.codeAreas.someIndexed' : 'specs.codeAreas.allIndexed', values }
}

/** The files of a proposed folder, and why it is proposed. */
export function reasonText(p: ProposedCodeArea): AreaText {
  const values = { count: p.files, files: formatNumber(p.files) }
  return p.reason === 'documents'
    ? { key: 'specs.codeAreas.linked', values: { ...values, linked: formatNumber(p.linked) } }
    : { key: 'specs.codeAreas.changed', values: { ...values, changes: formatNumber(p.changes ?? 0) } }
}

/** When the folders of the list alone have more files than there is room for: how many, and the room. */
export function overRoom(folders: readonly string[], filesOf: (folder: string) => number | null | undefined, view: Pick<CodeAreas, 'index'>): AreaText | null {
  if (!view.index?.truncated) return null
  const sum = folders.reduce((n, folder) => n + (filesOf(folder) ?? 0), 0)
  return sum > view.index.files ? { key: 'specs.codeAreas.overRoom', values: { files: formatNumber(sum), room: formatNumber(view.index.files) } } : null
}

/** Whether a save was refused because somebody saved another list meanwhile. */
export const isStale = (error: unknown): boolean => codeOf(error) === 'conflict' && reasonOf(error) === 'changed'

/** The words of a refused save: its own reasons with the folder they are about, else the usual ones. */
export function areaProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'conflict') {
    const reason = reasonOf(error)
    const values = { folder: detailString(error, 'folder') ?? '' }
    if (reason === 'folder_not_found') return { key: 'specs.codeAreas.error.notFound', values }
    if (reason === 'never_counted') return { key: 'specs.codeAreas.error.neverCounted', values }
    if (reason === 'repository_removed') return { key: FOLDERS_ERROR_KEYS.repository_removed }
    if (reason && HOST_ACCESS_REASONS.has(reason)) return { key: 'specs.codeFolders.error.accessRefused' }
    if (reason === 'missing_scope') return { key: 'specs.codeFolders.error.missingScope' }
  }
  if (code === 'validation_failed') return { key: 'specs.codeAreas.error.invalid' }
  return specsProblem(error)
}
