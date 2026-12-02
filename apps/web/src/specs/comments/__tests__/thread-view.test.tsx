/**
 * SPC-05: a thread as people see it (`react-dom/server`, no DOM library in the repository): comment bodies drawn as
 * safe Markdown (no raw HTML, no unsafe links, no images), mentions as names, who wrote each comment with a badge for
 * programs and "Deleted user", deleted comments, the orphaned note with its quote, and which buttons each person gets.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../__tests__/fixtures'
import { CommentMarkdown, parseCommentInline, parseCommentMarkdown } from '../markdown'
import { commentAuthor, commentBadge } from '../model'
import { NewCommentPopover } from '../NewCommentPopover'
import { ThreadView, type ThreadViewProps } from '../ThreadView'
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
  })
})

describe('who wrote it', () => {
  test('a person, a deleted account, and programs acting for someone, with their badge', () => {
    expect(commentAuthor(comment(), t)).toBe('Ana Silva')
    expect(commentAuthor(comment({ authorUserId: null, authorName: null }), t)).toBe('Deleted user')
    expect(commentAuthor(comment({ authorName: null }), t)).toBe('Someone')
    expect(commentAuthor(comment({ source: 'mcp', sourceRef: { clientName: 'Claude Desktop' } }), t)).toBe('Ana Silva (via Claude Desktop)')
    expect(commentAuthor(comment({ source: 'api', sourceRef: { tokenName: 'CI' } }), t)).toBe('Ana Silva (API token CI)')
    expect(commentAuthor(comment({ source: 'automation', sourceRef: { automationName: 'Nightly' } }), t)).toBe('Automation Nightly')
    expect(commentAuthor(comment({ source: 'agent' }), t)).toBe("Ana Silva's agent")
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
    const base = { documentId: DOCUMENT, people: [], drafts: memoryDrafts(), busy: false, error: null, onPost: async () => true, onCancel: noop, onRetry: noop }
    const markup = render(createElement(NewCommentPopover, { ...base, draft: { anchor: { type: 'document' }, quote: 'lock the account' } }))
    expect(markup).toContain('data-new-comment-quote=""')
    expect(textOf(markup)).toContain('lock the account')
    expect(markup).toContain('data-comment-send=""')
    const whole = render(createElement(NewCommentPopover, { ...base, draft: { anchor: { type: 'document' }, quote: '' } }))
    expect(textOf(whole)).toContain('On the whole document')
  })
})
