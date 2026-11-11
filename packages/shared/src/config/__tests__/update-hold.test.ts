import { describe, expect, it } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const STORAGE_MODULE_PATH = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href

describe('update hold (installing an earlier version, issue #1)', () => {
  it('stores, reads back and clears the held release in config.json', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-config-update-hold-'))
    writeFileSync(join(configDir, 'config.json'), JSON.stringify({
      workspaces: [], activeWorkspaceId: null, activeSessionId: null,
    }))
    // storage resolves CONFIG_DIR at import, so run in a subprocess pointed at the temp dir
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { readFileSync } from 'fs'
       import { getUpdateHoldVersion, setUpdateHoldVersion, clearUpdateHoldVersion } from '${STORAGE_MODULE_PATH}'
       const onDisk = () => JSON.parse(readFileSync(${JSON.stringify(join(configDir, 'config.json'))}, 'utf-8')).updateHoldVersion ?? 'none'
       console.log(String(getUpdateHoldVersion()))
       setUpdateHoldVersion('0.16.0')
       console.log(getUpdateHoldVersion(), onDisk())
       clearUpdateHoldVersion()
       console.log(String(getUpdateHoldVersion()), onDisk())`,
    ], {
      env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (run.exitCode !== 0) {
      throw new Error(`subprocess failed (exit ${run.exitCode})\nstderr:\n${run.stderr.toString()}`)
    }
    expect(run.stdout.toString().trim().split('\n')).toEqual(['null', '0.16.0 0.16.0', 'null none'])
  })
})
