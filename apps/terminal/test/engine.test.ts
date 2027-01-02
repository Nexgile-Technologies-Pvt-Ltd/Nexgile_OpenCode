import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ENGINE_PROTOCOL, engineDir, readEndpoint } from '@nexgile/server-core/bootstrap/engine-endpoint'
import type { LlmConnectionWithStatus } from '@nexgile/shared/config/llm-connections'
import { findConfigPlace } from '../src/engine/config-dir'
import { choicesOf, findModel, keysInEnv, offered, useKeyOfEnv, withoutTakenKeys } from '../src/engine/models'
import { engineEnv, installedLib, openEngine, proxyOf } from '../src/engine/start'
import type { EngineApi } from '../src/engine/connection'
import { serverOf } from '../src/commands/mcp'
import { reportOf } from '../src/commands/doctor'
import { folderOf, readBranch } from '../src/here'
import { hasBrowser, openPage } from '../src/page'
import { plain } from '../src/screen/text'

let root = ''
let other: ReturnType<typeof Bun.spawn> | null = null
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'nexgile-engine-')) })
afterEach(() => { other?.kill(); other = null; rmSync(root, { recursive: true, force: true }) })

/** Says that an engine answers at `url`, which another process of this computer is. */
function says(at: { kind: 'desktop' | 'terminal'; version: string; protocol?: number }): void {
  other ??= Bun.spawn([process.execPath, '-e', 'await Bun.sleep(60_000)'])
  mkdirSync(engineDir(root), { recursive: true })
  writeFileSync(join(engineDir(root), 'here.json'), JSON.stringify({ protocol: ENGINE_PROTOCOL, url: 'ws://127.0.0.1:1', token: 'a'.repeat(32), startedAt: 1, pid: other.pid, ...at }))
}

describe('where the program keeps its files', () => {
  it('takes the folder of the desktop app, and one that a person names before all', () => {
    const home = join(root, 'home')
    mkdirSync(home)
    expect(findConfigPlace({ HOME: home })).toEqual({ dir: join(home, '.nexgile-opencode'), isTemporary: false })
    expect(findConfigPlace({ HOME: home, NEXGILE_CONFIG_DIR: join(root, 'own') })).toEqual({ dir: join(root, 'own'), isTemporary: false })
    // Looking leaves nothing behind
    expect(readdirSync(home)).toEqual([])
  })

  it('takes a temporary one where no home folder is, and never another one than was named', () => {
    const tmp = join(root, 'tmp')
    mkdirSync(tmp)
    const found = findConfigPlace({ TMPDIR: tmp }, '/nonexistent')
    expect(found?.isTemporary).toBe(true)
    expect(found?.dir.startsWith(join(tmp, 'nexgile-'))).toBe(true)
    expect(findConfigPlace({ TMPDIR: tmp }, '/')?.isTemporary).toBe(true)
    writeFileSync(join(root, 'file'), '')
    expect(findConfigPlace({ NEXGILE_CONFIG_DIR: join(root, 'file', 'x') })).toBeNull()
  })
})

