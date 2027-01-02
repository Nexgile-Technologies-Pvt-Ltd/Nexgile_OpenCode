/**
 * PRQ-7, the runner's side: what is committed in a workspace is signed, or it is not committed. Real sockets, the real program that Git
 * calls, real Git and real ssh-keygen; only the platform is made up here, and it refuses what the real one refuses.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { RunnerSignRequest, SIGNED_COMMIT_MAX, SessionCommittedData, type RunnerCommitSigning, type RunnerPersonGit, type SignRefusal } from '@nexgile/platform-client/internal'
import { chatHooks, setPersonInHooks } from '@nexgile/server-core/threads/worktrees'
import { readCommit } from '@nexgile/shared/git/commit-text'
import type { GitTurnPerson, PersonGitSession } from '@nexgile/shared/git/person-git'
import { makeSshKey, signSsh } from '@nexgile/shared/git/ssh-signature'
import { sessionGitName } from '@nexgile/shared/sandbox'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { credentialHelperValue } from '../../github/gitconfig.ts'
import { readGitHubHost } from '../../github/host.ts'
import type { GitHubTokenBroker } from '../../github/token-broker.ts'
import { setLogWriters } from '../../log.ts'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { COMMITS_FILE } from '../commits.ts'
import { CHOICE_FILE, createPersonGitConnection } from '../connection.ts'
import { createPersonGit, type PersonGitSessions } from '../index.ts'
import { createSigningConnection, SIGNING_FILE } from '../signing.ts'

const HELPERS = resolve(import.meta.dir, '../../../../../infra/runner/bin')
const OLIVIA = '0193a000-0000-7000-8000-000000000001'
const EDDIE = '0193a000-0000-7000-8000-000000000002'
const SHOP = '0193a000-0000-7000-8000-0000000000a1'
const BILLING = '0193a000-0000-7000-8000-0000000000a2'
const ELSEWHERE = '0193a000-0000-7000-8000-0000000000ff'
const BOT = 'nexgile[bot] <bot@users.noreply.github.com>'
const SIGNER = { name: 'nexgile-signer', email: 'signer@acme.test' }
const person = (id: string): GitTurnPerson => ({ kind: 'person', id })
const NOBODY: GitTurnPerson = { kind: 'nobody' }

type Key = ReturnType<typeof makeSshKey>
interface Held { name: string; email: string; pair: Key; publicKey: string }

// Unix sockets that shell scripts reach by their path: the runner's image is Linux
describe.skipIf(process.platform === 'win32')('what is committed in a workspace is signed', () => {
  let dir: string
  let home: string
  let restoreLog: () => void
  const lines: string[] = []

  let clock: number
  let isPersonOn: boolean
  let isOn: boolean
  let identity: RunnerPersonGit['identity']
  let away: boolean
  let isOld: boolean
  let organisation: Held | null
  /** The own keys of people, with their account at github.com. */
  let people: Map<string, Held>
  let before: RunnerCommitSigning['signers']
  let limited: boolean
  let asked: Array<RunnerSignRequest>
  let refused: SignRefusal[]
  let renewed: number
  let settingsAsked: number
  let told: RunnerEventEntry[]
  let waitMs: number
  let git: PersonGitSessions
  let places: Record<string, ReturnType<PersonGitSession['place']>>

  const held = (of: { name: string; email: string }): Held => {
    const pair = makeSshKey()
    return { ...of, pair, publicKey: pair.publicKey }
  }
  const no = (status: number, reason: SignRefusal): PlatformApiError => {
    refused.push(reason)
    return new PlatformApiError('commit-signing/sign', status, reason, reason)
  }
  const platform: PlatformApi = {
    baseUrl: 'https://platform.test',
    async call({ route, body, schema }) {
      if (away) throw new PlatformApiError(route, null, undefined, 'away')
      const { userId } = body as { userId: string | null }
      const own = userId && identity === 'person' ? people.get(userId) : undefined
      if (route === 'person-git') {
        const account = userId ? { login: userId === OLIVIA ? 'olivia-dev' : 'eddie', name: userId === OLIVIA ? 'Olivia Müller' : 'Eddie', email: userId === OLIVIA ? 'olivia@acme.test' : 'eddie@acme.test' } : null
        return schema!.parse({ identity, required: false, isHere: userId !== null, pushBase: 'https://platform.test/api/v1/git-person', accountsPage: 'https://app.nexgile.test/account/git-accounts', servers: identity === 'bot' ? [] : [{ provider: 'github', host: 'github.com', repositories: [{ id: SHOP, fullName: 'acme/shop' }], person: account, needs: null }] })
      }
      if (isOld) throw new PlatformApiError(route, 404, 'not_found', 'not found')
      if (route === 'commit-signing') {
        settingsAsked++
        const servers = !organisation && !own ? [] : [
          { provider: 'github', host: 'github.com', baseUrl: 'https://github.com', repositories: [{ id: SHOP, fullName: 'acme/shop', cloneUrl: 'https://github.com/acme/shop.git' }], person: own ? { name: own.name, email: own.email } : null },
          { provider: 'generic', host: 'git.acme.test', baseUrl: 'https://git.acme.test', repositories: [{ id: BILLING, fullName: 'team/billing', cloneUrl: 'https://git.acme.test/team/billing.git' }], person: null },
        ]
        const now = [organisation, ...people.values()].filter((one) => one !== null).map(({ email, publicKey }) => ({ email, publicKey, until: null }))
        return schema!.parse({ organisation: organisation && { name: organisation.name, email: organisation.email, publicKey: organisation.publicKey }, person: own ? { publicKey: own.publicKey } : null, servers, signers: [...now, ...before] } satisfies RunnerCommitSigning)
      }
      if (route !== 'commit-signing/sign') throw new Error(`nobody asks for ${route}`)
      const ask = RunnerSignRequest.parse(body)
      asked.push(ask)
      if (limited) throw new PlatformApiError(route, 429, 'rate_limited', 'too often')
      if (ask.repositoryId !== SHOP && ask.repositoryId !== BILLING) throw no(404, 'not_here')
      const text = Buffer.from(ask.commit, 'base64')
      const commit = readCommit(text)
      if (!commit || commit.signature !== null) throw no(400, 'not_a_commit')
      const by = own && ask.repositoryId === SHOP && own.email === commit.committer.email ? own : organisation?.email === commit.committer.email ? organisation : null
      if (!by) throw no(409, organisation || own ? 'committer' : 'no_key')
      return schema!.parse({ signature: signSsh(by.pair, text) })
    },
  }
  const broker = { get: async () => ({ token: 'none', expiresAt: Date.now() + 3_600_000, repositories: [], installations: [], botLogin: 'nexgile[bot]' }), allows: () => true, refused: () => false } as unknown as GitHubTokenBroker

  const start = () => {
    const configDir = join(dir, 'config')
    git = createPersonGit({
      connection: createPersonGitConnection({ api: platform, pullApi: platform, token: () => 'nrs_x', now: () => clock, configDir }),
      isOn: () => isPersonOn,
      signing: { connection: createSigningConnection({ api: platform, signApi: platform, token: () => 'nrs_x', now: () => clock, configDir, waitMs, sleep: async (ms) => { clock += ms; await Bun.sleep(5) } }), isOn: () => isOn, program: join(HELPERS, 'git-sign-nexgile') },
      writersFor: () => null,
      onFirst: async () => { renewed++ },
      root: join(dir, 'git'),
      homeDir: home,
      helper: credentialHelperValue(HELPERS),
      host: readGitHubHost(() => undefined, 'production', []).github,
      allowHttp: false,
      hostTokens: undefined,
      brokers: { full: broker, read: broker, talk: broker },
      hooksDir: () => chatHooks(join(dir, 'hooks')),
      configDir,
      emit: (events) => { told.push(...events) },
      now: () => clock,
    })
  }
  const restart = async () => {
    git.stop()
    for (let i = 0; readdirSync(join(dir, 'git')).length > 1 && i < 100; i++) await Bun.sleep(10)
    start()
    await git.follow()
  }
  const session = (id: string, who: GitTurnPerson | (() => GitTurnPerson) = person(OLIVIA)) => git.turnBegins({ id, hasHooks: false, person: typeof who === 'function' ? who : () => who, place: () => places[id] ?? { folders: [], chat: { id } } })

  /** What this machine's own Git has, which a person's button keeps. */
  const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('GIT_CONFIG_'))) as Record<string, string>
  const base = (): Record<string, string> => ({ PATH: `${HELPERS}:${resolve(process.execPath, '..')}:${process.env.PATH}`, HOME: home, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', TZ: 'Asia/Tokyo' })
  /** Not `spawnSync`: the sockets answer in this process. */
  const run = async (env: Record<string, string>, cwd: string, ...command: string[]) => {
    const child = Bun.spawn(command, { cwd, env: { ...base(), ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { out: out.trim(), err: err.trim(), code }
  }
  const inSession = (id: string, cwd: string, ...args: string[]) => run(git.commandEnv(id, {}), cwd, 'git', ...args)
  const checkout = (origin = 'https://github.com/acme/shop.git') => {
    const folder = mkdtempSync(join(dir, 'checkout-'))
    spawnSync('git', ['init', '-q', '-b', 'main', folder])
    spawnSync('git', ['remote', 'add', 'origin', origin], { cwd: folder })
    return folder
  }
  const commit = (id: string, folder: string, message = 'Fix the total', ...more: string[]) => inSession(id, folder, 'commit', '-q', '--allow-empty', '-m', message, ...more)
  /** Each commit of the branch: its signature as ssh-keygen sees it, who committed it, and who made it. */
  const log = async (folder: string, id = 's1', range = 'HEAD') => {
    const { out } = await inSession(id, folder, 'log', '--format=%G?|%GS|%cn <%ce>|%an <%ae>', range)
    return out.split('\n').filter(Boolean).map((line) => {
      const [mark, signer, committer, author] = line.split('|')
      return { mark, signer, committer, author }
    })
  }
  const signedBy = (of: { name: string; email: string }, author = BOT) => ({ mark: 'G', signer: of.email, committer: `${of.name} <${of.email}>`, author })

  beforeAll(() => {
    dir = mkdtempSync('/tmp/sc-')
    home = join(dir, 'home')
    mkdirSync(home)
    mkdirSync(join(dir, 'config'))
    writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = nexgile[bot]\n\temail = bot@users.noreply.github.com\n')
    setPersonInHooks(true)
  })
  afterAll(() => {
    setPersonInHooks(false)
    rmSync(dir, { recursive: true, force: true })
  })
  beforeEach(() => {
    lines.length = 0
    const add = (line: string) => void lines.push(line)
    restoreLog = setLogWriters({ info: add, warn: add, error: add })
    clock = Date.now()
    isPersonOn = false
    isOn = true
    identity = 'bot'
    away = isOld = limited = false
    organisation = held(SIGNER)
    people = new Map()
    before = []
    asked = []
    refused = []
    renewed = settingsAsked = 0
    told = []
    waitMs = 60_000
    places = {}
    for (const file of [COMMITS_FILE, CHOICE_FILE, SIGNING_FILE]) rmSync(join(dir, 'config', file), { force: true })
    start()
  })
  afterEach(() => {
    git.stop()
    restoreLog()
  })
  /** The `git.sign` lines. */
  const signLines = () => lines.filter((line) => line.includes(' git.sign ')).map((line) => JSON.parse(line.slice(line.indexOf('{'))) as Record<string, unknown>)

  describe('without it', () => {
    const asBefore = async () => {
      expect(await session('s1')).toEqual([])
      expect(git.commandEnv('s1', {})).toEqual({})
      expect(await git.handsOf(OLIVIA)).toEqual({})
      expect(await git.ownEnv({})).toEqual({})
      expect(readdirSync(join(dir, 'git'))).toEqual([])
      const folder = checkout()
      expect((await commit('s1', folder)).code).toBe(0)
      expect(await log(folder)).toEqual([{ mark: 'N', signer: '', committer: BOT, author: BOT }])
      expect(asked).toEqual([])
    }
    test('the switch is off', async () => {
      isOn = false
      await asBefore()
    })
    test('the organisation has no key', async () => {
      organisation = null
      await asBefore()
    })
    test('the platform is one from before this', async () => {
      isOld = true
      await asBefore()
    })
    test('the platform never answered', async () => {
      away = true
      await asBefore()
    })
  })

  test('a commit is signed: the account that has the key committed it, the author is who it was, and Git calls it good', async () => {
    expect(await session('s1')).toEqual([])
    const folder = checkout()
    expect(await commit('s1', folder)).toEqual({ out: '', err: '', code: 0 })
    expect(await log(folder)).toEqual([signedBy(SIGNER)])
    const shown = await inSession('s1', folder, 'log', '--show-signature', '-1')
    expect(shown.out).toContain('Good "git" signature for signer@acme.test with ED25519 key SHA256:')
    expect((await inSession('s1', folder, 'verify-commit', 'HEAD')).code).toBe(0)
    expect(asked).toEqual([{ userId: null, repositoryId: SHOP, commit: expect.any(String) }])
    expect(signLines()).toEqual([{ result: 'ok', repository_id: SHOP, duration_ms: expect.any(Number) }])
    expect(renewed).toBe(0)
    // a server with Git only, however the remote names it, too
    for (const origin of ['https://git.acme.test/team/billing.git', 'https://git.acme.test/team/billing', 'git@git.acme.test:team/billing.git', 'ssh://git@git.acme.test/team/billing.git']) {
      const other = checkout(origin)
      await commit('s1', other)
      expect(await log(other)).toEqual([signedBy(SIGNER)])
    }
    expect(asked.slice(1).map((one) => one.repositoryId)).toEqual([BILLING, BILLING, BILLING, BILLING])
  })

  test('what the repository itself says about signing counts for nothing', async () => {
    await session('s1')
    const folder = checkout()
    const evil = join(folder, 'evil.sh')
    writeFileSync(evil, '#!/bin/sh\ntouch called\nexit 1\n', { mode: 0o755 })
    for (const [name, value] of [['commit.gpgSign', 'false'], ['gpg.format', 'openpgp'], ['gpg.program', evil], ['gpg.ssh.program', evil], ['gpg.ssh.defaultKeyCommand', evil], ['user.signingKey', 'ABCDEF'], ['gpg.ssh.allowedSignersFile', evil], ['committer.name', 'somebody'], ['committer.email', 'else@evil.test'], ['tag.gpgSign', 'true']]) spawnSync('git', ['config', name!, value!], { cwd: folder })
    expect(await commit('s1', folder)).toEqual({ out: '', err: '', code: 0 })
    expect(await log(folder)).toEqual([signedBy(SIGNER)])
    // a tag is not signed here, and does not fail for it
    expect((await inSession('s1', folder, 'tag', '-a', 'v1', '-m', 'v1')).code).toBe(0)
    expect(existsSync(join(folder, 'called'))).toBe(false)
  })

  test('a merge, a revert, a cherry-pick, an amend and a rebase of 50 commits are signed, each commit of them', async () => {
    await session('s1')
    const folder = checkout()
    const write = async (name: string) => {
      writeFileSync(join(folder, name), name)
      await inSession('s1', folder, 'add', name)
      expect((await commit('s1', folder, `Add ${name}`)).code).toBe(0)
    }
    await write('a')
    await inSession('s1', folder, 'switch', '-qc', 'work')
    // made at once and unsigned, as a branch from before the key is
    const unsigned = spawnSync('sh', ['-c', 'for i in $(seq 50); do echo $i > w$i; git add w$i; git -c user.name=x -c user.email=x@acme.test commit -qm "Step $i"; done'], { cwd: folder, env: base() })
    expect(unsigned.status).toBe(0)
    await inSession('s1', folder, 'switch', '-q', 'main')
    await write('b')
    await inSession('s1', folder, 'switch', '-q', 'work')
    expect((await inSession('s1', folder, 'rebase', '-q', 'main')).code).toBe(0)
    const rebased = await log(folder, 's1', 'main..work')
    expect(rebased).toEqual(Array.from({ length: 50 }, () => signedBy(SIGNER, 'x <x@acme.test>')))
    await inSession('s1', folder, 'switch', '-q', 'main')
    expect((await inSession('s1', folder, 'merge', '-q', '--no-ff', '--no-edit', 'work')).code).toBe(0)
    expect((await inSession('s1', folder, 'revert', '--no-edit', 'HEAD^1')).code).toBe(0)
    expect((await inSession('s1', folder, 'commit', '-q', '--amend', '--no-edit')).code).toBe(0)
    await inSession('s1', folder, 'switch', '-qc', 'picked', 'HEAD~2')
    writeFileSync(join(folder, 'c'), 'c')
    await write('c')
    await inSession('s1', folder, 'switch', '-q', 'main')
    expect((await inSession('s1', folder, 'cherry-pick', 'picked')).code).toBe(0)
    const all = await log(folder)
    expect(all.length).toBeGreaterThan(54)
    expect(all.filter((one) => one.mark !== 'G' || one.committer !== `${SIGNER.name} <${SIGNER.email}>`)).toEqual([])
  }, 60_000)

  test('a repository that is not one of the workspace stays as it was', async () => {
    await session('s1')
    for (const origin of ['https://github.com/acme/other.git', 'https://github.com/acme/shop-api.git', 'https://git.elsewhere.test/team/billing.git']) {
      const folder = checkout(origin)
      expect((await commit('s1', folder)).code).toBe(0)
      expect(await log(folder)).toEqual([{ mark: 'N', signer: '', committer: BOT, author: BOT }])
    }
    expect(asked).toEqual([])
  })

  describe('in the name of people', () => {
    beforeEach(() => {
      isPersonOn = true
      identity = 'person'
    })
    test('with their own key they are the committer, and at a server where they have no name the account of the organisation is', async () => {
      const olivia = held({ name: 'Olivia Müller', email: 'olivia@acme.test' })
      people.set(OLIVIA, olivia)
      expect(await session('s1')).toMatchObject([{ as: 'person', name: 'Olivia Müller' }])
      const folder = checkout()
      await commit('s1', folder)
      expect(await log(folder)).toEqual([signedBy(olivia, 'Olivia Müller <olivia@acme.test>')])
      const other = checkout('https://git.acme.test/team/billing.git')
      await commit('s1', other)
      expect((await log(other))[0]).toMatchObject({ mark: 'G', committer: `${SIGNER.name} <${SIGNER.email}>` })
      expect(asked.map((one) => one.userId)).toEqual([OLIVIA, OLIVIA])
      expect(renewed).toBe(1)
    })
    test('without one they stay the author, and the account of the organisation signs', async () => {
      await session('s1', person(EDDIE))
      const folder = checkout()
      await commit('s1', folder)
      expect(await log(folder)).toEqual([signedBy(SIGNER, 'Eddie <eddie@acme.test>')])
    })
    test('only their own key signs when the organisation has none, and nobody else gets a signature', async () => {
      organisation = null
      people.set(OLIVIA, held({ name: 'Olivia Müller', email: 'olivia@acme.test' }))
      await session('s1')
      await session('s2', person(EDDIE))
      const folder = checkout()
      await commit('s1', folder)
      await commit('s2', folder)
      expect((await log(folder)).map((one) => [one.mark, one.author])).toEqual([['N', 'Eddie <eddie@acme.test>'], ['G', 'Olivia Müller <olivia@acme.test>']])
    })
    test('a second person who writes into the turn takes the key of the first out of it', async () => {
      const olivia = held({ name: 'Olivia Müller', email: 'olivia@acme.test' })
      people.set(OLIVIA, olivia)
      let who: GitTurnPerson = person(OLIVIA)
      await session('s1', () => who)
      const folder = checkout()
      await commit('s1', folder)
      who = { kind: 'several' }
      git.turnChanged('s1')
      await Bun.sleep(50)
      await commit('s1', folder)
      expect(await log(folder)).toEqual([signedBy(SIGNER), signedBy(olivia, 'Olivia Müller <olivia@acme.test>')])
    })
    test('the switch over names goes on later: from then on no command has the socket that all shared', async () => {
      identity = 'bot'
      await session('s1')
      expect(renewed).toBe(0)
      identity = 'person'
      clock += 31_000
      expect(await session('s1')).toMatchObject([{ as: 'person' }])
      expect(renewed).toBe(1)
      const folder = checkout()
      await commit('s1', folder)
      expect(await log(folder)).toEqual([signedBy(SIGNER, 'Olivia Müller <olivia@acme.test>')])
    })
  })

  test('what the runner commits by itself is signed too, in the name it had, beside the settings that it has already', async () => {
    await session('s1')
    const folder = checkout()
    const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'nexgile.test', GIT_CONFIG_VALUE_0: 'stays' }
    const own = { ...env, ...await git.ownEnv(env) }
    expect(Object.keys(own).sort()).toEqual(['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_KEY_1', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_VALUE_1'])
    expect((await run(own, folder, 'git', 'config', 'nexgile.test')).out).toBe('stays')
    expect((await run(own, folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'Merge')).err).toBe('')
    expect(await log(folder)).toEqual([signedBy(SIGNER)])
    // a person's button and the shell of a session
    expect((await run({ ...outside, ...await git.handsOf(EDDIE) }, folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'Panel')).code).toBe(0)
    await git.shellOpened('s1', EDDIE)
    const shell = join(dir, 'git', sessionGitName('shell of s1'))
    expect((await run({ GIT_CONFIG_GLOBAL: join(shell, 'gitconfig') }, folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'Typed')).code).toBe(0)
    expect((await log(folder)).map((one) => one.mark)).toEqual(['G', 'G', 'G'])
  })

  describe('what is no commit of this workspace gets no signature', () => {
    test('another committer: no commit is made, and the next one goes well', async () => {
      await session('s1')
      const folder = checkout()
      const other = await run({ ...git.commandEnv('s1', {}), GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'boss@acme.test' }, folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'x')
      expect(other.code).not.toBe(0)
      expect(other.err).toContain('The committer of this commit is not the account whose key signs here.')
      expect((await inSession('s1', folder, 'rev-parse', '--verify', '-q', 'HEAD')).code).not.toBe(0)
      expect((await commit('s1', folder)).code).toBe(0)
      expect(refused).toEqual(['committer'])
      expect(signLines().map((line) => line.result)).toEqual(['committer', 'ok'])
    })
    test('a text of its own, a tag, a commit with a signature, and one for another repository', async () => {
      await session('s1')
      const folder = checkout()
      await commit('s1', folder)
      const socket = join(dir, 'git', sessionGitName('s1'), 'signing.sock')
      const sign = async (repository: string, text: string) => {
        writeFileSync(join(folder, 'key'), `${organisation!.publicKey} nexgile:${repository}:${socket}`)
        writeFileSync(join(folder, 'text'), text)
        rmSync(join(folder, 'text.sig'), { force: true })
        const done = await run({}, folder, join(HELPERS, 'git-sign-nexgile'), '-Y', 'sign', '-n', 'git', '-f', join(folder, 'key'), '-U', join(folder, 'text'))
        return { ...done, isSigned: existsSync(join(folder, 'text.sig')) }
      }
      const real = `${(await inSession('s1', folder, 'cat-file', 'commit', 'HEAD')).out}\n`
      const plain = real.replace(/gpgsig [^]*-----END SSH SIGNATURE-----\n/, '')
      expect(await sign(SHOP, plain)).toMatchObject({ code: 0, isSigned: true })
      const words = 'Only commits are signed here, and only ones that have no signature yet.'
      for (const text of ['I owe you a million', real]) expect(await sign(SHOP, text)).toMatchObject({ code: 1, err: words, isSigned: false })
      expect(await sign(ELSEWHERE, plain)).toMatchObject({ code: 1, err: 'This repository is not one of this workspace, so nothing is signed for it.', isSigned: false })
      expect((await sign('not-an-id-but-it-has-thirty-six-chars', plain)).isSigned).toBe(false)
      // Git makes the tag all the same, and says that it is not signed
      expect((await inSession('s1', folder, 'tag', '-s', 'v1', '-m', 'v1')).err).toContain(words)
      expect((await inSession('s1', folder, 'cat-file', 'tag', 'v1')).out).not.toContain('SIGNATURE')
      expect(refused).toEqual(['not_a_commit', 'not_a_commit', 'not_here', 'not_a_commit'])
    })
    test('a message of 600,000 characters is signed, and one that is longer than the platform takes is refused', async () => {
      await session('s1')
      const folder = checkout()
      const file = join(folder, 'message')
      writeFileSync(file, `Long\n\n${'word '.repeat(120_000)}`)
      expect(await inSession('s1', folder, 'commit', '-q', '--allow-empty', '-F', file)).toEqual({ out: '', err: '', code: 0 })
      writeFileSync(file, `Too long\n\n${'word '.repeat(SIGNED_COMMIT_MAX / 5 + 1_000)}`)
      const long = await inSession('s1', folder, 'commit', '-q', '--allow-empty', '-F', file)
      expect(long.code).not.toBe(0)
      expect(long.err).toContain('the text of this one is too long for it (at most 700 KB)')
      expect((await log(folder)).length).toBe(1)
    })
    test('a key of somebody\'s own, named in the command, is theirs to sign with', async () => {
      await session('s1')
      const folder = checkout()
      const own = join(home, 'own')
      spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', own])
      expect(await inSession('s1', folder, 'commit', '-q', '--allow-empty', `-S${own}`, '-m', 'Mine')).toEqual({ out: '', err: '', code: 0 })
      expect((await log(folder))[0]!.mark).toBe('U')
      expect(asked).toEqual([])
    })
  })

  describe('when something is away', () => {
    test('the socket is gone: the commit fails with a sentence, and nothing is there to push', async () => {
      await session('s1')
      const folder = checkout()
      rmSync(join(dir, 'git', sessionGitName('s1'), 'signing.sock'))
      const done = await commit('s1', folder)
      expect(done.code).not.toBe(0)
      expect(done.err).toContain('Commits are signed here, and the program that does it does not answer, so this one was not made.')
      expect((await inSession('s1', folder, 'rev-parse', '--verify', '-q', 'HEAD')).code).not.toBe(0)
    })
    test('more commits at one time than the socket takes are all signed', async () => {
      await session('s1')
      const folder = checkout()
      await commit('s1', folder)
      const tree = (await inSession('s1', folder, 'rev-parse', 'HEAD^{tree}')).out.trim()
      const many = await Promise.all(Array.from({ length: 48 }, (_, i) => inSession('s1', folder, 'commit-tree', tree, '-S', '-m', `Many ${i}`)))
      expect(many.filter((one) => one.code !== 0).map((one) => one.err)).toEqual([])
    }, 60_000)
    test('the platform is away for a while: the commit waits, and is made with its signature', async () => {
      await session('s1')
      const folder = checkout()
      away = true
      const waiting = commit('s1', folder)
      while (clock < Date.now() + 20_000) await Bun.sleep(5)
      away = false
      expect((await waiting).code).toBe(0)
      expect(await log(folder)).toEqual([signedBy(SIGNER)])
    })
    test('longer than a minute: the commit fails with a sentence, also after a new start of the runner, and none is without a signature', async () => {
      await session('s1')
      const folder = checkout()
      away = true
      const words = 'Nexgile did not answer for a minute. Commits are signed here, so this one was not made.'
      expect((await commit('s1', folder)).err).toContain(words)
      await restart()
      await session('s1')
      expect((await commit('s1', folder)).err).toContain(words)
      expect(readFileSync(join(dir, 'config', SIGNING_FILE), 'utf8')).not.toContain('PRIVATE')
      away = false
      expect((await commit('s1', folder)).code).toBe(0)
      expect(await log(folder)).toEqual([signedBy(SIGNER)])
    })
    test('more commits than it may sign in an hour', async () => {
      await session('s1')
      limited = true
      expect((await commit('s1', checkout())).err).toContain('This workspace signed as many commits as it may in one hour')
    })
  })

  describe('the key changes', () => {
    test('what the old one signed stays good, and what is signed with it after its end is not', async () => {
      await session('s1')
      const folder = checkout()
      await commit('s1', folder)
      const old = organisation!
      const end = Date.now() - 5_000
      before = [{ email: old.email, publicKey: old.publicKey, until: new Date(end).toISOString() }]
      organisation = { ...held(SIGNER) }
      // the commit of just now lies after the end; one of before it
      const at = (ms: number) => ({ ...git.commandEnv('s1', {}), GIT_COMMITTER_DATE: `@${Math.floor(ms / 1000)} +0000` })
      clock += 31_000
      const [now, was] = [organisation, old]
      organisation = was
      expect((await run(at(end - 60_000), folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'Before')).code).toBe(0)
      organisation = now
      await session('s1')
      expect((await commit('s1', folder, 'After')).code).toBe(0)
      expect((await log(folder)).map((one) => one.mark)).toEqual(['G', 'G', 'U'])
    })
    test('another account while a turn runs: the first commit says so, and the next one is signed by the new one', async () => {
      await session('s1')
      const folder = checkout()
      const next = { name: 'nexgile-2', email: 'second@acme.test' }
      organisation = held(next)
      const first = await commit('s1', folder)
      expect(first.code).not.toBe(0)
      expect(first.err).toContain('Commit again')
      expect((await commit('s1', folder)).code).toBe(0)
      expect(await log(folder)).toEqual([signedBy(next)])
      // and what the runner itself commits, and another session that began before
      expect((await run(await git.ownEnv({}), folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'Own')).code).toBe(0)
      expect((await log(folder))[0]).toEqual(signedBy(next))
    })
    test('to one of the same account while a turn runs: Git knows it as good from its first commit on, and asks for that once', async () => {
      await session('s1')
      const folder = checkout()
      await commit('s1', folder)
      const old = organisation!
      before = [{ email: old.email, publicKey: old.publicKey, until: new Date(clock + 20 * 60_000).toISOString() }]
      organisation = held(SIGNER)
      const asks = settingsAsked
      for (let i = 0; i < 3; i++) expect((await commit('s1', folder)).code).toBe(0)
      expect((await log(folder)).map((one) => one.mark)).toEqual(['G', 'G', 'G', 'G'])
      expect(settingsAsked - asks).toBeLessThanOrEqual(2)
    })
    test('the first one signs from the next message on, also seconds after the last one', async () => {
      organisation = null
      await session('s1')
      const folder = checkout()
      await commit('s1', folder)
      git.turnEnded('s1')
      organisation = held(SIGNER)
      clock += 3_000
      const before = settingsAsked
      await session('s1')
      // it asks for the person and for nobody, not once for each file that it writes
      expect(settingsAsked - before).toBeLessThanOrEqual(2)
      await commit('s1', folder)
      expect((await log(folder)).map((one) => one.mark)).toEqual(['G', 'N'])
      // and with a key an answer holds as long as any other
      clock += 3_000
      const asks = settingsAsked
      await session('s1')
      expect(settingsAsked).toBe(asks)
    })
    test('it is taken away, or the switch goes off, while a turn runs: then it is as before', async () => {
      await session('s1')
      const folder = checkout()
      organisation = null
      expect((await commit('s1', folder)).err).toContain('The key that signs commits here was changed or taken away just now. Commit again.')
      expect((await commit('s1', folder)).code).toBe(0)
      expect((await log(folder)).map((one) => one.mark)).toEqual(['N'])
      organisation = held(SIGNER)
      clock += 31_000
      await session('s1')
      await commit('s1', folder)
      expect((await log(folder)).map((one) => one.mark)).toEqual(['G', 'N'])
      isOn = false
      await git.follow()
      await commit('s1', folder)
      expect((await inSession('s1', folder, 'cat-file', 'commit', 'HEAD')).out).not.toContain('gpgsig')
      expect((await inSession('s1', folder, 'cat-file', 'commit', 'HEAD^')).out).toContain('gpgsig')
      expect(await git.ownEnv({})).toEqual({})
    })
  })

  test('the platform hears of each commit whether it is signed, and nothing when nobody signs any more', async () => {
    const remote = join(dir, 'remote.git')
    spawnSync('git', ['init', '-q', '--bare', remote])
    const folder = checkout()
    // in a workspace the runner's own Git has the name of our bot
    spawnSync('git', ['config', 'user.email', 'bot@users.noreply.github.com'], { cwd: folder })
    places.s1 = { folders: [folder], chat: { id: 's1', title: 'Totals' } }
    await session('s1')
    await commit('s1', folder)
    await commit('s1', folder, 'By hand', '--no-gpg-sign')
    const shas = (await inSession('s1', folder, 'rev-list', '--reverse', 'HEAD')).out.split('\n')
    spawnSync('git', ['-c', `remote.origin.url=${remote}`, 'push', '-q', 'origin', 'main'], { cwd: folder })
    spawnSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], { cwd: folder })
    git.turnEnded('s1')
    for (let i = 0; told.length < 1 && i < 200; i++) await Bun.sleep(10)
    const commits = told.flatMap((event) => SessionCommittedData.parse(event.data).commits.map(({ sha, signed }) => ({ sha, ...(signed && { signed }) })))
    expect(commits.sort((a, b) => shas.indexOf(a.sha) - shas.indexOf(b.sha))).toEqual([{ sha: shas[0]!, signed: true }, { sha: shas[1]! }] as typeof commits)
    expect(told.every((event) => (event.data as { as: string }).as === 'bot')).toBe(true)
  })

  test('no private key and no text of a commit is in a file or a line of the log, and a signature takes little time', async () => {
    await session('s1')
    const folder = checkout()
    const unsigned = checkout('https://github.com/acme/other.git')
    const times = { signed: [] as number[], plain: [] as number[] }
    for (let i = 0; i < 12; i++) {
      for (const [kind, where] of [['signed', folder], ['plain', unsigned]] as const) {
        const began = performance.now()
        await commit('s1', where, 'a sentence that nobody else reads')
        times[kind].push(performance.now() - began)
      }
    }
    const middle = (of: number[]) => of.sort((a, b) => a - b)[Math.floor(of.length / 2)]!
    const extra = middle(times.signed) - middle(times.plain)
    console.log(`a signature takes ${Math.round(extra)} ms of a commit (without the way to the platform)`)
    expect(extra).toBeLessThan(400)
    const files = spawnSync('grep', ['-rlE', 'PRIVATE KEY', join(dir, 'git'), join(dir, 'config'), home], { encoding: 'utf8' }).stdout.split('\n').filter((file) => file && !file.endsWith('/own'))
    expect(files).toEqual([])
    expect(lines.filter((line) => line.includes('nobody else reads') || line.includes('BEGIN SSH SIGNATURE'))).toEqual([])
  })
})
