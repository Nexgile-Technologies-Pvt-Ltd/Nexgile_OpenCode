/** PGE-4: what a row of the tree beside a document shows after the name, and what is read out of it. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { Folder, SquareDashed } from 'lucide-react'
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
  test('DPH-6: how many cases have no answer, a mark for a page that is complete, and nothing for one that nobody looked at', () => {
    const depth = (open: number, state: 'open' | 'complete' | 'unchecked' | 'empty') => ({ requirements: 14, criteria: 163, open, unchecked: 0, state })
    const marked = (over: Partial<TreeNode>) => {
      const { words, mark } = documentLook(i18n.t, row(over), true)
      const html = mark ? render(createElement('span', null, mark)) : ''
      return { words, mark: /data-depth-mark="([^"]+)"/.exec(html)?.[1], shown: /data-number="([^"]+)"/.exec(html)?.[1], title: /title="([^"]+)"/.exec(html)?.[1] }
    }
    expect(marked({ openCases: 6, depth: depth(6, 'open') })).toEqual({ words: '6 cases without an answer', mark: '6', shown: '6', title: '6 cases without an answer. 14 requirements, 163 criteria' })
    expect(marked({ openCases: 1_200 })).toEqual({ words: '1,200 cases without an answer', mark: '1200', shown: '99+', title: '1,200 cases without an answer' })
    expect(marked({ openCases: 0, depth: depth(0, 'complete') })).toEqual({ words: 'every case has an answer', mark: 'complete', shown: undefined, title: 'every case has an answer. 14 requirements, 163 criteria' })
    for (const state of ['unchecked', 'empty'] as const) expect(marked({ openCases: 0, depth: depth(0, state) })).toEqual({ words: '', mark: undefined, shown: undefined, title: undefined })
    // beside what is open on it, and in one list with it
    expect(look({ openCases: 2, suggestions: 1, flags: { open: 3, mine: 0 } }).words).toBe('3 open flags, 1 suggestion to accept or reject, 2 cases without an answer')
  })
  test('several marks are one group, so that they stand below the name where they leave it no room; one alone stands beside it', () => {
    const grouped = (over: Partial<TreeNode>, below?: number) => render(createElement('span', null, documentLook(i18n.t, row(over), true, below).mark)).includes('class="tree-marks"')
    expect([grouped({ suggestions: 1 }), grouped({ openCases: 2 }), grouped({ flags: { open: 2, mine: 0 } }), grouped({}, 12)]).toEqual([false, false, false, false])
    expect([grouped({ suggestions: 1, flags: { open: 2, mine: 0 } }), grouped({ openCases: 1, suggestions: 1, flags: { open: 2, mine: 0 } }), grouped({ suggestions: 1 }, 12)]).toEqual([true, true, true])
  })
  test('DGN-5: the place of a design has a symbol of its own and says that nobody wrote it; a feature that only holds others together looks like a folder', () => {
    const at = (over: Partial<TreeNode>) => documentLook(i18n.t, row({ kind: 'place', title: 'Gift cards', ...over } as Partial<TreeNode>), true)
    expect(at({ href: '/design/gift-cards' })).toMatchObject({ icon: SquareDashed, words: 'not written yet', isEmpty: true, tip: 'Gift cards: not written yet', mark: null })
    expect(at({ href: null })).toMatchObject({ icon: Folder, words: '', mark: null })
    expect(at({ href: null }).isEmpty).toBeUndefined()
  })
})
