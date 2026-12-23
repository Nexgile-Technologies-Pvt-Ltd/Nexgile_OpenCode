/** RPO-4 (#973): a repository of Bitbucket by its addresses, in Cloud and on a server of one's own. */
import { describe, expect, it } from 'bun:test'
import { bitbucketAddressOf, bitbucketAddressOfUrl, isBitbucketFullName } from '../bitbucket.ts'

const HOST = 'code.example.com:8443'

describe('names', () => {
  it('two of them, as Bitbucket makes them; a person\'s own project begins with ~', () => {
    for (const name of ['contoso/shop', 'contoso/Shop.js', 'PAY/shop-api_2', '~ada/notes', '~ada@example.test/notes', `w/${'r'.repeat(128)}`]) expect({ name, is: isBitbucketFullName(name) }).toEqual({ name, is: true })
    for (const name of ['', 'contoso', 'contoso/', '/shop', 'a/b/c', 'contoso/..', './shop', 'contoso/a b', 'contoso/a%20b', 'contoso/~x', 'contoso/a\n', '~/shop', `w/${'r'.repeat(129)}`]) expect({ name, is: isBitbucketFullName(name) }).toEqual({ name, is: false })
  })
})

describe('bitbucketAddressOf', () => {
  it('Cloud: a repository, its clone address and a pull request with what follows it', () => {
    expect(bitbucketAddressOf('bitbucket.org', 'contoso/shop')).toEqual({ fullName: 'contoso/shop', pathPrefix: '', pullRequest: null })
    expect(bitbucketAddressOf('Bitbucket.ORG', '/contoso/shop.git/')).toMatchObject({ fullName: 'contoso/shop', pullRequest: null })
    expect(bitbucketAddressOf('bitbucket.org', 'contoso/shop/pull-requests/12')).toMatchObject({ fullName: 'contoso/shop', pullRequest: 12 })
    expect(bitbucketAddressOf('bitbucket.org', 'contoso/shop/pull-requests/12/diff')).toMatchObject({ pullRequest: 12 })
  })

  it('a server: at its root or below a path, by its pages and its clone addresses', () => {
    expect(bitbucketAddressOf(HOST, 'projects/PAY/repos/shop')).toEqual({ fullName: 'PAY/shop', pathPrefix: '', pullRequest: null })
    expect(bitbucketAddressOf(HOST, 'bitbucket/projects/PAY/repos/shop/pull-requests/7/overview')).toEqual({ fullName: 'PAY/shop', pathPrefix: 'bitbucket', pullRequest: 7 })
    expect(bitbucketAddressOf(HOST, 'bitbucket/scm/pay/shop.git')).toEqual({ fullName: 'pay/shop', pathPrefix: 'bitbucket', pullRequest: null })
    expect(bitbucketAddressOf(HOST, 'users/ada/repos/notes')).toMatchObject({ fullName: '~ada/notes' })
    expect(bitbucketAddressOf(HOST, 'scm/~ada/notes.git')).toMatchObject({ fullName: '~ada/notes' })
    // a path of the server that holds the words of its pages
    expect(bitbucketAddressOf(HOST, 'projects/repos/projects/PAY/repos/shop')).toEqual({ fullName: 'PAY/shop', pathPrefix: 'projects/repos', pullRequest: null })
  })

  it('no other page, and nothing with a path that could mean another repository', () => {
    for (const path of ['', '/', 'contoso', 'contoso/', 'contoso/../shop', 'contoso/shop/src/main', 'contoso/shop/issues/1', 'contoso/shop/pull-requests', 'contoso/shop/pull-requests/0', 'contoso/shop/pull-requests/1x', 'contoso/shop/pull-requests/new', 'contoso//shop', 'contoso/shop/..']) expect({ path, at: bitbucketAddressOf('bitbucket.org', path) }).toEqual({ path, at: null })
    for (const path of ['', 'contoso/shop', 'projects', 'projects/PAY', 'projects/PAY/repos', 'projects/PAY/repos/', 'repos/shop', 'scm', 'scm/pay', 'x/../scm/pay/shop.git', 'projects/PAY/repos/shop/browse', 'rest/api/latest/projects/PAY/repos/shop/commits', 'scm/pay/shop/info/refs']) expect({ path, at: bitbucketAddressOf(HOST, path) }).toEqual({ path, at: null })
  })
})

describe('bitbucketAddressOfUrl', () => {
  it('reads web addresses only', () => {
    expect(bitbucketAddressOfUrl('https://bitbucket.org/contoso/shop/pull-requests/12?w=1#comment-3')).toMatchObject({ fullName: 'contoso/shop', pullRequest: 12 })
    expect(bitbucketAddressOfUrl(`https://${HOST}/bitbucket/scm/pay/shop.git`)).toMatchObject({ fullName: 'pay/shop', pathPrefix: 'bitbucket' })
    for (const address of ['', 'contoso/shop', 'git@bitbucket.org:contoso/shop.git', 'ssh://git@bitbucket.org/contoso/shop.git', 'https://bitbucket.org/%E0%A4%A/shop', 'https://bitbucket.org.evil.example/contoso/shop', 'https://bitbucket.org:8443/contoso/shop', 'javascript:alert(1)']) expect({ address, at: bitbucketAddressOfUrl(address) }).toEqual({ address, at: null })
  })
})
