/**
 * The approvals that stay with a package which a program sends (OPN-1). An approval stands in the file of its entry, and the repository of a build
 * server does not have it: it was given in Studio. So the file says it again as long as it has the words that somebody approved. Comments stay.
 * Pure: it can run on a thread (`../reading`).
 */
import { bytesOfWords, valueOfFile, writeFile } from '@nexgile/agent-spec/files'
import type { PartName } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '@nexgile/agent-ontology'
import { contentTextOrNull, entriesInFile, entryKey, fileEntryOf, ruleFileWith, withState, type Approved, type EntryContent } from '@nexgile/agent-ontology/entry'
import { contentOfFile, isGroup } from '../ontology/file-content.ts'
import type { Texts } from '../reading/tasks.ts'

export interface ApprovedFile {
  path: string
  part: PartName
  /** The entry: several can stand in one file, a decision table and each of its variants (STP-2). */
  kind: EntryKind
  id: string
  /** What somebody approved, and what the file says about that. */
  content: EntryContent
  approval: { state: 'approved'; approved: Approved | undefined }
}
export interface KeepApprovalsTask {
  files: Texts
  approved: ApprovedFile[]
}

/** The files that have the approved words, each with its approval. A variant whose words are others now is a draft, and the rest of its file is not. */
export function keepApprovals({ files, approved }: KeepApprovalsTask): Texts {
  const known = Map.groupBy(approved, ({ path }) => path)
  return files.flatMap(([path, text]): Texts => {
    const ofFile = known.get(path)
    if (!ofFile) return []
    const { kind, id } = fileEntryOf(ofFile[0]!)
    const value = valueOfFile(path, bytesOfWords(text))
    const file = { ...contentOfFile(value, id), ...(isGroup(value) && { state: value.state, approved: value.approved }) }
    const words = new Map(entriesInFile(kind, file).map((entry) => [entryKey(entry.kind, entry.content.id), contentTextOrNull(entry.content)]))
    const same = ofFile.flatMap((one) => {
      const now = words.get(entryKey(one.kind, one.id))
      return now && contentTextOrNull(one.content) === now ? [{ kind: one.kind, content: one.content, ...one.approval }] : []
    })
    if (same.length === 0) return []
    const written = writeFile(ofFile[0]!.part, id, kind === 'rule' ? ruleFileWith(file, same, () => undefined)! : withState(same[0]!), text)
    return written.ok ? [[path, written.text]] : []
  })
}
