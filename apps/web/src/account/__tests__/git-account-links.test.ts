/**
 * BRN-4: the pure parts of Git accounts (`/account/git-accounts`): the calls it makes, the link's return
 * (`?linked=github` or `?error=<code>`, never words as they came), the address it may send the browser to, and the
 * words of each refusal.
 */
import { describe, expect, test } from 'bun:test'
import { GIT_LINK_ERRORS } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { gitAccountsProblem, LINK_ERROR_KEYS, linkReturnOf, loadGitIdentities, safeLinkUrl, startGitHubLink, unlinkGitHub, withoutLinkReturn } from '../git-account-links'

const words = en as Record<string, string>
const refusal = (code: string, status: number, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { code, status, ...extra })

describe('Git accounts', () => {
  test('lists with me.gitIdentities.list, links with me.gitIdentities.link (its url) and unlinks with me.gitIdentities.unlink', async () => {
    const calls: Array<[string, unknown]> = []
    const client = {
      call: async (id: string, input: unknown) => {
        calls.push([id, input])
        if (id === 'me.gitIdentities.list') return { identities: [], github: { available: true } }
        if (id === 'me.gitIdentities.link') return { url: 'https://github.example/login/oauth/authorize?client_id=x&state=y' }
        return undefined
      },
    }
    expect(await loadGitIdentities(client as never)).toEqual({ identities: [], github: { available: true } })
    expect(await startGitHubLink(client as never)).toBe('https://github.example/login/oauth/authorize?client_id=x&state=y')
    await unlinkGitHub(client as never)
    expect(calls).toEqual([
      ['me.gitIdentities.list', {}],
      ['me.gitIdentities.link', {}],
      ['me.gitIdentities.unlink', {}],
    ])
  })

  test("the link's return: linked, each of the four codes with its words, an unknown code as state_invalid, nothing", () => {
    expect(linkReturnOf('?linked=github')).toEqual({ kind: 'linked' })
    expect(linkReturnOf('')).toEqual({ kind: 'none' })
    expect(linkReturnOf('?linked=gitlab')).toEqual({ kind: 'none' })
    for (const code of GIT_LINK_ERRORS) {
      expect(linkReturnOf(`?error=${code}`)).toEqual({ kind: 'error', code })
      expect(words[LINK_ERROR_KEYS[code]], code).toBeString()
    }
    expect(linkReturnOf('?error=<script>alert(1)</script>')).toEqual({ kind: 'error', code: 'state_invalid' })
    expect(linkReturnOf('?error=')).toEqual({ kind: 'error', code: 'state_invalid' })
  })

  test('the return is taken out of the address (other parameters and the hash stay); nothing to take out is null', () => {
    expect(withoutLinkReturn('http://localhost:5180/account/git-accounts?linked=github')).toBe('/account/git-accounts')
    expect(withoutLinkReturn('http://localhost:5180/account/git-accounts?error=cancelled&tab=1#top')).toBe('/account/git-accounts?tab=1#top')
    expect(withoutLinkReturn('http://localhost:5180/account/git-accounts')).toBeNull()
  })

  test('only an http(s) address is followed, never a script or something that is not an address', () => {
    expect(safeLinkUrl('https://github.com/login/oauth/authorize?client_id=x')).toBe('https://github.com/login/oauth/authorize?client_id=x')
    expect(safeLinkUrl('http://127.0.0.1:4600/login/oauth/authorize')).toBe('http://127.0.0.1:4600/login/oauth/authorize')
    expect(safeLinkUrl('javascript:alert(1)')).toBeNull()
    expect(safeLinkUrl('data:text/html,hi')).toBeNull()
    expect(safeLinkUrl('/relative')).toBeNull()
    expect(safeLinkUrl('')).toBeNull()
  })

  test('an account unlinked meanwhile (another tab) leaves the list; other refusals are named, with the request id when there is one', () => {
    expect(gitAccountsProblem(refusal('not_found', 404))).toEqual({ key: 'web.account.gitAccounts.alreadyGone', gone: true })
    expect(gitAccountsProblem(refusal('unavailable', 503))).toEqual({ key: 'web.account.gitAccounts.unavailable' })
    expect(gitAccountsProblem(refusal('rate_limited', 429, { details: { retryAfterSeconds: 12 } }))).toMatchObject({ key: 'web.common.rateLimited' })
    expect(gitAccountsProblem(refusal('network', 0))).toEqual({ key: 'cloud.common.offline' })
    expect(gitAccountsProblem(refusal('internal', 500, { requestId: 'req-1' }))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req-1' } })
    expect(gitAccountsProblem(new Error('boom'))).toEqual({ key: 'web.common.unexpected' })
  })

  test('every key the tab uses is in en.json', () => {
    for (const k of ['heading', 'intro', 'github', 'link', 'linking', 'linkedAs', 'linkedNow', 'notLinked', 'notAvailable', 'unavailable', 'unlink', 'unlinkOf', 'unlinkTitle', 'unlinkBody', 'unlinking', 'unlinkedNow', 'alreadyGone']) {
      expect(words[`web.account.gitAccounts.${k}`], k).toBeString()
    }
    expect(words['web.account.tabs.gitAccounts']).toBeString()
  })
})
