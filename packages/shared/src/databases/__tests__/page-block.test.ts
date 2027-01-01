/** A kept page in a text (WIS-5), and a question to the company map that a computer asked (USE-2): which one it is, and nothing that the database said. */
import { describe, expect, test } from 'bun:test'
import { ANSWER_BLOCK, askedBlock, askedOfBlock, PAGE_BLOCK, pageBlock, pageOfBlock } from '../answer'

const PAGE = '0197b7a0-0000-7000-8000-0000000000aa'
const codeOf = (text: string): string => text.split('\n').slice(1, -1).join('\n')

describe('a kept page in a text', () => {
  test('says which page it is, and is read again', () => {
    const text = pageBlock(PAGE, 'Sales in November')
    expect(text.startsWith(`\`\`\`${PAGE_BLOCK}\n`)).toBe(true)
    expect(text.trimEnd().endsWith('\n```')).toBe(true)
    expect(pageOfBlock(codeOf(text.trimEnd()))).toEqual({ page: PAGE, title: 'Sales in November' })
  })

  test('a title with quotes, fences and line breaks stays inside its block', () => {
    const title = 'So-called "sales" ``` \n```js\nalert(1)'
    const text = pageBlock(PAGE, title).trimEnd()
    expect(text.split('\n').slice(1, -1).some((line) => /^\s*`{3,}/.test(line))).toBe(false)
    expect(pageOfBlock(codeOf(text))).toEqual({ page: PAGE, title })
  })

  test.each([
    ['nothing', ''], ['no JSON', 'page: 1'], ['a list', '[]'], ['no page', '{"title":"a"}'], ['a page that is no id', '{"page":"../../admin","title":"a"}'],
    ['an id of another kind', '{"page":7,"title":"a"}'], ['null', 'null'],
  ])('%s is no page', (_, code) => { expect(pageOfBlock(code)).toBeNull() })
})

describe('a question that a computer asked the company map', () => {
  const ASKED = { id: PAGE, organisation: '0197b7a0-0000-7000-8000-0000000000bb' }
  test('says which question it is and where, and is read again', () => {
    const text = askedBlock(ASKED)
    expect(text.startsWith(`\`\`\`${ANSWER_BLOCK}\n`)).toBe(true)
    expect(askedOfBlock(codeOf(text))).toEqual(ASKED)
  })

  test.each([
    ['nothing', ''], ['no JSON', 'asked: 1'], ['null', 'null'], ['the file of an answer', '{"src":"/tmp/answer.json"}'], ['no organisation', `{"asked":"${PAGE}"}`],
    ['an organisation that is a way out', `{"asked":"${PAGE}","organisation":"../../me"}`], ['an id of another kind', `{"asked":7,"organisation":"${PAGE}"}`],
  ])('%s is none', (_, code) => { expect(askedOfBlock(code)).toBeNull() })
})
