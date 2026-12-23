/**
 * Reading a file of any length (DRD-12): the extractor answers it part by part (file-parts.ts), and what comes out is the
 * whole file, as `KnowledgeExtractor.extract` answers a short one. The ingest job keeps the parts of a long file in the
 * database on the way, so that a run that stops is followed by one that goes on; the jobs that read a stored file again do it
 * at once.
 *
 * Of one file KNOWLEDGE_LARGE_FILE_MAX_CHARS characters are kept, and `FILE_PARTS_MAX` parts; what comes after them is left
 * out, with the note `pages_left_out`, as is a part that cannot be read. A file is `failed` when no part of it can be read, or
 * when more than `STOPPED_MAX` parts stop the converter: each of them costs its whole time limit.
 */
import type { FlagService } from '../flags/flags.ts'
import type { KnowledgeConfig } from './config.ts'
import { ExtractError, ExtractUnavailable, type ExtractResult, type KnowledgeExtractor } from './extractor.ts'
import { FILE_PARTS_MAX, hasParts, isLargeFileType, resultOf, wholeFile, type FilePart, type PartsStart } from './file-parts.ts'
import type { KeptParts } from './part-store.ts'

/** Parts of a file that may stop the converter. */
export const STOPPED_MAX = 20
/** The jobs that read a stored file again give one this long. */
export const READ_AGAIN_MS = 4 * 60_000

export interface LongFileSettings {
  /** The kill switch `specs.knowledge_long_files`: while it is off, a file is read as a whole or not at all. */
  enabled(orgId: string): boolean
  /** KNOWLEDGE_LARGE_FILE_MAX_BYTES. */
  maxBytes: number
  /** KNOWLEDGE_LARGE_FILE_MAX_CHARS. */
  maxChars: number
}

export const longFilesOf = (deps: { config: { knowledge: KnowledgeConfig }; flags: Pick<FlagService, 'isEnabled'> }): LongFileSettings => ({
  enabled: (orgId) => deps.flags.isEnabled('specs.knowledge_long_files', { orgId }),
  maxBytes: deps.config.knowledge.largeFileMaxBytes,
  maxChars: deps.config.knowledge.largeFileMaxChars,
})

/** What the jobs that read stored files know of long ones; without `long` there are none. */
export interface WithLongFiles {
  config: Pick<KnowledgeConfig, 'fileMaxBytes'>
  long?: LongFileSettings | undefined
}

/** The most bytes that a file of this type may have. */
export const fileLimit = (d: WithLongFiles, orgId: string, contentType: string): number => (isLargeFileType(contentType) && d.long?.enabled(orgId) ? Math.max(d.config.fileMaxBytes, d.long.maxBytes) : d.config.fileMaxBytes)

/** The most bytes of a stored file: a large one stays readable while the kill switch is off. */
export const storedLimit = (d: WithLongFiles): number => Math.max(d.config.fileMaxBytes, d.long?.maxBytes ?? 0)

/** Whether files of this type are read part by part for the organisation. */
export const isReadInParts = (long: LongFileSettings | undefined, orgId: string, contentType: string): long is LongFileSettings => hasParts(contentType) && (long?.enabled(orgId) ?? false)

export interface ReadInParts<T> {
  maxChars: number
  signal: AbortSignal
  password?: string | undefined
  /** What an earlier run read. */
  kept?: KeptParts | null
  /** Called while parts are still to come, with the ones that are there; anything but null ends the reading with it. */
  between?: (start: PartsStart, parts: readonly FilePart[]) => Promise<T | null>
  /** What was kept belongs to another reading of the file (an older converter's), and is not used. */
  outdated?: () => Promise<void>
}

/** The whole file, or what `between` ended the reading with. `ExtractError` for one that cannot be read. */
export async function readInParts<T = never>(extractor: KnowledgeExtractor, bytes: Uint8Array, contentType: string, opts: ReadInParts<T>): Promise<ExtractResult | T> {
  const { maxChars, signal, password, kept, between, outdated } = opts
  const parts = [...(kept?.parts ?? [])]
  const before = parts.length
  let chars = parts.reduce((sum, p) => sum + p.markdown.length, 0)
  let start: PartsStart | null = null
  try {
    for await (const said of extractor.parts(bytes, contentType, { from: before + 1, signal, ...(password === undefined ? {} : { password }) })) {
      if ('total' in said) {
        start = said
        if (before > 0 && (kept?.total !== said.total || kept.converterVersion !== said.converterVersion)) {
          await outdated?.()
          return await readInParts(extractor, bytes, contentType, { ...opts, kept: null })
        }
        continue
      }
      if (!start) break
      chars += said.markdown.length
      if (chars > maxChars && parts.length > 0) break
      parts.push(said)
      const stopped = said.left === 'timeout' || said.left === 'too_large' ? parts.filter((p) => p.left === 'timeout' || p.left === 'too_large') : []
      if (stopped.length > STOPPED_MAX) throw new ExtractError(stopped[0]!.left as 'timeout' | 'too_large', start.personalData)
      if (parts.length >= FILE_PARTS_MAX || parts.length >= start.total) break
      const ended = await between?.(start, parts)
      if (ended !== undefined && ended !== null) return ended
    }
  } catch (err) {
    // an extract service from before DRD-12 reads whole files only
    if (err instanceof ExtractUnavailable && err.status === 404) return extractor.extract(bytes, contentType, { signal, ...(password === undefined ? {} : { password }) })
    throw err
  }
  if (!start) throw new ExtractUnavailable('the converter answered without the parts of the file')
  const [first] = parts
  if (first?.left && parts.every((p) => p.left)) throw new ExtractError(first.left, start.personalData)
  return resultOf(wholeFile(parts, contentType, start.total), contentType, start.personalData, { isLocked: password !== undefined, converterVersion: start.converterVersion })
}

/** A stored file read at once, for the jobs that read it again. */
export async function readAgain(d: { extractor: KnowledgeExtractor; long?: LongFileSettings | undefined }, orgId: string, bytes: Uint8Array, contentType: string, signal: AbortSignal): Promise<ExtractResult> {
  if (!isReadInParts(d.long, orgId, contentType)) return d.extractor.extract(bytes, contentType, { signal })
  const until = performance.now() + READ_AGAIN_MS
  return readInParts(d.extractor, bytes, contentType, {
    maxChars: d.long.maxChars,
    signal,
    between: (start) => (performance.now() > until ? Promise.reject(new ExtractError('timeout', start.personalData)) : Promise.resolve(null)),
  })
}
