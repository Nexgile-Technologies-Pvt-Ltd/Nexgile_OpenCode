/**
 * What people decided about the map since a program sent a package (OPN-1). Approving an entry writes it into the entry's file, which is another
 * version of the project. For whoever builds the package it is no change: their repository holds the words, and Studio holds who approved them. So
 * the next package goes on without a question, and an approval stays with the words for which it was given, and with no others.
 */
import type { OrgTx } from '@nexgile/db'
import { contentTextOrNull } from '@nexgile/agent-ontology/entry'
import { isNotePath } from '@nexgile/agent-spec/schema'
import { currentMap, entriesOfFile, entryOfFile, fileOf, isApprovedHere, partOfKind } from '../ontology/catch-up.ts'
import { readEntries, readVariants } from '../ontology/store.ts'
import { differentFiles, type ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { Texts } from '../reading/tasks.ts'
import type { ApprovedFile } from './keep-approvals.ts'

/** The files of a package, with the approvals that people gave here for exactly these words and did not take back. */
export async function withApprovals(tx: OrgTx, project: ProjectRow, files: Texts): Promise<Texts> {
  const keys = files.flatMap(([path]) => entryOfFile(path) ?? [])
  if (keys.length === 0 || project.version === 0) return files
  await currentMap(tx, project)
  const approved: ApprovedFile[] = []
  const rules = keys.flatMap(({ kind, id }) => (kind === 'rule' ? [id] : []))
  for (const row of [...(await readEntries(tx, project.id, keys)), ...(await readVariants(tx, project.id, rules))]) {
    if (!(await isApprovedHere(row))) continue
    const { kind, content, approved: approval } = row.entry
    approved.push({ path: fileOf(kind, content.id), part: partOfKind(kind), kind, id: content.id, content, approval: { state: 'approved', approved: approval } })
  }
  if (approved.length === 0) return files
  const kept = new Map(await packageReading().keepApprovals({ files, approved }))
  return files.map(([path, text]) => [path, kept.get(path) ?? text])
}

/** Whether nobody changed more after this version than an approval, or a note on a picture when the next package brings none of its own. */
export async function isOnlyDecided(tx: OrgTx, project: ProjectRow, version: number, { hasNotes }: { hasNotes: boolean }): Promise<boolean> {
  const different = (await differentFiles(tx, project.id, version, project.version)).filter(({ path }) => hasNotes || !isNotePath(path))
  const entries = different.flatMap(({ path, before, after }) => {
    const key = entryOfFile(path)
    return key && before !== null && after !== null ? [{ key, before: { path, content: before }, after: { path, content: after } }] : []
  })
  if (entries.length < different.length) return false
  const reading = packageReading()
  const [before, after] = [await reading.values(entries.map((one) => one.before)), await reading.values(entries.map((one) => one.after))]
  // of a decision table with variants, the table and each variant have an approval of their own
  const words = (key: (typeof entries)[number]['key'], value: unknown) => entriesOfFile(key, value).map(({ content }) => contentTextOrNull(content))
  return entries.every(({ key }, index) => {
    const now = words(key, after[index])
    const was = words(key, before[index])
    return was.length === now.length && was.every((one, at) => one !== null && one === now[at])
  })
}
