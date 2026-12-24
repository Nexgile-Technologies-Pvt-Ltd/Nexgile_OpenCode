import { describe, expect, test } from 'bun:test'
import { fileMatchRank, rankFileMatches } from '../files'

const file = (relativePath: string, type: 'file' | 'directory' = 'file') => ({ name: relativePath.slice(relativePath.lastIndexOf('/') + 1), relativePath, type })
const names = (files: ReadonlyArray<{ relativePath: string }>) => files.map((f) => f.relativePath)

describe('finding a file by what is typed', () => {
  test('a word inside a name is found, the name itself comes first, a folder of that name after the files\' names', () => {
    const files = [
      file('mall-order', 'directory'),
      file('mall-order/pom.xml'),
      file('portal/controller/OmsPortalOrderController.java'),
      file('admin/controller/OrderControllerTest.java'),
      file('admin/controller/OrderController.java'),
      file('README.md'),
    ]
    expect(names(rankFileMatches(files, 'OrderController'))).toEqual([
      'admin/controller/OrderController.java',
      'admin/controller/OrderControllerTest.java',
      'portal/controller/OmsPortalOrderController.java',
    ])
    expect(names(rankFileMatches(files, 'mall-order'))).toEqual(['mall-order', 'mall-order/pom.xml'])
  })

  test('letters in their order find a name last', () => {
    expect(fileMatchRank(file('a/OmsPortalOrderController.java'), 'omspoc')).toBe(1)
    expect(fileMatchRank(file('a/OmsPortalOrderController.java'), 'cop!')).toBe(0)
    // Letters scattered over a path say nothing, unless a path is typed
    expect(fileMatchRank(file('com/shop/portal/Cart.java'), 'omsportal')).toBe(0)
    expect(fileMatchRank(file('com/shop/portal/Cart.java'), 'shop/cart')).toBe(1)
  })

  test('names in other scripts, and accents a Mac writes in two parts', () => {
    expect(fileMatchRank(file('文档/订单取消.md'), '取消')).toBe(3)
    expect(fileMatchRank(file('文档/订单取消.md'), '文档/订')).toBe(2)
    expect(fileMatchRank(file('re\u0301sume\u0301.md'), 'résumé')).toBe(5)
    expect(fileMatchRank(file('Отчёт.docx'), 'отч')).toBe(4)
    expect(fileMatchRank(file('😀.md'), '😀')).toBe(5)
  })

  test('nothing typed finds nothing; a space typed after a name changes nothing', () => {
    expect(fileMatchRank(file('README.md'), '')).toBe(0)
    expect(fileMatchRank(file('README.md'), 'readme ')).toBe(5)
    expect(fileMatchRank(file('Makefile'), 'makefil')).toBe(4)
    expect(fileMatchRank(file('app availability.md'), 'app avail')).toBe(4)
  })
})
