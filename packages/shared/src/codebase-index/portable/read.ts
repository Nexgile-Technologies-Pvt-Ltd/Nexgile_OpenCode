/**
 * Searches the portable form of an index (`format.ts`) where the repository is not. Of the file it reads what a question
 * needs, and it holds the map: some 20 KB for a repository of 1,000 files.
 *
 * A question goes in two steps. `rank` reads the postings of its words and reckons every passage as
 * `CodebaseIndex.runSearch` does. The files that can be in the answer (`cutOf`) go with their records and their text to that
 * search itself (`searchIndexPart`), which makes the answer. So both forms answer the same, down to the order, and a
 * question over many repositories asks for text only in those that are among the best (`Ranked.hits`).
 */
import { zstdDecompressSync } from 'node:zlib'
import {
  baseName, BM25_B, BM25_K1, codeFileIn, halfKey, INDEX_FORMAT_VERSION, searchIndexPart, symbolScore,
  type CodebaseSearchOptions, type CodebaseSearchResult, type CodebaseSymbolMatch, type KeptIndexSearch, type PersistedFile,
} from '../codebase-index.ts'
import type { CodeRules } from '../repository-rules.ts'
import { codeFilesOf, isDotnetPage } from '../dotnet-symbols.ts'
import type { CodeSymbol, SymbolKind } from '../symbols.ts'
import { numbersOf, queryIdentifiers, queryTerms, stem } from '../tokenize.ts'
import { ENTRY_BYTES, groupBits, groupOf, KEY, keyHash, MAGIC, PORTABLE_VERSION, RECORDS_PER_BLOCK, TEXT_BLOCK_BYTES, VarintReader, type PortableHead, type PortablePaths, type PortableRecord } from './format.ts'

/** Where the bytes of a portable index come from: a file, a storage that gives pieces, one that is sealed. */
export interface PortableSource {
  size: number
  /** All of the bytes asked for; it throws when it has not. */
  read(from: number, length: number): Promise<Uint8Array>
}

/** The file is none, was cut, or has a layout that this program does not know. */
export class PortableFormatError extends Error {
  constructor(readonly reason: 'not_portable' | 'other_version') {
    super(`portable index: ${reason}`)
    this.name = 'PortableFormatError'
  }
}

export interface PortableSearchOptions extends CodebaseSearchOptions {
  /** How many of `otherFiles` are wanted (10 at most, which is what is given without it). */
  others?: number
}

/** What `rank` found: enough to say which of many repositories have the best passages. */
export interface Ranked {
  query: string
  options: PortableSearchOptions
  /** The passages that would be shown, best first; where two are as good, either. */
  hits: Array<{ matched: number; score: number }>
  words: Array<{ term: string; passages: Uint32Array; often: Uint16Array }>
  /** The passages with a score, best first, as far as an answer needs them. */
  best: Array<{ passage: number; file: number; score: number }>
}

/** How much of the end is read first: for most repositories the head and the map. */
const TAIL_BYTES = 128 * 1024
const TAIL_MIN = MAGIC.length + 4
/** Scores are added up in another order than in the search itself, which can change their last digits. */
const SAME = 1e-7
const OTHERS = 10
/** A look at names stops here: whoever asks for `e` gets names with it and not all of them. */
const NAMES_LOOKED_AT = 200_000

/** Room for the scores of one index, used again for the next one: nothing else runs while it is filled. */
let scores = new Float64Array(0)
let matches = new Uint16Array(0)

const inflate = (bytes: Uint8Array): Buffer => zstdDecompressSync(bytes)

export class PortableIndex {
  private constructor(
    private readonly source: PortableSource,
    readonly head: PortableHead,
    /** The first passage of each file, and one more for the end. */
    private readonly firstOf: Uint32Array,
    private readonly lengths: Uint32Array,
    private readonly isTest: Uint8Array,
    private readonly groups: Uint32Array,
    private readonly blocks: Record<'text' | 'records' | 'names', Float64Array>,
  ) {}

