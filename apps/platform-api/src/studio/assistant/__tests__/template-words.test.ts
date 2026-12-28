import { describe, expect, test } from 'bun:test'
import { wordsOf } from '@nexgile/agent-spec/files'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { templateWords } from '../template-words.ts'

const file = (text: string) => wordsOf(wordFile({ body: text.split('\n').map((line) => p(line)).join('') }))
const words = (path: string, text: string) => templateWords([[path, file(text)]])[0]!

describe('a template in words for the assistant', () => {
  test('says what fills each place', () => {
    expect(words('templates/a.docx', '{{total}} {{#note}}{{note}}{{/note}}\n{{#urgent}}Today, please.{{/urgent}}')).toBe(`templates/a.docx: a template of Word. Leave the file as it is.
"with" of the step or the agent fills:
- total
- note
- urgent: for each entry of the list, or only when the value is there`)
    expect(words('templates/a.docx', 'Nothing to fill')).toContain('"with" fills nothing in it.')
  })

  test('is not there for a file that is no template', () => {
    expect(templateWords([['skills/a/paper.docx', file('{{a}}')], ['templates/readme.md', '{{a}}'], ['workflows/a.yaml', 'id: a']])).toEqual([null, null, null])
  })

  test('stays short, however many places a template has', () => {
    const many = Array.from({ length: 900 }, (_, at) => `{{name_${at}}} {{all.of_${at}}}`).join('\n')
    const said = words('templates/a.docx', many)
    expect(said.split('\n')).toHaveLength(203)
    expect(said).toContain('\n- and 701 more')
    expect(said).toContain('- all: a group, with of_0, of_1, ')
    expect(said).toContain('of_59, and 840 more\n')
    expect(said.length).toBeLessThan(5_000)
  })
})