describe('the engine', () => {
  it('sees what is the same for every terminal, and no key that stands in one of them', () => {
    expect(engineEnv({ HOME: '/home/a', PATH: '/bin', LC_ALL: 'C', NEXGILE_CONFIG_DIR: '/x', https_proxy: 'http://p', ANTHROPIC_API_KEY: 'k', AWS_SECRET_ACCESS_KEY: 'k', GITHUB_TOKEN: 'k', Path: 'C:\\' }))
      .toEqual({ HOME: '/home/a', PATH: '/bin', LC_ALL: 'C', NEXGILE_CONFIG_DIR: '/x', https_proxy: 'http://p', Path: 'C:\\' })
  })

  it('uses the proxy that was set in the app', () => {
    expect(proxyOf(root)).toEqual({})
    writeFileSync(join(root, 'config.json'), JSON.stringify({ networkProxy: { enabled: true, httpsProxy: 'http://proxy.test:3128', noProxy: 'localhost' } }))
    expect(proxyOf(root)).toEqual({ HTTPS_PROXY: 'http://proxy.test:3128', https_proxy: 'http://proxy.test:3128', NO_PROXY: 'localhost', no_proxy: 'localhost' })
    writeFileSync(join(root, 'config.json'), JSON.stringify({ networkProxy: { enabled: false, httpsProxy: 'http://proxy.test:3128' } }))
    expect(proxyOf(root)).toEqual({})
  })

  it('is not spoken to in words of another time, and says which of the two is old', async () => {
    const open = (kind: 'desktop' | 'terminal', protocol: number) => { says({ kind, version: '9.9.9', protocol }); return openEngine({ configDir: root, launch: { command: 'false', args: [], env: {} } }) }
    expect(await open('desktop', ENGINE_PROTOCOL)).toMatchObject({ version: '9.9.9' })
    expect(await open('desktop', ENGINE_PROTOCOL + 1).catch((error: unknown) => error)).toMatchObject({ problem: 'program-too-old' })
    expect(await open('desktop', ENGINE_PROTOCOL - 1).catch((error: unknown) => error)).toMatchObject({ problem: 'desktop-too-old' })
    expect(await open('terminal', ENGINE_PROTOCOL - 1).catch((error: unknown) => error)).toMatchObject({ problem: 'engine-too-old' })
  })

  it('is started anew where the one that is named does not answer, with the proxy of the app', async () => {
    says({ kind: 'terminal', version: 'hangs' })
    writeFileSync(join(root, 'config.json'), JSON.stringify({ networkProxy: { enabled: true, httpsProxy: 'http://proxy.test:3128' } }))
    const engine = join(root, 'engine.ts')
    writeFileSync(engine, `import { publishEndpoint } from ${JSON.stringify(Bun.resolveSync('@nexgile/server-core/bootstrap/engine-endpoint', import.meta.dir))}
      publishEndpoint({ kind: 'terminal', url: 'ws://127.0.0.1:2', token: 'b'.repeat(32), version: process.env.HTTPS_PROXY ?? 'none' }, process.env.NEXGILE_CONFIG_DIR)
      await Bun.sleep(3_000)`)
    const found = await openEngine({ configDir: root, launch: { command: process.execPath, args: ['run', engine], env: {} }, timeoutMs: 20_000, isSilent: (at) => at.version === 'hangs' })
    expect(found).toMatchObject({ url: 'ws://127.0.0.1:2', version: 'http://proxy.test:3128' })
    process.kill(readEndpoint(root)!.pid)
  }, 30_000)

  it('is the one beside the program where it was installed, and the one of the checkout elsewhere', () => {
    mkdirSync(join(root, 'bin'))
    mkdirSync(join(root, 'lib'))
    writeFileSync(join(root, 'bin', 'nexgile'), '')
    expect(installedLib(join(root, 'bin', 'nexgile'))).toBeNull()
    writeFileSync(join(root, 'lib', 'version.json'), '{}')
    expect(installedLib(join(root, 'bin', 'nexgile'))?.endsWith('lib')).toBe(true)
  })
})

describe('models', () => {
  const connections = [
    { slug: 'one', name: 'One', isAuthenticated: true, defaultModel: 'made-up-pro', models: [{ id: 'made-up-pro', name: 'Made up Pro' }, { id: 'made-up-flash', name: 'Made up Flash' }] },
    { slug: 'two', name: 'Two', isAuthenticated: true, models: ['made-up-flash', 'other'] },
    { slug: 'three', name: 'Three', isAuthenticated: false, models: ['secret'] },
  ] as unknown as LlmConnectionWithStatus[]
  const choices = choicesOf(connections)

  it('are found by a part of their name when it fits only one', () => {
    expect(choices.map((one) => `${one.connection}/${one.model}`)).toEqual(['one/made-up-pro', 'one/made-up-flash', 'two/made-up-flash', 'two/other'])
    expect(findModel(choices, 'PRO').found?.model).toBe('made-up-pro')
    // The same model at two providers is one: the first has it
    expect(findModel(choices, 'flash').found?.connection).toBe('one')
    expect(findModel(choices, 'two/made-up-flash').found?.connection).toBe('two')
    expect(findModel(choices, 'made')).toMatchObject({ found: null, near: [{ model: 'made-up-pro' }, { model: 'made-up-flash' }, { model: 'made-up-flash' }] })
    expect(findModel(choices, 'secret')).toEqual({ found: null, near: [] })
  })

  it('are only those that the organisation allows', () => {
    const [one, , three] = connections as [LlmConnectionWithStatus, LlmConnectionWithStatus, LlmConnectionWithStatus]
    const left = (connection: LlmConnectionWithStatus, allowedModels?: string[]) => choicesOf([{ ...offered(connection, { allowedModels }), isAuthenticated: true }]).map((choice) => choice.model)
    expect(left(one)).toEqual(['made-up-pro', 'made-up-flash'])
    expect(left(one, ['*flash'])).toEqual(['made-up-flash'])
    expect(left({ ...three, models: undefined, defaultModel: 'secret' } as LlmConnectionWithStatus, ['made-up-pro'])).toEqual([])
  })

  it('take a key from the environment once, and again only when it is another one', async () => {
    const saved: string[] = []
    let known: LlmConnectionWithStatus[] = []
    const api = {
      listLlmConnectionsWithStatus: async () => known,
      saveLlmConnection: async ({ slug, name }: { slug: string; name: string }) => { known = [{ slug, name, isAuthenticated: true } as LlmConnectionWithStatus] },
      setupLlmConnection: async ({ credential }: { credential: string }) => { saved.push(credential); return { success: true } },
      setDefaultLlmConnection: async () => {},
      testLlmConnectionSetup: async () => { throw new Error('A run does not wait for a try') },
    } as unknown as EngineApi
    expect(await useKeyOfEnv(api, root, { DEEPSEEK_API_KEY: 'first' })).toMatchObject({ variable: 'DEEPSEEK_API_KEY' })
    expect(await useKeyOfEnv(api, root, { DEEPSEEK_API_KEY: 'first' })).toBeNull()
    expect(await useKeyOfEnv(api, root, {})).toBeNull()
    expect(await useKeyOfEnv(api, root, { DEEPSEEK_API_KEY: 'second' })).not.toBeNull()
    expect(saved).toEqual(['first', 'second'])
    // Another provider's key changes nothing while a model can be used
    expect(await useKeyOfEnv(api, root, { DEEPSEEK_API_KEY: 'second', OPENAI_API_KEY: 'third' })).toBeNull()
    expect(await Bun.file(join(root, 'terminal', 'keys-of-env.json')).text()).not.toContain('second')
    // The commands of the agent do not get the key that was taken. Every other one, and the same one under another name, is theirs
    expect(withoutTakenKeys(root, { PATH: '/bin', DEEPSEEK_API_KEY: ' second ', OPENAI_API_KEY: 'third', MY_KEY: 'second' })).toEqual({ PATH: '/bin', OPENAI_API_KEY: 'third', MY_KEY: 'second' })
    expect(withoutTakenKeys(root, { DEEPSEEK_API_KEY: 'another' })).toEqual({ DEEPSEEK_API_KEY: 'another' })
    expect(withoutTakenKeys(join(root, 'nowhere'), { DEEPSEEK_API_KEY: 'second' })).toEqual({ DEEPSEEK_API_KEY: 'second' })
    expect(keysInEnv({ GOOGLE_API_KEY: ' k ', OPENAI_API_KEY: '' }).map((one) => [one.provider.id, one.key])).toEqual([['google', 'k']])
  })
})

