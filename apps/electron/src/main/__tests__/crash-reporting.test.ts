/**
 * Crash reporting is opt-in and goes only to the Nexgile DSN (issue #8).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'
import { consentGatedTransport, dropBreadcrumbsBeforeConsent, getCrashReportingDsn } from '../crash-reporting'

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
