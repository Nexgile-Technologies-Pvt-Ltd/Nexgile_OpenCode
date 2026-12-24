import { describe, expect, test } from 'bun:test'
import { followSelectedTab } from '../tab-strip'

/** A tab strip as the function reads it: made-up elements, for a runner without a document. */
function strip(names: string[], selected: string) {
  const seen: string[] = []
  const tabs = names.map(name => ({
    name,
    getAttribute: (key: string) => (key === 'role' ? 'tab' : null),
    closest: () => ({ scrollIntoView: (options: ScrollIntoViewOptions) => { seen.push(`show ${name} ${options.inline}`) } }),
    focus: () => { seen.push(`focus ${name}`) },
  }))
  const element = {
    querySelector: () => tabs.find(tab => tab.name === selected) ?? null,
    contains: (other: unknown) => tabs.includes(other as (typeof tabs)[number]),
  } as unknown as Element
  return { element, seen, tab: (name: string) => tabs.find(tab => tab.name === name) as unknown as Element }
}

describe('the editor tab strip follows the selected tab', () => {
  test('a file opened from the Explorer: its tab comes into view, the keyboard stays in the Explorer', () => {
    const { element, seen } = strip(['a.sql', 'b.sql'], 'b.sql')
    const inExplorer = { getAttribute: () => 'treeitem' } as unknown as Element
    followSelectedTab(element, inExplorer)
    expect(seen).toEqual(['show b.sql nearest'])
  })

  test('an arrow key on a tab: the keyboard goes along, so the next press goes on from there', () => {
    const { element, seen, tab } = strip(['a.sql', 'b.sql', 'c.sql'], 'b.sql')
    followSelectedTab(element, tab('a.sql'))
    expect(seen).toEqual(['show b.sql nearest', 'focus b.sql'])
  })

  test('the selected tab already has the keyboard, or no tab is open: nothing is moved', () => {
    const open = strip(['a.sql'], 'a.sql')
    followSelectedTab(open.element, open.tab('a.sql'))
    expect(open.seen).toEqual(['show a.sql nearest'])
    const empty = strip([], '')
    followSelectedTab(empty.element, null)
    followSelectedTab(null, null)
    expect(empty.seen).toEqual([])
  })
})
