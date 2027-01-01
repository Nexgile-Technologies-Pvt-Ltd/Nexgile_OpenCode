/** CTL-13 (#2393): which lines of a text are our own. */
import { describe, expect, test } from 'bun:test'
import { byOrigin, isToolOfOurs, ours } from '../own-texts.ts'

const join = (text: string) => byOrigin(text).map((part) => part.text).join('\n')

describe('lines of our own', () => {
  test('are known again wherever they stand, and put together the parts are the text', () => {
    const text = ours('# How to work\n\nRead before you write.\n  * "Dev" mode (dev) - General work\n\n')
    expect(byOrigin(text)).toEqual([{ text, isOurs: true }])
    const mixed = `${text}<memory>\n\nAnna Keller likes tea.\n</memory>\nRead before you write.\nBefore: Read before you write.`
    expect(byOrigin(mixed)).toEqual([
      { text, isOurs: true }, { text: '<memory>\n\nAnna Keller likes tea.\n</memory>', isOurs: false }, { text: 'Read before you write.', isOurs: true }, { text: 'Before: Read before you write.', isOurs: false },
    ].map((part, i) => (i === 0 ? { ...part, text: text.slice(0, -1) } : part)))
    expect(join(mixed)).toBe(mixed)
  })

  test('a line without a word is of nobody, and a text of them alone counts as somebody’s', () => {
    ours('---\n…\nA line of ours, 1')
    expect(byOrigin('')).toEqual([{ text: '', isOurs: false }])
    expect(byOrigin('---\n…')).toEqual([{ text: '---\n…', isOurs: false }])
    for (const text of ['\n\n', 'x\n', '\nA line of ours, 1\n\n---\nz\n\n', '\r\nA line of ours, 1\r\nz']) expect(join(text)).toBe(text)
    expect(byOrigin('---\nA line of ours, 1\n---')).toEqual([{ text: '---\nA line of ours, 1\n---', isOurs: true }])
  })

  test('nothing is remembered of a text that is not there', () => {
    expect([ours(undefined), ours('')]).toEqual([undefined, ''])
  })
})

test('a tool is ours by its name: those of the app and of the engines, none of a source and none that lists what a customer wrote', () => {
  expect(['mcp__session__browser_tool', 'mcp__craft-agents-docs__search', 'Bash', 'read', 'WebFetch'].filter(isToolOfOurs).length).toBe(5)
  expect(['mcp__crm__read', 'mcp__session2__x', 'api_shop', 'Agent', 'Task', 'Skill', 'BASH', 'read_file', ''].filter(isToolOfOurs)).toEqual([])
})
