/**
 * One picture inside a file (DRD-8), for the person who describes it and for the agent that may look at it. The
 * file's bytes go through the converter each time; nothing is kept. At most `PLACES` at once in one instance.
 */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { extractorFor, type KnowledgeExtractor } from '../extractor.ts'
import { versionObject } from '../files.ts'
import { imageInfo, type ImageInfo } from '@nexgile/file-readers/image-info'
import { conversionPlaces, LARGE_FILE_BYTES } from '../ingest.ts'
import { longFilesOf, storedLimit } from '../long-files.ts'
import { readOriginal } from '../originals.ts'

const PLACES = 2
/** SRC-11: how long a person, or the agent, waits for a file that is at its source. */
export const ANSWER_MS = 20_000

/** Where a picture is. */
export interface PictureSource {
  fileId: string
  version: number
  /** Null: the file is at its source (SRC-11). */
  objectId: string | null
  contentType: string
  sizeBytes: number
  key: string
}

/** Where the bytes of the version are that the picture is in (404 when they are gone, 409 while nobody may read them). */
export async function pictureSource(tx: OrgTx, file: { id: string; version: number }, key: string): Promise<PictureSource> {
  const { objectId, contentType, sizeBytes } = await versionObject(tx, file.id, file.version, { atSource: true })
  return { fileId: file.id, version: file.version, objectId, contentType, sizeBytes, key }
}

/** Reads a picture; null for one that no browser and no model can show. An `OriginalAway` when the source did not give the file. */
export type PictureReader = (orgId: string, source: PictureSource, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; info: ImageInfo } | null>

const READERS = new WeakMap<AppDeps, PictureReader>()

export function pictureReader(deps: AppDeps): PictureReader {
  const known = READERS.get(deps)
  if (known) return known
  const places = conversionPlaces(() => PLACES)
  let extractor: KnowledgeExtractor | null = null
  const read: PictureReader = async (orgId, { fileId, version, objectId, contentType, sizeBytes, key }, signal) => {
    const release = await places.take({ large: sizeBytes > LARGE_FILE_BYTES })
    try {
      extractor ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge)
      const maxBytes = storedLimit({ config: deps.config.knowledge, long: longFilesOf(deps) })
      const file = await readOriginal(deps, deps.db, { orgId, fileId, version, objectId }, { maxBytes, size: sizeBytes, timeoutMs: ANSWER_MS, ...(signal ? { signal } : {}) })
      const bytes = await extractor.picture(file, contentType, key, signal ? { signal } : {})
      const info = bytes && imageInfo(bytes)
      return info ? { bytes, info } : null
    } finally {
      release()
    }
  }
  READERS.set(deps, read)
  return read
}
