import { describe, it, expect } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import {
  classifyMarkdownLinkTarget,
  describeFileLinkClick,
  resolveMarkdownFilePath,
  resolveMarkdownLinkTarget,
  type FileLinkClickEvent,
} from '../link-target'
import { Markdown } from '../Markdown'
import { markdownUrlTransform } from '../url-transform'

describe('a link to a line of a file', () => {
  it('opens the file, and names the line apart from it', () => {
    expect(resolveMarkdownLinkTarget('crates/api_models/src/refunds.rs:49')).toEqual({ kind: 'file', path: 'crates/api_models/src/refunds.rs', line: 49 })
    expect(resolveMarkdownLinkTarget('/data/workspace/hyperswitch/crates/router/src/core/payments.rs:19066:7')).toEqual({ kind: 'file', path: '/data/workspace/hyperswitch/crates/router/src/core/payments.rs', line: 19066 })
    expect(resolveMarkdownLinkTarget('./src/main.ts:49-61')).toEqual({ kind: 'file', path: './src/main.ts', line: 49, endLine: 61 })
    expect(resolveMarkdownLinkTarget('src/main.ts#L49-L61')).toEqual({ kind: 'file', path: 'src/main.ts', line: 49, endLine: 61 })
    expect(resolveMarkdownLinkTarget('file:///Users/tester/a%20b.py#L7')).toEqual({ kind: 'file', path: '/Users/tester/a b.py', line: 7 })
    expect(resolveMarkdownLinkTarget('C:%5Cproj%5Csrc%5Cmain.rs:49')).toEqual({ kind: 'file', path: 'C:\\proj\\src\\main.rs', line: 49 })
    expect(resolveMarkdownLinkTarget('refunds.rs:49')).toEqual({ kind: 'file', path: 'refunds.rs', line: 49 })
  })

  it('leaves what only looks like one: a port, a time, a reversed range, line 0', () => {
    expect(resolveMarkdownLinkTarget('http://localhost:3000')).toEqual({ kind: 'url', url: 'http://localhost:3000' })
    expect(resolveMarkdownLinkTarget('https://example.test/src/main.ts:49').kind).toBe('url')
    expect(resolveMarkdownLinkTarget('10:30').kind).toBe('url')
    expect(resolveMarkdownLinkTarget('./src/main.ts:61-49')).toEqual({ kind: 'file', path: './src/main.ts', line: 61 })
    expect(resolveMarkdownLinkTarget('./src/main.ts:0')).toEqual({ kind: 'file', path: './src/main.ts:0' })
  })
})

