#!/usr/bin/env bun
/**
 * The Bitbucket of the local stack (RPO-4, service `fake-bitbucket`, port 4142): a made-up Bitbucket Cloud. Development and
 * tests only: with NEXGILE_ENV set to staging or production it exits 1 at once. It listens on 127.0.0.1 and calls nothing.
 *
 * The fake is the one the platform's tests use (`apps/platform-api/test/fakes/fake-bitbucket-cloud.ts`). A request names the
 * real host in `x-fake-host` (`api.bitbucket.org`, or `bitbucket.org` for Git); under its own name the server answers the
 * pages of `made-up-server.ts`: `GET /_dev` says what to enter in Nexgile and lists the commands, such as
 * `curl -d '{"workspace":"fabrikam","repositories":2000}' http://127.0.0.1:4142/_dev/repository`.
 *
 * A test makes its own workspace and token, so that tests which use the same server do not meet.
 *
 * Usage: bun infra/dev/fake-bitbucket.ts [--port 4142]
 */
import { bitbucketDelivery } from '../../apps/platform-api/test/fakes/bitbucket-webhook.ts'
import { createFakeBitbucketCloud, type FakeBitbucketCloud, type FakeBitbucketRepository, type FakeTokenKind } from '../../apps/platform-api/test/fakes/fake-bitbucket-cloud.ts'
import { serveSources, type SourceServer } from '../../apps/platform-api/test/fakes/source-server.ts'
import { BadCommand, failCommand, need, ownPages, portOf, runMadeUp, type Commands, type Input } from './made-up-server.ts'
import { deliverHere } from './webhooks.ts'

export const FAKE_BITBUCKET_PORT = 4142

const WRITES = ['repository:write', 'pullrequest:write']

/** Made up: they open nothing but this server. */
export const DEV_BITBUCKET = {
  workspace: 'fabrikam',
  tokens: {
    /** Sees every repository of the workspace, and may write. */
    workspace: 'made-up-bitbucket-workspace-token',
    /** The repositories of the project SHOP. */
    project: 'made-up-bitbucket-project-token',
    /** `fabrikam/web` only. */
    repository: 'made-up-bitbucket-repository-token',
    /** Not enough for an export: it may only read. */
    readOnly: 'made-up-bitbucket-read-only-token',
  },
} as const

const REPOSITORIES: ReadonlyArray<{ slug: string; project: string; mainBranch?: string | null }> = [
  { slug: 'web', project: 'SHOP' },
  { slug: 'order-service', project: 'SHOP' },
  { slug: 'infrastructure', project: 'OPS', mainBranch: 'trunk' },
  { slug: 'empty', project: 'OPS', mainBranch: null },
]

export interface FakeBitbucketServer {
  server: SourceServer
  bitbucket: FakeBitbucketCloud
}

function fill(bitbucket: FakeBitbucketCloud): void {
  const { workspace: name, tokens } = DEV_BITBUCKET
  const workspace = bitbucket.workspace(name)
  for (const { slug, project, mainBranch = 'main' } of REPOSITORIES) {
    const repository = workspace.repository(slug, { project, mainBranch })
    if (mainBranch !== null) repository.write(mainBranch, { 'README.md': `# ${slug}\n` })
  }
  bitbucket.token(tokens.workspace, { kind: 'workspace', target: name, scopes: WRITES })
  bitbucket.token(tokens.project, { kind: 'project', target: `${name}/SHOP`, scopes: WRITES })
  bitbucket.token(tokens.repository, { kind: 'repository', target: `${name}/web`, scopes: WRITES })
  bitbucket.token(tokens.readOnly, { kind: 'workspace', target: name, scopes: ['repository', 'pullrequest'] })
}

