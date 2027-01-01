#!/usr/bin/env bun
/**
 * The Bitbucket of the local stack (RPO-4, service `fake-bitbucket`, port 4142): a made-up Bitbucket Cloud, and a made-up
 * server of Bitbucket Data Center below a path of its host. Development and tests only: with NEXGILE_ENV set to staging or production it exits 1 at once. It listens on 127.0.0.1 and calls nothing.
 *
 * The fakes are the ones the platform's tests use (`fake-bitbucket-cloud.ts` and `fake-bitbucket-server.ts` in
 * `apps/platform-api/test/fakes/`). A request names the real host in `x-fake-host` (`api.bitbucket.org`, `bitbucket.org` for
 * Git, or `bitbucket.contoso.test` for the server); under its own name the server answers the
 * pages of `made-up-server.ts`: `GET /_dev` says what to enter in Nexgile and lists the commands, such as
 * `curl -d '{"workspace":"fabrikam","repositories":2000}' http://127.0.0.1:4142/_dev/repository`.
 *
 * A test makes its own workspace, or project of the server, and token, so that tests which use the same server do not meet.
 *
 * Usage: bun infra/dev/fake-bitbucket.ts [--port 4142]
 */
import { bitbucketDelivery, bitbucketServerDelivery } from '../../apps/platform-api/test/fakes/bitbucket-webhook.ts'
import { createFakeBitbucketCloud, type FakeBitbucketCloud, type FakeBitbucketRepository, type FakeTokenKind } from '../../apps/platform-api/test/fakes/fake-bitbucket-cloud.ts'
import { createFakeBitbucketServer, type FakeBitbucketServer, type FakeServerBuild, type FakeServerRepository, type FakeServerToken } from '../../apps/platform-api/test/fakes/fake-bitbucket-server.ts'
import { madeUpJobs } from '../../apps/platform-api/test/fakes/pipelines.ts'
import { serveSources, type SourceServer } from '../../apps/platform-api/test/fakes/source-server.ts'
import { makeNews, NEWS_TAKES } from './made-up-news.ts'
import { BadCommand, failCommand, need, ownPages, portOf, runMadeUp, type Commands, type Input } from './made-up-server.ts'
import { deliverHere } from './webhooks.ts'

export const FAKE_BITBUCKET_PORT = 4142

const WRITES = ['repository:write', 'pullrequest:write', 'pipeline']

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
  /** The Data Center server, with the project SHOP. */
  server: {
    project: 'SHOP',
    tokens: {
      /** Of the project. */
      project: 'made-up-bitbucket-server-project-token',
      /** Of a person, who sees the whole server; the author of what it commits. */
      person: 'made-up-bitbucket-server-person-token',
      readOnly: 'made-up-bitbucket-server-read-only-token',
    },
  },
} as const

const REPOSITORIES: ReadonlyArray<{ slug: string; project: string; mainBranch?: string | null }> = [
  { slug: 'web', project: 'SHOP' },
  { slug: 'order-service', project: 'SHOP' },
  { slug: 'infrastructure', project: 'OPS', mainBranch: 'trunk' },
  { slug: 'empty', project: 'OPS', mainBranch: null },
]

