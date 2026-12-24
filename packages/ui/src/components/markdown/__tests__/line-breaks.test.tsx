/** "One number a line" was shown as one paragraph: 1 2 3 4. A chat shows a new line as a new line, a document does not. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'

const html = (text: string, lineBreaks?: boolean) => renderToStaticMarkup(<Markdown lineBreaks={lineBreaks}>{text}</Markdown>)

describe('the lines of a chat answer', () => {
  test('stay lines, in a paragraph, a list item and emphasised words', () => {
    expect(html('1\n2\n3', true)).toContain('1<br/>\n2<br/>\n3')
    expect(html('- **Lending**\n  a week', true)).toMatch(/Lending<\/strong><br\/>\n\s*a week/)
    expect(html('**one\ntwo**', true)).toContain('one<br/>\ntwo')
  })

  test('a break Markdown already has is not doubled, and code and tables stay as they are', () => {
    expect(html('one  \ntwo', true).match(/<br\/>/g)).toHaveLength(1)
    expect(html('```\na\nb\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |', true)).not.toContain('<br')
    expect(html('one\n\ntwo', true)).not.toContain('<br')
  })

  test('a document keeps joining the lines its author wrapped', () => {
    expect(html('a sentence wrapped\nby hand')).not.toContain('<br')
  })
})
