/**
 * One picture inside a stored file (DRD-8), for the person who describes it and for the agent that may look at it. The
 * file's bytes go through the converter each time; nothing is kept. At most `PLACES` at once in one instance.
 */
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { extractorFor, type KnowledgeExtractor } from '../extractor.ts'
import { versionObject } from '../files.ts'
import { imageInfo, type ImageInfo } from '../image-info.ts'
import { conversionPlaces, readAll } from '../ingest.ts'

const PLACES = 2

/** Where a picture is. */
export interface PictureSource {
  objectId: string
  contentType: string
  key: string
}

/** The stored bytes of the version the picture is in (404 when they are gone, 409 while nobody may read them). */
export async function pictureSource(tx: OrgTx, file: { id: string; version: number }, key: string): Promise<PictureSource> {
  const { objectId, contentType } = await versionObject(tx, file.id, file.version)
  return { objectId, contentType, key }
}

/** Reads a picture; null for one that no browser and no model can show. */
export type PictureReader = (orgId: string, source: PictureSource, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; info: ImageInfo } | null>

const READERS = new WeakMap<AppDeps, PictureReader>()

export function pictureReader(deps: AppDeps): PictureReader {
  const known = READERS.get(deps)
  if (known) return known
  const places = conversionPlaces(() => PLACES)
  let extractor: KnowledgeExtractor | null = null
  const read: PictureReader = async (orgId, { objectId, contentType, key }, signal) => {
    const release = await places.take()
    try {
      extractor ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge)
      const file = await readAll(await deps.objects.read(orgId, objectId), deps.config.knowledge.fileMaxBytes)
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
