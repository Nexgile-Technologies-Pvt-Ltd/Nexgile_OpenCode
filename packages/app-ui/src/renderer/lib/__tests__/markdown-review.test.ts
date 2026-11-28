import { describe, expect, it } from 'bun:test'
import {
  blockquote,
  buildNormalizedIndex,
  findAllOccurrences,
  formatEditPassageMessage,
  formatReviewCommentsMessage,
  isMarkdownReviewPath,
  normalizeText,
  reviewCommentStore,
  type ReviewComment,
} from '../markdown-review'

const comment = (quote: string, note: string): ReviewComment => ({ id: quote, quote, occurrence: 0, note, createdAt: 0 })

describe('isMarkdownReviewPath', () => {
  it('accepts Markdown documents and specs, case-insensitively, on any platform', () => {
    expect(isMarkdownReviewPath('/a/b/spec.md')).toBe(true)
    expect(isMarkdownReviewPath('C:\\docs\\README.MD')).toBe(true)
    expect(isMarkdownReviewPath('notes.markdown')).toBe(true)
    expect(isMarkdownReviewPath('page.mdx')).toBe(true)
    expect(isMarkdownReviewPath('main.ts')).toBe(false)
    expect(isMarkdownReviewPath('md')).toBe(false)
    expect(isMarkdownReviewPath(undefined)).toBe(false)
  })
})

describe('messages to the agent', () => {
  it('sends every comment with its passage in one message', () => {
    const text = formatReviewCommentsMessage('/p/spec.md', [
      comment('The user  signs in\nwith email', 'Also allow SSO.'),
      comment('generic error', 'Too vague.\nSay what failed.'),
    ])
    expect(text).toBe([
      'Review comments on `/p/spec.md` (2 comments):',
      '',
      '1. On this passage:',
      '',
      '> The user signs in with email',
      '',
      '   Also allow SSO.',
      '',
      '2. On this passage:',
      '',
      '> generic error',
      '',
      '   Too vague.',
      '   Say what failed.',
      '',
      'Please address these comments by editing the file.',
    ].join('\n'))
  })

  it("names a page comment's element, so the agent can find it in the html", () => {
    const text = formatReviewCommentsMessage('/p/guide.html', [{ ...comment('Run it, then test it', 'Make it shorter.'), element: 'h2' }])
    expect(text).toBe([
      'Review comments on `/p/guide.html` (1 comment):',
      '',
      '1. On the `<h2>` element with this text:',
      '',
      '> Run it, then test it',
      '',
      '   Make it shorter.',
      '',
      'Please address these comments by editing the file.',
    ].join('\n'))
  })

  it("names a page comment's area by its size, with no quote", () => {
    const text = formatReviewCommentsMessage('/p/guide.html', [{ ...comment('', 'Too much space here.'), area: { width: 320, height: 120 } }])
    expect(text).toBe([
      'Review comments on `/p/guide.html` (1 comment):',
      '',
      '1. On an area of the page, 320 × 120 px:',
      '',
      '   Too much space here.',
      '',
      'Please address these comments by editing the file.',
    ].join('\n'))
  })

  it('asks for an in-place edit of just the selected passage', () => {
    expect(formatEditPassageMessage('/p/spec.md', 'Show a generic\nerror.', '  be specific ')).toBe([
      'Edit `/p/spec.md` in place. Change only this passage and keep the rest of the file as it is:',
      '',
      '> Show a generic error.',
      '',
      'Instruction: be specific',
    ].join('\n'))
  })

  it('quotes multi-line text', () => {
    expect(blockquote('a\n\nb')).toBe('> a\n>\n> b')
  })
})

describe('normalized text index', () => {
  it('collapses whitespace, treats block boundaries as spaces, and maps characters back', () => {
    const index = buildNormalizedIndex(['Title', '  First  line\n', 'more'], [false, true, false])
    expect(index.text).toBe('Title First line more')
    // "F" comes from segment 1, offset 2; the space before "more" from segment 1's trailing newline.
    expect(index.origins[index.text.indexOf('F')]).toEqual([1, 2])
    expect(index.origins[index.text.indexOf('more')]).toEqual([2, 0])
    expect(index.origins).toHaveLength(index.text.length)
  })

  it('does not insert a space inside a block split into several text nodes', () => {
    expect(buildNormalizedIndex(['bo', 'ld text'], [false, false]).text).toBe('bold text')
  })

  it('finds every occurrence of a quote', () => {
    expect(findAllOccurrences('a b a b a', 'a b')).toEqual([0, 4])
    expect(findAllOccurrences('abc', '')).toEqual([])
    expect(normalizeText('  x \n\t y ')).toBe('x y')
  })
})

describe('reviewCommentStore', () => {
  it('keeps comments per file and notifies subscribers', () => {
    let calls = 0
    const unsubscribe = reviewCommentStore.subscribe(() => { calls++ })
    reviewCommentStore.set('/x/a.md', [comment('q', 'n')])
    expect(reviewCommentStore.get('/x/a.md')).toHaveLength(1)
    expect(reviewCommentStore.get('/x/b.md')).toEqual([])
    reviewCommentStore.set('/x/a.md', [])
    expect(reviewCommentStore.get('/x/a.md')).toEqual([])
    expect(calls).toBe(2)
    unsubscribe()
  })
})
