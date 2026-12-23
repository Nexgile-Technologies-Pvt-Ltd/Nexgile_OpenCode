/**
 * SRC-4.1 (#901): which folder a page of a connected tree is in, without a database. The rest of the table is tested with
 * the connectors that use it (`../__tests__/knowledge-confluence.integration.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { foldersOfPath } from '../sources.ts'
import { cleanItem } from '../sync-rules.ts'
import { treeOf, type NodeChoice, type TreeNode } from './source-nodes.ts'

type Line = [id: string, parentId: string | null, more?: Partial<TreeNode>]
const nodes = (...lines: Line[]): TreeNode[] => lines.map(([id, parentId, more]) => ({ id, kind: 'page', parentId, name: id.toUpperCase(), labelled: false, ...more }))
const tree = (choice: NodeChoice, ...lines: Line[]) => Object.fromEntries(treeOf(nodes(...lines), choice))
const ALL: NodeChoice = { of: 'all' }

describe('the tree of a source as folders', () => {
  test('a page with pages below it is a folder with its own file in it; one without is a file in the folder above', () => {
    expect(tree(ALL, ['home', null], ['orders', 'home'], ['limits', 'orders'], ['about', 'home'], ['alone', null])).toEqual({
      home: ['HOME'],
      orders: ['HOME', 'ORDERS'],
      limits: ['HOME', 'ORDERS'],
      about: ['HOME'],
      alone: [],
    })
  })

  test('the order of the list does not matter, and a page moved below another one is in its folder', () => {
    const lines: Line[] = [['a', null], ['b', 'a'], ['c', 'b'], ['d', null]]
    expect(tree(ALL, ...lines.toReversed())).toEqual(tree(ALL, ...lines))
    expect(tree(ALL, ['a', null], ['b', 'a'], ['c', 'd'], ['d', null])).toEqual({ a: ['A'], b: ['A'], c: ['D'], d: ['D'] })
  })

  test('folders of the document system are folders and no files; one that is empty is in no path', () => {
    expect(tree(ALL, ['rules', null, { kind: 'folder' }], ['vat', 'rules'], ['empty', null, { kind: 'folder' }])).toEqual({ vat: ['RULES'] })
  })

  test('what is above is not known: the page stands at the top', () => {
    expect(tree(ALL, ['page', 'whiteboard'], ['below', 'page'])).toEqual({ page: ['PAGE'], below: ['PAGE'] })
  })

  test('one page with everything below it: the pages above it are no folders, and the others are not chosen', () => {
    const lines: Line[] = [['home', null], ['orders', 'home'], ['limits', 'orders'], ['box', 'orders', { kind: 'folder' }], ['deep', 'box'], ['about', 'home']]
    expect(tree({ of: 'page', id: 'orders' }, ...lines)).toEqual({ orders: ['ORDERS'], limits: ['ORDERS'], deep: ['ORDERS', 'BOX'] })
    expect(tree({ of: 'page', id: 'about' }, ...lines)).toEqual({ about: [] })
    expect(tree({ of: 'page', id: 'gone' }, ...lines)).toEqual({})
  })

  test('a label: only its pages, in the folders they have in the space; a page is a folder only for chosen ones below it', () => {
    const lines: Line[] = [['home', null], ['orders', 'home', { labelled: true }], ['limits', 'orders'], ['about', 'home'], ['team', 'about', { labelled: true }]]
    expect(tree({ of: 'label' }, ...lines)).toEqual({ orders: ['HOME'], team: ['HOME', 'ABOUT'] })
    expect(tree({ of: 'label' }, ...lines.slice(0, 1), ['orders', 'home', { labelled: true }], ['limits', 'orders', { labelled: true }])).toEqual({ orders: ['HOME', 'ORDERS'], limits: ['HOME', 'ORDERS'] })
  })

  test('pages that are below each other, because one was moved while the list was read, are all there', () => {
    const found = tree(ALL, ['a', 'c'], ['b', 'a'], ['c', 'b'], ['self', 'self'], ['d', 'c'])
    expect(Object.keys(found).sort()).toEqual(['a', 'b', 'c', 'd', 'self'])
    for (const path of Object.values(found)) expect(path.length).toBeLessThanOrEqual(4)
    expect(Object.keys(tree({ of: 'page', id: 'a' }, ['a', 'c'], ['b', 'a'], ['c', 'b'])).sort()).toEqual(['a', 'b', 'c'])
  })

  test('a very deep tree and a title of any kind give a path the sync can store', () => {
    const deep = Array.from({ length: 20_000 }, (_, i): Line => [`p${i}`, i === 0 ? null : `p${i - 1}`, { name: `😀${'x'.repeat(254)}` }])
    const found = treeOf(nodes(...deep), ALL)
    expect(found.size).toBe(20_000)
    const last = found.get('p19999')!
    expect(last.length).toBe(20)
    expect(last.every((name) => name.isWellFormed())).toBe(true)
  })

  test('two pages with one title each have their file, and a slash in a title is no folder', () => {
    const found = treeOf(nodes(['top', null, { name: 'Prices / Fees' }], ['one', 'top', { name: 'Rates' }], ['two', 'top', { name: 'Rates' }]), ALL)
    const files = [...found].map(([id, folders]) => cleanItem({ externalId: id, name: `${id === 'top' ? 'Prices / Fees' : 'Rates'}.html`, folderPath: folders, version: '1', contentType: 'text/html', sizeBytes: null }))
    expect(files.map((f) => [f.name, f.folders])).toEqual([
      ['Prices - Fees.html', ['Prices - Fees']],
      ['Rates.html', ['Prices - Fees']],
      ['Rates.html', ['Prices - Fees']],
    ])
  })

  test('six levels: the same tree down to level five, and what is deeper is joined', () => {
    const found = treeOf(nodes(...Array.from({ length: 7 }, (_, i): Line => [`l${i + 1}`, i === 0 ? null : `l${i}`])), ALL)
    expect(foldersOfPath(found.get('l5')!)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5'])
    expect(foldersOfPath(found.get('l6')!)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5 - L6'])
    expect(foldersOfPath(found.get('l7')!)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5 - L6'])
  })
})
