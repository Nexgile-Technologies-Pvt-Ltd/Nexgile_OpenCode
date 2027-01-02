/**
 * OPS-14 (#475): the Markdown of the legal texts (../markdown.ts): the blocks the pages draw, the links they may have, and
 * what the build refuses.
 */
import { describe, expect, test } from 'bun:test'
import { headingId, inlineText, isSafeHref, markdownProblems, parseInline, parseMarkdown } from '../markdown'

describe('parseMarkdown', () => {
  test('headings with their ids, paragraphs joined across lines, lists with continued items, tables; comments left out', () => {
    const blocks = parseMarkdown(
      [
        '<!-- a note for the people who edit it -->',
        '## Your data: export and deletion',
        'One line',
        'and the next.',
        '',
        '- first',
        '  continued',
        '- **second**',
        '',
        '1. one',
        '2. two',
        '',
        '| Data | How long |',
        '|---|---|',
        '| `sessions` | 30 days |',
        '| logs | [see](#how-long) |',
        '#### Small',
      ].join('\n'),
    )
    expect(blocks).toEqual([
      { type: 'heading', level: 2, id: 'your-data-export-and-deletion', content: [{ type: 'text', text: 'Your data: export and deletion' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'One line and the next.' }] },
      { type: 'list', ordered: false, items: [[{ type: 'text', text: 'first continued' }], [{ type: 'strong', text: 'second' }]] },
      { type: 'list', ordered: true, items: [[{ type: 'text', text: 'one' }], [{ type: 'text', text: 'two' }]] },
      {
        type: 'table',
        head: [[{ type: 'text', text: 'Data' }], [{ type: 'text', text: 'How long' }]],
        rows: [
          [[{ type: 'code', text: 'sessions' }], [{ type: 'text', text: '30 days' }]],
          [[{ type: 'text', text: 'logs' }], [{ type: 'link', text: 'see', href: '#how-long' }]],
        ],
      },
      { type: 'heading', level: 4, id: 'small', content: [{ type: 'text', text: 'Small' }] },
    ])
  })

  test('inline: bold, code and links among text; a bracket without a link stays text', () => {
    const parts = parseInline('See **the terms**, `code` and [the notice](/legal/privacy) or [TBD: a contact].')
    expect(parts).toEqual([
      { type: 'text', text: 'See ' },
      { type: 'strong', text: 'the terms' },
      { type: 'text', text: ', ' },
      { type: 'code', text: 'code' },
      { type: 'text', text: ' and ' },
      { type: 'link', text: 'the notice', href: '/legal/privacy' },
      { type: 'text', text: ' or [TBD: a contact].' },
    ])
    expect(inlineText(parts)).toBe('See the terms, code and the notice or [TBD: a contact].')
    expect(headingId('8. Personal data **breaches**')).toBe('8-personal-data-breaches')
  })

  test('code and links within bold text, and code within a link, are read too', () => {
    const parts = parseInline('**When [it is off](/o#x) or `done`**, see [`plan`](#plan).')
    expect(parts).toEqual([
      {
        type: 'strong', text: 'When it is off or done',
        parts: [{ type: 'text', text: 'When ' }, { type: 'link', text: 'it is off', href: '/o#x' }, { type: 'text', text: ' or ' }, { type: 'code', text: 'done' }],
      },
      { type: 'text', text: ', see ' },
      { type: 'link', text: 'plan', href: '#plan', parts: [{ type: 'code', text: 'plan' }] },
      { type: 'text', text: '.' },
    ])
    expect(inlineText(parts)).toBe('When it is off or done, see plan.')
  })
})

describe('isSafeHref', () => {
  test('a page of the app, a section, https and mailto; nothing else', () => {
    for (const href of ['/legal/terms', '#liability', 'https://code.nexgile.com/privacy', 'mailto:someone@example.com']) expect([href, isSafeHref(href)]).toEqual([href, true])
    for (const href of ['//evil.example/x', 'http://example.com', 'javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', '../docs/x.md', 'docs/x.md', 'mailto:nobody', 'https://']) expect([href, isSafeHref(href)]).toEqual([href, false])
  })
})

describe('markdownProblems', () => {
  test('names each thing the pages cannot show, with its line', () => {
    const problems = markdownProblems(
      [
        '# A title',
        '##### Too deep',
        '![logo](/logo.png)',
        '<script>alert(1)</script>',
        '> a quote',
        '```',
        '[a script](javascript:alert(1)) and [relative](../x.md)',
        '<!-- a comment on its own line is fine -->',
        'text with <!-- an inline comment -->',
        '## Fine, with [a link](/legal/terms) and [mail](mailto:a@b.example)',
      ].join('\n'),
    )
    expect(problems).toEqual([
      'line 1: a "#" heading (the page\'s title comes from the front matter; start at "##")',
      'line 2: a heading below "####"',
      'line 3: an image',
      'line 4: HTML',
      'line 5: a quote',
      'line 6: a code block',
      'line 7: the link "javascript:alert(1" (only /…, #…, https: and mailto: links)',
      'line 7: the link "../x.md" (only /…, #…, https: and mailto: links)',
      'line 9: HTML',
    ])
  })
  test('a text that may have code blocks: what is in one is left alone, one that does not end is named', () => {
    const text = ['Before', '```', '# not a heading', '<b>not HTML</b> [x](y)', '', '- not a list', '```', '## After', '```', 'GET /a'].join('\n')
    expect(markdownProblems(text, { code: true })).toEqual(['a code block that does not end'])
    expect(markdownProblems(`${text}\n\`\`\``, { code: true })).toEqual([])
    // the legal texts may have none
    expect(markdownProblems(text).filter((problem) => problem.endsWith('a code block'))).toHaveLength(3)
    // an indented fence is not read as one
    expect(markdownProblems('  ```', { code: true })).toEqual(['line 1: a code block'])
  })
})

describe('pictures', () => {
  const picture = '![The map of a made-up shop](assets/a-map.webp)'

  test('one of the documentation, alone on its line, is a block of a guide', () => {
    expect(parseMarkdown(`Before\n${picture}\n\nAfter`)).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Before' }] },
      { type: 'image', alt: 'The map of a made-up shop', src: 'assets/a-map.webp' },
      { type: 'paragraph', content: [{ type: 'text', text: 'After' }] },
    ])
    expect(markdownProblems(picture, { images: true })).toEqual([])
  })

  test('the legal texts have none, and a guide none from elsewhere, without words, inside a sentence or of another kind', () => {
    expect(markdownProblems(picture)).toContain('line 1: an image')
    for (const other of [
      '![The map of a made-up shop](https://example.com/a.webp)', '![The map of a made-up shop](../assets/a.webp)', '![The map of a made-up shop](assets/../../a.webp)',
      '![The map of a made-up shop](assets/a.png)', '![](assets/a-map.webp)', '![map](assets/a-map.webp)', `See ${picture}`, `- ${picture}`,
    ])
      expect([other, markdownProblems(other, { images: true }).filter((problem) => problem.startsWith('line 1: an image (')).length]).toEqual([other, 1])
  })
})

describe('code blocks', () => {
  test('keep their lines and spaces as they are, between the paragraphs around them', () => {
    expect(parseMarkdown('Run this:\n```\nPOST /a\n\n  { "b": **1** }\n```\nThen wait.')).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Run this:' }] },
      { type: 'pre', text: 'POST /a\n\n  { "b": **1** }' },
      { type: 'paragraph', content: [{ type: 'text', text: 'Then wait.' }] },
    ])
  })
})
