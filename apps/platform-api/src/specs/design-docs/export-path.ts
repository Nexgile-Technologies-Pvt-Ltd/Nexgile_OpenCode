/**
 * Where a system design document is exported (SPC-09 step 3), checked when the document is made or changed, not only
 * when SPC-13 exports it:
 *
 * - SPC-13's safe path rules (`unsafePathReason`: at most 400 characters, relative, no `..`, `.` or empty segment, no
 *   backslash or control character, no `.git` segment, not under `.github/`), no character that turns the text around
 *   (SEC-013: `dm.\u202Egnp.md` reads as another file in every list), a name ending in `.md`, and not under
 *   the repository's specs folder nor the folders of the features and the skills (that is where those documents go: two
 *   would write one file). Otherwise 422 `path_not_allowed` naming the path and the reason.
 * - Unique per repository: another system design document (deleted ones too, for the 30 days they can come back)
 *   with the same path in the same repository, or one without a repository (which every export takes), or a product
 *   or steering document whose file (`<steering_root>/<name>.md`) is that path, is 409 `export_path_taken`. Capitals do
 *   not count: on Windows and macOS `docs/API.md` and `docs/api.md` are one file.
 *
 * The repository is one connected to the project (404 otherwise, another organisation's included); without one the
 * default roots (`.nexgile/specs`, `.nexgile/steering`) apply.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { BIDI_CONTROLS, REPO_SYNC_LIMITS } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import { FEATURES_ROOT, featureFilePath } from '@nexgile/spec-model/features'
import { defaultDesignExportPath } from '@nexgile/spec-model/project-docs'
import { SKILLS_ROOT, skillFilePath } from '@nexgile/spec-model/skills'
import { importsLastSql } from './link-repository.ts'
import { ApiError } from '../../http/errors.ts'
import { unsafePathReason } from '../repo-sync/paths.ts'
import { DEFAULT_SPECS_ROOT, DEFAULT_STEERING_ROOT } from '../store.ts'

/** What places a document's file in the repository. */
export interface PathDocument {
  kind: SpecDocumentKind
  name: string | null
  /** The slug of a spec's document; null for a project document. */
  specSlug: string | null
  exportPath: string | null
}

/** The file of a document in the repository (SPC-13's layout); null for a project document without a name. */
export function documentFilePath(roots: Pick<DesignRoots, 'specsRoot' | 'steeringRoot'>, d: PathDocument): string | null {
  if (d.specSlug) return `${roots.specsRoot}/${d.kind === 'contract' ? contractPath(d.specSlug, d.name ?? '') : `${d.specSlug}/${d.kind}.md`}`
  if (d.kind === 'system_design') return d.exportPath ?? (d.name ? defaultDesignExportPath(roots.steeringRoot, d.name) : null)
  if (!d.name) return null
  if (d.kind === 'product' || d.kind === 'steering') return `${roots.steeringRoot}/${d.name}.md`
  if (d.kind === 'feature') return featureFilePath(d.name)
  if (d.kind === 'skill') return skillFilePath(d.name)
  return null
}

export interface DesignRoots {
  /** The connected repository (`spec_project_repositories.id`); null when the project has none. */
  repositoryId: string | null
  specsRoot: string
  steeringRoot: string
}

/** Why `path` cannot be a system design document's export path in a repository with these roots, or null. */
export function designExportPathProblem(path: string, roots: Pick<DesignRoots, 'specsRoot'>): string | null {
  const unsafe = unsafePathReason(path)
  if (unsafe) return unsafe
  if (BIDI_CONTROLS.test(path)) return 'holds a character that makes it read differently'
  if (!path.endsWith('.md') || path.split('/').at(-1) === '.md') return 'does not name a .md file'
  const under = (root: string) => path.toLowerCase().startsWith(`${root.toLowerCase()}/`)
  if (under(roots.specsRoot)) return 'is under the specs folder'
  if (under(FEATURES_ROOT)) return 'is under the folder of the features'
  if (under(SKILLS_ROOT)) return 'is under the folder of the skills'
  return null
}

/** Throws 422 `path_not_allowed` naming the path and the reason (see the file comment). */
export function assertDesignExportPath(path: string, roots: Pick<DesignRoots, 'specsRoot'>): void {
  const reason = designExportPathProblem(path, roots)
  if (reason) {
    const shown = path.slice(0, REPO_SYNC_LIMITS.pathChars)
    throw new ApiError('path_not_allowed', `A system design document cannot be exported to ${JSON.stringify(shown)}: it ${reason}.`, { details: { path: shown, reason } })
  }
}

