/**
 * PRQ-6 on a running runner: the real runner, its Git, helpers and `gh`, a chat with an agent, and OPS-01's fake GitHub. The three
 * routes under `person-git` and the platform's Git address are played here; what is behind them is tested in platform-api
 * (`person-git-push.integration.ts`).
 *
 * One story: with our bot nothing differs. The organisation then chooses the person's name while the runner works: the agent's
 * commit, push and `gh pr create` stand in Olivia's name, what an earlier command still holds of the bot's gives nothing more, and
 * the engine's own Git keeps working. Her account goes: the commit is refused, a card says so, and once it is there again the chat
 * goes on by itself. No file, log line, message or command's environment holds her token.
 *
 * Beside it a made-up GitLab, whose accesses cannot be limited to reading: from the moment of the choice the chat's Git fetches
 * from the platform too, and no address gives it what our bot has there.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { RunnerPersonGit, RunnerPersonPullRequest, RunnerPersonPushRequest } from '@nexgile/platform-client/internal'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { bareRepoPath } from '../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { startFakeGitLab, type FakeGitLab } from '../../platform-api/test/fakes/fake-gitlab.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { filesHolding } from '../src/__tests__/helpers/files-holding.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun, unprivilegedPath } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'
import { ANSWER_MS } from '../src/person-git/answers.ts'

const REPO = 'acme-dev/hello-world'
const REPO_ID = randomUUID()
const GITLAB_REPO = 'acme/platform/api'
const GITLAB_ID = randomUUID()
const GITLAB_CALLBACK = 'https://app.nexgile.test/api/v1/git/people/callback'
/** Our bot's, a group's access at the GitLab. */
const GITLAB_BOT = `gl-prq6-${randomUUID().replaceAll('-', '')}`
const OLIVIA = randomUUID()
const MODEL = 'fake-model'
const TIME_SCALE = 0.05
/** The runner uses an answer about names for this long. */
const ANSWER_LASTS = ANSWER_MS * TIME_SCALE + 100
const works = (command: string, args: string[]) => spawnSync(command, args).status === 0
const skipReason = process.platform !== 'linux' ? 'Linux only (the runner image)'
  : isRoot() && !canDropRoot() ? 'root cannot drop to uid 65534 here (no setpriv)'
  : !works('gh', ['--version']) ? 'gh is not installed'
  : !works('openssl', ['version']) ? 'openssl is not installed'
  : null
if (skipReason) console.log(`person-git.integration.test: skipped, ${skipReason}`)

type Card = { gitAccount?: { status: string; needs: string; person: { id: string }; url: string } }

