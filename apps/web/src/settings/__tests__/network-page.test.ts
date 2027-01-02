/**
 * The Network access page's rules (WEB-16 step 7): each wrong entry's words before saving, the presets, Save only
 * after a change, who may change the list, a server refusal by `details[].path`, and the built-in list equal to the
 * runner's.
 */
import { describe, expect, test } from 'bun:test'
import { EGRESS_MAX_HOSTS, EgressHost } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { allowListAnswer, GATEWAY_START_ALLOW_LIST, parseAllowEntry, PROVIDER_HOSTS, type AllowEntry } from '../../../../cloud-runner/src/egress-allow-list'
import { orgSettingsRegistry } from '../pages/index'
import { pageAllowed, PENDING_PAGES } from '../registry'
import {
  addPreset,
  BUILT_IN_HOSTS,
  BUILT_IN_START_HOSTS,
  changedList,
  checkHostLines,
  hostFault,
  hostsOf,
  ANDROID_PRESET,
  BUILD_PRESETS,
  CONTAINER_PRESETS,
  EDITOR_PRESET,
  mergeHosts,
  missingHosts,
  NETWORK_PRESETS,
  networkControls,
  presetListed,
  refusedEntries,
  sameHosts,
} from '../pages/network-model'

/** A host name of `length` characters, made of valid labels (each at most 63). */
function longHost(length: number): string {
  const labels: string[] = []
  let used = 0
  while (used < length - 4) {
    const room = length - 4 - used - (labels.length ? 1 : 0)
    const size = Math.min(63, room)
    if (size <= 0) break
    labels.push('a'.repeat(size))
    used += size + (labels.length > 1 ? 1 : 0)
  }
  const host = `${labels.join('.')}.com`
  return host.length === length ? host : host.slice(0, length - 4).replace(/\.$/, 'b') + '.com'
}

test('the hint says of a wildcard what the gateway does with it', () => {
  const allow = [parseAllowEntry('*.example.com') as AllowEntry]
  const hint = (en as Record<string, string>)['web.settings.network.hostsHint']!
  expect(hint).toContain('every name that ends in .example.com, also a.b.example.com, but not example.com')
  expect(['a.example.com', 'a.b.example.com', 'example.com', 'badexample.com'].map(host => allowListAnswer(allow, host, 443))).toEqual(['allowed', 'allowed', 'not_allowed', 'not_allowed'])
})

describe('each entry is checked before saving (acceptance: bad input)', () => {
  test('the entries of the acceptance criterion each get their own words', () => {
    expect(hostFault('https://x.example.com')).toBe('scheme')
    expect(hostFault('x.example.com/path')).toBe('scheme')
    expect(hostFault('x.example.com:8443')).toBe('port')
    expect(hostFault('x.example.com:')).toBe('port')
    expect(hostFault('10.0.0.1')).toBe('address')
    expect(hostFault('10.0.0.1:443')).toBe('address')
    expect(hostFault('[::1]')).toBe('address')
    expect(hostFault('*.*.example.com')).toBe('wildcard')
    expect(hostFault('api.*.example.com')).toBe('wildcard')
    const tooLong = longHost(254)
    expect(tooLong).toHaveLength(254)
    expect(hostFault(tooLong)).toBe('tooLong')
    expect(hostFault('api_x.example.com')).toBe('invalid')
    expect(hostFault('localhost')).toBe('invalid')
  })

  test('a good entry has no fault, and agrees with PLT-04\'s schema', () => {
    for (const host of ['api.example.com', '*.example.com', 'host.docker.internal', 'xn--bcher-kva.example', longHost(253)]) {
      expect(hostFault(host), host).toBeUndefined()
      expect(EgressHost.safeParse(host).success, host).toBe(true)
    }
    for (const host of ['https://x.example.com', '10.0.0.1', '*.*.example.com', longHost(254), 'Api.Example.com']) {
      expect(EgressHost.safeParse(host).success, host).toBe(false)
    }
  })

  test('lines are trimmed and lower-cased, blank lines skipped; a copy and the 201st entry are named by line', () => {
    const entries = checkHostLines('  API.Example.com \n\n*.example.com\napi.example.com\r\n10.0.0.1')
    expect(entries).toEqual([
      { line: 1, host: 'api.example.com' },
      { line: 3, host: '*.example.com' },
      { line: 4, host: 'api.example.com', fault: 'duplicate' },
      { line: 5, host: '10.0.0.1', fault: 'address' },
    ])
    const many = Array.from({ length: EGRESS_MAX_HOSTS + 1 }, (_, i) => `h${i}.example.com`).join('\n')
    const checked = checkHostLines(many)
    expect(checked.filter(entry => entry.fault)).toEqual([{ line: 201, host: 'h200.example.com', fault: 'tooMany' }])
  })

  test('Save stays off while the list is unchanged (same hosts, same order)', () => {
    expect(sameHosts(hostsOf(checkHostLines('a.example.com\nb.example.com\n')), ['a.example.com', 'b.example.com'])).toBe(true)
    expect(sameHosts(['b.example.com', 'a.example.com'], ['a.example.com', 'b.example.com'])).toBe(false)
    expect(sameHosts([], [])).toBe(true)
  })
})

