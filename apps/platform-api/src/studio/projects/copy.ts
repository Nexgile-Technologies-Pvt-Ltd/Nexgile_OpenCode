/**
 * A new project from a version of another one (#1684): for a project that has as many versions as it can have, and for whoever wants to
 * change a process without touching the one that works. It begins with the files alone. Releases, tests, tries and chats stay where they are,
 * and what stands in the business map of the package has to be approved here again. The copy of a project that only some people see is for its
 * maker alone at first, whatever they ask for (ORG-1). The copy of a project of a unit belongs to that unit too, unless its maker names another
 * place or may not make projects there (`unitForNew`, ORG-3).
 *
 * Whoever makes the copy did not write its words. So everybody who changed the files since the last release of the first project counts as a
 * writer of version 1, and none of them can approve the release of the copy (STU-8).
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioProject, StudioProjectAccessKind } from '@nexgile/platform-client'
import { writersSinceRelease } from '../releases/service.ts'
import { createProject, knownVersion, openProject, type StudioActor, type StudioEnv } from './service.ts'
import { readFiles } from './store.ts'
import { findOrigin, setOrigin } from '../store/store.ts'
import { copyUses } from '../texts/store.ts'

export async function copyProject(env: StudioEnv, tx: OrgTx, actor: StudioActor, from: { projectId: string; version: number }, { access, unitId, ...about }: { title: string; description: string; message: string; access?: StudioProjectAccessKind | undefined; unitId?: string | null | undefined }): Promise<StudioProject> {
  const first = await openProject(tx, from.projectId)
  await knownVersion(tx, from.projectId, from.version)
  const files = (await readFiles(tx, from.projectId, from.version, null, { notes: true })).map(({ path, content }) => ({ path, content }))
  const writtenBy = await writersSinceRelease(tx, from.projectId, from.version)
  const copy = await createProject(env, tx, actor, { ...about, files }, { writtenBy, copiedFrom: from, access: first.access === 'people' ? 'people' : access, unitId, unitOf: first.unitId })
  // a newer version in the app store is news for the copy too
  const origin = await findOrigin(tx, from.projectId)
  if (origin) await setOrigin(tx, copy.id, origin, new Date(env.now()))
  // and so is a newer version of a shared text that somebody changed in the first project
  await copyUses(tx, from.projectId, copy.id, new Date(env.now()))
  return copy
}
