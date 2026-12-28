/**
 * The files with which somebody tries a draft (FIL-1; docs/agents/try-a-draft.md, "Files"). One that was handed in is an object of the class
 * `studio_try_file` that belongs to the project, and nothing else is written of it: the storage deletes it after 30 days. A try names it, with
 * its size and its digest, and only a Runtime that has such an order fetches it (`fileForRuntime`).
 */
import type { OrgTx } from '@nexgile/db'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import type { StudioLinkFile } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_FILE_LIMITS as L, type StudioKeptFile, type StudioTryFile } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { KnowledgeExtractor } from '../../knowledge/extractor.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { nameOfFile, readGivenFile } from '../documents/given-file.ts'
import { person } from '../projects/store.ts'
import { usableRuntime } from '../runtimes/store.ts'
import { STUDIO_TRY_FILE_CLASS } from './object-class.ts'

interface KeptRow {
  id: string
  name: string
  bytes: number
  digest: string
  by: string | null
  byName: string | null
  at: Date
  goneAt: Date
}

const ownerOf = (projectId: string): string => `studio_project:${projectId}`

const json = ({ id, name, bytes, by, byName, at, goneAt }: KeptRow): StudioKeptFile => ({
  id, name, type: mediaTypeOf(name), bytes, addedBy: person(by, byName), addedAt: at.toISOString(), goneAt: goneAt.toISOString(),
})

const rows = (tx: OrgTx, projectId: string) => tx.named('studio.try_files.list')<KeptRow>`
  select o.id, o.file_name as name, o.size_bytes::int as bytes, encode(o.sha256, 'hex') as digest, o.created_by as by, u.display_name as "byName", o.created_at as at, o.expires_at as "goneAt"
  from objects o left join users u on u.id = o.created_by
  where o.org_id = ${tx.orgId} and o.class = ${STUDIO_TRY_FILE_CLASS} and o.state = 'ready' and o.owner_ref = ${ownerOf(projectId)} order by o.id desc limit ${L.files}`

export const keptFiles = async (tx: OrgTx, projectId: string): Promise<StudioKeptFile[]> => (await rows(tx, projectId)).map(json)

const over = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })
const gone = () => new ApiError('not_found', `There is no such file. A file is deleted after ${L.days} days.`)

/** Keeps a file. `mayAdd` runs in the transaction that writes it down. */
export async function addKeptFile(objects: ObjectsService, { orgId, projectId, userId, name: given, body }: { orgId: string; projectId: string; userId: string; name: string; body: ReadableStream<Uint8Array> }, mayAdd: (tx: OrgTx) => Promise<unknown>): Promise<StudioKeptFile> {
  let kept: StudioKeptFile | undefined
  // the files of an organisation are written down one after the other, because each takes from its storage
  await objects.putFromServer({ orgId, class: STUDIO_TRY_FILE_CLASS, fileName: nameOfFile(given), contentType: 'application/octet-stream', body, createdBy: userId, ownerRef: ownerOf(projectId) }, async (tx, { id, sizeBytes }) => {
    await mayAdd(tx)
    if (sizeBytes === 0) throw new ApiError('validation_failed', 'This file is empty. Choose the file again.', { details: [{ path: 'body', message: 'is empty' }] })
    const [used] = await tx.named('studio.try_files.used')<{ files: number; bytes: string }>`
      select count(*)::int as files, coalesce(sum(size_bytes), 0)::text as bytes from objects
      where org_id = ${tx.orgId} and class = ${STUDIO_TRY_FILE_CLASS} and state = 'ready' and owner_ref = ${ownerOf(projectId)}`
    if (used!.files > L.files) throw over('studio_try_files', L.files, `A project has at most ${L.files} files to try with. Delete those that nobody needs.`)
    if (Number(used!.bytes) > L.bytes) throw over('studio_try_file_bytes', L.bytes, `The files to try with can have at most ${L.bytes / 1024 / 1024} MB in a project. Delete those that nobody needs.`)
    kept = json((await rows(tx, projectId)).find((row) => row.id === id)!)
  })
  return kept!
}

