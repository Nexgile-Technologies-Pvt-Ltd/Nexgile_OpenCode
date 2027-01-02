/**
 * A knowledge base that somebody has saved as a file (docs/agents/knowledge-bases.md, "A base as a file"). It is a ZIP archive, and it is read here piece by piece: only the list of what is in it
 * comes into the memory, and each document when it is its turn. A file says who may read each document, so one in which that is missing is not taken at all.
 */
import type { ApiRoutes } from '../api/routes.ts'
import type { NamedClass } from '../classes/words.ts'
import type { SaidOfFile } from './choosing.ts'

/** `not_one`: it is another file. `damaged`: a part of it is missing. `newer`: a newer Runtime has made it. `different`: these files are not of the same base. */
export type SavedProblem = 'not_one' | 'damaged' | 'newer' | 'different'
export class SavedWrong extends Error {
  override readonly name = 'SavedWrong'
  constructor(readonly problem: SavedProblem) {
    super(problem)
  }
}

export type SavedDocument = SaidOfFile & { name: string }
type Settings = Omit<ApiRoutes['knowledge_bases.set_settings']['body'], 'seen'>
export interface SavedBase {
  /** The area where it was saved, and when. */
  area: string
  savedAt: string
  version: number
  base: { id: string; title: string; about: string; labels: string[]; examples: string[]; needsApproval: boolean; keepDays: number | null; settings: Settings | null }
  documents: SavedDocument[]
  /** So many documents all files of it have together. */
  total: number
  /** Documents that were lost where it was saved. */
  lost: string[]
  /** How many questions whose answer is known, and the table with them. */
  questions: { count: number; table: Blob }
}

const KIND = 'nexgile.knowledge-base'
const FORMAT = 1
const ABOUT = 'knowledge-base.json'
/** An archive ends with its list, and then with these 22 bytes and a note of at most 65,535. */
const [END, END_BYTES, LONGEST_NOTE] = [0x06054b50, 22, 0xffff]
const [ONE_OF_LIST, LIST_BYTES, ONE_OF_FILES, FILE_BYTES] = [0x02014b50, 46, 0x04034b50, 30]
const [PLAIN, PACKED] = [0, 8]
/** What is in the memory at once: the list of 65,535 files, and what is said about ten thousand documents. */
const LARGEST_LIST = 50 * 1024 * 1024

interface Entry {
  name: string
  method: number
  isSecret: boolean
  packed: number
  size: number
  at: number
}

const wrong = (problem: SavedProblem): never => {
  throw new SavedWrong(problem)
}
const viewOf = async (file: Blob, from: number, to: number): Promise<DataView> => new DataView(await file.slice(from, to).arrayBuffer())

/** What is in an archive, out of the list at its end. */
async function entriesOf(file: Blob): Promise<Entry[]> {
  const tail = await viewOf(file, Math.max(0, file.size - END_BYTES - LONGEST_NOTE), file.size)
  let end = tail.byteLength - END_BYTES
  while (end >= 0 && tail.getUint32(end, true) !== END) end--
  if (end < 0) return wrong('not_one')
  const [count, bytes, from] = [tail.getUint16(end + 10, true), tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)]
  if (bytes > LARGEST_LIST || from + bytes > file.size) return wrong('damaged')
  const list = await viewOf(file, from, from + bytes)
  const words = new TextDecoder()
  const entries: Entry[] = []
  for (let at = 0; entries.length < count; ) {
    if (at + LIST_BYTES > list.byteLength || list.getUint32(at, true) !== ONE_OF_LIST) return wrong('damaged')
    const [name, more, note] = [list.getUint16(at + 28, true), list.getUint16(at + 30, true), list.getUint16(at + 32, true)]
    if (at + LIST_BYTES + name > list.byteLength) return wrong('damaged')
    entries.push({
      name: words.decode(new Uint8Array(list.buffer, at + LIST_BYTES, name)).normalize('NFC'), method: list.getUint16(at + 10, true), isSecret: (list.getUint16(at + 8, true) & 1) === 1,
      packed: list.getUint32(at + 20, true), size: list.getUint32(at + 24, true), at: list.getUint32(at + 42, true),
    })
    at += LIST_BYTES + name + more + note
  }
  return entries
}

