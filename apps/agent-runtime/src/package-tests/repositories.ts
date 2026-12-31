/**
 * The Git servers of one test (TOL-5): the repositories stand in the test itself, below `start`, and lie in the memory of the program while it runs. The
 * connector works with them the way it works with a real server, so its rules for repositories, branches and files hold here too, and a workbench
 * clones them. Nothing leaves the program.
 */
import type { GivenRepository, ToolCall, ToolConnector, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import type { GitSettings } from '@nexgile/agent-runtime/connectors/git'
import { CannotTest } from '@nexgile/agent-runtime/evals'
import { createGitHost, type MadeUpGitHost, type RepositoryOnHost, SITE_IN_TESTS } from '@nexgile/agent-runtime/git-in-tests'
import type { Fetch } from '@nexgile/agent-runtime/http'
import type { TestRepository } from '@nexgile/agent-spec/schema'
import type { Shelf } from './documents.ts'
import { FaultLine, withFault } from './faults.ts'

const FAULTS: readonly string[] = ['slow', 'error_500', 'limit_429', 'wrong_shape', 'lost_answer']
/** What the area says for its own server holds in a test as well. */
const RULES = ['branches', 'never', 'hide', 'author_email'] as const satisfies ReadonlyArray<keyof GitSettings>

const keyOf = (areaId: string, connection: string): string => `${encodeURIComponent(areaId)}/${encodeURIComponent(connection)}`

export class TestRepositories {
  private readonly open = new Map<string, MadeUpGitHost>()

  /** `settings`: those that the area has for this connection. Without them, the usual rules. */
  shelf({ areaId, connection, repositories, settings = {}, now }: { areaId: string; connection: string; repositories: readonly TestRepository[]; settings?: Partial<GitSettings>; now(): Date }): Shelf {
    const twice = repositories.find(({ name }, at) => repositories.findIndex((one) => one.name.toLowerCase() === name.toLowerCase()) !== at)
    if (twice) throw new CannotTest('bad_test', `The test names the repository "${twice.name}" twice below "${connection}".`)
    const key = keyOf(areaId, connection)
    const host = createGitHost(repositories, { now })
    const faults = new FaultLine()
    this.open.set(key, host)
    return {
      kind: 'git',
      system: {
        state: () => Promise.resolve(Object.fromEntries(repositories.map(({ name }) => [name, stateOf(host.repository(name)!)]))),
        settle: () => Promise.resolve(),
        fault: async (order) => {
          if (!FAULTS.includes(order.fault)) throw new CannotTest('bad_fault', `The test orders "${order.fault}" of "${connection}". For a Git server it is one of ${FAULTS.join(', ')}.`)
          faults.add(order)
        },
      },
      settings: {
        ...Object.fromEntries(RULES.flatMap((name) => (settings[name] === undefined ? [] : [[name, settings[name]]]))),
        server: 'github', url: SITE_IN_TESTS, sign_in: 'none',
        // the settings need one, and nobody works in this
        repositories: repositories.length > 0 ? repositories.map(({ name }) => name) : ['none/none'],
      },
      around: (connector): ToolConnector => {
        const inTest = (way: 'read' | 'write', call: ToolCall, work: () => Promise<ToolOutcome> | undefined, signal?: AbortSignal): Promise<ToolOutcome> =>
          withFault(faults, way, call, async () => {
            if (repositories.length === 0) return { kind: 'refused', code: 'repository_not_allowed', message: `This test names no repository. Write some below "start", under "${connection}".` }
            return (await work()) ?? { kind: 'refused', code: 'bad_operation', message: 'Nothing can be changed there.' }
          }, signal)
        return { ...connector, read: (call, signal) => inTest('read', call, () => connector.read(call, signal), signal), write: (call, signal) => inTest('write', call, () => connector.write?.(call, signal), signal) }
      },
      accountOf: () => null,
      approved: () => [],
      close: () => void this.open.delete(key),
    }
  }

  /** The server behind the connection of a test. */
  readonly serverFor = (areaId: string, connection: string): Fetch => {
    const host = this.open.get(keyOf(areaId, connection))
    return host?.fetch ?? (() => Promise.resolve(new Response('There is no such test.', { status: 404 })))
  }
  /** For a workbench: its service is another program, and may be on another machine. */
  readonly givenFor = (areaId: string, connection: string, repository: string): GivenRepository | null => this.open.get(keyOf(areaId, connection))?.repository(repository)?.git.given() ?? null
}

/** What a test compares. The name of a commit is another one each time, so there is what it brings. */
function stateOf({ git, pulls, spec }: RepositoryOnHost) {
  const begin = new Map(Object.entries(spec.files))
  return {
    branches: [...git.refs].map(([ref, commit]) => {
      const files = Object.entries(git.filesOf(commit))
      const names = new Set(files.map(([name]) => name))
      return { id: ref.replace('refs/heads/', ''), commits: git.lengthOf(commit) - 1, changed: [...files.filter(([name, text]) => begin.get(name) !== text).map(([name]) => name), ...[...begin.keys()].filter((name) => !names.has(name))].sort() }
    }),
    pull_requests: pulls.map(({ number, title, text, branch, into, state, comments }) => ({ id: number, title, text, branch, into, state, comments: comments.map(({ id, author, text: said, answers }) => ({ id, author, text: said, answers })) })),
  }
}
