/**
 * RUL-1 step 3: evidence from code is compared with the file before it is kept. An agent (or a person) names the lines
 * of a file of a connected repository at a commit and copies what decides the rule; `checkCodeSources` reads the file
 * from the host (`GitHostClient.readFileAt`) and answers for each piece the file's own lines, or why it is refused, with
 * the lines where the words really stand.
 *
 * - Which repository: the one named (`owner/name`). When none is named: the one the answer works in (`inRepository`: an
 *   area of a long recovery run); else the project's first connected one or, when the words do not stand there or it does
 *   not answer, the first of the next `OTHER_REPOSITORIES` in which they do. One that is not connected, and one the agent
 *   may not read for the person (BRN-4), are both `repository_not_connected`.
 * - Which commit: the one named, else the head of the default branch, asked once per repository. RPO-10: for a document
 *   about a release (`documentId`) what the release names in the repository; `commit_not_found` when it names nothing there
 *   or that is gone. While `specs.code_releases` is off such a piece stays `unchecked`.
 * - Each file is read once per repository and commit, whatever number of pieces name it, `READS_AT_ONCE` at a time.
 * - The host has `budgetMs` in all. What it did not answer by then, or cannot answer (rate limit, 5xx, no access, no
 *   token), is no refusal: the piece is kept as `unchecked` with what was copied, and `later` says when it is worth
 *   another try (jobs.ts). After one such answer a repository is not asked again for the rest of the call.
 * - A file of rules (CIX-8: a process, a decision table) is read in words by agents: a quote may be a line of those, as
 *   long as it comes from the lines named (in-words.ts). The file's own lines are kept.
 * - An agent whose words stand at one place that touches the lines it named, and nowhere else near, meant that place: its lines are kept
 *   (`placeMeant`). Words that stand elsewhere are refused, with where they are.
 * - Lines of a test are marked as such (DBR-7). A test that its file switches off proves nothing: it is refused, with the line
 *   that switches it off.
 * - The text of a platform's export is its words (DBR-9, file-text.ts), so the lines named and kept are lines of those. The
 *   object that they belong to stands as their routine, with its id in the platform and the day of the export.
 * - The file's lines are kept with credentials masked (`redactSecretsInText`), as snippets of code are everywhere.
 *
 * Nothing of a file is logged, and no more of it is kept than the lines named.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS, type CodePage, type RequirementSourceProblem } from '@nexgile/platform-client'
import { exportedObject, exportLanguageOf, type RulesText } from '@nexgile/shared/codebase-index/readers'
import { switchedOff } from '@nexgile/shared/codebase-index/test-code'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { checkCode, CODE_EVIDENCE_MIN_SIGNS, codeLinesOf, codeSigns, withoutLineNumbers, type CodeCheck, type CodeCheckProblem, type CodeRange } from '@nexgile/spec-model/code-evidence'
import { ApiError } from '../../http/errors.ts'
import type { PersonAccessDeps } from '../../modules/repository-rights/person-access.ts'
import type { Logger } from '../../observability/logger.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { readsCode } from '../authz.ts'
import { databaseCopySql } from '../code-imports/kinds.ts'
import { releaseOfDocument, type ReleaseOfDocument } from '../design-docs/document-release.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import type { SpecsEventContext } from '../activity.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import { readsFilesOf, type ConnectedRepository } from '../repo-sync/store.ts'
import type { HiddenFromAgent } from '../design-docs/agent-ignore.ts'
import { codeFileLines, codeFileText } from './file-text.ts'
import { atMost } from '../at-most.ts'
import { overlaps, placesInWords, rulesInWords } from './in-words.ts'
import type { CheckedCode } from './rows.ts'

/** The longest a call waits for the host, in all: the rest is checked later. */
export const CODE_CHECK_BUDGET_MS = 8_000
export const READS_AT_ONCE = 8
/** The largest file that is read (a generated or bundled file is no place for a rule). */
export const CODE_FILE_MAX_BYTES = 5 * 1024 * 1024
const REPOSITORIES_MAX = 200
/** How many more repositories are looked in for words that name none. */
export const OTHER_REPOSITORIES = 4
/** The first repository does not have the words: another one may. */
const NOT_THERE: ReadonlySet<RequirementSourceProblem> = new Set(['repository_not_connected', 'commit_not_found', 'file_not_found', 'lines_outside', 'quote_not_found'])

