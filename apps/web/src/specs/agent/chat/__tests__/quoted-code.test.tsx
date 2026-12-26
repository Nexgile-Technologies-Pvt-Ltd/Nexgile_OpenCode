/** Under an answer: how much of the code it quotes is not in the file beside it, and which lines. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { AgentChatCitation } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { QuotedCode } from '../QuotedCode'

const code = (misquoted?: { lines: number; missing: number; examples: string[] }): AgentChatCitation => ({ kind: 'code', marker: '[code:acme/shop/schema.graphql:316]', repository: 'acme/shop', path: 'schema.graphql', line: 316, url: 'https://github.com/acme/shop/blob/main/schema.graphql#L316', ...(misquoted ? { misquoted } : {}) })
const shown = (citations: AgentChatCitation[], status: 'done' | 'streaming' = 'done') => render(createElement(QuotedCode, { message: { citations, status } }))

describe('code that an answer quotes', () => {
  test('nothing when every line is in the file, and nothing while the answer is written', () => {
    expect(shown([])).toBe('')
    expect(shown([code()])).toBe('')
    expect(shown([code({ lines: 24, missing: 5, examples: [] })], 'streaming')).toBe('')
  })

  test('how many lines are not in the file, a link to it, the first of them, and how many more there are', () => {
    const html = shown([code({ lines: 24, missing: 5, examples: ['pin(payload: PinPayload!)', 'toggle(payload: <b>)'] })])
    expect(textOf(html)).toContain('acme/shop/schema.graphql:316 : 5 of the 24 lines of code shown beside this link are not in the file.')
    expect(html).toContain('href="https://github.com/acme/shop/blob/main/schema.graphql#L316"')
    expect(html).toContain('pin(payload: PinPayload!)')
    expect(html).toContain('toggle(payload: &lt;b&gt;)')
    expect(textOf(html)).toContain('and 3 more')
  })

  test('one line has its own words', () => {
    const text = textOf(shown([code({ lines: 8, missing: 1, examples: ['a = 2'] })]))
    expect(text).toContain('1 of the 8 lines of code shown beside this link is not in the file. Compare it with the file before you use it.')
    expect(text).toContain('Show the line')
    expect(text).not.toContain('more')
  })
})
