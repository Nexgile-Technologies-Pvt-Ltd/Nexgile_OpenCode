/** Saves a version of a project as one file (FLW-8). The row about it is written before the file goes out: afterwards nobody can say where it is. */
import type { Db } from '@nexgile/db'
import type { StudioFileKind, StudioFileSecrets } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { packageReading } from '../reading/index.ts'
import { knownVersion, openProject, type StudioActor, type StudioEnv } from './service.ts'
import { readFiles } from './store.ts'

const PLACES = 20

export async function downloadVersion(
  env: StudioEnv, db: Pick<Db, 'withOrg'>, actor: StudioActor & { userId: string }, { orgId, projectId, version }: { orgId: string; projectId: string; version: number }, as: StudioFileKind,
): Promise<{ name: string; file: Uint8Array }> {
  const by = { userId: actor.userId, name: 'studio.versions.download' }
  const { title, files } = await db.withOrg(
    orgId,
    async (tx) => {
      const project = await openProject(tx, projectId)
      await knownVersion(tx, projectId, version)
      return { title: project.title, files: (await readFiles(tx, projectId, version, null, { notes: true })).map(({ path, content }): [string, string] => [path, content]) }
    },
    by,
  )
  // the connection is free while the files are packed
  const saved = await packageReading().asFile({ files, as })
  if (!saved) throw new ApiError('unavailable', 'This project could not be made into a file. Try again in a moment.', { details: { reason: 'packing_unavailable' } })
  if (!saved.ok && saved.why === 'secret') {
    const { places } = saved
    const details: StudioFileSecrets = { reason: 'secret', files: places.slice(0, PLACES), total: places.length }
    throw new ApiError('conflict', `Something in ${places[0]!.path}, line ${places[0]!.line}, looks like a key or a password. Take it out first: whoever gets the file could use it.`, { details })
  }
  if (!saved.ok) throw new ApiError('validation_failed', saved.message, { details: { reason: 'cannot_pack' } })
  await db.withOrg(
    orgId,
    (tx) => env.audit.record({ orgId, actor: actor.audit, action: 'studio.version.downloaded', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details: { version, as, files: files.length, sizeBytes: saved.file.length } }, tx),
    by,
  )
  return { name: `${[saved.name ?? title.slice(0, 80), saved.version, `v${version}`].filter((part) => part !== null).join('-')}.${as}`, file: saved.file }
}