/** A piece of evidence as it is named: nothing in it is checked yet. */
export interface NamedCode {
  repository?: string | undefined
  path: string
  lineFrom: number
  lineTo: number
  commit?: string | null | undefined
  quote?: string | null | undefined
  routine?: string | null | undefined
  part?: string | null | undefined
  /** The quote was kept with its credentials masked: it is compared with the file's lines masked the same way too. */
  masked?: boolean | undefined
  /** The file as a whole is meant: that it is there is all that is checked, and no line of it is read out. */
  whole?: boolean | undefined
}

/** Why a piece is refused; `places`: where its words stand in the file (of a test that is off, what switches it off), `lines`: how many the file has. */
export interface CodeRefusal {
  problem: RequirementSourceProblem
  /** The file is an export of a platform: only its words have lines. */
  export?: true
  places?: CodeRange[]
  lines?: number
}

/** When a host that did not answer is worth another try: not by itself, with the job's backoff, or at a time. */
export type TryLater = 'no' | 'backoff' | Date

export type CodeOutcome = { code: CheckedCode; later?: TryLater } | { refused: CodeRefusal }

export interface CodeCheckEnv {
  db: Pick<Db, 'withOrg'>
  /** The Git host of a connected repository, with contents read. */
  host: (orgId: string, repo: ConnectedRepository) => GitHostClient
  /** BRN-4: whether the agent may read a repository for the person; null where nobody is asked for (the job). */
  access: PersonAccessDeps | null
  /** What a repository's `.nexgileignore` keeps from the agent; nothing when not given (unit tests). */
  hidden?: (host: GitHostClient, ref: RepoRef, repo: ConnectedRepository) => Promise<HiddenFromAgent>
  /** RPO-10: the kill switch `specs.code_releases` for an organisation. */
  releasesOn: (orgId: string) => boolean
  now: () => number
  logger: Logger
  /** Where a push that changes evidence is told to open pages (pushes.ts). */
  events?: SpecsEventContext
  budgetMs?: number
  /** DBR-7, the kill switch `specs.test_evidence` for an organisation: off, lines of a test are code like any other. On when not given. */
  testsOn?: (orgId: string) => boolean
  /** Evidence that was named before is kept although its test is switched off: it only stops to count (jobs.ts, an import). */
  keepsTestsThatAreOff?: boolean
}

/** Each problem of a comparison (`checkCode`) as a source is refused for it. */
export const CODE_PROBLEMS: Readonly<Record<CodeCheckProblem, RequirementSourceProblem>> = {
  lines_outside: 'lines_outside',
  too_many_lines: 'too_many_lines',
  too_long: 'lines_too_long',
  quote_too_short: 'quote_too_short',
  lines_wrong: 'lines_wrong',
  quote_not_found: 'quote_not_found',
}

/** Whether a host's failure is worth another try, and when. */
export function hostFailure(err: unknown, now: number): TryLater {
  const f = hostFailureOf(err)
  // no App here; an error that is no host's answer may pass
  if (!f) return err instanceof ApiError ? 'no' : 'backoff'
  if (f.kind === 'rate_limited') return new Date(Math.max(f.retryAt, now + 1000))
  // no token, a suspended installation, an access that ended: only a person can change that
  return f.kind === 'unavailable' && f.retry ? 'backoff' : 'no'
}

export interface CodeRepository extends ConnectedRepository {
  /** Why it has no lines to give, before anything is asked: taken off the host, or a host without an API. */
  silent: boolean
}

