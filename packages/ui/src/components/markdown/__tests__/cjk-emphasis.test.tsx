/** An answer in Chinese puts no space around bold words: `**注意：**每人限一张` used to keep its stars. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { extractDocContents } from '../../artifacts/renderers/doc-contents'
import { Markdown } from '../Markdown'

const strong = (markdown: string) =>
  [...renderToStaticMarkup(<Markdown mode="full">{markdown}</Markdown>).matchAll(/<strong[^>]*>(.*?)<\/strong>/g)].map((m) => m[1]!.replace(/&quot;/g, '"'))

describe('bold words without spaces around them', () => {
  test.each([
    ['这是**重点**内容', ['重点']],
    ['**注意：**每人限一张', ['注意：']],
    ['规则**“满100减10”**只用一次，请看**（一）**节', ['“满100减10”', '（一）']],
    ['これは**「重要」**です', ['「重要」']],
    ['**"중요"**는 값', ['"중요"']],
    ['un**believ**able and **bold** words', ['believ', 'bold']],
  ])('%s', (markdown, words) => {
    expect(strong(markdown)).toEqual(words)
  })

  test('the title and summary of a document have no stars either', () => {
    expect(extractDocContents('# **注意：**每人限一张\n\n规则**“满100减10”**只用一次。')).toMatchObject({ title: '注意：每人限一张', summary: '规则“满100减10”只用一次。' })
  })
})
