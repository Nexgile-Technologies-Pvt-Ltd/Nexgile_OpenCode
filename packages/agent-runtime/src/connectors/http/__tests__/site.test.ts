/** What a connection sends along when a knowledge base reads a website with it (KBS-6). */
import { describe, expect, test } from 'bun:test'
import { headersOfSite } from '../site.ts'

const URL_OF = 'https://help.example.com/members/'
const of = (sign_in: unknown, secret: string | null = 'the-secret', more: object = {}) => headersOfSite('members', { settings: { url: URL_OF, sign_in, ...more } as never, secret })

describe('the sign-in of a connection for a website', () => {
  test('a key, a header, and a name with a password go along with each page', async () => {
    expect((await of('bearer'))?.headers).toEqual({ authorization: 'Bearer the-secret' })
    expect((await of({ header: 'X-Site-Key' }))?.headers).toEqual({ 'x-site-key': 'the-secret' })
    expect((await of({ basic: { user: 'reader' } }))?.headers).toEqual({ authorization: `Basic ${Buffer.from('reader:the-secret').toString('base64')}` })
    expect((await of('key_as_user'))?.headers).toEqual({ authorization: `Basic ${Buffer.from('the-secret:X').toString('base64')}` })
  })

  test('every other way is none for a site, and neither is a secret that is missing or cannot be sent', async () => {
    const oauth = { oauth: { token_url: 'https://id.example.com/token', client_id: 'x' } }
    for (const way of ['none', 'odd', oauth]) expect(await of(way)).toBeNull()
    expect(await of('bearer', null)).toBeNull()
    expect(await of('bearer', 'two\nlines')).toBeNull()
    expect(await of('bearer', 'x', { client_certificate: true })).toBeNull()
  })

  test('it is for the address of the connection and what is below it, on that server only', async () => {
    const { isFor } = (await of('bearer'))!
    for (const [address, isIt] of [
      [URL_OF, true], [`${URL_OF}gold?page=2`, true], [`${URL_OF}a/b`, true], ['https://help.example.com/members', false], ['https://help.example.com/prices', false], [`${URL_OF}../prices`, false], [`${URL_OF}%2e%2e/prices`, false], [`${URL_OF}..%2fprices`, false],
      ['http://help.example.com/members/', false], ['https://help.example.com:8443/members/', false], ['https://help.example.com.evil.example/members/', false], ['https://a:b@help.example.com/members/', false], ['no address', false],
    ] as const) expect([address, isFor(address)]).toEqual([address, isIt])
    const page = (await headersOfSite('one', { settings: { url: 'https://help.example.com/handbook', sign_in: 'bearer' } as never, secret: 'x' }))!
    expect(['https://help.example.com/handbook', 'https://help.example.com/handbook/2', 'https://help.example.com/handbooks'].map(page.isFor)).toEqual([true, true, false])
  })
})