/** The bytes of one of them. Nothing is read of one that is not packed: the browser reads it when it is sent. */
async function bytesOf(file: Blob, { method, isSecret, packed, size, at }: Entry): Promise<Blob> {
  const head = await viewOf(file, at, at + FILE_BYTES)
  if (isSecret || head.byteLength < FILE_BYTES || head.getUint32(0, true) !== ONE_OF_FILES) return wrong('damaged')
  const from = at + FILE_BYTES + head.getUint16(26, true) + head.getUint16(28, true)
  const bytes = file.slice(from, from + packed)
  if (bytes.size !== packed || (method !== PLAIN && method !== PACKED) || (method === PLAIN && size !== packed)) return wrong('damaged')
  if (method === PLAIN) return bytes
  // somebody has opened the archive and packed it again
  const parts: Array<Uint8Array<ArrayBuffer>> = []
  let length = 0
  const reader = bytes.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  for (;;) {
    const { done, value } = await reader.read().catch(() => wrong('damaged'))
    if (done) break
    length += value.length
    if (length > size) {
      void reader.cancel().catch(() => {})
      return wrong('damaged')
    }
    parts.push(value)
  }
  return length === size ? new Blob(parts) : wrong('damaged')
}

const isText = (one: unknown): one is string => typeof one === 'string'
const isCount = (one: unknown): one is number => typeof one === 'number' && Number.isSafeInteger(one) && one >= 0
const isObject = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null && !Array.isArray(one)
const areTexts = (one: unknown): one is string[] => Array.isArray(one) && one.every(isText)
const textOr = (one: unknown): string | null => (one === null || one === undefined ? null : isText(one) ? one : wrong('damaged'))
/** A reader of another system means nothing here, and its documents are in no such file. */
const isReader = (one: string): boolean => /^(role|person):./.test(one)

function readersOf(said: unknown): 'all' | string[] {
  if (said === 'all') return said
  return areTexts(said) && said.length > 0 && said.every(isReader) ? said : wrong('damaged')
}

const SETTINGS = ['by', 'meaning', 'limit', 'least', 'alike', 'sort', 'draft', 'draftUsd', 'age', 'where', 'length', 'shared'] as const satisfies ReadonlyArray<keyof Settings>
/** What is in them the Runtime looks at itself. */
const settingsOf = (said: unknown): Settings | null => (isObject(said) ? Object.fromEntries(SETTINGS.flatMap((name) => (Object.hasOwn(said, name) ? [[name, said[name]]] : []))) : null)

async function readOne(file: Blob): Promise<SavedBase> {
  const entries = await entriesOf(file)
  // a computer that packs a folder again puts its name before every name in it
  const about = entries.filter(({ name }) => (name === ABOUT || name.endsWith(`/${ABOUT}`)) && !name.startsWith('__MACOSX/')).toSorted((a, b) => a.name.length - b.name.length)[0]
  if (!about || about.size > LARGEST_LIST) return wrong('not_one')
  const folder = about.name.split('/').with(-1, '').join('/')
  const byName = new Map(entries.map((entry) => [entry.name, entry]))
  const all: unknown = await bytesOf(file, about).then((bytes) => bytes.text()).then(JSON.parse).catch((error: unknown) => wrong(error instanceof SavedWrong ? error.problem : 'damaged'))
  if (!isObject(all) || all.kind !== KIND) return wrong('not_one')
  if (!isCount(all.format) || all.format > FORMAT) return wrong('newer')
  const { base, whole, documents, lost, area, savedAt, version } = all
  if (!isObject(base) || !isObject(whole) || !Array.isArray(documents) || !areTexts(lost) || !isText(area) || !isText(savedAt) || !isCount(version) || !isCount(whole.documents)) return wrong('damaged')
  if (!isText(base.id) || !isText(base.title) || Number.isNaN(Date.parse(savedAt))) return wrong('damaged')
  const table = byName.get(`${folder}questions.csv`)
  return {
    area, savedAt, version, lost, total: whole.documents,
    base: {
      id: base.id, title: base.title, about: textOr(base.about) ?? '', labels: areTexts(base.labels) ? base.labels : [], examples: areTexts(base.examples) ? base.examples : [],
      // whoever has had each version approved does not lose it on the way
      needsApproval: base.needsApproval !== false, keepDays: isCount(base.keepDays) ? base.keepDays : null, settings: settingsOf(base.settings),
    },
    questions: { count: isCount(all.questions) ? all.questions : 0, table: table ? await bytesOf(file, table) : new Blob([]) },
    documents: documents.map((one: unknown): SavedDocument => {
      if (!isObject(one) || !isObject(one.file) || !isText(one.name) || one.name === '' || !isText(one.title) || !isText(one.file.at) || !isText(one.file.name)) return wrong('damaged')
      const entry = byName.get(`${folder}${one.file.at}`.normalize('NFC'))
      if (!entry || entry.size !== one.file.bytes) return wrong('damaged')
      const [fields, name, type] = [one.fields ?? {}, one.file.name, textOr(one.file.type) ?? '']
      if (!isObject(fields) || !Object.values(fields).every(areTexts)) return wrong('damaged')
      return {
        name: one.name, title: one.title, address: textOr(one.address), changedOn: textOr(one.changedOn), madeOn: textOr(one.madeOn), fields: fields as Record<string, string[]>, readers: readersOf(one.readers),
        class: textOr(one.class), size: entry.size, digest: textOr(one.file.digest), open: async () => new File([await bytesOf(file, entry)], name, { type }),
      }
    }),
  }
}

