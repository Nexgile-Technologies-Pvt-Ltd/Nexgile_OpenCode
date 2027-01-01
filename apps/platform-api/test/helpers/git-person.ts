/** A person who works in a repository of the fake GitHub with Git itself, past the platform: commits on a branch, of which GitHub tells. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitEnv } from '../../../../infra/dev/fake-github/repos.ts'
import type { FakeGitHub } from '../../../../infra/dev/fake-github/server.ts'

/** What a person does to the files of a branch: a text, bytes, a link to another path, or gone. */
export type Edit = string | Uint8Array | { link: string } | null
export interface PushOptions {
  branch?: string
  message?: string
  author?: string
  /** The commit it is made on; the branch's head without it. */
  onto?: string
  /** GitHub's id of the account that pushed. */
  sender?: number
  /** Whether GitHub tells of it. */
  told?: boolean
  /** Another repository than the connected one. */
  repo?: string
}

export interface GitPerson {
  git(args: string[], input?: string | Uint8Array, repo?: string): string
  /** A commit on a branch, with Git, and the push GitHub tells of. */
  push(files: Record<string, Edit>, options?: PushOptions): Promise<string>
  /** The files of a folder on a branch, as a clone has them. */
  folder(folder: string, ref?: string, repo?: string): Record<string, string>
  /** The first lines of the commits of a branch, the newest first. */
  log(range: string, repo?: string): string[]
  close(): void
}

/** `main`: the repository that is meant when none is named. */
export function gitPerson(gh: FakeGitHub, main: string): GitPerson {
  const temp = mkdtempSync(join(tmpdir(), 'git-person-'))
  let n = 0
  const git = (args: string[], input?: string | Uint8Array, repo = main, more: Record<string, string> = {}): string => {
    const done = Bun.spawnSync(['git', ...args], { cwd: gh.state.gitDir(repo), env: gitEnv(more), ...(input !== undefined && { stdin: Buffer.from(input) }) })
    if (done.exitCode !== 0) throw new Error(`git ${args[0]}: ${done.stderr.toString()}`)
    return done.stdout.toString()
  }
  return {
    git: (args, input, repo) => git(args, input, repo),
    async push(files, { branch = 'main', message = 'A person changes files', author = 'Robin Repository', onto, sender = 5001, told = true, repo = main } = {}) {
      const before = gh.state.sha(repo, branch)
      const parent = onto ?? before!
      const index = { GIT_INDEX_FILE: join(temp, `index-${++n}`) }
      git(['read-tree', parent], undefined, repo, index)
      for (const [path, edit] of Object.entries(files)) {
        if (edit === null) git(['update-index', '--index-info'], `0 ${'0'.repeat(40)}\t${path}\n`, repo, index)
        else {
          const isLink = typeof edit === 'object' && 'link' in edit
          const blob = git(['hash-object', '-w', '--stdin'], isLink ? edit.link : edit, repo).trim()
          git(['update-index', '--add', '--cacheinfo', `${isLink ? '120000' : '100644'},${blob},${path}`], undefined, repo, index)
        }
      }
      const tree = git(['write-tree'], undefined, repo, index).trim()
      const [name, email] = [author, 'robin@octo.test']
      const commit = git(['commit-tree', tree, '-p', parent, '-F', '-'], message, repo, { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email }).trim()
      git(['update-ref', `refs/heads/${branch}`, commit], undefined, repo)
      if (told) {
        const payload = gh.webhookPayload('push', { repo, branch, ...(before && { before }) }) as Record<string, unknown>
        await fetch(`${gh.apiUrl}/_dev/webhooks/push`, { method: 'POST', body: JSON.stringify({ payload: { ...payload, forced: onto !== undefined, sender: { id: sender, login: 'octo-person', type: 'User' } } }) })
      }
      return commit
    },
    folder(folder, ref = 'main', repo = main) {
      const listed = git(['ls-tree', '-r', '--name-only', '-z', ref, '--', folder === '' ? '.' : `${folder}/`], undefined, repo).split('\0').filter(Boolean)
      return Object.fromEntries(listed.map((path) => [folder === '' ? path : path.slice(folder.length + 1), git(['show', `${ref}:${path}`], undefined, repo)]))
    },
    log: (range, repo) => git(['log', '--format=%s', range], undefined, repo).split('\n').filter(Boolean),
    close: () => rmSync(temp, { recursive: true, force: true }),
  }
}
