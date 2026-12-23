/**
 * The job `knowledge.pictures` `{ fileId }` (DRD-8): a file's text again, with the descriptions of its pictures as they
 * are now. A person confirmed one, corrected it or took it away; the file is converted from its stored bytes and its
 * chunks are replaced in one transaction, so search finds the words within seconds and the file stays `ready`.
 *
 * - A file that is being converted already gets them there (`ingest.ts` `storeConversion`): this job leaves it alone.
 * - A file that cannot be converted any more, or whose secrets would refuse it now (DRD-9), keeps its text; the description waits for the next conversion. A converter
 *   that does not answer fails the attempt, and PLT-02 tries it again.
 */
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { ExtractError } from '../extractor.ts'
import { hideInFile, SecretsRefused } from '../hide-secrets.ts'
import { LARGE_FILE_BYTES, storeConversion, type ConversionPlaces, type IngestDeps } from '../ingest.ts'
import { readAgain, storedLimit } from '../long-files.ts'
import { OriginalAway, readOriginal } from '../originals.ts'
import { INGEST_MAX_ATTEMPTS, PICTURES_JOB } from '../queue.ts'
import { pictureFile } from './store.ts'

export interface PicturesDeps extends Pick<IngestDeps, 'extractor' | 'scans' | 'long' | 'originals'> {
  objects: Pick<IngestDeps['objects'], 'read'>
  config: Pick<IngestDeps['config'], 'fileMaxBytes'>
}

export type PicturesOutcome = 'stored' | 'skipped' | 'kept'

export function createPicturesHandler(deps: PicturesDeps | (() => PicturesDeps), places: ConversionPlaces) {
  const get = typeof deps === 'function' ? deps : () => deps

  return async function describe(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal'>): Promise<PicturesOutcome> {
    const d = get()
    const { orgId } = ctx
    const { fileId } = payload
    if (!orgId || typeof fileId !== 'string') throw new TypeError(`${PICTURES_JOB}: payload needs fileId`)
    const file = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const now = await pictureFile(tx, fileId)
        if (now?.status !== 'ready' || now.pictures.length === 0) return null
        const rows = await tx.named('knowledge.pictures.object')<{ objectId: string | null; isAtSource: boolean; sizeBytes: number }>`
          select object_id as "objectId", original_ref is not null as "isAtSource", size_bytes::float8 as "sizeBytes" from knowledge_versions where file_id = ${fileId} and org_id = ${orgId} and version = ${now.version}`
        const [stored] = rows
        return stored && (stored.objectId || stored.isAtSource) ? { ...now, objectId: stored.objectId, sizeBytes: stored.sizeBytes } : null
      },
      { name: 'knowledge.pictures.load', files: 'platform' },
    )
    if (!file) return 'skipped'
    const release = await places.take({ large: file.sizeBytes > LARGE_FILE_BYTES })
    try {
      const bytes = await readOriginal(d, ctx.db, { orgId, fileId, version: file.version, objectId: file.objectId }, { maxBytes: storedLimit(d), size: file.sizeBytes, signal: ctx.signal })
      const own = hideInFile(await readAgain(d, orgId, bytes, file.contentType, ctx.signal))
      if (own.refuse) throw new SecretsRefused(own.refuse)
      const stored = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          const now = await pictureFile(tx, fileId, { lock: true })
          // deleted, a new version, or on its way through another conversion
          if (now?.status !== 'ready' || now.version !== file.version || now.pictures.length === 0) return null
          return storeConversion(tx, { fileId, version: file.version, projectId: now.projectId, contentType: now.contentType }, { ...own.read, hidden: own.hidden }, d.scans)
        },
        { name: 'knowledge.pictures.apply', files: 'platform' },
      )
      if (!stored) return 'skipped'
      ctx.log.info('Descriptions of pictures are in the text of a knowledge file', { event: 'knowledge.pictures_stored', file_id: fileId, version: file.version, described: stored.described, chunks: stored.chunks })
      return 'stored'
    } catch (err) {
      // SRC-11: the next sync reads an original that changed, with the descriptions as they are then
      const isOther = err instanceof OriginalAway && (err.problem === 'changed' || err.problem === 'gone')
      if (!(err instanceof ExtractError || err instanceof SecretsRefused || isOther)) throw err
      ctx.log.warn('A knowledge file could not be read again for its pictures and keeps its text', { event: 'knowledge.pictures_kept', file_id: fileId, version: file.version, reason: err instanceof SecretsRefused ? 'refused' : err instanceof OriginalAway ? err.problem : err.reason })
      return 'kept'
    } finally {
      release()
    }
  }
}

/** Registers `knowledge.pictures`; `places` are the ones uploads are converted in. */
export function registerPicturesJob(registry: JobRegistry, deps: PicturesDeps | (() => PicturesDeps), places: ConversionPlaces): void {
  const describe = createPicturesHandler(deps, places)
  registry.register(PICTURES_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001' },
    maxAttempts: INGEST_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      await describe(payload, ctx)
    },
  })
}
