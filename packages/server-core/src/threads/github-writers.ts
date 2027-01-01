/**
 * Who may only read a repository at GitHub (#2305). Beside a comment and a pull request GitHub writes what its author is there (`author_association`), and that is
 * MEMBER for everybody of the organisation and COLLABORATOR for everybody who was invited, also where they may not write. So the right itself is asked:
 * https://docs.github.com/en/rest/collaborators/collaborators#get-repository-permissions-for-a-user, where Maintain is `write` and Triage is `read`.
 *
 * GitHub tells it only to who may push. Where it does not tell, its word beside the comment counts as before.
 */
import type { CommandRunner } from './github'

const ASK_MS = 30_000
/** So long an answer counts: the watchers read a pull request every minute or two. */
export const WRITERS_KNOWN_MS = 10 * 60_000
const KNOWN_MAX = 2_000
/** People who are asked about in one read. */
const ASKED_MAX = 50

/** Those whom GitHub's word leaves open; the owner of a repository may always write. */
const MAYBE = new Set(['MEMBER', 'COLLABORATOR'])

export interface GitHubPlace {
  /** `owner/name`, or `{owner}/{repo}`: the repository of the folder. */
  repository: string
  hostArgs?: readonly string[]
}
interface Named {
  login?: string
  association?: string
}

export class GitHubWriters {
  private readonly known = new Map<string, { isReader: boolean; until: number }>()

  constructor(
    private readonly run: CommandRunner,
    private readonly binary: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** True only when GitHub says it. */
  async mayOnlyRead(cwd: string, at: GitHubPlace, login: string): Promise<boolean> {
    // a program is let in by who may write
    if (!/^[\w-]+$/.test(login)) return false
    const key = [cwd, ...(at.hostArgs ?? []), at.repository, login.toLowerCase()].join('\n')
    const before = this.known.get(key)
    if (before && before.until > this.now()) return before.isReader
    const result = await this.run(this.binary, ['api', ...(at.hostArgs ?? []), `repos/${at.repository}/collaborators/${login}/permission`, '--jq', '.permission'], { cwd, timeoutMs: ASK_MS })
    const isReader = result.code === 0 && ['read', 'none'].includes(result.stdout.trim())
    if (this.known.size >= KNOWN_MAX) this.known.clear()
    this.known.set(key, { isReader, until: this.now() + WRITERS_KNOWN_MS })
    return isReader
  }

  /** The names, in lower case, of those among the authors who may only read. */
  async readersAmong(cwd: string, at: GitHubPlace, authors: readonly Named[]): Promise<ReadonlySet<string>> {
    const open = new Set(authors.flatMap(({ login, association }) => (login && MAYBE.has((association ?? '').toUpperCase()) ? [login.toLowerCase()] : [])))
    const asked = await Promise.all([...open].slice(0, ASKED_MAX).map(async login => ((await this.mayOnlyRead(cwd, at, login)) ? [login] : [])))
    return new Set(asked.flat())
  }
}
