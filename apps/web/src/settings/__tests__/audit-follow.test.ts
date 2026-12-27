/** What **Connect a monitoring system** of the page Audit log gives to enter: the address of `audit.follow` on this web address, and a call to try. */
import { describe, expect, test } from 'bun:test'
import { AUDIT_ROUTES } from '@nexgile/platform-client'
import { followAddress } from '../pages/AuditFollowDialog'

const ORG = '0192f0c1-2222-7333-8444-555566667777'

describe('followAddress', () => {
  test('is the route of the service at the address the page is open at', () => {
    expect(followAddress(ORG, 'https://app.acme.test').address).toBe(`https://app.acme.test/api/v1/orgs/${ORG}/audit-events/follow`)
    expect(AUDIT_ROUTES['audit.follow'].method).toBe('GET')
  })

  test('the call to try starts at the first entry and names no token', () => {
    const { address, tryIt } = followAddress(ORG, 'http://localhost:5180')
    expect(tryIt).toBe(`curl -H "Authorization: Bearer $NEXGILE_TOKEN" "${address}?after=0"`)
  })
})