  static async open(source: PortableSource): Promise<PortableIndex> {
    const { size } = source
    if (size < MAGIC.length + TAIL_MIN) throw new PortableFormatError('not_portable')
    const tailFrom = Math.max(0, size - TAIL_BYTES)
    const tail = Buffer.from(await source.read(tailFrom, size - tailFrom))
    if (!tail.subarray(-MAGIC.length).equals(MAGIC)) throw new PortableFormatError('not_portable')
    const headEnd = tail.length - TAIL_MIN
    const headFrom = headEnd - tail.readUInt32BE(headEnd)
    let head: PortableHead
    try {
      if (headFrom < 0) throw new RangeError()
      head = JSON.parse(tail.toString('utf8', headFrom, headEnd)) as PortableHead
    } catch {
      throw new PortableFormatError('not_portable')
    }
    if (head.v !== PORTABLE_VERSION) throw new PortableFormatError('other_version')
    const [mapFrom, mapLength] = head.sections.map
    const bytes = mapFrom >= tailFrom ? tail.subarray(mapFrom - tailFrom, mapFrom - tailFrom + mapLength) : await source.read(mapFrom, mapLength)
    const map = new VarintReader(inflate(bytes))
    const firstOf = new Uint32Array(head.files + 1)
    const isTest = new Uint8Array(head.files)
    for (let i = 0; i < head.files; i++) {
      const both = map.next()
      isTest[i] = both % 2
      firstOf[i + 1] = firstOf[i]! + (both - (both % 2)) / 2
    }
    const lengths = new Uint32Array(head.passages)
    if (firstOf[head.files] !== head.passages) throw new PortableFormatError('not_portable')
    for (let i = 0; i < lengths.length; i++) lengths[i] = map.next()
    const groups = new Uint32Array(2 ** groupBits(head.keys) + 1)
    for (let i = 1; i < groups.length; i++) groups[i] = groups[i - 1]! + map.next()
    /** Where each block begins, and one more for the end. */
    const blocksOf = (from: number): Float64Array => {
      const out = new Float64Array(map.next() + 1)
      out[0] = from
      for (let i = 1; i < out.length; i++) out[i] = out[i - 1]! + map.next()
      return out
    }
    const blocks = { text: blocksOf(head.sections.text[0]), records: blocksOf(head.sections.records[0]), names: blocksOf(head.sections.names[0]) }
    return new PortableIndex(source, head, firstOf, lengths, isTest, groups, blocks)
  }

  /** What it holds in memory. */
  get memoryBytes(): number {
    const { text, records, names } = this.blocks
    return 2_000 + [this.firstOf, this.lengths, this.isTest, this.groups, text, records, names].reduce((n, a) => n + a.byteLength, 0)
  }

  /** Whether the words of a question are taken apart here as they were when the index was made. */
  get isCurrent(): boolean {
    return this.head.index === INDEX_FORMAT_VERSION
  }

  /** The answer of `CodebaseIndex.searchNow`, and how much of the repository the index has, as `searchKeptIndex` says it. */
  async search(query: string, options: PortableSearchOptions = {}): Promise<KeptIndexSearch> {
    return { ...(await this.show(await this.rank(query, options))), files: this.head.files, truncated: this.head.truncated }
  }

