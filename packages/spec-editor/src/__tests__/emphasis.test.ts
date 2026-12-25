/** Bold, italic, struck and highlighted words inside a word and in Chinese, Japanese and Korean, which put no space around them. */
import { describe, expect, it } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import { parseSpecMarkdown, serializeSpecDoc } from '../index.ts'

function pieces(node: JSONContent, out: string[] = []): string[] {
  if (node.type === 'text') out.push(node.marks?.length ? `<${node.marks.map((m) => m.type).join('+')}>${node.text}` : node.text!)
  for (const child of node.content ?? []) pieces(child, out)
  return out
}

const read = (markdown: string) => pieces(parseSpecMarkdown(markdown, 'feature').doc)

const paragraph = (...parts: Array<string | [string, ...string[]]>): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: parts.map((part) => (typeof part === 'string' ? { type: 'text', text: part } : { type: 'text', text: part[0], marks: part.slice(1).map((type) => ({ type })) })) }],
})

describe('emphasis without spaces around it', () => {
  it('is read inside a word, as CommonMark and GitHub read it', () => {
    expect(read('un**believ**able')).toEqual(['un', '<bold>believ', 'able'])
    expect(read('a*b*c and d~~e~~f and g==h==i')).toEqual(['a', '<italic>b', 'c and d', '<strike>e', 'f and g', '<highlight>h', 'i'])
    expect(read('a**b**c**d**e')).toEqual(['a', '<bold>b', 'c', '<bold>d', 'e'])
    // underscores never begin inside a word: snake_case_name stays as it is
    expect(read('snake_case_name and a**"b"**c')).toEqual(['snake_case_name and a**"b"**c'])
  })

  it('is read in a Chinese, Japanese or Korean sentence, also beside its punctuation', () => {
    expect(read('这是**重点**内容')).toEqual(['这是', '<bold>重点', '内容'])
    expect(read('**注意：**每人限一张')).toEqual(['<bold>注意：', '每人限一张'])
    expect(read('规则**“满100减10”**只用一次')).toEqual(['规则', '<bold>“满100减10”', '只用一次'])
    expect(read('请看**（一）**节，价格**￥99.00**元')).toEqual(['请看', '<bold>（一）', '节，价格', '<bold>￥99.00', '元'])
    expect(read('これは**「重要」**です')).toEqual(['これは', '<bold>「重要」', 'です'])
    expect(read('**"중요"**는 값')).toEqual(['<bold>"중요"', '는 값'])
    expect(read('价~~“旧”~~==“新”==格')).toEqual(['价', '<strike>“旧”', '<highlight>“新”', '格'])
  })

  it('stays text where a space says that nothing is meant', () => {
    expect(read('数量 * 单价 * 折扣')).toEqual(['数量 * 单价 * 折扣'])
    expect(read('重点** 内容**')).toEqual(['重点** 内容**'])
  })

  it('is written so that it is read back, with stars where underscores would stay text', () => {
    const cases: Array<[JSONContent, string]> = [
      [paragraph('这是', ['重点', 'bold'], '内容'), '这是**重点**内容\n'],
      [paragraph(['注意：', 'bold'], '每人'), '**注意：**每人\n'],
      [paragraph('看', ['「一」', 'italic'], '节'), '看*「一」*节\n'],
      [paragraph('un', ['believ', 'italic'], 'able'), 'un*believ*able\n'],
      [paragraph('这是', ['重点', 'bold', 'italic'], '内容'), '这是**_重点_**内容\n'],
      [paragraph('an ', ['italic', 'italic'], ' word'), 'an _italic_ word\n'],
      [paragraph('2*3*4 看', ['「一」', 'italic'], '节'), '2\\*3\\*4 看*「一」*节\n'],
    ]
    for (const [doc, markdown] of cases) {
      expect(serializeSpecDoc(doc)).toBe(markdown)
      expect(read(markdown)).toEqual(pieces(doc))
    }
  })
})
