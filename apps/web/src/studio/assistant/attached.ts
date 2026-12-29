/**
 * The written procedures that a person gives with the next message (STU-3): each file is sent as soon as it is chosen, and the service reads
 * it then. What was read waits for the message, also after a reload.
 */
import { STUDIO_ASSISTANT_LIMITS as L, STUDIO_DOCUMENT_TYPES, type PlatformClient, type StudioChatDocument, type StudioDocumentProblem } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { personalDataErrorKey } from '../../specs/personal-data/model'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { keepUnsentDocuments, unsentDocuments } from './unsent'
import { startOf } from '../../short-text'

export type DocumentsClient = Pick<PlatformClient, 'call'>

export interface Attached {
  /** Of this page: a file can be there twice. */
  key: string
  name: string
  /** `reading`: it is on its way, or the service reads it. */
  state: 'reading' | 'ready' | 'failed'
  document: StudioChatDocument | null
  problem: StudioProblem | null
}

/** The types that a place takes, by the end of a name. */
export type DocumentTypes = Readonly<Record<string, string>>
/** What the file picker offers. */
export const acceptOf = (types: DocumentTypes): string => Object.entries(types).flatMap(([ending, type]) => [`.${ending}`, type]).join(',')
export const DOCUMENT_ACCEPT = acceptOf(STUDIO_DOCUMENT_TYPES)

const ENDINGS: Readonly<Record<string, keyof typeof STUDIO_DOCUMENT_TYPES>> = { markdown: 'md', htm: 'html', text: 'txt' }
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'svg'])

/** The content type that the service takes for a file, or null: its name says what it is, because not every browser knows each type. */
export function documentTypeOf({ name }: Pick<File, 'name'>, types: DocumentTypes = STUDIO_DOCUMENT_TYPES): string | null {
  const ending = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  const type = Object.hasOwn(ENDINGS, ending) ? ENDINGS[ending]! : ending
  return Object.hasOwn(types, type) ? types[type]! : null
}

const isPicture = ({ name, type }: Pick<File, 'name' | 'type'>) => type.startsWith('image/') || PICTURES.has(/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '')
const megabytes = L.documentBytes / 1024 / 1024

/** Why a file is not even sent. */
export function pickProblem(file: File, types?: DocumentTypes): StudioProblem | null {
  if (isPicture(file)) return { key: 'studio.assistant.documents.errors.picture' }
  if (!documentTypeOf(file, types)) return { key: 'studio.assistant.documents.errors.type' }
  if (file.size > L.documentBytes) return { key: 'studio.assistant.documents.errors.size', values: { max: megabytes } }
  return file.size === 0 ? { key: 'studio.assistant.documents.errors.no_text' } : null
}

const PROBLEMS: Readonly<Record<StudioDocumentProblem, string>> = {
  no_text: 'studio.assistant.documents.errors.no_text',
  needs_password: 'studio.assistant.documents.errors.needs_password',
  rights_protected: 'studio.assistant.documents.errors.rights_protected',
  timeout: 'studio.assistant.documents.errors.timeout',
  too_large: 'studio.assistant.documents.errors.too_large',
  convert_error: 'studio.assistant.documents.errors.convert_error',
}

/** What the page says about a file that the service did not take, or about a message whose documents it did not take. Null: it is about something else. */
export function documentProblem(error: unknown): StudioProblem | null {
  const code = codeOf(error)
  if (code === 'document_unreadable') return { key: PROBLEMS[reasonOf(error) as StudioDocumentProblem] ?? PROBLEMS.convert_error }
  if (code === 'secret_in_attachment') return { key: 'studio.assistant.documents.errors.secret' }
  if (code === 'payload_too_large') return { key: 'studio.assistant.documents.errors.size', values: { max: megabytes } }
  if (code === 'unsupported_media_type') return { key: 'studio.assistant.documents.errors.type' }
  const limit = code === 'limit_reached' ? detailString(error, 'limit') : null
  if (limit === 'studio_document_chars') return { key: 'studio.assistant.documents.errors.chars' }
  if (limit === 'studio_documents_per_chat') return { key: 'studio.assistant.documents.errors.tooMany', values: { max: detailNumber(error, 'max') ?? L.documents } }
  const details = (error as { details?: unknown } | null)?.details
  if (code === 'validation_failed' && Array.isArray(details) && details.some((one: { path?: unknown }) => one.path === 'body.documents')) return { key: 'studio.assistant.documents.errors.gone' }
  const personalData = personalDataErrorKey(error)
  return personalData ? { key: personalData } : null
}

