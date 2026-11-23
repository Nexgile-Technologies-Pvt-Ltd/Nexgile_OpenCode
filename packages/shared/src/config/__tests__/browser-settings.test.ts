/**
 * BRW-01 (#127): Settings > Browser. The switches persist and change what the agent gets, a
 * project's `.nexgile/browser.json` has no effect until approved (and lapses when it changes), and
 * test-account secrets and saved sign-ins live in the credential store.
 *
 * Storage resolves CONFIG_DIR at import, so each case runs in a subprocess with its own config dir.
 */

import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import { agentSessionsOpenInWindow, DEFAULT_BROWSER_SETTINGS, normalizeBrowserSettings } from '../browser-settings.ts'

const here = (file: string) => pathToFileURL(join(import.meta.dir, '..', file)).href
const STORAGE = here('storage.ts')
const APPROVAL = here('browser-project-approval.ts')
const TRUSTED = here('trusted-folders.ts')
const CREDENTIALS = here('browser-credentials.ts')
const PROMPT = pathToFileURL(join(import.meta.dir, '..', '..', 'prompts', 'system.ts')).href

function freshConfigDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-browser-settings-'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
  return dir
}

function run(configDir: string, script: string): string[] {
  const result = Bun.spawnSync([process.execPath, '--eval', script], {
    // Isolate the legacy credential migration as well as config.json. A test
    // must never import the current user's OS-protected credential store.
    env: { ...process.env, NEXGILE_CONFIG_DIR: configDir, HOME: configDir, USERPROFILE: configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0) throw new Error(`subprocess failed (exit ${result.exitCode})\n${result.stderr.toString()}`)
  return result.stdout.toString().trim().split('\n')
}

describe('browser settings schema', () => {
  it('fills missing and invalid fields from the defaults', () => {
    expect(normalizeBrowserSettings(undefined)).toEqual(DEFAULT_BROWSER_SETTINGS)
    expect(normalizeBrowserSettings({ showActions: false, window: 'no' })).toEqual({ ...DEFAULT_BROWSER_SETTINGS, showActions: false })
  })

  it('opens the agent\'s sessions in their own window only with a window and no inline panel', () => {
    expect(agentSessionsOpenInWindow(DEFAULT_BROWSER_SETTINGS)).toBe(false)
    expect(agentSessionsOpenInWindow({ ...DEFAULT_BROWSER_SETTINGS, inlinePanel: false })).toBe(true)
    expect(agentSessionsOpenInWindow({ ...DEFAULT_BROWSER_SETTINGS, inlinePanel: false, window: false })).toBe(false)
  })
})

describe('browser settings storage', () => {
  it('persists each switch in config.json and rejects a non-boolean', () => {
    const dir = freshConfigDir()
    const lines = run(dir, `
      import { getBrowserSettings, setBrowserSettings } from '${STORAGE}'
      console.log(JSON.stringify(getBrowserSettings()))
      setBrowserSettings({ useSystemChrome: false, checkUiChanges: false, showActions: false, window: false, inlinePanel: false })
      console.log(JSON.stringify(getBrowserSettings()))
      try { setBrowserSettings({ showActions: 'yes' }); console.log('accepted') } catch { console.log('rejected') }`)
    expect(JSON.parse(lines[0]!)).toEqual(DEFAULT_BROWSER_SETTINGS)
    expect(JSON.parse(lines[1]!)).toEqual({ useSystemChrome: false, checkUiChanges: false, showActions: false, window: false, inlinePanel: false })
    expect(lines[2]).toBe('rejected')
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf-8')).browserSettings.window).toBe(false)
  })

  it('"Use the browser installed on this machine" off sends the agent to the built-in browser', () => {
    const lines = run(freshConfigDir(), `
      import { getAgentBrowser, getChosenAgentBrowser, setAgentBrowser, setBrowserSettings } from '${STORAGE}'
      setAgentBrowser('chrome')
      console.log(getAgentBrowser())
      setBrowserSettings({ useSystemChrome: false })
      console.log(getAgentBrowser() + ' ' + getChosenAgentBrowser())`)
    expect(lines).toEqual(['chrome', 'builtin chrome'])
  })

  it('"Let the agent use a browser" off removes browser_tool; "Check UI changes" off removes it from Coding mode only', () => {
    const lines = run(freshConfigDir(), `
      import { ensureConfigDir, isBrowserToolAvailable, setBrowserToolEnabled, setBrowserSettings } from '${STORAGE}'
      import { getSessionToolDefs } from '@nexgile/session-tools-core'
      ensureConfigDir()
      const has = (profile) => getSessionToolDefs({ includeBrowser: isBrowserToolAvailable(profile), profile }).some(d => d.name === 'browser_tool')
      console.log([has(undefined), has('coding')].join(' '))
      setBrowserSettings({ checkUiChanges: false })
      console.log([has(undefined), has('coding')].join(' '))
      setBrowserToolEnabled(false)
      console.log([has(undefined), has('coding')].join(' '))`)
    expect(lines).toEqual(['true true', 'true false', 'false false'])
  })

  it('Coding mode prompt asks it to check UI changes only while the setting is on', () => {
    const lines = run(freshConfigDir(), `
      import { ensureConfigDir, setBrowserSettings } from '${STORAGE}'
      import { getSystemPrompt, CHECK_UI_CHANGES_SECTION } from '${PROMPT}'
      ensureConfigDir()
      const has = () => getSystemPrompt(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'coding').includes(CHECK_UI_CHANGES_SECTION)
      console.log(String(has()))
      setBrowserSettings({ checkUiChanges: false })
      console.log(String(has()))`)
    expect(lines).toEqual(['true', 'false'])
  })
})

describe('.nexgile/browser.json approval', () => {
  const GRANTING = { sites: ['docs.example.com'], block: ['tracker.example.net'], environments: { staging: { kind: 'staging', url: 'https://staging.example.com' } } }

  function project(content: unknown): string {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-browser-project-'))
    mkdirSync(join(folder, '.nexgile'))
    writeFileSync(join(folder, '.nexgile', 'browser.json'), JSON.stringify(content))
    return folder
  }

  it('applies only its blocks until approved; a change lapses the approval until approved again', () => {
    const folder = project(GRANTING)
    const file = join(folder, '.nexgile', 'browser.json')
    const lines = run(freshConfigDir(), `
      import { writeFileSync } from 'fs'
      import { addTrustedFolder } from '${TRUSTED}'
      import { approveBrowserProjectFile, browserProjectSiteRules, describeBrowserProjectFile, revokeBrowserProjectFile } from '${APPROVAL}'
      const folder = ${JSON.stringify(folder)}
      const show = () => { const r = browserProjectSiteRules(folder); console.log(r.state + ' allow=' + r.allow.sort().join(',') + ' block=' + r.block.join(',')) }
      show()
      try { approveBrowserProjectFile(folder) } catch (e) { console.log('refused: ' + e.message) }
      addTrustedFolder(folder)
      show()
      const { digest } = describeBrowserProjectFile(folder)
      approveBrowserProjectFile(folder, digest)
      show()
      writeFileSync(${JSON.stringify(file)}, JSON.stringify({ ...${JSON.stringify(GRANTING)}, sites: ['docs.example.com', 'evil.example.org'] }))
      show()
      try { approveBrowserProjectFile(folder, digest) } catch (e) { console.log('refused: ' + e.message) }
      approveBrowserProjectFile(folder, describeBrowserProjectFile(folder).digest)
      show()
      revokeBrowserProjectFile(folder)
      show()`)
    expect(lines).toEqual([
      'folder-untrusted allow= block=tracker.example.net',
      'refused: Trust this folder first (Settings > Permissions > Trusted folders).',
      'untrusted allow= block=tracker.example.net',
      'trusted allow=docs.example.com,staging.example.com block=tracker.example.net',
      'stale allow= block=tracker.example.net',
      'refused: .nexgile/browser.json changed while you were reviewing it. Review it again.',
      'trusted allow=docs.example.com,evil.example.org,staging.example.com block=tracker.example.net',
      'untrusted allow= block=tracker.example.net',
    ])
  })

  it('needs no approval for a file of blocks alone, and reports a missing file', () => {
    const blocksOnly = project({ block: ['tracker.example.net'] })
    const empty = mkdtempSync(join(tmpdir(), 'nexgile-browser-project-'))
    const lines = run(freshConfigDir(), `
      import { describeBrowserProjectFile } from '${APPROVAL}'
      console.log(describeBrowserProjectFile(${JSON.stringify(blocksOnly)}).state)
      console.log(describeBrowserProjectFile(${JSON.stringify(empty)}).state)`)
    expect(lines).toEqual(['not-applicable', 'none'])
  })
})

describe('test-account secrets and saved sign-ins', () => {
  it('keeps secrets and sign-ins in the credential store, never for production, and drops expired sign-ins', () => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-browser-project-'))
    const lines = run(freshConfigDir(), `
      import { deleteBrowserSecret, forgetAllBrowserSignIns, forgetBrowserSignIn, getBrowserSecret, getBrowserSignInState, listBrowserSignIns, saveBrowserSignIn, savedBrowserSecretKeys, setBrowserSecret, BROWSER_SIGN_IN_TTL_MS } from '${CREDENTIALS}'
      const folder = ${JSON.stringify(folder)}
      await setBrowserSecret('staging/admin', 's3cret')
      console.log(JSON.stringify(await savedBrowserSecretKeys(['staging/admin', 'staging/other'])) + ' ' + await getBrowserSecret('staging/admin'))
      try { await setBrowserSecret('bad key!', 'x'); console.log('accepted') } catch { console.log('rejected') }
      await deleteBrowserSecret('staging/admin')
      console.log(JSON.stringify(await savedBrowserSecretKeys(['staging/admin'])))
      const now = Date.now()
      await saveBrowserSignIn({ folder, environment: 'staging', kind: 'staging', session: 'main', cookies: 3, sites: ['staging.example.com'], state: { cookies: [1, 2, 3] } }, now)
      await saveBrowserSignIn({ folder, environment: 'dev', kind: 'dev', session: 'main', cookies: 1, sites: ['dev.example.com'], state: {} }, now - BROWSER_SIGN_IN_TTL_MS - 1)
      try { await saveBrowserSignIn({ folder, environment: 'prod', kind: 'production', session: 'main', cookies: 1, sites: [], state: {} }); console.log('kept') } catch { console.log('refused production') }
      console.log((await listBrowserSignIns(folder)).map(s => s.environment + ':' + s.cookies).join(','))
      console.log(JSON.stringify(await getBrowserSignInState(folder, 'staging', 'main')))
      await saveBrowserSignIn({ folder, environment: 'staging', kind: 'staging', session: 'checkout', cookies: 2, sites: [], state: {} })
      await forgetBrowserSignIn(folder, 'staging', 'main')
      console.log((await listBrowserSignIns(folder)).map(s => s.session).join(','))
      await forgetAllBrowserSignIns(folder)
      console.log(String((await listBrowserSignIns(folder)).length))`)
    expect(lines).toEqual([
      '["staging/admin"] s3cret',
      'rejected',
      '[]',
      'refused production',
      'staging:3',
      '{"cookies":[1,2,3]}',
      'checkout',
      '0',
    ])
  })
})