  /** The passages that a question finds, without their text. */
  async rank(query: string, options: PortableSearchOptions = {}): Promise<Ranked> {
    const words = [...new Set([...queryTerms(query), ...numbersOf(query)])]
    const identifiers = queryIdentifiers(query)
    const none: Ranked = { query, options, hits: [], words: [], best: [] }
    if (words.length === 0 && identifiers.length === 0) return none
    const keys = [
      ...words.flatMap(word => [KEY.word + word, KEY.name + word, KEY.worded + word, KEY.pathWord + word, KEY.tableStem + word]),
      ...identifiers.flatMap(name => [KEY.name + name, KEY.table + name]),
    ]
    const lists = await this.postings(keys)
    const found: Ranked['words'] = []
    for (const term of words) {
      const list = lists.get(KEY.word + term)
      if (!list) continue
      const numbers = new VarintReader(list)
      const passages = new Uint32Array(numbers.next())
      const often = new Uint16Array(passages.length)
      for (let i = 0, at = 0; i < passages.length; i++) {
        passages[i] = at += numbers.next()
        often[i] = numbers.next()
      }
      found.push({ term, passages, often })
    }
    if (found.length === 0 && identifiers.length === 0) return none
    const only = options.only ? await this.passing(options.only) : null
    return { ...none, words: found, ...this.reckon(query, options, found, identifiers, key => placesOf(lists.get(key)), only) }
  }

  /** The answer to a question that was ranked. */
  async show(ranked: Ranked): Promise<CodebaseSearchResult> {
    const { query, options, words, best } = ranked
    if (best.length === 0) return { hits: [], otherFiles: [], terms: words.map(w => w.term) }
    const wanted = new Set(best.map(b => b.file))
    const records = await this.withRelated(wanted)
    const files = [...records].sort((a, b) => a[0] - b[0])
    const at = new Map(files.map(([, record]) => [record.p, record]))
    return searchIndexPart({
      files: files.map(([file, record]) => this.kept(file, record, words)),
      terms: words.map(w => w.term),
      passages: words.map(w => w.passages.length),
      chunkCount: this.head.passages,
      totalChunkLength: this.head.words,
      read: async path => {
        const record = at.get(path)
        return record ? this.bytesOf(record) : null
      },
      codeRules: this.codeRules,
    }, query, options)
  }

  /** The symbols that `CodebaseIndex.symbolsNow` finds by a name of at least two characters. */
  async names(text: string, limit = 20): Promise<CodebaseSymbolMatch[]> {
    const needle = text.trim().toLowerCase()
    if (needle.length < 2) return []
    const wanted = Buffer.from(needle)
    const found: Array<{ symbol: Omit<CodebaseSymbolMatch, 'path'>; file: number; score: number }> = []
    const { names } = this.blocks
    let looked = 0
    for (let block = 0; block < names.length - 1 && looked < NAMES_LOOKED_AT; block++) {
      const lines = inflate(await this.source.read(names[block]!, names[block + 1]! - names[block]!))
      for (let at = lines.indexOf(wanted); at >= 0 && looked < NAMES_LOOKED_AT; looked++) {
        const end = lines.indexOf(10, at)
        const line = lines.toString('utf8', lines.lastIndexOf(10, at) + 1, end)
        const [, kind, file, number, name, of, half] = line.split('\t')
        const symbol = { name: name!, kind: kind as SymbolKind, ...(of ? { of } : {}) }
        const score = symbolScore(symbol, needle)
        if (score > 0) found.push({ symbol: { ...symbol, line: Number(number), ...(half ? { half: half as 'spec' | 'body' } : {}) }, file: Number(file), score })
        at = lines.indexOf(wanted, end)
      }
    }
    found.sort((a, b) => b.score - a.score || a.symbol.name.length - b.symbol.name.length)
    // Those as good as the last one are told apart by their path
    const last = found[limit - 1]
    const enough = last ? found.findIndex((f, i) => i >= limit && (f.score !== last.score || f.symbol.name.length !== last.symbol.name.length)) : -1
    const near = enough === -1 ? found : found.slice(0, enough)
    const paths = near.length > 0 ? (await this.paths())[0] : []
    return near
      .map(f => ({ ...f, path: paths[f.file]! }))
      .sort((a, b) => b.score - a.score || a.symbol.name.length - b.symbol.name.length || a.path.localeCompare(b.path))
      .slice(0, limit)
      .map(({ symbol: { name, kind, line, of, half }, path }) => ({ name, kind, path, line, ...(of ? { of } : {}), ...(half ? { half } : {}) }))
  }

