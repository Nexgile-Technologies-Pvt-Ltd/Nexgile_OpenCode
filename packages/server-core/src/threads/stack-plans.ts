/**
 * PRQ-10 (#2324): what the coordinator needs of a repository before a stack begins: that there is one, what an existing large branch changes, and the commits of
 * its parts once a person starts them. It only reads, and adds commits that no branch has: the large branch stays as it is.
 */
import { existsSync } from 'fs'
import { join } from 'path'
import type { LoadedProject } from '@nexgile/shared/projects'
import { expandPath } from '@nexgile/shared/utils'
import { threadRepositories } from '@nexgile/shared/threads/folders'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import { prBaseBranch } from '@nexgile/shared/threads/pull-requests'
import { ONE_REPOSITORY, type PlannedStack } from '@nexgile/shared/threads/stacks'
import type { PlannedThread } from '@nexgile/shared/threads'
import { threadTrailer } from '@nexgile/shared/threads/worktrees'
import { BranchApart, type LargeBranch } from './stack-apart'
import type { StackGit } from './stack-git'
import { resolveBase } from '../services/coding-repos/worktree'
import { git, gitEnvOfApp, type ThreadWorktrees } from './worktrees'

/** How much of the changes one look shows, in characters. */
const SHOWN = 40_000

export interface SourceBranch {
  large: LargeBranch
  /** Files in a checkout of the branch that nobody committed: they are in no part. */
  uncommitted: number
}

export interface StackPlansHost {
  isOn(): boolean
  isFolderTrusted(folder: string): boolean
}

type Where = { branch: string; base?: string; repositories?: readonly string[] }

export class StackPlans {
  private readonly apart: BranchApart

  constructor(private readonly host: StackPlansHost, private readonly worktrees: ThreadWorktrees, private readonly git: StackGit) {
    this.apart = new BranchApart(git, worktrees.base)
  }

  isOn(): boolean {
    return this.host.isOn()
  }

  /** The repository that a stack is for. Throws, in words, where none can be: no repository, nothing committed yet, more than one. */
  async repository(project: LoadedProject, repositories: readonly string[] = []): Promise<{ root: string; repository?: string }> {
    const named = [...new Set(repositories.map(one => one.trim()).filter(Boolean))]
    if (named.length > 1) throw new Error(ONE_REPOSITORY)
    const top = project.config.workingDirectory?.trim()
    if (!top) throw new Error('The workstream has no folder, so there is no repository for a stack.')
    const folder = expandPath(top)
    if (!this.host.isFolderTrusted(folder)) throw new Error('The folder of the workstream is not trusted yet: the person decides that first.')
    const own = named.length ? threadRepositories(named, folder, dir => existsSync(join(dir, '.git'))) : undefined
    const other = own?.folder ?? own?.repoFolders[0]
    const root = await this.worktrees.repoRootOf(other ?? folder)
    if (!root) throw new Error('The folder of the workstream is no Git repository. Where it holds several, name the one that the stack is for.')
    if (!await this.worktrees.hasCommits(root)) throw new Error('The repository has no commit yet, so nothing can stand on anything.')
    if (!await this.worktrees.hasHostedRemote(root)) throw new Error('The repository has no Git server (`origin`) where pull requests could be opened.')
    return { root, ...(other ? { repository: other } : {}) }
  }

