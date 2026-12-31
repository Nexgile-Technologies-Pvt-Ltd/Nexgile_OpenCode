import { describe, expect, test } from 'bun:test'
import type { RunnerPersonGitServer } from '@nexgile/platform-client/internal'
import { addressAsked, addressesOf, nameOf, remotesOf, repositoryAt, repositoryOfOurs, serverAt } from '../addresses.ts'

const GITHUB = { webBase: 'https://github.com', hostname: 'github.com' }
const server = (provider: RunnerPersonGitServer['provider'], baseUrl: string, fullName: string, cloneUrl: string): RunnerPersonGitServer => ({
  provider, host: new URL(baseUrl).host, baseUrl, readsHere: provider !== 'github', repositories: [{ id: Bun.randomUUIDv7(), fullName, cloneUrl }], person: null, needs: null,
})
const github = server('github', 'https://github.com', 'acme/shop', 'https://github.com/acme/shop.git')
const gitlab = server('gitlab', 'https://git.contoso.test/gitlab', 'shop/web/orders', 'https://git.contoso.test/gitlab/shop/web/orders.git')
const inside = server('gitlab', 'https://git.contoso.test', 'gitlab/tools', 'https://git.contoso.test/gitlab/tools.git')
const azure = server('azure_devops', 'https://dev.azure.com/contoso', 'contoso/Fabrikam Fiber/Web & Shop Österreich', 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20%26%20Shop%20%C3%96sterreich')
const same = server('azure_devops', 'https://dev.azure.com/fabrikam', 'fabrikam/Tools/tools', 'https://dev.azure.com/fabrikam/Tools/_git/tools')
const cloud = server('bitbucket', 'https://bitbucket.org/contoso', 'contoso/web-shop', 'https://bitbucket.org/contoso/web-shop.git')
const dataCenter = server('bitbucket', 'https://bitbucket.contoso.test/git', 'LEDGER/books', 'https://bitbucket.contoso.test/git/scm/ledger/books.git')
const ALL = [github, gitlab, inside, azure, same, cloud, dataCenter]
const known = (of: RunnerPersonGitServer) => addressesOf(of, of.repositories[0]!, GITHUB)

describe('the addresses of a repository', () => {
  test('are all that a remote has at each kind of server', () => {
    expect(known(github)).toEqual(['https://github.com/acme/shop.git', 'https://github.com/acme/shop', 'git@github.com:acme/shop.git', 'ssh://git@github.com/acme/shop.git', 'git@github.com:acme/shop', 'ssh://git@github.com/acme/shop'])
    expect(known(gitlab)).toEqual(expect.arrayContaining(['https://git.contoso.test/gitlab/shop/web/orders', 'git@git.contoso.test:shop/web/orders.git']))
    expect(known(azure)).toEqual([azure.repositories[0]!.cloneUrl!, azure.repositories[0]!.cloneUrl!.replace('://', '://contoso@')])
    expect(known(same)).toEqual(expect.arrayContaining(['https://dev.azure.com/fabrikam/Tools/_git/tools', 'https://dev.azure.com/fabrikam/_git/tools', 'https://fabrikam@dev.azure.com/fabrikam/_git/tools']))
    expect(known(cloud)).toEqual(expect.arrayContaining(['https://bitbucket.org/contoso/web-shop.git', 'git@bitbucket.org:contoso/web-shop.git']))
    expect(known(dataCenter)).toEqual(expect.arrayContaining(['https://bitbucket.contoso.test/git/scm/ledger/books.git', 'ssh://git@bitbucket.contoso.test:7999/ledger/books.git', 'git@bitbucket.contoso.test:ledger/books']))
  })

  test('each lead back to it, in any case and with a user name before the host', () => {
    for (const one of ALL) {
      for (const address of known(one)) expect([address, repositoryAt(ALL, address, GITHUB)?.server]).toEqual([address, one])
      expect(repositoryAt(ALL, one.repositories[0]!.cloneUrl!.toUpperCase().replace('HTTPS://', 'https://somebody@'), GITHUB)?.server).toBe(one)
    }
    for (const none of ['https://github.com/acme/shop-api.git', 'https://git.contoso.test/shop/web/orders.git', 'https://dev.azure.com/other/Fabrikam%20Fiber/_git/x', 'not an address', '', 'file:///acme/shop', 'https://github.com/%zz']) expect([none, repositoryAt(ALL, none, GITHUB)]).toEqual([none, null])
  })
})

test('a server is known by the longest address that fits', () => {
  const at = (host: string, path: string) => serverAt(ALL, addressAsked('https', host, path), GITHUB)
  expect(at('git.contoso.test', 'gitlab/any/thing.git')).toBe(gitlab)
  expect(at('git.contoso.test', 'gitlabs/any.git')).toBe(inside)
  expect(at('dev.azure.com', 'Contoso/Fabrikam Fiber/_git/100% & more?')).toBe(azure)
  expect(at('dev.azure.com', 'fabrikam/x/_git/y')).toBe(same)
  expect(at('dev.azure.com', 'nobody/x/_git/y')).toBeNull()
  expect(at('bitbucket.org', 'contoso-2/x.git')).toBeNull()
  expect(at('bitbucket.contoso.test', 'git/scm/x/y.git')).toBe(dataCenter)
  expect(at('github.com.evil.test', 'acme/shop')).toBeNull()
  expect(ALL.map(nameOf)).toEqual(['github.com', 'git.contoso.test/gitlab', 'git.contoso.test', 'dev.azure.com/contoso', 'dev.azure.com/fabrikam', 'bitbucket.org/contoso', 'bitbucket.contoso.test/git'])
  expect(nameOf({ provider: 'gitlab', host: 'gitlab.com' })).toBe('gitlab.com')
})

test('the patterns for remotes name one server each', () => {
  expect(remotesOf(azure, GITHUB)).toEqual(['https://dev.azure.com/contoso/**', 'https://*@dev.azure.com/contoso/**'])
  expect(remotesOf(cloud, GITHUB)).toEqual(['https://bitbucket.org/contoso/**', 'git@bitbucket.org:*/**', 'ssh://git@bitbucket.org/**'])
  expect(remotesOf(dataCenter, GITHUB)).toContain('ssh://git@bitbucket.contoso.test:7999/**')
})

test('an address of the platform says which repository, and what for', () => {
  const base = 'https://platform.test/api/v1/git-person'
  const id = '0193a000-0000-7000-8000-0000000000a1'
  expect(repositoryOfOurs(base, `${base}/${id}.git`)).toEqual({ id, for: 'push' })
  expect(repositoryOfOurs(base, `${base}/${id}.git/info/lfs`)).toEqual({ id, for: 'push' })
  expect(repositoryOfOurs(base, `${base}/read/${id}.git`)).toEqual({ id, for: 'read' })
  for (const other of [`${base}/${id}`, `${base}/${id}.git-api.git`, `${base}/read/x`, `${base}/`]) expect([other, repositoryOfOurs(base, other)?.id]).toEqual([other, ''])
  expect(repositoryOfOurs(base, `https://platform.test/api/v1/git-persona/${id}.git`)).toBeUndefined()
  expect(repositoryOfOurs('', `${base}/${id}.git`)).toBeUndefined()
})
