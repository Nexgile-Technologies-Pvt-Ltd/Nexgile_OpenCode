/**
 * SPC-05: a thread as people see it (`react-dom/server`, no DOM library in the repository): comment bodies drawn as
 * safe Markdown (no raw HTML, no unsafe links, no images), mentions as names, who wrote each comment with a badge for
 * programs and "Deleted user", deleted comments, the orphaned note with its quote, and which buttons each person gets.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type SpecComment, type SpecCommentThread, type ThreadQuestion } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { CommentMarkdown } from '../markdown'
import { parseCommentInline, parseCommentMarkdown } from '../read-markdown'
import { commentAuthor, commentBadge, type UnreadPeople } from '../model'
import { notRead } from '../../not-read'
import { NewCommentPopover } from '../NewCommentPopover'
import { DeleteAsk, ThreadView, type ThreadViewProps } from '../ThreadView'
import { AskSomebody } from '../walk/AskSomebody'
import type { Offers } from '../useOffers'
import { ANA, BEN, comment, DOCUMENT, memoryDrafts, t, thread } from './fixtures'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const noop = () => undefined

function props(extra: Partial<ThreadViewProps> = {}): ThreadViewProps {
  return {
    thread: thread(),
    userId: ANA,
    now: NOW,
    canComment: true,
    canModerate: false,
    placed: true,
    people: [],
    drafts: memoryDrafts(),
    busy: false,
    error: null,
    copied: false,
    onReply: async () => true,
    onEdit: async () => true,
    onDelete: noop,
    onResolve: noop,
    onReopen: noop,
    onCopyLink: noop,
    onShow: noop,
    onClose: noop,
    onRetry: noop,
    ...extra,
  }
}

const body = (markdown: string) => render(createElement(CommentMarkdown, { body: markdown, mentionLabel: (name) => `Mentions ${name}` }))

describe('comment bodies are safe Markdown', () => {
  test('a javascript: link shows its text without a link; HTML and script tags show as text', () => {
    const link = body('[x](javascript:alert(1))')
    expect(link).not.toContain('<a')
    expect(link).toContain('data-comment-unsafe-link')
    expect(textOf(link)).toBe('x')
    const html = body('<img src=x onerror=alert(1)> and <script>alert(1)</script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(textOf(html)).toBe('<img src=x onerror=alert(1)> and <script>alert(1)</script>')
    expect(body('[data](data:text/html;base64,PHNjcmlwdD4=)')).not.toContain('<a')
  })

  test('a safe link opens in a new tab without the opener; an image is never drawn, only its alt text', () => {
    const link = body('See [the RFC](https://example.com/rfc) please')
    expect(link).toContain('href="https://example.com/rfc"')
    expect(link).toContain('rel="noopener noreferrer nofollow"')
    expect(link).toContain('target="_blank"')
    const image = body('![diagram](https://example.com/x.png)')
    expect(image).not.toContain('<img')
    expect(image).not.toContain('example.com')
    expect(textOf(image)).toBe('diagram')
  })

  test('the marks around the words of a link are not shown as signs', () => {
    // #1728: the address of a file, as documents have it, is no page of this site: words and address, no link
    expect(parseCommentInline('see [the list](../../src/todo.ts), [api.md](api.md)')).toEqual([
      { type: 'text', text: 'see ' }, { type: 'link', text: 'the list', href: null }, { type: 'text', text: ' (../../src/todo.ts), ' }, { type: 'link', text: 'api.md', href: null },
    ])
    for (const href of ['/o/acme/specs/NEX', '#rules', 'mailto:a@b.test']) expect(parseCommentInline(`[x](${href})`)).toEqual([{ type: 'link', text: 'x', href }])
    expect(parseCommentInline('[**the rules**](https://x.test/r)')).toEqual([{ type: 'link', text: 'the rules', href: 'https://x.test/r' }])
    expect(parseCommentInline('[`LIMIT`](https://x.test/r)')).toEqual([{ type: 'link', text: 'LIMIT', href: 'https://x.test/r' }])
    // signs inside the words stay
    expect(parseCommentInline('[2 * 3](https://x.test/r)')).toEqual([{ type: 'link', text: '2 * 3', href: 'https://x.test/r' }])
  })

  test('bold holds italics and italics hold bold; a star between numbers is a star', () => {
    const text = (words: string) => ({ type: 'text' as const, text: words })
    expect(parseCommentInline('**Section 5 (*Shops*)** has two')).toEqual([{ type: 'strong', text: 'Section 5 (*Shops*)', parts: [text('Section 5 ('), { type: 'em', text: 'Shops' }, text(')')] }, text(' has two')])
    expect(parseCommentInline('**all *of it***')).toEqual([{ type: 'strong', text: 'all *of it*', parts: [text('all '), { type: 'em', text: 'of it' }] }])
    expect(parseCommentInline('*see **this** now*')).toEqual([{ type: 'em', text: 'see **this** now', parts: [text('see '), { type: 'strong', text: 'this' }, text(' now')] }])
    expect(parseCommentInline('**a** and **b**, *c*')).toEqual([{ type: 'strong', text: 'a' }, text(' and '), { type: 'strong', text: 'b' }, text(', '), { type: 'em', text: 'c' }])
    expect(parseCommentInline('5 * 3 * 2 = 30')).toEqual([text('5 * 3 * 2 = 30')])
    // nothing that somebody writes makes it slow
    for (const part of ['*a', '**a ', '**a *b', '*a **b ', '***', '(*a*']) {
      const from = performance.now()
      parseCommentInline(part.repeat(20_000 / part.length))
      expect(performance.now() - from).toBeLessThan(500)
    }
  })
  test('an address that somebody pastes is a link, without the signs of the sentence around it; struck words are struck', () => {
    const text = (value: string) => ({ type: 'text' as const, text: value })
    const link = (href: string) => ({ type: 'link' as const, text: href, href })
    expect(parseCommentInline('See https://x.test/a, (https://x.test/b_(c)). Https://x.test/?a=1&b=2!')).toEqual([text('See '), link('https://x.test/a'), text(', ('), link('https://x.test/b_(c)'), text('). '), link('Https://x.test/?a=1&b=2'), text('!')])
    // the marks of Chinese and Japanese end it: nobody writes a space before them
    expect(parseCommentInline('见 https://x.test/a（第二版），和“https://x.test/商城”。')).toEqual([text('见 '), link('https://x.test/a'), text('（第二版），和“'), link('https://x.test/商城'), text('”。')])
    expect(parseCommentInline('<https://x.test/a.> and **https://x.test/b**')).toEqual([link('https://x.test/a.'), text(' and '), { type: 'strong', text: 'https://x.test/b', parts: [link('https://x.test/b')] }])
    for (const [typed, said] of [['`https://x.test`', 'code'], ['[https://x.test](https://y.test)', 'link'], ['xhttps://x.test', 'text'], ['https://', 'text'], ['javascript:alert(1)', 'text']] as const) expect(parseCommentInline(typed).map(({ type }) => type)).toEqual([said])
    expect(parseCommentInline('~~old **price**~~ new, a ~ b ~~ c')).toEqual([{ type: 'strike', text: 'old **price**', parts: [text('old '), { type: 'strong', text: 'price' }] }, text(' new, a ~ b ~~ c')])
    const html = body('~~old~~ https://x.test/a')
    expect(html).toContain('<s>old</s>')
    expect(html).toMatch(/<a href="https:\/\/x\.test\/a" target="_blank" rel="noopener noreferrer nofollow"/)
    const from = performance.now()
    for (const typed of [`https://x.test/${')'.repeat(20_000)}`, '~~a '.repeat(5_000), 'https://'.repeat(2_500), '<https://x'.repeat(2_000)]) parseCommentInline(typed)
    expect(performance.now() - from).toBeLessThan(2_000)
  })

  test('mentions show as names; bold, italic, code, lists, code blocks and line breaks', () => {
    const markup = body(`Hi @[Ben Ortiz](user:${BEN}), **must** be *soon* with \`code\`\nnext line\n\n- one\n- two\n\n1. first\n\n\`\`\`\n<b>raw</b>\n\`\`\``)
    expect(markup).toContain(`data-comment-mention="${BEN}"`)
    expect(markup).toContain('title="Mentions Ben Ortiz"')
    expect(markup).toContain('<strong>must</strong>')
    expect(markup).toContain('<em>soon</em>')
    expect(markup).toContain('<br/>')
    expect(markup).toContain('<ul')
    expect(markup).toContain('<ol')
    expect(markup).toContain('&lt;b&gt;raw&lt;/b&gt;')
    expect(markup).not.toContain('user:')
    expect(parseCommentMarkdown('- a\n- b').length).toBe(1)
    expect(parseCommentInline(`@[Ana](user:${ANA})`)).toEqual([{ type: 'mention', name: 'Ana', userId: ANA }])
    expect(render(createElement(CommentMarkdown, { body: '**Run `npm test` first**', mentionLabel: (n: string) => n }))).toMatch(/<strong><span>Run <\/span><code[^>]*>npm test<\/code><span> first<\/span><\/strong>/)
  })

  // the description of a bug that was filed from an open point is written so
  test('a heading is drawn as one, and a sign with a backslash before it stands as it is', () => {
    const markup = body('Decided.\n## What is **right**\nNo \\<script\\>, 5 \\* 3 \\* 2, **a \\< b** and `C:\\x`\n\n#12 is no heading')
    expect(markup).toMatch(/<p class="font-semibold" role="heading" aria-level="5"><span>What is <\/span><strong>right<\/strong><\/p>/)
    expect(textOf(markup)).not.toContain('##')
    expect(markup).toContain('No &lt;script&gt;, 5 * 3 * 2, ')
    expect(markup).toContain('<strong>a &lt; b</strong>')
    expect(markup).toContain('C:\\x')
    expect(markup).toContain('#12 is no heading')
  })

  test('#1121: a sign written by its name or number is that sign, as text and never as HTML; in code, after a backslash and as a control character it stays as it is typed', () => {
    expect(parseCommentInline('Reword &lt;b&gt; &amp; &quot;more&quot; &#39;now&#39;&nbsp;&#x1F6B1;')).toEqual([{ type: 'text', text: 'Reword <b> & "more" \'now\'\u00a0🚱' }])
    const markup = body('- &lt;script&gt;alert(1)&lt;/script&gt; **a &lt; b** [Q&amp;A](https://example.com/?a=1&amp;b=2) `&lt;b&gt;`')
    expect(markup).not.toContain('<script')
    expect(markup).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(markup).toContain('<strong>a &lt; b</strong>')
    expect(markup).toContain('Q&amp;A')
    expect(markup).toContain('&amp;lt;b&amp;gt;</code>')
    // read once only, and never a sign that cannot be seen or does not exist
    expect(parseCommentInline('&amp;lt; \\&lt; &#0; &#8; &#xD800; &#x110000; &copy; &lt')).toEqual([{ type: 'text', text: '&lt; &lt; &#0; &#8; &#xD800; &#x110000; &copy; &lt' }])
  })

  test("a document's reference to code is its path, as code: also alone in backticks, in bold and in a list; in other code it stays (#1955)", () => {
    const code = (text: string) => ({ type: 'code' as const, text })
    const words = (text: string) => ({ type: 'text' as const, text })
    expect(parseCommentInline('It is in #[[file:cobol/PRMDUE02.cbl]].')).toEqual([words('It is in '), code('cobol/PRMDUE02.cbl'), words('.')])
    expect(parseCommentInline('`#[[file:src/a.ts#L10-L20]]` and #[[file:src/b.ts#L7]]')).toEqual([code('src/a.ts:10-20'), words(' and '), code('src/b.ts:7')])
    expect(parseCommentInline('#[[file:acme/api//src/a.ts]] in #[[folder:acme/api//src/]] of #[[folder:acme/api//]]')).toEqual([code('acme/api/src/a.ts'), words(' in '), code('acme/api/src'), words(' of '), code('acme/api')])
    expect(parseCommentInline('#[[file:app/[slug]/page.tsx]]')).toEqual([code('app/[slug]/page.tsx')])
    expect(parseCommentInline('**#[[file:a.ts]]**')).toEqual([{ type: 'strong', text: '#[[file:a.ts]]', parts: [code('a.ts')] }])
    expect(render(createElement(CommentMarkdown, { body: '- #[[file:a.ts]]\n\n```\n#[[file:b.ts]]\n```', mentionLabel: (name: string) => name }))).toMatch(/<li[^>]*>.*<code[^>]*>a\.ts<\/code>.*#\[\[file:b\.ts\]\]/s)
    // what is none stays as it is typed
    for (const typed of ['#[[file:]]', '#[[page:a.ts]]', '#[[file:a.ts]', 'see `x #[[file:a.ts]]`']) expect(parseCommentInline(typed).map((p) => ('text' in p ? p.text : '')).join('')).toBe(typed.replaceAll('`', ''))
  })

  test("an item's box is drawn, not shown as signs: the description of a test case has them", () => {
    const html = body('- [ ] with **one** address\n- [x] with none\n- and a dot\n- [x](https://x.test/r)\n\n1. [X] first')
    expect(html).toMatch(/<li class="-ml-4 list-none"><label><input[^>]*type="checkbox"[^>]*\/><span>with <\/span><strong>one<\/strong><span> address<\/span><\/label><\/li>/)
    expect([...html.matchAll(/<input[^>]*>/g)].map(([input]) => /checked/.test(input))).toEqual([false, true, true])
    expect(html).not.toMatch(/<input(?![^>]*disabled)/)
    expect(html).toContain('<li><span>and a dot</span></li>')
    // a link whose word is an x, and a number stays beside its box
    expect(html).toContain('<li><a href="https://x.test/r"')
    expect(html).toMatch(/<ol[^>]*><li><label>/)
    expect(textOf(html)).not.toMatch(/\[[ xX]\]/)
    expect(body('[ ] in a line')).toContain('[ ] in a line')
  })

  test('quotes and code in the words of a link, as the text of a bug and of a work item has them', () => {
    const html = body(['Before', '## What is right ##', '> The last **account** too.', '> - one', '>', '> <b>two</b>', 'After', '- [`app/a.cbl`, lines 3 to 5](https://git.example/a)', '#5 is no heading, and 5 > 3'].join('\n'))
    expect(html).toContain('aria-level="5"><span>What is right</span></p>')
    expect(html).toMatch(/<blockquote[^>]*><p><span>The last <\/span><strong>account<\/strong><span> too\.<\/span><\/p><ul[^>]*><li><span>one<\/span><\/li><\/ul><p><span>&lt;b&gt;two&lt;\/b&gt;<\/span><\/p><\/blockquote><p><span>After<\/span><\/p>/)
    expect(html).toMatch(/<a [^>]*><code[^>]*>app\/a\.cbl<\/code>, lines 3 to 5<\/a>/)
    expect(html).toContain('<p><span>#5 is no heading, and 5 &gt; 3</span></p>')
    // a quote in a quote, however deep somebody writes it
    expect(body('>'.repeat(50_000) + ' deep').match(/<blockquote/g)).toHaveLength(3)
    expect(parseCommentMarkdown('>')).toEqual([{ type: 'quote', blocks: [] }])
  })

  // the text of a ticket has them, and it is a work item's purpose when the tracker sets that field
  test('a numbered list starts with the number that is written, also after an empty line or a block of code', () => {
    const html = body('1. one\n\n2. two\n\n```\ncode\n```\n\n3. three\n   7. seven')
    expect([...html.matchAll(/<ol[^>]*?(?: start="(\d+)")?>/g)].map(([, start]) => start ?? '1')).toEqual(['1', '2', '3', '7'])
    expect(parseCommentMarkdown('1. a\n- b')).toEqual([{ type: 'list', ordered: true, items: [{ content: [{ type: 'text', text: 'a' }], box: null, list: null }] }, { type: 'list', ordered: false, items: [{ content: [{ type: 'text', text: 'b' }], box: null, list: null }] }])
  })

  test('a table is drawn as one, and a list keeps the list in it', () => {
    const markup = body('Prices:\n| Card | Costs |\n| :-- | --: |\n| **Small** | 10 \\| 25 |\n| <script> |\n\n- one\n  - two\n    1. three\n- four')
    expect(markup).toContain('<p><span>Prices:</span></p>')
    expect(markup.match(/<th [^>]*>.*?<\/th>/g)?.map(textOf)).toEqual(['Card', 'Costs'])
    expect(markup.match(/<td [^>]*>.*?<\/td>/g)?.map(textOf)).toEqual(['Small', '10 | 25', '&lt;script&gt;', ''].map(textOf))
    expect(markup).not.toContain('<script>')
    expect(textOf(markup)).not.toContain('---')
    expect(markup).toMatch(/<li><span>one<\/span><ul [^>]*><li><span>two<\/span><ol [^>]*><li><span>three<\/span><\/li><\/ol><\/li><\/ul><\/li><li><span>four<\/span><\/li>/)
    // a line with a bar over a line of dashes is no table without as many columns
    expect(parseCommentMarkdown('a | b\n---').map((b) => b.type)).toEqual(['paragraph'])
  })
})

describe('who wrote it', () => {
  test('a comment from a Word file also has the day it was written there', () => {
    const view = (sourceRef: SpecComment['sourceRef'], deletedAt: string | null = null) => render(createElement(ThreadView, props({ thread: thread({ comments: [comment({ sourceRef, deletedAt })] }) })))
    expect(textOf(view({ wordAuthor: 'Ben', wordAt: '2026-12-12T23:30:00.000Z' }))).toContain('written Dec 12, 2026')
    expect(view({ wordAuthor: 'Ben' })).not.toContain('data-comment-word-at')
    expect(view({ wordAuthor: 'Ben', wordAt: '2026-12-12T23:30:00.000Z' }, '2026-12-22T10:00:00.000Z')).not.toContain('data-comment-word-at')
  })

  test('a person, a deleted account, and programs acting for someone, with their badge', () => {
    expect(commentAuthor(comment(), t)).toBe('Ana Silva')
    expect(commentAuthor(comment({ authorUserId: null, authorName: null }), t)).toBe('Deleted user')
    expect(commentAuthor(comment({ authorName: null }), t)).toBe('Someone')
    expect(commentAuthor(comment({ source: 'mcp', sourceRef: { clientName: 'Claude Desktop' } }), t)).toBe('Ana Silva (via Claude Desktop)')
    expect(commentAuthor(comment({ source: 'api', sourceRef: { tokenName: 'CI' } }), t)).toBe('Ana Silva (API token CI)')
    // SYNC-1.2: an automation by name, with the person it runs as (a deleted one, too); AUTO-3's Test run says so
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { automationName: 'Detect code drift' } }), t)).toBe('Automation "Detect code drift" (runs as Ana Silva)')
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { automationName: 'Nightly', testRun: true } }), t)).toBe('Automation "Nightly" (Test run, runs as Ana Silva)')
    expect(commentAuthor(comment({ source: 'automation', sourceRef: {} }), t)).toBe('An automation (runs as Ana Silva)')
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { testRun: true } }), t)).toBe('An automation (Test run, runs as Ana Silva)')
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { automationName: 'Nightly' }, authorUserId: null, authorName: null }), t)).toBe('Automation "Nightly" (runs as Deleted user)')
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { automationName: '夜間 <b>チェック</b> 🚀' } }), t)).toBe('Automation "夜間 <b>チェック</b> 🚀" (runs as Ana Silva)')
    expect(commentAuthor(comment({ source: 'agent' }), t)).toBe("Ana Silva's agent")
    // SRC-18: a change of the published page; whom the comment stands under did not write it
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { automationName: 'Confluence', publishedPage: true } }), t)).toBe('Someone in Confluence')
    expect(commentAuthor(comment({ source: 'person', sourceRef: { publishedPage: true } as never }), t)).toBe('Ana Silva')
    // SGN-3.3: the person who brought it back, and the name in the file as text
    expect(commentAuthor(comment({ sourceRef: { wordAuthor: 'Ben <b>Miller</b>', wordAt: '2026-12-12T23:30:00.000Z' } }), t)).toBe('Ana Silva, from Ben <b>Miller</b> in Word')
    expect(commentAuthor(comment({ sourceRef: { wordAuthor: '' } }), t)).toBe('Ana Silva, from a Word file')
    expect(commentAuthor(comment({ authorUserId: null, authorName: null, sourceRef: { wordAuthor: 'Ben' } }), t)).toBe('Deleted user, from Ben in Word')
    expect(commentBadge(comment())).toBeNull()
    expect(['agent', 'automation', 'mcp', 'api'].map((source) => t(commentBadge(comment({ source: source as never }))!))).toEqual(['Agent', 'Automation', 'MCP', 'API'])
  })
})

describe('a thread', () => {
  test('its text, comments in order with badges, edited and deleted ones, and Copy link', () => {
    const th = thread({ comments: [comment({ body: 'First' }), comment({ authorUserId: BEN, authorName: 'Ben Ortiz', source: 'mcp', body: 'Second', editedAt: '2026-12-02T11:00:00.000Z' }), comment({ authorUserId: BEN, body: '', deletedAt: '2026-12-02T11:30:00.000Z' })] })
    const markup = render(createElement(ThreadView, props({ thread: th })))
    const text = textOf(markup)
    expect(markup).toContain('data-comment-quote=""')
    expect(text).toContain('lock the account')
    expect(text.indexOf('First')).toBeLessThan(text.indexOf('Second'))
    expect(markup).toContain('data-comment-badge="mcp"')
    expect(text).toContain('(edited)')
    expect(text).toContain('Comment deleted')
    expect(markup).toContain('data-comment-copy-link=""')
    expect(text).toContain('Copy link')
    expect(render(createElement(ThreadView, props({ thread: th, copied: true })))).toContain('Link copied')
  })

  test('each file that did not go onto the reply is named with its own reason; Retry only where it can help', () => {
    const files = [
      { name: 'secret.html', key: 'specs.editor.attachments.typeNotAllowed' },
      { name: 'big.png', key: 'specs.editor.attachments.tooLarge' },
    ]
    const refused = render(createElement(ThreadView, props({ error: files[0]!.key, errorFiles: files, errorRetry: false })))
    expect(textOf(refused)).toContain("secret.html: This file can't be attached")
    expect(textOf(refused)).toContain('big.png: ')
    expect(refused).not.toContain('data-comment-retry')
    // the network failed: a second try can help
    expect(render(createElement(ThreadView, props({ error: files[0]!.key, errorFiles: files, errorRetry: true })))).toContain('data-comment-retry')
    expect(render(createElement(ThreadView, props({ error: 'specs.comments.errors.notLoaded' })))).toContain('data-comment-retry')
  })

  test('Delete asks before a comment is gone for good (#1116)', () => {
    const asked = render(createElement(DeleteAsk, { author: 'Ana', busy: false, onDelete: () => undefined, onKeep: () => undefined }))
    expect(textOf(asked)).toContain('Delete this comment for good? Its words and files cannot be brought back.')
    expect(textOf(asked)).toContain('Delete it')
    expect(textOf(asked)).toContain('Keep it')
    expect(asked).toContain('aria-label="Delete it: the comment by Ana"')
  })

  test('the author may edit (within 7 days) and delete their own comment and resolve their thread; others may only reply', () => {
    const own = render(createElement(ThreadView, props()))
    expect(own).toContain('data-comment-edit=""')
    expect(own).toContain('data-comment-delete=""')
    expect(own).toContain('data-comment-resolve=""')
    expect(own).toContain('data-comment-input=""')
    const old = render(createElement(ThreadView, props({ now: NOW + 8 * 86_400_000 })))
    expect(old).not.toContain('data-comment-edit=""')
    expect(old).toContain('data-comment-delete=""')
    const other = render(createElement(ThreadView, props({ userId: BEN })))
    expect(other).not.toContain('data-comment-edit=""')
    expect(other).not.toContain('data-comment-delete=""')
    expect(other).not.toContain('data-comment-resolve=""')
    expect(other).toContain('data-comment-input=""')
    // a moderator deletes and resolves others' comments, but edits none
    const moderator = render(createElement(ThreadView, props({ userId: BEN, canModerate: true })))
    expect(moderator).toContain('data-comment-delete=""')
    expect(moderator).toContain('data-comment-resolve=""')
    expect(moderator).not.toContain('data-comment-edit=""')
    // a Viewer reads only
    const viewer = render(createElement(ThreadView, props({ userId: BEN, canComment: false })))
    expect(viewer).not.toContain('data-comment-input=""')
    expect(viewer).not.toContain('data-comment-resolve=""')
  })

  test("EDT-8: a thread an agent started is resolved with Useful, Not useful or Skip; a person's thread with Resolve; a resolved one says its rating", () => {
    const byAgent = thread({ byAgent: true, comments: [comment({ source: 'agent', sourceRef: { agentChatId: 'c1', agentChatMessageId: 'm1' } })] })
    const agent = render(createElement(ThreadView, props({ thread: byAgent })))
    expect(agent).toMatch(/role="group" aria-labelledby="[^"]+"[^>]*data-comment-rate=""/)
    expect(textOf(agent)).toContain("Resolve. Was the agent's comment useful?")
    expect(agent).toMatch(/aria-label="Useful: resolve and rate the agent&#x27;s comment useful" data-comment-resolve-rating="up"/)
    expect(agent).toMatch(/aria-label="Not useful: resolve and rate the agent&#x27;s comment not useful" data-comment-resolve-rating="down"/)
    // Skip resolves without a rating (the same hook as Resolve)
    expect(agent).toMatch(/aria-label="Skip: resolve without a rating" data-comment-resolve=""/)
    expect(textOf(agent)).not.toMatch(/\bResolve\b(?!\. Was)/)
    // the marks are not read out
    expect(agent).toContain('<span aria-hidden="true">👍</span>')
    // a person's thread: Resolve only
    const person = render(createElement(ThreadView, props()))
    expect(person).not.toContain('data-comment-rate')
    expect(person).toContain('data-comment-resolve=""')
    // nobody who may not resolve it sees the choices; a busy thread's are disabled
    expect(render(createElement(ThreadView, props({ thread: byAgent, userId: BEN })))).not.toContain('data-comment-rate')
    expect(render(createElement(ThreadView, props({ thread: byAgent, busy: true })))).toMatch(/disabled=""[^>]*data-comment-resolve-rating="up"/)
    // resolved: the rating and who gave it; a deleted account reads "Deleted user"; reopened, it is still said
    const resolved = { ...byAgent, status: 'resolved' as const, resolvedBy: ANA, resolvedByName: 'Ana Silva', resolvedAt: '2026-12-02T11:00:00.000Z' }
    const up = render(createElement(ThreadView, props({ thread: { ...resolved, agentRating: 'up', ratedBy: BEN, ratedByName: 'Ben Okafor', ratedAt: '2026-12-02T11:00:00.000Z' } })))
    expect(up).toMatch(/data-comment-rating="up"><span aria-hidden="true">👍<\/span> Rated useful by Ben Okafor<\/p>/)
    expect(up).not.toContain('data-comment-rate=')
    const down = render(createElement(ThreadView, props({ thread: { ...resolved, agentRating: 'down', ratedBy: null, ratedByName: null, ratedAt: '2026-12-02T11:00:00.000Z' } })))
    expect(textOf(down)).toContain('Rated not useful by Deleted user')
    const reopened = render(createElement(ThreadView, props({ thread: { ...byAgent, agentRating: 'down', ratedBy: BEN, ratedByName: 'Ben Okafor', ratedAt: '2026-12-02T11:00:00.000Z' } })))
    expect(textOf(reopened)).toContain('Rated not useful by Ben Okafor')
    expect(reopened).toContain('data-comment-rate=""')
    // skipped: no line
    expect(render(createElement(ThreadView, props({ thread: resolved })))).not.toContain('data-comment-rating')
  })

  test('a resolved thread says who resolved it and offers Reopen; a reply may reopen it', () => {
    const markup = render(createElement(ThreadView, props({ thread: thread({ status: 'resolved', resolvedBy: BEN, resolvedByName: 'Ben Ortiz', resolvedAt: '2026-12-02T11:00:00.000Z' }) })))
    expect(markup).toContain('data-comment-status="resolved"')
    expect(textOf(markup)).toContain('Resolved by Ben Ortiz')
    expect(markup).toContain('data-comment-reopen=""')
    expect(markup).toContain('data-comment-reply-reopen=""')
    expect(markup).not.toContain('data-comment-resolve=""')
  })

  test('an orphaned thread says its text was removed and shows the quote; it can still be resolved', () => {
    const markup = render(createElement(ThreadView, props({ thread: thread({ orphanedAt: '2026-12-02T11:00:00.000Z' }), placed: false })))
    expect(markup).toContain('data-comment-orphaned=""')
    expect(textOf(markup)).toContain('The text this comment was on was removed')
    expect(textOf(markup)).toContain('lock the account')
    expect(markup).not.toContain('data-comment-quote=""')
    expect(markup).toContain('data-comment-resolve=""')
    const whole = render(createElement(ThreadView, props({ thread: thread({ anchor: { type: 'document' } }) })))
    expect(textOf(whole)).toContain('On the whole document')
  })

  describe('a long discussion', () => {
    const many = (n: number) => thread({ comments: Array.from({ length: n }, (_, i) => comment({ body: `Answer ${i}.` })) })
    const shown = (markup: string) => [...markup.matchAll(/Answer (\d+)\./g)].map((m) => Number(m[1]))
    const drawn = (on: SpecCommentThread, extra: Partial<ThreadViewProps> = {}) => render(createElement(ThreadView, props({ thread: on, ...extra })))

    test('opens with its first comment and its last ones, and a button for those between', () => {
      const long = drawn(many(60))
      expect(shown(long)).toEqual([0, 56, 57, 58, 59])
      expect(textOf(long)).toContain('Show 55 earlier replies')
      expect(shown(drawn(many(8)))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
      expect(drawn(many(8))).not.toContain('data-comment-show-earlier')
    })

    test('what is new to the person is all there, with the one before it, and says so', () => {
      const long = many(60)
      const markup = drawn(long, { newFrom: long.comments[50]!.id })
      expect(shown(markup)).toEqual([0, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59])
      expect(textOf(markup).match(/New since you last looked/g)).toHaveLength(1)
      expect(markup).toMatch(new RegExp(`data-comment-id="${long.comments[50]!.id}"[^>]*><p[^>]*data-comment-new-from`))
      // only the last one is new: a few before it are there all the same; nearly all of them are: no button for two
      expect(shown(drawn(long, { newFrom: long.comments[59]!.id }))).toEqual([0, 56, 57, 58, 59])
      expect(shown(drawn(long, { newFrom: long.comments[4]!.id }))).toHaveLength(60)
      expect(textOf(drawn(long))).not.toContain('New since')
    })
  })

  test('where somebody changed its text since, it leads to what stands there now and says what it was', () => {
    const markup = render(createElement(ThreadView, props({ thread: thread(), textNow: 'warn the person' })))
    expect(textOf(markup)).toMatch(/Show in the document: ?warn the person.*The text has changed since this comment\. It was: ?lock the account/)
    expect(render(createElement(ThreadView, props({ thread: thread() })))).not.toContain('data-comment-changed-note')
  })

  test('its text is back (an undo) before the thread was read again: the quote leads to it, nothing says it was removed', () => {
    const markup = render(createElement(ThreadView, props({ thread: thread({ orphanedAt: '2026-12-02T11:00:00.000Z' }), placed: true })))
    expect(markup).not.toContain('data-comment-orphaned')
    expect(textOf(markup)).not.toContain('was removed')
    expect(markup).toContain('data-comment-quote=""')
  })

  test('a failed change shows why, with Retry; the reply box keeps its draft', () => {
    const th = thread()
    const drafts = memoryDrafts({ [`nexgile.specs.comment.draft.${DOCUMENT}.${th.id}`]: 'half a reply' })
    const markup = render(createElement(ThreadView, props({ thread: th, drafts, error: 'specs.comments.errors.secretInComment' })))
    expect(markup).toContain('data-comment-error="specs.comments.errors.secretInComment"')
    expect(textOf(markup)).toContain(t('specs.comments.errors.secretInComment'))
    expect(markup).toContain('data-comment-retry=""')
    expect(markup).toContain('half a reply')
  })
})

describe('a new comment', () => {
  test('shows the text it will be on (or the whole document) and a box to write in', () => {
    const base = { documentId: DOCUMENT, people: [], drafts: memoryDrafts(), busy: false, error: null, guestsRead: false, membersOnly: false, onMembersOnly: noop, onPost: async () => true, onCancel: noop, onRetry: noop }
    const markup = render(createElement(NewCommentPopover, { ...base, draft: { anchor: { type: 'document' }, quote: 'lock the account' } }))
    expect(markup).toContain('data-new-comment-quote=""')
    expect(textOf(markup)).toContain('lock the account')
    expect(markup).toContain('data-comment-send=""')
    const whole = render(createElement(NewCommentPopover, { ...base, draft: { anchor: { type: 'document' }, quote: '' } }))
    expect(textOf(whole)).toContain('On the whole document')
  })

  test('says that guests read the document, and offers to keep the comment for members; without a guest it asks nothing', () => {
    const base = { documentId: DOCUMENT, draft: { anchor: { type: 'document' as const }, quote: '' }, people: [], drafts: memoryDrafts(), busy: false, error: null, onMembersOnly: noop, onPost: async () => true, onCancel: noop, onRetry: noop }
    const form = (guestsRead: boolean, membersOnly: boolean) => render(createElement(NewCommentPopover, { ...base, guestsRead, membersOnly }))
    expect(form(false, false)).not.toContain('data-new-comment-audience')
    expect(form(true, false)).toContain('data-new-comment-audience="all"')
    expect(textOf(form(true, false))).toContain('Guests read this document. They see this comment and its answers too.')
    expect(form(true, true)).toContain('data-new-comment-audience="members"')
    expect(textOf(form(true, true))).toContain('Guests of this document do not see this comment or its answers.')
    // the box that was ticked before a reload stays to be cleared, also when the last guest has left
    expect(form(false, true)).toContain('data-new-comment-audience="members"')
  })

  test('where the people could not be read it says so, and not that nobody reads along; whom to ask is not for ever on its way', () => {
    const error = new PlatformApiError({ status: 500, code: 'internal', message: 'x', requestId: 'r' })
    const unread: UnreadPeople = { error, problem: notRead('audience', error), again: noop }
    const sentence = 'Whom you can mention here, and whether guests read it, could not be read. Retry'
    expect(textOf(render(createElement(NewCommentPopover, { documentId: DOCUMENT, draft: { anchor: { type: 'document' }, quote: '' }, people: [], drafts: memoryDrafts(), busy: false, error: null, guestsRead: false, unread, membersOnly: false, onMembersOnly: noop, onPost: async () => true, onCancel: noop, onRetry: noop })))).toContain(sentence)
    expect(textOf(render(createElement(ThreadView, props({ unread }))))).toContain(sentence)
    // who only reads the thread mentions nobody
    expect(textOf(render(createElement(ThreadView, props({ unread, canComment: false }))))).not.toContain(sentence)
    const ask = (of?: UnreadPeople) => render(createElement(AskSomebody, { place: 'comment.ask.test', people: [], unread: of, userId: ANA, isBusy: false, onAsk: async () => null, onCancel: noop }))
    expect(ask(unread)).toContain('data-people-again')
    expect(ask()).not.toContain('data-people-again')
  })
})

describe('who reads a thread', () => {
  const view = (extra: Partial<ThreadViewProps>) => render(createElement(ThreadView, props(extra)))

  test('without a guest on the document it says nothing', () => {
    const markup = view({ canModerate: true })
    for (const sign of ['data-comment-members-only', 'data-comment-readers', 'data-comment-audience']) expect(markup).not.toContain(sign)
  })

  test('where guests read along it says whether they read this one, and who decides it can change that', () => {
    const open = view({ guestsRead: true, onAudience: noop })
    expect(open).toContain('data-comment-readers="all"')
    expect(textOf(open)).toContain('Guests of this document read this comment and its answers.')
    expect(open).toContain('data-comment-audience="all"')
    expect(textOf(open)).toContain('Keep for members')
    const kept = view({ thread: thread({ membersOnly: true }), guestsRead: true, onAudience: noop })
    expect(kept).toContain('data-comment-members-only')
    expect(kept).toContain('data-comment-readers="members"')
    expect(textOf(kept)).toContain('Show to guests')
  })

  test('somebody else’s thread is not a commenter’s to change, and a thread that a guest wrote in is nobody’s', () => {
    const theirs = thread({ createdBy: BEN })
    expect(view({ thread: theirs, guestsRead: true, onAudience: noop })).not.toContain('data-comment-audience')
    expect(view({ thread: theirs, guestsRead: true, onAudience: noop, canModerate: true })).toContain('data-comment-audience')
    expect(view({ guestsRead: true, canModerate: true })).not.toContain('data-comment-audience')
  })
})

describe('TRC-5: a question about a source', () => {
  const asked = (over: Partial<ThreadQuestion> = {}): ThreadQuestion => ({ sourceId: DOCUMENT, anchor: '1.2', askedAt: '2026-12-02T10:00:00.000Z', to: { userId: BEN, name: 'Ben Okoro' }, reason: 'owner', ownerName: null, taken: [], ...over })
  const first = comment()
  const answer = comment({ authorUserId: BEN, authorName: 'Ben Okoro', body: 'Yes, they do.' })
  const view = (question: ThreadQuestion | undefined, replies: SpecComment[] = [answer], extra: Partial<ThreadViewProps> = {}) =>
    render(createElement(ThreadView, props({ thread: thread({ comments: [first, ...replies], ...(question ? { question } : {}) }), onUseAsSource: noop, onShowSource: noop, ...extra })))
  const uses = (html: string) => html.split('data-comment-use-as-source').length - 1

  test('says whom it went to, and why when that is not the owner; an ordinary thread says nothing', () => {
    expect(textOf(view(asked()))).toContain('A question about a source, to Ben Okoro')
    expect(textOf(view(asked({ to: { userId: ANA, name: 'Ana Silva' }, reason: 'no_account', ownerName: 'Head of <Billing>' })))).toContain('Head of <Billing> keeps the file and has no account here')
    expect(textOf(view(asked({ to: null, reason: 'no_owner' })))).toContain('Nobody is known to keep the file')
    const plain = view(undefined)
    expect([textOf(plain).includes('A question about a source'), uses(plain)]).toEqual([false, 0])
  })

  test('an answer of a person can be used as a source, once; the question itself, what the asker adds and what an agent wrote cannot', () => {
    expect(uses(view(asked()))).toBe(1)
    expect(view(asked())).toContain('aria-label="Use as source: the answer of Ben Okoro"')
    for (const [name, reply] of Object.entries({
      'the asker': comment({ authorUserId: ANA }),
      'an agent': { ...answer, source: 'agent' as const },
      'an automation': { ...answer, source: 'automation' as const },
      'a deleted reply': { ...answer, deletedAt: '2026-12-02T11:00:00.000Z' },
    }))
      expect([name, uses(view(asked(), [reply]))]).toEqual([name, 0])
    // who asked themself answers themself
    expect(uses(view(asked({ to: { userId: ANA, name: 'Ana Silva' }, reason: 'no_owner' }), [comment({ authorUserId: ANA })]))).toBe(1)
    const taken = view(asked({ taken: [answer.id] }))
    expect([uses(taken), textOf(taken).includes('Used as a source')]).toEqual([0, true])
    // who may not change the document reads the answer, and that it was used
    expect(uses(view(asked(), [answer], { onUseAsSource: undefined }))).toBe(0)
  })
})

describe('a comment that marks a difference between code and documents (DFT-2)', () => {
  const finding = { name: 'Differs, 1 of 1', hasSheet: true, onKind: noop, onNotAProblem: async () => null, offers: null }
  const mark = (state: 'open' | 'code_wrong') => thread({ kind: 'differs', difference: { projectKey: 'SC', number: 12, state } })

  test('says how the difference stands, with the buttons of a finding and without them', () => {
    for (const extra of [{}, { finding }]) {
      expect(textOf(render(createElement(ThreadView, props({ thread: mark('open'), ...extra }))))).toContain('Difference 12: a person decides which side is right.')
      expect(textOf(render(createElement(ThreadView, props({ thread: mark('code_wrong'), ...extra }))))).toContain('Difference 12 is decided: the document is right, and the code has to change.')
    }
    // QAL-2: the text beside this one is right, and so this one is not
    const other = thread({ kind: 'differs', difference: { projectKey: 'SC', number: 12, state: 'code_wrong', hasToChange: true } })
    expect(textOf(render(createElement(ThreadView, props({ thread: other }))))).toContain('Difference 12 is decided: another text is right. This one says something else, so it has to change, and so does the code.')
    expect(render(createElement(ThreadView, props()))).not.toContain('data-difference-state')
  })

  test('is not dismissed and gets no other kind here; another finding still is', () => {
    const html = render(createElement(ThreadView, props({ thread: mark('open'), finding, canModerate: true })))
    expect(html).not.toContain('data-finding-dismiss')
    expect(html).toContain('data-comment-resolve')
    expect(render(createElement(ThreadView, props({ thread: thread({ kind: 'differs' }), finding, canModerate: true })))).toContain('data-finding-dismiss')
  })
})

describe('a finding with an offered change (RVW-4)', () => {
  const offer = { change: 'replace' as const, text: 'warn the person', label: 'Warn first' }
  const offers: Offers = {
    userId: ANA,
    maySuggest: true,
    right: 'yes',
    isApproved: false,
    atOnce: false,
    onAtOnce: noop,
    isNotSaved: false,
    step: null,
    isUndoing: false,
    isBusy: () => false,
    isOld: () => false,
    onTake: async () => [],
    onAccept: async () => [],
    onDecide: async () => [],
    onTakeBack: noop,
    onUndo: noop,
    onPutAway: noop,
    mayWriteAgain: () => true,
    onWriteAgain: noop,
    shownAt: () => null,
  }
  const view = (one: SpecCommentThread, extra: Partial<Offers> = {}, name: string | null = 'Missing, 1 of 1', placed = true) =>
    render(createElement(ThreadView, props({ thread: one, placed, finding: { name, hasSheet: true, onKind: noop, onNotAProblem: async () => null, offers: { ...offers, ...extra } } })))
  const missing = (extra: Partial<SpecCommentThread> = {}) => thread({ kind: 'missing', offer, ...extra })

  test('says what the change does and has its button above the reply; who may not suggest reads it', () => {
    const html = view(missing())
    expect(textOf(html)).toContain('“lock the account” becomes “warn the person”.')
    expect(html.indexOf('data-offer-main')).toBeGreaterThan(0)
    expect(html.indexOf('data-offer-main')).toBeLessThan(html.indexOf('data-comment-composer'))
    const reader = view(missing(), { maySuggest: false })
    expect(textOf(reader)).toContain('“lock the account” becomes “warn the person”.')
    expect(reader).not.toContain('data-offer-main')
  })

  test('nothing of it without a change, when the passage is gone, with old words, and on a normal comment', () => {
    expect(view(missing({ offer: null }))).not.toContain('data-thread-offer')
    const gone = missing({ orphanedAt: '2026-12-27T10:00:00.000Z' })
    expect(view(gone, {}, 'Missing, 1 of 1', false)).not.toContain('data-thread-offer')
    // the passage came back with an undo
    expect(view(gone)).toContain('data-offer-main')
    expect(textOf(view(missing(), { isOld: () => true }))).not.toContain('becomes')
    expect(view(thread({ offer }), {}, null)).not.toContain('data-thread-offer')
  })

  test('settled, it says so with the way back; while the change waits, who suggested it', () => {
    const suggestion = { id: 's1', documentId: ANA, side: 'here' as const, authorUserId: BEN, authorName: 'Ben', status: 'pending' as const, canUndo: false }
    const waits = view(missing({ suggestion }))
    expect(waits).toContain('data-offer-waits')
    expect(waits).toContain('data-offer-accept')
    expect(waits).not.toContain('data-offer-settled')
    const settled = view(missing({ status: 'resolved', suggestion: { ...suggestion, status: 'accepted', canUndo: true } }), {}, null)
    expect(settled).toContain('data-offer-settled')
    expect(settled).toContain('data-offer-take-back')
    expect(settled).not.toContain('data-thread-offer')
  })

  test('in an approved document it says what is needed, and the button points to it', () => {
    const html = view(missing(), { isApproved: true })
    const id = /id="([^"]+)"[^>]*>[^<]*<\/p><div[^>]*><span[^>]*data-offer-take/.exec(html)?.[1]
    expect(id).toBeDefined()
    expect(html).toContain(`aria-describedby="${id}"`)
    expect(textOf(html)).toContain(t('specs.comments.offers.approved'))
  })
})

describe('the other place of an open finding (WLK-2)', () => {
  const at = { document: null, anchor: null, fileId: null, code: null, quote: null, offer: null }
  const view = (other: SpecCommentThread['other'], hasSheet = true) => render(createElement(ThreadView, props({ thread: thread({ kind: 'differs', other }), finding: { name: 'Differs, 1 of 1', hasSheet, onKind: noop, onNotAProblem: async () => null, offers: null } })))

  test('is quoted below the words of this page, and its name opens it', () => {
    const html = view({ ...at, readable: true, type: 'file', name: 'Handbook 2025.md', fileId: DOCUMENT, quote: 'A customer can send <an order> back within 14 days.' })
    expect(html).toContain('data-thread-other="file"')
    expect(html).toMatch(/data-sheet-link[^>]*>Handbook 2025\.md</)
    expect(textOf(html)).toContain('A customer can send <an order> back within 14 days.')
    expect(html.indexOf('data-comment-quote')).toBeLessThan(html.indexOf('data-thread-other'))
  })
  test('lines of code are named with their line; without a sheet a place without a page is only named', () => {
    const code = { ...at, readable: true as const, type: 'code' as const, name: 'refund.ts', code: { repository: null, path: 'src/refund.ts', line: 12, endLine: 14, url: null } }
    expect(textOf(view(code))).toContain('src/refund.ts, lines 12 to 14')
    const plain = view(code, false)
    expect([plain.includes('data-sheet-link'), textOf(plain).includes('src/refund.ts, lines 12 to 14')]).toEqual([false, true])
  })
  test('one that the reader may not open says so and nothing more; one without another place has no such line', () => {
    const hidden = view({ readable: false, type: 'file' })
    expect(hidden).toContain('data-thread-other="unreadable"')
    expect(textOf(hidden)).toContain('The other place is one that you may not open.')
    expect(view(null)).not.toContain('data-thread-other')
  })
})