/** 404 for a file of another project. */
export async function findKept(tx: OrgTx, projectId: string, id: string): Promise<KeptRow> {
  const row = (await rows(tx, projectId)).find((one) => one.id === id)
  if (!row) throw gone()
  return row
}

/** Whether it is still here, of whichever project. */
export const isKept = async (tx: OrgTx, id: string): Promise<boolean> =>
  (await tx.named('studio.try_files.is_kept')`select 1 from objects where org_id = ${tx.orgId} and id = ${id} and class = ${STUDIO_TRY_FILE_CLASS} and state = 'ready'`).length > 0

export async function deleteKeptFile(objects: ObjectsService, tx: OrgTx, projectId: string, id: string): Promise<void> {
  await findKept(tx, projectId, id)
  await objects.delete(tx, tx.orgId, id)
}

const isPlain = (type: string): boolean => type.startsWith('text/') || type === 'application/json' || type === 'application/xml'
const tooLong = () => over('studio_try_file_chars', L.textChars, `The text of this file is too long for a test: it can have at most ${L.textChars} characters.`)

/** What stands in a file, for a test: that has the text of a file and no bytes. */
export async function textOfKept(objects: ObjectsService, extractor: () => KnowledgeExtractor, orgId: string, { id, name }: Pick<KeptRow, 'id' | 'name'>, signal?: AbortSignal): Promise<string> {
  const bytes = new Uint8Array(await new Response(await objects.read(orgId, id)).arrayBuffer())
  const type = mediaTypeOf(name)
  // a test gives the agent a table or a data file sign by sign, so nothing of it becomes Markdown
  if (isPlain(type) && type !== 'text/html') {
    const text = new TextDecoder().decode(bytes).replaceAll('\r\n', '\n').toWellFormed()
    if (text.length > L.textChars) throw tooLong()
    return text
  }
  const read = await readGivenFile(extractor, { name, contentType: type, bytes }, { mayHave: (chars) => { if (chars > L.textChars) throw tooLong() }, signal })
  return read.text
}

// ── In a try ─────────────────────────────────────────────────────────────────

/** What the order says of the files: those that were handed in with their size and digest, so that the Runtime can see that it got the right bytes. */
export async function filesForOrder(tx: OrgTx, projectId: string, files: readonly StudioTryFile[] | undefined, { runtimeId, area }: { runtimeId: string; area: string }): Promise<StudioLinkFile[] | undefined> {
  if (!files?.length) return undefined
  const runtime = await usableRuntime(tx, runtimeId)
  const said = runtime && 'areas' in runtime.said ? runtime.said.areas.find(({ id }) => id === area) : undefined
  if (said?.isTest && !said.files) throw refused('files_not_taken', `The area "${area}" does not take files. Whoever runs the Runtime can add "files" to "features" of the area in its settings, after an update when it is an older one.`)
  const kept = files.some(({ file }) => file !== undefined) ? new Map((await rows(tx, projectId)).map((row) => [row.id, row])) : null
  return files.map(({ path, name, text, file }) => {
    if (file === undefined) return { path, name, ...(text !== undefined && { text }) }
    const row = kept!.get(file)
    if (!row) throw refused('file_gone', `The file "${name}" is not here any more: a file is deleted after ${L.days} days. Choose it again.`)
    return { path, name: row.name, kept: { id: row.id, bytes: row.bytes, digest: row.digest } }
  })
}
const refused = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

/** The same the other way round, for the page. */
export const filesForPage = (files: readonly StudioLinkFile[] = []): StudioTryFile[] =>
  files.map(({ path, name, text, kept }) => ({ path, name, ...(kept ? { file: kept.id } : text !== undefined && { text }) }))