  /** Every file of the index with its size. */
  async paths(): Promise<PortablePaths> {
    const [from, length] = this.head.sections.paths
    return JSON.parse(inflate(await this.source.read(from, length)).toString('utf8')) as PortablePaths
  }

  /** A file of the index: what it defines, and its bytes with credentials masked (null for one too large to be kept). Null for one that it has not. */
  async file(path: string): Promise<{ symbols: CodeSymbol[]; bytes: Buffer | null; size: number } | null> {
    const file = placesOf((await this.postings([KEY.file + path])).get(KEY.file + path))[0]
    if (file === undefined) return null
    const record = (await this.records([file])).get(file)!
    if (record.p !== path) return null
    return { symbols: record.y.map(([name, kind, line, more]) => ({ name, kind, line, ...more })), bytes: await this.bytesOf(record), size: record.s }
  }

  /** How the index read the files of character sets that say nothing of themselves. */
  get codeRules(): Pick<CodeRules, 'codePage' | 'plainFiles'> {
    const { codePage, plainFiles } = this.head
    return { ...(codePage ? { codePage: codePage as NonNullable<CodeRules['codePage']> } : {}), ...(plainFiles ? { plainFiles } : {}) }
  }

  // -----------------------------------------------------------------------------------------------------------------

  /** The scores of `CodebaseIndex.runSearch`; `only` has 1 for each file that counts. */
  private reckon(query: string, options: PortableSearchOptions, words: Ranked['words'], identifiers: readonly string[], placesOfKey: (key: string) => Uint32Array, only: Uint8Array | null): Pick<Ranked, 'hits' | 'best'> {
    const { passages: count } = this.head
    if (scores.length < count) {
      scores = new Float64Array(count)
      matches = new Uint16Array(count)
    }
    const idfs = words.map(({ passages: { length: n } }) => Math.log(1 + (count - n + 0.5) / (n + 0.5)))
    const average = count > 0 ? this.head.words / count : 1
    const touched: number[] = []
    const add = (passage: number, more: number): void => {
      if (scores[passage] === 0) touched.push(passage)
      scores[passage]! += more
    }
    words.forEach(({ passages, often }, q) => {
      const idf = idfs[q]!
      for (let i = 0; i < passages.length; i++) {
        const passage = passages[i]!
        const tf = often[i]!
        add(passage, idf * (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * this.lengths[passage]! / average)))
        matches[passage]!++
      }
    })
    const named = new Set(identifiers)
    for (const name of named) {
      for (const passage of placesOfKey(KEY.name + name)) add(passage, 15)
      for (const passage of placesOfKey(KEY.table + name)) add(passage, 8)
    }
    const idfOf = new Map(words.map(({ term }, q) => [term, idfs[q]!]))
    for (const [term, idf] of idfOf) {
      if (!named.has(term)) for (const passage of placesOfKey(KEY.name + term)) add(passage, 2 * idf)
      for (const passage of placesOfKey(KEY.worded + term)) add(passage, idf)
      for (const passage of placesOfKey(KEY.tableStem + term)) add(passage, idf)
    }
    // A table that is named itself counts as that, and not once more by its stem
    for (const name of named) {
      const idf = idfOf.get(stem(name))
      if (idf !== undefined) for (const passage of placesOfKey(KEY.table + name)) scores[passage]! -= idf
    }
    const fileOf = (passage: number): number => {
      let lo = 0
      let hi = this.head.files
      while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1
        if (this.firstOf[mid]! <= passage) lo = mid
        else hi = mid
      }
      return lo
    }
    const isIn = new Float64Array(words.length > 0 ? this.head.files : 0)
    words.forEach(({ term }, q) => {
      for (const file of placesOfKey(KEY.pathWord + term)) isIn[file]! += 0.3 * idfs[q]!
    })
    const wantsTests = /\b(tests?|specs?|e2e)\b/i.test(query)
    const all: Array<{ passage: number; file: number; score: number; matched: number }> = []
    for (const passage of touched) {
      let score = scores[passage]!
      const matched = matches[passage]!
      scores[passage] = 0
      matches[passage] = 0
      const file = fileOf(passage)
      if (score <= SAME || (only && only[file] === 0)) continue
      if (words.length > 0) score = (score + isIn[file]!) * (0.5 + matched / words.length)
      if (!wantsTests && this.isTest[file] === 1) score *= 0.8
      all.push({ passage, file, score, matched })
    }
    return cutOf(all, options)
  }

  /** Which files pass, as 1 for each. */
  private async passing(only: (path: string) => boolean): Promise<Uint8Array> {
    const [paths] = await this.paths()
    return Uint8Array.from(paths, path => (only(path) ? 1 : 0))
  }

  /** The bytes behind each key that the dictionary has. */
  private async postings(keys: readonly string[]): Promise<Map<string, Uint8Array>> {
    const bits = groupBits(this.head.keys)
    const [dictionary] = this.head.sections.dictionary
    const [postings] = this.head.sections.postings
    const found = await Promise.all([...new Set(keys)].map(async (key): Promise<[string, Uint8Array] | null> => {
      const [hi, lo] = keyHash(key)
      const group = groupOf(hi, bits)
      const [from, to] = [this.groups[group]!, this.groups[group + 1]!]
      if (from === to) return null
      const read = await this.source.read(dictionary + from * ENTRY_BYTES, (to - from) * ENTRY_BYTES)
      const entries = Buffer.from(read.buffer, read.byteOffset, read.byteLength)
      for (let at = 0; at < entries.length; at += ENTRY_BYTES) {
        if (entries.readUInt32BE(at) !== hi || entries.readUInt32BE(at + 4) !== lo) continue
        return [key, await this.source.read(postings + entries.readUIntBE(at + 8, 6), entries.readUInt32BE(at + 14))]
      }
      return null
    }))
    return new Map(found.filter(entry => entry !== null))
  }

  private async records(files: Iterable<number>): Promise<Map<number, PortableRecord>> {
    const { records } = this.blocks
    const wanted = [...files]
    const blocks = new Map(await Promise.all([...new Set(wanted.map(file => Math.floor(file / RECORDS_PER_BLOCK)))].map(async block =>
      [block, JSON.parse(inflate(await this.source.read(records[block]!, records[block + 1]! - records[block]!)).toString('utf8')) as PortableRecord[]] as const)))
    return new Map(wanted.map(file => [file, blocks.get(Math.floor(file / RECORDS_PER_BLOCK))![file % RECORDS_PER_BLOCK]!]))
  }

  /** The records of `wanted` and of the files that a hit in them can name: other halves, pages and their code. */
  private async withRelated(wanted: ReadonlySet<number>): Promise<Map<number, PortableRecord>> {
    const all = await this.records(wanted)
    let last = [...all.values()]
    // from a code file to its pages, and from each page to its code files, among which the first one counts
    for (let step = 0; step < 2 && last.length > 0; step++) {
      const keys = new Set(last.flatMap(record => {
        const symbols = record.y.map(([name, kind, line, more]): CodeSymbol => ({ name, kind, line, ...more }))
        const files = isDotnetPage(record.p) ? codeFilesOf(record.p, codeFileIn({ symbols })).map(path => KEY.codeFile + path.toLowerCase()) : [KEY.page + baseName(record.p).toLowerCase()]
        return [...files, ...(step === 0 ? symbols.filter(s => s.half).map(s => KEY.half + halfKey(s)) : [])]
      }))
      const places = [...(await this.postings([...keys])).values()].flatMap(list => [...placesOf(list)])
      const more = await this.records(new Set(places.filter(file => !all.has(file))))
      for (const [file, record] of more) all.set(file, record)
      last = [...more.values()]
    }
    return all
  }

  /** A record as the kept copy has it, with the query's words only. */
  private kept(file: number, { t: _, c, ...record }: PortableRecord, words: Ranked['words']): PersistedFile {
    const first = this.firstOf[file]!
    return {
      ...record,
      m: 0,
      c: c.map(([start, end, length], i) => {
        const steps: number[] = []
        const counts: number[] = []
        let before = 0
        words.forEach(({ passages, often }, q) => {
          const at = placeOf(passages, first + i)
          if (at < 0) return
          steps.push(q - before)
          counts.push(often[at]!)
          before = q
        })
        return [start, end, length, steps, counts]
      }),
    }
  }

  private async bytesOf(record: PortableRecord): Promise<Buffer | null> {
    if (record.t === undefined) return null
    const [at, length] = record.t
    if (length === 0) return Buffer.alloc(0)
    const { text } = this.blocks
    const first = Math.floor(at / TEXT_BLOCK_BYTES)
    const last = Math.floor((at + length - 1) / TEXT_BLOCK_BYTES)
    const from = text[first]!
    const bytes = await this.source.read(from, text[last + 1]! - from)
    const parts: Buffer[] = []
    for (let block = first; block <= last; block++) parts.push(inflate(bytes.subarray(text[block]! - from, text[block + 1]! - from)))
    const start = at - first * TEXT_BLOCK_BYTES
    return Buffer.concat(parts).subarray(start, start + length)
  }
}

