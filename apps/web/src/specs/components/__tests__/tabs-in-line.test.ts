/** Which of a project's tabs stand in the header, and which are under More. */
import { describe, expect, test } from 'bun:test'
import { tabsInLine } from '../tabs-in-line'

const LABELS = ['Specs', 'Work items', 'Knowledge', 'Tests', 'Feedback', 'Product', 'Features', 'Design', 'Skills', 'Agent', 'Automations', 'Sources to check', 'History', 'Settings']
const tabs = LABELS.map(label => ({ id: label, label }))
const shown = (current: string | null, width: number | null) => tabsInLine(tabs, current, width).map(tab => tab.label)

describe('the tabs of a project', () => {
  test('before the browser measured the line, all of them', () => {
    expect(shown('Specs', null)).toEqual(LABELS)
  })

  test('the first ones that fit, never more than nine', () => {
    expect(shown('Specs', 3000)).toEqual(LABELS.slice(0, 9))
    const narrow = shown('Specs', 420)
    expect(narrow).toEqual(LABELS.slice(0, narrow.length))
    expect(narrow.length).toBeGreaterThan(1)
    expect(narrow.length).toBeLessThan(9)
  })

  test('the open page is always there: in its place, or at the end when it comes from More', () => {
    expect(shown('Work items', 420).indexOf('Work items')).toBe(1)
    const settings = shown('Settings', 420)
    expect(settings.at(-1)).toBe('Settings')
    expect(settings.length).toBeGreaterThan(1)
    expect(shown('Settings', 3000)).toEqual([...LABELS.slice(0, 8), 'Settings'])
    expect(shown('Sources to check', 60)).toEqual(['Sources to check'])
  })

  test('a page that has no tab, and a project with few of them', () => {
    expect(shown(null, 60)).toEqual(['Specs'])
    expect(tabsInLine(tabs.slice(0, 3), 'Specs', 400).map(tab => tab.label)).toEqual(['Specs', 'Work items', 'Knowledge'])
  })

  test('a small phone keeps Specs and the open Knowledge tab beside More', () => {
    expect(shown('Knowledge', 288)).toEqual(['Specs', 'Knowledge'])
    expect(shown('Knowledge', 240)).toEqual(['Knowledge'])
  })
})
