/**
 * The written procedures that a person gives to Studio's assistant (STU-3): a PDF, a Word file or a text. A file is read when it arrives,
 * by the converter of Knowledge, and only its text is kept: it waits for the message that takes it, and goes with the chat. One that no
 * message took goes a day later (jobs.ts).
 *
 * What is refused here is refused before anything is stored or shown to a model: a file without words, a text with what looks like a
 * password, and personal data that the organisation's rules forbid.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { STUDIO_ASSISTANT_LIMITS as L, type StudioChatDocument, type StudioDocumentProblem } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { ApiError } from '../../http/errors.ts'
import { ExtractError, ExtractUnavailable, type ExtractFailure, type ExtractResult, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { openProject } from '../projects/service.ts'

export interface DocumentsEnv {
  db: Db
  now: () => number
  extractor: () => KnowledgeExtractor
}

export interface GivenFile {
  name: string
  contentType: string
  bytes: Uint8Array
}

/** Stands between two pages of a text. */
export const PAGE = '\f'
/** So many documents of a person wait for a message about one project. A new one takes the place of the oldest. */
const WAITING = 2 * L.documents

const unreadable = (reason: StudioDocumentProblem) => new ApiError('document_unreadable', undefined, { details: { reason } })
const PROBLEMS: Partial<Record<ExtractFailure, StudioDocumentProblem>> = { needs_password: 'needs_password', wrong_password: 'needs_password', rights_protected: 'rights_protected', timeout: 'timeout', too_large: 'too_large' }

/** The name on one line, without the folders that some browsers send with it. */
const nameOf = (name: string): string => {
  const line = name.toWellFormed().replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').split(/[/\\]/).at(-1)!.replace(/ +/g, ' ').trim()
  return [...line].slice(0, 200).join('').trim() || 'document'
}

interface Read {
  text: string
  pages: number | null
  scanned: number
}

/** The text with its pages, of which a source of a rule says the number. */
function pagedText({ markdown, filePages }: ExtractResult): Read {
  const text = markdown.toWellFormed().replaceAll(PAGE, '\n')
  if (!filePages || filePages.starts.length === 0) return { text, pages: null, scanned: 0 }
  const starts = [0, ...filePages.starts.slice(1)]
  return { text: starts.map((start, index) => text.slice(start, starts[index + 1] ?? text.length)).join(PAGE), pages: starts.length, scanned: filePages.scanned.length }
}

/** Whether there is a word in it: the converter names a picture that it could not read. */
const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text.replace(/\[Picture \d+: not read\]/g, ''))

async function read(env: DocumentsEnv, { bytes, contentType }: GivenFile, signal: AbortSignal | undefined): Promise<Read> {
  if (bytes.length === 0) throw unreadable('no_text')
  let result: ExtractResult
  try {
    result = await env.extractor().extract(bytes, contentType, signal ? { signal } : {})
  } catch (error) {
    if (error instanceof ExtractError) throw unreadable(PROBLEMS[error.reason] ?? 'convert_error')
    if (error instanceof ExtractUnavailable) throw new ApiError('unavailable', 'The file cannot be read at the moment.')
    throw error
  }
  const paged = pagedText(result)
  if (!hasWords(paged.text)) throw unreadable('no_text')
  if (paged.text.length > L.documentChars) throw tooMuch()
  const [secret] = findSecretsInContent(paged.text)
  if (secret) throw new ApiError('secret_in_attachment', undefined, { details: { rule: secret.rule } })
  return paged
}

const tooMuch = () => new ApiError('limit_reached', `The documents of a chat can have at most ${L.documentChars} characters together.`, { details: { limit: 'studio_document_chars', max: L.documentChars } })

/** Reads a file and keeps its text for the next message of this person about the project. */
export async function addDocument(env: DocumentsEnv, orgId: string, userId: string, projectId: string, file: GivenFile, signal?: AbortSignal): Promise<StudioChatDocument> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { userId, name: `studio.assistant.${name}` })
  await inOrg('document_project', (tx) => openProject(tx, projectId))
  const { text, pages, scanned } = await read(env, file, signal)
  return inOrg('document_add', async (tx) => {
    await openProject(tx, projectId)
    const content = await enforceText(tx, text, L.documentChars)
    if (content.length > L.documentChars) throw tooMuch()
    const document: StudioChatDocument = { id: Bun.randomUUIDv7(), name: nameOf(file.name), pages, scanned, chars: content.length }
    await tx.named('studio.assistant.document_insert')`
      insert into studio_chat_documents (id, org_id, project_id, user_id, name, content, chars, pages, scanned, created_at)
      values (${document.id}, ${tx.orgId}, ${projectId}, ${userId}, ${document.name}, ${content}, ${document.chars}, ${pages}, ${scanned}, ${new Date(env.now())})`
    await tx.named('studio.assistant.document_room')`
      delete from studio_chat_documents where org_id = ${tx.orgId} and id in (
        select id from studio_chat_documents where org_id = ${tx.orgId} and project_id = ${projectId} and user_id = ${userId} and chat_id is null order by created_at desc, id desc offset ${WAITING})`
    return document
  })
}

