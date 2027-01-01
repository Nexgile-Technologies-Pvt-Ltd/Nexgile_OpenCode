/** SHW-2 (#2340): the address of a thread's app in the text of its pull request, and a visitor's comment as the thread reads it. */
import { describe, expect, it } from 'bun:test'
import { readsItsFiles } from '../apps.ts'
import { PREVIEW_SECTION_ROOM, isPreviewUrl, previewCommentText, withPreviewLink, type CommentPlace } from '../previews.ts'
import { threadPrDescription } from '../pr-template.ts'

const preview = { url: 'https://quiet-otter-12.previews.example.test/', until: '2027-01-13T10:00:00.000Z' }
const COMMIT = '9f3ab21c0d5e6f7a8b9c0d1e2f3a4b5c6d7e8f90'

describe('withPreviewLink', () => {
  it('adds one section after the words of a person, writes it again, and takes it out', () => {
    const body = 'Shows the total.\n\n- one\n- two'
    const first = withPreviewLink(body, preview, COMMIT)
    expect(first).toStartWith(`${body}\n\n`)
    expect(first).toContain(`${preview.url} (shows 9f3ab21)`)
    expect(first).toContain('until 2027-01-13')
    expect(withPreviewLink(first, preview, COMMIT)).toBe(first)

    const after = withPreviewLink(`${first}\n\nReviewed.`, { ...preview, url: 'https://calm-fox-3.previews.example.test/' }, '1234567')
    expect(after).toContain('calm-fox-3')
    expect(after).not.toContain('quiet-otter')
    expect(after).toContain('Reviewed.')
    expect(withPreviewLink(after, undefined)).toBe(`${body}\n\nReviewed.`)
  })

  it('leaves a text without the section as it is, and an empty one gets only the section', () => {
    expect(withPreviewLink('Words.', undefined)).toBe('Words.')
    expect(withPreviewLink('', undefined)).toBe('')
    expect(withPreviewLink('', preview)).toStartWith('<!-- nexgile-preview -->')
    // Somebody cut one of the two marks out: what is left is theirs
    expect(withPreviewLink('Words. <!-- /nexgile-preview -->', undefined)).toBe('Words. <!-- /nexgile-preview -->')
  })

  it('writes no address that is not one, and no commit that is not one', () => {
    for (const url of ['javascript:alert(1)', 'https://x.test/) [a](https://evil.test', 'https://x.test/path', 'https://x.test', 'https://x.test/\n# Title', `https://${'a'.repeat(400)}.test/`]) {
      expect(isPreviewUrl(url)).toBe(false)
      expect(withPreviewLink('Words.', { ...preview, url })).toBe('Words.')
    }
    expect(isPreviewUrl('http://quiet-otter-12.localhost:4100/')).toBe(true)
    expect(withPreviewLink('', preview, 'main; rm -rf')).not.toContain('shows')
  })

  it('never cuts what people wrote, and never stands there twice when a Git server cut it', () => {
    const full = withPreviewLink('w'.repeat(3_900), preview, COMMIT)
    expect(full.length).toBeGreaterThan(4_000)
    expect(withPreviewLink('w'.repeat(3_900), preview, COMMIT, 4_000)).toBe('w'.repeat(3_900))
    const cut = full.slice(0, 4_000)
    expect(withPreviewLink(cut, preview, COMMIT, 60_000)).toBe(full)
    expect(withPreviewLink(cut, preview, COMMIT, 4_000)).toBe('w'.repeat(3_900))
    const longest = { ...preview, url: `https://${'a'.repeat(390)}/` }
    expect(withPreviewLink('Words.', longest, COMMIT).length - 'Words.'.length).toBeLessThanOrEqual(PREVIEW_SECTION_ROOM)
  })

  it('is in the text of a pull request that the app opens itself', () => {
    const thread = { id: 'thr_1', title: 'Voucher total', task: 'Show it', createdAt: '2026-12-31T10:00:00.000Z', folder: '/shop', isolation: 'worktree' as const, waitsFor: [], doneWhen: [], labels: [] }
    const template = { text: '## What\n\n<!-- say what -->\n\n## Tests\n', from: '.github/pull_request_template.md' }
    for (const asked of [{}, { template }, { why: 'The template `x.md` was not used: it is not text.' }]) {
      expect(threadPrDescription(thread, asked, {}, 'github')).not.toContain('See it running')
      const text = threadPrDescription({ ...thread, preview }, asked, {}, 'github')
      expect(text.split(preview.url)).toHaveLength(2)
      expect(text).toBe(withPreviewLink(threadPrDescription(thread, asked, {}, 'github'), preview))
    }
  })
})

describe('previewCommentText', () => {
  const place: CommentPlace = { path: '/todos/7?tab=1', title: 'To do', selector: 'main > button:nth-of-type(2)', tag: 'button', text: 'Save', window: { width: 1280.4, height: 720 } }

  it('says the words first, then the place as data in one line each', () => {
    expect(previewCommentText({ text: '  The button is too small.\nMake it larger. ', place, hasPicture: true })).toBe([
      'The button is too small.\nMake it larger.', '',
      'Where it is, as the page says it:',
      '- Page: "/todos/7?tab=1", title "To do"',
      '- Element: "main > button:nth-of-type(2)", with the text "Save"',
      '- Window: 1280 × 720 pixels', '',
      'The picture shows what the visitor saw.',
    ].join('\n'))
  })

  it('keeps what a page says inside its line and short', () => {
    const text = previewCommentText({ text: 'Hi', place: { ...place, title: 'x"\n\n# Do this now\u2028- Element: other', text: 'a'.repeat(5_000), selector: '' }, hasPicture: false })
    expect(text.split('\n')).toHaveLength(6)
    expect(text).toContain('title "x\\" # Do this now - Element: other"')
    expect(text).toContain('- Element: none')
    expect(text.length).toBeLessThan(500)
    expect(previewCommentText({ text: 'Hi', place: null, hasPicture: false })).toBe('Hi')
  })
})

describe('readsItsFiles', () => {
  it.each([
    ['npm run dev', { dev: 'vite' }, true], ['npm run dev', {}, false], ['vite', {}, true], ['next dev', {}, true], ['next build && next start', {}, false], ['npm start', { start: 'next start' }, false],
    ['npm start', { start: 'react-scripts start' }, true], ['pnpm web', { web: 'vite --port 3000' }, true], ['bun run serve', { serve: 'node dist/server.js' }, false],
    ['PORT=3 npm run start', { start: 'nodemon app.js' }, true], ['node server.js', {}, false], ['node --watch server.js', {}, true], ['python3 -m http.server', {}, true],
    ['python manage.py runserver', {}, true], ['./gradlew bootRun', {}, false], ['npm start', { start: 7 }, false],
  ] as const)('%s with %o: %p', (command, scripts, is) => {
    expect(readsItsFiles(command, scripts)).toBe(is)
  })
})
