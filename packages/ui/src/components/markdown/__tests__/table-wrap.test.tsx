import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'

describe('a table in a chat', () => {
  // The chat around it wraps anywhere (`wrap-anywhere`), which lets a column shrink to one letter a line
  it.each(['minimal', 'full'] as const)('breaks its words only where they have to break (%s)', mode => {
    const html = renderToStaticMarkup(<Markdown mode={mode}>{'| Service | Port |\n| --- | --- |\n| social-graph-service | 9090 |\n'}</Markdown>)
    const table = /<table class="([^"]*)"/.exec(html)?.[1]?.split(' ')
    expect(table).toContain('wrap-break-word')
    expect(html).toMatch(/<div class="[^"]*overflow-x-auto[^"]*"><table/)
  })
})
