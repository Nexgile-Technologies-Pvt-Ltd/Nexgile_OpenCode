/**
 * Comments and tracked changes of a returned Word file (SGN-3.3) in the web app, without React: what is chosen at first,
 * what is sent, in how many requests, and the sentences of a refusal.
 */
import {
  createIdempotencyKey,
  DOCX_CONTENT_TYPE,
  RETURNED_FILE_LIMITS,
  type AddedReturnedItem,
  type PlatformClient,
  type ReturnedFileAnswer,
  type ReturnedFileRefusal,
  type ReturnedItem,
  type ReturnedItemFailure,
  type ReturnedItemInput,
  type ReturnedItemKind,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { bytesOf } from '../../host/files/file-gone'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const RETURNED_FILES_FLAG = 'specs.returned_files'

type Client = Pick<PlatformClient, 'call'>

export const REFUSED_KEYS: Record<ReturnedFileRefusal, string> = {
  not_word: 'specs.docFiles.returned.refused.notWord',
  macros: 'specs.docFiles.returned.refused.macros',
  too_large: 'specs.docFiles.returned.refused.tooLarge',
  unreadable: 'specs.docFiles.returned.refused.unreadable',
  too_many: 'specs.docFiles.returned.refused.tooMany',
}

export const FAILURE_KEYS: Record<ReturnedItemFailure, string> = {
  secret: 'specs.docFiles.returned.failed.secret',
  personal_data: 'specs.docFiles.returned.failed.personalData',
  limit: 'specs.docFiles.returned.failed.limit',
  refused: 'specs.docFiles.returned.failed.refused',
}

export const KIND_KEYS: Record<ReturnedItemKind, string> = {
  comment: 'specs.docFiles.returned.kind.comment',
  answer: 'specs.docFiles.returned.kind.answer',
  insert: 'specs.docFiles.returned.kind.insert',
  delete: 'specs.docFiles.returned.kind.delete',
  replace: 'specs.docFiles.returned.kind.replace',
}

const PARAGRAPH_KEYS: Partial<Record<NonNullable<ReturnedItem['paragraph']>, string>> = {
  split: 'specs.docFiles.returned.kind.paragraph',
  joined: 'specs.docFiles.returned.kind.paragraph',
  note: 'specs.docFiles.returned.kind.note',
  picture: 'specs.docFiles.returned.kind.picture',
}

/** What an item is. Where paragraphs begin, a footnote and a picture have a word of their own. */
export const kindKey = ({ kind, paragraph }: Pick<ReturnedItem, 'kind' | 'paragraph'>): string => (paragraph && PARAGRAPH_KEYS[paragraph]) ?? KIND_KEYS[kind]

const refusal = (reason: ReturnedFileRefusal): SpecsProblem => ({ key: REFUSED_KEYS[reason], values: { mb: RETURNED_FILE_LIMITS.bytes / 1024 / 1024, max: formatNumber(RETURNED_FILE_LIMITS.items) } })

export function returnedProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'payload_too_large') return refusal('too_large')
  if (codeOf(error) === 'word_file_refused') {
    const reason = reasonOf(error)
    return refusal(reason && Object.hasOwn(REFUSED_KEYS, reason) ? (reason as ReturnedFileRefusal) : 'unreadable')
  }
  return specsProblem(error)
}

/** What can be said about a file before it is sent. */
export function refusedReturnedFile(file: Pick<File, 'name' | 'size'>): SpecsProblem | null {
  if (!/\.docx$/i.test(file.name)) return refusal('not_word')
  return file.size > RETURNED_FILE_LIMITS.bytes ? refusal('too_large') : null
}

export async function readReturnedFile(client: Client, orgId: string, documentId: string, file: File): Promise<ReturnedFileAnswer> {
  const bytes = await bytesOf(file)
  return client.call('specs.returnedFiles.read', { params: { orgId, documentId } }, { rawBody: { contentType: DOCX_CONTENT_TYPE, bytes } })
}

/** An item in the list: its key alone may be in two documents. */
export const choiceOf = (documentId: string, item: Pick<ReturnedItem, 'key'>): string => `${documentId} ${item.key}`

/** What is ticked at first: everything but what a person should look at, and what was settled in Word. */
export function firstChoice(answer: ReturnedFileAnswer): Set<string> {
  return new Set(answer.documents.flatMap((d) => d.items.filter((i) => i.place !== 'unsure' && !i.resolved).map((i) => choiceOf(d.documentId, i))))
}

const inputOf = ({ place: _place, now: _now, resolved: _resolved, ...item }: ReturnedItem): ReturnedItemInput => item

/** One request's items: as many as it takes, and of not too much text. */
export interface Batch {
  documentId: string
  items: ReturnedItemInput[]
  /** Sent again with the same key, a request is answered again and not done again. */
  idempotencyKey: string
}

const BATCH_CHARS = 1_000_000

export function batchesOf(answer: ReturnedFileAnswer, chosen: ReadonlySet<string>): Batch[] {
  return answer.documents.flatMap((d) => {
    const batches: Batch[] = []
    let chars = 0
    for (const item of d.items) {
      if (!chosen.has(choiceOf(d.documentId, item))) continue
      const input = inputOf(item)
      const size = JSON.stringify(input).length
      const last = batches.at(-1)
      if (last && last.items.length < RETURNED_FILE_LIMITS.addedAtOnce && chars + size <= BATCH_CHARS) {
        last.items.push(input)
        chars += size
      } else {
        batches.push({ documentId: d.documentId, items: [input], idempotencyKey: createIdempotencyKey() })
        chars = size
      }
    }
    return batches
  })
}

export const addBatch = async (client: Client, orgId: string, { documentId, items, idempotencyKey }: Batch): Promise<AddedReturnedItem[]> =>
  (await client.call('specs.returnedFiles.add', { params: { orgId, documentId }, body: { items } }, { idempotencyKey })).items

export interface Outcome {
  comments: number
  suggestions: number
  already: number
  failed: { item: ReturnedItemInput; failure: ReturnedItemFailure }[]
}

export function outcomeOf(done: readonly { batch: Batch; items: readonly AddedReturnedItem[] }[]): Outcome {
  const out: Outcome = { comments: 0, suggestions: 0, already: 0, failed: [] }
  for (const { batch, items } of done) {
    for (const [i, added] of items.entries()) {
      if (added.outcome === 'failed') out.failed.push({ item: batch.items[i]!, failure: added.failure ?? 'refused' })
      else if (added.outcome === 'already') out.already++
      else if (added.suggestionId) out.suggestions++
      else out.comments++
    }
  }
  return out
}
