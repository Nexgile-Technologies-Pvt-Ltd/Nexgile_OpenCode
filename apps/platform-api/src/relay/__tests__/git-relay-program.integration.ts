/**
 * RPO-9 (#983): Git through the relay as a customer has it. The relay is the program of apps/relay, the Git servers of a company's network are a
 * process of their own (company-git.ts) that only the relay calls, Git is the one of this computer, which asks platform-api as in a workspace,
 * and platform-api listens in this process and writes down every byte that the relay sends.
 *
 * - From a GitLab, a Bitbucket Data Center and a server with Git only: clone, fetch, push a branch, and open its merge request with the
 *   runner's own clients. The credential of a server is in nothing that the relay sends.
 * - What Specs reads and exports goes the same way.
 * - The automatic review (PRQ-3) reads a merge request, writes beside its lines and shows its check the same way.
 * - What the relay's file does not list, or lists for reading only, is refused by the relay, whoever asks.
 * - A clone that is cut, by the server, the way to Nexgile or a relay that is killed, ends with a sentence that says so, and the next one is whole.
 *   `RELAY_TEST_CUTS` says how many cuts at random (6).
 * - Clones at the same time do not mix.
 * - Answers that no Git server should give.
 * - The server's webhook, which reaches the relay's own port, becomes the job of a push.
 * - A long clone is in nobody's memory: `RELAY_TEST_CLONE_MB` says how long (64).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitEnv } from '../../../../../infra/dev/fake-github/repos.ts'
import { SigningCheck, type GitSigning } from '@nexgile/platform-client'
import { BitbucketRest } from '../../../../cloud-runner/src/bitbucket/client.ts'
import { BitbucketServerClient } from '../../../../cloud-runner/src/bitbucket/server-client.ts'
import { GitLabClient } from '../../../../cloud-runner/src/gitlab/client.ts'
import { hostTokenOf, type HostToken } from '../../../../cloud-runner/src/gitlab/host-tokens.ts'
import { bitbucketRepositoryOf, gitLabProjectOf } from '../../../../cloud-runner/src/gitlab/router.ts'
import { A, P, w } from '../../knowledge/__tests__/sync-world.ts'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { bitbucketHost, gitlabHost } from '../../specs/repo-sync/hosts.ts'
import { fixMark, findingMark, type ReviewHost } from '../../review/host.ts'
import { bitbucketServerTalks } from '../../review/hosts/bitbucket-server.ts'
import { connectedReviewHost } from '../../review/hosts/connected.ts'
import { gitLabTalks } from '../../review/hosts/gitlab.ts'
import { GitRelayError } from '../git-errors.ts'
import type { Ask, Commented, SeenThere, ServerName, Started } from './company-git.ts'
import { clearGit, closeGitWorld, connectBody, create as connect, gitTokens, openGitWorld, workspaceWith, type Running } from './git-world.ts'
import { Beside, RelayPrograms, until, Wire } from './relay-process.ts'
import { call, codeOf, create, flip, ok, relays, shown } from './relay-world.ts'

const TOKEN = 'made-up-token-of-the-git-servers-5c1e'
const HOOK_SECRET = 'made-up-secret-of-the-webhooks-88'
const CUTS = Number(process.env.RELAY_TEST_CUTS ?? 6)
const CLONE_MB = Number(process.env.RELAY_TEST_CLONE_MB ?? 64)
const MB = 1024 * 1024
setDefaultTimeout(170_000)

const wire = new Wire()
const network = new Beside<Started, Ask>()
const ask = <T>(what: Ask): Promise<T> => network.ask<T>(what)
let folder: string
const programs = new RelayPrograms(() => folder)
let at: Started
let n = 0

beforeAll(async () => {
  await openGitWorld('git-relay-program')
  folder = mkdtempSync(join(tmpdir(), 'git-relay-program-'))
  wire.listen()
  at = await network.start(join(import.meta.dir, 'company-git.ts'), TOKEN)
  writeFileSync(join(folder, 'ca.pem'), at.certificate)
  writeFileSync(join(folder, 'token'), `${TOKEN}\n`)
}, 120_000)
afterAll(async () => {
  programs.killAll()
  network.stop()
  await wire.cut()
  await closeGitWorld()
  if (folder) rmSync(folder, { recursive: true, force: true })
})
beforeEach(async () => {
  await clearGit()
  wire.listen()
  wire.sent = []
  wire.isKept = true
  await ask({ do: 'faults', none: true })
  for (const server of ['gitlab', 'bitbucket', 'plain'] as const) await ask({ do: 'seen', server })
})

// ── the relay ────────────────────────────────────────────────────────────────

/** What the relay's file says of each server. The repository with `pay` in its name is never listed. */
const LISTED = {
  gitlab: { ref: 'gitlab', name: 'GitLab of the plant', kind: 'gitlab', repositories: [{ path: 'plant/control', push: true }, { path: 'plant/read-me' }] },
  bitbucket: { ref: 'code', name: 'Code of the line', kind: 'bitbucket', repositories: [{ path: 'LINE/robot', push: true }] },
  plain: { ref: 'tools', name: 'Tools', kind: 'generic', account: 'relay', repositories: [{ path: 'srv/tools', push: true }] },
} as const
const REF = { gitlab: 'gitlab', bitbucket: 'code', plain: 'tools' } as const
const hostOf = (address: string) => new URL(address).host