/** The project's connected repositories, first connected first and imported databases last (the first is the one meant when none is named). */
export async function codeRepositories(tx: OrgTx, projectId: string): Promise<CodeRepository[]> {
  const rows = await tx.named('specs.rule_evidence.repositories')<Omit<ConnectedRepository, 'owner' | 'name'>>`
    select c.id, c.project_id as "projectId", c.git_repository_id as "gitRepositoryId", r.installation_id as "installationId", r.provider, r.full_name as "fullName",
           r.default_branch as "defaultBranch", c.specs_root as "specsRoot", c.steering_root as "steeringRoot", (r.removed_at is not null) as removed,
           c.code_page as "codePage"
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by ${databaseCopySql(tx)}, c.created_at, c.id limit ${REPOSITORIES_MAX}`
  return rows.map((r) => {
    const [owner, name] = r.fullName.split('/')
    return { ...r, owner: owner ?? '', name: name ?? '', silent: r.removed || !readsFilesOf(r.provider) }
  })
}

/**
 * `lines` are kept and compared (`codeFileLines`), `written` are those of the file itself: they differ in a mainframe's program. `inWords`: its
 * rules in words, worked out when it is first asked. `export`: it is one of a platform.
 */
type FileRead = { lines: string[]; written: string[]; sha: string | null; export: boolean; inWords: () => RulesText | null } | { refused: CodeRefusal } | { silent: TryLater }

/** The files one call names, each read once, and nothing after the time is up. */
class CodeFiles {
  private readonly hosts = new Map<string, GitHostClient>()
  private readonly heads = new Map<string, Promise<string | TryLater | null>>()
  private readonly commits = new Map<string, Promise<boolean>>()
  private readonly files = new Map<string, Promise<FileRead>>()
  private readonly ignored = new Map<string, Promise<HiddenFromAgent | { silent: TryLater }>>()
  /** Repositories whose host did not answer, with when to try again. */
  private readonly silent = new Map<string, TryLater>()
  private readonly slot = atMost(READS_AT_ONCE)
  private over = false
  private readonly late: Promise<{ silent: TryLater }>
  private readonly timer: ReturnType<typeof setTimeout>

  constructor(
    private readonly env: CodeCheckEnv,
    private readonly orgId: string,
    private readonly release: ReleaseOfDocument | null,
  ) {
    let ring: (v: { silent: TryLater }) => void = () => {}
    this.late = new Promise((resolve) => (ring = resolve))
    this.timer = setTimeout(() => {
      this.over = true
      ring({ silent: 'backoff' })
    }, env.budgetMs ?? CODE_CHECK_BUDGET_MS)
  }

  close(): void {
    this.over = true
    clearTimeout(this.timer)
  }

  /** One call of the host: `silent` when it fails, when it failed before for this repository, and after the time. */
  private async ask<T>(repo: CodeRepository, call: (host: GitHostClient, ref: RepoRef) => Promise<T>): Promise<{ value: T } | { silent: TryLater }> {
    if (repo.silent) return { silent: 'no' }
    return this.slot(async () => {
      if (this.over) return { silent: 'backoff' }
      const known = this.silent.get(repo.id)
      if (known !== undefined) return { silent: known }
      try {
        let host = this.hosts.get(repo.id)
        if (!host) this.hosts.set(repo.id, (host = this.env.host(this.orgId, repo)))
        return { value: await call(host, { orgId: this.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }) }
      } catch (err) {
        const later = hostFailure(err, this.env.now())
        if (!this.silent.has(repo.id)) {
          this.silent.set(repo.id, later)
          this.env.logger.warn('A repository could not be read to check evidence', { event: 'specs.rule_evidence.host_silent', repository_id: repo.id, error: err instanceof Error ? err.name : 'unknown' })
        }
        return { silent: later }
      }
    })
  }

  private kept<K, V>(map: Map<K, Promise<V>>, key: K, make: () => Promise<V>): Promise<V> {
    let value = map.get(key)
    if (!value) map.set(key, (value = make()))
    return value
  }

  /** The commit at the head of the repository's default branch, or at what the release names; or that the host is silent; null when it has none. */
  head(repo: CodeRepository): Promise<string | TryLater | null> {
    return Promise.race([
      this.late.then((l) => l.silent),
      this.kept(this.heads, repo.id, async () => {
        if (this.release && !this.env.releasesOn(this.orgId)) return 'no'
        const at = this.release?.refs.get(repo.id)
        if (this.release && !at) return null
        const got = await this.ask(repo, (host, ref) => (at ? host.getReleaseCommit(ref, at) : host.getBranchHead(ref, repo.defaultBranch ?? 'main')))
        return 'silent' in got ? got.silent : (got.value?.commitSha ?? null)
      }),
    ])
  }