/** Takes back a document that no message took. */
export async function removeDocument(tx: OrgTx, userId: string, projectId: string, documentId: string): Promise<void> {
  const rows = await tx.named('studio.assistant.document_remove')`
    delete from studio_chat_documents where org_id = ${tx.orgId} and id = ${documentId} and project_id = ${projectId} and user_id = ${userId} and chat_id is null returning 1`
  if (rows.length === 0) throw new ApiError('not_found', 'There is no such document that waits.')
}

/**
 * Gives documents that wait to a message, in the order in which the person chose them. Two with one name get a number, because the rules
 * and the assistant name a document by it. The caller holds the chat.
 */
export async function takeDocuments(tx: OrgTx, { projectId, userId, chatId, messageId, ids }: { projectId: string; userId: string; chatId: string; messageId: string; ids: readonly string[] }): Promise<void> {
  const wanted = [...new Set(ids)]
  const found = await tx.named('studio.assistant.documents_take')<{ id: string; name: string; chars: number }>`
    select id, name, chars from studio_chat_documents
    where org_id = ${tx.orgId} and id = any(${wanted}::uuid[]) and project_id = ${projectId} and user_id = ${userId} and chat_id is null for update`
  if (found.length < wanted.length) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.documents', message: 'names a document that does not wait any more' }] })
  const before = await listDocuments(tx, chatId)
  if (before.length + wanted.length > L.documents) throw new ApiError('limit_reached', `A chat can have at most ${L.documents} documents.`, { details: { limit: 'studio_documents_per_chat', max: L.documents } })
  if ([...before, ...found].reduce((sum, { chars }) => sum + chars, 0) > L.documentChars) throw tooMuch()
  const names = new Set(before.map(({ name }) => name))
  const byId = new Map(found.map((document) => [document.id, document]))
  for (const [place, id] of wanted.entries()) {
    const wish = byId.get(id)!.name
    let name = wish
    for (let number = 2; names.has(name); number++) name = `${wish} (${number})`
    names.add(name)
    await tx.named('studio.assistant.document_take')`
      update studio_chat_documents set chat_id = ${chatId}, message_id = ${messageId}, name = ${name}, place = ${place} where org_id = ${tx.orgId} and id = ${id}`
  }
}

export interface DocumentRow extends StudioChatDocument {
  messageId: string
}

/** The documents of a chat in the order in which the person gave them. */
export function listDocuments(tx: OrgTx, chatId: string): Promise<DocumentRow[]> {
  return tx.named('studio.assistant.documents')<DocumentRow>`
    select d.id, d.name, d.pages, d.scanned, d.chars, d.message_id as "messageId" from studio_chat_documents d join studio_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
    where d.org_id = ${tx.orgId} and d.chat_id = ${chatId} order by m.created_at, m.id, d.place`
}

/** Their texts, in the same order. */
export async function readDocumentTexts(tx: OrgTx, documents: ReadonlyArray<Pick<DocumentRow, 'id'>>): Promise<string[]> {
  const rows = await tx.named('studio.assistant.document_texts')<{ id: string; content: string }>`
    select id, content from studio_chat_documents where org_id = ${tx.orgId} and id = any(${documents.map(({ id }) => id)}::uuid[])`
  const texts = new Map(rows.map(({ id, content }) => [id, content]))
  return documents.map(({ id }) => texts.get(id) ?? '')
}

/** Deletes what no message took. */
export async function purgeDocuments(tx: OrgTx, waitingBefore: Date, limit: number): Promise<number> {
  const rows = await tx.named('studio.assistant.documents_purge')`
    delete from studio_chat_documents where org_id = ${tx.orgId} and id in (
      select id from studio_chat_documents where org_id = ${tx.orgId} and chat_id is null and created_at < ${waitingBefore} order by id limit ${limit} for update)
    returning 1`
  return rows.length
}
