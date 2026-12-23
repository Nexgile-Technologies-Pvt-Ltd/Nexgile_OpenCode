/**
 * RUL-1: the rows of `requirement_source_code` (migration 0196): the lines of a repository that a source of the kind
 * `code` names. Each goes with one row of `requirement_sources`, which holds its place in the document, its suggestion
 * and who named it. Apart from the check (check.ts), so that `requirement-sources.ts` can use it without a cycle.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type CodeSourceState, type RequirementSourceCode } from '@nexgile/platform-client'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { importedFileUrl, repositoryUrlSql } from '../code-imports/address.ts'

const L = REQUIREMENT_SOURCE_LIMITS
/** What `requirement_source_code.lines` holds at most: masking a credential can make the text longer. */
export const CODE_LINES_MAX_CHARS = L.codeChars + 1000

/** What a checked source of the kind `code` stores. */
export interface CheckedCode {
  /** The project's connection; null for a repository that is not connected here (an import). */
  repositoryId: string | null
  repository: string
  path: string
  lineFrom: number
  lineTo: number
  /** Null while it was not named and the host has not answered: the check takes the head of the default branch. */
  commit: string | null
  blob: string | null
  routine: string | null
  part: string | null
  /** The file's own lines, credentials masked; of an unchecked one what was copied, or null. */
  text: string | null
  state: CodeSourceState
  checkedAt: Date | null
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** `src/billing/refund.ts:84-97`: what a list shows of it; a long path loses its start. */
export function codeLabel(code: Pick<CheckedCode, 'path' | 'lineFrom' | 'lineTo'>): string {
  const label = `${code.path}:${code.lineFrom}${code.lineTo > code.lineFrom ? `-${code.lineTo}` : ''}`
  const chars = Array.from(label)
  return chars.length > L.labelChars ? `…${chars.slice(chars.length - L.labelChars + 1).join('')}` : label
}

/**
 * What makes two of them the same: the repository, the file, the lines and their words. The commit does not: the same
 * lines read again at a later commit are no second source.
 */
export function codeIdentity(code: Pick<CheckedCode, 'repository' | 'path' | 'lineFrom' | 'lineTo' | 'text'>): string {
  const parts = [code.repository.toLowerCase(), code.path, code.lineFrom, code.lineTo, codeSigns(code.text ?? '')]
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(parts)).digest('hex')
}

export async function insertCode(tx: OrgTx, sourceId: string, projectId: string, code: CheckedCode, now: Date): Promise<void> {
  await tx.named('specs.rule_evidence.insert')`
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, blob_sha, routine, part, lines, state, checked_at, created_at, updated_at)
    values (${sourceId}, ${tx.orgId}, ${projectId}, (select id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${code.repositoryId}::uuid),
            ${code.repository}, ${code.path}, ${code.lineFrom}, ${code.lineTo}, ${code.commit}, ${code.blob}, ${code.routine}, ${code.part}, ${code.text === null ? null : cut(code.text, CODE_LINES_MAX_CHARS)},
            ${code.state}, ${code.checkedAt}, ${now}, ${now})`
}

interface CodeRow {
  sourceId: string
  repository: string
  repositoryId: string | null
  path: string
  lineFrom: number
  lineTo: number
  commit: string | null
  routine: string | null
  part: string | null
  text: string | null
  state: CodeSourceState
  checkedAt: Date | null
  provider: string | null
  htmlUrl: string | null
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/** The lines on the repository's host (of an imported database in the web app) at a commit; null without a commit, or for a host whose addresses are not known. */
export function codeLinesUrl(repo: { provider: string | null; htmlUrl: string | null }, code: { path: string; lineFrom: number; lineTo: number; commit: string | null }): string | null {
  if (!repo.htmlUrl || !code.commit || !['github', 'gitlab', 'import'].includes(repo.provider ?? '')) return null
  if (!/^https?:\/\//.test(repo.htmlUrl)) return null
  const lines = code.lineTo > code.lineFrom ? `#L${code.lineFrom}-${repo.provider === 'gitlab' ? '' : 'L'}${code.lineTo}` : `#L${code.lineFrom}`
  // a Markdown file opens as text, or its lines cannot be shown
  const url =
    repo.provider === 'import'
      ? importedFileUrl(repo.htmlUrl, { path: code.path, commit: code.commit, lines })
      : `${repo.htmlUrl.replace(/\/+$/, '')}/${repo.provider === 'gitlab' ? '-/' : ''}blob/${code.commit}/${encodePath(code.path)}${/\.(?:md|markdown|mdx)$/i.test(code.path) ? '?plain=1' : ''}${lines}`
  return url.length <= 4096 ? url : null
}

/** The code of these sources, by the source's id. */
export async function codeOf(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, RequirementSourceCode>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('specs.rule_evidence.rows')<CodeRow>`
    select x.source_id as "sourceId", x.repository, x.repository_id as "repositoryId", x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.commit_sha as commit, x.routine, x.part,
           x.lines as text, x.state, x.checked_at as "checkedAt", r.provider, ${repositoryUrlSql(tx)} as "htmlUrl"
    from requirement_source_code x
      left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
      left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where x.org_id = ${tx.orgId} and x.source_id in (select v::uuid from jsonb_array_elements_text((${{ v: [...sourceIds] }}::jsonb) -> 'v') as v)`
  return new Map(
    rows.map((r) => [
      r.sourceId,
      {
        repository: r.repository,
        repositoryId: r.repositoryId,
        path: r.path,
        lineFrom: r.lineFrom,
        lineTo: r.lineTo,
        commit: r.commit,
        routine: r.routine,
        part: r.part,
        text: r.text,
        state: r.state,
        checkedAt: r.checkedAt?.toISOString() ?? null,
        url: codeLinesUrl(r, r),
      },
    ]),
  )
}