function configured(servers: readonly ServerName[], over: { hosts?: string[]; git?: object; webhooks?: object } = {}): string {
  const name = `relay-${++n}`
  const path = join(folder, `${name}.json`)
  writeFileSync(path, JSON.stringify({
    server: wire.url,
    hosts: over.hosts ?? servers.map((s) => hostOf(at.addresses[s])),
    git: servers.map((s) => ({ ...LISTED[s], address: at.addresses[s], token: { file: 'token' }, ...over.git })),
    ...(over.webhooks ? { webhooks: over.webhooks } : {}),
    certificates: 'ca.pem',
    state: `state-${name}`,
  }))
  return path
}

interface Going {
  /** The connection of the relay. */
  id: string
  config: string
  program: Bun.Subprocess
}
/** The servers that a relay tells of. */
const serversOf = async (id: string) => (ok(await call('GET', '/git/relays')) as { items: Array<{ connectionId: string; servers: Array<{ ref: string; problem: string | null }> }> }).items.find((r) => r.connectionId === id)?.servers ?? []
/** A relay that is paired, runs, and has told of its Git servers. */
async function going(servers: readonly ServerName[], over: Parameters<typeof configured>[1] = {}): Promise<Going> {
  const { id } = await create()
  const config = configured(servers, over)
  const paired = await programs.command(config, 'pair', await codeOf(id))
  if (paired.code !== 0) throw new Error(`pairing said ${paired.text}`)
  const program = programs.run(config)
  await until('the relay in contact', async () => (await serversOf(id)).length === servers.length)
  return { id, config, program }
}
interface Connected {
  installationId: string
  repositories: Array<{ id: string; fullName: string; canPush?: boolean | null }>
}
const connected = async (id: string, server: ServerName): Promise<Connected> => {
  const made = ok(await connect(connectBody(id, REF[server])), 201) as { installation: { id: string }; repositories: Connected['repositories'] }
  return { installationId: made.installation.id, repositories: made.repositories }
}
/** Every request signed in with the credential of the relay's file, which nobody else has. */
const onlyTheRelay = (seen: SeenThere[]) => {
  expect(seen.length).toBeGreaterThan(0)
  expect(seen.filter((s) => !s.isKnown)).toEqual([])
}

// ── Git, as in a workspace ───────────────────────────────────────────────────

interface Git {
  /** One call of Git, whose credential helper answers as the runner's does. */
  git(args: string[], cwd?: string): Promise<{ code: number; text: string }>
  url(fullName: string): string
  entries(): Promise<HostToken[]>
  folder: string
}
/** The addresses of the made-up workspace are those of the configuration; here they lead to the port of this process. */
const here = (address: string) => address.replace(w.config.publicUrl.replace(/\/$/, ''), wire.url)
async function gitOf(running: Running): Promise<Git> {
  const home = mkdtempSync(join(folder, 'workspace-'))
  const { credentials } = await running.credentials()
  const env = gitEnv({
    HOME: home,
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'credential.useHttpPath',
    GIT_CONFIG_VALUE_0: 'true',
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: '!f() { test "$1" = get && echo "username=$THE_USER" && echo "password=$THE_TOKEN"; }; f',
    GIT_CONFIG_KEY_2: 'advice.detachedHead',
    GIT_CONFIG_VALUE_2: 'false',
    GIT_AUTHOR_NAME: 'Ada',
    GIT_AUTHOR_EMAIL: 'ada@example.test',
    GIT_COMMITTER_NAME: 'Ada',
    GIT_COMMITTER_EMAIL: 'ada@example.test',
    THE_USER: credentials[0]!.username,
    THE_TOKEN: credentials[0]!.token,
    NO_PROXY: '127.0.0.1',
    no_proxy: '127.0.0.1',
  })
  return {
    folder: home,
    async git(args, cwd = home) {
      const child = Bun.spawn(['git', ...args], { cwd: cwd.startsWith('/') ? cwd : join(home, cwd), env, stdio: ['ignore', 'pipe', 'pipe'] })
      const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
      return { code: await child.exited, text: `${out}${err}`.trim() }
    },
    url: (fullName) => here(running.repositories.find((r) => r.fullName === fullName)!.cloneUrl),
    entries: async () => (await running.credentials()).credentials.map((c) => hostTokenOf({ ...c, host: hostOf(wire.url), ...('baseUrl' in c && c.baseUrl ? { baseUrl: here(c.baseUrl) } : {}) } as never, true)!),
  }
}
const did = async (once: Promise<{ code: number; text: string }>): Promise<string> => {
  const { code, text } = await once
  if (code !== 0) throw new Error(`git ended with ${code}: ${text}`)
  return text
}
/** A workspace with the first repository of each server. */
async function withServers(servers: readonly ServerName[], over: Parameters<typeof configured>[1] = {}): Promise<Going & { git: Git; each: Record<string, Connected> }> {
  const relay = await going(servers, over)
  const each: Record<string, Connected> = {}
  for (const server of servers) each[server] = await connected(relay.id, server)
  const running = await workspaceWith(Object.values(each).flatMap((c) => c.repositories.map((r) => r.id)))
  return { ...relay, each, git: await gitOf(running) }
}
const listing = (dir: string) => readdirSync(dir).filter((name) => name !== '.git').sort()

// ── the tests ────────────────────────────────────────────────────────────────

const KINDS = [
  ['gitlab', 'plant/control'],
  ['bitbucket', 'LINE/robot'],
  ['plain', 'srv/tools'],
] as const

