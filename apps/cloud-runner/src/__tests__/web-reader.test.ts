/**
 * AGT-8: which runners have the Specs agent's web reader (`createRunnerWebReader`), without a Chromium. The pages
 * themselves are read in web-reader.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Browser } from 'playwright-core'
import { setLogWriters } from '../log.ts'
import { createRunnerWebReader } from '../web-reader.ts'

const quiet = { info: () => {}, warn: () => {}, error: () => {} }
const gateway = { url: 'http://10.0.0.1:3128/', host: '10.0.0.1', port: 3128 }
let launched = 0
const launch = async (): Promise<Browser> => {
  launched += 1
  throw new Error('no Chromium in this test')
}

describe('which runners have the web reader (AGT-8)', () => {
  const lines: string[] = []
  let restore: () => void
  beforeEach(() => {
    lines.length = 0
    launched = 0
    restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  })
  afterEach(() => restore())

  test('none unless NEXGILE_SPECS_WEB_SEARCH=on (every coding workspace)', async () => {
    expect(await createRunnerWebReader({ runnerMode: 'platform', browser: { mode: 'allowlist', gateway, browsePort: 3129 }, browseSecret: 'x'.repeat(40), log: quiet, launch })).toBeNull()
    expect(await createRunnerWebReader({ runnerMode: 'platform', browser: { mode: 'public', gateway, browsePort: 3129 }, browseSecret: 'x'.repeat(40), log: quiet, launch })).toBeNull()
    expect(lines.filter(l => l.includes('runner.web_reader'))).toEqual([])
  })

  test('none in platform mode without a gateway, and none without the listener\'s secret; each says why', async () => {
    expect(await createRunnerWebReader({ runnerMode: 'platform', browser: { mode: 'allowlist', gateway: null, browsePort: 3129, specsWeb: true }, log: quiet, launch })).toBeNull()
    expect(await createRunnerWebReader({ runnerMode: 'platform', browser: { mode: 'allowlist', gateway, browsePort: 3129, specsWeb: true }, log: quiet, launch })).toBeNull()
    const said = lines.filter(l => l.includes('runner.web_reader'))
    expect(said.length).toBe(2)
    expect(said[0]).toContain('platform mode without a gateway')
    expect(said[1]).toContain('no browse secret')
  })

  test('a reader refuses before Chromium starts: other schemes, private addresses, other ports, the kill switch', async () => {
    let off = false
    const reader = (await createRunnerWebReader({
      runnerMode: 'platform',
      browser: { mode: 'allowlist', gateway, browsePort: 3129, specsWeb: true },
      browseSecret: 'y'.repeat(40),
      isSwitchedOff: () => off,
      log: quiet,
      launch,
    }))!
    try {
      expect(reader.describe).toBe('public hosts through the gateway\'s browse listener')
      expect(await reader.open({ url: 'file:///etc/passwd', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'scheme' })
      expect(await reader.open({ url: 'http://169.254.169.254/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'metadata' })
      expect(await reader.open({ url: 'http://[::1]:9100/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'private_address' })
      expect(await reader.open({ url: 'https://example.com:8443/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'port' })
      off = true
      expect(await reader.open({ url: 'https://example.com/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'switched_off' })
      off = false
      // Chromium that cannot start: the page fails, nothing throws
      expect(await reader.open({ url: 'https://example.com/', kind: 'page' })).toMatchObject({ outcome: 'failed' })
      expect(launched).toBe(1)
      // The secret never reaches the log
      expect(lines.join('\n')).not.toContain('y'.repeat(40))
    } finally {
      await reader.close()
    }
  })
})
