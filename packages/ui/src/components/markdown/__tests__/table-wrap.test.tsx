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

  // A row is as high as its longest cell, which may be scrolled out of sight to the right
  it.each(['minimal', 'full'] as const)('starts every cell at the top of its row (%s)', mode => {
    const html = renderToStaticMarkup(<Markdown mode={mode}>{'| Method | Difference |\n| --- | --- |\n| cancel | long text |\n'}</Markdown>)
    const cells = [...html.matchAll(/<td class="([^"]*)"/g)].map(match => match[1]?.split(' '))
    expect(cells).toHaveLength(2)
    for (const cell of cells) expect(cell).toContain('align-top')
  })
})