test('a workspace clones, fetches, pushes a branch and opens its merge request, and no credential leaves the network', async () => {
  const { id, git, each, program } = await withServers(['gitlab', 'bitbucket', 'plain'])
  expect(each.gitlab!.repositories.map((r) => [r.fullName, r.canPush])).toEqual([['plant/control', true], ['plant/read-me', false]])
  expect(each.bitbucket!.repositories.map((r) => [r.fullName, r.canPush])).toEqual([['LINE/robot', true]])
  expect(each.plain!.repositories.map((r) => [r.fullName, r.canPush])).toEqual([['srv/tools', true]])

  for (const [server, repository] of KINDS) {
    const name = server
    expect([server, await did(git.git(['clone', git.url(repository), name]))]).toEqual([server, expect.stringContaining('Cloning into')])
    expect([server, readFileSync(join(git.folder, name, 'README.md'), 'utf8')]).toEqual([server, `# ${repository}\n`])
    const there = await ask<string>({ do: 'commit', server, repository, branch: 'main', files: { 'Straße 漢.txt': `What ${server} has now.\n` } })
    await did(git.git(['pull', '--ff-only'], name))
    expect([server, await did(git.git(['rev-parse', 'HEAD'], name))]).toEqual([server, there])
    expect(readFileSync(join(git.folder, name, 'Straße 漢.txt'), 'utf8')).toBe(`What ${server} has now.\n`)

    // a small push, and one that does not go with the order
    writeFileSync(join(git.folder, name, 'small.txt'), 'small\n')
    writeFileSync(join(git.folder, name, 'large.bin'), Buffer.from(crypto.getRandomValues(new Uint8Array(65_536))))
    for (const [branch, files] of [['fix/small', ['small.txt']], ['fix/large', ['large.bin']]] as const) {
      if (branch === 'fix/large') writeFileSync(join(git.folder, name, 'large.bin'), Buffer.concat(Array.from({ length: 48 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(65_536))))))
      await did(git.git(['checkout', '-q', '-b', branch, 'main'], name))
      await did(git.git(['add', ...files], name))
      await did(git.git(['commit', '-q', '-m', `A ${branch}`], name))
      await did(git.git(['push', '-u', 'origin', branch], name))
      expect([server, branch, await ask<string>({ do: 'head', server, repository, branch })]).toEqual([server, branch, await did(git.git(['rev-parse', 'HEAD'], name))])
    }
  }

  // merge requests, by the clients of the runner
  const entries = await git.entries()
  const tokenOf = async (apiBase: string) => entries.find((e) => e.apiBase === apiBase)?.token ?? null
  const project = gitLabProjectOf(git.url('plant/control'), entries)!
  const mr = await new GitLabClient(tokenOf).createMergeRequest(project, { source: 'fix/small', target: 'main', title: 'Schöne Grüße 漢', description: 'By a thread.' })
  expect(mr.web_url).toBe(`${at.addresses.gitlab}/plant/control/-/merge_requests/${mr.iid}`)
  expect(await ask<string[]>({ do: 'requests', server: 'gitlab', repository: 'plant/control' })).toEqual(['fix/small > main: Schöne Grüße 漢'])
  const robot = bitbucketRepositoryOf(git.url('LINE/robot'), entries)!
  const pr = await new BitbucketServerClient(new BitbucketRest((r) => tokenOf(r.apiBase))).createPullRequest(robot, { source: 'fix/small', title: 'Robot arm', description: '' })
  expect(pr.url).toStartWith(`${at.addresses.bitbucket}/projects/LINE/repos/robot/pull-requests/`)
  expect(await ask<string[]>({ do: 'requests', server: 'bitbucket', repository: 'LINE/robot' })).toEqual(['fix/small > main: Robot arm'])

  for (const [server] of KINDS) onlyTheRelay(await ask<SeenThere[]>({ do: 'seen', server }))
  // all that the relay sent, short answers unpacked, and its log: the credential in no form
  const forms = [TOKEN, ...['relay', 'x-token-auth', 'oauth2', 'nexgile-relay', ''].map((user) => Buffer.from(`${user}:${TOKEN}`).toString('base64').replace(/=+$/, '')), Buffer.from(TOKEN).toString('base64').replace(/=+$/, '').slice(0, -1), Buffer.from(TOKEN).toString('hex')]
  const [all, log] = [wire.bytes(), programs.logOf(program)]
  for (const form of forms) expect([all.includes(form), log.includes(form)]).toEqual([false, false])
  // the test would see one: what the servers answered is in it
  for (const word of ['refs/heads/fix/large', 'Schöne Grüße 漢', 'Robot arm']) expect([word, all.includes(word)]).toEqual([word, true])
  expect(log).toContain('order.done')
  expect(log).not.toContain('plant/control')
  expect((await shown(id)).state).toBe('ok')
  expect(await programs.stop(program)).toBe(0)
})

