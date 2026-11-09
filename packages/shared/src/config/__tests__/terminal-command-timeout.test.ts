import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const STORAGE_MODULE_PATH = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href

/** Runs a script against the real storage module with its own config dir (CONFIG_DIR is resolved at import). */
function runWithConfigDir(configDir: string, script: string): string[] {
  const run = Bun.spawnSync([process.execPath, '--eval', script], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (run.exitCode !== 0) {
    throw new Error(`subprocess failed (exit ${run.exitCode})\nstderr:\n${run.stderr.toString()}`)
  }
  return run.stdout.toString().trim().split('\n')
}

describe('terminal command timeout setting (KR-44)', () => {
  it('reads the default, a stored limit, and "off"; bad stored values fall back to the default', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'craft-agent-config-cmd-timeout-'))
    const values = [undefined, 3, 600, 0, 601, -1, 2.5, '30']
    const lines = runWithConfigDir(configDir, `
      import { writeFileSync } from 'fs'
      import { getTerminalCommandTimeoutSeconds } from '${STORAGE_MODULE_PATH}'
      for (const terminalCommandTimeoutSeconds of ${JSON.stringify(values.map(v => v ?? null))}) {
        writeFileSync(${JSON.stringify(join(configDir, 'config.json'))}, JSON.stringify({
          workspaces: [], activeWorkspaceId: null, activeSessionId: null,
          ...(terminalCommandTimeoutSeconds === null ? {} : { terminalCommandTimeoutSeconds }),
        }))
        console.log(String(getTerminalCommandTimeoutSeconds()))
      }`)
    expect(lines).toEqual(['120', '3', '600', 'null', '120', '120', '120', '120'])
  })

  it('persists a limit and "off" in config.json, and rejects values outside 1–600 seconds', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'craft-agent-config-cmd-timeout-'))
    const configFile = join(configDir, 'config.json')
    const lines = runWithConfigDir(configDir, `
      import { writeFileSync } from 'fs'
      import { getTerminalCommandTimeoutSeconds, setTerminalCommandTimeoutSeconds } from '${STORAGE_MODULE_PATH}'
      writeFileSync(${JSON.stringify(configFile)}, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
      setTerminalCommandTimeoutSeconds(45)
      console.log(String(getTerminalCommandTimeoutSeconds()))
      setTerminalCommandTimeoutSeconds(null)
      console.log(String(getTerminalCommandTimeoutSeconds()))
      for (const bad of [0, 601, 1.5]) {
        try { setTerminalCommandTimeoutSeconds(bad); console.log('accepted') } catch { console.log('rejected') }
      }
      console.log(String(getTerminalCommandTimeoutSeconds()))`)
    expect(lines).toEqual(['45', 'null', 'rejected', 'rejected', 'rejected', 'null'])
    expect(JSON.parse(readFileSync(configFile, 'utf-8')).terminalCommandTimeoutSeconds).toBe(0)
  })
})

describe('default terminal profile setting (#32)', () => {
  it('persists a profile, switches back to Automatic, and ignores unknown ids', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'craft-agent-config-terminal-profile-'))
    const configFile = join(configDir, 'config.json')
    const lines = runWithConfigDir(configDir, `
      import { writeFileSync } from 'fs'
      import { getDefaultTerminalProfileId, setDefaultTerminalProfileId } from '${STORAGE_MODULE_PATH}'
      writeFileSync(${JSON.stringify(configFile)}, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
      console.log(String(getDefaultTerminalProfileId()))
      setDefaultTerminalProfileId('wsl')
      console.log(String(getDefaultTerminalProfileId()))
      try { setDefaultTerminalProfileId('fish'); console.log('accepted') } catch { console.log('rejected') }
      setDefaultTerminalProfileId(null)
      console.log(String(getDefaultTerminalProfileId()))
      writeFileSync(${JSON.stringify(configFile)}, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, defaultTerminalProfile: 'nope' }))
      console.log(String(getDefaultTerminalProfileId()))`)
    expect(lines).toEqual(['null', 'wsl', 'rejected', 'null', 'null'])
    expect(JSON.parse(readFileSync(configFile, 'utf-8')).defaultTerminalProfile).toBe('nope')
  })
})
