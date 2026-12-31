/**
 * PRQ-6, the runner's side: whose name a session's commits, pushes and pull requests get. Real sockets, the real credential
 * helper and real Git; only the platform's answers are made up here.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { RunnerPersonGit, RunnerPersonPullRequest } from '@nexgile/platform-client/internal'
import { chatHooks, setPersonInHooks } from '@nexgile/server-core/threads/worktrees'
import { NO_PERSON_STARTS, personGitNote, type AccountAsk, type GitTurnPerson } from '@nexgile/shared/git/person-git'
import { SESSION_GIT_ENV, sessionGitEnv, sessionGitName, sessionGitPlace } from '@nexgile/shared/sandbox'
import { credentialHelperValue } from '../../github/gitconfig.ts'
import { readGitHubHost } from '../../github/host.ts'
import type { GitHubTokenBroker } from '../../github/token-broker.ts'
import { setLogWriters } from '../../log.ts'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { createPersonGitConnection } from '../connection.ts'
import { createPersonGit, GRACE_MS, type PersonGitSessions } from '../index.ts'

const HELPERS = resolve(import.meta.dir, '../../../../../infra/runner/bin')
const OLIVIA = '0193a000-0000-7000-8000-000000000001'
const EDDIE = '0193a000-0000-7000-8000-000000000002'
const SHOP = '0193a000-0000-7000-8000-0000000000a1'
const SHOP_WEB = '0193a000-0000-7000-8000-0000000000a2'
const PUSH_BASE = 'https://platform.test/api/v1/git-person'
const PAGE = 'https://app.nexgile.test/account/git-accounts'
const FULL = 'ghs_full0123456789abcdefghijklmnopqrstuv' // gitleaks:allow: a test value
const READ = 'ghs_read0123456789abcdefghijklmnopqrstuv' // gitleaks:allow: a test value
const TALK = 'ghs_talk0123456789abcdefghijklmnopqrstuv' // gitleaks:allow: a test value
const PUSH_TOKEN = 'made-up-access-for-one-push-0123456789'
const READ_TOKEN = 'made-up-access-for-fetching-0123456789'
const HOST_TOKEN = 'made-up-access-of-the-connection-0123456789'
const person = (id: string): GitTurnPerson => ({ kind: 'person', id })
const NOBODY: GitTurnPerson = { kind: 'nobody' }

// Unix sockets that shell scripts reach by their path: the runner's image is Linux
describe.skipIf(process.platform === 'win32')('a session acts for the person who works', () => {
  let dir: string
  let home: string
  let restoreLog: () => void
  const lines: string[] = []

  let clock: number
  let isOn: boolean
  let away: boolean
  let choice: Pick<RunnerPersonGit, 'identity' | 'required'>
  /** What the platform knows of each person at github.com. */
  let accounts: Map<string, Pick<RunnerPersonGit['servers'][number], 'person' | 'needs'>>
  /** Git servers beside it, with what is known of whoever works. */
  let more: RunnerPersonGit['servers']
  let pushRefusal: PlatformApiError | null
  let pulls: RunnerPersonPullRequest[]
  let asked: string[]
  let firsts: number
  let git: PersonGitSessions
  let asks: Array<[string, AccountAsk]>

  const LINKED = { person: { login: 'olivia-dev', name: 'Olivia Müller', email: '41+olivia-dev@users.noreply.github.com' }, needs: null }
  const accountNeeded = () => new PlatformApiError('x', 409, 'account_needed', 'x', 'Link your GitHub account again (Account, Git accounts).')

  const platform: PlatformApi = {
    baseUrl: 'https://platform.test',
    async call({ route, body, schema }) {
      if (away) throw new PlatformApiError(route, null, undefined, 'away')
      asked.push(route)
      if (route === 'person-git/push') {
        if (pushRefusal) throw pushRefusal
        return schema!.parse({ username: 'nexgile-person', token: PUSH_TOKEN, expiresAt: new Date(Date.now() + 600_000).toISOString() })
      }
      if (route === 'person-git/read') return schema!.parse({ username: 'nexgile-person', token: `${READ_TOKEN}-${(body as { repositoryId: string }).repositoryId}`, expiresAt: new Date(clock + 600_000).toISOString() })
      if (route === 'person-git/pull') {
        pulls.push(body as RunnerPersonPullRequest)
        return schema!.parse({ number: 7, url: 'https://github.com/acme/shop/pull/7', nodeId: 'PR_7', draft: false, author: 'olivia-dev' })
      }
      const { userId } = body as { userId: string | null }
      const account = userId ? accounts.get(userId) ?? { person: null, needs: 'not_linked' as const } : { person: null, needs: null }
      return schema!.parse({ ...choice, isHere: userId !== null, pushBase: PUSH_BASE, accountsPage: PAGE, servers: choice.identity === 'bot' ? [] : [{ provider: 'github', host: 'github.com', repositories: [{ id: SHOP, fullName: 'acme/shop' }, { id: SHOP_WEB, fullName: 'acme/shop-web' }], ...account }, ...more.map((server) => (userId ? server : { ...server, person: null, needs: null }))] })
    },
  }
  const broker = (token: string) => ({ get: async () => ({ token, expiresAt: Date.now() + 3_600_000, repositories: ['acme/shop'], installations: [{ token, repositories: ['acme/shop'] }], botLogin: 'nexgile[bot]', commitIdentity: { name: 'nexgile[bot]', email: 'bot@users.noreply.github.com' } }), allows: (name: string) => name.toLowerCase() === 'acme/shop', refused: () => false }) as unknown as GitHubTokenBroker

  const start = () => {
    git = createPersonGit({
      connection: createPersonGitConnection({ api: platform, pullApi: platform, token: () => 'nrs_x', now: () => clock }),
      isOn: () => isOn,
      onFirst: async () => { firsts++ },
      root: join(dir, 'git'),
      homeDir: home,
      helper: credentialHelperValue(HELPERS),
      host: readGitHubHost(() => undefined, 'production', []).github,
      allowHttp: false,
      hostTokens: { forGit: async (_protocol: string, host: string) => (host === 'platform.test' ? { kind: 'not_connected' as const, reason: 'host', repository: null } : { kind: 'ok' as const, repository: null, entry: { username: 'oauth2', token: HOST_TOKEN } }) } as never,
      brokers: { full: broker(FULL), read: broker(READ), talk: broker(TALK) },
      hooksDir: () => chatHooks(join(dir, 'hooks')),
      now: () => clock,
      lookMs: 20,
    })
    asks = []
    git.onAsk((ask, state) => asks.push([state, ask]))
  }

  /** What a command of the session finds. */
  const envOf = (id: string): Record<string, string> => ({
    PATH: `${HELPERS}:${resolve(process.execPath, '..')}:${process.env.PATH}`,
    HOME: home,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    ...(git.commandEnv(id, {})),
  })
  // not `spawnSync`: the sockets answer in this process
  const run = async (id: string, cwd: string, ...command: string[]) => {
    const child = Bun.spawn(command, { cwd, env: envOf(id), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { out: out.trim(), err: err.trim(), code }
  }
  const credential = async (id: string, address: string) => {
    const child = Bun.spawn(['git', 'credential', 'fill'], { cwd: dir, env: envOf(id), stdin: new Blob([`url=${address}\n\n`]), stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { password: /^password=(.*)$/m.exec(out)?.[1], err }
  }
  const checkout = (name = 'shop', origin = 'https://github.com/acme/shop.git') => {
    const folder = join(dir, `${name}-${Math.random().toString(36).slice(2)}`)
    spawnSync('git', ['init', '-q', '-b', 'main', folder])
    spawnSync('git', ['remote', 'add', 'origin', origin], { cwd: folder })
    return folder
  }
  const commit = async (id: string, folder: string) => {
    const done = await run(id, folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'Fix the total')
    return { ...done, commit: done.code === 0 ? (await run(id, folder, 'git', 'log', '-1', '--format=%an <%ae>%n%B')).out : null }
  }
  const session = (id: string, who: GitTurnPerson | (() => GitTurnPerson), hasHooks = false) => git.turnBegins({ id, hasHooks, person: typeof who === 'function' ? who : () => who })

  beforeAll(() => {
    dir = mkdtempSync('/tmp/pg-')
    home = join(dir, 'home')
    mkdirSync(home)
    writeFileSync(join(home, '.gitconfig'), `[credential]\n\thelper = ${HELPERS}/git-credential-nexgile\n\tuseHttpPath = true\n[user]\n\tname = nexgile[bot]\n\temail = bot@users.noreply.github.com\n`)
    // the hooks have the lines of this feature only where sessions have folders
    process.env[SESSION_GIT_ENV] = `${join(dir, 'git')}:${join(dir, 'shared.sock')}`
    setPersonInHooks(true)
  })
  afterAll(() => {
    delete process.env[SESSION_GIT_ENV]
    setPersonInHooks(false)
    rmSync(dir, { recursive: true, force: true })
  })
  beforeEach(() => {
    lines.length = 0
    const add = (line: string) => void lines.push(line)
    restoreLog = setLogWriters({ info: add, warn: add, error: add })
    clock = Date.now()
    isOn = true
    away = false
    choice = { identity: 'person', required: true }
    accounts = new Map([[OLIVIA, LINKED]])
    more = []
    pushRefusal = null
    pulls = []
    asked = []
    firsts = 0
    start()
  })
  afterEach(() => {
    git.stop()
    restoreLog()
    expect(lines.filter((line) => [FULL, READ, TALK, PUSH_TOKEN, READ_TOKEN, HOST_TOKEN].some((secret) => line.includes(secret)))).toEqual([])
  })

  test('switched off, or with our bot, nothing is there and nothing is asked twice', async () => {
    isOn = false
    expect(await session('s1', person(OLIVIA))).toEqual([])
    expect(asked).toEqual([])
    isOn = true
    choice = { identity: 'bot', required: false }
    expect(await session('s1', person(OLIVIA))).toEqual([])
    expect(git.commandEnv('s1', {})).toEqual({})
    expect(readdirSync(join(dir, 'git'))).toEqual([])
    expect(firsts).toBe(0)
    expect(await git.handsOf(OLIVIA)).toEqual({})
    expect(await git.openPull({ sessionId: 's1' }, 'https://github.com/acme/shop.git', { title: 't', body: '', head: 'x', base: 'main', draft: false })).toBeNull()
  })

  test('a commit has the name and the address of the person, also in a checkout that has another name in its settings', async () => {
    expect(await session('s1', person(OLIVIA))).toEqual([{ as: 'person', provider: 'github', host: 'github.com', login: 'olivia-dev', name: 'Olivia Müller' }])
    const folder = checkout()
    spawnSync('git', ['config', 'user.name', 'project_1_bot'], { cwd: folder })
    spawnSync('git', ['config', 'user.email', 'project_1_bot@noreply.gitlab.test'], { cwd: folder })
    expect((await commit('s1', folder)).commit).toBe('Olivia Müller <41+olivia-dev@users.noreply.github.com>\nFix the total')
    // an amend of a commit keeps the person, and a commit without the hooks has their name too
    expect((await run('s1', folder, 'git', 'commit', '--amend', '--no-verify', '--allow-empty', '--reset-author', '-qm', 'x', '--quiet')).code).toBe(0)
    expect((await run('s1', folder, 'git', 'log', '-1', '--format=%ae')).out).toBe('41+olivia-dev@users.noreply.github.com')
  })

  test('a push goes to the platform with an access for it, however the remote names the repository; fetching stays with a token that reads', async () => {
    await session('s1', person(OLIVIA))
    for (const origin of ['https://github.com/acme/shop.git', 'https://github.com/acme/shop', 'git@github.com:acme/shop.git', 'ssh://git@github.com/acme/shop.git']) {
      const folder = checkout('shop', origin)
      expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe(`${PUSH_BASE}/${SHOP}.git`)
      expect((await run('s1', folder, 'git', 'remote', 'get-url', 'origin')).out).toBe(origin)
    }
    // the names of others begin the same way: one that is connected too, and one that is not
    const other = (name: string) => run('s1', checkout(name, `https://github.com/acme/${name}.git`), 'git', 'remote', 'get-url', '--push', 'origin')
    expect((await other('shop-web')).out).toBe(`${PUSH_BASE}/${SHOP_WEB}.git`)
    expect((await credential('s1', (await other('shop-api')).out)).err).toContain('not connected')
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(READ)
    expect((await credential('s1', 'https://github.com/acme/other.git')).password).toBeUndefined()
    expect((await credential('s1', `${PUSH_BASE}/0193a000-0000-7000-8000-0000000000ff.git`)).err).toContain('not connected')
  })

  test('no file of a session holds an access', async () => {
    await session('s1', person(OLIVIA))
    await credential('s1', `${PUSH_BASE}/${SHOP}.git`)
    await credential('s1', 'https://github.com/acme/shop.git')
    const found = spawnSync('grep', ['-rlE', `${FULL}|${READ}|${TALK}|${PUSH_TOKEN}|${READ_TOKEN}`, dir], { encoding: 'utf8' }).stdout
    expect(found).toBe('')
    expect(JSON.stringify(git.commandEnv('s1', {}))).not.toContain('ghs_')
    const folder = join(dir, 'git', sessionGitName('s1'))
    expect(statSync(folder).mode & 0o077).toBe(0)
    expect(sessionGitPlace('s1')).toEqual({ folder, sharedSocket: join(dir, 'shared.sock') })
  })

  test('each session acts for its own person at the same time', async () => {
    accounts.set(EDDIE, { person: { login: 'eddie', name: 'Eddie', email: 'eddie@acme.test' }, needs: null })
    await Promise.all([session('s1', person(OLIVIA)), session('s2', person(EDDIE))])
    const [a, b] = [checkout(), checkout()]
    const [one, two] = await Promise.all([commit('s1', a), commit('s2', b)])
    expect(one.commit).toStartWith('Olivia Müller <')
    expect(two.commit).toStartWith('Eddie <')
  })

  describe('somebody without an account, where one is required', () => {
    test('nothing is committed or pushed; the person is asked once, and it goes on when the account is there', async () => {
      const at = await session('s1', person(EDDIE))
      expect(at).toEqual([{ as: 'nobody', why: 'not_linked', provider: 'github', host: 'github.com' }])
      expect(personGitNote(at)).toContain('it is refused, and the person sees a card')
      const folder = checkout()
      const refused = await commit('s1', folder)
      expect(refused.code).not.toBe(0)
      expect(refused.err).toContain('Link your GitHub account (Account, Git accounts)')
      expect((await run('s1', folder, 'git', 'commit', '--no-verify', '-q', '--allow-empty', '-m', 'x')).code).not.toBe(0)
      expect((await run('s1', folder, 'git', 'push', 'origin', 'HEAD')).code).not.toBe(0)
      expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).err).toContain('Link your GitHub account')
      const ask: AccountAsk = { sessionId: 's1', personId: EDDIE, provider: 'github', host: 'github.com', needs: 'not_linked', page: PAGE }
      expect(asks).toEqual([['needed', ask]])

      accounts.set(EDDIE, { person: { login: 'eddie', name: 'Eddie', email: 'eddie@acme.test' }, needs: null })
      for (let i = 0; asks.length < 2 && i < 200; i++) await Bun.sleep(20)
      expect(asks.at(-1)).toEqual(['there', ask])
      expect((await commit('s1', folder)).commit).toStartWith('Eddie <eddie@acme.test>')
    })

    test('an account that ended: commits keep the name, and nothing goes out, also not as the bot', async () => {
      choice = { identity: 'person', required: false }
      accounts.set(OLIVIA, { ...LINKED, needs: 'ended' as never })
      expect(await session('s1', person(OLIVIA))).toEqual([{ as: 'nobody', why: 'ended', provider: 'github', host: 'github.com' }])
      expect((await commit('s1', checkout())).commit).toStartWith('Olivia Müller <')
      const { password, err } = await credential('s1', `${PUSH_BASE}/${SHOP}.git`)
      expect(password).toBeUndefined()
      expect(err).toContain('Link your GitHub account again')
      expect(asks.map(([state, ask]) => [state, ask.needs])).toEqual([['needed', 'ended']])
    })
  })

  test('an account that is unlinked while the session works: the platform refuses the next push, and it is asked for', async () => {
    await session('s1', person(OLIVIA))
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    pushRefusal = accountNeeded()
    accounts.delete(OLIVIA)
    const { password, err } = await credential('s1', `${PUSH_BASE}/${SHOP}.git`)
    expect(password).toBeUndefined()
    expect(err).toContain('Link your GitHub account again (Account, Git accounts).')
    expect(asks.map(([state, ask]) => [state, ask.needs])).toEqual([['needed', 'not_linked']])
  })

  test('where it is not required, somebody without an account has the bot, as before', async () => {
    choice = { identity: 'person', required: false }
    expect(await session('s1', person(EDDIE))).toEqual([{ as: 'bot', why: 'not_linked', provider: 'github', host: 'github.com' }])
    const folder = checkout()
    expect((await commit('s1', folder)).commit).toBe('nexgile[bot] <bot@users.noreply.github.com>\nFix the total')
    expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe('https://github.com/acme/shop.git')
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(FULL)
    expect(asks).toEqual([])
  })

  test('a schedule, an event or a service: nobody asked, so it is the bot, also where a name is required', async () => {
    expect(await session('s1', NOBODY)).toEqual([{ as: 'bot', why: 'no_person', provider: 'github', host: 'github.com' }])
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(FULL)
    for (const start of NO_PERSON_STARTS) {
      expect(await session('s1', { kind: 'nobody', start })).toEqual([{ as: 'bot', why: start, provider: 'github', host: 'github.com' }])
      expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(FULL)
    }
    expect(asks).toEqual([])
  })

  test('knows whose name a pull request has, for its card', async () => {
    const pull = { title: 'Fix the total', body: '', head: 'fix/total', base: 'main', draft: false }
    const URL_7 = 'https://github.com/acme/shop/pull/7'
    await session('s1', person(OLIVIA))
    await git.openPull({ sessionId: 's1' }, 'https://github.com/acme/shop.git', pull)
    expect(git.openedAs({ sessionId: 's1' }, { url: URL_7, head: 'fix/total' })).toEqual({ as: 'person', name: 'Olivia Müller' })
    // one that somebody opened at GitHub, or that a bot did while Olivia worked: nothing is made up
    expect(git.openedAs({ sessionId: 's1' }, { url: 'https://github.com/acme/shop/pull/8', head: 'fix/total' })).toBeNull()
    expect(git.openedAs({ sessionId: 's1' }, { url: 'https://github.com/acme/shop/pull/8', head: 'fix/total', isBots: true })).toBeNull()

    // `gh` opens our bot's, and GitHub says that it was a bot
    await session('nightly', { kind: 'nobody', start: 'schedule' })
    const nightly = { url: 'https://github.com/acme/shop/pull/9', head: 'raise-versions' }
    expect([git.openedAs({ sessionId: 'nightly' }, nightly), git.openedAs({ sessionId: 'nightly' }, { ...nightly, isBots: true })]).toEqual([null, { as: 'bot', why: 'schedule' }])
    clock += GRACE_MS * 2
    git.turnEnded('nightly')
    expect(git.openedAs({ sessionId: 'nightly' }, { ...nightly, isBots: true })).toEqual({ as: 'bot', why: 'schedule' })

    // the runner opens it at the other Git servers and behind Create PR, also for our bot
    more = [{ provider: 'gitlab', host: 'gitlab.com', baseUrl: 'https://gitlab.com', readsHere: true, repositories: [{ id: SHOP_WEB, fullName: 'acme/web', cloneUrl: 'https://gitlab.com/acme/web.git' }], person: null, needs: null }]
    choice = { identity: 'person', required: false }
    clock += 60_000
    expect(await git.openPull({ personId: EDDIE }, 'https://github.com/acme/shop.git', pull)).toBeNull()
    expect(git.openedAs({ personId: EDDIE }, { url: nightly.url, head: 'fix/total' })).toEqual({ as: 'bot', why: 'not_linked' })
    await session('nightly', { kind: 'nobody', start: 'event' })
    expect(await git.openPull({ sessionId: 'nightly' }, 'https://gitlab.com/acme/web.git', pull)).toBeNull()
    expect(git.openedAs({ sessionId: 'nightly' }, { url: 'https://gitlab.com/acme/web/-/merge_requests/3', head: 'fix/total' })).toEqual({ as: 'bot', why: 'event' })

    // the bot with somebody beside it, and with nobody
    choice = { identity: 'bot_with_person', required: false }
    clock += 60_000
    await session('s1', person(OLIVIA))
    expect(git.openedAs({ sessionId: 's1' }, { url: nightly.url, head: 'x', isBots: true })).toEqual({ as: 'bot', beside: 'Olivia Müller' })
    await session('s2', person(EDDIE))
    expect(git.openedAs({ sessionId: 's2' }, { url: nightly.url, head: 'x', isBots: true })).toBeNull()

    // our bot, or the switch off: no card says anything
    isOn = false
    expect(git.openedAs({ sessionId: 's1' }, { url: URL_7, head: 'fix/total' })).toBeNull()
  })

  test('two people in one turn: from the second one on it is nobody\'s', async () => {
    let who = person(OLIVIA)
    await session('s1', () => who)
    who = { kind: 'several' }
    git.turnChanged('s1')
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).err).toContain('More than one person')
    await Bun.sleep(50)
    const refused = await commit('s1', checkout())
    expect(refused.err).toContain('More than one person')
    expect(asks).toEqual([])
  })

  test('our bot with the person beside it: one line in the message, a merge and an amend too', async () => {
    choice = { identity: 'bot_with_person', required: false }
    expect(await session('s1', person(OLIVIA))).toEqual([{ as: 'bot', why: null, beside: 'Olivia Müller', provider: 'github', host: 'github.com' }])
    const folder = checkout()
    const line = 'Co-authored-by: Olivia Müller <41+olivia-dev@users.noreply.github.com>'
    const first = await commit('s1', folder)
    expect(first.commit).toBe(`nexgile[bot] <bot@users.noreply.github.com>\nFix the total\n\n${line}`)
    await run('s1', folder, 'git', 'commit', '-q', '--amend', '--allow-empty', '--no-edit')
    expect((await run('s1', folder, 'git', 'log', '-1', '--format=%B')).out.split('\n').filter((l) => l === line)).toHaveLength(1)
    // the bot's own way out
    expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe('https://github.com/acme/shop.git')
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(FULL)
    // a schedule has nobody to name
    await session('s2', NOBODY)
    expect((await commit('s2', checkout())).commit).toBe('nexgile[bot] <bot@users.noreply.github.com>\nFix the total')
  })

  test('the hooks of the repository still run, and can refuse', async () => {
    choice = { identity: 'bot_with_person', required: false }
    await session('s1', person(OLIVIA))
    const folder = checkout()
    writeFileSync(join(folder, '.git/hooks/pre-commit'), '#!/bin/sh\necho "no today" >&2\nexit 1\n', { mode: 0o755 })
    expect((await commit('s1', folder)).err).toContain('no today')
  })

  test('after the turn it works on for a moment, then for nobody', async () => {
    await session('s1', person(OLIVIA))
    git.turnEnded('s1')
    clock += GRACE_MS - 1_000
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    clock += 2_000
    const { password, err } = await credential('s1', `${PUSH_BASE}/${SHOP}.git`)
    expect(password).toBeUndefined()
    expect(err).toContain('Nobody works in this session now')
    expect(asks).toEqual([])
  })

  test('commands of no session, and of one that did not work yet, push nothing where a name is required', async () => {
    await session('s1', person(OLIVIA))
    expect(firsts).toBe(1)
    const others = sessionGitPlace('never seen')!
    expect(others.folder).not.toBe(sessionGitPlace('s1')!.folder)
    const env = { ...envOf('s1'), ...sessionGitEnv(others.folder) }
    const ask = async (address: string) => {
      const child = Bun.spawn(['git', 'credential', 'fill'], { cwd: dir, env, stdin: new Blob([`url=${address}\n\n`]), stdout: 'pipe', stderr: 'pipe' })
      return (await new Response(child.stdout).text())
    }
    expect(await ask('https://github.com/acme/shop.git')).toContain(READ)
    expect(await ask(`${PUSH_BASE}/${SHOP}.git`)).not.toContain('password=')
  })

  test('the platform does not answer: what was known holds, and nothing goes out in anybody\'s name', async () => {
    await session('s1', person(OLIVIA))
    away = true
    clock += 60_000
    expect(await session('s1', person(OLIVIA))).toMatchObject([{ as: 'person', login: 'olivia-dev' }])
    const { password, err } = await credential('s1', `${PUSH_BASE}/${SHOP}.git`)
    expect(password).toBeUndefined()
    expect(err).toContain('Try again in a minute')
    // the bot does not step in
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(READ)
  })

  test('the organisation goes back to our bot: a session that has a folder is as before, too', async () => {
    await session('s1', person(OLIVIA))
    const env = git.commandEnv('s1', {})
    choice = { identity: 'bot', required: false }
    clock += 60_000
    expect(await session('s1', person(OLIVIA))).toEqual([])
    expect(git.commandEnv('s1', {})).toEqual(env)
    const folder = checkout()
    expect((await commit('s1', folder)).commit).toStartWith('nexgile[bot] <')
    expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe('https://github.com/acme/shop.git')
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(FULL)
  })

  test('a shell is of the person who opened it, whoever the session works for, until somebody else types', async () => {
    accounts.set(EDDIE, { person: { login: 'eddie', name: 'Eddie', email: 'eddie@acme.test' }, needs: null })
    await session('s1', person(OLIVIA))
    await git.shellOpened('s1', EDDIE)
    const shell = 'shell of s1'
    expect((await commit(shell, checkout())).commit).toStartWith('Eddie <')
    git.shellTyped('s1', EDDIE)
    expect((await credential(shell, `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    git.shellTyped('s1', OLIVIA)
    expect((await credential(shell, `${PUSH_BASE}/${SHOP}.git`)).err).toContain('More than one person')
    // the session itself still works for Olivia
    expect((await commit('s1', checkout())).commit).toStartWith('Olivia Müller <')
  })

  test('the buttons of the app are in the name of who pressed them', async () => {
    const env = await git.handsOf(OLIVIA)
    const folder = checkout()
    const child = Bun.spawn(['git', 'commit', '-q', '--allow-empty', '-m', 'By hand'], { cwd: folder, env: { ...process.env, ...envOf('none'), ...env }, stdout: 'pipe', stderr: 'pipe' })
    expect([await new Response(child.stderr).text(), await child.exited]).toEqual(['', 0])
    expect(spawnSync('git', ['log', '-1', '--format=%an'], { cwd: folder, encoding: 'utf8' }).stdout.trim()).toBe('Olivia Müller')
    const pull = { title: 'Fix the total', body: 'why', head: 'fix/total', base: 'main', draft: false }
    expect(await git.openPull({ personId: OLIVIA }, 'git@github.com:Acme/Shop.git', pull)).toMatchObject({ number: 7, author: 'olivia-dev' })
    expect(pulls).toEqual([{ ...pull, userId: OLIVIA, repositoryId: SHOP }])
    await expect(git.openPull({ personId: EDDIE }, 'https://github.com/acme/shop', pull)).rejects.toThrow('Link your GitHub account')
    await expect(git.openPull({ personId: OLIVIA }, 'https://github.com/acme/shop', { ...pull, head: 'somebody:fix' })).rejects.toThrow('not in a fork')
    // a session waits for an account, a button says it
    expect(asks).toEqual([])
  })

  test('a deleted session leaves nothing', async () => {
    await session('s1', person(OLIVIA))
    await git.shellOpened('s1', OLIVIA)
    const folders = [sessionGitName('s1'), sessionGitName('shell of s1')].map((name) => join(dir, 'git', name))
    expect(folders.every((folder) => existsSync(folder))).toBe(true)
    git.forget('s1')
    for (let i = 0; folders.some((folder) => existsSync(folder)) && i < 100; i++) await Bun.sleep(10)
    expect(folders.filter((folder) => existsSync(folder))).toEqual([])
  })

  test('the settings of gh lead to the socket of the session', async () => {
    await session('s1', person(OLIVIA))
    const folder = join(dir, 'git', sessionGitName('s1'))
    expect(readFileSync(join(folder, 'gh/config.yml'), 'utf8')).toContain(`http_unix_socket: ${folder}/github.sock`)
    expect(await fetch('http://api.github.com/repos/acme/shop/pulls', { unix: join(folder, 'github.sock'), method: 'POST', body: JSON.stringify({ title: 'T', head: 'acme:fix', base: 'main' }) }).then((r) => r.json())).toMatchObject({ number: 7, html_url: 'https://github.com/acme/shop/pull/7' })
    expect(pulls).toEqual([{ title: 'T', body: '', head: 'fix', base: 'main', draft: false, userId: OLIVIA, repositoryId: SHOP }])
  })

  describe('at other Git servers', () => {
    const [ORDERS, TOOLS, BOOKS, STORE] = ['b1', 'b2', 'b3', 'b4'].map((end) => `0193a000-0000-7000-8000-0000000000${end}`) as [string, string, string, string]
    const NEEDED = { person: null, needs: 'not_linked' as const }
    const gitLab = (of: Pick<RunnerPersonGit['servers'][number], 'person' | 'needs'> = { person: { login: 'olivia.m', name: 'Olivia Müller', email: 'olivia@contoso.test' }, needs: null }): RunnerPersonGit['servers'][number] => ({
      provider: 'gitlab', host: 'git.contoso.test', baseUrl: 'https://git.contoso.test/gitlab', readsHere: true, repositories: [{ id: ORDERS, fullName: 'shop/web/orders', cloneUrl: 'https://git.contoso.test/gitlab/shop/web/orders.git' }], ...of,
    })
    const azure = (organisation: string, id: string, of: Pick<RunnerPersonGit['servers'][number], 'person' | 'needs'>): RunnerPersonGit['servers'][number] => ({
      provider: 'azure_devops', host: 'dev.azure.com', baseUrl: `https://dev.azure.com/${organisation}`, readsHere: true, repositories: [{ id, fullName: `${organisation}/Fabrikam Fiber/Web & Shop`, cloneUrl: `https://dev.azure.com/${organisation}/Fabrikam%20Fiber/_git/Web%20%26%20Shop` }], ...of,
    })
    const urls = async (id: string, folder: string) => [(await run(id, folder, 'git', 'remote', 'get-url', 'origin')).out, (await run(id, folder, 'git', 'remote', 'get-url', '--push', 'origin')).out]

    test('a repository is fetched from the platform too, since its server has no access that only reads', async () => {
      more = [gitLab()]
      expect(await session('s1', person(OLIVIA))).toMatchObject([{ host: 'github.com' }, { as: 'person', provider: 'gitlab', host: 'git.contoso.test/gitlab', login: 'olivia.m' }])
      for (const origin of ['https://git.contoso.test/gitlab/shop/web/orders.git', 'https://git.contoso.test/gitlab/shop/web/orders', 'git@git.contoso.test:shop/web/orders.git']) {
        expect(await urls('s1', checkout('orders', origin))).toEqual([`${PUSH_BASE}/read/${ORDERS}.git`, `${PUSH_BASE}/${ORDERS}.git`])
      }
      expect((await credential('s1', `${PUSH_BASE}/read/${ORDERS}.git`)).password).toBe(`${READ_TOKEN}-${ORDERS}`)
      expect((await credential('s1', `${PUSH_BASE}/${ORDERS}.git`)).password).toBe(PUSH_TOKEN)
      // the access of the connection could push as our bot: no address of the server gets it, and the words say which one works
      for (const address of ['https://git.contoso.test/gitlab/shop/web/orders.git', 'https://git.contoso.test/gitlab/Shop/Web/orders.git']) {
        const { password, err } = await credential('s1', address)
        expect([password, err]).toEqual([undefined, expect.stringContaining('In this session the repository is at https://git.contoso.test/gitlab/shop/web/orders.git')])
      }
      expect((await credential('s1', 'https://git.contoso.test/gitlab/shop/web/other.git')).err).toContain('not connected')
      // another server at the same host is none of these
      expect((await credential('s1', 'https://git.contoso.test/generic/tools.git')).password).toBe(HOST_TOKEN)
    })

    test('one access serves many fetches until it ends soon', async () => {
      more = [gitLab()]
      await session('s1', person(OLIVIA))
      const reads = () => asked.filter((route) => route === 'person-git/read').length
      const address = `${PUSH_BASE}/read/${ORDERS}.git`
      await Promise.all([credential('s1', address), credential('s1', address), credential('s1', address)])
      expect(reads()).toBe(1)
      clock += 9.5 * 60_000
      expect((await credential('s1', address)).password).toBe(`${READ_TOKEN}-${ORDERS}`)
      expect(reads()).toBe(2)
    })

    test('two organisations at one host are two servers: each has its own name, account and card', async () => {
      const linked = { person: { login: 'olivia@contoso.test', name: 'Olivia Müller', email: 'olivia@contoso.test' }, needs: null }
      more = [azure('contoso', TOOLS, linked), azure('fabrikam', BOOKS, { ...linked, person: { ...linked.person, email: 'olivia@fabrikam.test' }, needs: 'ended' })]
      expect((await session('s1', person(OLIVIA))).slice(1)).toEqual([
        { as: 'person', provider: 'azure_devops', host: 'dev.azure.com/contoso', login: 'olivia@contoso.test', name: 'Olivia Müller' },
        { as: 'nobody', why: 'ended', provider: 'azure_devops', host: 'dev.azure.com/fabrikam' },
      ])
      const [contoso, fabrikam] = ['contoso', 'fabrikam'].map((org) => checkout(org, `https://${org}@dev.azure.com/${org}/Fabrikam%20Fiber/_git/Web%20%26%20Shop`)) as [string, string]
      expect(await urls('s1', contoso)).toEqual([`${PUSH_BASE}/read/${TOOLS}.git`, `${PUSH_BASE}/${TOOLS}.git`])
      expect(await urls('s1', fabrikam)).toEqual([`${PUSH_BASE}/read/${BOOKS}.git`, `${PUSH_BASE}/${BOOKS}.git`])
      expect((await commit('s1', contoso)).commit).toStartWith('Olivia Müller <olivia@contoso.test>')
      expect((await commit('s1', fabrikam)).commit).toStartWith('Olivia Müller <olivia@fabrikam.test>')
      expect((await credential('s1', `${PUSH_BASE}/${TOOLS}.git`)).password).toBe(PUSH_TOKEN)
      expect((await credential('s1', `${PUSH_BASE}/${BOOKS}.git`)).err).toContain('Link your Azure DevOps account again')
      expect(asks.map(([state, ask]) => [state, ask.host])).toEqual([['needed', 'dev.azure.com/fabrikam']])
      // what is read goes on, whatever waits
      expect((await credential('s1', `${PUSH_BASE}/read/${BOOKS}.git`)).password).toBe(`${READ_TOKEN}-${BOOKS}`)
      const pull = { title: 'T', body: '', head: 'fix', base: 'main', draft: false }
      await git.openPull({ sessionId: 's1' }, 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20%26%20Shop', pull)
      expect(pulls.map((one) => one.repositoryId)).toEqual([TOOLS])
      await expect(git.openPull({ sessionId: 's1' }, 'https://dev.azure.com/fabrikam/Fabrikam%20Fiber/_git/Web%20%26%20Shop', pull)).rejects.toThrow('Link your Azure DevOps account again')
    })

    test('the person at one server and our bot at another: each checkout has the right name and the right way', async () => {
      choice = { identity: 'person', required: false }
      more = [gitLab(NEEDED)]
      expect((await session('s1', person(OLIVIA))).map((at) => at.as)).toEqual(['person', 'bot'])
      const folder = checkout('orders', 'https://git.contoso.test/gitlab/shop/web/orders.git')
      spawnSync('git', ['config', 'user.name', 'project_70_bot'], { cwd: folder })
      spawnSync('git', ['config', 'user.email', 'project_70_bot@noreply.git.contoso.test'], { cwd: folder })
      expect((await commit('s1', folder)).commit).toBe('project_70_bot <project_70_bot@noreply.git.contoso.test>\nFix the total')
      expect(await urls('s1', folder)).toEqual(['https://git.contoso.test/gitlab/shop/web/orders.git', 'https://git.contoso.test/gitlab/shop/web/orders.git'])
      expect((await credential('s1', 'https://git.contoso.test/gitlab/shop/web/orders.git')).password).toBe(HOST_TOKEN)
      expect((await commit('s1', checkout())).commit).toStartWith('Olivia Müller <41+olivia-dev@users.noreply.github.com>')
      // a fetch that began in the turn before ends well
      expect((await credential('s1', `${PUSH_BASE}/read/${ORDERS}.git`)).password).toBe(`${READ_TOKEN}-${ORDERS}`)
    })

    test('a server behind a relay stays as it was for our bot, and nothing goes out where a name is required', async () => {
      const relayed = { provider: 'gitlab' as const, host: 'platform.test', baseUrl: `https://platform.test/api/v1/git-relay/${STORE}`, readsHere: false, repositories: [{ id: STORE, fullName: 'inner/tools', cloneUrl: `https://platform.test/api/v1/git-relay/${STORE}/inner/tools.git` }], person: null, needs: 'no_sign_in' as const }
      more = [relayed]
      expect((await session('s1', person(OLIVIA)))[1]).toMatchObject({ as: 'nobody', why: 'no_sign_in' })
      const folder = checkout('tools', relayed.repositories[0]!.cloneUrl)
      expect(await urls('s1', folder)).toEqual([relayed.repositories[0]!.cloneUrl, `${PUSH_BASE}/${STORE}.git`])
      expect((await credential('s1', `${PUSH_BASE}/${STORE}.git`)).err).toContain('nobody can link an account at this GitLab yet')
      expect((await commit('s1', folder)).err).toContain('nobody can link an account at this GitLab yet')
      await expect(git.openPull({ sessionId: 's1' }, relayed.repositories[0]!.cloneUrl, { title: 'T', body: '', head: 'fix', base: 'main', draft: false })).rejects.toThrow('nobody can link an account')
      choice = { identity: 'person', required: false }
      clock += 60_000
      expect((await session('s1', person(OLIVIA)))[1]).toMatchObject({ as: 'bot', why: 'no_sign_in' })
      expect(await urls('s1', folder)).toEqual([relayed.repositories[0]!.cloneUrl, relayed.repositories[0]!.cloneUrl])
    })

    test('a platform from before this names hosts only: pushes are refused there, and nothing else changes', async () => {
      more = [{ provider: 'gitlab', host: 'gitlab.com', repositories: [{ id: ORDERS, fullName: 'shop/orders' }], person: null, needs: 'no_sign_in' }]
      expect((await session('s1', person(OLIVIA)))[1]).toEqual({ as: 'nobody', why: 'no_sign_in', provider: 'gitlab', host: 'gitlab.com' })
      const folder = checkout('orders', 'https://gitlab.com/shop/orders.git')
      expect(await urls('s1', folder)).toEqual(['https://gitlab.com/shop/orders.git', `${PUSH_BASE}/${ORDERS}.git`])
      expect((await credential('s1', 'https://gitlab.com/shop/orders.git')).password).toBe(HOST_TOKEN)
    })
  })
})
