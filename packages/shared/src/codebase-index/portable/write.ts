/**
 * Makes the portable form of an index (`format.ts`) of its kept copy and the files that it was made of. It reads the copy
 * line by line, once for the files and once for each `postingsAtOnce` postings, so what it holds does not grow with the
 * repository's words. It works without a pause: a program that serves people runs it as a process of its own.
 */
import { closeSync, constants, fstatSync, openSync, readSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { halfKey, INDEX_FORMAT_VERSION, linesOf, pageNames, TEST_PATH_RE, wordedTerms, type PersistedFile, type PersistedHeader } from '../codebase-index.ts'
import { REDACTED_VALUE, redactSecretsInText } from '../../utils/redaction.ts'
import { decodeSource } from '../charset.ts'
import type { CodeRules } from '../repository-rules.ts'
import { readRules } from '../readers/index.ts'
import { fileExtension, type CodeSymbol } from '../symbols.ts'
import { pathTerms, stem } from '../tokenize.ts'
import { groupBits, groupOf, KEPT_TEXT_MAX_BYTES, KEY, keyHash, MAGIC, NAMES_BLOCK_BYTES, PORTABLE_VERSION, RECORDS_PER_BLOCK, TEXT_BLOCK_BYTES, Varints, type PortableHead, type PortablePaths, type PortableRecord } from './format.ts'

export interface PortableInput {
  /** The kept copy of an index (`CodebaseIndex.save`). */
  copy: string
  /** The folder it was made over, as it was then. */
  root: string
  out: string
  commit: string
  /** The files it would hold with room for all; those it has without it. */
  total?: number
  codeRules?: Pick<CodeRules, 'codePage' | 'plainFiles'>
  /** How many postings are sorted at once, of six bytes each. */
  postingsAtOnce?: number
  /** Of a larger file no text is kept (`KEPT_TEXT_MAX_BYTES`). */
  textMaxBytes?: number
}

/** There is no whole copy of this program's version, or a file is not what the copy was made of. */
export class PortableSourceError extends Error {
  constructor(readonly reason: 'no_copy' | 'changed') {
    super(`portable index: ${reason}`)
    this.name = 'PortableSourceError'
  }
}

const POSTINGS_AT_ONCE = 8_000_000
/** A writer keeps at most this much before it goes to the disk. */
const PENDING_BYTES = 1024 * 1024

/** A list of whole numbers of 32 bits that grows. */
class Numbers {
  private held = new Uint32Array(4096)
  length = 0
  push(value: number): void {
    if (this.length === this.held.length) {
      const wider = new Uint32Array(this.held.length * 2)
      wider.set(this.held)
      this.held = wider
    }
    this.held[this.length++] = value
  }
  get values(): Uint32Array {
    return this.held.subarray(0, this.length)
  }
}

class Out {
  private readonly fd: number
  private pending: Buffer[] = []
  private size = 0
  position = 0
  constructor(path: string) {
    this.fd = openSync(path, 'wx', 0o600)
  }
  write(bytes: Buffer): void {
    this.pending.push(Buffer.from(bytes))
    this.size += bytes.length
    this.position += bytes.length
    if (this.size > PENDING_BYTES) this.flush()
  }
  private flush(): void {
    const all = Buffer.concat(this.pending)
    this.pending = []
    this.size = 0
    for (let at = 0; at < all.length;) at += writeSync(this.fd, all, at)
  }
  close(): void {
    try {
      this.flush()
    } finally {
      closeSync(this.fd)
    }
  }
}

/** The keys that are no words of a passage, each with the places it is at. */
class Keys {
  private readonly ids = new Map<string, number>()
  private readonly of = new Numbers()
  private readonly at = new Numbers()

  add(kind: string, name: string, place: number): void {
    const key = kind + name
    let id = this.ids.get(key)
    if (id === undefined) this.ids.set(Buffer.from(key, 'utf8').toString('utf8'), (id = this.ids.size))
    this.of.push(id)
    this.at.push(place)
  }

  /** Every key with its places, in their order. */
  *lists(): Generator<[key: string, places: Uint32Array]> {
    const from = new Uint32Array(this.ids.size + 1)
    for (const id of this.of.values) from[id + 1]!++
    for (let i = 1; i < from.length; i++) from[i]! += from[i - 1]!
    const next = from.slice()
    const sorted = new Uint32Array(this.at.length)
    const [of, at] = [this.of.values, this.at.values]
    for (let i = 0; i < of.length; i++) sorted[next[of[i]!]!++] = at[i]!
    for (const [key, id] of this.ids) yield [key, sorted.subarray(from[id]!, from[id + 1]!)]
  }

  get size(): number {
    return this.ids.size
  }
}

/** The bytes of a file of the folder; null for one that is too large to keep. Throws when it is not the one of the copy. */
function bytesOf(root: string, file: PersistedFile, textMaxBytes: number): Buffer | null {
  let fd: number
  try {
    fd = openSync(join(root, file.p), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch {
    throw new PortableSourceError('changed')
  }
  try {
    const now = fstatSync(fd)
    if (!now.isFile() || now.size !== file.s || now.mtimeMs !== file.m) throw new PortableSourceError('changed')
    if (file.s > textMaxBytes) return null
    const bytes = Buffer.allocUnsafe(file.s)
    for (let at = 0; at < file.s;) {
      const got = readSync(fd, bytes, at, file.s - at, at)
      if (got === 0) throw new PortableSourceError('changed')
      at += got
    }
    return bytes
  } finally {
    closeSync(fd)
  }
}

/** A private key as programs write it, which goes over many lines: a passage can begin in the middle of it. */
const PRIVATE_KEY_RE = /(-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----)([^-]{1,20000})(?=-----END )/g
/** The letters of a credential made others, so that it is as long as before and still looks like one. A tag that ends it stays, and the
 * ends of lines in a text of code. */
function madeOther(secret: string): string {
  const scheme = /^(?:bearer|basic|token)\s+/i.exec(secret)?.[0] ?? ''
  return scheme + secret.slice(scheme.length).replace(/<\/?[A-Za-z][\w:.-]*\s?\/?>|\\[nr]|[a-z\u0080-\uffff]|[A-Z]|\d/g, c => (c.length > 1 ? c : /\d/.test(c) ? '0' : /[A-Z]/.test(c) ? 'X' : 'x'))
}

const NOT_THE_MASK = REDACTED_VALUE.replace(/[A-Z](?=\W*$)/, 'X')

/**
 * A line without what looks like a credential in it. Its letters are made others and it stays as long: the search masks it
 * when it shows it, just as it masks the real one in a workspace, and cuts its texts at the same letter.
 */
function lineWithout(own: string): string {
  // A line can have the words of the mask itself
  const line = own.replaceAll(REDACTED_VALUE, NOT_THE_MASK)
  const shown = redactSecretsInText(line)
  if (shown === line) return own
  const [start, ...pieces] = shown.split(REDACTED_VALUE) as [string, ...string[]]
  let [out, at] = [start, start.length]
  for (const [i, piece] of pieces.entries()) {
    const next = i === pieces.length - 1 ? line.length - piece.length : line.indexOf(piece, at)
    if (next < at || !line.startsWith(piece, next)) return shown
    out += madeOther(line.slice(at, next)) + piece
    at = next + piece.length
  }
  return line.startsWith(start) && redactSecretsInText(out) === shown ? out.replaceAll(NOT_THE_MASK, REDACTED_VALUE) : shown
}

/** How many lines the readable form of a file of rules has; 0 without one. */
function wordsIn(path: string, text: string): number {
  const read = readRules(path, text)
  return read && 'rules' in read ? read.rules.lines.length : 0
}

/**
 * The bytes of a file as they are kept: without what looks like a credential, which does not leave the machine that has the
 * repository. Each line stays where it is. A workbook, an archive and what could not be read without it stay as they are: the
 * search masks what it shows of them.
 */
function withoutCredentials({ p: path, w: inWords }: PersistedFile, bytes: Buffer, rules: Pick<CodeRules, 'codePage' | 'plainFiles'>): Buffer {
  if (['xlsx', 'zip'].includes(fileExtension(path))) return bytes
  const read = rules.plainFiles ? { text: bytes.toString('utf8'), charset: 'utf-8' } : decodeSource(bytes, rules.codePage)
  if (read === null) return bytes
  const { text } = read
  const keyless = text.replace(PRIVATE_KEY_RE, (_, head: string, key: string) => head + madeOther(key))
  if (keyless === text && redactSecretsInText(text) === text) return bytes
  // Line by line: over a whole file, two words like tags far apart are taken for a value, and all the code between them goes
  const safe = keyless.split('\n').map(lineWithout).join('\n')
  if (safe === text) return bytes
  // A process or a report that could not be read any more would be no hit
  if (inWords && wordsIn(path, safe) !== wordsIn(path, text)) return bytes
  // With its mark in front it is read as UTF-8, whatever character set the file was in
  return Buffer.from(read.charset === 'utf-8' ? safe : `\ufeff${safe}`, 'utf8')
}

const symbolsOf = (file: PersistedFile): CodeSymbol[] => file.y.map(([name, kind, line, more]) => ({ name, kind, line, ...more }))
/** A name with a space in it is a sentence, which no question names. */
const isAsked = (name: string): boolean => name !== '' && !/\s/.test(name)
const inLine = (text: string): string => text.replace(/[\t\n\r]/g, ' ')

/** Writes the portable form of an index to `input.out`, which must not be there yet, and returns its head. */
export async function writePortableIndex(input: PortableInput): Promise<PortableHead> {
  const out = new Out(input.out)
  try {
    return await writeAll(input, out)
  } finally {
    out.close()
  }
}

async function writeAll(input: PortableInput, out: Out): Promise<PortableHead> {
  const { copy, root, commit } = input
  const sections = {} as PortableHead['sections']
  /** Adds a section that `write` writes. */
  const section = (name: keyof PortableHead['sections'], write: () => void): void => {
    const from = out.position
    write()
    sections[name] = [from, out.position - from]
  }

  out.write(MAGIC)
  let header: PersistedHeader | null = null
  /** In how many passages each word is. */
  let passagesOf = new Uint32Array(0)
  const perFile: number[] = []
  const isTest: boolean[] = []
  const paths: string[] = []
  const sizes: number[] = []
  const lengths = new Numbers()
  let words = 0
  let symbolCount = 0
  const keys = new Keys()
  const blocks = { text: [] as number[], records: [] as number[], names: [] as number[] }
  const recordBlocks: Buffer[] = []
  const nameBlocks: Buffer[] = []

  // The text goes to the file as it comes; the rest waits, compressed
  let textBytes = 0
  let textWaits: Buffer[] = []
  let textWaiting = 0
  const flushText = (all: boolean): void => {
    let bytes = textWaits.length === 1 ? textWaits[0]! : Buffer.concat(textWaits)
    while (bytes.length >= TEXT_BLOCK_BYTES || (all && bytes.length > 0)) {
      const block = zstdCompressSync(bytes.subarray(0, TEXT_BLOCK_BYTES))
      out.write(block)
      blocks.text.push(block.length)
      bytes = bytes.subarray(TEXT_BLOCK_BYTES)
    }
    textWaits = [bytes]
    textWaiting = bytes.length
  }
  let records: PortableRecord[] = []
  const flushRecords = (): void => {
    if (records.length === 0) return
    const block = zstdCompressSync(Buffer.from(JSON.stringify(records)))
    recordBlocks.push(block)
    blocks.records.push(block.length)
    records = []
  }
  let names = ''
  const flushNames = (): void => {
    if (names === '') return
    const block = zstdCompressSync(Buffer.from(names))
    nameBlocks.push(block)
    blocks.names.push(block.length)
    names = ''
  }

  const textFrom = out.position
  for await (const line of copyLines(copy)) {
    if (header === null) {
      header = JSON.parse(line) as PersistedHeader
      if (header?.version !== INDEX_FORMAT_VERSION || header.root !== root || !Array.isArray(header.terms)) throw new PortableSourceError('no_copy')
      passagesOf = new Uint32Array(header.terms.length)
      continue
    }
    const file = JSON.parse(line) as PersistedFile
    const at = perFile.length
    const symbols = symbolsOf(file)
    symbolCount += symbols.length
    isTest.push(TEST_PATH_RE.test(file.p))
    paths.push(file.p)
    sizes.push(file.s)
    keys.add(KEY.file, file.p, at)
    for (const term of pathTerms(file.p)) keys.add(KEY.pathWord, term, at)
    for (const key of new Set(symbols.filter(s => s.half).map(halfKey))) keys.add(KEY.half, key, at)
    for (const name of pageNames({ rel: file.p, symbols })) keys.add(KEY.page, name, at)
    if (/\.(?:cs|vb)$/i.test(file.p)) keys.add(KEY.codeFile, file.p.toLowerCase(), at)
    const worded = symbols.map(wordedTerms)
    for (const [start, end, length, steps] of file.c) {
      const passage = lengths.length
      lengths.push(length)
      words += length
      let term = 0
      for (const step of steps) passagesOf[term += step]!++
      const said = new Set<string>()
      symbols.forEach((symbol, i) => {
        if (symbol.line < start || symbol.line > end) return
        const name = symbol.name.toLowerCase()
        if (isAsked(name)) keys.add(KEY.name, name, passage)
        for (const word of worded[i] ?? []) said.add(word)
        const table = symbol.kind === 'trigger' ? symbol.of?.toLowerCase() : undefined
        if (table === undefined || !isAsked(table)) return
        keys.add(KEY.table, table, passage)
        keys.add(KEY.tableStem, stem(table), passage)
      })
      for (const word of said) keys.add(KEY.worded, word, passage)
    }
    perFile.push(file.c.length)
    for (const symbol of symbols) {
      if (symbol.kind === 'heading') continue
      names += `${`${symbol.of ?? ''}.${inLine(symbol.name)}`.toLowerCase()}\t${symbol.kind}\t${at}\t${symbol.line}\t${inLine(symbol.name)}\t${inLine(symbol.of ?? '')}\t${symbol.half ?? ''}\n`
      if (names.length >= NAMES_BLOCK_BYTES) flushNames()
    }
    const own = bytesOf(root, file, input.textMaxBytes ?? KEPT_TEXT_MAX_BYTES)
    const bytes = own && withoutCredentials(file, own, input.codeRules ?? {})
    const { m: _, c, ...rest } = file
    records.push({ ...rest, c: c.map(([start, end, length]) => [start, end, length]), ...(bytes ? { t: [textBytes, bytes.length] as [number, number] } : {}) })
    if (records.length === RECORDS_PER_BLOCK) flushRecords()
    if (bytes && bytes.length > 0) {
      textBytes += bytes.length
      textWaits.push(bytes)
      textWaiting += bytes.length
      if (textWaiting >= TEXT_BLOCK_BYTES) flushText(false)
    }
  }
  if (header === null || perFile.length !== header.files) throw new PortableSourceError('no_copy')
  flushText(true)
  flushRecords()
  flushNames()
  sections.text = [textFrom, out.position - textFrom]
  section('records', () => recordBlocks.splice(0).forEach(block => out.write(block)))
  section('names', () => nameBlocks.splice(0).forEach(block => out.write(block)))
  section('paths', () => out.write(zstdCompressSync(Buffer.from(JSON.stringify([paths, sizes] satisfies PortablePaths)))))

  // The postings: first the words, so many at once as fit, then the other keys
  const count = header.terms.length + keys.size
  const hashes = { hi: new Uint32Array(count), lo: new Uint32Array(count) }
  const places = { from: new Float64Array(count), length: new Uint32Array(count) }
  let entry = 0
  const numbers = new Varints(64 * 1024)
  const postingsFrom = out.position
  const addKey = (key: string): void => {
    const [hi, lo] = keyHash(key)
    hashes.hi[entry] = hi
    hashes.lo[entry] = lo
    places.from[entry] = out.position - postingsFrom
    const bytes = numbers.take()
    places.length[entry++] = bytes.length
    out.write(bytes)
  }
  const atOnce = input.postingsAtOnce ?? POSTINGS_AT_ONCE
  for (let first = 0; first < header.terms.length;) {
    let last = first
    let size = 0
    while (last < header.terms.length && (last === first || size + passagesOf[last]! <= atOnce)) size += passagesOf[last++]!
    const from = new Uint32Array(last - first + 1)
    for (let i = first; i < last; i++) from[i - first + 1] = from[i - first]! + passagesOf[i]!
    const next = from.slice()
    const passages = new Uint32Array(size)
    const often = new Uint16Array(size)
    let passage = -1
    let isFirst = true
    for await (const line of copyLines(copy)) {
      if (isFirst) {
        isFirst = false
        continue
      }
      for (const [, , , steps, counts] of (JSON.parse(line) as PersistedFile).c) {
        passage++
        let term = 0
        for (let i = 0; i < steps.length; i++) {
          term += steps[i]!
          if (term < first || term >= last) continue
          const at = next[term - first]!++
          if (at >= from[term - first + 1]!) throw new PortableSourceError('changed')
          passages[at] = passage
          often[at] = counts[i]!
        }
      }
    }
    if (passage + 1 !== lengths.length) throw new PortableSourceError('changed')
    for (let term = first; term < last; term++) {
      let before = 0
      numbers.add(passagesOf[term]!)
      for (let at = from[term - first]!; at < from[term - first + 1]!; at++) {
        numbers.add(passages[at]! - before)
        numbers.add(often[at]!)
        before = passages[at]!
      }
      addKey(KEY.word + header.terms[term]!)
    }
    first = last
  }
  for (const [key, list] of keys.lists()) {
    let before = 0
    numbers.add(list.length)
    for (const place of list) {
      numbers.add(place - before)
      before = place
    }
    addKey(key)
  }
  sections.postings = [postingsFrom, out.position - postingsFrom]

  // The dictionary: the keys by their hash, group by group
  const bits = groupBits(count)
  const groups = new Uint32Array(2 ** bits + 1)
  for (const hi of hashes.hi) groups[groupOf(hi, bits) + 1]!++
  for (let i = 1; i < groups.length; i++) groups[i]! += groups[i - 1]!
  const order = new Uint32Array(count)
  const nextIn = groups.slice()
  for (let i = 0; i < count; i++) order[nextIn[groupOf(hashes.hi[i]!, bits)]!++] = i
  section('dictionary', () => {
    for (let group = 0; group < groups.length - 1; group++) {
      const own = order.subarray(groups[group]!, groups[group + 1]!).sort((a, b) => hashes.hi[a]! - hashes.hi[b]! || hashes.lo[a]! - hashes.lo[b]!)
      const bytes = Buffer.allocUnsafe(own.length * 18)
      own.forEach((i, at) => {
        bytes.writeUInt32BE(hashes.hi[i]!, at * 18)
        bytes.writeUInt32BE(hashes.lo[i]!, at * 18 + 4)
        bytes.writeUIntBE(places.from[i]!, at * 18 + 8, 6)
        bytes.writeUInt32BE(places.length[i]!, at * 18 + 14)
      })
      out.write(bytes)
    }
  })

  // The map
  const map = new Varints(1024 * 1024)
  perFile.forEach((passages, i) => map.add(passages * 2 + (isTest[i] ? 1 : 0)))
  for (const length of lengths.values) map.add(length)
  for (let i = 1; i < groups.length; i++) map.add(groups[i]! - groups[i - 1]!)
  for (const list of [blocks.text, blocks.records, blocks.names]) {
    map.add(list.length)
    for (const length of list) map.add(length)
  }
  section('map', () => out.write(zstdCompressSync(map.take())))

  const { codePage, plainFiles } = input.codeRules ?? {}
  const head: PortableHead = {
    v: PORTABLE_VERSION, index: header.version, commit, files: perFile.length, total: Math.max(perFile.length, input.total ?? 0), truncated: header.truncated, passages: lengths.length, words, symbols: symbolCount,
    keys: count, text: textBytes, at: header.at ?? null, ...(codePage ? { codePage } : {}), ...(plainFiles ? { plainFiles } : {}), sections,
  }
  const json = Buffer.from(JSON.stringify(head))
  const size = Buffer.alloc(4)
  size.writeUInt32BE(json.length)
  out.write(Buffer.concat([json, size, MAGIC]))
  return head
}

/** The lines of the kept copy; one that is not there is `no_copy`. */
async function* copyLines(copy: string): AsyncGenerator<string> {
  try {
    yield* linesOf(copy)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new PortableSourceError('no_copy')
    throw error
  }
}