function commandsOf(bitbucket: FakeBitbucketCloud, server: () => SourceServer): Commands {
  const workspaceOf = (i: Input) => bitbucket.workspace(need(i.workspace, 'workspace'))
  const repositoryOf = (i: Input) => workspaceOf(i).repository(need(i.name, 'name'))
  /** Of a workspace, as its owner adds one for all repositories. */
  const webhooks: Array<{ workspace: string; url: string; secret: string | null }> = []
  const tell = (repository: FakeBitbucketRepository, event: string, about: Parameters<FakeBitbucketRepository['event']>[0]) =>
    deliverHere(webhooks.filter(h => repository.fullName.startsWith(`${h.workspace}/`)).map(h => ({ url: h.url, ...bitbucketDelivery(h.secret, event, repository.event(about)) })))
  return {
    repository: {
      takes: '{ workspace, name?, repositories?, project?: <key>, mainBranch?: <name> | null, private?, branches?: [name], rename?, remove? }: a repository, or `repositories` made-up ones',
      run(i) {
        const workspace = workspaceOf(i)
        if (i.repositories) return workspace.fill(i.repositories, i.project)
        const name = need(i.name, 'name') as string
        if (i.remove) return workspace.removeRepository(name)
        const repository = workspace.repository(name, { project: i.project, mainBranch: i.mainBranch, private: i.private })
        if (repository.mainBranch !== null && repository.git.head(repository.mainBranch) === null) repository.write(repository.mainBranch, { 'README.md': `# ${name}\n` })
        for (const branch of (i.branches ?? []) as string[]) if (repository.git.head(branch) === null) repository.write(branch, { 'BRANCH.md': `${branch}\n` })
        if (i.rename) repository.slug = i.rename
        return { id: repository.id, fullName: repository.fullName }
      },
    },
    token: {
      takes: '{ token, kind?: "workspace" | "project" | "repository" | "person", target?: <workspace>, <workspace>/<PROJECT> or <workspace>/<repository>, scopes?: [name], expiresAt?, revoke? }: an access token, or a person\'s API token',
      run(i) {
        const value = need(i.token, 'token') as string
        if (i.revoke) return bitbucket.revoke(value)
        const kind = (i.kind ?? 'workspace') as FakeTokenKind
        if (!['workspace', 'project', 'repository', 'person'].includes(kind)) throw new BadCommand('kind is workspace, project, repository or person')
        bitbucket.token(value, { kind, target: need(i.target, 'target'), scopes: i.scopes ?? WRITES, ...(i.expiresAt === undefined ? {} : { expiresAt: Number(new Date(i.expiresAt)) }) })
      },
    },
    commit: {
      takes: '{ workspace, name, files: { <path>: <text> | null }, branch?, from?, message? }: one commit on a branch, which is made when it is not there (from `from` or the main branch); null removes a file',
      run(i) {
        const repository = repositoryOf(i)
        const branch = (i.branch ?? repository.mainBranch ?? 'main') as string
        const before = repository.git.head(branch)
        const commit = repository.write(branch, need(i.files, 'files'), { message: i.message, from: i.from })
        tell(repository, 'repo:push', { changes: [{ name: branch, before, after: commit }] })
        for (const pr of repository.pullRequests) if (pr.source === branch && pr.state === 'OPEN') tell(repository, 'pullrequest:updated', { pullRequest: pr.id })
        return { commit }
      },
    },
    pull_request: {
      takes: '{ workspace, name, source?, destination?, title?, description?, draft?, merge?: <number>, squash?, decline?: <number> }: opens a pull request, or merges or declines one; the answer lists them all with their comments and the build statuses of their commits',
      run(i) {
        const repository = repositoryOf(i)
        const known = (id: number) => need(repository.pullRequests.find(pr => pr.id === id), `the pull request ${id}`).id
        const opened = i.source ? repository.pullRequest({ source: i.source, destination: i.destination, title: i.title, description: i.description, draft: i.draft }).id : null
        if (opened !== null) tell(repository, 'pullrequest:created', { pullRequest: opened })
        if (i.merge) {
          const { destination: name } = repository.pullRequests.find(pr => pr.id === known(i.merge))!
          const before = repository.git.head(name)
          if (!repository.merge(i.merge, { squash: i.squash })) throw new BadCommand(`the pull request ${i.merge} has conflicts`)
          tell(repository, 'pullrequest:fulfilled', { pullRequest: i.merge })
          tell(repository, 'repo:push', { changes: [{ name, before, after: repository.git.head(name) }] })
        }
        if (i.decline) {
          repository.decline(known(i.decline))
          tell(repository, 'pullrequest:rejected', { pullRequest: i.decline })
        }
        return { opened, pullRequests: repository.pullRequests.map(pr => ({ ...pr, statuses: repository.statuses(pr.state === 'OPEN' ? (repository.git.head(pr.source) ?? pr.head) : pr.head) })) }
      },
    },
    webhook: {
      takes: '{ workspace, url, secret?, remove? }: a webhook for every repository of a workspace, as its owner adds one: `commit` and `pull_request` then send their events there (to an address of this machine only)',
      run(i) {
        const hook = { workspace: need(i.workspace, 'workspace') as string, url: need(i.url, 'url') as string, secret: (i.secret ?? null) as string | null }
        const at = webhooks.findIndex(h => h.workspace === hook.workspace && h.url === hook.url)
        if (at !== -1) webhooks.splice(at, 1)
        if (!i.remove) webhooks.push(hook)
        return { webhooks: webhooks.filter(h => h.workspace === hook.workspace).map(h => ({ url: h.url, secret: h.secret !== null })) }
      },
    },
    near_limit: { takes: '{ limit: <calls an hour> | null }: every answer says that less than a fifth of the hour\'s calls is left; null: no more', run: i => bitbucket.nearLimit(i.limit ?? null) },
    fail: failCommand(server),
  }
}

export async function startFakeBitbucket(options: { port?: number; hostname?: string } = {}): Promise<FakeBitbucketServer> {
  const bitbucket = createFakeBitbucketCloud()
  fill(bitbucket)
  let made: SourceServer | null = null
  const server = () => made!
  const holds = () => ({
    workspace: `https://bitbucket.org/${DEV_BITBUCKET.workspace}`,
    tokens: DEV_BITBUCKET.tokens,
    repositories: REPOSITORIES.map(r => `${DEV_BITBUCKET.workspace}/${r.slug}`),
  })
  made = await serveSources([bitbucket, ownPages({ server, holds, commands: commandsOf(bitbucket, server) })], { port: options.port ?? FAKE_BITBUCKET_PORT, hostname: options.hostname })
  return { server: made, bitbucket }
}

export const parseArgs = (argv: readonly string[], env: Record<string, string | undefined> = process.env) => portOf(argv, env.NEXGILE_DEV_BITBUCKET_PORT, FAKE_BITBUCKET_PORT)

if (import.meta.main) {
  runMadeUp('fake-bitbucket', async () => ({ server: (await startFakeBitbucket(parseArgs(process.argv.slice(2)))).server, says: `https://bitbucket.org/${DEV_BITBUCKET.workspace} (made up)` }))
}