  /** What an existing branch changes, read anew from the Git server where that has it. */
  async source(project: LoadedProject, where: Where): Promise<SourceBranch & { repository?: string }> {
    const { root, repository } = await this.repository(project, where.repositories)
    const branch = where.branch.trim().replace(/^refs\/heads\//, '').replace(/^origin\//, '')
    if (!branch || branch.startsWith('-') || !(await git(root, ['check-ref-format', '--branch', branch])).ok) throw new Error(`"${where.branch}" is not the name of a branch.`)
    const into = where.base?.trim() || projectThreadSettings(project.config).baseBranch
    const base = into ? await this.worktrees.namedBase(root, into) : await resolveBase(root)
    const large = await this.apart.read(root, { branch, commit: await this.newest(root, branch), base: prBaseBranch(base), into: base })
    return { large, uncommitted: await this.uncommitted(root, branch), ...(repository ? { repository } : {}) }
  }

  show(project: LoadedProject, where: Where, large: LargeBranch, files: readonly string[]): Promise<string> {
    return this.repository(project, where.repositories).then(({ root }) => this.apart.show(root, large, files, SHOWN))
  }

  /** Divides the branch as a card would say it, and asks Git whether the parts together are the branch. Nothing of it is kept but the branch's newest commit. */
  async check(project: LoadedProject, source: SourceBranch & { repository?: string }, parts: ReadonlyArray<{ key: string; title: string; files?: readonly string[] }>, cardId: string): Promise<{ parts: Map<string, Required<Pick<PlannedThread, 'files' | 'size'>>>; stack: PlannedStack }> {
    const { root } = await this.repository(project, source.repository ? [source.repository] : [])
    const { large, repository } = source
    const made = await this.apart.make(root, large, parts.map(part => ({ key: part.key, files: part.files ?? [], message: part.title })), await gitEnvOfApp())
    await this.git.keep(root, `${cardId}/source`, large.commit)
    const { branch, base, commit, from, tree, size } = large
    return {
      parts: new Map(made.map(part => [part.key, { files: part.names, size: part.size }])),
      stack: { source: { branch, base, commit, from, tree, files: large.files.length, size }, ...(repository ? { repository } : {}) },
    }
  }

  /**
   * The commits of the parts of a card that a person starts: `ids` are the threads that they are for. Throws, in words, when the branch has other commits than when
   * the card was made, because the person read another change than the one that would be taken apart.
   */
  async commits(project: LoadedProject, cardId: string, stack: PlannedStack, parts: readonly PlannedThread[], ids: ReadonlyMap<string, string>): Promise<Map<string, string>> {
    const { source, repository } = stack
    if (!source) return new Map()
    const { root } = await this.repository(project, repository ? [repository] : [])
    const tip = await this.newest(root, source.branch).catch(() => undefined)
    if (tip && tip !== source.commit) throw new Error(`\`${source.branch}\` has other commits than when this card was made. Ask for the stack once more, so that nothing is left out.`)
    if (!await this.git.commitOf(root, source.commit)) throw new Error(`The commits of \`${source.branch}\` are not in the repository any more.`)
    const large = await this.apart.read(root, { branch: source.branch, commit: source.commit, base: source.base, into: source.from })
    if (large.tree !== source.tree || large.from !== source.from) throw new Error(`\`${source.branch}\` is not what it was when this card was made.`)
    const made = await this.apart.make(root, large, parts.map((part, i) => ({
      key: part.key,
      files: part.files ?? [],
      message: [
        part.title, '', `Part ${i + 1} of ${parts.length} of the branch ${source.branch} (${source.commit.slice(0, 12)}), which was taken apart.`, '',
        ...large.authors.slice(1).map(author => `Co-authored-by: ${author}`),
        threadTrailer(project.config.id, ids.get(part.key)!),
      ].join('\n'),
    })), await gitEnvOfApp(), cardId)
    return new Map(made.map(part => [part.key, part.commit]))
  }

  /** The newest commit of a branch: the repository's own when it has all that the Git server has. */
  private async newest(root: string, branch: string): Promise<string> {
    const [server, own] = [await this.git.remoteTip(root, branch), await this.git.branchTip(root, branch)]
    if (server.state !== 'there') {
      if (own) return own
      throw new Error(server.state === 'away' ? `\`${branch}\` could not be read: ${server.why}` : `There is no branch \`${branch}\` in this repository. A branch of another repository cannot be taken apart here.`)
    }
    if (!own || await this.git.isIn(root, own, server.commit)) return server.commit
    if (await this.git.isIn(root, server.commit, own)) return own
    throw new Error(`\`${branch}\` has other commits here than on the Git server. Bring the two together first.`)
  }

  private async uncommitted(root: string, branch: string): Promise<number> {
    if ((await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim() !== branch) return 0
    return (await git(root, ['--no-optional-locks', 'status', '--porcelain', '-z', '--no-renames'])).stdout.split('\0').filter(Boolean).length
  }
}