/**
 * The roots of the project's connected repository `repositoryId`, or of its first connected repository when none is
 * given (the defaults when it has none). 404 for an id that is not one of the project's. Where a document's file stands does not
 * depend on who reads: a guest, and somebody with a part, are shown no repository.
 */
export async function designRoots(tx: OrgTx, projectId: string, repositoryId?: string | null): Promise<DesignRoots> {
  const rows = await wholeProject(
    tx,
    () => tx.named('specs.design_docs.roots')<{ id: string; specsRoot: string; steeringRoot: string }>`
      select id, specs_root as "specsRoot", steering_root as "steeringRoot" from spec_project_repositories
      where org_id = ${tx.orgId} and project_id = ${projectId} and (${repositoryId ?? null}::uuid is null or (id = ${repositoryId ?? null}::uuid and not ${importsLastSql(tx)}))
      order by ${importsLastSql(tx)}, created_at, id limit 1`,
  )
  const row = rows[0]
  if (!row) {
    if (repositoryId) throw new ApiError('not_found', 'The repository is not connected to this project.')
    return { repositoryId: null, specsRoot: DEFAULT_SPECS_ROOT, steeringRoot: DEFAULT_STEERING_ROOT }
  }
  return { repositoryId: row.id, specsRoot: row.specsRoot, steeringRoot: row.steeringRoot }
}

/** The roots of the project's first connected repository as JSON (`specsRoot`, `steeringRoot`), null without one, for a statement that reads more of the project. */
export const firstRootsSql = (tx: OrgTx, projectId: string) => tx.fragment`
  (select jsonb_build_object('specsRoot', specs_root, 'steeringRoot', steering_root) from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId}
   order by ${importsLastSql(tx)}, created_at, id limit 1)`
export const DEFAULT_ROOTS: Pick<DesignRoots, 'specsRoot' | 'steeringRoot'> = { specsRoot: DEFAULT_SPECS_ROOT, steeringRoot: DEFAULT_STEERING_ROOT }

/** The export path a request names, or the default `<steering_root>/design-<name>.md`. */
export const exportPathOf = (roots: DesignRoots, name: string, requested: string | undefined): string => requested ?? defaultDesignExportPath(roots.steeringRoot, name)

/**
 * Whether another document of the project already writes `path` into the repository (see the file comment).
 * `exceptId` is the document being changed.
 */
export async function exportPathTaken(tx: OrgTx, projectId: string, roots: DesignRoots, path: string, exceptId: string | null): Promise<boolean> {
  const rows = await wholeProject(
    tx,
    () => tx.named('specs.design_docs.export_path_taken')`
      select 1 from spec_documents d
      left join spec_project_repositories r on r.org_id = d.org_id and r.id = d.repository_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null
        and (${exceptId}::uuid is null or d.id <> ${exceptId}::uuid)
        and (
          (d.kind = 'system_design'
            and lower(coalesce(d.export_path, coalesce(r.steering_root, ${DEFAULT_STEERING_ROOT}) || '/design-' || d.name || '.md')) = lower(${path})
            and (d.repository_id is null or ${roots.repositoryId}::uuid is null or d.repository_id = ${roots.repositoryId}::uuid))
          or (d.kind in ('product', 'steering') and lower(${roots.steeringRoot} || '/' || d.name || '.md') = lower(${path}))
        )
      limit 1`,
  )
  return rows.length > 0
}

/** BIG-1: every path that a document of the project is written to, in lower case: for many new documents at once, in a project whose repository is that of `roots` or none. */
export async function exportPathsTaken(tx: OrgTx, projectId: string, roots: DesignRoots): Promise<Set<string>> {
  const rows = await wholeProject(
    tx,
    () => tx.named('specs.design_docs.export_paths_taken')<{ path: string }>`
      select lower(case when d.kind = 'system_design' then coalesce(d.export_path, coalesce(r.steering_root, ${DEFAULT_STEERING_ROOT}) || '/design-' || d.name || '.md') else ${roots.steeringRoot} || '/' || d.name || '.md' end) as path
      from spec_documents d left join spec_project_repositories r on r.org_id = d.org_id and r.id = d.repository_id
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind in ('system_design', 'product', 'steering')`,
  )
  return new Set(rows.map((r) => r.path))
}

export const exportPathTakenError = (path: string) => new ApiError('export_path_taken', undefined, { details: { path: path.slice(0, REPO_SYNC_LIMITS.pathChars) } })