describe.skipIf(!!skipReason)('PRQ-6 on a running runner', () => {
  const dirs = runnerDirs()
  const socket = join(dirs.root, 'git.sock')
  const tmp = join(dirs.root, 'tmp')
  const accesses: string[] = []
  const pushedWith: string[] = []
  let gh: FakeGitHub
  let gl: FakeGitLab
  /** What Olivia allowed at the GitLab. */
  let gitLabToken: string
  let platform: FakePlatform
  /** The platform's Git address: it pushes to GitHub with what the person allowed. */
  let gitAddress: ReturnType<typeof Bun.serve>
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let olivia: RpcConn
  let chat: string
  let token: string
  let holds: Pick<RunnerPersonGit, 'identity' | 'required'> & { needs: 'not_linked' | null }

  const branchCommand = (name: string) => [
    `git checkout -q -b ${name} origin/main`,
    `git commit -q --allow-empty -m 'Work on ${name}' 2>&1; printf '${name}-COMMIT:%s\\n' "$?"`,
    `git push -q -u origin ${name} 2>&1; printf '${name}-PUSH:%s\\n' "$?"`,
    `gh pr create --head ${name} --base main --title 'Work on ${name}' --body 'By the agent' 2>&1; printf '${name}-PR:%s\\n' "$?"`,
    `git fetch -q origin 2>&1; printf '${name}-FETCH:%s\\n' "$?"`,
    `gh pr view ${name} --json title --jq .title 2>&1 | sed 's/^/${name}-TITLE:/'`,
    `printf '${name}-TOKENS:%s\\n' "$(env | grep -cE 'gh[usr]_|npp_')"`,
  ].join('; ')
  const gitLabCommand = (name: string) => [
    `cd ${join(dirs.workspace, GITLAB_REPO)}`,
    `git fetch -q origin 2>&1; printf '${name}-FETCH:%s\\n' "$?"`,
    `git checkout -q -b ${name} origin/main`,
    `git commit -q --allow-empty -m 'Work on ${name}' 2>&1; printf '${name}-COMMIT:%s\\n' "$?"`,
    `git push -q -u origin ${name} 2>&1; printf '${name}-PUSH:%s\\n' "$?"`,
    `git ls-remote --exit-code origin ${name} >/dev/null 2>&1; printf '${name}-THERE:%s\\n' "$?"`,
    `git clone -q "$(git config remote.origin.url)" "$TMPDIR/${name}" 2>&1; printf '${name}-CLONE:%s\\n' "$?"`,
    // what a command gets that asks for the server's own address
    `printf 'url=%s\\n\\n' "$(git config remote.origin.url)" | git credential fill 2>&1 | sed 's/^/${name}-ASKED:/'`,
  ].join('; ')
  /** What the agent's commands printed behind `<tag>:`. */
  const printed = (tag: string): string[] => [...new Set(llm.requests.flatMap((r) => toolResultTexts(r.body)).flatMap((text) => [...text.matchAll(new RegExp(`^${tag}:(.*)$`, 'gm'))].map((m) => m[1]!.trim())))]
  /** All that the agent's commands for this branch said. */
  const saidAbout = (name: string): string => [...new Set(llm.requests.flatMap((r) => toolResultTexts(r.body)).filter((text) => text.includes(`${name}-COMMIT:`)))].join('\n')
  const authorOf = (branch: string) => spawnSync('git', ['--git-dir', bareRepoPath(gh.gitRoot, REPO), 'log', '-1', '--format=%an <%ae>|%cn', branch], { encoding: 'utf8' }).stdout.trim()
  const authorAtGitLab = (branch: string) => spawnSync('git', ['--git-dir', gl.repositoryPath(1), 'log', '-1', '--format=%an <%ae>|%cn', branch], { encoding: 'utf8' }).stdout.trim()
  const eventsOf = (type: string) => olivia.events.filter((e) => e.channel === 'session:event').map((e) => e.args?.[0] as { type?: string; sessionId?: string; message?: Card; request?: { requestId: string } }).filter((e) => e.sessionId === chat && e.type === type)

  async function until(what: string, isSo: () => boolean): Promise<void> {
    const end = performance.now() + 60_000
    while (!isSo()) {
      if (performance.now() > end) throw new Error(`${what} did not happen\n${runner.output().slice(-3000)}`)
      for (const { request } of eventsOf('permission_request').splice(answered)) {
        answered++
        await olivia.invoke('sessions:respondToPermission', chat, request!.requestId, true, false)
      }
      await Bun.sleep(50)
    }
  }
  let answered = 0
  async function turn(text: string): Promise<void> {
    const before = eventsOf('complete').length
    await olivia.invoke('sessions:sendMessage', chat, text)
    await until('the end of the turn', () => eventsOf('complete').length > before)
  }
  const askSocket = (path: string) => new Promise<string>((resolve) => {
    let said = ''
    const connection = createConnection(path, () => connection.write('{"op":"gh"}\n'))
    connection.on('data', (chunk) => { said += chunk.toString() })
    connection.on('error', () => resolve('nobody answers'))
    connection.on('close', () => resolve(said))
  })

  const storyIt = storySteps()

  /** The platform's Git address for the repository at the GitLab: pushes with what Olivia allowed, fetches with what our bot has. */
  async function atGitLab(request: Request, pathname: string, search: string): Promise<Response> {
    const [, reads, below] = new RegExp(`^/git-person/(read/)?${GITLAB_ID}\\.git(/.*)$`).exec(pathname) ?? []
    const access = Buffer.from(request.headers.get('authorization')?.replace(/^Basic /, '') ?? '', 'base64').toString().split(':')[1] ?? ''
    if (!below || !accesses.includes(access) || access.startsWith('npr_') !== (reads !== undefined)) return new Response('no access', { status: 401, headers: { 'www-authenticate': 'Basic realm="x"' } })
    if ((reads === undefined) !== `${below}${search}`.includes('git-receive-pack')) return new Response('not here', { status: 403 })
    const headers = new Headers({ authorization: `Basic ${Buffer.from(reads ? `nexgile:${GITLAB_BOT}` : `oauth2:${gitLabToken}`).toString('base64')}` })
    for (const name of ['content-type', 'content-encoding', 'git-protocol', 'accept']) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!)
    const answer = await fetch(`${gl.baseUrl}/${GITLAB_REPO}.git${below}${search}`, { method: request.method, headers, ...(request.method === 'POST' ? { body: await request.arrayBuffer() } : {}) })
    return new Response(answer.body, { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? '' } })
  }
  /** Olivia signs in at the GitLab and allows it. */
  function allowedAtGitLab(): string {
    gl.people.add({ id: 501, login: 'olivia.m', name: 'Olivia Müller', email: 'olivia@contoso.test', roles: { 1: 'developer' } })
    gl.people.oauth.register({ clientId: 'app', secret: 'app-secret', redirectUris: [GITLAB_CALLBACK], scopes: ['api', 'write_repository'] })
    const page = gl.people.oauth.authorize(new URLSearchParams({ client_id: 'app', redirect_uri: GITLAB_CALLBACK, response_type: 'code', scope: 'api write_repository', state: 's', login: 'olivia.m' }))
    if (!('location' in page)) throw new Error(page.error)
    const given = gl.people.oauth.token(new URLSearchParams({ grant_type: 'authorization_code', code: new URL(page.location).searchParams.get('code')!, redirect_uri: GITLAB_CALLBACK }), { id: 'app', secret: 'app-secret' })
    if ('error' in given) throw new Error(given.error)
    return given.access
  }

  beforeAll(async () => {
    gl = startFakeGitLab({ pathPrefix: 'gitlab' })
    gl.addGroup({ id: 10, fullPath: 'acme' })
    gl.addGroup({ id: 11, fullPath: 'acme/platform', parentId: 10 })
    gl.addProject({ id: 1, path: 'api', groupId: 11, defaultBranch: 'main' })
    gl.seedRepository(1, { 'README.md': '# api\n' })
    gl.addToken(GITLAB_BOT, { kind: 'group', targetId: 10, scopes: ['api', 'read_repository', 'write_repository'] })
    gitLabToken = allowedAtGitLab()
    gh = await startFakeGitHub({ port: 0, tlsPort: 0 })
    const caFile = join(dirs.root, 'ca.pem')
    copyFileSync(gh.caFile!, caFile)
    mkdirSync(tmp, { recursive: true })
    token = gh.state.people.make('acme-owner', { ends: true }).token
    holds = { identity: 'bot', required: false, needs: null }
    gitAddress = Bun.serve({
      port: 0,
      async fetch(request) {
        const { pathname, search } = new URL(request.url)
        if (pathname.includes(GITLAB_ID)) return atGitLab(request, pathname, search)
        const asked = pathname.startsWith(`/git-person/${REPO_ID}.git/`) ? pathname.slice(`/git-person/${REPO_ID}.git`.length) : null
        const access = Buffer.from(request.headers.get('authorization')?.replace(/^Basic /, '') ?? '', 'base64').toString().split(':')[1] ?? ''
        if (!asked || !accesses.includes(access)) return new Response('no access', { status: 401, headers: { 'www-authenticate': 'Basic realm="x"' } })
        pushedWith.push(access)
        const headers = new Headers({ authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` })
        for (const name of ['content-type', 'content-encoding', 'git-protocol', 'accept']) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!)
        const answer = await fetch(`${gh.webUrl}/${REPO}.git${asked}${search}`, { method: request.method, headers, ...(request.method === 'POST' ? { body: await request.arrayBuffer() } : {}) })
        return new Response(answer.body, { status: answer.status, headers: { 'content-type': answer.headers.get('content-type') ?? '' } })
      },
    })
    platform = await startFakePlatform({ heartbeatSeconds: 5, onBootstrapReissued: () => {}, github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace }, gitHosts: [{ provider: 'gitlab', baseUrl: gl.baseUrl, repositories: [GITLAB_REPO], token: GITLAB_BOT, mountRoot: dirs.workspace }] })
    platform.setHeartbeatAnswer({ enabledFeatures: ['cloud.person_commits'] })
    platform.route('POST', '/internal/v1/runner/person-git', async (request) => {
      const { userId } = (await request.json()) as { userId: string | null }
      const isOlivia = userId === OLIVIA && holds.identity !== 'bot'
      return Response.json({
        identity: holds.identity, required: holds.required, isHere: userId === null || userId === OLIVIA, pushBase: `http://127.0.0.1:${gitAddress.port}/git-person`, accountsPage: 'https://app.nexgile.test/account/git-accounts',
        servers: holds.identity === 'bot' ? [] : [
          { provider: 'github', host: new URL(gh.webUrl).host, baseUrl: gh.webUrl, readsHere: false, repositories: [{ id: REPO_ID, fullName: REPO, cloneUrl: `${gh.webUrl}/${REPO}.git` }], person: isOlivia && !holds.needs ? { login: 'acme-owner', name: 'Olivia Ömer', email: '1+acme-owner@users.noreply.github.com' } : null, needs: isOlivia ? holds.needs : null },
          { provider: 'gitlab', host: new URL(gl.baseUrl).host, baseUrl: gl.baseUrl, readsHere: true, repositories: [{ id: GITLAB_ID, fullName: GITLAB_REPO, cloneUrl: `${gl.baseUrl}/${GITLAB_REPO}.git` }], person: isOlivia ? { login: 'olivia.m', name: 'Olivia Müller', email: 'olivia@contoso.test' } : null, needs: null },
        ],
      } satisfies RunnerPersonGit)
    })
    platform.route('POST', '/internal/v1/runner/person-git/push', async (request) => {
      const asked = (await request.json()) as RunnerPersonPushRequest
      expect([asked.userId, ([REPO_ID, GITLAB_ID] as string[]).includes(asked.repositoryId)]).toEqual([OLIVIA, true])
      accesses.push(`npp_${randomUUID()}`)
      return Response.json({ username: 'nexgile-person', token: accesses.at(-1)!, expiresAt: new Date(Date.now() + 600_000).toISOString() })
    })
    platform.route('POST', '/internal/v1/runner/person-git/read', async (request) => {
      expect(await request.json()).toEqual({ repositoryId: GITLAB_ID })
      accesses.push(`npr_${randomUUID()}`)
      return Response.json({ username: 'nexgile-person', token: accesses.at(-1)!, expiresAt: new Date(Date.now() + 600_000).toISOString() })
    })
    platform.route('POST', '/internal/v1/runner/person-git/pull', async (request) => {
      const { title, body, head, base, draft } = (await request.json()) as RunnerPersonPullRequest
      const answer = await fetch(`${gh.apiUrl}/repos/${REPO}/pulls`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ title, body, head, base, draft }) })
      const pull = (await answer.json()) as { number: number; html_url: string; node_id: string; user: { login: string } }
      return Response.json({ number: pull.number, url: pull.html_url, nodeId: pull.node_id, draft: draft === true, author: pull.user.login })
    })
    const commands = Object.fromEntries([
      ...['BYBOT', 'BYOLIVIA', 'WAITS'].map((name) => [`DO_${name}`, branchCommand(name)]), ['Go on with what waited for it', branchCommand('WENTON')], ...['GLBOT', 'GLOLIVIA'].map((name) => [`DO_${name}`, gitLabCommand(name)]),
    ].map(([asked, command]) => [asked, [{ name: 'bash', arguments: { command } }]]))
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: MODEL,
      respond: toolCallsOnPrompt(commands),
    })
    const credentials = mkdtempSync(join(tmpdir(), 'prq6-cred-'))
    platform.writeCredentialFile(join(credentials, 'runner-credential'))
    giveToChild(credentials)
    runner = await spawnRunner({
      mode: 'platform', dirs, unprivileged: true,
      env: {
        PATH: `${dirname(unprivilegedBun())}${delimiter}${unprivilegedPath()}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId, NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: join(credentials, 'runner-credential'),
        GITHUB_API_URL: gh.apiUrl, GITHUB_WEB_URL: gh.webUrl, NEXGILE_DEV_GH_HOST: gh.ghHost!, NEXGILE_DEV_GH_CA_FILE: caFile, NEXGILE_GIT_CREDENTIAL_SOCKET: socket, NEXGILE_RUNNER_TEST_TIME_SCALE: String(TIME_SCALE),
        NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1', TMPDIR: tmp, ...devEndpointEnv(llm.baseUrl),
      },
    })
    await runner.waitReady(60_000)
    const workspace = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    olivia = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: OLIVIA, role: 'owner' }), { workspaceId: workspace })
    await olivia.invoke('window:switchWorkspace', workspace)
    await olivia.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    await olivia.invoke('settings:setupLlmConnection', { slug: 'fake-llm', credential: 'sk-prq6-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: MODEL, models: [MODEL] })
    // the one at GitHub: the two are fetched side by side, and either can be the first
    const projects = await olivia.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', workspace)
    const project = projects.find(({ config }) => config.workingDirectory?.endsWith(`/${REPO}`))
    chat = (await olivia.invoke<{ id: string }>('sessions:create', workspace, { projectId: project!.config.id, permissionMode: 'allow-all', llmConnection: 'fake-llm' })).id
  }, 120_000)

  afterAll(async () => {
    await olivia?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await gitAddress?.stop(true)
    await platform?.stop()
    await llm?.close()
    gl?.stop()
    await gh?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
  })

  const wentWell = (name: string) => {
    for (const step of ['COMMIT', 'PUSH', 'PR', 'FETCH', 'TOKENS']) {
      const codes = printed(`${name}-${step}`)
      // with what the commands said, or nobody knows why one of them failed
      expect({ [step]: codes, said: codes.every((code) => code === '0') ? '' : saidAbout(name) }).toEqual({ [step]: ['0'], said: '' })
    }
    expect(printed(`${name}-TITLE`)).toEqual([`Work on ${name}`])
  }
  const pullOf = (name: string) => gh.state.pullsOf(REPO).filter((p) => p.head === name).map((p) => p.author)

  storyIt('with our bot nothing differs', async () => {
    await turn('DO_BYBOT please')
    wentWell('BYBOT')
    expect(authorOf('BYBOT')).toStartWith('nexgile-dev[bot] <')
    expect(pullOf('BYBOT')).toEqual([gh.state.botLogin])
    await turn('DO_GLBOT please')
    for (const step of ['FETCH', 'COMMIT', 'PUSH', 'THERE', 'CLONE']) expect({ [step]: printed(`GLBOT-${step}`) }).toEqual({ [step]: ['0'] })
    expect(authorAtGitLab('GLBOT')).toStartWith('nexgile <group_10_bot')
    expect([accesses, runnerEvents(runner.output(), 'git.person_pull')]).toEqual([[], []])
  }, 90_000)

  storyIt('chosen while the runner works: the next turn commits, pushes and opens its pull request in the person\'s name', async () => {
    const held = join(dirs.root, 'held.sock')
    linkSync(socket, held)
    expect(await askSocket(held)).toContain('ghs_')
    holds = { identity: 'person', required: true, needs: null }
    await Bun.sleep(ANSWER_LASTS)
    await turn('DO_BYOLIVIA please')
    wentWell('BYOLIVIA')
    expect(authorOf('BYOLIVIA')).toBe('Olivia Ömer <1+acme-owner@users.noreply.github.com>|Olivia Ömer')
    expect(pullOf('BYOLIVIA')).toEqual(['acme-owner'])
    expect(accesses.length).toBeGreaterThan(0)
    expect(new Set(pushedWith)).toEqual(new Set(accesses))
    // What a command of before still holds, and what one without a chat asks, is no way to our bot's token
    expect(await askSocket(held)).toBe('nobody answers')
    // The runner's own Git goes on
    expect(await olivia.invoke<{ repositories: Array<{ state: string }> }>('cloud-workspace:sync-repositories')).toMatchObject({ repositories: [{ state: 'ready' }, { state: 'ready' }] })
  }, 90_000)

  storyIt('at the GitLab the same, and there it fetches from the platform: no address gives a command what our bot has', async () => {
    const before = accesses.length
    await turn('DO_GLOLIVIA please')
    for (const step of ['FETCH', 'COMMIT', 'PUSH', 'THERE', 'CLONE']) expect({ [step]: printed(`GLOLIVIA-${step}`) }).toEqual({ [step]: ['0'] })
    expect(authorAtGitLab('GLOLIVIA')).toBe('Olivia Müller <olivia@contoso.test>|Olivia Müller')
    const asked = printed('GLOLIVIA-ASKED').join('\n')
    expect(asked).toContain(`In this session the repository is at ${gl.baseUrl}/${GITLAB_REPO}.git`)
    expect(asked).not.toContain('password=')
    // one access for all the fetches, and one for each push
    expect(accesses.slice(before).filter((a) => a.startsWith('npr_'))).toHaveLength(1)
    expect(accesses.slice(before).some((a) => a.startsWith('npp_'))).toBe(true)
  }, 90_000)

  storyIt('without the account the commit waits, a card says so, and the chat goes on by itself once it is there', async () => {
    holds = { ...holds, needs: 'not_linked' }
    await Bun.sleep(ANSWER_LASTS)
    await turn('DO_WAITS please')
    expect(printed('WAITS-COMMIT')).toEqual(['1'])
    expect(gh.state.sha(REPO, 'WAITS') ?? null).toBeNull()
    expect(pullOf('WAITS')).toEqual([])
    const card = eventsOf('git_account').at(-1)!.message!.gitAccount!
    expect(card).toMatchObject({ status: 'waiting', needs: 'not_linked', person: { id: OLIVIA }, url: 'https://app.nexgile.test/account/git-accounts' })

    holds = { ...holds, needs: null }
    await until('the chat going on', () => printed('WENTON-TITLE').length > 0)
    wentWell('WENTON')
    expect(eventsOf('git_account').at(-1)!.message!.gitAccount!.status).toBe('linked')
    expect(authorOf('WENTON')).toStartWith('Olivia Ömer <')
    expect(pullOf('WENTON')).toEqual(['acme-owner'])
  }, 120_000)

  storyIt('her token is nowhere here, and no access to push is in a file, a log or a message', async () => {
    const secrets = [...gh.state.people.issued, ...gl.people.oauth.issued, ...accesses]
    expect(accesses.length).toBeGreaterThan(1)
    expect(filesHolding(dirs.root, secrets)).toEqual([])
    const seen = [runner.output(), JSON.stringify(olivia.events), JSON.stringify(llm.requests.map((r) => r.body))].join('\n')
    expect(secrets.filter((secret) => seen.includes(secret))).toEqual([])
  })
})
