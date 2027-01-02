/** The environment of the shell that a chat is used from (CLI-1): what of it the agent's commands get, and when. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { SessionManager, createManagedSession } from './SessionManager'
import { offerShippedTools } from '../runtime/shipped-tools'
import { agentShellEnv, appsSecrets, beginTurnShell, shellEnvOf } from './session-manager/shell-env'
import { sessionSecretMask } from '@nexgile/shared/agent/secret-output'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

describe('the environment of a chat’s shell', () => {
  let root: string
  let sm: SessionManager
  let released: string[]

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'shell-env-'))
    sm = new SessionManager()
    released = []
    ;(sm as Any).disposeManagedAgentRuntime = async (managed: Any, reason: string) => { released.push(reason); managed.agent = null }
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function chat(id: string, fields: Record<string, unknown> = {}) {
    const managed: Any = createManagedSession({ id, name: 't' }, { id: 'ws', name: 'T', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.agent = {}
    Object.assign(managed, fields)
    ;(sm as Any).sessions.set(id, managed)
    return managed
  }

  it('gives what the person set for their work, and nothing that decides which model answers or who we are', () => {
    expect(shellEnvOf({
      PATH: '/venv/bin:/usr/bin', VIRTUAL_ENV: '/venv', AWS_PROFILE: 'demo', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', EMPTY: '',
      ANTHROPIC_API_KEY: 'a', ANTHROPIC_BASE_URL: 'b', CLAUDE_CODE_OAUTH_TOKEN: 'c', CLAUDE_CONFIG_DIR: 'd', NEXGILE_CONFIG_DIR: 'e', nexgile_server_token: 'f',
      BUN_BE_BUN: '1', ELECTRON_RUN_AS_NODE: '1', 'BASH_FUNC_x%%': '() { :; }', '1BAD': 'g', ZERO: 'a\0b',
    })).toEqual({ PATH: '/venv/bin:/usr/bin', VIRTUAL_ENV: '/venv', AWS_PROFILE: 'demo', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', EMPTY: '' })
  })

  it('makes the agent anew at the next turn when it changed, and leaves it when it is the same', async () => {
    const managed = chat('a')
    const nextTurn = async (env: Record<string, string>) => {
      expect(sm.setSessionShellEnv('a', env)).toBe(true)
      // What runs is not touched before the turn begins
      expect(managed.agent).not.toBeNull()
      await beginTurnShell.call(sm, managed)
      managed.agent ??= { made: agentShellEnv(managed) }
      return managed.agent.made
    }
    expect(await nextTurn({ PATH: '/one' })).toEqual({ PATH: '/one' })
    expect(released).toHaveLength(1)
    expect(await nextTurn({ PATH: '/one', NEXGILE_X: 'left out' })).toEqual({ PATH: '/one' })
    expect(released).toHaveLength(1)
    // A variable that another took the place of, and one that is gone
    expect(await nextTurn({ HOME: '/one' })).toEqual({ HOME: '/one' })
    expect(await nextTurn({})).toEqual({})
    expect(released).toHaveLength(3)
    expect(released.join()).not.toContain('/one')
  })

  it('hides a secret of the shell in what the commands print, and gives it to them', () => {
    const token = 'zq4Kx81mPwV7tL0c' // gitleaks:allow: a made-up value, not a secret (OPS-05)
    const env = agentShellEnv(chat('a', { shellEnv: { PATH: '/bin', NPM_TOKEN: token } }))
    expect(env).toMatchObject({ PATH: '/bin', NPM_TOKEN: token })
    expect(sessionSecretMask(env)!(`NPM_TOKEN=${token}`)).toBe('NPM_TOKEN=[secret NPM_TOKEN]')
    // The same for what the app was started with; of that only the secrets are named, the rest comes by itself
    const apps = appsSecrets({ PATH: '/bin', GITHUB_TOKEN: token, LANG: 'C' })
    expect(apps.GITHUB_TOKEN).toBe(token)
    expect('PATH' in apps || 'LANG' in apps).toBe(false)
    expect(sessionSecretMask(apps)!(`a ${token} b`)).toBe('a [secret GITHUB_TOKEN] b')
  })

  it('does nothing to a chat that no terminal uses', async () => {
    const managed = chat('a')
    await beginTurnShell.call(sm, managed)
    expect(released).toEqual([])
    expect(agentShellEnv(managed)).toEqual({})
  })

  it('keeps the commands that ship with the agent first in the PATH of the terminal', () => {
    const kept = process.env.NEXGILE_TOOLS_PATH
    try {
      delete process.env.NEXGILE_TOOLS_PATH
      expect(agentShellEnv(chat('a', { shellEnv: { PATH: '/venv/bin' } }))).toEqual({ PATH: '/venv/bin' })
      process.env.NEXGILE_TOOLS_PATH = '/app/bin'
      expect(agentShellEnv(chat('a', { shellEnv: { PATH: '/venv/bin' } }))).toEqual({ PATH: `/app/bin${delimiter}/venv/bin` })
      expect(agentShellEnv(chat('a', { shellEnv: { Path: 'C:\\Windows' } }))).toEqual({ Path: `/app/bin${delimiter}C:\\Windows` })
      // Without one of its own it has ours, in which they are first already
      expect(agentShellEnv(chat('a', { shellEnv: { LANG: 'C' } }))).toEqual({ LANG: 'C' })
    } finally {
      if (kept === undefined) delete process.env.NEXGILE_TOOLS_PATH
      else process.env.NEXGILE_TOOLS_PATH = kept
    }
  })

  it('offers uv and the runtime that came along, and the uv of the PATH where none did', () => {
    const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)
    const bin = join(root, 'resources', 'bin')
    const own = join(bin, `${process.platform}-${process.arch}`)
    const bare: NodeJS.ProcessEnv = { PATH: '/usr/bin' }
    expect(offerShippedTools({ base: root, scripts: '/scripts' }, bare)).toBe(false)
    expect(bare).toEqual({ PATH: [bin, own, '/usr/bin'].join(delimiter), NEXGILE_TOOLS_PATH: [bin, own].join(delimiter), NEXGILE_RESOURCES_BASE: root, NEXGILE_SCRIPTS: '/scripts', NEXGILE_UV: 'uv' })
    for (const [folder, name] of [[own, exe('uv')], [join(root, 'vendor', 'bun'), exe('bun')]] as const) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, name), '')
    }
    const env: NodeJS.ProcessEnv = {}
    expect(offerShippedTools({ base: root, scripts: '/scripts' }, env)).toBe(true)
    expect(env).toMatchObject({ PATH: [bin, own].join(delimiter), NEXGILE_UV: join(own, exe('uv')), NEXGILE_BUN: join(root, 'vendor', 'bun', exe('bun')) })
  })

  it('knows no chat that is not there', () => {
    expect(sm.setSessionShellEnv('nobody', { PATH: '/one' })).toBe(false)
  })
})
