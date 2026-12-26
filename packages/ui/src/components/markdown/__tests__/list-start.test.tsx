/** Steps with a code block between them, as the agent writes them, were all numbered 1. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'

const STEPS = '1. Find the files:\n```sh\nls\n```\n2. Read them:\n```sh\ncat a\n```\n3. Write the page.'

describe('a numbered list a code block interrupts', () => {
  for (const mode of ['minimal', 'full', 'terminal'] as const) {
    test(`goes on with its own number (${mode})`, () => {
      const html = renderToStaticMarkup(<Markdown mode={mode}>{STEPS}</Markdown>)
      expect(html.match(/<ol/g)).toHaveLength(3)
      expect([...html.matchAll(/<ol start="(\d+)"/g)].map(m => m[1])).toEqual(['2', '3'])
    })
  }
})