describe('the folder and its branch', () => {
  it('are read without Git, in a repository, below it, in a second working tree and without one', () => {
    const shop = join(root, 'shop')
    mkdirSync(join(shop, '.git'), { recursive: true })
    mkdirSync(join(shop, 'src', 'deep'), { recursive: true })
    writeFileSync(join(shop, '.git', 'HEAD'), 'ref: refs/heads/feature/voucher\n')
    expect(readBranch(join(shop, 'src', 'deep'))).toBe('feature/voucher')
    writeFileSync(join(shop, '.git', 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n')
    expect(readBranch(shop)).toBe('01234567')
    mkdirSync(join(root, 'second'))
    mkdirSync(join(shop, '.git', 'worktrees', 'second'), { recursive: true })
    writeFileSync(join(shop, '.git', 'worktrees', 'second', 'HEAD'), 'ref: refs/heads/second\n')
    writeFileSync(join(root, 'second', '.git'), `gitdir: ${join(shop, '.git', 'worktrees', 'second')}\n`)
    expect(readBranch(join(root, 'second'))).toBe('second')
    expect(readBranch(root)).toBeNull()
  })

  it('must exist', () => {
    expect(() => folderOf(join(root, 'missing'))).toThrow('There is no folder')
    writeFileSync(join(root, 'file'), '')
    expect(() => folderOf(join(root, 'file'))).toThrow('is no folder')
  })
})

describe('sources, pages and the doctor', () => {
  it('reads a server from words as a shell has them', () => {
    expect(serverOf(['https://mcp.example.test/v1'])).toEqual({ transport: 'http', url: 'https://mcp.example.test/v1', authType: 'none' })
    expect(serverOf(['ROOT=/work', 'npx', '-y', 'server'])).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', 'server'], env: { ROOT: '/work' } })
    expect(() => serverOf([])).toThrow('nexgile mcp add')
    expect(() => serverOf(['https://user:secret@mcp.example.test'])).toThrow('password')
    expect(() => serverOf(['https://mcp.example.test', 'key'])).toThrow('nothing follows')
  })

  it('opens nothing but pages of the web, whatever a source names', async () => {
    for (const url of ['file:///etc/passwd', 'vscode://open?x', 'javascript:1']) await expect(openPage(url)).rejects.toThrow('Only pages of the web are opened.')
  })

  it('opens a page only where the person sits', () => {
    expect(hasBrowser({ DISPLAY: ':0' }, 'linux', false)).toBe(true)
    expect(hasBrowser({}, 'linux', false)).toBe(false)
    expect(hasBrowser({}, 'darwin', false)).toBe(true)
    expect(hasBrowser({ SSH_CONNECTION: 'x' }, 'darwin', false)).toBe(false)
    expect(hasBrowser({ SSH_TTY: '/dev/pts/1', BROWSER: 'w3m' }, 'linux', false)).toBe(true)
  })

  it('says in words how each part is, and not only in a colour', () => {
    expect(reportOf([{ id: 'git', state: 'warn', what: 'Git is not here.', todo: 'Install it.' }, { id: 'model', state: 'bad', what: 'No model is set up.' }]).lines(60).map(plain)).toEqual(['look    Git is not here.', '        Install it.', 'broken  No model is set up.'])
  })
})
