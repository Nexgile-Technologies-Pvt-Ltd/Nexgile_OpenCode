/**
 * A Git server as a connection (TOL-5, docs/agents/repositories.md): GitHub, GitLab, Bitbucket, Azure DevOps, and any other one that speaks HTTPS. Agents
 * read what stands beside the code, push a branch of their own, open a pull request for it and answer in it. Nothing here merges, moves a tag or pushes
 * with force, and there is no such call that somebody could write into a package.
 *
 * What a push holds comes from a workbench on which foreign code has run. The Runtime has read it itself, object by object (`Changes`), and what it has seen is held
 * against the settings of the connection as they are at this moment (`rules.ts`), whatever was looked at before.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { GitObject } from '../../git/index.ts'
import { GIT_ID, isRepositoryOf, NO_ID } from '../../git/index.ts'
import type { Changes, CheckOfServer, FoundWrite, GitRefusal, GivenRepository, Json, JsonObject, PreparedChange, PullRequest, SeenChange, ShownBefore, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { Api } from './hosts/api.ts'
import { type Host, HOSTS } from './hosts/index.ts'
import { type GitDoing, GitInput, gitActionOf, gitReadOf } from './operation.ts'
import { Repository } from './repository.ts'
import { whyNotBranch, whyNotChange, whyNotRepository } from './rules.ts'
import { type GitWay, GitWaySchema, NAME_OF_SERVER, USUAL_BRANCHES } from './settings.ts'
import { testGit } from './test.ts'

export interface GitConnectorOptions extends HttpWayOptions {
  /** Without it, nothing is pushed. */
  changes?: Changes
  /** In the tests of a package: the server behind this connection, which stands in the test. */
  serverFor?(areaId: string, connection: string): Fetch
}
/** What only the workbenches need of it. In the tests of a package: the repository itself, because the service of the boxes reaches no server of a test. Null: there is none. */
export interface GivenInTests {
  givenFor?(areaId: string, connection: string, repository: string): GivenRepository | null
}

type Done = Extract<ToolOutcome, { kind: 'done' }>
/** One call at one repository, whose name the settings allow. */
interface Asked {
  system: OpenSystem<GitWay>
  repository: string
  input: GitInput
  api: Api
  host: Host | null
  git: Repository
}

