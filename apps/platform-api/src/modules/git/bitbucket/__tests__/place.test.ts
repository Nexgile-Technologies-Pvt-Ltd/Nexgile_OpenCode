/** RPO-4 (#973): the workspace, project or repository an address names, on Bitbucket Cloud and on a server of one's own. */
import { describe, expect, test } from 'bun:test'
import { bitbucketPlaceOf, placeOfConnection, storedPlace, type BitbucketPlace } from '../place.ts'

const placed = (text: string): BitbucketPlace => {
  const place = bitbucketPlaceOf(text)
  if ('problem' in place) throw new Error(`${text}: ${place.problem}`)
  return place
}
const said = (text: string) => {
  const p = placed(text)
  return [p.product, p.baseUrl, p.kind, storedPlace(p).accountLogin]
}

describe('Bitbucket Cloud', () => {
  test('the address of a workspace, a project and a repository, as the browser shows it and as it is cloned', () => {
    for (const text of ['https://bitbucket.org/contoso', 'bitbucket.org/contoso/', ' https://www.bitbucket.org/contoso ', 'https://bitbucket.org/contoso/workspace/overview', 'https://bitbucket.org/contoso/workspace/repositories/', 'https://bitbucket.org/contoso?sort=-updated']) {
      expect(said(text), text).toEqual(['cloud', 'https://bitbucket.org/contoso', 'workspace', 'contoso'])
    }
    expect(said('https://bitbucket.org/contoso/workspace/projects/SHOP')).toEqual(['cloud', 'https://bitbucket.org/contoso', 'project', 'contoso/SHOP'])
    for (const text of [
      'https://bitbucket.org/contoso/shop',
      'https://bitbucket.org/contoso/shop/src/main/',
      'https://bitbucket.org/contoso/shop/pull-requests/12',
      'https://bitbucket.org/contoso/shop.git',
      'https://ada@bitbucket.org/contoso/shop.git',
      'https://x-token-auth@bitbucket.org/contoso/shop.git',
      'git@bitbucket.org:contoso/shop.git',
      'ssh://git@bitbucket.org/contoso/shop.git',
    ]) {
      expect(said(text), text).toEqual(['cloud', 'https://bitbucket.org/contoso', 'repository', 'contoso/shop'])
    }
  })

  test('what is no workspace is refused, and a password in the address too', () => {
    for (const text of ['https://bitbucket.org', 'https://bitbucket.org/', 'https://bitbucket.org/dashboard/overview', 'https://bitbucket.org/account/settings', 'https://bitbucket.org/con%20toso', 'https://bitbucket.org:8443/contoso', 'https://api.bitbucket.org/2.0/repositories/contoso', 'https://bitbucket.org/contoso/..%2f..']) {
      expect(bitbucketPlaceOf(text), text).toEqual({ problem: expect.stringContaining('Bitbucket Cloud') })
    }
    expect(bitbucketPlaceOf('https://x-token-auth:abc@bitbucket.org/contoso/shop.git')).toEqual({ problem: 'must not contain a password' })
    expect(bitbucketPlaceOf('http://bitbucket.org/contoso')).toEqual({ problem: 'must start with https://' })
  })
})

describe('Bitbucket Data Center', () => {
  test('the server, a project and a repository, also below a path of the server', () => {
    for (const text of ['https://git.contoso.test', 'https://GIT.contoso.test/', 'https://git.contoso.test/dashboard', 'https://git.contoso.test/projects', 'https://git.contoso.test/login?next=/projects']) {
      expect(said(text), text).toEqual(['data_center', 'https://git.contoso.test', 'server', 'git.contoso.test'])
    }
    expect(said('https://tools.contoso.test:7990/bitbucket/')).toEqual(['data_center', 'https://tools.contoso.test:7990/bitbucket', 'server', 'tools.contoso.test:7990'])
    expect(said('https://tools.contoso.test/bitbucket/projects/SHOP')).toEqual(['data_center', 'https://tools.contoso.test/bitbucket', 'project', 'SHOP'])
    expect(said('https://git.contoso.test/users/ada')).toEqual(['data_center', 'https://git.contoso.test', 'project', '~ada'])
    for (const text of ['https://git.contoso.test/projects/SHOP/repos/orders/browse', 'https://git.contoso.test/scm/shop/orders.git', 'https://ada@git.contoso.test/scm/shop/orders.git']) {
      expect(said(text), text).toEqual(['data_center', 'https://git.contoso.test', 'repository', 'SHOP/orders'])
    }
    expect(said('https://git.contoso.test/scm/~ada/notes.git')).toEqual(['data_center', 'https://git.contoso.test', 'repository', '~ada/notes'])
  })

  test('a name alone is no address', () => {
    for (const text of ['contoso', '', 'https://', 'a b', 'git contoso test']) expect(bitbucketPlaceOf(text), text).toHaveProperty('problem')
    expect(bitbucketPlaceOf('https://git.contoso.test/projects/a%2Fb')).toEqual({ problem: 'does not name a project of Bitbucket' })
    expect(bitbucketPlaceOf('https://git.contoso.test/projects/%E0%A4%A')).toHaveProperty('problem')
  })
})

test('a connection leads to the same place again', () => {
  for (const text of ['https://bitbucket.org/contoso', 'https://bitbucket.org/contoso/workspace/projects/SHOP', 'https://bitbucket.org/contoso/shop', 'https://git.contoso.test:7990/bitbucket', 'https://git.contoso.test/projects/SHOP', 'https://git.contoso.test/users/ada/repos/notes']) {
    const place = placed(text)
    expect(placeOfConnection({ baseUrl: place.baseUrl, host: place.host, ...storedPlace(place) }), text).toEqual(place)
  }
  expect(() => placeOfConnection({ baseUrl: 'https://bitbucket.org/contoso', host: 'bitbucket.org', accountLogin: 'contoso', accountType: 'server' })).toThrow('not a place')
})
