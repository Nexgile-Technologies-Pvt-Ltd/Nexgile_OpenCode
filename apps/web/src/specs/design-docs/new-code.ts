/**
 * RPO-8: what the **New code** section of the Design page works out: how a folder is named, what the agent is asked for
 * it, and the words for what an action was refused for (`specs.newCode.*`).
 */
import type { TFunction } from 'i18next'
import type { DesignDocumentSummary, FlagKey, NewCodeFolder } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { flagsStore } from '../../shell/flags'
import { REVERSE_ENGINEERING_SOURCE } from '../home/areas'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { compareNames } from '../by-name'

/** The skill that writes a document from code: the project's copy of it is chosen in the chat. */
export const WRITE_DOCUMENT_SOURCE = REVERSE_ENGINEERING_SOURCE

/** The kill switches **Write its document** needs, all on. */
export const WRITE_DOCUMENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills'] as const satisfies readonly FlagKey[]

export function writeDocumentFlagsOn(orgId: string, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean {
  return WRITE_DOCUMENT_FLAGS.every((key) => isOn(orgId, key))
}

/** Files at the root that the request names one by one, since no folder holds them. */
const NAMED_FILES = 10

/** The folder as the page names it: its path, or words for the files at the root. */
export function folderName(t: TFunction, row: Pick<NewCodeFolder, 'folder'>): string {
  return row.folder || t('specs.newCode.root')
}

/** A file under its folder's heading: without the folder's path. */
export function nameIn(row: Pick<NewCodeFolder, 'folder'>, file: string): string {
  return row.folder && file.startsWith(`${row.folder}/`) ? file.slice(row.folder.length + 1) : file
}

/** What the agent is asked: the document of this folder, and a link to it so that the folder leaves the list. */
export function writeDocumentRequest(t: TFunction, row: Pick<NewCodeFolder, 'folder' | 'repository' | 'names' | 'files'>): string {
  if (row.folder) return t('specs.newCode.write.request', { folder: row.folder, repository: row.repository })
  const files = row.names.slice(0, NAMED_FILES)
  const more = row.files - files.length
  return t(more > 0 ? 'specs.newCode.write.rootRequestMore' : 'specs.newCode.write.rootRequest', { files: files.join(', '), count: more, repository: row.repository })
}

/** The documents the folder can be linked to, by title; two of one title also say their file name. */
export function linkableDocuments(items: readonly DesignDocumentSummary[]): Array<{ id: string; name: string; label: string }> {
  const times = new Map<string, number>()
  for (const d of items) times.set(d.title, (times.get(d.title) ?? 0) + 1)
  return items
    .map((d) => ({ id: d.id, name: d.name, label: times.get(d.title)! > 1 ? `${d.title} (${d.name})` : d.title }))
    .sort((a, b) => compareNames(a.label, b.label))
}

const REASON_KEYS: Readonly<Record<string, string>> = {
  nothing_new: 'specs.newCode.errors.nothingNew',
  not_linkable: 'specs.newCode.errors.notLinkable',
}

/** Why an action on a folder failed. `gone`: the list shown is out of date, so it is read again. */
export function newCodeProblem(error: unknown): SpecsProblem {
  const reason = codeOf(error) === 'conflict' ? reasonOf(error) : null
  if (reason && Object.hasOwn(REASON_KEYS, reason)) return { key: REASON_KEYS[reason]!, ...(reason === 'nothing_new' ? { gone: true } : {}) }
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, key: 'specs.newCode.errors.gone' } : problem
}
