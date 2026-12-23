/**
 * The numbers of a count in words (SRC-3.2, #899), with no React so the tests read them directly: the total, each reason
 * for leaving files out, and what is copied by group. That they add up is the server's work.
 */
import type { KnowledgeSourcePreview } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { groupOf, type TypeGroup } from './filters-model'
import { sizeWords } from './model'

const LEFT_OUT: Readonly<Record<string, string>> = {
  too_large: 'specs.knowledge.places.leftOut.tooLarge',
  filter_size: 'specs.knowledge.places.leftOut.filterSize',
  filter_type: 'specs.knowledge.places.leftOut.filterType',
  filter_date: 'specs.knowledge.places.leftOut.filterDate',
  filter_folder: 'specs.knowledge.places.leftOut.filterFolder',
  empty_file: 'specs.knowledge.places.leftOut.emptyFile',
  not_published: 'specs.knowledge.places.leftOut.notPublished',
  being_edited: 'specs.knowledge.places.leftOut.beingEdited',
  too_many_rows: 'specs.knowledge.places.leftOut.tooManyRows',
  blocked: 'specs.knowledge.places.leftOut.blocked',
  export_too_large: 'specs.knowledge.places.leftOut.exportTooLarge',
}
const UNKNOWN_TYPES: Readonly<Record<string, string>> = {
  picture: 'specs.knowledge.places.leftOut.picture',
  video: 'specs.knowledge.places.leftOut.video',
  sound: 'specs.knowledge.places.leftOut.sound',
}

type Words = (key: string, values?: Record<string, string | number>) => string
type LeftOut = KnowledgeSourcePreview['leftOut'][number]
type Numbers = Pick<KnowledgeSourcePreview, 'files' | 'leftOut'>
const sumOf = (rows: ReadonlyArray<{ files: number; bytes: number }>) => rows.reduce((n, r) => ({ files: n.files + r.files, bytes: n.bytes + r.bytes }), { files: 0, bytes: 0 })

/** "90 pictures of an unknown type", "30 over 50 MB". The reasons are an open list. */
export function leftOutWords(left: LeftOut, t: Words, locale: string): string {
  const values = { count: left.files, number: formatNumber(left.files, { locale }) }
  if (left.reason === 'unsupported_type') return t(left.kind && Object.hasOwn(UNKNOWN_TYPES, left.kind) ? UNKNOWN_TYPES[left.kind]! : 'specs.knowledge.places.leftOut.unknownType', values)
  const key = Object.hasOwn(LEFT_OUT, left.reason) ? LEFT_OUT[left.reason]! : 'specs.knowledge.places.leftOut.other'
  // a size without its number would read "over ": the words without it instead
  if ((left.reason === 'too_large' || left.reason === 'filter_size') && left.maxBytes === null) return t('specs.knowledge.places.leftOut.tooLargeUnknown', values)
  return t(key, left.maxBytes === null ? values : { ...values, size: sizeWords(left.maxBytes, locale) })
}

/** SharePoint says no size of a list or a page before it is read, and Google none of a Doc: "0 B" would be wrong, and says nothing of empty files either. */
export const saysNoSize = (numbers: Numbers): boolean => sumOf([...numbers.files, ...numbers.leftOut]).bytes === 0

/** "4,000 files, 3.1 GB, 120 left out", and nothing about files left out when there are none. */
export function totalWords(numbers: Numbers, t: Words, locale: string): string {
  const all = sumOf([...numbers.files, ...numbers.leftOut])
  const left = sumOf(numbers.leftOut).files
  const values = { count: all.files, number: formatNumber(all.files, { locale }), size: sizeWords(all.bytes, locale) }
  const words = saysNoSize(numbers) ? { all: 'specs.knowledge.places.count.files', some: 'specs.knowledge.places.count.filesLeftOut' } : { all: 'specs.knowledge.places.count.total', some: 'specs.knowledge.places.count.totalLeftOut' }
  return left === 0 ? t(words.all, values) : t(words.some, { ...values, left: formatNumber(left, { locale }) })
}

/** The same with the reasons in brackets, for one line and for a screen reader. */
export function countSentence(numbers: Numbers, t: Words, locale: string): string {
  const total = totalWords(numbers, t, locale)
  return numbers.leftOut.length === 0 ? total : t('specs.knowledge.places.count.withReasons', { total, reasons: formatList(numbers.leftOut.map((l) => leftOutWords(l, t, locale)), { locale }) })
}

/** What is copied, by group, the most files first. */
export function copiedByGroup(numbers: Numbers): Array<{ id: TypeGroup; files: number; bytes: number }> {
  const groups = new Map<TypeGroup, { id: TypeGroup; files: number; bytes: number }>()
  for (const { contentType, files, bytes } of numbers.files) {
    const id = groupOf(contentType)
    const group = groups.get(id) ?? { id, files: 0, bytes: 0 }
    group.files += files
    group.bytes += bytes
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => b.files - a.files || a.id.localeCompare(b.id))
}
