/**
 * RPO-10: the code a project's releases stand for (docs/specs/releases.md "Ask about the code of a release"): of each
 * release that is not deleted, its branch, tag or commit in the repositories that are still connected. What reads it:
 * the agent's tools (mcp/tools/code-releases.ts), its prompt, and the checks of a document that describes a release.
 * A frozen release that names the default branch stands for the commit which that had then (frozen-commits.ts).
 *
 * All of it is off while the kill switch `specs.code_releases` is.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReleaseState } from '@nexgile/platform-client'
import { codeReleaseName, isCodeReleaseRef, type CodeReleaseRef, type CodeReleaseRefType } from '@nexgile/shared/protocol'
import { readAt } from './frozen-commits.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export const CODE_RELEASES_FLAG = 'specs.code_releases'

/** A release's code in one repository. */
export interface ReleaseCodeAt {
  repositoryId: string
  fullName: string
  ref: CodeReleaseRef
  /**
   * The repository's default branch, when the release names it. `kept`: `ref` is the commit which it had when the release
   * was frozen. `moving`: the release is frozen and that commit is not known. `now`: the release is only planned.
   */
  branch: { name: string; at: 'kept' | 'moving' | 'now' } | null
  /** What folders and code links call it: `acme/shop@v5.0.3`. */
  name: string
}

export interface CodeRelease {
  id: string
  name: string
  state: ReleaseState
  code: ReleaseCodeAt[]
}

/** The releases of the project that name code, planned ones first, then the one frozen last. `only`: of these repositories. */
export async function releasesWithCode(tx: OrgTx, projectId: string, only?: ReadonlySet<string>): Promise<CodeRelease[]> {
  const at = readAt(tx)
  const rows = await tx.named('specs.releases.code')<{ id: string; name: string; state: ReleaseState; repositoryId: string; fullName: string; refType: CodeReleaseRefType; ref: string; named: string; isDefault: boolean }>`
    select r.id, r.name, r.state, g.id as "repositoryId", g.full_name as "fullName", ${at.type} as "refType", ${at.name} as ref, c.ref as named,
           (c.ref_type = 'branch' and c.ref = g.default_branch) is true as "isDefault"
    from spec_releases r
    join spec_release_repositories c on c.org_id = r.org_id and c.release_id = r.id
    join spec_project_repositories p on p.org_id = r.org_id and p.id = c.repository_id and p.project_id = r.project_id
    join repositories g on g.org_id = r.org_id and g.id = p.git_repository_id and g.removed_at is null
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is null
    order by r.frozen_at desc nulls first, r.created_at desc, r.id desc, ${nameOrder(tx, tx.fragment`g.full_name`)}`
  const releases = new Map<string, CodeRelease>()
  for (const r of rows) {
    const ref = { type: r.refType, name: r.ref }
    if (!isCodeReleaseRef(ref) || (only && !only.has(r.repositoryId))) continue
    const release = releases.get(r.id) ?? { id: r.id, name: r.name, state: r.state, code: [] }
    const branch = r.isDefault ? { name: r.named, at: ref.type === 'commit' ? ('kept' as const) : r.state === 'frozen' ? ('moving' as const) : ('now' as const) } : null
    release.code.push({ repositoryId: r.repositoryId, fullName: r.fullName, ref, branch, name: codeReleaseName(r.fullName, ref) })
    releases.set(r.id, release)
  }
  return [...releases.values()]
}

/**
 * The releases `wanted` can mean: the one with this id or name in any case, else those whose name has it as words of its
 * own (`5` and `v5` for "Release 5", not for "Release 15").
 */
export function releasesNamed<R extends Pick<CodeRelease, 'id' | 'name'>>(releases: readonly R[], wanted: string): R[] {
  const low = wanted.trim().toLowerCase()
  const exact = releases.find((r) => r.id === low) ?? releases.find((r) => r.name.toLowerCase() === low)
  if (exact) return [exact]
  const words = (s: string) => ` ${s.toLowerCase().replace(/\bv(?=\d)/g, '').split(/[^\p{L}\p{N}.]+/u).filter((w) => w && w !== 'release').join(' ')} `
  const asked = words(low)
  return asked.trim() ? releases.filter((r) => words(r.name).includes(asked)) : []
}