describe('resolveMarkdownLinkTarget', () => {
  it('routes explicit local directories and keeps protocol-relative web links on the web', () => {
    expect(resolveMarkdownLinkTarget('./docs')).toEqual({ kind: 'file', path: './docs' })
    expect(resolveMarkdownLinkTarget('/tmp/my%20folder')).toEqual({ kind: 'file', path: '/tmp/my folder' })
    expect(resolveMarkdownLinkTarget('//example.test/report.pdf')).toEqual({ kind: 'url', url: 'https://example.test/report.pdf' })
  })

  it('anchors relative files in the current folder and preserves absolute and home paths', () => {
    expect(resolveMarkdownFilePath('./README.md', '/project/')).toBe('/project/README.md')
    expect(resolveMarkdownFilePath('index.html', 'C:\\project\\')).toBe('C:\\project/index.html')
    for (const path of ['/tmp/report.pdf', '~/docs/file.md', 'C:\\project\\file.md', '\\\\server\\share\\file.md']) {
      expect(resolveMarkdownFilePath(path, '/another-project')).toBe(path)
    }
  })
  it('resolves absolute unix file paths as file targets', () => {
    expect(resolveMarkdownLinkTarget('/Users/balintorosz/.nexgile/sessions/abc/image.jpg')).toEqual({
      kind: 'file',
      path: '/Users/balintorosz/.nexgile/sessions/abc/image.jpg',
    })
  })

  it('resolves parent-relative file paths as file targets', () => {
    expect(resolveMarkdownLinkTarget('../downloads/assets/screenshot.png')).toEqual({
      kind: 'file',
      path: '../downloads/assets/screenshot.png',
    })
  })

  it('resolves repo-relative file paths as file targets', () => {
    expect(resolveMarkdownLinkTarget('packages/agent-resources/resources/docs/browser-tools.md')).toEqual({
      kind: 'file',
      path: 'packages/agent-resources/resources/docs/browser-tools.md',
    })
  })

  it('opens the file an answer points into, at its line (#1114)', () => {
    expect(resolveMarkdownLinkTarget('human_resources/hr_create.sql#L63')).toEqual({ kind: 'file', path: 'human_resources/hr_create.sql', line: 63 })
    expect(resolveMarkdownLinkTarget('src/a.ts#L10-L20')).toEqual({ kind: 'file', path: 'src/a.ts', line: 10, endLine: 20 })
    expect(resolveMarkdownLinkTarget('src/a.ts#L10C3-L20C1')).toEqual({ kind: 'file', path: 'src/a.ts', line: 10, endLine: 20 })
    expect(resolveMarkdownLinkTarget('src/a.ts:42')).toEqual({ kind: 'file', path: 'src/a.ts', line: 42 })
    expect(resolveMarkdownLinkTarget('src/a.ts:42:7')).toEqual({ kind: 'file', path: 'src/a.ts', line: 42 })
    expect(resolveMarkdownLinkTarget('/data/my%20app/a.ts#L5')).toEqual({ kind: 'file', path: '/data/my app/a.ts', line: 5 })
    expect(resolveMarkdownLinkTarget('C:%5Cproj%5Ca.ts:7')).toEqual({ kind: 'file', path: 'C:\\proj\\a.ts', line: 7 })
  })

  it('takes a file of any type for a file, and a web address without its scheme for one', () => {
    for (const path of ['Notes.app/Contents/Info.plist', 'src/main/Registry.scala', 'db/late_fees.pkb', 'build.gradle', 'infra/Dockerfile']) {
      expect(resolveMarkdownLinkTarget(path)).toEqual({ kind: 'file', path })
    }
    for (const url of ['www.example.com/a', 'example.com', 'docs.example.org/guide.html']) {
      expect(resolveMarkdownLinkTarget(url)).toEqual({ kind: 'url', url: `https://${url}` })
    }
    for (const url of ['localhost:3000', '#section', 'mailto:a@b.test', 'https://a.test/x.ts#L5']) {
      expect(classifyMarkdownLinkTarget(url)).toBe('url')
    }
  })

  it('resolves unix file URLs as file targets', () => {
    expect(resolveMarkdownLinkTarget('file:///Users/tester/report.xlsx')).toEqual({
      kind: 'file',
      path: '/Users/tester/report.xlsx',
    })
  })

  it('decodes percent-encoded unix file URLs', () => {
    expect(resolveMarkdownLinkTarget('file:///Users/tester/report%20final.pdf')).toEqual({
      kind: 'file',
      path: '/Users/tester/report final.pdf',
    })
  })

  it('decodes a percent-encoded space in a BARE local file path (#944)', () => {
    expect(resolveMarkdownLinkTarget('/Users/tester/My%20Docs/report%20final.pptx')).toEqual({
      kind: 'file',
      path: '/Users/tester/My Docs/report final.pptx',
    })
  })

  it('leaves a bare path with an invalid percent-sequence untouched (#944)', () => {
    expect(resolveMarkdownLinkTarget('/Users/tester/100%done/notes.md')).toEqual({
      kind: 'file',
      path: '/Users/tester/100%done/notes.md',
    })
  })

  it('normalizes windows drive-letter file URLs to local paths', () => {
    expect(resolveMarkdownLinkTarget('file:///C:/Users/Tester/Deck.pptx')).toEqual({
      kind: 'file',
      path: 'C:/Users/Tester/Deck.pptx',
    })
  })

  it('resolves Windows absolute paths as file targets', () => {
    expect(resolveMarkdownLinkTarget('C:\\Users\\Tester\\project\\spec.md')).toEqual({
      kind: 'file',
      path: 'C:\\Users\\Tester\\project\\spec.md',
    })
  })

  it('resolves https links as url targets', () => {
    expect(resolveMarkdownLinkTarget('https://example.com/image.jpg')).toEqual({
      kind: 'url',
      url: 'https://example.com/image.jpg',
    })
  })

  it('resolves mailto links as url targets', () => {
    expect(resolveMarkdownLinkTarget('mailto:test@example.com')).toEqual({
      kind: 'url',
      url: 'mailto:test@example.com',
    })
  })
})

