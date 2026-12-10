/**
 * Issue #7: settings left over from the removed remote-server, server-mode and
 * messaging features are cleared once at startup (main/removed-surfaces.ts).
 *
 * Each case runs in a subprocess with its own NEXGILE_CONFIG_DIR, because the
 * config paths are fixed when packages/shared/src/config/paths.ts first loads.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const MODULE_URL = pathToFileURL(join(import.meta.dir, '..', 'removed-surfaces.ts')).href
const CREDENTIALS_URL = pathToFileURL(
  join(import.meta.dir, '..', '..', '..', '..', '..', 'packages', 'shared', 'src', 'credentials', 'index.ts'),
).href

function makeConfigDir(): { configDir: string; localRoot: string } {
  const configDir = mkdtempSync(join(tmpdir(), 'nexgile-removed-surfaces-'))
  const localRoot = join(configDir, 'workspaces', 'local')
  mkdirSync(localRoot, { recursive: true })
  writeFileSync(
    join(localRoot, 'config.json'),
    JSON.stringify({ id: 'ws-local', name: 'Local', slug: 'local', createdAt: 1, updatedAt: 1 }),
  )
  return { configDir, localRoot }
}

function writeConfig(configDir: string, config: Record<string, unknown>) {
  writeFileSync(join(configDir, 'config.json'), JSON.stringify(config, null, 2))
}

function readConfig(configDir: string): any {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
}

/** Runs `script` (an async function body) in a fresh Bun process pointed at configDir. */
function run(configDir: string, script: string): any {
  const proc = Bun.spawnSync([
    process.execPath,
    '--eval',
    `
      import { cleanUpRemovedSurfaces } from '${MODULE_URL}'
      import { getCredentialManager } from '${CREDENTIALS_URL}'
      const logs = []
      const log = { info: (...a) => logs.push(['info', a.join(' ')]), warn: (...a) => logs.push(['warn', a.join(' ')]) }
      const out = await (async () => { ${script} })()
      console.log('RESULT:' + JSON.stringify({ out, logs }))
    `,
  ], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const stdout = proc.stdout.toString()
  if (proc.exitCode !== 0) {
    throw new Error(`subprocess failed (exit ${proc.exitCode})\n${stdout}\n${proc.stderr.toString()}`)
  }
  const line = stdout.split('\n').find(l => l.startsWith('RESULT:'))
  if (!line) throw new Error(`no result line in output:\n${stdout}`)
  return JSON.parse(line.slice('RESULT:'.length))
}

describe('cleanUpRemovedSurfaces', () => {
  it('removes remote-server workspaces, keeps a backup and fixes the active workspace', () => {
    const { configDir, localRoot } = makeConfigDir()
    const remote = {
      id: 'ws-remote',
      name: 'Remote',
      rootPath: join(configDir, 'remote-placeholder'),
      createdAt: 2,
      remoteServer: { url: 'wss://example.invalid:9100', token: 'secret-token', remoteWorkspaceId: 'abc' },
    }
    writeConfig(configDir, {
      workspaces: [{ id: 'ws-local', name: 'Local', rootPath: localRoot, createdAt: 1 }, remote],
      activeWorkspaceId: 'ws-remote',
      activeSessionId: null,
      serverConfig: { enabled: true, port: 9100, token: 'server-token' },
      allowRemoteEvaluate: true,
    })

    const { out, logs } = run(configDir, 'return await cleanUpRemovedSurfaces(log)')

    expect(out).toEqual({ removedRemoteWorkspaces: 1, removedServerConfig: true, removedMessagingCredentials: 0 })
    const config = readConfig(configDir)
    expect(config.workspaces.map((w: any) => w.id)).toEqual(['ws-local'])
    expect(config.activeWorkspaceId).toBe('ws-local')
    expect('serverConfig' in config).toBe(false)
    expect('allowRemoteEvaluate' in config).toBe(false)

    const backup = JSON.parse(readFileSync(join(configDir, 'removed-remote-workspaces.json'), 'utf-8'))
    expect(backup).toHaveLength(1)
    expect(backup[0].id).toBe('ws-remote')
    expect(backup[0].remoteServer.url).toBe('wss://example.invalid:9100')
    expect(typeof backup[0].removedAt).toBe('string')
    expect(logs.filter((l: string[]) => l[0] === 'warn')).toEqual([])
  })

  it('keeps a cloud workspace (HND-05) and removes a remote-server one, and one that has both', () => {
    const { configDir, localRoot } = makeConfigDir()
    const cloudRoot = join(configDir, 'workspaces', 'hello-world')
    mkdirSync(cloudRoot, { recursive: true })
    writeFileSync(join(cloudRoot, 'config.json'), JSON.stringify({ id: 'ws-cloud', name: 'hello-world', slug: 'hello-world', createdAt: 3, updatedAt: 3 }))
    const cloud = { apiUrl: 'https://code.nexgile.example', orgId: '01936f3c-7a2b-7c4d-8e5f-60718293a4b1', orgName: 'Acme Dev', workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1' }
    const remoteServer = { url: 'wss://example.invalid:9100', token: 'secret-token', remoteWorkspaceId: 'abc' }
    writeConfig(configDir, {
      workspaces: [
        { id: 'ws-local', name: 'Local', rootPath: localRoot, createdAt: 1 },
        { id: 'ws-remote', name: 'Remote', rootPath: join(configDir, 'remote-placeholder'), createdAt: 2, remoteServer },
        { id: 'ws-cloud', name: 'hello-world', rootPath: cloudRoot, createdAt: 3, cloud },
        { id: 'ws-both', name: 'Both', rootPath: join(configDir, 'both-placeholder'), createdAt: 4, remoteServer, cloud },
      ],
      activeWorkspaceId: 'ws-cloud',
      activeSessionId: null,
    })

    const { out } = run(configDir, 'return await cleanUpRemovedSurfaces(log)')

    expect(out.removedRemoteWorkspaces).toBe(2)
    const config = readConfig(configDir)
    expect(config.workspaces.map((w: any) => w.id)).toEqual(['ws-local', 'ws-cloud'])
    expect(config.workspaces[1].cloud).toEqual(cloud)
    expect(config.activeWorkspaceId).toBe('ws-cloud')
    const backup = JSON.parse(readFileSync(join(configDir, 'removed-remote-workspaces.json'), 'utf-8'))
    expect(backup.map((w: any) => w.id)).toEqual(['ws-remote', 'ws-both'])
  })

  it('deletes stored messaging tokens and leaves other credentials alone', () => {
    const { configDir, localRoot } = makeConfigDir()
    writeConfig(configDir, {
      workspaces: [{ id: 'ws-local', name: 'Local', rootPath: localRoot, createdAt: 1 }],
      activeWorkspaceId: 'ws-local',
      activeSessionId: null,
    })

    const { out } = run(configDir, `
      const m = getCredentialManager()
      await m.set({ type: 'messaging_bearer', workspaceId: 'ws-local', name: 'telegram' }, { value: 'bot-token' })
      await m.set({ type: 'messaging_bearer', workspaceId: 'ws-local', name: 'lark' }, { value: 'lark-secret' })
      await m.set({ type: 'llm_api_key', connectionSlug: 'deepseek' }, { value: 'sk-keep' })
      const result = await cleanUpRemovedSurfaces(log)
      const left = await m.list({ type: 'messaging_bearer' })
      const kept = await m.get({ type: 'llm_api_key', connectionSlug: 'deepseek' })
      return { result, left: left.length, kept: kept?.value ?? null }
    `)

    expect(out.result.removedMessagingCredentials).toBe(2)
    expect(out.left).toBe(0)
    expect(out.kept).toBe('sk-keep')
  })

  it('does nothing (and writes no backup) for a config without removed settings', () => {
    const { configDir, localRoot } = makeConfigDir()
    writeConfig(configDir, {
      workspaces: [{ id: 'ws-local', name: 'Local', rootPath: localRoot, createdAt: 1 }],
      activeWorkspaceId: 'ws-local',
      activeSessionId: null,
    })
    const before = readFileSync(join(configDir, 'config.json'), 'utf-8')

    const { out, logs } = run(configDir, 'return await cleanUpRemovedSurfaces(log)')

    expect(out).toEqual({ removedRemoteWorkspaces: 0, removedServerConfig: false, removedMessagingCredentials: 0 })
    expect(readFileSync(join(configDir, 'config.json'), 'utf-8')).toBe(before)
    expect(existsSync(join(configDir, 'removed-remote-workspaces.json'))).toBe(false)
    expect(logs).toEqual([])
  })

  it('appends to an existing backup instead of overwriting it', () => {
    const { configDir, localRoot } = makeConfigDir()
    writeFileSync(
      join(configDir, 'removed-remote-workspaces.json'),
      JSON.stringify([{ id: 'older', removedAt: '2026-01-01T00:00:00.000Z' }]),
    )
    writeConfig(configDir, {
      workspaces: [
        { id: 'ws-local', name: 'Local', rootPath: localRoot, createdAt: 1 },
        { id: 'ws-remote-2', name: 'R2', rootPath: join(configDir, 'r2'), createdAt: 3, remoteServer: { url: 'ws://x', token: 't', remoteWorkspaceId: 'y' } },
      ],
      activeWorkspaceId: 'ws-local',
      activeSessionId: null,
    })

    run(configDir, 'return await cleanUpRemovedSurfaces(log)')

    const backup = JSON.parse(readFileSync(join(configDir, 'removed-remote-workspaces.json'), 'utf-8'))
    expect(backup.map((w: any) => w.id)).toEqual(['older', 'ws-remote-2'])
    expect(readConfig(configDir).activeWorkspaceId).toBe('ws-local')
  })
})
