/** DPH-8: a page of a PDF that somebody attached to a chat, as a picture, for the agent and for the person who opens the marked page. The converter draws it each time; nothing is kept. */
import { imageInfo, type ImageInfo } from '@nexgile/file-readers/image-info'
import { pageKey } from '@nexgile/file-readers/pictures'
import type { AppDeps } from '../../http/deps.ts'
import { ExtractError, extractorFor, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { conversionPlaces, LARGE_FILE_BYTES } from '../../knowledge/ingest.ts'

const PDF = 'application/pdf'
/** At once in one instance: drawing takes a converter each. */
const PLACES = 2

type Reader = (orgId: string, file: { objectId: string; sizeBytes: number }, page: number, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; info: ImageInfo } | 'cannot_show' | null>
const READERS = new WeakMap<AppDeps, Reader>()

/** The page as a PNG file; null when the file has no such page. */
export const attachedPage = (deps: AppDeps, ...of: Parameters<Reader>): ReturnType<Reader> => {
  const known = READERS.get(deps)
  if (known) return known(...of)
  const places = conversionPlaces(() => PLACES)
  let extractor: KnowledgeExtractor | null = null
  const read: Reader = async (orgId, { objectId, sizeBytes }, page, signal) => {
    const release = await places.take({ large: sizeBytes > LARGE_FILE_BYTES })
    try {
      extractor ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge)
      const file = new Uint8Array(await new Response(await deps.objects.read(orgId, objectId)).arrayBuffer())
      const bytes = await extractor.picture(file, PDF, pageKey(page), signal ? { signal } : {})
      const info = bytes && imageInfo(bytes)
      return info ? { bytes, info } : null
    } catch (err) {
      if (err instanceof ExtractError) return 'cannot_show'
      throw err
    } finally {
      release()
    }
  }
  READERS.set(deps, read)
  return read(...of)
}
