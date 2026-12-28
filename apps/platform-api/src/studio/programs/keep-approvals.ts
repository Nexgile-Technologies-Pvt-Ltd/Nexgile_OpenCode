/**
 * The approvals that stay with a package which a program sends (OPN-1). An approval stands in the file of its entry, and the repository of a build
 * server does not have it: it was given in Studio. So the file says it again as long as it has the words that somebody approved. Comments stay.
 * Pure: it can run on a thread (`../reading`).
 */
import { valueOfFile, writeFile } from '@nexgile/agent-spec/files'
import type { PartName } from '@nexgile/agent-spec/schema'
import { contentTextOrNull, type EntryContent } from '@nexgile/agent-ontology/entry'
import { contentOfFile } from '../ontology/file-content.ts'
import type { Texts } from '../reading/tasks.ts'

export interface ApprovedFile {
  path: string
  part: PartName
  id: string
  /** What somebody approved, and what the file says about that. */
  content: EntryContent
  approval: { state: 'approved'; approved: unknown }
}
export interface KeepApprovalsTask {
  files: Texts
  approved: ApprovedFile[]
}

const encoder = new TextEncoder()

/** The files that have the approved words, each with its approval. */
export function keepApprovals({ files, approved }: KeepApprovalsTask): Texts {
  const known = new Map(approved.map((one) => [one.path, one]))
  return files.flatMap(([path, text]): Texts => {
    const one = known.get(path)
    const words = one && contentTextOrNull(one.content)
    if (!one || !words || contentTextOrNull(contentOfFile(valueOfFile(path, encoder.encode(text)), one.id)) !== words) return []
    const written = writeFile(one.part, one.id, { ...one.content, ...one.approval }, text)
    return written.ok ? [[path, written.text]] : []
  })
}
