/** The parts of the code editor that need no window (STU-6): the smallest change, and which language a file has. */
import { describe, expect, test } from 'bun:test'
import { getIndentUnit, Language, language } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { smallestChange } from '../Editor'
import { wordsOfEditor } from '../editor-words'
import { indentOf, languageOf } from '../languages'

describe('the smallest change', () => {
  test.each([
    ['same', 'same', 4, 4, ''],
    ['', 'new', 0, 0, 'new'],
    ['gone', '', 0, 4, ''],
    ['title: A\n', 'title: B\n', 7, 8, 'B'],
    // The same letters at both ends are counted once
    ['aa', 'aaa', 2, 2, 'a'],
    ['aaa', 'aa', 2, 3, ''],
    ['a😀b', 'a😁b', 2, 3, '\ude01'],
  ])('%j to %j', (from, to, start, end, insert) => {
    expect(smallestChange(from, to)).toEqual({ from: start, to: end, insert })
    expect(EditorState.create({ doc: from }).update({ changes: smallestChange(from, to) }).state.doc.toString()).toBe(to)
  })
})

describe('languages', () => {
  const kinds = tagHighlighter([{ tag: tags.propertyName, class: 'name' }, { tag: tags.string, class: 'string' }, { tag: tags.keyword, class: 'word' }, { tag: tags.heading, class: 'heading' }, { tag: tags.comment, class: 'comment' }, { tag: tags.typeName, class: 'type' }])
  /** Each colored piece of a text, with its kind. */
  const colored = (path: string, text: string) => {
    const state = EditorState.create({ doc: text, extensions: languageOf(path) })
    const pieces: string[] = []
    highlightTree((state.facet(language) as Language).parser.parse(text), kinds, (from, to, kind) => pieces.push(`${kind} ${text.slice(from, to)}`))
    return pieces
  }
  test('YAML, a skill with its head, and Cedar', () => {
    expect(colored('workflows/refund.yaml', 'title: "A" # b\n')).toEqual(['name title', 'string "A"', 'comment # b'])
    expect(colored('skills/tidy/SKILL.md', '---\nname: tidy\n---\n# Heading\ntext: no name\n')).toEqual(['name name', 'heading # Heading'])
    expect(colored('policies/all.cedar', 'permit (principal == Agent::"a\\"b"); // all\n')).toEqual(['word permit', 'type Agent', 'string "a\\"b"', 'comment // all'])
  })
  test('a script in Python and one in JavaScript, each with its own', () => {
    expect(colored('scripts/days.py', 'def run(input):  # days\n    return "a"\n')).toEqual(['word def', 'comment # days', 'word return', 'string "a"'])
    expect(colored('scripts/days.js', 'export function run(input) { return "a" } // days\n')).toEqual(['word export', 'word function', 'word return', 'string "a"', 'comment // days'])
  })
  test('a line of Python goes in by four signs, and every other by two', () => {
    const [python, script, yaml, other] = ['scripts/days.py', 'scripts/days.js', 'workflows/a.yaml', 'notes.txt'].map((path) => EditorState.create({ extensions: indentOf(path) }))
    expect([python, script, yaml, other].map((state) => [getIndentUnit(state!), state!.tabSize])).toEqual([[4, 4], [2, 2], [2, 2], [2, 2]])
  })
  test('a file of a skill has the language that its ending says', () => {
    expect(colored('skills/tidy/scripts/days.py', 'return "a"\n')).toEqual(['word return', 'string "a"'])
    expect(colored('skills/tidy/scripts/days.mjs', 'return "a"\n')).toEqual(['word return', 'string "a"'])
    expect(colored('skills/tidy/references/tone.md', '# Tone\n')).toEqual(['heading # Tone'])
    expect(colored('skills/tidy/assets/form.json', '{ "a": "b" }')).toEqual(['name "a"', 'string "b"'])
    expect(EditorState.create({ doc: 'x', extensions: languageOf('skills/tidy/references/list.csv') }).facet(language)).toBeNull()
    expect(getIndentUnit(EditorState.create({ extensions: indentOf('skills/tidy/scripts/days.py') }))).toBe(4)
  })
  test('a file that no package knows has no colors, and is still text', () => {
    expect(EditorState.create({ doc: 'x', extensions: languageOf('notes.txt') }).facet(language)).toBeNull()
  })
})

test('every word of the editor has a text, and a value keeps its place', () => {
  const words = wordsOfEditor(((key: string) => (en as Record<string, string>)[key]) as never)
  expect(Object.entries(words).filter(([english, word]) => !word || english.includes('$') !== word.includes('$'))).toEqual([])
})