test('a signed commit is checked at each server through the relay, and leaves no branch there (PRQ-7)', async () => {
  const { each, program } = await withServers(['gitlab', 'bitbucket', 'plain'])
  await flip('cloud.signed_commits', true)
  const account = { name: 'Plant Signer', email: 'signer@plant.test' }
  const { key } = ok(await call('POST', '/git/signing/keys', { replaces: null, account })) as GitSigning
  await ask({ do: 'signer', email: account.email, key: key!.publicKey.split(' ').slice(0, 2).join(' ') })
  const check = async (server: ServerName) => SigningCheck.parse(ok(await call('POST', '/git/signing/check', { keyId: key!.id, repositoryId: each[server]!.repositories[0]!.id })))
  for (const [server, result] of [['gitlab', 'verified'], ['bitbucket', 'unsaid'], ['plain', 'unsaid']] as const) {
    expect([server, await check(server)]).toMatchObject([server, { result, doubt: null, said: null }])
    const seen = await ask<SeenThere[]>({ do: 'seen', server })
    onlyTheRelay(seen)
    // the branch came with one push and went with another
    expect([server, seen.filter((s) => s.method === 'POST' && s.path.endsWith('/git-receive-pack')).length]).toEqual([server, 2])
  }
  // one that the relay's file lists for reading only
  const readOnly = each.gitlab!.repositories.find((r) => r.fullName === 'plant/read-me')!
  expect(SigningCheck.parse(ok(await call('POST', '/git/signing/check', { keyId: key!.id, repositoryId: readOnly.id }))).result).toBe('refused')
  expect(await programs.stop(program)).toBe(0)
  await flip('cloud.signed_commits', false)
})

test('Specs reads the files of a repository there, and exports a commit and a request for it', async () => {
  const { each, program } = await withServers(['gitlab', 'bitbucket'])
  const deps = { db: w.t.db, gitTokens }
  for (const [server, repository, host] of [['gitlab', 'plant/control', gitlabHost(deps)], ['bitbucket', 'LINE/robot', bitbucketHost(deps)]] as const) {
    const now = await ask<string>({ do: 'commit', server, repository, branch: 'main', files: { 'plan.md': `The plan of ${server}, 漢.\n` } })
    const { installationId, repositories } = each[server]!
    const its = repositories.find((r) => r.fullName === repository)!
    const client: GitHostClient = host(A, { installationId, gitRepositoryId: its.id })
    const [owner, name] = repository.split('/') as [string, string]
    const ref: RepoRef = { orgId: A, repositoryId: its.id, owner, name }
    const head = (await client.getBranchHead(ref, 'main'))!
    expect([server, head.commitSha]).toEqual([server, now])
    expect((await client.readTree(ref, head.treeSha)).map((e) => e.path)).toContain('plan.md')
    expect(new TextDecoder().decode((await client.readFileAt(ref, now, 'plan.md', 1000) as { bytes: Uint8Array }).bytes)).toBe(`The plan of ${server}, 漢.\n`)
    if (client.blobAt) expect(await client.blobAt(ref, now, 'plan.md')).toMatchObject({ sha: (await client.readTree(ref, head.treeSha)).find((e) => e.path === 'plan.md')!.sha })
    await client.assertCanWrite?.(ref)
    // for a Bitbucket the export is a push of Git from here, whose pack is longer than what goes with an order
    const large = Buffer.from(crypto.getRandomValues(new Uint8Array(48_000))).toString('hex')
    const files = [{ path: 'specs/one.md', content: '# One\n' }, ...Array.from({ length: 8 }, (_, i) => ({ path: `specs/large-${i}.txt`, content: `${i}${large}` }))]
    const { commitSha } = await client.createCommit(ref, { parentSha: head.commitSha, baseTreeSha: head.treeSha, files: files as never, message: 'Export of Specs', branch: 'specs/export', roots: ['specs'] })
    expect([server, await ask<string>({ do: 'head', server, repository, branch: 'specs/export' })]).toEqual([server, commitSha])
    const made = await client.openPullRequest(ref, { head: 'specs/export', base: 'main', title: `Specs of ${server}`, body: 'Made by Specs.' })
    expect(made.url).toStartWith(at.addresses[server])
    expect(await ask<string[]>({ do: 'requests', server, repository })).toContain(`specs/export > main: Specs of ${server}`)
    onlyTheRelay(await ask<SeenThere[]>({ do: 'seen', server }))
  }
  expect(wire.bytes().includes(TOKEN)).toBe(false)
  expect(await programs.stop(program)).toBe(0)
})

describe('what the file of the relay', () => {
  const REFS = (path: string) => ({ method: 'GET' as const, path: `/${path}.git/info/refs?service=git-upload-pack`, writes: false, headers: {}, body: null })
  const PUSH = (path: string) => ({ method: 'POST' as const, path: `/${path}.git/git-receive-pack`, writes: true, headers: { 'content-type': 'application/x-git-receive-pack-request' }, body: new TextEncoder().encode('0000') })
  /** As somebody who took over platform-api would ask, past everything that it checks itself. */
  const asked = async (id: string, source: string, what: ReturnType<typeof REFS> | ReturnType<typeof PUSH>) =>
    relays.git.request(A, id, source, what, { signal: AbortSignal.timeout(30_000) }).then((r) => `status ${r.status}`, (err: unknown) => (err instanceof GitRelayError ? err.problem : String(err)))

  test('does not list, or lists for reading only, is refused by the relay, whoever asks', async () => {
    const { id, git, program } = await withServers(['gitlab', 'plain'])
    for (const server of ['gitlab', 'plain'] as const) await ask({ do: 'seen', server })
    expect(await asked(id, 'gitlab', REFS('plant/pay'))).toBe('repository_not_listed')
    expect(await asked(id, 'gitlab', REFS('plant/control/../pay'))).toBe('request_not_allowed')
    expect(await asked(id, 'tools', REFS('srv/pay'))).toBe('repository_not_listed')
    expect(await asked(id, 'gitlab', PUSH('plant/read-me'))).toBe('push_not_allowed')
    expect(await asked(id, 'gitlab', { ...REFS('plant/control'), path: '/api/v4/users' })).toBe('request_not_allowed')
    for (const server of ['gitlab', 'plain'] as const) expect(await ask<SeenThere[]>({ do: 'seen', server })).toEqual([])
    expect((await shown(id)).relay?.refused).not.toBeNull()

    // and in the words of Git, for whoever pushes where they may only read
    await did(git.git(['clone', '-q', git.url('plant/read-me'), 'read-me']))
    const before = await ask<string>({ do: 'head', server: 'gitlab', repository: 'plant/read-me', branch: 'main' })
    await did(git.git(['commit', '-q', '--allow-empty', '-m', 'Not wanted'], 'read-me'))
    expect(await git.git(['push', 'origin', 'HEAD:main'], 'read-me')).toEqual({ code: 128, text: expect.stringContaining('The relay allows reading this repository only') })
    expect(await ask<string>({ do: 'head', server: 'gitlab', repository: 'plant/read-me', branch: 'main' })).toBe(before)
    // one that this workspace does not have
    expect((await git.git(['ls-remote', git.url('plant/control').replace('control', 'pay')])).text).toContain('This workspace has no such repository behind a relay.')
    expect(await programs.stop(program)).toBe(0)
  })

  test('has no host for cannot be connected, and is not called', async () => {
    const { id, program } = await going(['gitlab', 'plain'], { hosts: [hostOf(at.addresses.plain)] })
    expect((await serversOf(id)).map((s) => [s.ref, s.problem])).toEqual([['gitlab', 'host_not_listed'], ['tools', null]])
    expect((await connect(connectBody(id, 'gitlab'))).status).toBe(400)
    expect(await asked(id, 'gitlab', REFS('plant/control'))).toBe('host_not_listed')
    expect(await ask<SeenThere[]>({ do: 'seen', server: 'gitlab' })).toEqual([])
    expect(await programs.stop(program)).toBe(0)
  })
})

