import { describe, expect, test } from 'bun:test'
import { isSameRepository, keysOfRepository, repositoryAddress, repositoryKey } from '../addresses.ts'

describe('the same repository under two addresses', () => {
  const same: Array<[string, string]> = [
    ['git@github.com:acme/shop.git', 'https://github.com/Acme/Shop'],
    ['ssh://git@ssh.github.com:443/acme/shop.git', 'https://github.com/acme/shop.git'],
    ['https://person@github.com/acme/shop.git/', 'https://github.com/acme/shop'],
    ['work:acme/shop', 'ssh://git@work/acme/shop.git'],
    ['git@gitlab.example.test:group/sub/shop.git', 'https://gitlab.example.test:8443/group/sub/shop.git'],
    ['git@gitlab.example.test:group/shop.git', 'https://gitlab.example.test/gitlab/group/shop.git'],
    ['ssh://git@code.example.test:7999/pay/shop.git', 'https://code.example.test/scm/PAY/shop.git'],
    ['git@ssh.dev.azure.com:v3/acme/Web%20Shop/api', 'https://acme@dev.azure.com/acme/Web%20Shop/_git/api'],
    ['https://acme.visualstudio.com/DefaultCollection/web/_git/api', 'https://dev.azure.com/acme/web/_git/api'],
    ['https://dev.azure.com/acme/_git/shop', 'https://dev.azure.com/acme/shop/_git/shop'],
    ['acme@vs-ssh.visualstudio.com:v3/acme/web/api', 'https://dev.azure.com/acme/web/_git/api'],
    ['http://127.0.0.1:4110/acme/shop.git', 'http://127.0.0.1:4110/acme/shop.git'],
  ]
  for (const [one, other] of same) test(`${one} is ${other}`, () => expect([isSameRepository(one, other), isSameRepository(other, one)]).toEqual([true, true]))

  const others: Array<[string, string]> = [
    ['https://github.com/acme/shop.git', 'https://gitlab.com/acme/shop.git'],
    ['https://github.com/acme/shop.git', 'https://github.com/globex/shop.git'],
    ['https://github.com/acme/shop.git', 'https://github.com/acme/shop-old.git'],
    ['git@github.com:shop/shop.git', 'https://github.com/x/shop/shop.git'],
    ['http://127.0.0.1:4110/acme/shop.git', 'http://127.0.0.1:4111/acme/shop.git'],
    ['https://code.example.test/a/shop', 'https://code.example.test/b/a/shop'],
    ['/home/ada/shop', '/home/ada/shop'],
    ['C:\\work\\shop', 'C:\\work\\shop'],
    ['file:///srv/git/shop.git', 'file:///srv/git/shop.git'],
    ['https://github.com/acme/../shop', 'https://github.com/shop/shop'],
    ['', ''],
  ]
  for (const [one, other] of others) test(`${one || 'nothing'} is not ${other || 'nothing'}`, () => expect([isSameRepository(one, other), isSameRepository(other, one)]).toEqual([false, false]))

  test('the keys say the same as the comparison, for every two of these addresses of which one is a web address', () => {
    const all = [...new Set([...same, ...others].flat())]
    let found = 0
    for (const web of all.filter((address) => /^https?:/.test(address))) {
      for (const asked of all) {
        const key = repositoryKey(asked)
        const isOne = key !== null && keysOfRepository(web).includes(key)
        expect({ web, asked, isOne }).toEqual({ web, asked, isOne: isSameRepository(asked, web) })
        if (isOne) found++
      }
    }
    expect(found).toBeGreaterThan(same.length)
  })

  test('a folder and a name without an owner are no address', () => {
    for (const text of ['../shop', 'shop', 'https://github.com/shop', 'ftp://example.test/a/b']) expect({ text, address: repositoryAddress(text) }).toEqual({ text, address: null })
  })
})
