import { describe, expect, test } from 'bun:test'
import { sameAddress } from '../routes.ts'
import { candidates, inRepository, isOnMachine } from '../paths.ts'

describe('where a file is in the repository', () => {
  test('the folders of build systems, and the name of the repository', () => {
    const of = (path: string) => inRepository(path, 'acme/shop')
    expect(of('/home/runner/work/shop/shop/src/a.ts')).toBe('src/a.ts')
    expect(of('/builds/acme/shop/src/a.ts')).toBe('src/a.ts')
    expect(of('D:\\a\\shop\\shop\\src\\a.ts')).toBe('src/a.ts')
    expect(of('/Users/me/code/Shop/src/shop/a.ts')).toBe('src/shop/a.ts')
    expect(of('/github/workspace/src/a.ts')).toBe('src/a.ts')
    expect(of('/home/vsts/work/1/s/src/a.ts')).toBe('src/a.ts')
    expect(of('D:\\a\\1\\s\\src\\a.ts')).toBe('src/a.ts')
    expect(of('/opt/atlassian/pipelines/agent/build/src/a.ts')).toBe('src/a.ts')
    expect(of('/somewhere/else/a.ts')).toBeNull()
    // a file with the name of the repository is no folder
    expect(of('/somewhere/shop')).toBeNull()
  })
  test('what is on a machine, and what it may be', () => {
    expect(['/src/a.ts', 'C:\\src\\a.ts', 'c:/a.ts', 'src/a.ts', './a.ts'].map(isOnMachine)).toEqual([true, true, true, false, false])
    expect(candidates('/a/b/c.ts')).toEqual(['a/b/c.ts', 'b/c.ts', 'c.ts'])
    expect(candidates(`/${Array.from({ length: 20 }, (_, i) => i).join('/')}`)).toHaveLength(8)
  })
})

test('one repository under its addresses', () => {
  const same = ['https://github.com/acme/shop.git', 'git@github.com:acme/shop', 'https://GitHub.com/Acme/Shop/', 'ssh://git@github.com/acme/shop.git', 'https://user:key@github.com/acme/shop?a=b']
  expect(new Set(same.map(sameAddress))).toEqual(new Set(['github.com/acme/shop']))
  expect(sameAddress('https://git.example.test:8443/acme/shop')).toBe('git.example.test:8443/acme/shop')
  expect(sameAddress('https://github.com/acme/shop-2')).not.toBe(sameAddress('https://github.com/acme/shop'))
})