export interface DevBitbucket {
  server: SourceServer
  bitbucket: FakeBitbucketCloud
  dataCenter: FakeBitbucketServer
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

function fillServer(dataCenter: FakeBitbucketServer): void {
  const { project, tokens } = DEV_BITBUCKET.server
  for (const name of ['web', 'order-service']) dataCenter.repository(`${project}/${name}`).write('main', { 'README.md': `# ${name}\n` })
  dataCenter.token(tokens.project, { kind: 'project', target: project, permission: 'write' })
  dataCenter.token(tokens.person, { kind: 'person', target: '*', permission: 'write', user: dataCenter.user('ada', 'Ada Example') })
  dataCenter.token(tokens.readOnly, { kind: 'project', target: project, permission: 'read' })
}

/** The same commands for the server, by the key of a project. */
function serverCommandsOf(dataCenter: FakeBitbucketServer): Commands {
  const repositoryOf = (i: Input) => dataCenter.repository(`${need(i.project, 'project')}/${need(i.name, 'name')}`)
  const webhooks: Array<{ project: string; url: string; secret: string | null }> = []
  const tell = (repository: FakeServerRepository, event: string, about: Parameters<FakeServerRepository['event']>[0]) =>
    deliverHere(webhooks.filter(h => h.project === repository.project).map(h => ({ url: h.url, ...bitbucketServerDelivery(h.secret, event, repository.event(about)) })))
  const say = (repository: FakeServerRepository, key: string, pullRequest: number) => tell(repository, key, { pullRequest, key })
  return {
    server_repository: {
      takes: '{ project: <key>, name?, repositories?, mainBranch?, public?, rename?, remove? }: a repository of the Data Center server, or `repositories` made-up ones',
      run(i) {
        if (i.repositories) return dataCenter.fill(need(i.project, 'project'), i.repositories)
        if (i.remove) return dataCenter.removeRepository(`${need(i.project, 'project')}/${need(i.name, 'name')}`)
        const repository = dataCenter.repository(`${need(i.project, 'project')}/${need(i.name, 'name')}`, { mainBranch: i.mainBranch, public: i.public })
        if (repository.git.head(repository.mainBranch) === null) repository.write(repository.mainBranch, { 'README.md': `# ${i.name}\n` })
        if (i.rename) repository.slug = i.rename
        return { id: repository.id, fullName: repository.fullName }
      },
    },
    server_token: {
      takes: '{ token, kind?: "project" | "repository" | "person", target?: <KEY>, <KEY>/<repository> or "*", permission?: "read" | "write", person?: <name>, expiresAt?, revoke? }: an HTTP access token of the server',
      run(i) {
        const value = need(i.token, 'token') as string
        if (i.revoke) return dataCenter.revoke(value)
        const kind = (i.kind ?? 'project') as FakeServerToken['kind']
        if (!['project', 'repository', 'person'].includes(kind)) throw new BadCommand('kind is project, repository or person')
        dataCenter.token(value, { kind, target: need(i.target, 'target'), permission: i.permission === 'read' ? 'read' : 'write', ...(kind === 'person' ? { user: dataCenter.user(i.person ?? 'ada') } : {}), ...(i.expiresAt === undefined ? {} : { expiresAt: Number(new Date(i.expiresAt)) }) })
      },
    },
    server_sign_in: {
      takes: '{ clientId, secret, redirect: <where Nexgile takes people back> } an application link with which people sign in, and { project: <key>, user, name?, permission?: "read" | "write" } a person who can (the page: `login=<user>` is who is signed in at the browser)',
      run(i) {
        if (i.clientId) dataCenter.oauth.register({ clientId: i.clientId, secret: need(i.secret, 'secret'), redirectUris: [need(i.redirect, 'redirect')], scopes: ['REPO_WRITE', 'REPO_READ'] })
        if (i.user) dataCenter.signsIn(dataCenter.user(i.user, i.name), { [need(i.project, 'project') as string]: i.permission === 'read' ? 'read' : 'write' })
      },
    },
    server_commit: {
      takes: '{ project, name, files: { <path>: <text> | null }, branch?, from?, message? }: one commit on a branch of the server\'s repository, as `commit` makes one',
      run(i) {
        const repository = repositoryOf(i)
        const branch = (i.branch ?? repository.mainBranch) as string
        const before = repository.git.head(branch)
        const commit = repository.write(branch, need(i.files, 'files'), { message: i.message, from: i.from })
        tell(repository, 'repo:refs_changed', { changes: [{ name: `refs/heads/${branch}`, before, after: commit }] })
        for (const pr of repository.pullRequests) if (pr.source === branch && pr.state === 'OPEN') say(repository, 'pr:from_ref_updated', pr.id)
        return { commit }
      },
    },
    server_pull_request: {
      takes: '{ project, name, source?, target?, title?, description?, merge?: <number>, decline?: <number> }: as `pull_request`; the answer lists them all with their comments and the builds of their commits',
      run(i) {
        const repository = repositoryOf(i)
        const known = (id: number) => need(repository.pullRequests.find(pr => pr.id === id), `the pull request ${id}`)
        const opened = i.source ? repository.pullRequest({ source: i.source, target: i.target, title: i.title, description: i.description }).id : null
        if (opened !== null) say(repository, 'pr:opened', opened)
        if (i.merge) {
          const { target } = known(i.merge)
          const before = repository.git.head(target)
          if (!repository.merge(i.merge)) throw new BadCommand(`the pull request ${i.merge} has conflicts`)
          say(repository, 'pr:merged', i.merge)
          tell(repository, 'repo:refs_changed', { changes: [{ name: `refs/heads/${target}`, before, after: repository.git.head(target) }] })
        }
        if (i.decline) {
          repository.decline(known(i.decline).id)
          say(repository, 'pr:declined', i.decline)
        }
        return { opened, pullRequests: repository.pullRequests.map(pr => ({ ...pr, builds: repository.builds(pr.state === 'OPEN' ? (repository.git.head(pr.source) ?? pr.head) : pr.head) })) }
      },
    },
    server_build: {
      takes: '{ project, name, branch, state?: "SUCCESSFUL" | "FAILED" | "INPROGRESS" }: a build of the head of a branch, as a build server reports one',
      run(i) {
        const repository = repositoryOf(i)
        const kept = repository.builds(need(repository.git.head(need(i.branch, 'branch')), `the branch ${i.branch}`)) as FakeServerBuild[]
        const state = need(['SUCCESSFUL', 'FAILED', 'INPROGRESS'].find(one => one === (i.state ?? 'SUCCESSFUL')), 'state')
        const own = kept.find(build => build.key === 'ci')
        if (own) Object.assign(own, { state, updates: own.updates + 1 })
        else kept.push({ key: 'ci', name: 'ci', url: 'https://ci.contoso.test/builds/1', description: '', ref: null, state, updates: 1 })
        return { builds: kept }
      },
    },
    server_comment: {
      takes: '{ project, name, pullRequest: <number>, body, answers?: <id of a comment>, person?: <name> }: a comment, or an answer below one; { project, name, pullRequest, resolve: <id>, open?: true }: a conversation, and its task, is closed or open again',
      run(i) {
        const repository = repositoryOf(i)
        const pr = need(repository.pullRequests.find(p => p.id === i.pullRequest), `the pull request ${i.pullRequest}`)
        const user = dataCenter.user(i.person ?? 'ada')
        const known = (id: number) => need(pr.comments.find(c => c.id === id), `the comment ${id}`)
        if (i.resolve) {
          const comment = known(i.resolve)
          Object.assign(comment, { resolved: !i.open, threadResolver: i.open ? undefined : user, ...(comment.severity === 'BLOCKER' ? { isDone: !i.open, resolver: i.open ? undefined : user } : {}) })
          comment.version += 1
          return { id: comment.id }
        }
        const { id, text } = repository.comment(pr.id, need(i.body, 'body'), user, i.answers ? { answers: known(i.answers) } : {})
        const key = 'pr:comment:added'
        deliverHere(webhooks.filter(h => h.project === repository.project).map(h => ({ url: h.url, ...bitbucketServerDelivery(h.secret, key, { ...repository.event({ pullRequest: pr.id, key }), comment: { id, version: 0, text }, ...(i.answers ? { commentParentId: i.answers } : {}) }) })))
        return { id }
      },
    },
    server_webhook: {
      takes: '{ project, url, secret?, remove? }: a webhook of a project of the server, as `webhook` is one of a workspace',
      run(i) {
        const hook = { project: need(i.project, 'project') as string, url: need(i.url, 'url') as string, secret: (i.secret ?? null) as string | null }
        const at = webhooks.findIndex(h => h.project === hook.project && h.url === hook.url)
        if (at !== -1) webhooks.splice(at, 1)
        if (!i.remove) webhooks.push(hook)
        return { webhooks: webhooks.filter(h => h.project === hook.project).map(h => ({ url: h.url, secret: h.secret !== null })) }
      },
    },
  }
}

function commandsOf(bitbucket: FakeBitbucketCloud, server: () => SourceServer): Commands {
  const workspaceOf = (i: Input) => bitbucket.workspace(need(i.workspace, 'workspace'))
  const repositoryOf = (i: Input) => workspaceOf(i).repository(need(i.name, 'name'))
  /** Of a workspace, as its owner adds one for all repositories. */
  const webhooks: Array<{ workspace: string; url: string; secret: string | null }> = []
  const people = new Map<string, ReturnType<FakeBitbucketCloud['person']>>()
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
        if (i.mainBranch !== undefined) repository.mainBranch = i.mainBranch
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
    sign_in: {
      takes: '{ clientId, secret, redirect: <where Nexgile takes people back> } an OAuth consumer with which people sign in, and { workspace, user, name?, permission?: "read" | "write" } a person who can (the page: `login=<user>` is who is signed in at the browser)',
      run(i) {
        if (i.clientId) bitbucket.oauth.register({ clientId: i.clientId, secret: need(i.secret, 'secret'), redirectUris: [need(i.redirect, 'redirect')], scopes: ['account', 'email', 'pullrequest:write'] })
        if (!i.user) return
        workspaceOf(i)
        bitbucket.signsIn({ name: i.name ?? i.user, nickname: i.user, emails: [{ email: `${i.user}@people.test`, is_primary: true, is_confirmed: true }], workspaces: { [i.workspace]: i.permission === 'read' ? 'read' : 'write' } })
      },
    },
    commit: {
      takes: '{ workspace, name, files: { <path>: <text> | null }, branch?, from?, message?, also?: [<branch>] }: one commit on a branch, which is made when it is not there (from `from` or the main branch); null removes a file; `also` are new branches at this commit',
      run(i) {
        const repository = repositoryOf(i)
        const branch = (i.branch ?? repository.mainBranch ?? 'main') as string
        const before = repository.git.head(branch)
        const commit = repository.write(branch, need(i.files, 'files'), { message: i.message, from: i.from })
        for (const name of i.also ?? []) if (!commit || !repository.git.setRef(`refs/heads/${name}`, commit, null)) throw new BadCommand(`the branch ${name} cannot be made`)
        tell(repository, 'repo:push', { changes: [{ name: branch, before, after: commit }, ...(i.also ?? []).map((name: string) => ({ name, before: null, after: commit }))] })
        for (const pr of repository.pullRequests) if (pr.source === branch && pr.state === 'OPEN') tell(repository, 'pullrequest:updated', { pullRequest: pr.id })
        return { commit }
      },
    },
    pull_request: {
      takes: '{ workspace, name, source?, destination?, title?, description?, draft?, merge?: <number>, squash?, decline?: <number> }: opens a pull request, or merges or declines one; the answer lists them all with their comments, who approved them, and the build statuses of their commits',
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
        return { opened, pullRequests: repository.pullRequests.map(pr => ({ ...pr, verdicts: [...pr.verdicts].map(([who, is]) => ({ who: who.uuid, is })), statuses: repository.statuses(pr.state === 'OPEN' ? (repository.git.head(pr.source) ?? pr.head) : pr.head) })) }
      },
    },
    comment: {
      takes: '{ workspace, name, pullRequest: <number>, body, answers?: <id of a comment>, person?: <name> }: a comment, or an answer below one; { workspace, name, pullRequest, resolve: <id>, open?: true }: a conversation, and its tasks, is closed or open again',
      run(i) {
        const repository = repositoryOf(i)
        const pr = need(repository.pullRequests.find(p => p.id === i.pullRequest), `the pull request ${i.pullRequest}`)
        const known = (id: number) => need(pr.comments.find(c => c.id === id), `the comment ${id}`)
        const name = String(i.person ?? 'Ada Example')
        const user = people.get(name) ?? bitbucket.person(name)
        people.set(name, user)
        if (i.resolve) {
          Object.assign(known(i.resolve), { resolved: !i.open, resolvedBy: i.open ? undefined : user })
          for (const task of pr.tasks) if (task.comment === i.resolve) task.isDone = !i.open
          return { id: i.resolve }
        }
        const { id, body } = repository.comment(pr.id, need(i.body, 'body'), user, i.answers ? { parent: known(i.answers).id } : {})
        const key = 'pullrequest:comment_created'
        deliverHere(webhooks.filter(h => repository.fullName.startsWith(`${h.workspace}/`)).map(h => ({ url: h.url, ...bitbucketDelivery(h.secret, key, { ...repository.event({ pullRequest: pr.id }), comment: { id, ...(i.answers ? { parent: { id: i.answers } } : {}), content: { raw: body } } }) })))
        return { id }
      },
    },
    pipeline: {
      takes: '{ workspace, name, branch, steps: [{ name, state?: "failed" | "passed" | "running" | "waiting" | "manual" | "cancelled" | "skipped", reason?, log?, tests?: [{ name, message? }] }], custom? }: a pipeline of the head of a branch with these steps and their logs, and its build status',
      run(i) {
        const repository = repositoryOf(i)
        const branch = need(i.branch, 'branch') as string
        const pipeline = repository.runPipeline(branch, madeUpJobs(i.steps), { custom: i.custom, keepsLogs: true })
        // https://support.atlassian.com/bitbucket-cloud/docs/event-payloads/: the commit stands in an address
        const status = repository.statuses(repository.git.head(branch)!).at(-1)
        const key = 'repo:commit_status_updated'
        if (status) {
          const commit = { href: `https://api.bitbucket.org/2.0/repositories/${repository.fullName}/commit/${repository.git.head(branch)}` }
          deliverHere(webhooks.filter(h => repository.fullName.startsWith(`${h.workspace}/`)).map(h => ({ url: h.url, ...bitbucketDelivery(h.secret, key, { ...repository.event({ changes: [] }), push: undefined, commit_status: { key: status.key, name: status.name, state: status.state, type: 'build', links: { commit } } }) })))
        }
        return { pipeline }
      },
    },
    news: {
      takes: `{ workspace, name, ${NEWS_TAKES}; Bitbucket has deployments of these: its checks are \`pipeline\`, and it has no issues and no releases`,
      run(i) {
        const repository = repositoryOf(i)
        if (i.what !== 'deployment') throw new BadCommand('Bitbucket has deployments; its checks are those of `pipeline`')
        return makeNews({
          news: repository.news, branch: repository.mainBranch ?? 'main', shaOf: (branch) => repository.git.head(branch),
          person(name) {
            const user = people.get(name) ?? bitbucket.person(name)
            people.set(name, user)
            return { id: user.uuid, login: user.nickname, name: user.displayName }
          },
        }, i)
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

export async function startFakeBitbucket(options: { port?: number; hostname?: string } = {}): Promise<DevBitbucket> {
  const bitbucket = createFakeBitbucketCloud()
  fill(bitbucket)
  const dataCenter = createFakeBitbucketServer({ basePath: '/git' })
  fillServer(dataCenter)
  let made: SourceServer | null = null
  const server = () => made!
  const holds = () => ({
    workspace: `https://bitbucket.org/${DEV_BITBUCKET.workspace}`,
    tokens: DEV_BITBUCKET.tokens,
    repositories: REPOSITORIES.map(r => `${DEV_BITBUCKET.workspace}/${r.slug}`),
    dataCenter: { project: `${dataCenter.baseUrl}/projects/${DEV_BITBUCKET.server.project}`, tokens: DEV_BITBUCKET.server.tokens },
  })
  made = await serveSources([bitbucket, dataCenter, ownPages({ server, holds, commands: { ...commandsOf(bitbucket, server), ...serverCommandsOf(dataCenter) } })], { port: options.port ?? FAKE_BITBUCKET_PORT, hostname: options.hostname })
  return { server: made, bitbucket, dataCenter }
}

export const parseArgs = (argv: readonly string[], env: Record<string, string | undefined> = process.env) => portOf(argv, env.NEXGILE_DEV_BITBUCKET_PORT, FAKE_BITBUCKET_PORT)

if (import.meta.main) {
  runMadeUp('fake-bitbucket', async () => ({ server: (await startFakeBitbucket(parseArgs(process.argv.slice(2)))).server, says: `https://bitbucket.org/${DEV_BITBUCKET.workspace} (made up)` }))
}
