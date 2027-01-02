/**
 * MCH-13: the runner's side of the sign-in to a cloud account, with the real command `nexgile identity` and a platform that answers as the real one does.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { CloudSettings } from '@nexgile/platform-client'
import { RunnerIdentityTokensRequest } from '@nexgile/platform-client/internal'
import { cloudSignInNote, IDENTITY_SOCKET_ENV, sessionIdentityEnv, sessionIdentityFolder, sessionIdentityPlace, shellOf } from '@nexgile/shared/sandbox'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { awsSessionName } from '../files.ts'
import { CloudSignIns, type SignInWork } from '../index.ts'
import { createWorkOf } from '../work.ts'

const COMMAND = resolve(import.meta.dir, '../../../../../infra/runner/bin/nexgile')
const AWS: CloudSettings = { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/reader', region: 'eu-central-1' }
const GOOGLE: CloudSettings = { cloud: 'google', provider: 'projects/12/locations/global/workloadIdentityPools/nexgile/providers/nexgile', account: 'reader@shop.iam.gserviceaccount.com', project: 'shop' }
const AZURE: CloudSettings = { cloud: 'azure', tenant: 'acme.test', client: '9b1c2f0a-1111-4222-8333-444455556666', subscription: '' }
const VAULT: CloudSettings = { cloud: 'vault', address: 'https://vault.acme.test:8200', role: 'reader', mount: 'jwt', namespace: '' }
const REPO = '01890000-0000-7000-8000-000000000001'

interface Allowed {
  name: string
  settings: CloudSettings
  audience: string
}
const at = (name: string, settings: CloudSettings, audience = `for-${name}`): Allowed => ({ name, settings, audience })

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean()
})

function made(options: { seconds?: number; saved?: Record<string, string>; savedAt?: (place: string) => Record<string, string>; timeScale?: number } = {}) {
  // short: the path of a Unix socket has at most about 100 characters
  const home = mkdtempSync(join(tmpdir(), 'ci-'))
  const seen: RunnerIdentityTokensRequest[] = []
  const world = {
    allowed: [] as Allowed[],
    refusal: 'There is no sign-in for work in acme/shop.',
    /** What the platform does instead of answering. */
    instead: null as null | (() => Promise<never>),
    work: { thread: '01K', from: ['person:a'], repository: { id: REPO, branch: 'main' } } as SignInWork | null,
    people: [] as string[],
    runs: false,
    clock: 1_800_000_000_000,
    count: 0,
  }
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call<T>({ route, token, body, schema }: Parameters<PlatformApi['call']>[0]): Promise<T> {
      expect([route, token]).toEqual(['identity-tokens', 'nrs_x'])
      const asked = RunnerIdentityTokensRequest.parse(body)
      seen.push(asked)
      if (world.instead) return world.instead()
      const seconds = options.seconds ?? 900
      const items = world.allowed.filter((one) => asked.audience === undefined || one.audience === asked.audience).map((one) => ({ ...one, token: `eyJ.${one.name}.${++world.count}`, expiresAt: Math.floor(world.clock / 1_000) + seconds, seconds }))
      return schema!.parse(items.length > 0 ? { items } : { items, refusal: { code: 'not_allowed', message: world.refusal } }) as T
    },
  }
  const signIns = new CloudSignIns({
    root: join(home, 'cloud'), api, token: () => 'nrs_x', workOf: async () => world.work, peopleAt: () => world.people, runsStill: () => world.runs, saved: options.savedAt ?? (() => options.saved ?? {}),
    timeScale: options.timeScale ?? 1, now: () => world.clock,
  })
  cleanups.push(() => {
    signIns.stop()
    rmSync(home, { recursive: true, force: true })
  })
  const folder = (id: string) => sessionIdentityFolder(signIns.root, id)
  const token = (id: string, name: string) => readFileSync(join(folder(id), 'tokens', `${name}.jwt`), 'utf8')
  return { signIns, world, seen, folder, token, root: signIns.root }
}

