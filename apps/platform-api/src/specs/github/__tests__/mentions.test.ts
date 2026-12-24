import { describe, expect, it } from 'bun:test'
import { mentionedKeys, withoutFencedCode } from '../mentions.ts'

const keys = (pr: Parameters<typeof mentionedKeys>[0]) => mentionedKeys(pr).map((m) => `${m.key}@${m.where}`)

describe('mentionedKeys', () => {
  it('finds upper-case keys in the title and body', () => {
    expect(keys({ title: 'NEX-12 Lock the account after 5 failed sign-ins', body: 'Also touches NEX-14 and AB-3.' })).toEqual(['NEX-12@title', 'NEX-14@body', 'AB-3@body'])
  })

  it('ignores lower-case and mixed-case keys in the title and body', () => {
    expect(keys({ title: 'nex-12 lockout', body: 'Nex-14, nEX-15' })).toEqual([])
  })

  it('finds keys in the head branch in any case, between separators', () => {
    expect(keys({ headRef: 'nex-12-lockout' })).toEqual(['NEX-12@branch'])
    expect(keys({ headRef: 'feature/NEX-12' })).toEqual(['NEX-12@branch'])
    expect(keys({ headRef: 'fix_nex-7_and_ab-2' })).toEqual(['NEX-7@branch', 'AB-2@branch'])
    expect(keys({ headRef: 'NEX-3' })).toEqual(['NEX-3@branch'])
  })

  it('does not find a branch key glued to other letters or digits', () => {
    // the whole word before the dash is the key: `annex-12` names ANNEX-12, never NEX-12
    expect(keys({ headRef: 'annex-12' })).toEqual(['ANNEX-12@branch'])
    expect(keys({ headRef: 'abcdefgh-12' })).toEqual([])
    expect(keys({ headRef: 'nex-12a' })).toEqual([])
    expect(keys({ headRef: 'v2.nex-12' })).toEqual([])
  })

  it('skips the fenced code blocks of the body, but not inline code', () => {
    const body = ['Fixes `NEX-1`.', '```ts', 'const k = "NEX-2"', '```', '~~~', 'NEX-3', '~~~', '    ```', 'NEX-4 after an indented block is code too (4 spaces is not a fence)', 'NEX-5'].join('\n')
    // 4 leading spaces are no fence: the line stays, and so does NEX-4 on the next one
    expect(keys({ body })).toEqual(['NEX-1@body', 'NEX-4@body', 'NEX-5@body'])
  })

  it('reads an unclosed fence to the end, and needs a closing fence of the same character and at least the length', () => {
    expect(keys({ body: 'NEX-1\n```\nNEX-2' })).toEqual(['NEX-1@body'])
    expect(keys({ body: '````\nNEX-1\n```\nNEX-2\n````\nNEX-3' })).toEqual(['NEX-3@body'])
    expect(keys({ body: '```\nNEX-1\n~~~\nNEX-2\n```\nNEX-3' })).toEqual(['NEX-3@body'])
    expect(keys({ body: '```js\nNEX-1\n``` not a close\nNEX-2\n```\nNEX-3' })).toEqual(['NEX-3@body'])
  })

  it('lists each key once, in the order of first appearance, and keeps where it was first seen', () => {
    expect(keys({ title: 'NEX-2 then NEX-1', body: 'NEX-1 NEX-3 NEX-2', headRef: 'nex-3-and-nex-4' })).toEqual(['NEX-2@title', 'NEX-1@title', 'NEX-3@body', 'NEX-4@branch'])
  })

  it('rejects numbers with a leading zero, keys too long or too short, and numbers over six digits', () => {
    expect(keys({ title: 'NEX-012 N-1 ABCDEFG-1 NEX-1234567 NEX-0' })).toEqual([])
    expect(keys({ title: 'ABCDEF-999999' })).toEqual(['ABCDEF-999999@title'])
  })

  it('gives the project key and the number', () => {
    expect(mentionedKeys({ title: 'X1-42' })).toEqual([{ key: 'X1-42', projectKey: 'X1', number: 42, where: 'title' }])
  })

  it('takes null and missing fields', () => {
    expect(mentionedKeys({ title: null, body: null, headRef: null })).toEqual([])
    expect(mentionedKeys({})).toEqual([])
  })

  it('reads a key next to punctuation and Markdown', () => {
    expect(keys({ body: '(NEX-1), [NEX-2](https://x.test/NEX-9), **NEX-3**: NEX-4.' })).toEqual(['NEX-1@body', 'NEX-2@body', 'NEX-9@body', 'NEX-3@body', 'NEX-4@body'])
  })
})

describe('what a description names only in passing', () => {
  const claimed = (body: string, headRef?: string) => mentionedKeys({ body, headRef }).filter((m) => !m.inPassing).map((m) => m.key)

  it('leaves out the items a description says are done elsewhere', () => {
    const body = ['Work item: [NEX-15](https://app.test/o/acme/specs/NEX/items/NEX-15)', '', '## Notes', '- `NEX-13` was already merged; the decision builds on it. `NEX-16` (apply) and `NEX-17` (statement) remain separate tasks.'].join('\n')
    expect(mentionedKeys({ title: 'NEX-15: Record decisions', body })).toEqual([
      { key: 'NEX-15', projectKey: 'NEX', number: 15, where: 'title' },
      { key: 'NEX-13', projectKey: 'NEX', number: 13, where: 'body', inPassing: true },
      { key: 'NEX-16', projectKey: 'NEX', number: 16, where: 'body', inPassing: true },
      { key: 'NEX-17', projectKey: 'NEX', number: 17, where: 'body', inPassing: true },
    ])
    expect(claimed(body)).toEqual(['NEX-15'])
  })

  it('takes every item after a closing word of the line, with links and joining words between them', () => {
    expect(claimed('Fixes NEX-1, NEX-2 and [NEX-3](https://x.test/NEX-3); follow-up in NEX-4')).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(claimed('Implements **NEX-1** & `NEX-2`. After NEX-3')).toEqual(['NEX-1', 'NEX-2'])
    expect(claimed('closes https://x.test/items/NEX-1\nNEX-2 is next')).toEqual(['NEX-1'])
    expect(claimed('This closes the gap that NEX-1 left')).toEqual([])
  })

  it('takes the list under a line that ends in a closing word, and nothing after the list', () => {
    expect(claimed('## Closes:\n\n- NEX-1 the lockout, after NEX-9\n2. [NEX-2](x)\n\nBuilds on NEX-3\n- NEX-4')).toEqual(['NEX-1', 'NEX-2'])
  })

  it('takes an item of the branch that the description names in passing', () => {
    expect(claimed('Part of NEX-1, before NEX-2', 'nex-1-lockout')).toEqual(['NEX-1'])
  })
})

describe('withoutFencedCode', () => {
  it('keeps the lines outside fences and handles CRLF', () => {
    expect(withoutFencedCode('a\r\n```\r\nb\r\n```\r\nc')).toBe('a\nc')
  })
})
