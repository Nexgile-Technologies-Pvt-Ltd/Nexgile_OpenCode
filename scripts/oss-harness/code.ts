/**
 * The open-source code of an assignment on this machine: cloned at the pinned commit into `infra/.data/oss/` (which Git
 * ignores), and put from there into a made-up Git host of the local stack.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OssRepository } from './repositories.ts'

/** Enough history for the pages that read it (history of lines, past versions, drift), and still a fast clone. */
const HISTORY = 100

export const HOSTS = ['github', 'gitlab', 'azure', 'bitbucket', 'bitbucket-server'] as const
export type Host = (typeof HOSTS)[number]

const SNAPSHOT_AUTHOR = { GIT_AUTHOR_NAME: 'Upstream snapshot', GIT_AUTHOR_EMAIL: 'snapshot@example.test', GIT_COMMITTER_NAME: 'Upstream snapshot', GIT_COMMITTER_EMAIL: 'snapshot@example.test' }

function git(dir: string, args: string[], more: { secret?: string; ca?: string } = {}): string {
  // No filter of Git LFS and no hook of the machine: the code is stored as it is
  const run = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...SNAPSHOT_AUTHOR, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', ...(more.ca ? { GIT_SSL_CAINFO: more.ca } : {}) }, maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) {
    const said = `${run.stderr ?? ''}${run.error?.message ?? ''}`.trim()
    throw new Error(`git ${args.find((a, i) => a !== '-c' && args[i - 1] !== '-c')} failed in ${dir}: ${(more.secret ? said.replaceAll(more.secret, '<token>') : said).slice(0, 600)}`)
  }
  return run.stdout.trim()
}

export const checkoutDir = (dataDir: string, repository: OssRepository): string => join(dataDir, 'oss', repository.name)

/** The pinned commit with its newest history and files; nothing when it is there already. */
export function cloneUpstream(dataDir: string, repository: OssRepository): string {
  const dir = checkoutDir(dataDir, repository)
  if (existsSync(join(dir, '.git')) && spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout.trim() === repository.commit) return dir
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '--quiet'])
  git(dir, ['fetch', '--quiet', '--no-tags', '--depth', String(HISTORY), `https://github.com/${repository.upstream}.git`, repository.commit])
  git(dir, ['checkout', '--quiet', '--force', repository.commit])
  return dir
}

/** The files of the checkout as one commit without a parent: a host that takes no shallow push takes this. */
const snapshotOf = (dir: string, repository: OssRepository): string => git(dir, ['commit-tree', 'HEAD^{tree}', '-m', `${repository.upstream} at ${repository.commit}`])

async function post(url: string, body: string | URLSearchParams, headers: Record<string, string> = {}, init: object = {}): Promise<Response> {
  return fetch(url, { method: 'POST', body, headers, redirect: 'manual', signal: AbortSignal.timeout(30_000), ...init })
}

const PORTS = { github: 'NEXGILE_DEV_GITHUB_PORT', gitlab: 'NEXGILE_DEV_GITLAB_PORT', azure: 'NEXGILE_DEV_AZURE_DEVOPS_PORT', bitbucket: 'NEXGILE_DEV_BITBUCKET_PORT' } as const
const DEFAULT_PORTS = { github: 4110, gitlab: 4111, azure: 4141, bitbucket: 4142 } as const
const portOf = (host: keyof typeof PORTS): number => Number(process.env[PORTS[host]]) || DEFAULT_PORTS[host]

/** Puts the clone into the fake GitHub, with its history, as `<account>/<name>`, and lets the account's App installation read it. */
export async function loadIntoGitHub(o: { dataDir: string; repository: OssRepository; account: string }): Promise<string> {
  const dir = cloneUpstream(o.dataDir, o.repository)
  const made = await post(`http://127.0.0.1:${portOf('github')}/new`, new URLSearchParams({ owner: o.account, name: o.repository.name, description: '', visibility: 'private', grant: 'on' }))
  const bare = join(o.dataDir, 'git', o.account, `${o.repository.name}.git`)
  if (!existsSync(bare)) throw new Error(`the fake GitHub made no repository ${o.account}/${o.repository.name} (status ${made.status}): is the App installed on ${o.account}?`)
  git(bare, ['fetch', '--quiet', '--update-shallow', '--force', dir, 'HEAD:refs/heads/main'])
  return `${o.account}/${o.repository.name}`
}

