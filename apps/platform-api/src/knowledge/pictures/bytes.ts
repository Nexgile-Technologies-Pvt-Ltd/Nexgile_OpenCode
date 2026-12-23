/**
 * One picture inside a stored file (DRD-8), for the person who describes it and for the agent that may look at it. The
 * file's bytes go through the converter each time; nothing is kept. At most `PLACES` at once in one instance.
 */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { extractorFor, type KnowledgeExtractor } from '../extractor.ts'
import { versionObject } from '../files.ts'
import { imageInfo, type ImageInfo } from '../image-info.ts'
import { conversionPlaces, LARGE_FILE_BYTES, readAll } from '../ingest.ts'
import { longFilesOf, storedLimit } from '../long-files.ts'

const PLACES = 2

/** Where a picture is. */
export interface PictureSource {
  objectId: string
  contentType: string
  sizeBytes: number
  key: string
}

/** The stored bytes of the version the picture is in (404 when they are gone, 409 while nobody may read them). */
export async function pictureSource(tx: OrgTx, file: { id: string; version: number }, key: string): Promise<PictureSource> {
  const { objectId, contentType, sizeBytes } = await versionObject(tx, file.id, file.version)
  return { objectId, contentType, sizeBytes, key }
}

/** Reads a picture; null for one that no browser and no model can show. */
export type PictureReader = (orgId: string, source: PictureSource, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; info: ImageInfo } | null>

const READERS = new WeakMap<AppDeps, PictureReader>()

export function pictureReader(deps: AppDeps): PictureReader {
  const known = READERS.get(deps)
  if (known) return known
  const places = conversionPlaces(() => PLACES)
  let extractor: KnowledgeExtractor | null = null
  const read: PictureReader = async (orgId, { objectId, contentType, sizeBytes, key }, signal) => {
    const release = await places.take({ large: sizeBytes > LARGE_FILE_BYTES })
    try {
      extractor ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge)
      const file = await readAll(await deps.objects.read(orgId, objectId), storedLimit({ config: deps.config.knowledge, long: longFilesOf(deps) }), sizeBytes)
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
