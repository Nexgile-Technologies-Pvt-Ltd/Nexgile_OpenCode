/**
 * Downloads in the repository layout (SPC-13 step 7): a spec, or a whole project with its product, steering and
 * system design documents, as a zip whose paths and bytes are what an export would commit (layout.ts), with
 * `workflow.json` and `sources.json` (TRC-1). The roots are those of the project's first connected repository, or the defaults
 * (`.nexgile/specs`, `.nexgile/steering`) when none is connected.
 *
 * The secret check applies as for an export (422 `secret_in_export`, naming the file and line), an archive holds at
 * most 5,000 files and 50 MB (422 `limit_reached`), and every download is recorded (`specs.repo.downloaded`, with
 * counts and bytes, never the text). The zip's entries carry a fixed time, so the same documents give the same bytes.
 * A spec's document images are in its `assets/` folder, as an export writes them (SPC-17). The project's holds the pages of Knowledge too when
 * they are asked for (KNW-2).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { importsLastSql } from '../design-docs/link-repository.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT, REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import { savedName } from '@nexgile/spec-model/spec-names'
import { zipSync, type Zippable } from 'fflate'
import { ApiError } from '../../http/errors.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { TermsEnv } from '../terms.ts'
import { assertNoSecrets, assetBytes, assetFiles, exportFiles, exportImages } from './export.ts'
import type { LayoutFile } from './layout.ts'
import type { SourcesFileEnv } from './sources-file.ts'
import { loadSelection } from './store.ts'

/** 1980-01-01, the earliest time a zip entry holds: every entry gets it, so the bytes depend on the files only. */
const ZIP_TIME = new Date(1980, 0, 1)

/** The zip of `files` at their paths, deflated, with a fixed time on every entry. */
export function zipFiles(files: readonly { path: LayoutFile['path']; content: string | Uint8Array }[]): Uint8Array {
  const tree: Zippable = {}
  for (const f of files) tree[f.path] = [typeof f.content === 'string' ? new TextEncoder().encode(f.content) : f.content, { mtime: ZIP_TIME, level: 6 }]
  return zipSync(tree, { mtime: ZIP_TIME })
}

/** The project's first connected repository and its roots, or the defaults (an archive holds what an export to it would). */
export async function rootsOf(tx: OrgTx, projectId: string): Promise<{ id: string | null; specsRoot: string; steeringRoot: string }> {
  const rows = await tx.named('specs.repo_sync.roots')<{ id: string; specsRoot: string; steeringRoot: string }>`
    select id, specs_root as "specsRoot", steering_root as "steeringRoot" from spec_project_repositories
    where org_id = ${tx.orgId} and project_id = ${projectId} order by ${importsLastSql(tx)}, created_at, id limit 1`
  return rows[0] ?? { id: null, specsRoot: DEFAULT_SPECS_ROOT, steeringRoot: DEFAULT_STEERING_ROOT }
}

export interface ArchiveEnv {
  db: Db
  events: SpecsEventContext
  /** PLT-17's objects, for the documents' images (SPC-17); without it, image links are written as they are. */
  objects?: Pick<ObjectsService, 'read'>
  /** DSI-4: whether the project's terms go along as `glossary.md` (`specs.terms`). */
  terms?: TermsEnv
  /** TRC-1: whether a spec's sources go along as its `sources.json` (`specs.requirement_sources`). */
  sources?: SourcesFileEnv
}

export interface Archive {
  bytes: Uint8Array
  fileName: string
  projectId: string
}

/** One spec's archive (`<slug>.zip`), or the whole project's (`<project key>.zip`); 404 for a deleted spec or archived project. */
export async function buildArchive(env: ArchiveEnv, orgId: string, actor: SpecsChangeActor, of: { specId: string } | { projectId: string; knowledge?: boolean }): Promise<Archive> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      let projectId: string
      let specIds: string[] | null = null
      if ('specId' in of) {
        const rows = await tx.named('specs.repo_sync.archive.spec')<{ projectId: string }>`
          select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${of.specId} and deleted_at is null`
        if (!rows[0]) throw new ApiError('not_found')
        projectId = rows[0].projectId
        specIds = [of.specId]
      } else projectId = of.projectId
      const roots = await rootsOf(tx, projectId)
      const sel = await loadSelection(tx, projectId, { specIds, projectDocuments: specIds === null, knowledge: 'projectId' in of && of.knowledge === true, repositoryId: roots.id, ...(env.terms ? { terms: env.terms } : {}), ...(env.sources ? { sources: env.sources } : {}) })
      const images = env.objects ? await exportImages(tx, projectId, sel) : undefined
      const files = exportFiles(roots, sel, images)
      const assets = images ? assetFiles(roots, sel, files, images) : []
      assertNoSecrets(files)
      const imageBytes = env.objects && assets.length > 0 ? await assetBytes(env.objects, orgId, assets) : []
      const bytes = zipFiles([...files, ...assets.map((a, i) => ({ path: a.path, content: imageBytes[i]! }))])
      if (bytes.byteLength > REPO_SYNC_LIMITS.archiveBytes) {
        throw new ApiError('limit_reached', 'The archive is larger than 50 MB: download the specs one at a time, or leave out Knowledge.', { details: { limit: 'archive_bytes', max: REPO_SYNC_LIMITS.archiveBytes } })
      }
      await recordSpecsEvent(tx, env.events, {
        projectId,
        verb: 'specs.repo.downloaded',
        objectType: specIds ? 'spec' : 'spec_project',
        objectId: specIds ? specIds[0]! : projectId,
        ...(specIds ? { specId: specIds[0]! } : {}),
        source: actor.source,
        actorUserId: actor.userId,
        data: { what: specIds ? 'spec' : 'project', files: files.length + assets.length, bytes: bytes.byteLength },
      })
      const fileName = specIds ? `${savedName(sel.specs[0]!.slug, sel.specs[0]!.title)}.zip` : `${sel.project.key.toLowerCase()}.zip`
      return { bytes, fileName, projectId }
    },
    // its pictures come from the store one after the other, up to 50 MB
    { userId: actor.userId, name: 'specs.repo_sync.archive', silentMs: 5 * 60_000 },
  )
}