describe('the automatic review (PRQ-3)', () => {
  const FILE = 'Größe der orders.ts'
  const BEFORE = 'export const total = (a: number, b: number) => a + b\nexport const share = 1\n'
  const AFTER = 'export const total = (a: number, b: number) => a + b\n// one share for each\nexport const share = total(1, 0) / 0\n'
  const reviewHost = (server: 'gitlab' | 'bitbucket', installationId: string, gitRepositoryId: string): ReviewHost => {
    const deps = { db: w.t.db, gitTokens }
    const place = { installationId, gitRepositoryId }
    return connectedReviewHost(server === 'gitlab' ? gitLabTalks(gitlabHost(deps)(A, place)) : bitbucketServerTalks(bitbucketHost(deps)(A, place)))
  }
  const commented = (server: 'gitlab' | 'bitbucket', repository: string, number: number) => ask<Commented>({ do: 'commented', server, repository, number })

  test.each([['gitlab', 'plant/control'], ['bitbucket', 'LINE/robot']] as const)('of a %s: the diff, the comments beside the lines, the summary, the check and the answers go through the relay', async (server, repository) => {
    const { git, each, program } = await withServers([server])
    await ask({ do: 'commit', server, repository, branch: 'main', files: { [FILE]: BEFORE } })
    const { installationId, repositories } = each[server]!
    const host = reviewHost(server, installationId, repositories.find((r) => r.fullName === repository)!.id)
    const number = await ask<number>({ do: 'open', server, repository, branch: `review/${server}`, files: { [FILE]: AFTER } })
    const head = await ask<string>({ do: 'head', server, repository, branch: `review/${server}` })

    // without an address of the server from outside there may be no webhook: a look finds it
    expect((await host.openPullRequests!(100)).items.find((p) => p.number === number)).toMatchObject({ number, isDraft: false })
    const pr = (await host.readPullRequest(number))!
    expect(pr).toMatchObject({ number, headSha: head })
    const { files } = await host.changedFiles(number)
    expect(files.map((f) => [f.path, f.patch?.includes('+export const share = total(1, 0) / 0')])).toEqual([[FILE, true]])
    // the workspace gets the commit in the same way, by the ref of the merge request
    const { ref } = host.checkoutOf(pr)!
    await did(git.git(['clone', '-q', git.url(repository), 'reviewed']))
    await did(git.git(['fetch', '-q', 'origin', ref], 'reviewed'))
    expect(await did(git.git(['rev-parse', 'FETCH_HEAD'], 'reviewed'))).toBe(head)

    const url = 'https://app.example.test/reviews/1'
    const at = { number, headSha: head }
    await host.showCheck(at, null, { status: 'in_progress', title: 'The review runs', line: 'The review runs' }, { externalId: '1', url })
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const body = `A share of nothing.\n${host.words.hidden(findingMark(id))}`
    const written = await host.writeFindings(number, head, 'One finding.', [{ id, path: FILE, place: { side: 'new', line: 3, startLine: null }, body, fileBody: body, isTask: true }])
    const { how, commentId } = written.get(id)!
    expect([how, typeof commentId]).toEqual(['line', 'number'])
    const summary = await host.writeSummary(number, null, `Two files read.\n${host.words.hidden('nexgile-review:summary')}`)
    expect(await host.writeSummary(number, summary, `One file read.\n${host.words.hidden('nexgile-review:summary')}`)).toBe(summary)
    await host.showCheck(at, null, { status: 'completed', conclusion: 'success', title: 'One finding', line: 'One finding' }, { externalId: '1', url })
    const there = await commented(server, repository, number)
    expect(there.placed.map((c) => [c.path, c.line, c.text])).toEqual([[FILE, 3, 'export const share = total(1, 0) / 0']])
    expect(there.said.filter((t) => t.includes('file read.'))).toHaveLength(1)
    expect(there.checks.at(-1)).toMatchObject({ state: server === 'gitlab' ? 'success' : 'SUCCESSFUL' })

    // a person answers, which the next look finds; it gets one answer
    const asked = await ask<number>({ do: 'answer', server, repository, number, comment: commentId!, text: '/nexgile fix' })
    const open = await host.unanswered!(number, (c) => host.words.hidden(fixMark(c)))
    expect(open.map((c) => [c.id, c.body])).toEqual([[asked, '/nexgile fix']])
    const comment = (await host.readComment(number, asked))!
    await host.mayWrite(comment.writer!)
    await host.markSeen(number, asked)
    await host.answer(number, commentId!, null, host.words.hidden(fixMark(asked)), `Working on it.\n${host.words.hidden(fixMark(asked))}`)
    // the next commit solves it
    const own = (await host.ownComments(number)).get(id)!
    expect(own).toMatchObject({ commentId, resolved: 'no' })
    await host.markSolved(number, own, `Solved.\n${host.words.hidden(findingMark(id))}`)
    const [after] = (await commented(server, repository, number)).placed
    expect([after!.body.startsWith('Solved.'), after!.isResolved, after!.answers.length, after!.signs]).toEqual([true, true, 2, ['eyes']])

    onlyTheRelay(await ask<SeenThere[]>({ do: 'seen', server }))
    expect(wire.bytes().includes(TOKEN)).toBe(false)
    expect(await programs.stop(program)).toBe(0)
  })

  test('of a repository that the file lists for reading only: it is read, nothing is written, and the trouble names the file of the relay', async () => {
    const { each, program } = await withServers(['gitlab'])
    const host = reviewHost('gitlab', each.gitlab!.installationId, each.gitlab!.repositories.find((r) => r.fullName === 'plant/read-me')!.id)
    const number = await ask<number>({ do: 'open', server: 'gitlab', repository: 'plant/read-me', branch: 'review/read', files: { [FILE]: AFTER } })
    const pr = (await host.readPullRequest(number))!
    expect((await host.changedFiles(number)).files).toHaveLength(1)
    for (const write of [
      () => host.writeSummary(number, null, 'Read.'),
      () => host.showCheck({ number, headSha: pr.headSha }, null, { status: 'in_progress', title: 'The review runs', line: 'The review runs' }, { externalId: '1', url: 'https://app.example.test/' }),
    ]) {
      const err = await write().then(() => null, (e: unknown) => e as { kind?: string; right?: string })
      expect([err?.kind, err?.right]).toEqual(['lost', 'relay:push_not_allowed'])
    }
    expect((await commented('gitlab', 'plant/read-me', number)).said).toEqual([])
    expect(await programs.stop(program)).toBe(0)
  })
})