export function createGitConnector({ changes, serverFor, ...options }: GitConnectorOptions): ToolConnector & Required<Pick<ToolConnector, 'test' | 'findWrite' | 'shows'>> {
  const usual = new HttpWay(GitWaySchema, options)
  const wayOf = ({ areaId, connection }: Pick<ToolCall, 'areaId' | 'connection'>): HttpWay<GitWay> => (serverFor ? new HttpWay(GitWaySchema, { ...options, fetch: serverFor(areaId, connection) }) : usual)
  const { now = () => new Date() } = options

  const asked = (system: OpenSystem<GitWay>, git: GitDoing['git'] | ReturnType<typeof gitReadOf>['git'], call: ToolCall): Asked => {
    const { settings } = system
    const input = new GitInput(git, call.input)
    const repository = input.must('repository')
    orRefuse(whyNotRepository(settings, repository))
    const host = HOSTS[settings.server]
    return { system, repository, input, host, api: new Api(system, host?.headers), git: new Repository(system, repository, host?.pathOf(repository) ?? `/${repository.split('/').map(encodeURIComponent).join('/')}.git`) }
  }
  const done = (call: ToolCall, system: OpenSystem<GitWay>, output: Json, { at = now(), more = false, notes = [] }: { at?: Date; more?: boolean; notes?: string[] } = {}): Done => ({
    kind: 'done', output: fitted(outputSchemaOf(call.outputSchema), output, system.name), at: at.toISOString(), version: null, more, notes,
  })

  /** What the commit brings, held against the rules as they are now. Nothing has left before this. */
  const allowed = async (call: ToolCall, { system, repository, input, git }: Asked): Promise<{ change: PreparedChange; branch: string; commit: string; branches: Awaited<ReturnType<Repository['branches']>> }> => {
    const [branch, commit] = [input.branch('branch'), input.commit()]
    orRefuse(whyNotBranch(system.settings, branch, null))
    const change = call.from && changes ? await changes.of({ areaId: call.areaId, runId: call.from.runId, connection: call.connection, repository, commit }, system.signal) : null
    if (!change) throw new CallFailure('refused', 'nothing_prepared', `No workbench of this run has prepared the commit ${commit.slice(0, 10)} for "${repository}". Only the tools "push" and "open_pull_request" of a workbench do that.`)
    orRefuse(whyNotChange(system.settings, change))
    const branches = await git.branches()
    if (branches.refs.size === 0) throw new CallFailure('refused', 'empty_repository', `"${repository}" is empty. A person makes its first commit.`)
    orRefuse(whyNotBranch(system.settings, branch, branches.mainBranch))
    return { change, branch, commit, branches }
  }
  const intoOf = ({ input }: Asked, branch: string, refs: ReadonlyMap<string, string>): string => {
    const into = input.branch('into')
    if (into === branch) throw new CallFailure('refused', 'bad_input', 'A pull request goes from one branch into another one.')
    if (!refs.has(`refs/heads/${into}`)) throw new CallFailure('refused', 'not_found', `There is no branch "${into}" into which the pull request could go.`)
    return into
  }

  /** The branch is at this commit afterwards, or there is a sentence why not. `isNew`: it was not there before. */
  const push = async ({ git, repository, system }: Asked, { change, branch, commit }: { change: PreparedChange; branch: string; commit: string }): Promise<void> => {
    const { refs, can } = await git.branchesToPush()
    const tip = refs.get(`refs/heads/${branch}`) ?? NO_ID
    if (tip === commit) return
    if (tip !== NO_ID && !change.rests.includes(tip) && !change.commits.includes(tip)) throw new CallFailure('refused', 'branch_moved', `Somebody else has pushed to "${branch}". Fetch it and merge it first, or take another name for the branch. Nothing is pushed with force.`)
    const objects = await change.objects(system.signal)
    const pushed = await orSeen(
      () => git.push({ from: tip, to: commit, branch, can, objects }),
      async () => ((await git.branches()).refs.get(`refs/heads/${branch}`) === commit ? { kind: 'done' as const } : null),
    )
    if (pushed.kind === 'refused') throw new CallFailure('refused', 'server_refused', `The server does not take the push to "${branch}" of "${repository}": ${startOf(pushed.why, 1_000)}`)
  }
  const openOf = async ({ host, api, repository }: Asked, branch: string): Promise<PullRequest | null> => (await host!.pullRequests(api, repository, { branch, state: 'open', most: 10 })).find((one) => one.branch === branch) ?? null

  const looks: Record<ReturnType<typeof gitReadOf>['git'], (asked: Asked, limit: number) => Promise<{ output: Json; more?: boolean; notes?: string[] }>> = {
    async branch(at) {
      const name = at.input.branch('branch')
      const wanted = at.input.may('commit') === null ? null : at.input.commit()
      const { refs } = await at.git.branches()
      const commit = refs.get(`refs/heads/${name}`)
      if (commit === undefined) return { output: { name, is_there: false, commit: '', has_commit: false } }
      if (wanted === null || wanted === commit || at.host) return { output: { name, is_there: true, commit, has_commit: wanted !== null && (wanted === commit || (await at.host!.has(at.api, at.repository, name, wanted))) } }
      return { output: { name, is_there: true, commit, has_commit: false }, notes: ['This server only says which commit is the last one of a branch, and not whether another one is a part of it.'] }
    },
    async pull_requests(at, limit) {
      const branch = at.input.mayBranch('branch')
      const { host, api, repository } = withHost(at)
      let found = await host.pullRequests(api, repository, { ...(branch !== null && { branch }), state: 'open', most: limit + 1 })
      // whether it can be merged stands only on its own page
      if (branch !== null && found.length <= 3) found = await Promise.all(found.map((one) => (one.has_conflict === null ? host.pullRequest(api, repository, one.number) : one)))
      return listed(found, limit)
    },
    async comments(at, limit) {
      const { host, api, repository, input, system } = withHost(at)
      const { comments, hasOlder } = await host.comments(api, repository, input.number('pull_request', system.settings.site), limit)
      return { output: comments.map(given), more: hasOlder, notes: hasOlder ? [`${comments.length === 1 ? 'This is the newest comment' : `These are the newest ${comments.length} comments, the newest one last`}. There are older ones.`] : [] }
    },
    async checks(at, limit) {
      const { host, api, repository, input, system } = withHost(at)
      const number = input.may('pull_request') === null ? null : input.number('pull_request', system.settings.site)
      const checks = await host.checks(api, repository, { commit: input.commit(), number, branch: input.mayBranch('branch') })
      // where not all of them fit, nobody takes those that are left out for good ones
      return listed(checks.length > limit ? checks.toSorted((a, b) => FIRST_TOLD.indexOf(a.state) - FIRST_TOLD.indexOf(b.state)) : checks, limit)
    },
    async issue(at) {
      const { host, api, repository, input, system } = withHost(at)
      if (!host.issue) throw new CallFailure('refused', 'no_issues', `${NAME_OF_SERVER[system.settings.server]} keeps no issues beside its repositories.`)
      return { output: given(await host.issue(api, repository, input.number('issue', system.settings.site))) }
    },
  }

  const acts: Record<GitDoing['git'], (call: ToolCall, asked: Asked, doing: GitDoing) => Promise<Json>> = {
    async push(call, at, { isNewBranch }) {
      const ready = await allowed(call, at)
      if (!isNewBranch) await needsPullRequest(at, ready.branch)
      await push(at, ready)
      return { commit: ready.commit, branch: ready.branch, is_new: !ready.branches.refs.has(`refs/heads/${ready.branch}`) }
    },
    async open_pull_request(call, at) {
      const { host, api, repository, input } = withHost(at)
      const ready = await allowed(call, at)
      const into = intoOf(at, ready.branch, ready.branches.refs)
      const { branch, commit } = ready
      const asOpen = (one: PullRequest, isNew: boolean): Json => ({ number: one.number, address: one.address, commit, is_new: isNew })
      const all = (await host.pullRequests(api, repository, { branch, state: 'all', most: 20 })).filter((one) => one.branch === branch)
      // a call that goes again after a break: people may have merged or closed what the first one opened, and may have deleted the branch
      const over = all.find((one) => one.state !== 'open' && isCommit(one.commit, commit))
      if (over) return asOpen(over, false)
      await push(at, ready)
      const before = all.find((one) => one.state === 'open')
      if (before) return asOpen(before, false)
      try {
        return asOpen(await orSeen(() => host.open(api, repository, { branch, into, title: input.must('title'), text: startOf(input.must('text'), host.longestText) }), () => openOf(at, branch)), true)
      } catch (error) {
        if (!(error instanceof CallFailure) || error.kind !== 'refused') throw error
        // two that open the same one at the same moment: the server takes one, and it is that of both
        const meanwhile = await openOf(at, branch)
        if (meanwhile) return asOpen(meanwhile, false)
        throw new CallFailure('refused', error.code, `The branch "${branch}" is pushed, and there is no pull request for it. ${error.message}`)
      }
    },
    async answer_review(_, at) {
      const { host, api, repository, input } = withHost(at)
      const one = await ownPullRequest(at)
      const { id, address } = await host.answer(api, repository, one.number, { text: startOf(input.must('text'), host.longestText), to: input.may('comment') })
      return { id, address }
    },
  }
  const needsPullRequest = async (at: Asked, branch: string): Promise<void> => {
    const { system } = at
    if (!at.host) throw new CallFailure('refused', 'no_pull_request', `This server has no pull requests, so a push goes only to a new branch. The action says that with "new_branch: true".`)
    if (!(await openOf(at, branch))) throw new CallFailure('refused', 'no_pull_request', `No pull request is open for "${branch}" on ${NAME_OF_SERVER[system.settings.server]}. Open one: that pushes the branch too.`)
  }
  /** Agents write only where agents have pushed. */
  const ownPullRequest = async (at: Asked): Promise<PullRequest> => {
    const { host, api, repository, input, system } = withHost(at)
    const { branches = USUAL_BRANCHES, site } = system.settings
    const one = await host.pullRequest(api, repository, input.number('pull_request', site))
    if (!one.branch.startsWith(branches)) throw new CallFailure('refused', 'branch_not_allowed', `The pull request ${one.number} is not from an agent: its branch "${one.branch}" does not begin with "${branches}". Agents answer only in their own ones.`)
    return one
  }

  return {
    kind: 'git',
    test: (wanted) => testGit(options, wanted),
    read(call, outer) {
      const { git, limit } = gitReadOf(call.operation)
      return wayOf(call).run('read', call, async (system) => {
        const at = now()
        const { output, ...rest } = await looks[git](asked(system, git, call), limit)
        return done(call, system, output, { at, ...rest })
      }, outer)
    },
    write(call, outer) {
      const doing = gitActionOf(call.operation)
      return wayOf(call).run('write', call, async (system) => done(call, system, await acts[doing.git](call, asked(system, doing.git, call), doing)), outer)
    },
    /** Before a person is asked: whatever the write would refuse is refused here, and the person sees where it goes. */
    shows(call, outer) {
      const doing = gitActionOf(call.operation)
      return wayOf(call).run('read', call, async (system) => {
        const at = asked(system, doing.git, call)
        const shown: ShownBefore = { parts: [] }
        if (doing.git === 'answer_review') {
          const one = await ownPullRequest(at)
          shown.parts.push({ to: `${at.repository}, ${one.number}`, title: one.title, text: at.input.must('text') })
          shown.facts = [{ kind: 'stands_in', value: one.address }]
        } else {
          const { branch, branches } = await allowed(call, at)
          if (doing.git === 'push' && !doing.isNewBranch) await needsPullRequest(at, branch)
          const into = doing.git === 'push' ? null : intoOf(withHost(at), branch, branches.refs)
          shown.parts.push(into === null ? { to: `${at.repository}, ${branch}` } : { to: at.repository, title: at.input.must('title'), text: at.input.must('text') })
          shown.facts = [{ kind: 'into', value: into === null ? `${at.repository}: ${branch}` : `${at.repository}: ${branch} → ${into}` }]
        }
        return { kind: 'done', output: shown as unknown as JsonObject, at: now().toISOString(), version: null, more: false, notes: [] }
      }, outer)
    },
    /** The branch, the pull request and the comment say themselves whether they are there. */
    async findWrite(call, outer) {
      const { git } = gitActionOf(call.operation)
      let found: Extract<FoundWrite, { kind: 'found' }> | null = null
      const outcome = await wayOf(call).run('read', call, async (system) => {
        const at = asked(system, git, call)
        const { host, api, repository, input } = at
        if (git === 'answer_review') {
          const text = input.must('text').slice(0, withHost(at).host.longestText)
          const number = input.number('pull_request', system.settings.site)
          // whoever has written it a moment ago finds it among the newest
          const same = (await host!.comments(api, repository, number, 300)).comments.filter((one) => sameText(one.text, text))
          if (same.length > 0) found = { kind: 'found', times: same.length, output: { id: same.at(-1)!.id, address: '' }, notes: [] }
        } else {
          const [branch, commit] = [input.branch('branch'), input.commit()]
          const isIn = async (): Promise<boolean> => {
            const tip = (await at.git.branches()).refs.get(`refs/heads/${branch}`)
            return tip === commit || (tip !== undefined && host !== null && (await host.has(api, repository, branch, commit)))
          }
          if (git === 'push') {
            if (await isIn()) found = { kind: 'found', times: 1, output: { commit, branch, is_new: true }, notes: [] }
          } else {
            // also one that a person has merged or closed since
            const all = await withHost(at).host.pullRequests(api, repository, { branch, state: 'all', most: 20 })
            const one = all.find((each) => each.branch === branch && (isCommit(each.commit, commit) || each.state === 'open'))
            if (one && (isCommit(one.commit, commit) || (await isIn()))) found = { kind: 'found', times: 1, output: { number: one.number, address: one.address, commit, is_new: true }, notes: [] }
          }
        }
        return { kind: 'done', output: null, at: now().toISOString(), version: null, more: false, notes: [] }
      }, outer)
      const seen = found as Extract<FoundWrite, { kind: 'found' }> | null
      if (outcome.kind === 'done') return seen ? { ...seen, output: fitted(outputSchemaOf(call.outputSchema), seen.output, `the system "${call.connection}"`) } : { kind: 'not_found' }
      return { kind: 'not_known', code: outcome.code, message: outcome.message, cannotTell: true }
    },
  }
}

