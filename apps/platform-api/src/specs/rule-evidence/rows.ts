/**
 * RUL-1: the rows of `requirement_source_code` (migration 0196): the lines of a repository that a source of the kind
 * `code` names. Each goes with one row of `requirement_sources`, which holds its place in the document, its suggestion
 * and who named it. Apart from the check (check.ts), so that `requirement-sources.ts` can use it without a cycle.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type CodeSourceState, type RequirementSourceCode } from '@nexgile/platform-client'
import { isExportedPlace } from '@nexgile/shared/codebase-index/exported-place'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import type { TestCodeState } from '@nexgile/shared/codebase-index/test-code'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { authorsPage, filePage } from '../repo-sync/host-pages.ts'
import { NAMED_FOR_EARLIER, WORDS_OF, WORDS_OF_RULES } from '../rule-certainty.ts'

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
  /** DBR-7: of lines of a test, whether it runs (test-code.ts); absent for other code, and while nobody has read the file. */
  test?: TestCodeState | null
  /** RUL-1.2: `commit` was the head of the default branch: a push is followed from there. */
  seen?: boolean
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** Lines as `requirement_source_code` holds them. */
export const storedLines = (text: string): string => cut(text, CODE_LINES_MAX_CHARS)

/** `src/billing/refund.ts:84-97`: what a list shows of it; a long path loses its start. Of a platform's export the file alone (DBR-9). */
export function codeLabel(code: Pick<CheckedCode, 'path' | 'lineFrom' | 'lineTo' | 'routine'>): string {
  const lines = isExportedPlace(code.path, code.routine) ? '' : `:${code.lineFrom}${code.lineTo > code.lineFrom ? `-${code.lineTo}` : ''}`
  const label = `${code.path}${lines}`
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
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, seen_commit_sha, blob_sha, routine, part, lines, state, test_state, checked_at, created_at, updated_at)
    values (${sourceId}, ${tx.orgId}, ${projectId}, (select id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${code.repositoryId}::uuid),
            ${code.repository}, ${code.path}, ${code.lineFrom}, ${code.lineTo}, ${code.commit}, ${code.seen ? code.commit : null}, ${code.blob}, ${code.routine}, ${code.part}, ${code.text === null ? null : storedLines(code.text)},
            ${code.state}, ${code.test ?? null}, ${code.checkedAt}, ${now}, ${now})`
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
  changedAt: Date | null
  commitGone: boolean
  test: TestCodeState | null
  nowPath: string | null
  nowFrom: number | null
  nowTo: number | null
  nowCommit: string | null
  nowText: string | null
  earlier: boolean
  provider: string | null
  htmlUrl: string | null
}

/** Where a repository is on its host. */
export interface CodeRepositoryAddress {
  provider: string | null
  htmlUrl: string | null
}

/**
 * The lines on the repository's host (of an import in the web app) at a commit; null without a commit, or for a
 * host whose addresses are not known. Of a platform's export the file alone: its evidence is a line of its words (DBR-9).
 */
export function codeLinesUrl(repo: CodeRepositoryAddress, code: { path: string; lineFrom: number; lineTo: number; commit: string | null; routine?: string | null }): string | null {
  const lines = isExportedPlace(code.path, code.routine) ? {} : { from: code.lineFrom, to: code.lineTo }
  return code.commit ? filePage(repo, { path: code.path, commit: code.commit, ...lines }) : null
}

/** The lines of a checked piece on its host, for what is no source of a document (DBR-7: a side of an open point). */
export async function codeUrl(tx: OrgTx, projectId: string, code: Pick<CheckedCode, 'repositoryId' | 'path' | 'lineFrom' | 'lineTo' | 'commit'>): Promise<string | null> {
  const [repository] = await tx.named('specs.rule_evidence.address')<CodeRepositoryAddress>`
    select r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${code.repositoryId}::uuid`
  return repository ? codeLinesUrl(repository, code) : null
}

/** The code of these sources, by the source's id. Each table is read once, as in `CODE_OF_RULES`: also right after an import wrote thousands of them. */
export async function codeOf(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, RequirementSourceCode>> {
  if (sourceIds.length === 0) return new Map()
  const ids = tx.fragment`array(select v::uuid from jsonb_array_elements_text((${{ v: [...sourceIds] }}::jsonb) -> 'v') as v)`
  const rows = await tx.named('specs.rule_evidence.rows')<CodeRow>`
    with s as materialized (select id, document_id, anchor, wording_key from requirement_sources where org_id = ${tx.orgId} and id = any(${ids})),
      x as materialized (select * from requirement_source_code where org_id = ${tx.orgId} and source_id = any(${ids}))
    select x.source_id as "sourceId", x.repository, x.repository_id as "repositoryId", x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.commit_sha as commit, x.routine, x.part,
           x.lines as text, x.state, x.checked_at as "checkedAt", x.changed_at as "changedAt", x.commit_gone as "commitGone", x.test_state as test,
           x.now_path as "nowPath", x.now_line_from as "nowFrom", x.now_line_to as "nowTo", x.now_commit_sha as "nowCommit", x.now_lines as "nowText", ${NAMED_FOR_EARLIER(tx, tx.fragment`s`)} as earlier, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl"
    from x join s on s.id = x.source_id left join ${WORDS_OF_RULES(tx, tx.fragment`select document_id from s`)} w on ${WORDS_OF(tx, tx.fragment`s`)}
      left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
      left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id`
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
        url: r.commitGone ? null : codeLinesUrl(r, r),
        changedAt: r.changedAt?.toISOString() ?? null,
        commitGone: r.commitGone,
        ...(r.test ? { test: r.test } : {}),
        ...(r.earlier ? { earlier: true as const } : {}),
        now: nowOf(r),
      },
    ]),
  )
}

function nowOf(r: CodeRow): RequirementSourceCode['now'] {
  if (r.nowPath === null || r.nowFrom === null || r.nowTo === null || r.nowCommit === null || r.nowText === null) return null
  const place = { path: r.nowPath, lineFrom: r.nowFrom, lineTo: r.nowTo, commit: r.nowCommit }
  // of an export's object nobody sees numbered lines
  const authors = isExportedPlace(place.path, r.routine) ? null : authorsPage(r, { path: place.path, commit: place.commit, from: place.lineFrom, to: place.lineTo })
  return { ...place, text: r.nowText, url: codeLinesUrl(r, { ...place, routine: r.routine }), ...(authors ? { authorsUrl: authors } : {}) }
}

/** Takes these sources, in one order, before their lines are written: everybody who writes both takes the source first. */
export async function lockSourcesOfCode(tx: OrgTx, sourceIds: readonly string[]): Promise<void> {
  if (sourceIds.length === 0) return
  await tx.named('specs.rule_evidence.lock_sources')`
    select 1 from requirement_sources where org_id = ${tx.orgId} and id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: sourceIds }}::jsonb) -> 'v') as v)) order by id for no key update`
}

/**
 * RUL-1.2, "still right": what stands in the place of the lines takes it. `changedAt`: the change the person looked at.
 * `again`: a push changed them once more since; `as_it_was`: nothing is changed (any more).
 */
export async function takeLinesOfNow(tx: OrgTx, sourceId: string, changedAt: Date, at: Date): Promise<'taken' | 'again' | 'as_it_was' | 'gone'> {
  const rows = await tx.named('specs.rule_evidence.now_lock')<{ state: CodeSourceState; changedAt: Date | null; repository: string; path: string | null; lineFrom: number | null; lineTo: number | null; routine: string | null; text: string | null }>`
    select state, changed_at as "changedAt", repository, routine, now_path as path, now_line_from as "lineFrom", now_line_to as "lineTo", now_lines as text
    from requirement_source_code where org_id = ${tx.orgId} and source_id = ${sourceId} for update`
  const row = rows[0]
  if (!row || row.state === 'gone') return 'gone'
  if (row.state !== 'changed') return 'as_it_was'
  if (row.changedAt?.getTime() !== changedAt.getTime()) return 'again'
  // which day the export is of that the lines of now stand in is not kept (DBR-9): the next push says it
  const code = { repository: row.repository, path: row.path!, lineFrom: row.lineFrom!, lineTo: row.lineTo!, routine: row.routine, text: row.text }
  await tx.named('specs.rule_evidence.take_now')`
    update requirement_source_code set state = 'checked', path = now_path, line_from = now_line_from, line_to = now_line_to, commit_sha = now_commit_sha, lines = now_lines, blob_sha = null, commit_gone = false,
      routine = regexp_replace(routine, ', export of [0-9]{4}-[0-9]{2}-[0-9]{2}\\)$', ')'),
      now_path = null, now_commit_sha = null, now_line_from = null, now_line_to = null, now_lines = null, changed_at = null, checked_at = ${at}, updated_at = ${at}
    where org_id = ${tx.orgId} and source_id = ${sourceId}`
  await tx.named('specs.rule_evidence.take_now_label')`update requirement_sources set label = ${codeLabel(code)}, quote_sha256 = ${codeIdentity(code)} where org_id = ${tx.orgId} and id = ${sourceId}`
  return 'taken'
}
