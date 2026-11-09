import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import { isNotificationKind, resolveNotificationTypeSettings } from '../notification-types.ts'

const STORAGE_MODULE_PATH = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href

describe('resolveNotificationTypeSettings', () => {
  it('turns every type on unless it was explicitly turned off', () => {
    expect(resolveNotificationTypeSettings(undefined)).toEqual({ needsInput: true, success: true, failure: true })
    expect(resolveNotificationTypeSettings({ success: false, failure: 'no', other: false }))
      .toEqual({ needsInput: true, success: false, failure: true })
  })

  it('recognises only the three types', () => {
    expect(isNotificationKind('needsInput')).toBe(true)
    expect(isNotificationKind('failure')).toBe(true)
    expect(isNotificationKind('message')).toBe(false)
    expect(isNotificationKind(undefined)).toBe(false)
  })
})

describe('notification type preferences', () => {
  it('switches each type on its own, and the master switch gates all of them', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-notification-types-'))
    const configPath = join(configDir, 'config.json')
    writeFileSync(configPath, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
    // storage resolves CONFIG_DIR at import, so run it in a subprocess pointed at the temp folder
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import * as s from '${STORAGE_MODULE_PATH}'
       const out = []
       out.push(s.getNotificationTypeSettings())
       s.setNotificationTypeEnabled('success', false)
       out.push(s.getNotificationTypeSettings())
       out.push(['needsInput', 'success', 'failure'].map(k => s.isNotificationKindEnabled(k)))
       s.setNotificationsEnabled(false)
       out.push(['needsInput', 'success', 'failure'].map(k => s.isNotificationKindEnabled(k)))
       s.setNotificationsEnabled(true)
       s.setNotificationTypeEnabled('success', true)
       s.setNotificationTypeEnabled('failure', false)
       out.push(s.getNotificationTypeSettings())
       let threw = false
       try { s.setNotificationTypeEnabled('bogus', false) } catch { threw = true }
       out.push(threw)
       console.log(JSON.stringify(out))`,
    ], {
      env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (run.exitCode !== 0) {
      throw new Error(`subprocess failed (exit ${run.exitCode})\nstderr:\n${run.stderr.toString()}`)
    }
    const lines = run.stdout.toString().trim().split('\n')
    expect(JSON.parse(lines[lines.length - 1]!)).toEqual([
      { needsInput: true, success: true, failure: true },
      { needsInput: true, success: false, failure: true },
      [true, false, true],
      [false, false, false],
      { needsInput: true, success: true, failure: false },
      true,
    ])
    // Persisted in config.json for the next launch
    expect(JSON.parse(readFileSync(configPath, 'utf-8')).notificationTypes).toEqual({ needsInput: true, success: true, failure: false })
  })
})
