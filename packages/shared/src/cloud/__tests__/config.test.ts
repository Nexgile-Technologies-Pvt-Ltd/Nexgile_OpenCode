/**
 * HND-03 step 2: the Cloud address. `parseCloudAddress` accepts https:// and loopback http://, keeps the origin, and
 * refuses the rest with a reason; `resolveCloudAddress` puts the Settings field over NEXGILE_CLOUD_URL; the stored
 * value (config.json `cloud.address`) round-trips through getCloudSettings/setCloudSettings in a real config folder.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cloudApiResource, cloudMcpUrl, parseCloudAddress, resolveCloudAddress } from '../config'

describe('parseCloudAddress', () => {
  it.each([
    ['https://cloud.example.com', 'https://cloud.example.com'],
    ['  https://cloud.example.com/  ', 'https://cloud.example.com'],
    ['https://cloud.example.com/projects/x?y=1#z', 'https://cloud.example.com'],
    ['https://cloud.example.com:8443', 'https://cloud.example.com:8443'],
    ['http://localhost:5180', 'http://localhost:5180'],
    ['http://127.0.0.1:4100/', 'http://127.0.0.1:4100'],
    ['HTTP://LOCALHOST:5180', 'http://localhost:5180'],
  ])('accepts %s as %s', (raw, address) => {
    expect(parseCloudAddress(raw)).toEqual({ ok: true, address })
  })

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['cloud.example.com', 'invalid'],
    ['http://cloud.example.com', 'not_https'],
    ['http://localhost.evil.example', 'not_https'],
    ['http://127.1:5180', 'not_https'],
    ['http://[::1]:5180', 'not_https'],
    ['ftp://cloud.example.com', 'invalid'],
    ['javascript:alert(1)', 'not_https'],
    ['file:///etc/passwd', 'not_https'],
    ['https://user:pass@cloud.example.com', 'has_credentials'],
  ])('refuses %j (%s) with a message', (raw, problem) => {
    const parsed = parseCloudAddress(raw)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) {
      expect(parsed.problem).toBe(problem as never)
      expect(parsed.message.length).toBeGreaterThan(10)
    }
  })
})

describe('resolveCloudAddress', () => {
  it('has no address with neither the field nor the environment (no default before OPS-02)', () => {
    expect(resolveCloudAddress({ env: {} })).toEqual({ address: null, source: 'none' })
  })

  it('takes NEXGILE_CLOUD_URL', () => {
    expect(resolveCloudAddress({ env: { NEXGILE_CLOUD_URL: 'http://localhost:5180/' } })).toEqual({
      address: 'http://localhost:5180', source: 'environment', environment: 'http://localhost:5180',
    })
  })

  it('puts the Settings field over the environment', () => {
    expect(resolveCloudAddress({ settings: 'https://cloud.example.com', env: { NEXGILE_CLOUD_URL: 'http://localhost:5180' } })).toEqual({
      address: 'https://cloud.example.com', source: 'settings', environment: 'http://localhost:5180',
    })
  })

  it('skips a refused field value and says why', () => {
    const resolved = resolveCloudAddress({ settings: 'http://cloud.example.com', env: { NEXGILE_CLOUD_URL: 'http://localhost:5180' } })
    expect(resolved.address).toBe('http://localhost:5180')
    expect(resolved.problem?.from).toBe('settings')
  })

  it('reports a refused environment value', () => {
    const resolved = resolveCloudAddress({ env: { NEXGILE_CLOUD_URL: 'http://cloud.example.com' } })
    expect(resolved.address).toBeNull()
    expect(resolved.problem?.from).toBe('environment')
  })

  it('gives the MCP endpoint and the API resource', () => {
    expect(cloudMcpUrl('http://localhost:5180')).toBe('http://localhost:5180/mcp')
    expect(cloudApiResource('https://cloud.example.com')).toBe('https://cloud.example.com/api')
  })
})

describe('getCloudSettings / setCloudSettings', () => {
  const STORAGE = pathToFileURL(join(import.meta.dir, '..', '..', 'config', 'storage.ts')).href

  function run(configDir: string, code: string): string {
    const result = Bun.spawnSync([process.execPath, '--eval', `import { getCloudSettings, setCloudSettings } from '${STORAGE}'; ${code}`], {
      env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (result.exitCode !== 0) throw new Error(`subprocess failed (exit ${result.exitCode})\n${result.stderr.toString()}`)
    return result.stdout.toString().trim()
  }

  it('keeps the origin in config.json, refuses an unusable address and removes an empty one', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'hnd03-cloud-settings-'))
    const configPath = join(configDir, 'config.json')
    writeFileSync(configPath, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, llmConnections: [] }))
    const out = run(configDir, [
      "console.log(JSON.stringify(getCloudSettings()))",
      "console.log(JSON.stringify(setCloudSettings({ address: 'https://cloud.example.com/app' })))",
      "try { setCloudSettings({ address: 'http://cloud.example.com' }); console.log('kept') } catch (e) { console.log('refused') }",
      "console.log(JSON.stringify(getCloudSettings()))",
    ].join(';'))
    expect(out.split('\n')).toEqual(['{}', '{"address":"https://cloud.example.com"}', 'refused', '{"address":"https://cloud.example.com"}'])
    expect(JSON.parse(readFileSync(configPath, 'utf-8')).cloud).toEqual({ address: 'https://cloud.example.com' })
    run(configDir, "setCloudSettings({ address: '' })")
    expect(JSON.parse(readFileSync(configPath, 'utf-8')).cloud).toBeUndefined()
  })
})
