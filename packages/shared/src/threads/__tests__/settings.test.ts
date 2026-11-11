/**
 * THR-01 (#142): the threads.* settings keep the Coding Agent's names, defaults and limits, and
 * are stored in config.json under `threads`.
 *
 * Storage resolves CONFIG_DIR at import, so the storage case runs in a subprocess with its own config dir.
 */

import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import {
  DEFAULT_THREADS_SETTINGS,
  THREADS_SETTING_LIMITS,
  applyThreadsSettingsPatch,
  normalizeThreadsSettings,
} from '../settings.ts'

describe('threads settings', () => {
  it('has the reference names and defaults (threadsLocation does not apply)', () => {
    expect(DEFAULT_THREADS_SETTINGS).toEqual({
      enabled: true,
      maxAtOnce: 3,
      dailyCap: 1000,
      prPollMinutes: 2,
      defaultIsolation: 'worktree',
      exploreOnFirstOpen: true,
      condenseIdle: true,
    })
    expect('threadsLocation' in DEFAULT_THREADS_SETTINGS).toBe(false)
    expect(THREADS_SETTING_LIMITS).toEqual({
      maxAtOnce: { min: 1, max: 64 },
      dailyCap: { min: 1, max: 10_000 },
      prPollMinutes: { min: 1, max: 60 },
    })
  })

  it('fills missing and invalid stored fields from the defaults', () => {
    expect(normalizeThreadsSettings(undefined)).toEqual(DEFAULT_THREADS_SETTINGS)
    expect(normalizeThreadsSettings({ enabled: false, maxAtOnce: 0, dailyCap: 20, defaultIsolation: 'cloud', condenseIdle: 'no' }))
      .toEqual({ ...DEFAULT_THREADS_SETTINGS, enabled: false, dailyCap: 20 })
  })

  it('refuses a patch out of range, of the wrong type or with an unknown name', () => {
    expect(applyThreadsSettingsPatch(DEFAULT_THREADS_SETTINGS, { maxAtOnce: 5 }).maxAtOnce).toBe(5)
    expect(() => applyThreadsSettingsPatch(DEFAULT_THREADS_SETTINGS, { maxAtOnce: 65 })).toThrow()
    expect(() => applyThreadsSettingsPatch(DEFAULT_THREADS_SETTINGS, { prPollMinutes: 1.5 })).toThrow()
    expect(() => applyThreadsSettingsPatch(DEFAULT_THREADS_SETTINGS, { enabled: 'yes' })).toThrow()
    expect(() => applyThreadsSettingsPatch(DEFAULT_THREADS_SETTINGS, { threadsLocation: 'sidebar' })).toThrow()
    expect(() => applyThreadsSettingsPatch(DEFAULT_THREADS_SETTINGS, null)).toThrow()
  })

  it('saves to config.json under `threads` and reads back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-threads-settings-'))
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
    const storage = pathToFileURL(join(import.meta.dir, '..', '..', 'config', 'storage.ts')).href
    const script = `
      const s = await import(${JSON.stringify(storage)})
      const seen = []
      s.onThreadsSettingsChanged(next => seen.push(next.enabled))
      console.log(JSON.stringify(s.getThreadsSettings()))
      s.setThreadsSettings({ enabled: false, maxAtOnce: 4 })
      let refused = false
      try { s.setThreadsSettings({ dailyCap: 0 }) } catch { refused = true }
      console.log(JSON.stringify(s.getThreadsSettings()))
      console.log(JSON.stringify({ refused, seen }))
    `
    const result = Bun.spawnSync([process.execPath, '--eval', script], {
      env: { ...process.env, NEXGILE_CONFIG_DIR: dir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    const [before, after, outcome] = result.stdout.toString().trim().split('\n').map(l => JSON.parse(l))
    expect(before).toEqual(DEFAULT_THREADS_SETTINGS)
    expect(after).toEqual({ ...DEFAULT_THREADS_SETTINGS, enabled: false, maxAtOnce: 4 })
    expect(outcome).toEqual({ refused: true, seen: [false] })
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf-8')).threads).toEqual(after)
  })
})
