/**
 * WEB-03 step 8 with SPC-16: the organisation switcher goes to the chosen organisation's Agents home, or to its Specs
 * home from anywhere in the Specs area (so the project list switches, and no project of the old organisation shows).
 */
import { describe, expect, test } from 'bun:test'
import { en } from '../../specs/__tests__/fixtures'
import { orgSwitchPath, switcherOrg } from '../org-switch'
import { guestReadOut } from '../OrgSwitcher'

describe('orgSwitchPath', () => {
  test('from the Specs area: the Specs home of the new organisation, never the old project', () => {
    expect(orgSwitchPath('/o/acme-dev/specs', 'beta')).toBe('/o/beta/specs')
    expect(orgSwitchPath('/o/acme-dev/specs/NEX', 'beta')).toBe('/o/beta/specs')
    expect(orgSwitchPath('/o/acme-dev/specs/NEX/settings/members', 'beta')).toBe('/o/beta/specs')
  })

  test('from anywhere else: the destination organisation chooses its last available product', () => {
    for (const path of ['/', '/o/acme-dev/agents', '/o/acme-dev/settings/members', '/account', '/o/acme-dev/specsheet', '/specs']) {
      expect(orgSwitchPath(path, 'beta')).toBe('/o/beta')
    }
  })

  test('the slug is encoded', () => {
    expect(orgSwitchPath('/o/a/specs', 'a/b')).toBe('/o/a%2Fb/specs')
  })
})

describe('switcherOrg', () => {
  const acme = { orgId: 'o1', slug: 'acme-dev' }
  const beta = { orgId: 'o2', slug: 'beta' }
  const odd = { orgId: 'o3', slug: 'a b' }
  const mine = [acme, beta, odd]

  test('on an organisation page: that organisation, even when another tab made another one current', () => {
    expect(switcherOrg(mine, 'o2', '/o/acme-dev/agents')).toBe(acme)
    expect(switcherOrg(mine, 'o1', '/o/beta/settings/members')).toBe(beta)
    expect(switcherOrg(mine, 'o1', '/o/beta')).toBe(beta)
    expect(switcherOrg(mine, 'o1', '/o/a%20b/specs')).toBe(odd)
  })

  test('elsewhere, or on an organisation the person is not in: the session\'s current one, or none', () => {
    expect(switcherOrg(mine, 'o2', '/account')).toBe(beta)
    expect(switcherOrg(mine, 'o2', '/o/someone-else/agents')).toBe(beta)
    expect(switcherOrg(mine, 'o2', '/o/%E0%A4%A/agents')).toBe(beta)
    expect(switcherOrg(mine, null, '/')).toBeUndefined()
    expect(switcherOrg([], 'o1', '/o/acme-dev/agents')).toBeUndefined()
  })
})

describe("what the switcher reads out on a guest's page", () => {
  // As axe's rule label-content-name-mismatch reads both: words only, and those that are seen follow each other
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

  test('holds what the button shows: the name of the organisation, then the word for a guest', () => {
    for (const name of ['Open Data Office', 'E2E 0 c7097c0f', 'Büro für offene Daten']) {
      const seen = `${name} · ${en('web.guest.switcher.guest')}`
      expect(words(guestReadOut(name, en))).toContain(words(seen))
    }
  })
})
