/**
 * PRQ-6, the runner's side: whose name a session's commits, pushes and pull requests get. Real sockets, the real credential
 * helper and real Git; only the platform's answers are made up here.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BOT_PUSH_PEOPLE_MAX, RUNNER_EVENT_DATA_MAX_BYTES, RunnerEvent, runnerEventDataBytes, SessionCommittedData, type RunnerPersonGit, type RunnerPersonPullRequest } from '@nexgile/platform-client/internal'
import { chatHooks, setPersonInHooks } from '@nexgile/server-core/threads/worktrees'
import { NO_PERSON_STARTS, personGitNote, type AccountAsk, type GitTurnPerson, type PersonGitSession } from '@nexgile/shared/git/person-git'
import { SESSION_GIT_ENV, sessionGitEnv, sessionGitName, sessionGitPlace } from '@nexgile/shared/sandbox'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { credentialHelperValue } from '../../github/gitconfig.ts'
import { readGitHubHost } from '../../github/host.ts'
import type { GitHubTokenBroker } from '../../github/token-broker.ts'
import { setLogWriters } from '../../log.ts'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { COMMITS_FILE, WAITS_MS } from '../commits.ts'
import { CHOICE_FILE, createPersonGitConnection } from '../connection.ts'
import { createPersonGit, GRACE_MS, type PersonGitOptions, type PersonGitSessions } from '../index.ts'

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
const BOT_TOKEN = 'made-up-access-for-one-push-of-our-bot-0123456789'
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
  /** A GitHub of this test's own, in place of github.com. */
  let gitHubBase: string | undefined
  let isOn: boolean
  let pushLookMs: number | undefined
  let away: boolean
  let choice: Pick<RunnerPersonGit, 'identity' | 'required'>
  /** What the platform knows of each person at github.com. */
  let accounts: Map<string, Pick<RunnerPersonGit['servers'][number], 'person' | 'needs'>>
  /** Git servers beside it, with what is known of whoever works. */
  let more: RunnerPersonGit['servers']
  let pushRefusal: PlatformApiError | null
  let pulls: RunnerPersonPullRequest[]
  let takesByChat: boolean
  let asked: string[]
  let firsts: number
  let git: PersonGitSessions
  let asks: Array<[string, AccountAsk]>
  let told: RunnerEventEntry[]
  let mayMerge: PersonGitOptions['mergeRefusal']
  /** CTL-5: GitHub is asked before our bot pushes; for whom it was, and what it says. */
  let checks: boolean
  let bots: Array<{ for: string[]; repositoryId: string }>
  let botRefusal: PlatformApiError | null
  let writers: PersonGitOptions['writersFor']
  /** Where the sessions work, and what their chats are called. */
  let places: Record<string, ReturnType<PersonGitSession['place']>>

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
      if (route === 'person-git/bot') {
        bots.push(body as (typeof bots)[number])
        if (botRefusal) throw botRefusal
        return schema!.parse({ username: 'nexgile-person', token: BOT_TOKEN, expiresAt: new Date(Date.now() + 600_000).toISOString() })
      }
      const { userId } = body as { userId: string | null }
      const account = userId ? accounts.get(userId) ?? { person: null, needs: 'not_linked' as const } : { person: null, needs: null }
      return schema!.parse({ ...choice, ...(takesByChat && { takesByChat }), isHere: userId !== null, pushBase: PUSH_BASE, accountsPage: PAGE, servers: choice.identity === 'bot' && !checks ? [] : [{ provider: 'github', host: 'github.com', repositories: [{ id: SHOP, fullName: 'acme/shop' }, { id: SHOP_WEB, fullName: 'acme/shop-web' }], ...account, ...(checks && { checksPushes: true }) }, ...more.map((server) => (userId ? server : { ...server, person: null, needs: null }))] })
    },
  }
  const broker = (token: string) => ({ get: async () => ({ token, expiresAt: Date.now() + 3_600_000, repositories: ['acme/shop'], installations: [{ token, repositories: ['acme/shop'] }], botLogin: 'nexgile[bot]', commitIdentity: { name: 'nexgile[bot]', email: 'bot@users.noreply.github.com' } }), allows: (name: string) => name.toLowerCase() === 'acme/shop', refused: () => false }) as unknown as GitHubTokenBroker

  const start = () => {
    git = createPersonGit({
      connection: createPersonGitConnection({ api: platform, pullApi: platform, token: () => 'nrs_x', now: () => clock, configDir: join(dir, 'config') }),
      isOn: () => isOn,
      // signed-commits.test.ts
      signing: { connection: { of: async () => { throw new Error('nobody asks who signs') }, forget: () => undefined, sign: async () => '' }, isOn: () => false, program: 'none' },
      onFirst: async () => { firsts++ },
      root: join(dir, 'git'),
      homeDir: home,
      helper: credentialHelperValue(HELPERS),
      host: { ...readGitHubHost(() => undefined, 'production', []).github, ...(gitHubBase && { apiBase: gitHubBase }) },
      allowHttp: false,
      hostTokens: { forGit: async (_protocol: string, host: string) => (host === 'platform.test' ? { kind: 'not_connected' as const, reason: 'host', repository: null } : { kind: 'ok' as const, repository: null, entry: { username: 'oauth2', token: HOST_TOKEN } }) } as never,
      brokers: { full: broker(FULL), read: broker(READ), talk: broker(TALK) },
      hooksDir: () => chatHooks(join(dir, 'hooks')),
      configDir: join(dir, 'config'),
      emit: (events) => { told.push(...events) },
      now: () => clock,
      lookMs: 20,
      pushLookMs,
      mergeRefusal: async (id, who) => mayMerge?.(id, who),
      writersFor: (id, who) => writers(id, who),
    })
    asks = []
    git.onAsk((ask, state) => asks.push([state, ask]))
  }

  const restart = async (meanwhile = (): void => undefined) => {
    git.stop()
    // the one before lets go of its folders
    for (let i = 0; readdirSync(join(dir, 'git')).length > 0 && i < 100; i++) await Bun.sleep(10)
    meanwhile()
    start()
    await git.follow()
  }

  /** What a command of the session finds. */
  const envOf = (id: string): Record<string, string> => ({
    PATH: `${HELPERS}:${resolve(process.execPath, '..')}:${process.env.PATH}`,
    HOME: home,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    GIT_COMMITTER_DATE: `@${Math.floor(clock / 1000)} +0000`,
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
  const session = (id: string, who: GitTurnPerson | (() => GitTurnPerson), hasHooks = false) => git.turnBegins({ id, hasHooks, person: typeof who === 'function' ? who : () => who, place: () => places[id] ?? { folders: [], chat: { id } } })

  beforeAll(() => {
    dir = mkdtempSync('/tmp/pg-')
    home = join(dir, 'home')
    mkdirSync(home)
    mkdirSync(join(dir, 'config'))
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
    pushLookMs = undefined
    away = false
    choice = { identity: 'person', required: true }
    accounts = new Map([[OLIVIA, LINKED]])
    more = []
    pushRefusal = null
    pulls = []
    takesByChat = true
    asked = []
    firsts = 0
    told = []
    mayMerge = undefined
    checks = false
    bots = []
    botRefusal = null
    writers = (_id, who) => (who !== 'idle' && who.kind === 'person' ? [who.id] : null)
    places = {}
    for (const file of [COMMITS_FILE, CHOICE_FILE]) rmSync(join(dir, 'config', file), { force: true })
    start()
  })
  afterEach(() => {
    git.stop()
    restoreLog()
    expect(lines.filter((line) => [FULL, READ, TALK, PUSH_TOKEN, BOT_TOKEN, READ_TOKEN, HOST_TOKEN].some((secret) => line.includes(secret)))).toEqual([])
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

  test('the Git server refuses a push that the platform had let go: the thread asks while its turn still runs, or when it ends', async () => {
    const until = async (count: number) => { for (let i = 0; asks.length < count && i < 100; i++) await Bun.sleep(10) }
    pushLookMs = 20
    await restart()
    await session('s1', person(OLIVIA))
    expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBeDefined()
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    await Bun.sleep(60)
    expect(asks).toEqual([])
    // Git heard it from the platform, and nobody told the runner
    accounts.set(OLIVIA, { ...LINKED, needs: 'sso' })
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    await until(1)
    expect(asks.map(([state, ask]) => [state, ask.sessionId, ask.needs])).toEqual([['needed', 's1', 'sso']])
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).err).toContain('sign in through its own provider')
    accounts.set(OLIVIA, LINKED)
    await until(2)
    expect(asks.map(([state]) => state)).toEqual(['needed', 'there'])

    pushLookMs = undefined
    await restart()
    await session('s1', person(OLIVIA))
    expect((await credential('s1', `${PUSH_BASE}/${SHOP}.git`)).password).toBe(PUSH_TOKEN)
    accounts.set(OLIVIA, { ...LINKED, needs: 'ended' })
    git.turnEnded('s1')
    await until(1)
    expect(asks.map(([state, ask]) => [state, ask.needs])).toEqual([['needed', 'ended']])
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

  test('says that the agent of a chat opens a pull request, and never of a button; an older platform hears nothing of it', async () => {
    const pull = { title: 'Fix the total', body: '', head: 'fix/total', base: 'main', draft: false }
    await session('s1', person(OLIVIA))
    await git.openPull({ sessionId: 's1' }, 'https://github.com/acme/shop.git', pull)
    await git.openPull({ personId: OLIVIA }, 'https://github.com/acme/shop.git', pull)
    takesByChat = false
    clock += 3_600_000
    await session('s1', person(OLIVIA))
    await git.openPull({ sessionId: 's1' }, 'https://github.com/acme/shop.git', pull)
    const sent = { ...pull, userId: OLIVIA, repositoryId: SHOP }
    expect(pulls).toEqual([{ ...sent, isByChat: true }, sent, sent])
  })

  test('knows whose name a pull request has, for its card', async () => {
    const pull = { title: 'Fix the total', body: '', head: 'fix/total', base: 'main', draft: false }
    const URL_7 = 'https://github.com/acme/shop/pull/7'
    await session('s1', person(OLIVIA))
    await git.openPull({ sessionId: 's1' }, 'https://github.com/acme/shop.git', pull)
    expect(git.openedAs({ sessionId: 's1' }, { url: URL_7, head: 'fix/total' })).toEqual({ as: 'person', name: 'Olivia Müller' })
    expect(git.openedAs({ sessionId: 's1' }, { url: 'http://github.com:4112/acme/shop/pull/7/', head: 'fix/total' })).toEqual({ as: 'person', name: 'Olivia Müller' })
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
    // the answer may have been lost after the pull request was there
    await expect(git.openPull({ sessionId: 's1' }, 'https://github.com/acme/shop.git', { head: 'fix', base: 'main', title: 'T', body: 'B', draft: false })).rejects.toThrow('may be open already')
  })

  test('the platform says nothing yet about somebody, or nothing since a restart: nobody\'s where the name is required, never the bot\'s', async () => {
    accounts.set(EDDIE, { person: { login: 'eddie-dev', name: 'Eddie Editor', email: 'editor@acme.test' }, needs: null })
    await session('s1', person(OLIVIA))
    away = true
    expect(await session('s2', person(EDDIE))).toMatchObject([{ as: 'nobody', why: 'away' }])
    expect((await commit('s2', checkout())).commit).toBeNull()
    await restart()
    expect(await session('s1', person(OLIVIA))).toMatchObject([{ as: 'nobody', why: 'away' }])
    expect((await commit('s1', checkout())).commit).toBeNull()
    // what is kept over the restart names nobody
    const kept = await Bun.file(join(dir, 'config', CHOICE_FILE)).text()
    expect(JSON.parse(kept)).toMatchObject({ identity: 'person', required: true })
    expect(kept).not.toMatch(/olivia|eddie|acme\.test/i)
    // it is back, and is asked again after a moment
    away = false
    clock += 11_000
    expect(await session('s1', person(OLIVIA))).toMatchObject([{ as: 'person', login: 'olivia-dev' }])
    expect((await commit('s1', checkout())).commit).toStartWith('Olivia Müller <')
  })

  test('what is chosen in the first moments of a workspace holds in the first turn', async () => {
    choice = { identity: 'bot', required: false }
    await git.follow()
    choice = { identity: 'person', required: true }
    accounts.clear()
    clock += 5_000
    expect(await session('s1', person(OLIVIA))).toMatchObject([{ as: 'nobody', why: 'not_linked' }])
    expect((await commit('s1', checkout())).commit).toBeNull()
    // and the other way: what is not required any more holds for everybody with the first answer that says so
    choice = { identity: 'person', required: false }
    clock += 5_000
    accounts.set(EDDIE, { person: null, needs: 'not_linked' })
    expect(await session('s2', person(EDDIE))).toMatchObject([{ as: 'bot', why: 'not_linked' }])
    expect(await session('s1', person(OLIVIA))).toMatchObject([{ as: 'bot', why: 'not_linked' }])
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
    // goes to the socket of the session on this machine, never over a network
    // nosemgrep: react-insecure-request
    expect(await fetch('http://api.github.com/repos/acme/shop/pulls', { unix: join(folder, 'github.sock'), method: 'POST', body: JSON.stringify({ title: 'T', head: 'acme:fix', base: 'main' }) }).then((r) => r.json())).toMatchObject({ number: 7, html_url: 'https://github.com/acme/shop/pull/7' })
    expect(pulls).toEqual([{ title: 'T', body: '', head: 'fix', base: 'main', draft: false, isByChat: true, userId: OLIVIA, repositoryId: SHOP }])
  })

  test('a merge through the socket of gh asks first whether whoever works now may merge; nothing is sent then (CTL-3)', async () => {
    await session('s1', person(OLIVIA))
    const socket = join(dir, 'git', sessionGitName('s1'), 'github.sock')
    const askedFor: unknown[] = []
    mayMerge = async (id, who) => { askedFor.push([id, who]); return 'You may not merge here.' }
    // goes to the socket of the session on this machine, never over a network
    // nosemgrep: react-insecure-request
    const merge = () => fetch('http://api.github.com/repos/acme/shop/pulls/7/merge', { unix: socket, method: 'PUT', body: '{}' })
    const refused = await merge()
    expect(refused.ok).toBe(false)
    expect(await refused.text()).toContain('You may not merge here.')
    expect(askedFor).toEqual([['s1', person(OLIVIA)]])
  })

  describe('our bot, where people do only what they may at the Git host (CTL-5)', () => {
    const PUSH = `${PUSH_BASE}/${SHOP}.git`
    const merge = (id = 's1', address = 'http://api.github.com/repos/acme/shop/pulls/7/merge', init: RequestInit = { method: 'PUT', body: '{}' }) =>
      // goes to the socket of the session on this machine, never over a network
      // nosemgrep: react-insecure-request
      fetch(address, { ...init, unix: join(dir, 'git', sessionGitName(id), 'github.sock') })
    const refusedBy = (code: string, said: string) => new PlatformApiError('x', 409, code, 'x', said)
    beforeEach(() => {
      choice = { identity: 'bot', required: false }
      checks = true
    })

    test('commits stay our bot\'s, and a push goes through the platform for whose work it is; no access that could push is given away', async () => {
      expect(await session('s1', person(OLIVIA))).toEqual([{ as: 'bot', why: null, provider: 'github', host: 'github.com', hasAccount: true }])
      const folder = checkout()
      expect((await commit('s1', folder)).commit).toBe('nexgile[bot] <bot@users.noreply.github.com>\nFix the total')
      expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe(PUSH)
      expect(bots).toEqual([])
      expect((await credential('s1', PUSH)).password).toBe(BOT_TOKEN)
      expect(bots).toEqual([{ for: [OLIVIA], repositoryId: SHOP }])
      expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(READ)
      expect((await credential('s1', `${PUSH_BASE}/0193a000-0000-7000-8000-0000000000ff.git`)).err).toContain('not connected')
      expect(asked).not.toContain('person-git/push')
      const found = spawnSync('grep', ['-rlE', `${FULL}|${READ}|${TALK}|${BOT_TOKEN}`, dir], { encoding: 'utf8' }).stdout
      expect(found).toBe('')
    })

    test.each(['bot_with_person', 'person'] as const)('the same with the person\'s name on the commits (%s): what is pushed as them is theirs, and the rest is asked about', async (identity) => {
      choice = { identity, required: false }
      accounts.set(EDDIE, { person: null, needs: 'not_linked' })
      await Promise.all([session('s1', person(OLIVIA)), session('s2', person(EDDIE))])
      expect((await credential('s1', PUSH)).password).toBe(identity === 'person' ? PUSH_TOKEN : BOT_TOKEN)
      expect((await credential('s2', PUSH)).password).toBe(BOT_TOKEN)
      expect(bots.map((one) => one.for)).toEqual(identity === 'person' ? [[EDDIE]] : [[OLIVIA], [EDDIE]])
    })

    test('the work of several asks for each of them; what a schedule started, for the owner; and of nobody known nothing goes out', async () => {
      const several = { kind: 'several' } as GitTurnPerson
      writers = (id) => (id === 's1' ? [OLIVIA, EDDIE] : id === 's2' ? [] : null)
      await Promise.all([session('s1', several), session('s2', { kind: 'nobody', start: NO_PERSON_STARTS[0]! }), session('s3', NOBODY)])
      expect((await credential('s1', PUSH)).password).toBe(BOT_TOKEN)
      expect((await credential('s2', PUSH)).password).toBe(BOT_TOKEN)
      expect(bots.map((one) => one.for)).toEqual([[OLIVIA, EDDIE], []])
      const { password, err } = await credential('s3', PUSH)
      expect([password, err]).toEqual([undefined, expect.stringContaining('Nobody can say for whom this is pushed')])
      // more people than the platform takes are not cut off in silence
      writers = () => Array.from({ length: BOT_PUSH_PEOPLE_MAX + 1 }, () => OLIVIA)
      expect((await credential('s1', PUSH)).err).toContain('Nobody can say for whom this is pushed')
      expect(bots).toHaveLength(2)
    })

    test('a command of no session, and one long after the turn, push nothing', async () => {
      await session('s1', person(OLIVIA))
      const env = { ...envOf('s1'), ...sessionGitEnv(sessionGitPlace('never seen')!.folder) }
      const child = Bun.spawn(['git', 'credential', 'fill'], { cwd: dir, env, stdin: new Blob([`url=${PUSH}\n\n`]), stdout: 'pipe', stderr: 'pipe' })
      expect(await new Response(child.stdout).text()).not.toContain('password=')
      git.turnEnded('s1')
      expect((await credential('s1', PUSH)).password).toBe(BOT_TOKEN)
      clock += GRACE_MS + 1
      expect((await credential('s1', PUSH)).password).toBeUndefined()
      expect(bots).toHaveLength(1)
    })

    test('the words of the Git server\'s no reach the agent, and nothing is asked of anybody', async () => {
      await session('s1', person(OLIVIA))
      botRefusal = refusedBy('host_refused', 'GitHub lets Olivia Müller only read acme/shop. Nothing was pushed.')
      const { password, err } = await credential('s1', PUSH)
      expect([password, err]).toEqual([undefined, expect.stringContaining('GitHub lets Olivia Müller only read acme/shop')])
      botRefusal = new PlatformApiError('x', null, undefined, 'away')
      expect((await credential('s1', PUSH)).err).toContain('Try again in a minute')
      expect(asks).toEqual([])
    })

    test('whoever has no account linked is asked for it once, and hears when it is there', async () => {
      accounts.set(EDDIE, { person: null, needs: 'not_linked' })
      expect((await session('s1', person(EDDIE)))[0]).not.toHaveProperty('hasAccount')
      botRefusal = refusedBy('account_needed', 'Link your GitHub account (Account, Git accounts).')
      for (const _ of [1, 2]) expect((await credential('s1', PUSH)).err).toContain('Link your GitHub account (Account, Git accounts).')
      const ask: AccountAsk = { sessionId: 's1', personId: EDDIE, provider: 'github', host: 'github.com', needs: 'not_linked', page: PAGE, isBots: true }
      expect(asks).toEqual([['needed', ask]])
      // a platform that is away does not say that it is there
      away = true
      await Bun.sleep(80)
      expect(asks).toHaveLength(1)
      away = false
      botRefusal = null
      accounts.set(EDDIE, { person: { login: 'eddie', name: 'Eddie', email: 'eddie@acme.test' }, needs: null })
      for (let i = 0; asks.length < 2 && i < 200; i++) await Bun.sleep(20)
      expect(asks.at(-1)).toEqual(['there', ask])
      expect((await credential('s1', PUSH)).password).toBe(BOT_TOKEN)
    })

    test('whoever lost the access to their account in the middle of a turn is asked for it, although they had one a moment ago', async () => {
      await session('s1', person(OLIVIA))
      accounts.set(OLIVIA, { ...LINKED, needs: 'ended' })
      botRefusal = refusedBy('account_needed', 'Your access at GitHub has ended.')
      expect((await credential('s1', PUSH)).err).toContain('Your access at GitHub has ended.')
      expect(asks.map(([state, { needs, isBots }]) => [state, needs, isBots])).toEqual([['needed', 'ended', true]])
    })

    test('the organisation chooses the rights of each person: what was heard of somebody a moment before is not used any more', async () => {
      checks = false
      expect((await session('s1', person(OLIVIA)))[0]).not.toHaveProperty('hasAccount')
      checks = true
      accounts.set(EDDIE, { person: null, needs: 'not_linked' })
      await session('s2', person(EDDIE))
      expect((await session('s1', person(OLIVIA)))[0]).toHaveProperty('hasAccount', true)
      expect((await credential('s1', PUSH)).password).toBe(BOT_TOKEN)
    })

    test('the rule is chosen a moment after a turn: it holds for the next message, a shell and a button of the same person', async () => {
      checks = false
      await session('s1', person(OLIVIA))
      checks = true
      clock += 3_000
      expect((await session('s1', person(OLIVIA)))[0]).toHaveProperty('hasAccount', true)
      expect((await credential('s1', PUSH)).password).toBe(BOT_TOKEN)
      for (const begins of [() => git.shellOpened('s1', OLIVIA), () => git.handsOf(OLIVIA)]) {
        asked.length = 0
        clock += 3_000
        await begins()
        expect(asked).toEqual(['person-git'])
      }
    })

    test('the organisation goes back to the list: what waited goes on, and our bot pushes straight to the Git server', async () => {
      accounts.set(EDDIE, { person: null, needs: 'not_linked' })
      await session('s1', person(EDDIE))
      botRefusal = refusedBy('account_needed', 'Link your GitHub account (Account, Git accounts).')
      await credential('s1', PUSH)
      checks = false
      for (let i = 0; asks.length < 2 && i < 200; i++) await Bun.sleep(20)
      expect(asks.map(([state]) => state)).toEqual(['needed', 'there'])
      clock += 60_000
      await session('s1', person(EDDIE))
      const folder = checkout()
      expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe('https://github.com/acme/shop.git')
      expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(FULL)
    })

    test('a merge through the socket of gh asks first, also where only the id of the pull request is known; refused, GitHub hears nothing', async () => {
      const heard: Array<{ path: string; token: string | null }> = []
      const gitHub = Bun.serve({
        port: 0,
        async fetch(request) {
          const { pathname } = new URL(request.url)
          const body = await request.text()
          if (body.includes('nameWithOwner')) return Response.json({ data: { node: { repository: { nameWithOwner: 'acme/shop' } } } })
          heard.push({ path: pathname, token: request.headers.get('authorization') })
          return Response.json({ merged: true })
        },
      })
      try {
        gitHubBase = `http://127.0.0.1:${gitHub.port}`
        await restart()
        await session('s1', person(OLIVIA))
        botRefusal = refusedBy('host_refused', 'GitHub lets Olivia Müller only read acme/shop.')
        const refused = await merge()
        expect([refused.ok, await refused.text()]).toEqual([false, expect.stringContaining('only read acme/shop')])
        const byId = { query: 'mutation PullRequestMerge($input:MergePullRequestInput!){mergePullRequest(input: $input){clientMutationId}}', variables: { input: { pullRequestId: 'PR_7' } } }
        const graphQl = { method: 'POST', body: JSON.stringify(byId) }
        expect(await (await merge('s1', 'http://api.github.com/graphql', graphQl)).text()).toContain('only read acme/shop')
        expect(heard).toEqual([])
        expect(bots).toEqual([{ for: [OLIVIA], repositoryId: SHOP }, { for: [OLIVIA], repositoryId: SHOP }])
        botRefusal = null
        expect((await merge()).ok).toBe(true)
        expect((await merge('s1', 'http://api.github.com/graphql', graphQl)).ok).toBe(true)
        expect(heard.map(({ token }) => token)).toEqual([`token ${FULL}`, `token ${FULL}`])
        // everything else has an access that only reads the files, and our bot opens pull requests as before
        await merge('s1', 'http://api.github.com/repos/acme/shop/pulls', { method: 'POST', body: JSON.stringify({ title: 'T', head: 'fix', base: 'main' }) })
        expect(heard.at(-1)?.token).toBe(`token ${TALK}`)
        expect([pulls, bots.length]).toEqual([[], 4])
      } finally {
        gitHubBase = undefined
        void gitHub.stop(true)
      }
    })

    test('before the app itself merges, the same is asked for who pressed the button; not where nobody is asked', async () => {
      await git.mayWrite([OLIVIA], 'git@github.com:Acme/Shop.git')
      expect(bots).toEqual([{ for: [OLIVIA], repositoryId: SHOP }])
      await expect(git.mayWrite([OLIVIA], 'https://github.com/acme/other.git')).rejects.toThrow('not connected')
      botRefusal = refusedBy('host_refused', 'GitHub lets Olivia Müller only read acme/shop.')
      await expect(git.mayWrite([OLIVIA], 'https://github.com/acme/shop.git')).rejects.toThrow('only read acme/shop')
      // a server that cannot be asked
      await git.mayWrite([OLIVIA], 'https://git.other.test/acme/shop.git')
      checks = false
      clock += 60_000
      await git.mayWrite([OLIVIA], 'https://github.com/acme/shop.git')
      expect(bots).toHaveLength(2)
    })

    test('after a restart while the platform is away nothing goes out, and nobody\'s access could push', async () => {
      await session('s1', person(OLIVIA))
      away = true
      await restart()
      await session('s1', person(OLIVIA))
      const folder = checkout()
      expect((await run('s1', folder, 'git', 'remote', 'get-url', '--push', 'origin')).out).toBe(PUSH)
      expect((await credential('s1', PUSH)).err).toContain('Try again in a minute')
      expect((await credential('s1', 'https://github.com/acme/shop.git')).password).toBe(READ)
      await expect(git.mayWrite([OLIVIA], 'https://github.com/acme/shop.git')).rejects.toThrow('Try again in a minute')
    })
  })

  describe('the platform hears of the commits of a chat, once they are at the Git server', () => {
    const BOT = 'bot@users.noreply.github.com'
    const place = (id: string, title?: string, origin?: string) => {
      const folder = checkout('shop', origin)
      spawnSync('git', ['config', 'user.email', BOT], { cwd: folder })
      places[id] = { folders: [folder], chat: { id, ...(title && { title }) } }
      return folder
    }
    let made = 0
    const make = async (id: string, folder: string) => expect((await run(id, folder, 'git', 'commit', '-q', '--allow-empty', '-m', `Change ${++made}`)).code).toBe(0)
    const git_ = (folder: string, ...args: string[]) => {
      const done = spawnSync('git', ['-c', 'user.name=x', ...args], { cwd: folder, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: `@${Math.floor(clock / 1000)} +0000` } })
      expect([args, done.status, done.stderr]).toEqual([args, 0, expect.any(String)])
      return done.stdout.trim()
    }
    const head = (folder: string) => git_(folder, 'rev-parse', 'HEAD')
    const pushed = (folder: string, sha = head(folder)) => git_(folder, 'update-ref', `refs/remotes/origin/${sha.slice(0, 8)}`, sha)
    /** Waits until it read what is there now; the reading runs beside the turn. */
    const heard = async (count: number) => {
      for (let i = 0; told.length < count && i < 250; i++) await Bun.sleep(20)
      expect(told).toHaveLength(count)
      return told
    }
    const nothingHeard = async () => {
      await Bun.sleep(250)
      expect(told).toEqual([])
    }
    const kept = async (): Promise<{ turns: Record<string, unknown>; waiting: unknown[] }> => JSON.parse(await Bun.file(join(dir, 'config', COMMITS_FILE)).text())
    const untilKept = async (isIt: (now: Awaited<ReturnType<typeof kept>>) => boolean) => {
      for (let i = 0; !isIt(await kept()) && i < 200; i++) await Bun.sleep(20)
      expect(isIt(await kept())).toBe(true)
    }
    const shas = (event: RunnerEventEntry | undefined) => (event?.data as { commits: { sha: string }[] }).commits.map((one) => one.sha)
    const checked = (event: RunnerEventEntry | undefined) => {
      const { data, type, id, at, ...rest } = RunnerEvent.parse(event)
      expect([type, typeof id, typeof at]).toEqual(['session.committed', 'string', 'string'])
      return { ...rest, data: SessionCommittedData.parse(data) }
    }

    test('of a person, also from a branch that was left again; and none that is not pushed, or of somebody else', async () => {
      const folder = place('s1', 'Voucher makes the total 0.00')
      spawnSync('git', ['-c', 'user.name=Else', 'commit', '-q', '--allow-empty', '-m', 'Before the turn'], { cwd: folder, env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } })
      pushed(folder)
      await session('s1', person(OLIVIA))
      await run('s1', folder, 'git', 'checkout', '-q', '-b', 'fix/total')
      await make('s1', folder)
      const sha = head(folder)
      pushed(folder)
      git_(folder, '-c', 'user.email=somebody@else.test', 'commit', '-q', '--allow-empty', '-m', 'Not of the chat')
      pushed(folder)
      await run('s1', folder, 'git', 'checkout', '-q', 'main')
      await make('s1', folder)
      const unpushed = head(folder)
      git.turnEnded('s1')
      const [event] = await heard(1)
      expect(checked(event)).toEqual({ sessionId: 's1', userId: OLIVIA, title: 'Voucher makes the total 0.00', data: { repositoryId: SHOP, as: 'person', commits: [{ sha, at: expect.any(String) }] } })

      // it is pushed later, by a button or by hand: the push asks for an access, and the commit is looked for after it
      told = []
      pushed(folder, unpushed)
      await session('s1', person(OLIVIA))
      git.turnEnded('s1')
      expect(shas((await heard(1))[0])).toEqual([unpushed])
    })

    test('of our bot: with why it is ours, or with the person beside it', async () => {
      const nightly = place('nightly', 'Nightly: raise versions')
      await session('nightly', { kind: 'nobody', start: 'schedule' })
      await make('nightly', nightly)
      pushed(nightly)
      git.turnEnded('nightly')
      expect(checked((await heard(1))[0])).toMatchObject({ sessionId: 'nightly', title: 'Nightly: raise versions', data: { as: 'bot', why: 'schedule', commits: [{ sha: head(nightly) }] } })
      expect(told[0]).not.toHaveProperty('userId')

      choice = { identity: 'bot_with_person', required: false }
      clock += 60_000
      const folder = place('s1')
      await session('s1', person(OLIVIA))
      await make('s1', folder)
      git_(folder, 'commit', '--amend', '--allow-empty', '-qm', 'x', '--date=2030-01-01T00:00:00Z', '--trailer', 'Co-authored-by: Olivia Müller <41+olivia-dev@users.noreply.github.com>')
      pushed(folder)
      told = []
      git.turnEnded('s1')
      expect(checked((await heard(1))[0])).toEqual({ sessionId: 's1', userId: OLIVIA, data: { repositoryId: SHOP, as: 'bot_with_person', commits: [{ sha: head(folder), at: expect.any(String) }] } })
    })

    test('two people one after the other each have their own', async () => {
      accounts.set(EDDIE, { person: { login: 'eddie', name: 'Eddie', email: 'Eddie@acme.test' }, needs: null })
      const folder = place('s1')
      let who = person(OLIVIA)
      await session('s1', () => who)
      await make('s1', folder)
      git.turnEnded('s1')
      await nothingHeard()
      who = person(EDDIE)
      await session('s1', () => who)
      await make('s1', folder)
      pushed(folder)
      git.turnEnded('s1')
      const events = await heard(2)
      expect(events.map((event) => [event.userId, shas(event)]).sort()).toEqual([[OLIVIA, [git_(folder, 'rev-parse', 'HEAD~1')]], [EDDIE, [head(folder)]]])
    })

    test('a restart of the runner loses none, in a turn or while one waits for its push; after a week nobody waits', async () => {
      const [folder, other] = [place('s1', 'One'), place('s2', 'Two')]
      await Promise.all([session('s1', person(OLIVIA)), session('s2', person(OLIVIA))])
      await Promise.all([make('s1', folder), make('s2', other)])
      git.turnEnded('s2')
      await nothingHeard()
      // the first one is still at work when the runner is killed
      await restart(() => {
        pushed(folder)
        pushed(other)
      })
      const events = await heard(2)
      expect(events.map((event) => [event.title, shas(event)[0]]).sort()).toEqual([['One', head(folder)], ['Two', head(other)]])

      told = []
      await session('s1', person(OLIVIA))
      await make('s1', folder)
      git.turnEnded('s1')
      await untilKept((now) => now.waiting.length === 1)
      clock += WAITS_MS + 60_000
      pushed(folder)
      expect(await kept()).toMatchObject({ waiting: [{ sha: head(folder) }] })
      await restart()
      await untilKept((now) => now.waiting.length === 0)
      expect(told).toEqual([])
    })

    test('none of a repository that is not connected, of a folder that is none, and none at all with our bot', async () => {
      const folder = place('s1', 'x', 'https://github.com/acme/other.git')
      places.s1!.folders.unshift(join(dir, 'gone'), home)
      await session('s1', person(OLIVIA))
      await make('s1', folder)
      pushed(folder)
      git.turnEnded('s1')
      await nothingHeard()

      const shop = place('s2')
      await session('s2', person(OLIVIA))
      await make('s2', shop)
      git.turnEnded('s2')
      await nothingHeard()
      choice = { identity: 'bot', required: false }
      clock += 60_000
      // the next turn learns of the choice and forgets what waits; pushed before that, it would still be told
      await session('s2', person(OLIVIA))
      pushed(shop)
      await make('s2', shop)
      git.turnEnded('s2')
      await nothingHeard()
      expect(await kept()).toEqual({ turns: {}, waiting: [] })
    })

    test('more than one event takes are told in several, and one that the platform had already has the same id', async () => {
      const folder = place('s1')
      await session('s1', person(OLIVIA))
      expect((await run('s1', folder, 'sh', '-c', 'for i in $(seq 60); do git commit -q --allow-empty -m "$i"; done')).code).toBe(0)
      pushed(folder)
      cpSync(join(dir, 'config', COMMITS_FILE), join(dir, 'before.json'))
      git.turnEnded('s1')
      const events = [...(await heard(2))]
      expect(events.flatMap(shas)).toHaveLength(60)
      expect(events.every((event) => runnerEventDataBytes(event.data) <= RUNNER_EVENT_DATA_MAX_BYTES)).toBe(true)
      // the runner was killed before it wrote that they are told
      told = []
      await restart(() => cpSync(join(dir, 'before.json'), join(dir, 'config', COMMITS_FILE)))
      expect((await heard(2)).map((event) => event.id)).toEqual(events.map((event) => event.id))
    })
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
