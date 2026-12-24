import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { FILE_SEARCH_LIMIT } from '@nexgile/shared/search'
import { findFiles } from './find-files'

let root = ''
const add = (path: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), 'x')
}
const paths = async (query: string) => (await findFiles(root, query)).map(file => file.relativePath)

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'find-files-'))
  // A service of a Java shop: many files of the module "mall-order", the class looked for deep in another one
  for (let i = 0; i < FILE_SEARCH_LIMIT + 10; i++) add(`mall-order/src/Table${i}.java`)
  add('mall-order/pom.xml')
  add('mall-portal/pom.xml')
  add('mall-portal/src/main/java/com/shop/portal/controller/OmsPortalOrderController.java')
  add('mall-portal/target/classes/com/shop/portal/controller/OmsPortalOrderController.class')
  add('target/practice.txt')
  add('文档/订单取消.md')
  add('node_modules/order/index.js')
  add('.git/order')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('finding files for a mention', () => {
  test('a class deep in the repository is found by a word of its name, before the files of a folder of that name', async () => {
    const found = await paths('order')
    expect(found).toHaveLength(FILE_SEARCH_LIMIT)
    expect(found.slice(0, 2)).toEqual(['mall-order', 'mall-portal/src/main/java/com/shop/portal/controller/OmsPortalOrderController.java'])
    expect(await paths('OrderController')).toEqual(['mall-portal/src/main/java/com/shop/portal/controller/OmsPortalOrderController.java'])
  })

  test('what Maven built is left out, a folder "target" of the project is not', async () => {
    expect(await paths('omsportal')).toEqual(['mall-portal/src/main/java/com/shop/portal/controller/OmsPortalOrderController.java'])
    expect(await paths('practice')).toEqual(['target/practice.txt'])
  })

  test('a Chinese name; dependencies, hidden folders and what the agent may not use are not offered', async () => {
    expect(await paths('取消')).toEqual(['文档/订单取消.md'])
    expect((await paths('index.js'))).toEqual([])
    expect((await findFiles(root, '取消', path => path.endsWith('.md'))).length).toBe(0)
  })

  test('nothing typed gives the first files from the top; a folder that is not there gives none', async () => {
    const first = await findFiles(root, '')
    expect(first).toHaveLength(FILE_SEARCH_LIMIT)
    expect(first[0]!.relativePath).not.toContain('/')
    expect(await findFiles(join(root, 'nowhere'), 'order')).toEqual([])
  })
})
