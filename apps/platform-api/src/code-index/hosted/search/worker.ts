/**
 * A thread that answers questions to files of the code index (WIS-1, threads.ts). It holds the files open that were asked last, within the memory that it was given:
 * of an index the map and some pieces, of a graph a database on the disk that has no name there (it is unpacked into a file, opened, and its name is taken away at once,
 * so nothing of it is left when the thread ends, however that happens).
 */
import { Database } from 'bun:sqlite'
import { closeSync, openSync, unlinkSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createZstdDecompress } from 'node:zlib'
import { openPortableGraph, type PortableGraph } from '@nexgile/code-graph/portable'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import { PortableFormatError, PortableIndex } from '@nexgile/shared/codebase-index/portable'
import type { FromThread, LocalFile, ThreadAnswers, ThreadAsk, ThreadLimits, ToThread } from './messages.ts'
import { pathsIn } from './paths.ts'
import { FileProblem, Pieces, SealedFile } from './reader.ts'

declare const self: { onmessage: ((event: MessageEvent<ToThread>) => void) | null; postMessage(message: FromThread): void }

let limits: ThreadLimits = { memoryBytes: 64 * 1024 * 1024, folder: '.' }
/** Two thirds of the memory are for pieces, the rest for the maps of the indexes. */
const pieces = new Pieces(0)
const mapBytes = () => limits.memoryBytes / 3

interface OpenIndex { file: SealedFile; index: PortableIndex; bytes: number }
interface OpenGraph { graph: PortableGraph; database: Database; bytes: number }
/** The one that was used longest ago first. */
const indexes = new Map<string, OpenIndex>()
const graphs = new Map<string, OpenGraph>()
/** Bytes on the disk that unpacked graphs may take, and how many are open. */
const GRAPHS_BYTES = 2 * 1024 ** 3
const GRAPHS_OPEN = 8
/** A question about uses names the files whose text it needs, and is asked again when they are there. */
const TEXT_ROUNDS = 6

function closeIndex(id: string): void {
  indexes.get(id)?.file.close()
  indexes.delete(id)
}
function closeGraph(id: string): void {
  graphs.get(id)?.database.close()
  graphs.delete(id)
}
/** Closes what was used longest ago until the rest fits; the last one stays however large it is. */
function shrink<T extends { bytes: number }>(open: Map<string, T>, maxBytes: number, most: number, close: (id: string) => void): void {
  let bytes = 0
  for (const one of open.values()) bytes += one.bytes
  for (const [id, one] of open) {
    if (open.size === 1 || (bytes <= maxBytes && open.size <= most)) return
    bytes -= one.bytes
    close(id)
  }
}

async function indexOf(file: LocalFile): Promise<PortableIndex> {
  const held = indexes.get(file.id)
  if (held) {
    indexes.delete(file.id)
    indexes.set(file.id, held)
    return held.index
  }
  const source = new SealedFile(file, pieces)
  try {
    const index = await PortableIndex.open(source)
    indexes.set(file.id, { file: source, index, bytes: index.memoryBytes })
    shrink(indexes, mapBytes(), Number.POSITIVE_INFINITY, closeIndex)
    return index
  } catch (error) {
    source.close()
    throw error
  }
}

async function graphOf(file: LocalFile): Promise<PortableGraph> {
  const held = graphs.get(file.id)
  if (held) {
    graphs.delete(file.id)
    graphs.set(file.id, held)
    return held.graph
  }
  const source = new SealedFile(file, pieces)
  const plain = join(limits.folder, `graph-${crypto.randomUUID()}.tmp`)
  let bytes = 0
  let database: Database | null = null
  try {
    const fd = openSync(plain, 'wx', 0o600)
    try {
      for await (const piece of Readable.from(source.whole()).pipe(createZstdDecompress())) {
        bytes += (piece as Buffer).length
        writeSync(fd, piece as Buffer)
      }
    } finally {
      closeSync(fd)
    }
    database = new Database(plain, { readonly: true })
    const graph = openPortableGraph(database as never)
    graphs.set(file.id, { graph, database, bytes })
    shrink(graphs, GRAPHS_BYTES, GRAPHS_OPEN, closeGraph)
    return graph
  } catch (error) {
    database?.close()
    const code = (error as { graphCode?: string }).graphCode
    if (code === 'other_version') throw new FileProblem('other_version')
    if (code === 'not_portable' || (error as Error).name === 'SQLiteError') throw new FileProblem('broken')
    throw error
  } finally {
    source.close()
    try {
      unlinkSync(plain)
    } catch {
      // it was never made, or this system keeps the name of an open file: then it goes with the folder
    }
  }
}

/** A file as a person reads it, in whatever character set it is. */
async function textOf(index: PortableIndex, path: string): Promise<{ text: string | null; size: number } | null> {
  const file = await index.file(path)
  if (!file) return null
  const { codePage, plainFiles } = index.codeRules
  return { text: file.bytes && (plainFiles ? file.bytes.toString('utf8') : (decodeSource(file.bytes, codePage)?.text ?? null)), size: file.size }
}

async function answer(ask: ThreadAsk): Promise<ThreadAnswers[ThreadAsk['do']]> {
  if (Date.now() > ask.until) throw new FileProblem('time')
  if (ask.do === 'uses') {
    const graph = await graphOf(ask.file)
    const index = ask.texts && (await indexOf(ask.texts))
    const texts = new Map<string, string | null>()
    for (let round = 1; ; round++) {
      const missing = new Set<string>()
      const found = graph.usesOf(ask.question, (path) => {
        if (!texts.has(path)) missing.add(path)
        return texts.get(path) ?? null
      })
      if (missing.size === 0 || !index || round === TEXT_ROUNDS) return found
      // as the engine reads them in a workspace
      for (const path of missing) texts.set(path, (await index.file(path))?.bytes?.toString('utf8') ?? null)
    }
  }
  const index = await indexOf(ask.file)
  if (ask.do === 'names') return index.names(ask.text, ask.limit)
  if (ask.do === 'file') return textOf(index, ask.path)
  if (ask.do === 'paths') return pathsIn(await index.paths(), ask.question)
  if (ask.do === 'words') return index.search(ask.query, ask.options)
  const { hits, words } = await index.rank(ask.query, ask.options)
  return { hits, words: words.length }
}

self.onmessage = ({ data }) => {
  if ('limits' in data) {
    limits = data.limits
    pieces.maxBytes = (limits.memoryBytes * 2) / 3
    return
  }
  if ('drop' in data) {
    for (const id of data.drop) {
      closeIndex(id)
      closeGraph(id)
    }
    return
  }
  const { n } = data
  answer(data).then(
    (answer) => self.postMessage({ n, answer }),
    (error: unknown) => {
      const problem = error instanceof FileProblem ? error.problem : error instanceof PortableFormatError ? (error.reason === 'other_version' ? 'other_version' : 'broken') : 'failed'
      // The words of an error can hold a piece of the code: its kind says enough
      self.postMessage({ n, problem, ...(problem === 'failed' ? { detail: error instanceof Error ? error.name : 'error' } : {}) })
    },
  )
}
