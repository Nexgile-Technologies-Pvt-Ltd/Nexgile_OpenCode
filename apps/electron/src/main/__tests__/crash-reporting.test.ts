/**
 * Crash reporting is opt-in and goes only to the Nexgile DSN (issue #8).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import {
  buildCrashReportTags,
  consentGatedTransport,
  dropBreadcrumbsBeforeConsent,
  endCrashReportingSession,
  getCrashReportingDsn,
  PRIVACY_POLICY_URL,
  readLinuxPackageType,
  refreshCrashReportTags,
} from '../crash-reporting'

function fakeTransport() {
  const sent: unknown[] = []
  return {
    sent,
    make: (_options: { url: string }) => ({
      send: (envelope: never) => { sent.push(envelope); return Promise.resolve({ statusCode: 200 }) },
      flush: (_timeout?: number) => Promise.resolve(true),
    }),
  }
}

describe('consentGatedTransport', () => {
  it('drops every envelope while consent is not granted, and sends once it is', async () => {
    const inner = fakeTransport()
    let allowed = false
    const transport = consentGatedTransport(inner.make, () => allowed)({ url: 'https://example.invalid' })

    await transport.send('event-before-consent' as never)
    expect(inner.sent).toEqual([])

    allowed = true
    await transport.send('event-after-consent' as never)
    expect(inner.sent).toEqual(['event-after-consent'])

    allowed = false
    await transport.send('event-after-withdrawal' as never)
    expect(inner.sent).toEqual(['event-after-consent'])
    expect(await transport.flush(10)).toBe(true)
  })
})

describe('getCrashReportingDsn', () => {
  it('uses the DSN baked into the build', () => {
    expect(getCrashReportingDsn({}, { baked: 'https://k@o1.ingest.sentry.io/1', isPackaged: true }))
      .toBe('https://k@o1.ingest.sentry.io/1')
  })

  it('has no DSN when the build has none (nothing can be sent)', () => {
    expect(getCrashReportingDsn({}, { baked: '', isPackaged: true })).toBeUndefined()
    expect(getCrashReportingDsn({ NEXGILE_SENTRY_DSN: '  ' }, { baked: '', isPackaged: false })).toBeUndefined()
  })

  it('ignores a runtime DSN in packaged builds but accepts it in development builds', () => {
    const env = { NEXGILE_SENTRY_DSN: 'http://k@127.0.0.1:9/1' }
    expect(getCrashReportingDsn(env, { baked: '', isPackaged: true })).toBeUndefined()
    expect(getCrashReportingDsn(env, { baked: '', isPackaged: false })).toBe('http://k@127.0.0.1:9/1')
  })

  it('never reads the upstream Craft Agents ingest variable', () => {
    expect(getCrashReportingDsn({ SENTRY_ELECTRON_INGEST_URL: 'https://craft@o2.ingest.sentry.io/2' }, { baked: '', isPackaged: false }))
      .toBeUndefined()
  })

  it('outside Electron never loads the electron package, which downloads its binary when missing', () => {
    // A CI unit job has no Electron binary: the package downloaded it and wrote "Downloading Electron
    // binary..." into the stdout of a test's child process
    const reporting = pathToFileURL(join(import.meta.dir, '..', 'crash-reporting.ts')).href
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { getCrashReportingDsn } from '${reporting}'
       console.log(String(getCrashReportingDsn({}, { baked: '' })))
       console.log(Object.keys(require.cache).filter(key => /[\\\\/]node_modules[\\\\/]electron[\\\\/]/.test(key)).length)`,
    ], { env: { ...process.env, NEXGILE_SENTRY_DSN: '' }, stdout: 'pipe', stderr: 'pipe' })
    if (run.exitCode !== 0) throw new Error(run.stderr.toString())
    expect(run.stdout.toString().trim().split('\n')).toEqual(['undefined', '0'])
  })
})

describe('crash reporting consent in config.json', () => {
  it('defaults to unset, and persists granted / denied', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-crash-consent-'))
    const storage = pathToFileURL(join(import.meta.dir, '..', '..', '..', '..', '..', 'packages', 'shared', 'src', 'config', 'storage.ts')).href
    // storage.ts resolves CONFIG_DIR at import, so run it in a subprocess with its own config dir.
    const run = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import { writeFileSync } from 'fs'
       import { getCrashReportingConsent, setCrashReportingConsent } from '${storage}'
       writeFileSync(${JSON.stringify(join(configDir, 'config.json'))}, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
       console.log(getCrashReportingConsent())
       setCrashReportingConsent('granted', 1000)
       console.log(getCrashReportingConsent())
       setCrashReportingConsent('denied', 2000)
       console.log(getCrashReportingConsent())`,
    ], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
    if (run.exitCode !== 0) throw new Error(run.stderr.toString())

    expect(run.stdout.toString().trim().split('\n')).toEqual(['unset', 'granted', 'denied'])
    const saved = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
    expect(saved.crashReporting).toEqual({ consent: 'denied', decidedAt: 2000 })
  })
})

describe('dropBreadcrumbsBeforeConsent', () => {
  it('keeps only breadcrumbs recorded after the opt-in', () => {
    const event = { breadcrumbs: [{ timestamp: 99, message: 'before' }, { timestamp: 100, message: 'at' }, { timestamp: 101, message: 'after' }, { message: 'no time' }] }
    expect(dropBreadcrumbsBeforeConsent(event, 100_000).breadcrumbs.map(b => b.message)).toEqual(['at', 'after'])
  })

  it('leaves events alone when no choice time is known', () => {
    const event = { breadcrumbs: [{ timestamp: 1 }] }
    expect(dropBreadcrumbsBeforeConsent(event, undefined).breadcrumbs).toHaveLength(1)
  })
})

describe('buildCrashReportTags (DSK-08)', () => {
  const build = { edition: 'standard', arch: 'x64', platform: 'linux', packageType: 'deb' }

  it('tags the edition, architecture and, on Linux only, the package type before config is read', () => {
    expect(buildCrashReportTags(build)).toEqual({ edition: 'standard', arch: 'x64', packageType: 'deb' })
    expect(buildCrashReportTags({ edition: 'taa', arch: 'arm64', platform: 'darwin', packageType: 'deb' })).toEqual({ edition: 'taa', arch: 'arm64' })
    expect(buildCrashReportTags({ edition: 'standard', arch: 'x64', platform: 'linux' })).toEqual({ edition: 'standard', arch: 'x64', packageType: 'unknown' })
  })

  it('adds the update channel, the connection and the workspace count once config is read', () => {
    expect(buildCrashReportTags({
      ...build,
      updateChannel: 'beta',
      connection: { authType: 'api_key', providerType: 'anthropic', defaultModel: 'claude-sonnet-4-5' },
      workspaceCount: 3,
    })).toEqual({
      edition: 'standard', arch: 'x64', packageType: 'deb', updateChannel: 'beta',
      authType: 'api_key', providerType: 'anthropic', hasCustomEndpoint: 'false', model: 'claude-sonnet-4-5', workspaceCount: '3',
    })
  })

  it('sends the model as custom for a custom endpoint, whose ids the user typed', () => {
    for (const connection of [
      { authType: 'api_key', providerType: 'openai_compat', baseUrl: 'https://llm.acme-corp.internal/v1', defaultModel: 'acme-finance-gpt-prod' },
      { authType: 'api_key', providerType: 'pi', customEndpoint: { api: 'openai-completions' }, defaultModel: 'acme-finance-gpt-prod' },
    ]) {
      const tags = buildCrashReportTags({ ...build, connection })
      expect(tags.model).toBe('custom')
      expect(tags.hasCustomEndpoint).toBe('true')
      expect(JSON.stringify(tags)).not.toContain('acme')
    }
  })

  it('names no connection when there is none', () => {
    expect(buildCrashReportTags({ ...build, connection: null, workspaceCount: 0 })).toMatchObject({
      authType: 'unknown', providerType: 'unknown', hasCustomEndpoint: 'false', model: 'default', workspaceCount: '0',
    })
  })
})

describe('refreshCrashReportTags (DSK-08)', () => {
  const build = { edition: 'standard', arch: 'x64', platform: 'linux', packageType: 'deb', updateChannel: 'stable' }
  // The tags of a first start: no connection yet
  const atStart = () => buildCrashReportTags({ ...build, connection: null, workspaceCount: 1 })

  it('tags a report with the connection set up after start: a custom endpoint is model custom', () => {
    const event: { tags?: { [key: string]: unknown } } = { tags: { ...atStart(), extra: 'kept' } }
    refreshCrashReportTags(event, () => buildCrashReportTags({
      ...build,
      connection: { authType: 'api_key', providerType: 'openai_compat', baseUrl: 'http://127.0.0.1:4000/v1', defaultModel: 'acme-finance-gpt-prod' },
      workspaceCount: 1,
    }))
    expect(event.tags).toEqual({
      edition: 'standard', arch: 'x64', packageType: 'deb', updateChannel: 'stable',
      authType: 'api_key', providerType: 'openai_compat', hasCustomEndpoint: 'true', model: 'custom', workspaceCount: '1', extra: 'kept',
    })
    expect(JSON.stringify(event)).not.toContain('acme')
  })

  it('gives an event without tags the current ones', () => {
    const event: { tags?: { [key: string]: unknown } } = {}
    refreshCrashReportTags(event, atStart)
    expect(event.tags).toEqual(atStart())
  })

  it('keeps the tags set at start before config is read, or when reading it fails', () => {
    const before = { ...atStart() }
    const event: { tags?: { [key: string]: unknown } } = { tags: { ...before } }
    refreshCrashReportTags(event, null)
    expect(event.tags).toEqual(before)
    refreshCrashReportTags(event, () => { throw new Error('config.json is being written') })
    expect(event.tags).toEqual(before)
  })
})

describe('readLinuxPackageType (DSK-08)', () => {
  it('reads the package-type file of a .deb, .rpm or .pacman install', () => {
    const resources = mkdtempSync(join(tmpdir(), 'nexgile-package-type-'))
    for (const type of ['deb', 'rpm', 'pacman']) {
      writeFileSync(join(resources, 'package-type'), `${type}\n`)
      expect(readLinuxPackageType(resources, {})).toBe(type)
    }
    writeFileSync(join(resources, 'package-type'), 'snap')
    expect(readLinuxPackageType(resources, {})).toBe('other')
  })

  it('says AppImage when running from one, else none', () => {
    const empty = mkdtempSync(join(tmpdir(), 'nexgile-package-type-'))
    expect(readLinuxPackageType(empty, { APPIMAGE: '/home/a/Nexgile-Code-x64.AppImage' })).toBe('AppImage')
    expect(readLinuxPackageType(empty, {})).toBe('none')
    expect(readLinuxPackageType(undefined, {})).toBe('none')
  })
})

describe('the crash report ID (DSK-08)', () => {
  /** Runs a script against storage.ts and crash-reporting.ts with its own config folder (CONFIG_DIR is read at import) */
  function run(configDir: string, body: string): string[] {
    const storage = pathToFileURL(join(import.meta.dir, '..', '..', '..', '..', '..', 'packages', 'shared', 'src', 'config', 'storage.ts')).href
    const reporting = pathToFileURL(join(import.meta.dir, '..', 'crash-reporting.ts')).href
    const result = Bun.spawnSync([
      process.execPath,
      '--eval',
      `import * as storage from '${storage}'
       import * as reporting from '${reporting}'
       ${body}`,
    ], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir, NEXGILE_SENTRY_DSN: '' }, stdout: 'pipe', stderr: 'pipe' })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return result.stdout.toString().trim().split('\n')
  }

  function newConfigDir(crashReporting?: object): string {
    const configDir = mkdtempSync(join(tmpdir(), 'nexgile-crash-id-'))
    writeFileSync(join(configDir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, ...(crashReporting ? { crashReporting } : {}) }))
    return configDir
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

  it('is a random UUID made on opt-in, kept while on, removed when off, and new after off and on', () => {
    const configDir = newConfigDir()
    const [before, first, again, off, second] = run(configDir, `
      console.log(String(storage.getCrashReportInstallId()))
      storage.setCrashReportingConsent('granted', 1000)
      console.log(storage.getCrashReportInstallId())
      storage.setCrashReportingConsent('granted', 2000)
      console.log(storage.getCrashReportInstallId())
      storage.setCrashReportingConsent('denied', 3000)
      console.log(String(storage.getCrashReportInstallId()))
      storage.setCrashReportingConsent('granted', 4000)
      console.log(storage.getCrashReportInstallId())`)
    expect(before).toBe('undefined')
    expect(first).toMatch(UUID)
    expect(again).toBe(first!)
    expect(off).toBe('undefined')
    expect(second).toMatch(UUID)
    expect(second).not.toBe(first!)
    // Stored in the config folder; nothing in it comes from the machine
    const saved = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
    expect(saved.crashReporting).toEqual({ consent: 'granted', decidedAt: 4000, installId: second })
  })

  it('gives a user who agreed before the ID existed, or whose ID is not a UUID, a new one once', () => {
    for (const crashReporting of [{ consent: 'granted', decidedAt: 5 }, { consent: 'granted', decidedAt: 5, installId: 'host-hash-1234' }]) {
      const configDir = newConfigDir(crashReporting)
      const [made, read] = run(configDir, `
        console.log(storage.getCrashReportInstallId())
        console.log(storage.getCrashReportInstallId())`)
      expect(made).toMatch(UUID)
      expect(read).toBe(made!)
      expect(JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).crashReporting).toEqual({ consent: 'granted', decidedAt: 5, installId: made })
    }
    const denied = newConfigDir({ consent: 'denied', decidedAt: 5, installId: '11111111-2222-4333-8444-555555555555' })
    expect(run(denied, 'console.log(String(storage.getCrashReportInstallId()))')).toEqual(['undefined'])
  })

  it('goes to the Sentry user and Settings only while reports are on, and changes with consent', () => {
    const configDir = newConfigDir()
    const lines = run(configDir, `
      const users = []
      reporting.setCrashReportUserSink(id => users.push(id ?? null))
      console.log(JSON.stringify(reporting.getCrashReportingStatus()))
      reporting.setConsent('granted')
      const on = reporting.getCrashReportingStatus()
      console.log(JSON.stringify(on))
      reporting.setConsent('denied')
      console.log(JSON.stringify(reporting.getCrashReportingStatus()))
      reporting.setConsent('granted')
      console.log(JSON.stringify(users))`)
    const [unset, on, off, users] = lines.map(line => JSON.parse(line))
    expect(unset).toEqual({ consent: 'unset', available: false, privacyPolicyUrl: PRIVACY_POLICY_URL })
    expect(on.consent).toBe('granted')
    expect(on.crashReportId).toMatch(UUID)
    expect(off).toEqual({ consent: 'denied', available: false, privacyPolicyUrl: PRIVACY_POLICY_URL })
    expect(users).toHaveLength(4)
    expect(users.slice(0, 3)).toEqual([null, on.crashReportId, null])
    expect(users[3]).toMatch(UUID)
    expect(users[3]).not.toBe(on.crashReportId)
  })

  it('links the public privacy page', () => {
    expect(PRIVACY_POLICY_URL).toBe('https://code.nexgile.com/privacy')
  })
})