/** The places of a key that is no word. */
function placesOf(list: Uint8Array | undefined): Uint32Array {
  if (!list) return new Uint32Array(0)
  const numbers = new VarintReader(list)
  const places = new Uint32Array(numbers.next())
  for (let i = 0, at = 0; i < places.length; i++) places[i] = at += numbers.next()
  return places
}

/** Where `value` is in a sorted list; -1 when it is not. */
function placeOf(sorted: Uint32Array, value: number): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid]! < value) lo = mid + 1
    else hi = mid
  }
  return sorted[lo] === value ? lo : -1
}

/**
 * The best passages, as far as they can be in an answer: down to the score at which enough files were seen for all hits
 * and for the other files that are named. Every file that is looked at gives a hit or is named, so that is enough
 * whatever the order of those that are as good as each other; so all of those stay.
 */
function cutOf(all: Array<{ passage: number; file: number; score: number; matched: number }>, options: PortableSearchOptions): Pick<Ranked, 'hits' | 'best'> {
  const maxHits = options.maxHits ?? 8
  const perFile = options.maxHitsPerFile ?? 2
  const wanted = maxHits + Math.min(options.others ?? OTHERS, OTHERS)
  const sorted = Float64Array.from(all, c => c.score).sort()
  for (let take = 64; ; take *= 4) {
    const floor = take >= sorted.length ? Number.NEGATIVE_INFINITY : sorted[sorted.length - take]! - SAME
    const top = all.filter(c => c.score >= floor).sort((a, b) => b.score - a.score || a.passage - b.passage)
    const seen = new Map<number, number>()
    const hits: Ranked['hits'] = []
    let end = -1
    for (const [i, c] of top.entries()) {
      const count = seen.get(c.file) ?? 0
      if (hits.length < maxHits && count < perFile) hits.push({ matched: c.matched, score: Math.round(c.score * 100) / 100 })
      seen.set(c.file, count + 1)
      if (seen.size < wanted) continue
      end = i
      break
    }
    if (end === -1 && floor !== Number.NEGATIVE_INFINITY) continue
    const lowest = end === -1 ? Number.NEGATIVE_INFINITY : top[end]!.score - SAME
    return { hits, best: top.filter(c => c.score >= lowest).map(({ passage, file, score }) => ({ passage, file, score })) }
  }
}