async function nexgile(folder: string | null, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const run = Bun.spawn([process.execPath, '--no-env-file', '--config=/dev/null', COMMAND, ...args], { env: { PATH: process.env.PATH, ...(folder && { [IDENTITY_SOCKET_ENV]: join(folder, 'identity.sock') }) }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  return { code, out, err }
}
async function until(what: () => boolean, ms = 4_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it did not come')
    await Bun.sleep(5)
  }
}

/** No chat signs in at a cloud on a computer with Windows (docs/cloud/own-machines-windows-macos.md), and these tests use sockets and file rights of Linux. What the others try is right there, too. */
const notOnWindows = test.skipIf(process.platform === 'win32')

describe('what a turn finds', () => {
  notOnWindows('a token in a file of its own and the variables of its cloud; the agent hears of it', async () => {
    const { signIns, world, seen, folder, token, root } = made()
    world.allowed = [at('amazon', AWS, 'sts.amazonaws.com'), at('google', GOOGLE), at('azure', AZURE), at('vault', VAULT)]
    signIns.onHeartbeat('v1')
    const there = await signIns.turnBegins('s1')
    expect(seen).toEqual([{ thread: '01K', from: ['person:a'], repository: { id: REPO, branch: 'main' } }])
    expect(token('s1', 'amazon')).toBe('eyJ.amazon.1')
    expect(sessionIdentityPlace('s1', root)).toBe(folder('s1'))
    const files = join(folder('s1'), 'tokens')
    expect(signIns.commandEnv('s1')).toEqual({
      AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/reader', AWS_WEB_IDENTITY_TOKEN_FILE: join(files, 'amazon.jwt'), AWS_ROLE_SESSION_NAME: 'nexgile-01K', AWS_REGION: 'eu-central-1', AWS_DEFAULT_REGION: 'eu-central-1',
      GOOGLE_APPLICATION_CREDENTIALS: join(files, 'google.google.json'), GOOGLE_CLOUD_PROJECT: 'shop', CLOUDSDK_CORE_PROJECT: 'shop',
      AZURE_CLIENT_ID: '9b1c2f0a-1111-4222-8333-444455556666', AZURE_TENANT_ID: 'acme.test', AZURE_FEDERATED_TOKEN_FILE: join(files, 'azure.jwt'),
      VAULT_ADDR: 'https://vault.acme.test:8200',
      NEXGILE_IDENTITY_SOCKET: join(folder('s1'), 'identity.sock'),
    })
    expect(JSON.parse(readFileSync(join(files, 'google.google.json'), 'utf8'))).toEqual({
      type: 'external_account', audience: '//iam.googleapis.com/projects/12/locations/global/workloadIdentityPools/nexgile/providers/nexgile', subject_token_type: 'urn:ietf:params:oauth:token-type:jwt', token_url: 'https://sts.googleapis.com/v1/token',
      service_account_impersonation_url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/reader@shop.iam.gserviceaccount.com:generateAccessToken', credential_source: { file: join(files, 'google.jwt'), format: { type: 'text' } },
    })
    const note = cloudSignInNote(there)!
    for (const word of ['amazon', 'gcloud auth login --cred-file=', 'az login --service-principal', `vault write -field=token auth/jwt/login role=reader jwt=@${join(files, 'vault.jwt')}`, 'nexgile identity list']) expect(note).toContain(word)
    expect(note).not.toContain('eyJ.')
    expect((statSync(join(files, 'amazon.jwt')).mode & 0o777).toString(8)).toBe('600')
    expect((statSync(folder('s1')).mode & 0o777).toString(8)).toBe('700')
  })

  test('nothing at all while the switch is off, and while no sign-in can count', async () => {
    for (const version of [undefined, 'none']) {
      const { signIns, world, seen, root } = made()
      world.allowed = [at('amazon', AWS)]
      signIns.onHeartbeat(version)
      expect(await signIns.turnBegins('s1')).toEqual([])
      await signIns.commandBegins('s1', false)
      expect([seen, readdirSync(root), signIns.commandEnv('s1'), sessionIdentityPlace('s1', root)]).toEqual([[], [], {}, null])
      expect(cloudSignInNote([])).toBeNull()
    }
  })

  notOnWindows('with no room for its folder a turn and a command go on without a sign-in, and have one when there is room again', async () => {
    const { signIns, world, root } = made()
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    rmSync(root, { recursive: true })
    writeFileSync(root, '')
    expect(await signIns.turnBegins('s1')).toEqual([])
    await signIns.commandBegins('s1', false)
    expect(signIns.commandEnv('s1')).toEqual({})
    rmSync(root)
    expect((await signIns.turnBegins('s1')).map(({ name }) => name)).toEqual(['amazon'])
  })

  notOnWindows('turned off, everything goes at once; on again, everything is there with the next turn', async () => {
    const { signIns, world, folder } = made()
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    signIns.onHeartbeat(undefined)
    expect(existsSync(join(folder('s1'), 'tokens'))).toBe(false)
    expect(signIns.commandEnv('s1')).toEqual({})
    // the chat's agent, which may run for hours, has the folder itself in view
    await until(() => readdirSync(folder('s1')).length === 0)
    signIns.onHeartbeat('v1')
    expect((await signIns.turnBegins('s1')).length).toBe(1)
  })

  notOnWindows('two sign-ins of one cloud, half of one, and what somebody saved as a secret: no variables by themselves', async () => {
    const { signIns, world, folder } = made({ saved: { AZURE_CLIENT_SECRET: 'x', VAULT_ADDR: 'https://their.vault.test' } })
    world.allowed = [at('logs', AWS), at('reports', { ...AWS, role: 'arn:aws:iam::123456789012:role/other' }), at('half', { ...GOOGLE, provider: '' }), at('azure', AZURE), at('vault', VAULT)]
    signIns.onHeartbeat('v1')
    const there = await signIns.turnBegins('s1')
    expect(signIns.commandEnv('s1')).toEqual({ NEXGILE_IDENTITY_SOCKET: join(folder('s1'), 'identity.sock') })
    expect(there.filter((one) => one.isUsedByItself).map((one) => one.name)).toEqual(['vault'])
    expect(cloudSignInNote(there)).toContain('eval "$(nexgile identity env reports)"')
    const { out } = await nexgile(folder('s1'), 'identity', 'env', 'reports')
    const chosen = Bun.spawnSync(['bash', '--norc', '-c', `${out}\necho "$AWS_ROLE_ARN $AWS_WEB_IDENTITY_TOKEN_FILE"`]).stdout.toString()
    expect(chosen).toBe(`arn:aws:iam::123456789012:role/other ${join(folder('s1'), 'tokens', 'reports.jwt')}\n`)
    expect(await nexgile(folder('s1'), 'identity', 'env', 'half')).toMatchObject({ code: 1, out: '', err: expect.stringContaining('names of the cloud are missing') })
  })

  notOnWindows('what a person saved for themselves counts in their own chat alone, and from the moment it changes (CTL-8)', async () => {
    const own: Record<string, Record<string, string>> = { s1: { AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/mine' } }
    const { signIns, world, folder } = made({ savedAt: (place) => own[place] ?? {} })
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await Promise.all([signIns.turnBegins('s1'), signIns.turnBegins('s2')])
    const has = (id: string) => 'AWS_ROLE_ARN' in signIns.commandEnv(id)
    expect([has('s1'), has('s2')]).toEqual([false, true])
    own.s1 = {}
    own.s2 = { AWS_ROLE_ARN: 'arn:aws:iam::123456789012:role/mine' }
    for (const id of ['s1', 's2', 'nobody-knows-it']) signIns.savedChanged(id)
    expect([has('s1'), has('s2')]).toEqual([true, false])
    expect(existsSync(join(folder('s2'), 'tokens', 'amazon.jwt'))).toBe(true)
  })

  notOnWindows('each chat, and the shells of each chat, have their own; a shell is also the work of whoever sits there', async () => {
    const { signIns, world, seen, token, folder } = made()
    world.allowed = [at('amazon', AWS)]
    world.people = ['b']
    signIns.onHeartbeat('v1')
    await Promise.all([signIns.turnBegins('s1'), signIns.turnBegins('s2'), signIns.commandBegins('s1', true)])
    expect(new Set([token('s1', 'amazon'), token('s2', 'amazon'), token(shellOf('s1'), 'amazon')]).size).toBe(3)
    expect(seen.map((one) => one.from).sort()).toEqual([['person:a'], ['person:a'], ['person:a', 'person:b']])
    world.people = ['b', 'c']
    signIns.shellChanged('s1')
    await until(() => seen.length === 4)
    expect(seen[3]!.from).toEqual(['person:a', 'person:b', 'person:c'])
    signIns.forget('s1')
    expect([signIns.commandEnv('s1'), signIns.commandEnv(shellOf('s1')), Object.keys(signIns.commandEnv('s2')).length > 0]).toEqual([{}, {}, true])
    await until(() => !existsSync(folder('s1')) && !existsSync(folder(shellOf('s1'))) && existsSync(folder('s2')))
  })

  notOnWindows('a turn that finds what is right asks nothing; a different work, or a change by an administrator, does', async () => {
    const { signIns, world, seen, token } = made()
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    signIns.turnEnded('s1')
    await signIns.turnBegins('s1')
    expect(seen.length).toBe(1)
    world.work = { ...world.work!, from: ['person:a', 'person:b'] }
    await signIns.turnBegins('s1')
    expect(seen.length).toBe(2)
    world.work = { ...world.work!, from: ['person:c'] }
    signIns.turnChanged('s1')
    await until(() => seen.length === 3)
    world.allowed = [at('other', { cloud: 'other' })]
    signIns.onHeartbeat('v2')
    await until(() => existsSync(join(signIns.root, readdirSync(signIns.root)[0]!, 'tokens', 'other.jwt')))
    expect(() => token('s1', 'amazon')).toThrow()
    expect(signIns.commandEnv('s1').AWS_ROLE_ARN).toBeUndefined()
  })
})

describe('as long as the work goes on', () => {
  notOnWindows('three hours: the file is renewed in its place at half of its time, and whoever reads it always finds a whole token', async () => {
    // an hour is a second and a half here
    const { signIns, world, seen, token } = made({ seconds: 300, timeScale: 1 / 2_400 })
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    const started = Date.now()
    const real = setInterval(() => { world.clock = 1_800_000_000_000 + (Date.now() - started) }, 1)
    const tokens = new Set<string>()
    let looked = 0
    while (seen.length < 72 && Date.now() - started < 15_000) {
      const now = token('s1', 'amazon')
      expect(now).toMatch(/^eyJ\.amazon\.\d+$/)
      tokens.add(now)
      looked++
      if (looked % 20 === 0) await Bun.sleep(1)
    }
    clearInterval(real)
    // 180 minutes with a new one every 2.5 minutes
    expect(seen.length).toBeGreaterThanOrEqual(72)
    expect(tokens.size).toBeGreaterThan(60)
  }, 20_000)

  notOnWindows('while the platform is away the token stays, and is renewed as soon as it is back', async () => {
    const { signIns, world, seen, token } = made({ timeScale: 1 / 1_000 })
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    for (const status of [null, 500, 503, 429, 401]) {
      world.instead = async () => { throw new PlatformApiError('x', status, undefined, 'no') }
      const before = seen.length
      world.clock += 451
      await until(() => seen.length > before + 1)
      expect(token('s1', 'amazon')).toMatch(/^eyJ\.amazon\./)
    }
    world.instead = null
    const before = token('s1', 'amazon')
    await until(() => token('s1', 'amazon') !== before)
  })

  notOnWindows('with a token that ends soon it asks every 15 seconds instead of every minute, so that a tool that runs finds a new one soon after the platform is back', async () => {
    const { signIns, world, seen } = made({ timeScale: 1 / 100 })
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    world.instead = async () => { throw new PlatformApiError('x', null, undefined, 'no') }
    world.clock += 800_000
    void signIns.turnBegins('s1')
    // four failures go by, then a minute (here 600 ms) lies between two questions, or 15 seconds (150 ms)
    await until(() => seen.length >= 14, 3_800)
  })

  notOnWindows('what the platform refuses is gone at once: a person who left, and work that it does not know', async () => {
    const { signIns, world, folder, token } = made()
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    world.allowed = []
    world.refusal = 'Somebody who asked for this work cannot work in this workspace any more.'
    signIns.turnChanged('s1')
    await until(() => !existsSync(join(folder('s1'), 'tokens', 'amazon.jwt')))
    expect(await nexgile(folder('s1'), 'identity', 'token', '--name', 'amazon')).toEqual({ code: 1, out: '', err: `nexgile: ${world.refusal}\n` })
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v2')
    await until(() => existsSync(join(folder('s1'), 'tokens', 'amazon.jwt')))
    world.instead = async () => { throw new PlatformApiError('x', 403, undefined, 'no') }
    signIns.turnChanged('s1')
    await until(() => !existsSync(join(folder('s1'), 'tokens', 'amazon.jwt')))
    expect(() => token('s1', 'amazon')).toThrow()
  })

  test('an hour after the last command its tokens go; as long as something runs there they stay', async () => {
    const { signIns, world, root, folder } = made({ timeScale: 1 / 10_000 })
    world.allowed = [at('amazon', AWS)]
    world.runs = true
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    signIns.turnEnded('s1')
    world.clock += 10_000
    await Bun.sleep(100)
    expect(readdirSync(root).length).toBe(1)
    world.runs = false
    await until(() => readdirSync(folder('s1')).length === 0)
  })

  notOnWindows('a turn does not wait longer than a moment for a platform that hangs, and an answer that comes later counts', async () => {
    const { signIns, world, token } = made({ timeScale: 0.05 })
    world.allowed = [at('amazon', AWS)]
    let go = () => {}
    const waits = new Promise<void>((done) => { go = done })
    world.instead = async () => { await waits; throw new PlatformApiError('x', null, undefined, 'late') }
    signIns.onHeartbeat('v1')
    const started = Date.now()
    expect(await signIns.turnBegins('s1')).toEqual([])
    expect(Date.now() - started).toBeLessThan(2_500)
    world.instead = null
    go()
    await until(() => { try { return token('s1', 'amazon') !== '' } catch { return false } })
  })
})

describe('the command', () => {
  notOnWindows('prints a token for a name or an audience and nothing else, lists what there is, and says why there is none', async () => {
    const { signIns, world, seen, folder } = made()
    world.allowed = [at('amazon', AWS, 'sts.amazonaws.com')]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    const at1 = folder('s1')
    expect(await nexgile(at1, 'identity', 'token', '--audience', 'sts.amazonaws.com')).toEqual({ code: 0, out: 'eyJ.amazon.1\n', err: '' })
    expect(await nexgile(at1, 'identity', 'token', '--name=amazon')).toEqual({ code: 0, out: 'eyJ.amazon.1\n', err: '' })
    expect(JSON.parse((await nexgile(at1, 'identity', 'token', '--name', 'amazon', '--json')).out)).toEqual({ token: 'eyJ.amazon.1', name: 'amazon', audience: 'sts.amazonaws.com', expiresAt: 1_800_000_900 })
    expect((await nexgile(at1, 'identity', 'list')).out).toContain('ends in 15 min')
    expect(seen.length).toBe(1)
    // an audience that nobody allowed: the platform says so, and is not asked again for each press
    const refused = { code: 1, out: '', err: `nexgile: ${world.refusal}\n` }
    expect(await nexgile(at1, 'identity', 'token', '--audience', 'somewhere-else')).toEqual(refused)
    expect(await nexgile(at1, 'identity', 'token', '--audience', 'somewhere-else')).toEqual(refused)
    expect(seen.slice(1).map((one) => one.audience)).toEqual(['somewhere-else'])
    expect(await nexgile(at1, 'identity', 'token', '--name', 'google')).toEqual({ code: 1, out: '', err: 'nexgile: This work has no sign-in with the name "google". It has: amazon.\n' })
    // allowed in this moment, before the runner heard of it
    world.allowed.push(at('new', { cloud: 'other' }, 'just-now'))
    expect((await nexgile(at1, 'identity', 'token', '--audience', 'just-now')).out).toMatch(/^eyJ\.new\.\d+\n$/)
  })

  notOnWindows('outside of all this, called wrongly, and with the platform away', async () => {
    expect(await nexgile(null, 'identity', 'list')).toMatchObject({ code: 1, out: '', err: expect.stringContaining('An administrator allows it under Settings, Cloud sign-in') })
    expect(await nexgile('/nowhere', 'identity', 'list')).toMatchObject({ code: 1, out: '' })
    for (const args of [['identity'], ['identity', 'token'], ['identity', 'token', '--audience'], ['identity', 'token', '--audience', 'a', '--name', 'b'], ['identity', 'token', '--name', 'a', '--name', 'b'], ['identity', 'env'], ['identity', 'list', 'x'], ['identity', 'list', '--all'], ['login']]) {
      expect({ args, ...(await nexgile(null, ...args)) }).toMatchObject({ args, code: 2, out: '', err: expect.stringContaining('nexgile identity token --audience') })
    }
    for (const args of [[], ['--help'], ['identity', '--help']]) expect(await nexgile(null, ...args)).toMatchObject({ code: 0, err: '' })
    const { signIns, world, folder } = made()
    world.instead = async () => { throw new PlatformApiError('x', null, undefined, 'away') }
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    expect(await nexgile(folder('s1'), 'identity', 'token', '--audience', 'a')).toEqual({ code: 1, out: '', err: 'nexgile: The platform does not answer right now, so there is no token. Try again in a minute.\n' })
    expect(await nexgile(folder('s1'), 'identity', 'list')).toMatchObject({ code: 1, err: expect.stringContaining('Try again in a minute') })
  })

  notOnWindows('nonsense at the socket gets a refusal and nothing breaks', async () => {
    const { signIns, world, folder } = made()
    world.allowed = [at('amazon', AWS)]
    signIns.onHeartbeat('v1')
    await signIns.turnBegins('s1')
    const say = (line: string) => new Promise<string>((done) => {
      let data = ''
      void Bun.connect({ unix: join(folder('s1'), 'identity.sock'), socket: { open: (s) => { s.write(line) }, data: (_s, d) => { data += d.toString() }, end: () => done(data), close: () => done(data) } })
    })
    for (const line of ['\n', 'x\n', 'null\n', '[]\n', '{"op":"all"}\n', '{"op":"token"}\n', '{"op":"token","audience":7}\n', `${'a'.repeat(5_000)}\n`]) expect(JSON.parse(await say(line))).toEqual({ error: 'bad_request' })
    expect((await nexgile(folder('s1'), 'identity', 'token', '--name', 'amazon')).code).toBe(0)
  })
})

describe('what the work is', () => {
  const source = {
    session: (id: string) => (id === 'gone' ? null : { chat: id === 'side' ? 's1' : id, folder: id === 'nowhere' ? undefined : `/w/${id}`, from: ['person:a', 'task:t'] }),
    thread: (chat: string) => (chat === 's1' ? { threadId: '01K', branch: 'release' } : undefined),
    editorOf: (id: string) => (id === 'ed-1' ? 'p' : null),
    repositoryAt: async (folder: string) => { if (folder === '/w/broken') throw new Error('git'); return folder === '/w/plain' ? null : { id: REPO } },
    repositories: () => [{ id: REPO }],
  }
  test('of a thread, of a side question in it, of a chat, and of an editor', async () => {
    const work = createWorkOf(source)
    const from = ['person:a', 'task:t']
    expect(await work('s1')).toEqual({ thread: '01K', from, repository: { id: REPO, branch: 'release' } })
    expect(await work('side')).toEqual({ thread: '01K', from, repository: { id: REPO, branch: 'release' } })
    expect(await work('chat')).toEqual({ thread: 'chat', from, repository: { id: REPO, branch: null } })
    for (const id of ['plain', 'nowhere', 'broken']) expect(await work(id)).toEqual({ thread: id, from, repository: null })
    expect(await work('gone')).toBeNull()
    expect(await work('ed-1')).toEqual({ thread: null, from: ['person:p'], repository: { id: REPO, branch: null } })
    expect(await createWorkOf({ ...source, repositories: () => [{ id: REPO }, { id: 'b' }] })('ed-1')).toEqual({ thread: null, from: ['person:p'], repository: null })
  })

  test('the name of a session at Amazon has only the signs that it takes', () => {
    expect(awsSessionName('01K/ü b')).toBe('nexgile-01K---b')
    expect(awsSessionName(null)).toBe('nexgile-workspace')
    expect(awsSessionName('x'.repeat(200)).length).toBe(64)
  })

  notOnWindows('a file of variables that is broken or strange gives the socket alone', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ci-'))
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }))
    for (const text of ['', '7', 'null', '{"A":7}']) {
      writeFileSync(join(folder, 'env.json'), text)
      expect(sessionIdentityEnv(folder)).toEqual({ NEXGILE_IDENTITY_SOCKET: join(folder, 'identity.sock') })
    }
  })
})