describe('presets for the built-in sources', () => {
  test('Google, Microsoft and Slack, with the hosts their sign-ins and APIs use', () => {
    expect(NETWORK_PRESETS.map(preset => [preset.id, [...preset.hosts]])).toEqual([
      ['google', ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com']],
      ['microsoft', ['login.microsoftonline.com', 'graph.microsoft.com']],
      ['slack', ['slack.com']],
    ])
    for (const preset of NETWORK_PRESETS) for (const host of preset.hosts) expect(hostFault(host)).toBeUndefined()
  })

  test('a preset adds only the hosts not listed yet, at the end', () => {
    const google = NETWORK_PRESETS[0]!
    expect(addPreset('', google)).toBe('accounts.google.com\noauth2.googleapis.com\nwww.googleapis.com')
    expect(addPreset('api.example.com\nwww.googleapis.com\n\n', google)).toBe('api.example.com\nwww.googleapis.com\naccounts.google.com\noauth2.googleapis.com')
    expect(presetListed('slack.com', NETWORK_PRESETS[2]!)).toBe(true)
    expect(addPreset('slack.com', NETWORK_PRESETS[2]!)).toBe('slack.com')
  })
})

describe('presets to build code', () => {
  test('name hosts that can be listed and that no workspace reaches without them', () => {
    expect(BUILD_PRESETS.map(preset => preset.id)).toEqual(['java', 'dotnet', 'go', 'rust', 'php', 'ruby', 'conda', 'browsers'])
    expect(CONTAINER_PRESETS.map(preset => preset.id)).toEqual(['docker-hub', 'ghcr', 'mcr', 'debian'])
    for (const preset of [...BUILD_PRESETS, ...CONTAINER_PRESETS, EDITOR_PRESET, ANDROID_PRESET]) {
      for (const host of preset.hosts) {
        expect(hostFault(host)).toBeUndefined()
        expect(BUILT_IN_HOSTS).not.toContain(host)
      }
      expect(checkHostLines(addPreset('', preset)).filter(entry => entry.fault)).toEqual([])
    }
  })
})

test('missingHosts: what a list does not let through, a wildcard included', () => {
  expect(missingHosts(ANDROID_PRESET, [])).toEqual(['dl.google.com', 'maven.google.com'])
  expect(missingHosts(ANDROID_PRESET, ['google.com', 'maven.google.com'])).toEqual(['dl.google.com'])
  expect(missingHosts(ANDROID_PRESET, ['*.google.com'])).toEqual([])
})

describe('who sees and changes the list (D11, PLT-04)', () => {
  test('owners and admins change it; editors and viewers cannot open the page', () => {
    expect(networkControls({ role: 'owner' }).canEdit).toBe(true)
    expect(networkControls({ role: 'admin' }).canEdit).toBe(true)
    expect(networkControls({ role: 'editor' }).canEdit).toBe(false)
    const page = orgSettingsRegistry.page('network')!
    expect(page.titleKey).toBe('web.settings.network.title')
    expect((['owner', 'admin', 'editor', 'viewer'] as const).map(role => pageAllowed(page, { role }))).toEqual([true, true, false, false])
    expect('network' in PENDING_PAGES).toBe(false)
  })
})

describe('a refusal of the server, by entry', () => {
  test('body.allowedHosts.<n> names the n-th host sent; body.allowedHosts the whole list', () => {
    const error = { code: 'validation_failed', details: [{ path: 'body.allowedHosts.3', message: 'x' }, { path: 'body.allowedHosts.0', message: 'x' }, { path: 'body.other', message: 'x' }] }
    expect(refusedEntries(error)).toEqual({ indexes: [0, 3], list: false })
    expect(refusedEntries({ code: 'validation_failed', details: [{ path: 'body.allowedHosts', message: 'too big' }] })).toEqual({ indexes: [], list: true })
    expect(refusedEntries({ code: 'forbidden' })).toEqual({ indexes: [], list: false })
    expect(refusedEntries(new Error('network'))).toEqual({ indexes: [], list: false })
  })
})

describe('two people change the list at once', () => {
  test('their list with my additions and removals; an entry both added stays once', () => {
    const base = ['a.example.com', 'b.example.com']
    expect(mergeHosts(['a.example.com', 'mine.example.com', 'both.example.com'], base, ['a.example.com', 'b.example.com', 'theirs.example.com', 'both.example.com']))
      .toEqual(['a.example.com', 'theirs.example.com', 'both.example.com', 'mine.example.com'])
    // what they took out does not come back
    expect(mergeHosts(['a.example.com', 'b.example.com', 'mine.example.com'], base, ['b.example.com'])).toEqual(['b.example.com', 'mine.example.com'])
  })

  test('the stored list is read from the refusal; other conflicts are none', () => {
    expect(changedList({ code: 'conflict', details: { reason: 'list_changed', allowedHosts: ['a.example.com'] } })).toEqual(['a.example.com'])
    expect(changedList({ code: 'conflict', details: { reason: 'slug_taken' } })).toBeNull()
    expect(changedList({ code: 'conflict' })).toBeNull()
    expect(changedList(new Error('network'))).toBeNull()
  })
})

describe('the built-in hosts shown read only', () => {
  test('equal to the runner\'s starting list and RUN-11\'s provider hosts', () => {
    expect([...BUILT_IN_START_HOSTS]).toEqual([...GATEWAY_START_ALLOW_LIST])
    expect(new Set(BUILT_IN_HOSTS)).toEqual(new Set([...GATEWAY_START_ALLOW_LIST, ...PROVIDER_HOSTS]))
  })
})
