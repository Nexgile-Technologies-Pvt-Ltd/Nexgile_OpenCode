/** PRQ-7: a person's own key for signing on `/account/git-accounts` (`OwnSigningKey.tsx`). */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PersonGitPlace, SigningKeys, type SigningKey } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { keyPlaces, OwnSigningKeyView } from '../OwnSigningKey'

const key = (over: Partial<SigningKey> = {}): SigningKey => ({
  id: '0199c0de-0000-7000-8000-000000000001', kind: 'ssh-ed25519', publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEv0v9q9Xw nexgile@acme-dev', fingerprint: 'SHA256:abc', origin: 'made', state: 'signs',
  account: null, createdAt: '2027-01-04T10:00:00.000Z', createdBy: 'Eddie Editor', signsFrom: '2027-01-04T10:00:00.000Z', endsAt: null, ...over,
})
const place = (over: Partial<PersonGitPlace> = {}): PersonGitPlace => PersonGitPlace.parse({
  provider: 'github', baseUrl: 'https://github.com', host: 'github.com', canSignIn: true, state: 'valid', person: { login: 'acme-editor', name: 'Eddie Editor', email: 'editor@acme.test' },
  accountId: '0199c0de-0000-7000-8000-000000000009', linkedAt: '2027-01-01T10:00:00.000Z', signature: null, keyPage: 'https://github.com/settings/ssh/new', ...over,
})
const keys = (over: Partial<SigningKeys> = {}): SigningKeys => SigningKeys.parse({ key: key(), next: null, ended: [], ...over })
const view = (signing: SigningKeys, places = [place()]) => render(createElement(OwnSigningKeyView, { org: { name: 'Acme Dev', personal: false, places }, signing, said: null, problem: null, onOpen: () => {} }))
const buttons = (html: string) => [...html.matchAll(/<button[^>]*data-signing-([a-z-]+)=""/g)].map(m => m[1])

describe('a person’s own key', () => {
  test('says without one who signs, and offers to make one', () => {
    const html = view(keys({ key: null }))
    expect(html).toContain('data-own-signing="off"')
    expect(textOf(html)).toContain('Without one, the key of Acme Dev signs them if there is one, and you stay the author.')
    expect(buttons(html)).toEqual(['make'])
  })

  test('shows its public half with what can be done, and does not name the person to themselves', () => {
    const html = view(keys())
    expect(buttons(html)).toEqual(['copy', 'change', 'where'])
    expect(textOf(html)).toContain('Made here on January 4, 2027.')
    expect(textOf(html)).not.toContain('Eddie Editor')
  })

  test('says what a server said of their last commit', () => {
    const at = (result: 'verified' | 'unverified') => textOf(view(keys(), [place({ signature: { at: '2027-01-05T10:00:00.000Z', result, doubt: result === 'verified' ? null : 'address', said: null } })]))
    expect(at('verified')).toContain('Verified at GitHub')
    expect(at('unverified')).toContain('At GitHub the key and the address editor@acme.test belong to two accounts')
    expect(textOf(view(keys()))).not.toContain('Verified at')
  })

  test('shows the one that waits, to use it now or to keep the old one', () => {
    const html = view(keys({ next: key({ id: '0199c0de-0000-7000-8000-000000000002', state: 'next', signsFrom: '2027-01-14T00:00:00.000Z' }) }))
    expect(buttons(html)).toEqual(['copy', 'where', 'copy', 'now', 'cancel', 'where'])
    expect(textOf(html)).toContain(en('web.settings.git.signing.next.help'))
  })

  test('is entered only where their account works, with the page of that server', () => {
    const bitbucket = (host: string) => place({ provider: 'bitbucket', host, baseUrl: `https://${host}` })
    const found = keyPlaces([place(), place({ state: 'ended' }), place({ state: null, accountId: null }), place({ keyPage: undefined }), bitbucket('bitbucket.org/acme'), bitbucket('git.acme.test')])
    expect(found.map(one => [one.host, one.product])).toEqual([['github.com', null], ['bitbucket.org/acme', 'cloud'], ['git.acme.test', 'data_center']])
  })
})
