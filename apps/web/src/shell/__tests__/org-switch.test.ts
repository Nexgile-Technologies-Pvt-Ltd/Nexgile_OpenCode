/**
 * WEB-03 step 8 with SPC-16: the organisation switcher goes to the chosen organisation's Agents home, or to its Specs
 * home from anywhere in the Specs area (so the project list switches, and no project of the old organisation shows).
 */
import { describe, expect, test } from 'bun:test'
import { orgSwitchPath } from '../org-switch'

describe('orgSwitchPath', () => {
  test('from the Specs area: the Specs home of the new organisation, never the old project', () => {
    expect(orgSwitchPath('/o/acme-dev/specs', 'beta')).toBe('/o/beta/specs')
    expect(orgSwitchPath('/o/acme-dev/specs/NEX', 'beta')).toBe('/o/beta/specs')
    expect(orgSwitchPath('/o/acme-dev/specs/NEX/settings/members', 'beta')).toBe('/o/beta/specs')
  })

  test('from anywhere else: the Agents home', () => {
    for (const path of ['/', '/o/acme-dev/agents', '/o/acme-dev/settings/members', '/account', '/o/acme-dev/specsheet', '/specs']) {
      expect(orgSwitchPath(path, 'beta')).toBe('/o/beta/agents')
    }
  })

  test('the slug is encoded', () => {
    expect(orgSwitchPath('/o/a/specs', 'a/b')).toBe('/o/a%2Fb/specs')
  })
})