  read(repo: CodeRepository, commit: string, path: string): Promise<FileRead> {
    return Promise.race([this.late, this.kept(this.files, JSON.stringify([repo.id, commit, path]), () => this.readNow(repo, commit, path))])
  }

  /** Whether the repository keeps the file from the agent; `silent` when nobody can say now. */
  async hides(repo: CodeRepository, path: string): Promise<boolean | { silent: TryLater }> {
    const { hidden } = this.env
    if (!hidden) return false
    const rules = await Promise.race([
      this.late,
      this.kept(this.ignored, repo.id, async () => {
        const got = await this.ask(repo, (host, ref) => hidden(host, ref, repo))
        return 'silent' in got ? got : got.value
      }),
    ])
    return typeof rules === 'function' ? rules(path) : rules
  }

  private async readNow(repo: CodeRepository, commit: string, path: string): Promise<FileRead> {
    const got = await this.ask(repo, (host, ref) => host.readFileAt(ref, commit, path, CODE_FILE_MAX_BYTES))
    if ('silent' in got) return got
    if (!got.value) {
      const there = await this.kept(this.commits, JSON.stringify([repo.id, commit]), async () => {
        const c = await this.ask(repo, (host, ref) => host.getCommit(ref, commit))
        return 'silent' in c || c.value !== null
      })
      return { refused: { problem: there ? 'file_not_found' : 'commit_not_found' } }
    }
    if (!got.value.bytes) return { refused: { problem: 'file_too_large' } }
    const text = codeFileText(path, got.value.bytes, repo.codePage)
    if (text === null) return { refused: { problem: 'no_text' } }
    let words: RulesText | null | undefined
    return { lines: codeFileLines(path, text), written: codeLinesOf(text), sha: got.value.sha, export: exportLanguageOf(text) !== undefined, inWords: () => (words ??= rulesInWords(path, text)) }
  }
}

const isHead = (head: string | TryLater | null): head is string => typeof head === 'string' && head !== 'no' && head !== 'backoff'

/** What can be refused without the file. */
export function refusedAtOnce(range: CodeRange, quote: string | null): CodeRefusal | null {
  if (range.to - range.from + 1 > REQUIREMENT_SOURCE_LIMITS.codeLines) return { problem: 'too_many_lines' }
  if (quote === null) return null
  // a short whole line (`}`) can only be told with the file: `checkCode`
  if (codeSigns(quote).length === 0) return { problem: 'quote_missing' }
  return Array.from(quote).length > REQUIREMENT_SOURCE_LIMITS.codeChars ? { problem: 'lines_too_long' } : null
}

/** The lines themselves when they hold the quote once their credentials are masked, as the quote's were. */
function maskedMatch(lines: readonly string[], range: CodeRange, quote: string): string | null {
  const text = checkCode(lines, range, null)
  return text.ok && codeSigns(redactSecretsInText(text.text)).includes(codeSigns(quote)) ? text.text : null
}

/** `checkCode`; the quote may have the numbers of a mainframe's cards, which the lines that are kept have not (`written`: the file's own). */
function checkLines(file: { lines: readonly string[]; written?: readonly string[] }, range: CodeRange, quote: string | null): CodeCheck {
  const kept = checkCode(file.lines, range, quote)
  if (kept.ok || quote === null || !file.written) return kept
  const whole = checkCode(file.written, range, quote)
  if (whole.ok) return checkCode(file.lines, range, null)
  return kept.problem === 'quote_not_found' ? whole : kept
}

/** Whether lines of a file hold a quote, which may also be a line of the file in words (in-words.ts) that comes from the lines named. */
export function checkQuote(file: { lines: readonly string[]; written?: readonly string[]; inWords: () => RulesText | null }, range: CodeRange, quote: string | null): CodeCheck {
  const asWritten = checkLines(file, range, quote)
  if (asWritten.ok || quote === null || (asWritten.problem !== 'quote_not_found' && asWritten.problem !== 'lines_outside')) return asWritten
  const rules = file.inWords()
  const places = rules ? placesInWords(rules, quote) : []
  if (places.length === 0) return asWritten
  return places.some((p) => overlaps(p, range)) ? checkCode(file.lines, range, null) : { ...asWritten, problem: 'lines_wrong', places }
}

