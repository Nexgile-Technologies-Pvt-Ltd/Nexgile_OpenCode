/** WEB-12 step 11: the raw-key check the accessibility report runs on each screen's text. */
import { describe, expect, it } from 'bun:test'
import { rawKeysIn } from '../axe-report.ts'
import { percentile } from '../perf.ts'

describe('rawKeysIn', () => {
  it('finds a key of the web app\'s namespaces shown instead of its text, once each', () => {
    expect(rawKeysIn('Settings\nweb.settings.members.title\nInvite\nweb.settings.members.title cloud.timezone.notice')).toEqual(['web.settings.members.title', 'cloud.timezone.notice'])
    expect(rawKeysIn('specs.codeIndex.rebuildOf')).toEqual(['specs.codeIndex.rebuildOf'])
  })

  it('leaves ordinary text alone: file names, versions, a namespace word in a sentence, a key without a name', () => {
    expect(rawKeysIn('README.md, v0.15.11, cloud.yml, app.nexgile.cloud, The web app. Specs.')).toEqual([])
    expect(rawKeysIn('web.settings')).toEqual([])
  })

  it('is the issue\'s expression, so a host name of these words reads as a key too (no screen shows one)', () => {
    expect(rawKeysIn('Open web.nexgile.com')).toEqual(['web.nexgile.com'])
  })
})

describe('percentile', () => {
  it('reads the 95th percentile as the desktop does', () => {
    const samples = Array.from({ length: 40 }, (_, i) => i + 1)
    expect(percentile(samples, 0.95)).toBe(39)
    expect(percentile([16.4], 0.95)).toBe(16)
  })
})
