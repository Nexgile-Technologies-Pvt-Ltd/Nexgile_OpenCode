/**
 * WEB-05: HTML in a person's own message shows as the text they typed, in every chat (the chat, a thread's chat, the
 * project chat all use `UserMessageBubble`), never as elements; `Markdown`'s `rawHtml={false}`. Answers and documents
 * keep WEB-10's policy (`rawHtml` on by default).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../../markdown/Markdown'

const NAME = '<img src=x onerror=alert(1)>'
const render = (text: string, rawHtml?: boolean) => renderToStaticMarkup(React.createElement(Markdown, { mode: 'minimal', ...(rawHtml === undefined ? {} : { rawHtml }) }, text))

describe('Markdown with rawHtml off', () => {
  test('an img tag with an onerror handler is text, not an element', () => {
    const html = render(`Names check: ${NAME}`, false)
    expect(html).not.toContain('<img')
    expect(html).toContain('Names check: &lt;img src=x onerror=alert(1)&gt;')
  })

  test('block HTML and a script are text too', () => {
    const html = render('<div onclick="x()">box</div>\n\n<script>alert(1)</script>', false)
    expect(html).not.toMatch(/<(div onclick|script)/)
    expect(html).toContain('&lt;div onclick=&quot;x()&quot;&gt;')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  test('Markdown itself still renders: emphasis, code, links', () => {
    const html = render('**bold** `<b>code</b>` [a link](https://example.test)', false)
    expect(html).toMatch(/<strong[^>]*>bold<\/strong>/)
    expect(html).toContain('&lt;b&gt;code&lt;/b&gt;')
    expect(html).toContain('href="https://example.test"')
  })

  test('by default raw HTML still becomes the elements WEB-10 allows (an img, without its handler)', () => {
    const html = render(NAME)
    expect(html).toContain('<img')
    expect(html).not.toContain('onerror')
  })
})

describe('UserMessageBubble', () => {
  test('every Markdown it renders the person’s words with has rawHtml off', () => {
    const source = readFileSync(resolve(import.meta.dir, '..', 'UserMessageBubble.tsx'), 'utf8')
    const uses = source.match(/<Markdown\b[^>]*>/gs) ?? []
    expect(uses.length).toBeGreaterThan(0)
    for (const use of uses) expect(use).toContain('rawHtml={false}')
  })
})

describe('UserMessageBubble with badges', () => {
  // A `#codebase` or `@source` message is text segments around badges, each segment a Markdown (a <div> of <p>s).
  // They used to sit in a <p>: invalid HTML, and React's validateDOMNesting warning fails the web app's console guard.
  test('the text around a badge is in a <div>, never a <p> holding a <div> or a <p>', async () => {
    const { UserMessageBubble } = await import('../UserMessageBubble')
    const content = '#codebase what does greet do with an empty name?'
    const html = renderToStaticMarkup(
      React.createElement(UserMessageBubble, {
        content,
        compactMode: true,
        badges: [{ type: 'context', label: 'codebase', rawText: '#codebase', start: 0, end: '#codebase'.length }],
      }),
    )
    expect(html).toContain('what does greet do with an empty name?')
    // No <p> encloses another block: between a <p ...> and its </p>, no <div or <p opens
    for (const match of html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) expect(match[1]).not.toMatch(/<(div|p)\b/)
  })
})

describe('UserMessageBubble with an author', () => {
  test('names the person who wrote it above the bubble, as text; one’s own message has no name', async () => {
    const { UserMessageBubble } = await import('../UserMessageBubble')
    const bubble = (author?: string) => renderToStaticMarkup(React.createElement(UserMessageBubble, { content: 'Add a refund reason', compactMode: true, author }))
    expect(bubble('Erin <b>Editor</b>')).toContain('Erin &lt;b&gt;Editor&lt;/b&gt;</span>')
    expect(bubble()).not.toContain('user-message-author')
  })
})