describe('markdownUrlTransform', () => {
  it('preserves dangerous anchor hrefs for custom click routing', () => {
    const anchorNode = { tagName: 'a' }
    expect(markdownUrlTransform('file:///tmp/test.md', 'href', anchorNode as never)).toBe('file:///tmp/test.md')
    expect(markdownUrlTransform('javascript:alert(1)', 'href', anchorNode as never)).toBe('javascript:alert(1)')
  })

  it('still sanitizes dangerous non-anchor URL attributes', () => {
    const imageNode = { tagName: 'img' }
    expect(markdownUrlTransform('javascript:alert(1)', 'src', imageNode as never)).toBe('')
  })

  it('keeps safe anchor hrefs unchanged', () => {
    const anchorNode = { tagName: 'a' }
    expect(markdownUrlTransform('https://example.com', 'href', anchorNode as never)).toBe('https://example.com')
  })
})

describe('ReactMarkdown anchor rendering with markdownUrlTransform', () => {
  function render(markdown: string): string {
    return renderToStaticMarkup(React.createElement(ReactMarkdown, {
      urlTransform: markdownUrlTransform,
      components: {
        a: ({ href, children }) => React.createElement('a', {
          href: href ? defaultUrlTransform(href) || undefined : undefined,
          'data-raw-href': href,
        }, children),
      },
      children: markdown,
    }))
  }

  it('lets file links reach the custom anchor while keeping the DOM href sanitized', () => {
    const html = render('[report](file:///Users/tester/report.pdf)')
    expect(html).toContain('data-raw-href="file:///Users/tester/report.pdf"')
    expect(html).not.toContain('<a href="file:///Users/tester/report.pdf"')
  })

  it('lets javascript links reach the custom anchor while keeping the DOM href sanitized', () => {
    const html = render('[boom](javascript:alert(1))')
    expect(html).toContain('data-raw-href="javascript:alert(1)"')
    expect(html).not.toContain('<a href="javascript:alert')
  })

  it('keeps safe web links in the DOM href for normal browser affordances', () => {
    const html = render('[site](https://example.com/path)')
    expect(html).toContain('href="https://example.com/path"')
  })
})

describe('classifyMarkdownLinkTarget', () => {
  it('classifies absolute unix file paths as file', () => {
    expect(classifyMarkdownLinkTarget('/Users/balintorosz/.nexgile/sessions/abc/image.jpg')).toBe('file')
  })

  it('classifies file URLs as file', () => {
    expect(classifyMarkdownLinkTarget('file:///Users/tester/report.xlsx')).toBe('file')
  })

  it('classifies https links as url', () => {
    expect(classifyMarkdownLinkTarget('https://example.com/image.jpg')).toBe('url')
  })

  it('classifies mailto links as url', () => {
    expect(classifyMarkdownLinkTarget('mailto:test@example.com')).toBe('url')
  })
})

describe('Windows paths as link destinations (QA run F12)', () => {
  const hrefOf = (markdown: string): string => {
    let captured = ''
    renderToStaticMarkup(
      React.createElement(ReactMarkdown, {
        urlTransform: (url: string) => url,
        components: { a: ({ href }: { href?: string }) => { captured = href ?? ''; return null } },
      }, markdown),
    )
    return captured
  }

  it('routes a percent-encoded C:\\ destination to the file', () => {
    const href = hrefOf('[README.md](C:\\NexgileQA\\project\\README.md)')
    expect(href).toBe('C:%5CNexgileQA%5Cproject%5CREADME.md')
    expect(resolveMarkdownLinkTarget(href)).toEqual({ kind: 'file', path: 'C:\\NexgileQA\\project\\README.md' })
  })

  it('routes a file:///C:/ link to the file', () => {
    expect(resolveMarkdownLinkTarget('file:///C:/NexgileQA/project/notes.md')).toEqual({ kind: 'file', path: 'C:/NexgileQA/project/notes.md' })
  })

  it('keeps percent-encoded web addresses as URLs', () => {
    expect(resolveMarkdownLinkTarget('https://example.com/a%5Cb.md')).toEqual({ kind: 'url', url: 'https://example.com/a%5Cb.md' })
  })
})