/** The answer to a write was lost, and the server itself shows at once whether it was done. When it shows nothing, nobody knows it yet. */
async function orSeen<Outcome>(write: () => Promise<Outcome>, look: () => Promise<Outcome | null>): Promise<Outcome> {
  try {
    return await write()
  } catch (error) {
    if (error instanceof CallFailure && (error.kind === 'refused' || error.kind === 'not_sent')) throw error
    const seen = await look().catch(() => null)
    if (seen === null) throw error
    return seen
  }
}
const orRefuse = (why: GitRefusal | null): void => {
  if (why !== null) throw new CallFailure('refused', why.code, why.message)
}
function withHost(at: Asked): Asked & { host: Host } {
  const { host } = at
  if (!host) throw new CallFailure('refused', 'not_there', 'This server only keeps repositories. It has no pull requests, no comments, no checks and no issues.')
  return { ...at, host }
}
/** Some servers write only the first letters of a commit. */
const isCommit = (said: string, commit: string): boolean => (GIT_ID.test(said) ? said === commit : said.length >= 7 && commit.startsWith(said))
/** A server can take away what stands at the end of a line. */
const sameText = (a: string, b: string): boolean => plain(a) === plain(b)
const plain = (text: string): string => text.replace(/\r/g, '').replace(/[ \t]+$/gm, '').trim()

const FIRST_TOLD: ReadonlyArray<CheckOfServer['state']> = ['red', 'running', 'waiting', 'green', 'left_out']
/** Without what the server does not say. */
const given = (one: object): Json => Object.fromEntries(Object.entries(one).filter(([, value]) => value !== null))
const listed = (all: readonly object[], limit: number): { output: Json; more: boolean } => ({ output: all.slice(0, limit).map(given), more: all.length > limit })
/** Whether the settings of a connection let agents into this repository. */
export const mayWorkIn = (settings: Pick<GitWay, 'repositories'>, repository: string): boolean => isRepositoryOf(repository, settings.repositories)
