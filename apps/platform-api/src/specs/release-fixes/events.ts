/**
 * RPO-14: what a push did to the list of fixes, in the project's activity as Nexgile's own (`specs.release_fixes.found`,
 * `.on_main`, `.taken_back`), one entry for each fix. A Releases page that is open reads its list again on it.
 */
import type { OrgTx } from '@nexgile/db'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { CoverageEnv } from '../design-docs/coverage.ts'

export interface ReleaseFixesEnv extends CoverageEnv {
  events: SpecsEventContext
}

/** Writes the entry in the change's own transaction, with ids only. */
export async function recordOfPush(tx: OrgTx, events: SpecsEventContext, fix: { id: string; projectId: string; repositoryId: string }, verb: 'specs.release_fixes.found' | 'specs.release_fixes.on_main' | 'specs.release_fixes.taken_back'): Promise<void> {
  await recordSpecsEvent(tx, events, {
    projectId: fix.projectId,
    verb,
    objectType: 'spec_project_repository',
    objectId: fix.repositoryId,
    source: 'system',
    actorUserId: null,
    data: { project_id: fix.projectId, fix_id: fix.id },
  })
}