/** One file, or all files of a base that did not fit into one. */
export async function readSaved(files: readonly Blob[]): Promise<SavedBase> {
  const all: SavedBase[] = []
  for (const file of files) all.push(await readOne(file))
  const [first, ...others] = all
  if (!first) return wrong('not_one')
  if (others.some(({ area, base, version }) => area !== first.area || base.id !== first.base.id || version !== first.version)) return wrong('different')
  // somebody can choose the same one twice
  const documents = new Map(all.flatMap((one) => one.documents).map((one) => [one.name, one]))
  return { ...first, documents: [...documents.values()], lost: [...new Set(all.flatMap(({ lost }) => lost))] }
}

/** Whether a file is one, for whoever drops it among others. */
export async function isSaved(file: File): Promise<boolean> {
  if (!/\.zip$/i.test(file.name)) return false
  return entriesOf(file).then((entries) => entries.some(({ name }) => name === ABOUT || (name.endsWith(`/${ABOUT}`) && name.split('/').length === 2)), () => false)
}

export interface Sorted {
  documents: SavedDocument[]
  /** They have a class of information for which this area has no rules, so nobody would keep them as it asks. */
  ofClass: SavedDocument[]
  /** They are there for other people than those of the file, and nobody may read them by both. */
  ofOthers: SavedDocument[]
}

/**
 * What of it comes, so that nobody sees more than before: neither more than where it was saved, nor more than here. `there`: who may read the documents that are here already, for those that not
 * everybody may read.
 */
export function sortedFor({ documents }: Pick<SavedBase, 'documents'>, classes: ReadonlyArray<Pick<NamedClass, 'id'>>, there: ReadonlyMap<string, readonly string[]>): Sorted {
  const found: Sorted = { documents: [], ofClass: [], ofOthers: [] }
  for (const document of documents) {
    const before = there.get(document.name)
    const readers = before === undefined ? document.readers : document.readers === 'all' ? [...before] : document.readers.filter((one) => before.includes(one))
    if (document.class !== null && !classes.some(({ id }) => id === document.class)) found.ofClass.push(document)
    else if (readers.length === 0 || (readers !== 'all' && !readers.every(isReader))) found.ofOthers.push(document)
    else found.documents.push({ ...document, readers })
  }
  return found
}

/** Roles that documents of it name, and how many single people. */
export function readersIn(documents: ReadonlyArray<Pick<SavedDocument, 'readers'>>): { documents: number; roles: string[]; people: number } {
  const some = documents.flatMap(({ readers }) => (readers === 'all' ? [] : [readers]))
  const names = new Set(some.flat())
  const roles = [...names].flatMap((one) => (one.startsWith('role:') ? [one.slice('role:'.length)] : []))
  return { documents: some.length, roles: roles.toSorted(), people: names.size - roles.length }
}
