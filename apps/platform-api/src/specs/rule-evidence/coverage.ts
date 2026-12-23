/**
 * RUL-1 step 6: how many of a document's files hold evidence, for information only: a file that no rule of a feature
 * rests on is one whose rules may still be missing.
 *
 * A document's files are those its code links cover (a link to a file, or to a folder above it), as the code coverage
 * counts them (`design-docs/coverage.ts`: the repository's own code at its default branch head, without its tests). A file holds evidence
 * when a source of the document that counts has its lines there; of lines that a push changed, when what stands in
 * their place is there; not when a push took them away. Only file names are answered, never code. RPO-10: of a document about
 * a release the files are those of the release, at what it names in each repository.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type DocumentCodeFiles } from '@nexgile/platform-client'
import { exclusionsOf, headCode, isCodeFile, readProject, releaseCode, releaseCoverageErrorOf, unreadable, type CoverageEnv, type CoverageExclusions, type CoverageTree } from '../design-docs/coverage.ts'
import { releaseOfDocument } from '../design-docs/document-release.ts'
import { targetsCovering } from '../design-docs/linking.ts'

/** The code files of a tree that links to these files and folders cover, in order. Pure. */
export function filesOfLinks(tree: Pick<CoverageTree, 'files'>, targets: ReadonlySet<string>, excluded: CoverageExclusions): string[] {
  const out: string[] = []
  if (targets.size === 0) return out
  const whole = targets.has('')
  for (const [path, file] of tree.files) if ((whole || targetsCovering(path).some((t) => targets.has(t))) && isCodeFile(path, file, excluded)) out.push(path)
  return out.sort()
}

async function pathsWithEvidence(tx: OrgTx, documentId: string): Promise<Map<string, Set<string>>> {
  const rows = await tx.named('specs.rule_evidence.document_paths')<{ repositoryId: string; path: string }>`
    select distinct x.repository_id as "repositoryId", coalesce(x.now_path, x.path) as path
    from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id
    where x.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
      and x.repository_id is not null and x.state in ('unchecked', 'checked', 'changed')`
  const out = new Map<string, Set<string>>()
  for (const r of rows) out.set(r.repositoryId, (out.get(r.repositoryId) ?? new Set()).add(r.path))
  return out
}

/** The files of a document in each connected repository it links, with how many of them hold evidence. `releasesOn`: the kill switch `specs.code_releases`. */
export async function documentCodeFiles(env: CoverageEnv, orgId: string, document: { id: string; projectId: string }, opts: { releasesOn: boolean }): Promise<DocumentCodeFiles> {
  const { release, project, evidence } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const release = await releaseOfDocument(tx, document.id)
      return { release, project: await readProject(tx, document.projectId, undefined, release?.id ?? null), evidence: await pathsWithEvidence(tx, document.id) }
    },
    { name: 'specs.rule_evidence.document_files' },
  )
  const links = Map.groupBy(
    project.links.filter((l) => l.documentId === document.id && l.repositoryId !== null),
    (l) => l.repositoryId!,
  )
  const repositories = await Promise.all(
    project.repositories
      .filter((repo) => links.has(repo.id))
      .map(async (repo): Promise<DocumentCodeFiles['repositories'][number]> => {
        const unread = (error: NonNullable<DocumentCodeFiles['repositories'][number]['error']>) => ({ repositoryId: repo.id, fullName: repo.fullName, files: null, withEvidence: null, without: [], error })
        const at = release?.refs.get(repo.id)
        const why = unreadable(env, orgId, repo) ?? (release ? (!opts.releasesOn ? 'paused' : at ? null : release.deleted ? 'release_not_found' : 'release_without_code') : null)
        if (why) return unread(why)
        try {
          const { tree, code } = at ? await releaseCode(env, orgId, repo, at) : await headCode(env, orgId, repo, { stale: true })
          const files = filesOfLinks(tree, new Set(links.get(repo.id)!.map((l) => l.targetPath)), { ...exclusionsOf(project, repo), tests: true, code: code.of })
          const without = files.filter((path) => !evidence.get(repo.id)?.has(path))
          return { repositoryId: repo.id, fullName: repo.fullName, files: files.length, withEvidence: files.length - without.length, without: without.slice(0, REQUIREMENT_SOURCE_LIMITS.filesNamed), error: null }
        } catch (err) {
          const f = releaseCoverageErrorOf(err, env.now())
          env.logger.warn('The files of a document could not be read', { event: 'specs.rule_evidence.files_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
          return unread(f.error)
        }
      }),
  )
  return { repositories }
}
