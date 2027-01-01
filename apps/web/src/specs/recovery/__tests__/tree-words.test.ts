import { describe, expect, test } from 'bun:test'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { IN_TREE, runWords } from '../tree-words'

const strings = en as Record<string, string>
const forms = (key: string) => Object.keys(strings).filter((one) => one === key || one === `${key}_one` || one === `${key}_other`)

describe('the words of a run along the tree', () => {
  test('each has words of its own, which name no area of code', () => {
    for (const [area, tree] of Object.entries(IN_TREE)) {
      expect([area, forms(area).length > 0, forms(tree).length > 0]).toEqual([area, true, true])
      for (const key of forms(tree)) expect(strings[key]!.replace(/\{\{.*?\}\}/g, '')).not.toMatch(/\bareas?\b/i)
    }
  })

  test('they get the values that the words about areas got', () => {
    const values = (key: string) => [...new Set(forms(key).flatMap((one) => strings[one]!.match(/\{\{\w+/g) ?? []))].sort()
    for (const [area, tree] of Object.entries(IN_TREE)) expect([tree, values(tree).filter((value) => value !== '{{count' && !values(area).includes(value))]).toEqual([tree, []])
  })

  test('only a run along the tree has them, and what is not among them stays as it is', () => {
    const t = (key: string, values?: Record<string, unknown>) => [key, ...Object.keys(values ?? {})].join(' ')
    expect(runWords(t, 'areas')('specs.recovery.areas.title', { a: 1 })).toBe('specs.recovery.areas.title a')
    expect(runWords(t, undefined)('specs.recovery.areas.title')).toBe('specs.recovery.areas.title')
    expect(runWords(t, 'tree')('specs.recovery.areas.title', { a: 1 })).toBe('specs.recovery.tree.run.title a')
    expect(runWords(t, 'tree')('specs.recovery.pause.button')).toBe('specs.recovery.pause.button')
  })
})
