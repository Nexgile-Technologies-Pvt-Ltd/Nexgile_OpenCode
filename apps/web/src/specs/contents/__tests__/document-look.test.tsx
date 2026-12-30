/** PGE-4: what a row of the tree beside a document shows after the name, and what is read out of it. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { i18n, render, textOf } from '../../__tests__/fixtures'
import { documentLook } from '../document-look'
import type { TreeNode, TreeRow } from '../spec-tree'

const row = (over: Partial<TreeNode>): TreeRow => ({ node: { kind: 'features', key: 'features', title: 'Features', href: null, flags: { open: 0, mine: 0 }, children: [], ...over } as TreeNode, expanded: false }) as TreeRow
const look = (over: Partial<TreeNode>, isCounted = true, below?: number) => {
  const { words, mark } = documentLook(i18n.t, row(over), isCounted, below)
  const html = mark ? render(createElement('span', null, mark)) : ''
  return { words, suggested: /data-suggestions-mark="(\d+)"/.exec(html)?.[1], shown: /data-number="([^"]+)"/.exec(html)?.[1], flags: /data-count="(\d+)"/.exec(html)?.[1], text: textOf(html).trim() }
}

describe('what stands after the name', () => {
  test('nothing where nothing waits', () => {
    expect(look({})).toEqual({ words: '', suggested: undefined, shown: undefined, flags: undefined, text: '' })
    expect(look({ suggestions: 0 }).words).toBe('')
  })
  test('suggestions that wait have a mark of their own, and are said after what is open', () => {
    expect(look({ suggestions: 1 })).toMatchObject({ words: '1 suggestion to accept or reject', suggested: '1', shown: '1', flags: undefined, text: '' })
    expect(look({ suggestions: 12, flags: { open: 3, mine: 1 } })).toMatchObject({ words: '3 open flags, 1 waits for you, 12 suggestions to accept or reject', suggested: '12', flags: '3' })
    expect(look({ flags: { open: 2, mine: 0 } })).toMatchObject({ words: '2 open flags', suggested: undefined, flags: '2' })
  })
  test('a large number is short on the row and whole in the words', () => {
    expect(look({ suggestions: 140 })).toMatchObject({ words: '140 suggestions to accept or reject', suggested: '140', shown: '99+' })
  })
  test('BIG-1: in a long tree how many stand below, read out first; a row with none says nothing', () => {
    expect(look({}, true, 1_187)).toEqual({ words: '1,187 inside', suggested: undefined, shown: undefined, flags: undefined, text: '1,187' })
    expect(look({ suggestions: 1, flags: { open: 2, mine: 0 } }, true, 12)).toMatchObject({ words: '12 inside, 2 open flags, 1 suggestion to accept or reject', suggested: '1', flags: '2' })
    expect(look({}, true, 0)).toEqual(look({}))
  })
})