/**
 * WHL-3: where the words of an agent stand that miscounted the lines around them. A quote that goes one line past the lines named is the most
 * frequent mistake, and a helper that is refused for it writes its whole page again. Null when they stand elsewhere, or at two places that
 * touch those lines: then only the agent knows what it meant.
 */
function placeMeant(check: Extract<CodeCheck, { ok: false }>, range: CodeRange): CodeRange | null {
  const near = check.problem === 'lines_wrong' ? check.places.filter((p) => overlaps(p, range)) : []
  return near.length === 1 ? near[0]! : null
}

/**
 * Checks pieces of evidence for documents of a project (see the file comment), an outcome for each in their order.
 * `userId`: the person they are written for; `byAgent`: an agent names them, which reads no file that the repository's
 * `.nexgileignore` keeps from it, nor learns what is in one; `documentId`: the document, for the release it may be about;
 * `inRepository`: the connected repository (its id in the project) that a piece without a name means. Reads the database in a transaction of its own; nothing is written.
 */
export async function checkCodeSources(env: CodeCheckEnv, input: { orgId: string; projectId: string; userId: string | null; byAgent?: boolean; documentId?: string; inRepository?: string }, named: readonly NamedCode[]): Promise<CodeOutcome[]> {
  if (named.length === 0) return []
  const { orgId, projectId, userId, byAgent = false, documentId, inRepository } = input
  const { repositories, release } = await env.db.withOrg(
    orgId,
    // a guest of the project (SGN-10) reads no code, and neither does an agent for them: naming lines would show what they say
    async (tx) => ({ repositories: userId && !(await readsCode(tx, userId, projectId)) ? [] : await codeRepositories(tx, projectId), release: documentId === undefined ? null : await releaseOfDocument(tx, documentId) }),
    { name: 'specs.rule_evidence.repositories' },
  )
  const byName = new Map<string, CodeRepository>()
  // the first connected one wins, should two hosts have a repository of the same name
  for (const r of repositories) if (!byName.has(r.fullName.toLowerCase())) byName.set(r.fullName.toLowerCase(), r)
  const hidden = new Map<string, Promise<boolean>>()
  const isHidden = (repo: CodeRepository): Promise<boolean> => {
    if (!env.access || !userId) return Promise.resolve(false)
    let answer = hidden.get(repo.id)
    if (!answer) hidden.set(repo.id, (answer = repositoryNotRead(env.access, { orgId, userId, repositoryId: repo.gitRepositoryId }).then((n) => n !== null)))
    return answer
  }
  const files = new CodeFiles(env, orgId, release)

  const worksIn = inRepository === undefined ? undefined : repositories.find((r) => r.id === inRepository)
  const one = async (n: NamedCode): Promise<CodeOutcome> => {
    if (n.repository) return inOne(n, byName.get(n.repository.toLowerCase()))
    const first = await inOne(n, worksIn ?? repositories[0])
    // without the words there is nothing that says which repository is meant
    if (worksIn || !n.quote || n.quote.trim() === '') return first
    if ('refused' in first ? !NOT_THERE.has(first.refused.problem) : first.code.state === 'checked') return first
    for (const other of repositories.slice(1, 1 + OTHER_REPOSITORIES)) {
      const found = await inOne(n, other)
      if ('code' in found && found.code.state === 'checked') return found
    }
    return first
  }
  const inOne = async (n: NamedCode, repo: CodeRepository | undefined): Promise<CodeOutcome> => {
    const range = { from: Math.min(n.lineFrom, n.lineTo), to: Math.max(n.lineFrom, n.lineTo) }
    const quote = n.quote === null || n.quote === undefined || n.quote.trim() === '' ? null : withoutLineNumbers(n.quote)
    const atOnce = refusedAtOnce(range, quote)
    if (atOnce) return { refused: atOnce }
    if (!repo || (await isHidden(repo))) return { refused: { problem: 'repository_not_connected' } }
    const code = { repositoryId: repo.id, repository: repo.fullName, path: n.path, lineFrom: range.from, lineTo: range.to, routine: n.routine ?? null, part: n.part ?? null }
    const unchecked = (commit: string | null, later: TryLater): CodeOutcome => ({
      code: { ...code, commit, blob: null, text: quote === null ? null : redactSecretsInText(quote), state: 'unchecked', checkedAt: null },
      later,
    })
    const head = n.commit ? n.commit : await files.head(repo)
    if (head === null) return { refused: { problem: release ? 'commit_not_found' : 'file_not_found' } }
    if (!isHead(head)) return unchecked(null, head)
    const hides = byAgent && (await files.hides(repo, n.path))
    if (typeof hides === 'object') return unchecked(head, hides.silent)
    if (hides) return { refused: { problem: 'file_hidden' } }
    const file = await files.read(repo, head, n.path)
    if ('silent' in file) return unchecked(head, file.silent)
    if ('refused' in file) return file
    if (n.whole) return { code: { ...code, commit: head, blob: file.sha, text: null, state: 'checked', checkedAt: new Date(env.now()), seen: !n.commit && !release } }
    const named = checkQuote(file, range, quote)
    const at = named.ok || !byAgent ? range : (placeMeant(named, range) ?? range)
    const found = at === range ? named : checkQuote(file, at, quote)
    const text = found.ok ? found.text : n.masked && quote !== null ? maskedMatch(file.lines, range, quote) : null
    if (!found.ok && text === null) return { refused: { problem: CODE_PROBLEMS[found.problem], ...(found.places.length > 0 ? { places: found.places } : {}), lines: found.lines, ...(file.export ? { export: true } : {}) } }
    const isTest = isTestPath(n.path) && (env.testsOn?.(orgId) ?? true)
    const off = isTest ? switchedOff(n.path, file.lines, at.from, at.to) : null
    if (off && !env.keepsTestsThatAreOff) return { refused: { problem: 'test_off', places: [{ from: off.line, to: off.line }] } }
    const words = file.export ? file.inWords() : null
    const object = words && exportedObject(words, at.from)
    return { code: { ...code, lineFrom: at.from, lineTo: at.to, ...(object ? { routine: object } : {}), commit: head, blob: file.sha, text: redactSecretsInText(text!), state: 'checked', ...(isTest ? { test: off ? ('off' as const) : ('on' as const) } : {}), checkedAt: new Date(env.now()), seen: !n.commit && !release } }
  }

  try {
    return await Promise.all(named.map(one))
  } finally {
    files.close()
  }
}