type Lists = Readonly<Record<string, readonly Attached[]>>
const NONE: readonly Attached[] = []
/** The list of a chat, or of the chat that is not begun. */
const listKey = (chatId: string | null) => chatId ?? ''

export class AttachedStore {
  private lists: Lists = {}
  private readonly listeners = new Set<() => void>()
  private readonly running = new Map<string, AbortController>()
  /** One file after the other. */
  private queue: Promise<void> = Promise.resolve()
  private count = 0

  constructor(private readonly client: DocumentsClient, private readonly orgId: string, private readonly projectId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): Lists => this.lists
  of(chatId: string | null): readonly Attached[] {
    return this.lists[listKey(chatId)] ?? NONE
  }

  private put(chatId: string | null, list: readonly Attached[]): void {
    this.lists = { ...this.lists, [listKey(chatId)]: list }
    keepUnsentDocuments(this.projectId, chatId, list.flatMap(({ document }) => document ?? []))
    for (const listener of [...this.listeners]) listener()
  }
  private readonly nextKey = () => `d${++this.count}`

  /** What waited in this chat before a reload. */
  open(chatId: string | null): void {
    if (this.lists[listKey(chatId)]) return
    const waiting = unsentDocuments(this.projectId, chatId)
    if (waiting.length > 0) this.put(chatId, waiting.map((document) => ({ key: this.nextKey(), name: document.name, state: 'ready', document, problem: null })))
  }

  /** `taken`: documents that the chat has already. */
  add(chatId: string | null, files: readonly File[], taken: number): void {
    const list = this.of(chatId)
    const free = Math.max(0, L.documents - taken - list.filter(({ state }) => state !== 'failed').length)
    const added: Attached[] = []
    const send: (() => void)[] = []
    let left = 0
    for (const file of files) {
      const problem = pickProblem(file)
      if (!problem && send.length >= free) {
        left++
        continue
      }
      const one: Attached = { key: this.nextKey(), name: file.name, state: problem ? 'failed' : 'reading', document: null, problem }
      added.push(one)
      if (!problem) send.push(() => this.send(chatId, one, file))
    }
    if (left > 0) added.push({ key: this.nextKey(), name: '', state: 'failed', document: null, problem: { key: 'studio.assistant.documents.errors.tooMany', values: { max: L.documents } } })
    this.put(chatId, [...list, ...added])
    for (const start of send) start()
  }

  private send(chatId: string | null, { key }: Attached, file: File): void {
    const stop = new AbortController()
    this.running.set(key, stop)
    const change = (next: Partial<Attached>) => this.put(chatId, this.of(chatId).map((one) => (one.key === key ? { ...one, ...next } : one)))
    this.queue = this.queue.then(async () => {
      if (stop.signal.aborted) return
      try {
        const document = await this.client.call(
          'studio.assistant.addDocument', { params: { orgId: this.orgId, projectId: this.projectId }, query: { name: startOf(file.name.trim(), 200).toWellFormed() } },
          { signal: stop.signal, rawBody: { contentType: documentTypeOf(file)!, bytes: new Uint8Array(await file.arrayBuffer()) } },
        )
        // taken out while it was read
        if (stop.signal.aborted) this.forget(document.id)
        else change({ state: 'ready', name: document.name, document })
      } catch (error) {
        if (!stop.signal.aborted) change({ state: 'failed', problem: documentProblem(error) ?? studioProblem(error) })
      } finally {
        this.running.delete(key)
      }
    })
  }

  /** One that is forgotten goes a day later by itself. */
  private forget(documentId: string): void {
    this.client.call('studio.assistant.removeDocument', { params: { orgId: this.orgId, projectId: this.projectId, documentId } }).catch(() => {})
  }

  remove(chatId: string | null, key: string): void {
    const gone = this.of(chatId).find((one) => one.key === key)
    if (!gone) return
    this.running.get(key)?.abort()
    if (gone.document) this.forget(gone.document.id)
    this.put(chatId, this.of(chatId).filter((one) => one.key !== key))
  }

  /** A message took them. What was not taken is no news any more. */
  sent(chatId: string | null): void {
    this.put(chatId, this.of(chatId).filter(({ state }) => state === 'reading'))
  }

  /** The page is gone. */
  leave(): void {
    for (const stop of this.running.values()) stop.abort()
    this.running.clear()
  }
}