describe('a clone that breaks off', () => {
  const CUT = /^remote: The connection to the Git server through its relay was cut before everything came: try again\.\n(?:.*\n)*fatal: /m
  const repository = 'srv/tools'
  let files: string[]
  beforeAll(async () => {
    await ask({ do: 'fill', server: 'plain', repository, branch: 'main', megabytes: 24 })
  })
  /** A whole clone has every file, and Git finds nothing wrong with it. */
  /** Until the relay sent so many more parts of an answer. */
  const parts = (more: number) => {
    const count = () => wire.sent.filter((s) => /\/parts\/\d+$/.test(s.path)).length
    const from = count()
    return until(`${more} parts`, () => count() - from >= more)
  }
  /** Time goes on until Git ended: what a relay took is counted as lost after a while without a word of it. */
  const later = async <T>(cloning: Promise<T>): Promise<T> => {
    const time = setInterval(() => void (w.clock.now += 20_000), 250)
    return cloning.finally(() => clearInterval(time))
  }
  const isWhole = async (git: Git, name: string) => {
    await did(git.git(['fsck', '--full'], name))
    expect(await did(git.git(['rev-parse', 'HEAD'], name))).toBe(await ask<string>({ do: 'head', server: 'plain', repository, branch: 'main' }))
    files ??= listing(join(git.folder, name))
    expect(listing(join(git.folder, name))).toEqual(files)
  }

  test('because of the server says so, and the next one is whole', async () => {
    const { git, program } = await withServers(['plain'])
    await ask({ do: 'fault', server: 'plain', path: '/git-upload-pack$', fault: { cut: 9 * MB }, times: 2 })
    // the first of these requests asks for the refs (protocol version 2), and is shorter than that
    const cut = await git.git(['clone', git.url(repository), 'cut'])
    expect(cut).toEqual({ code: 128, text: expect.stringMatching(CUT) })
    expect(existsSync(join(git.folder, 'cut'))).toBe(false)
    await ask({ do: 'faults', none: true })
    await did(git.git(['clone', git.url(repository), 'again']))
    await isWhole(git, 'again')
    expect(await programs.stop(program)).toBe(0)
  })

  test('because the relay is killed says so, and the next one is whole once it runs again', async () => {
    const { git, config, program } = await withServers(['plain'])
    const some = parts(3)
    const cloning = git.git(['clone', git.url(repository), 'cut'])
    await some
    await programs.kill(program)
    const cut = await later(cloning)
    expect(cut).toEqual({ code: 128, text: expect.stringMatching(CUT) })
    w.clock.now += 3 * 60_000
    expect((await git.git(['clone', git.url(repository), 'away'])).text).toMatch(/The relay in the network of the Git server has not answered since \d{4}-/)
    const next = programs.run(config)
    await until('the relay back', async () => (await git.git(['ls-remote', git.url(repository)])).code === 0)
    await did(git.git(['clone', git.url(repository), 'again']))
    await isWhole(git, 'again')
    expect(await programs.stop(next)).toBe(0)
  })

  test('because nobody reads it any more ends at the server too', async () => {
    const { git, program } = await withServers(['plain'])
    const before = async () => Number(((await w.t.admin`select count(*)::int as n from relay_orders`) as Array<{ n: number }>)[0]!.n)
    await ask({ do: 'fill', server: 'plain', repository, branch: 'long', megabytes: 80 })
    const child = Bun.spawn(['git', '-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x:${(await git.entries())[0]!.token}`).toString('base64')}`, 'clone', '-q', '-b', 'long', git.url(repository), join(git.folder, 'left')], { env: gitEnv({ NO_PROXY: '127.0.0.1' }), stdio: ['ignore', 'ignore', 'ignore'] })
    await until('some of it', () => wire.sent.some((s) => /\/parts\/3$/.test(s.path)))
    child.kill('SIGKILL')
    await until('no order', async () => (await before()) === 0, 15_000)
    await Bun.sleep(1500)
    const now = wire.sent.length
    await Bun.sleep(1500)
    expect(wire.sent.slice(now).filter((s) => s.path.includes('/parts/'))).toEqual([])
    await did(git.git(['clone', git.url(repository), 'again']))
    await isWhole(git, 'again')
    expect(await programs.stop(program)).toBe(0)
  })

  test(`at ${CUTS} places at random says so each time`, async () => {
    const { git, config, program } = await withServers(['plain'])
    let now = program
    const words: string[] = []
    for (let i = 0; i < CUTS; i++) {
      const how = (['server', 'way', 'relay'] as const)[i % 3]!
      if (how === 'server') await ask({ do: 'fault', server: 'plain', path: '/git-upload-pack$', fault: { cut: Math.floor(Math.random() * 22 * MB) + 1000 }, times: 2 })
      // the clone has 12 parts
      const some = how === 'server' ? null : parts(1 + Math.floor(Math.random() * 9))
      const cloning = git.git(['clone', git.url(repository), `cut-${i}`])
      if (some) {
        await some
        await Bun.sleep(Math.random() * 30)
        if (how === 'way') await wire.cut()
        else await programs.kill(now)
      }
      const { code, text } = await later(cloning)
      words.push(`${how}: ${code} ${text.split('\n').filter((line) => !line.startsWith('Cloning')).join(' | ')}`)
      // it was too fast for the cut, and is whole; or it says what happened and leaves nothing
      if (code === 0) await isWhole(git, `cut-${i}`)
      else expect([how, code, existsSync(join(git.folder, `cut-${i}`)), text]).toEqual([how, 128, false, expect.stringMatching(how === 'way' ? /fatal: / : /The (?:relay|connection|Git server)/)])
      await ask({ do: 'faults', none: true })
      wire.listen()
      if (how === 'relay') now = programs.run(config)
      await until('it goes again', async () => (await git.git(['ls-remote', git.url(repository)])).code === 0)
    }
    console.info(words.join('\n'))
    await did(git.git(['clone', git.url(repository), 'last']))
    await isWhole(git, 'last')
    expect(await programs.stop(now)).toBe(0)
  }, 60_000 + CUTS * 60_000)
})

test('clones at the same time do not mix', async () => {
  const { git, program } = await withServers(['gitlab', 'bitbucket', 'plain'])
  const jobs: Array<[ServerName, string, string]> = []
  for (const [i, [server, repository]] of ([...KINDS, ...KINDS] as const).entries()) {
    const branch = `wide-${i}`
    await ask({ do: 'fill', server, repository, branch, megabytes: 12 })
    jobs.push([server, repository, branch])
  }
  await Promise.all(jobs.map(([, repository, branch]) => did(git.git(['clone', '-q', '--single-branch', '-b', branch, git.url(repository), branch]))))
  for (const [server, repository, branch] of jobs) {
    await did(git.git(['fsck', '--full'], branch))
    expect(await did(git.git(['rev-parse', 'HEAD'], branch))).toBe(await ask<string>({ do: 'head', server, repository, branch }))
  }
  expect(await programs.stop(program)).toBe(0)
})

describe('a Git server that answers', () => {
  const FIRST = 'info/refs\\?service=git-upload-pack$'
  test('what no Git server should is not followed, and nothing of it gets out', async () => {
    const { git, program } = await withServers(['plain'])
    const url = git.url('srv/tools')
    const tried = async (fault: Extract<Ask, { do: 'fault' }>['fault'], path = FIRST) => {
      await ask({ do: 'faults', none: true })
      await ask({ do: 'fault', server: 'plain', path, fault, times: 9 })
      const { code, text } = await git.git(['ls-remote', url])
      expect([fault, code]).toEqual([fault, 128])
      return text
    }
    expect(await tried({ redirect: `${at.elsewhere}/srv/tools.git/info/refs?service=git-upload-pack` })).toContain('The Git server sends this request on to another address')
    expect(await ask<number>({ do: 'elsewhere' })).toBe(0)
    for (const text of ['You are CREDENTIAL', `<a href="https://relay:CREDENTIAL@git.example.test">`]) {
      const said = await tried({ status: 200, type: 'application/x-git-upload-pack-advertisement', text: `001e# service=git-upload-pack\n0000${text}` })
      expect(said).toContain('What answered the relay under the address of the Git server is no Git server.')
    }
    expect(await tried({ status: 200, type: 'text/html', text: '<html>Sign in' })).toMatch(/fatal/)
    expect(await tried({ status: 401, type: 'text/plain', text: 'no', headers: { 'www-authenticate': 'Basic realm="git"' } })).toMatch(/credential|sign in|did not take/i)
    expect(await tried({ status: 503, type: 'text/plain', text: 'down for the night' })).toMatch(/503|down for the night/)
    expect(await tried({ cut: 40 })).toMatch(/fatal/)
    expect(wire.bytes().includes(TOKEN)).toBe(false)
    expect(wire.bytes().includes(Buffer.from(`relay:${TOKEN}`).toString('base64'))).toBe(false)
    await ask({ do: 'faults', none: true })
    expect(await did(git.git(['ls-remote', url]))).toContain('refs/heads/main')
    expect(await programs.stop(program)).toBe(0)
  })

  test('without an end is ended by the relay, before it fills the memory of Git', async () => {
    const { git, program } = await withServers(['plain'])
    wire.isKept = false
    await ask({ do: 'fault', server: 'plain', path: FIRST, fault: { endless: 'application/x-git-upload-pack-advertisement' }, times: 1 })
    const { code, text } = await git.git(['ls-remote', git.url('srv/tools')])
    expect([code, text]).toEqual([128, expect.stringContaining('fatal')])
    if (process.platform === 'linux') expect(peakOf(program.pid)).toBeLessThan(400)
    expect(await did(git.git(['ls-remote', git.url('srv/tools')]))).toContain('refs/heads/main')
    expect(await programs.stop(program)).toBe(0)
  })
})

/** The most memory that a process had, in MB. */
const peakOf = (pid: number): number => Math.round(Number(/^VmHWM:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024)
/** A port that nobody has. */
const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })

test("the server's webhook reaches the relay in the network, and becomes the job of a push", async () => {
  const port = await freePort()
  const { program, each } = await withServers(['gitlab', 'bitbucket'], { webhooks: { listen: `127.0.0.1:${port}` }, git: { webhook: { secret: HOOK_SECRET } } })
  const kept = async () => (await w.t.admin`select provider, event, payload from webhook_deliveries where provider in ('gitlab', 'bitbucket') order by received_at`) as Array<{ provider: string; event: string; payload: unknown }>
  await w.t.admin`delete from webhook_deliveries where provider in ('gitlab', 'bitbucket')`
  const tell = async (server: 'gitlab' | 'bitbucket', repository: string, secret: string) => {
    const before = await ask<string>({ do: 'head', server, repository, branch: 'main' })
    const after = await ask<string>({ do: 'commit', server, repository, branch: 'main', files: { 'plan.md': `${++n}\n` } })
    return ask<number>({ do: 'tell', server, repository, to: `http://127.0.0.1:${port}/webhooks/${REF[server]}`, secret, before, after })
  }
  expect(await tell('gitlab', 'plant/control', 'another secret')).toBe(401)
  expect(await tell('bitbucket', 'LINE/robot', 'another secret')).toBe(401)
  expect(await kept()).toEqual([])
  expect(await tell('gitlab', 'plant/control', HOOK_SECRET)).toBe(200)
  expect(await tell('bitbucket', 'LINE/robot', HOOK_SECRET)).toBe(200)
  // what is not on the list is taken from the server and goes no further
  expect(await tell('gitlab', 'plant/pay', HOOK_SECRET)).toBe(200)
  const got = await kept()
  expect(got.map((d) => [d.provider, d.event])).toEqual([['gitlab', 'Push Hook'], ['bitbucket', 'repo:refs_changed']])
  // no name and no address of a person
  expect(JSON.stringify(got)).not.toMatch(/example\.test|Ada|@/)
  expect(wire.bytes().includes('ada@example.test')).toBe(false)
  expect(wire.bytes().includes(HOOK_SECRET)).toBe(false)
  expect(each.gitlab!.installationId).not.toBe(each.bitbucket!.installationId)
  expect(await programs.stop(program)).toBe(0)
})

test(`a clone of ${CLONE_MB} MB is in nobody's memory`, async () => {
  await ask({ do: 'fill', server: 'plain', repository: 'srv/tools', branch: 'giant', megabytes: CLONE_MB })
  const { git, program } = await withServers(['plain'])
  wire.isKept = false
  const mine = () => Math.round(process.memoryUsage.rss() / MB)
  const [mineBefore, began] = [mine(), performance.now()]
  let minePeak = 0
  const watch = setInterval(() => (minePeak = Math.max(minePeak, mine())), 200)
  await did(git.git(['clone', '-q', '--single-branch', '-b', 'giant', git.url('srv/tools'), 'giant']))
  clearInterval(watch)
  const seconds = (performance.now() - began) / 1000
  const size = readdirSync(join(git.folder, 'giant')).filter((f) => f.endsWith('.bin')).reduce((sum, f) => sum + statSync(join(git.folder, 'giant', f)).size, 0) / MB
  expect(size).toBeGreaterThanOrEqual(CLONE_MB)
  const relayPeak = process.platform === 'linux' ? peakOf(program.pid) : 0
  console.info(`${CLONE_MB} MB cloned in ${seconds.toFixed(1)} s (${(CLONE_MB / seconds).toFixed(1)} MB/s); the relay had at most ${relayPeak} MB, platform-api ${mineBefore} MB before and at most ${minePeak} MB`)
  expect(relayPeak).toBeLessThan(400)
  expect(await programs.stop(program)).toBe(0)
}, 170_000 + CLONE_MB * 1000)