/** What an agent is told that names lines of an export's XML. */
const EXPORT_LINES = 'This file is an export of a platform, and its evidence is a line of what it says in words, not of the file. Read it with read_code_file_as_rules, copy the line from there, and name the lines given beside it.'

/** A refusal in words an agent can act on: where the words stand, or how many lines the file has. */
export function codeRefusalText(refusal: CodeRefusal): string {
  const span = (r: CodeRange) => (r.from === r.to ? `${r.from}` : `${r.from}-${r.to}`)
  switch (refusal.problem) {
    case 'lines_wrong':
      return `These lines hold other code: the words are at line ${(refusal.places ?? []).map(span).join(', or ')}.`
    case 'lines_outside':
      if (refusal.export) return EXPORT_LINES
      return `The file has ${refusal.lines === 1 ? 'only 1 line' : `only ${refusal.lines ?? 0} lines`}.`
    case 'quote_not_found':
      if (refusal.export) return EXPORT_LINES
      return 'These words are not in the file. Read the file again and copy its lines as they are.'
    case 'quote_too_short':
      return `The quote is too short to prove anything: copy at least ${CODE_EVIDENCE_MIN_SIGNS} signs, better the whole lines.`
    case 'no_text':
      return 'The file is not text.'
    case 'test_off':
      return `This test is switched off (line ${(refusal.places ?? []).map(span).join(', ')}), so it proves nothing. Leave it out, and name it in your answer among the tests that are switched off.`
    default:
      return ''
  }
}