describe('endCrashReportingSession (DSK-16)', () => {
  it("runs Sentry's will-quit handler, which app.exit() skips, and waits for it to end the session", async () => {
    const calls: string[] = []
    const sentryExitHandler = async (event: { defaultPrevented: boolean; preventDefault(): void }) => {
      if (event.defaultPrevented) return
      event.preventDefault()
      await new Promise(resolve => setTimeout(resolve, 20))
      calls.push('session ended and sent')
    }
    await endCrashReportingSession({ listeners: () => [sentryExitHandler] })
    expect(calls).toEqual(['session ended and sent'])
  })

  it('returns at once without a DSN (no will-quit listener)', async () => {
    const started = Date.now()
    await endCrashReportingSession({ listeners: () => [] }, 5_000)
    expect(Date.now() - started).toBeLessThan(100)
  })

  it('does not hold the quit longer than its limit when the handler hangs or throws', async () => {
    const started = Date.now()
    await endCrashReportingSession({ listeners: () => [() => new Promise(() => {}), () => { throw new Error('boom') }] }, 50)
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('is called before app.exit() in the before-quit handler', () => {
    const main = readFileSync(join(import.meta.dir, '..', 'index.ts'), 'utf8')
    const quit = main.slice(main.indexOf("app.on('before-quit'"))
    expect(quit.indexOf('await endCrashReportingSession(app)')).toBeGreaterThan(0)
    expect(quit.indexOf('await endCrashReportingSession(app)')).toBeLessThan(quit.indexOf('app.exit(0)'))
  })
})