describe('describeFileLinkClick', () => {
  const box = (left: number, top: number, width: number, height = 18) => ({ left, top, width, height, bottom: top + height })
  // A link that wraps onto a second line: one box per line, the bounding box spans both.
  const firstLine = box(300, 100, 200)
  const secondLine = box(16, 118, 140)
  const link = (lines: ReturnType<typeof box>[]) => ({
    getClientRects: () => lines,
    getBoundingClientRect: () => box(16, 100, 484, 36),
  }) as unknown as FileLinkClickEvent['currentTarget']

  it('anchors on the line that was clicked', () => {
    const click = describeFileLinkClick({ currentTarget: link([firstLine, secondLine]), detail: 1, clientY: 125, altKey: false })
    expect(click).toEqual({ anchor: { x: 16, y: 118, width: 140, height: 18 }, altKey: false })
  })

  it('anchors a keyboard activation (no pointer position) on the first line', () => {
    const click = describeFileLinkClick({ currentTarget: link([firstLine, secondLine]), detail: 0, clientY: 0, altKey: false })
    expect(click.anchor).toEqual({ x: 300, y: 100, width: 200, height: 18 })
  })

  it('falls back to the bounding box when the link has no line boxes', () => {
    const click = describeFileLinkClick({ currentTarget: link([]), detail: 1, clientY: 110, altKey: true })
    expect(click).toEqual({ anchor: { x: 16, y: 100, width: 484, height: 36 }, altKey: true })
  })
})

describe('a link to the words of a document', () => {
  it('opens the document and hands on its words, however the address is written', () => {
    const quote = 'ends on 30 September 2027'
    expect(resolveMarkdownLinkTarget(`contracts/Brightpack.pdf#quote=${quote}`)).toEqual({ kind: 'file', path: 'contracts/Brightpack.pdf', quote })
    expect(resolveMarkdownLinkTarget(`/data/My%20files/Brightpack.pdf#page=9&quote=${encodeURIComponent(quote)}`)).toEqual({ kind: 'file', path: '/data/My files/Brightpack.pdf', page: 9, quote })
    expect(resolveMarkdownLinkTarget(`C:%5Cdocs%5CLease.docx#quote=${encodeURIComponent(quote)}`)).toEqual({ kind: 'file', path: 'C:\\docs\\Lease.docx', quote })
    expect(resolveMarkdownLinkTarget(`file:///data/a%20b.pdf#quote=${encodeURIComponent(quote)}`)).toEqual({ kind: 'file', path: '/data/a b.pdf', quote })
  })

  it('leaves a web address as it is', () => {
    const url = 'https://example.test/contract.pdf#quote=ends%20on'
    expect(resolveMarkdownLinkTarget(url)).toEqual({ kind: 'url', url })
  })

  it('shows which document it is, and keeps parentheses and percent signs of the quote', () => {
    const clicks: unknown[] = []
    const html = renderToStaticMarkup(React.createElement(Markdown, { mode: 'minimal', onFileClick: (path: string) => { clicks.push(path) } }, 'It ends [then](</w/The lease (signed).pdf#quote=ends on 30 June (2027), 5 % later>).'))
    expect(html).toContain('title="The lease (signed).pdf"')
    expect(html).toContain('data-passage=""')
    const href = /href="([^"]+)"/.exec(html)![1]!.replaceAll('&amp;', '&')
    expect(resolveMarkdownLinkTarget(href)).toEqual({ kind: 'file', path: '/w/The lease (signed).pdf', quote: 'ends on 30 June (2027), 5 % later' })
  })
})

it('opens a file whose name has the letters of any language, from a sentence that names it', () => {
  const opens = (text: string) => {
    const html = renderToStaticMarkup(React.createElement(Markdown, { mode: 'minimal', onFileClick: () => {} }, text))
    return [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => resolveMarkdownLinkTarget(href!))
  }
  expect(opens('site/商品案内.html listet alles, siehe docs/übersicht.md:12.')).toEqual([{ kind: 'file', path: 'site/商品案内.html' }, { kind: 'file', path: 'docs/übersicht.md', line: 12 }])
  expect(opens('الملف تقرير.docx، ثم site/index.html.')).toEqual([{ kind: 'file', path: 'تقرير.docx' }, { kind: 'file', path: 'site/index.html' }])
})
