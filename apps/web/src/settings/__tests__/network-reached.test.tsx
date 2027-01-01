/** What the page "Network access" says of the hosts that a workspace reaches without an entry (WEB-16), in our cloud and in an installation of one organisation (CTL-10). */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { AlwaysReached } from '../pages/NetworkAccessPage'
import { BUILT_IN_HOSTS } from '../pages/network-model'

describe('always allowed', () => {
  test('in our cloud each host is named', () => {
    const html = render(<AlwaysReached isOwnInstallation={false} slug="acme" />)
    expect(html.match(/<li /g)?.length).toBe(BUILT_IN_HOSTS.length)
    expect(textOf(html)).toContain(en('web.settings.network.builtInDescription'))
  })

  test('an installation of one organisation names no host that it may not reach, and leads to the card that says whom it does', () => {
    const html = render(<AlwaysReached isOwnInstallation slug="acme" />)
    expect(html).not.toContain('<li ')
    expect(textOf(html)).not.toContain('cannot be removed')
    expect(html).toContain('/o/acme/settings/sign-in-data')
  })
})