/** Where each of the other made-up hosts keeps the repository, and what to connect in Nexgile to see it. */
export async function loadIntoHost(o: { dataDir: string; repository: OssRepository; host: Exclude<Host, 'github'> }): Promise<string> {
  const dir = cloneUpstream(o.dataDir, o.repository)
  const name = o.repository.name
  const command = async (port: number, path: string, body: object): Promise<void> => {
    const answer = await post(`http://127.0.0.1:${port}/_dev/${path}`, JSON.stringify(body))
    if (!answer.ok) throw new Error(`${path} answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
  }
  const push = (url: string, user: string, token: string, how: { host?: string; ca?: string }): void => {
    const remote = new URL(url)
    remote.username = user
    remote.password = token
    const host = how.host ? ['-c', `http.extraHeader=x-fake-host: ${how.host}`] : []
    git(dir, ['-c', 'http.postBuffer=1048576000', '-c', 'push.negotiate=false', ...host, 'push', '--quiet', '--force', remote.toString(), `${snapshotOf(dir, o.repository)}:refs/heads/main`], { secret: token, ca: how.ca })
  }
  switch (o.host) {
    case 'bitbucket':
      await command(portOf('bitbucket'), 'repository', { workspace: 'fabrikam', name })
      push(`http://127.0.0.1:${portOf('bitbucket')}/fabrikam/${name}.git`, 'x-token-auth', 'made-up-bitbucket-workspace-token', { host: 'bitbucket.org' })
      return `fabrikam/${name} (connect https://bitbucket.org/fabrikam; http://127.0.0.1:${portOf('bitbucket')}/_dev lists its tokens)`
    case 'bitbucket-server':
      await command(portOf('bitbucket'), 'server_repository', { project: 'SHOP', name })
      push(`http://127.0.0.1:${portOf('bitbucket')}/git/scm/shop/${name}.git`, 'x-token-auth', 'made-up-bitbucket-server-project-token', { host: 'bitbucket.contoso.test' })
      return `SHOP/${name} (connect https://bitbucket.contoso.test/git/projects/SHOP; http://127.0.0.1:${portOf('bitbucket')}/_dev lists its tokens)`
    case 'azure':
      await command(portOf('azure'), 'repository', { organisation: 'fabrikam', project: 'Shop', name })
      push(`http://127.0.0.1:${portOf('azure')}/fabrikam/Shop/_git/${name}`, 'x', 'made-up-azure-devops-personal-token', { host: 'dev.azure.com' })
      return `Shop/${name} (connect https://dev.azure.com/fabrikam; http://127.0.0.1:${portOf('azure')}/_dev lists what to enter)`
    case 'gitlab': {
      const files = join(o.dataDir, 'fake-gitlab')
      const ca = join(files, 'tls', 'cert.pem')
      const token = readFileSync(join(files, 'token'), 'utf8').trim()
      const base = `https://localhost:${portOf('gitlab')}`
      // Group 11 is acme/platform. 422 is "has already been taken": the push below brings it up to date
      const made = await post(`${base}/projects/new`, new URLSearchParams({ namespace_id: '11', name }), {}, { tls: { ca: readFileSync(ca, 'utf8') } })
      if (made.status !== 201 && made.status !== 422) throw new Error(`the fake GitLab made no project (status ${made.status})`)
      push(`${base}/acme/platform/${name}.git`, 'oauth2', token, { ca })
      return `acme/platform/${name} (connect ${base} with the token in infra/.data/fake-gitlab/token)`
    }
  }
}
