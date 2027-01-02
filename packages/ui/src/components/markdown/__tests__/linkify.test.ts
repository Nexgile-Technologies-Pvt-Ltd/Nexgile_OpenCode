/**
 * Tests for linkify.ts — URL/file-path detection and markdown link preprocessing.
 *
 * Focuses on the bug where preprocessLinks() would detect bare domains inside
 * the text portion of existing markdown links (e.g. [help.figma.com - Title](url))
 * and double-wrap them, producing broken nested markdown.
 */

import { describe, it, expect } from 'bun:test'
import { preprocessLinks, detectLinks, isPlaceholderUrl, isFilePathTarget } from '../linkify'

// ============================================================================
// preprocessLinks — existing markdown links should NOT be corrupted
// ============================================================================

describe('preprocessLinks', () => {
  describe('preserves existing markdown links', () => {
    it('does not wrap a domain inside markdown link text', () => {
      const input = '- [help.figma.com - Pan and zoom in FigJam](https://help.figma.com/hc/en-us/articles/123)'
      expect(preprocessLinks(input)).toBe(input)
    })

    it('does not wrap a full URL used as link text', () => {
      const input = '[https://example.com](https://example.com)'
      expect(preprocessLinks(input)).toBe(input)
    })

    it('does not wrap the href URL of a markdown link', () => {
      const input = '[Click here](https://example.com/page)'
      expect(preprocessLinks(input)).toBe(input)
    })

    it('preserves multiple markdown links in the same text', () => {
      const input = 'See [docs.github.com - Actions](https://docs.github.com/actions) and [api.stripe.com - Charges](https://api.stripe.com/charges)'
      expect(preprocessLinks(input)).toBe(input)
    })

    it('preserves markdown reference links', () => {
      const input = 'Check [example.com docs][ref1] for details'
      expect(preprocessLinks(input)).toBe(input)
    })

    it('preserves link with domain and extra description in text', () => {
      const input = '- [stackoverflow.com - How to fix React hydration errors](https://stackoverflow.com/questions/123)'
      expect(preprocessLinks(input)).toBe(input)
    })
  })

  describe('still wraps bare URLs that are not already linked', () => {
    it('wraps a bare URL', () => {
      const input = 'Visit https://example.com for more info'
      expect(preprocessLinks(input)).toBe('Visit [https://example.com](https://example.com) for more info')
    })

    it('wraps a bare repo-relative file path', () => {
      const input = 'See packages/agent-resources/resources/docs/browser-tools.md for details'
      expect(preprocessLinks(input)).toBe('See [packages/agent-resources/resources/docs/browser-tools.md](packages/agent-resources/resources/docs/browser-tools.md) for details')
    })

    it('wraps a bare domain', () => {
      const input = 'Check out example.com for details'
      expect(preprocessLinks(input)).toBe('Check out [example.com](http://example.com) for details')
    })

    it('wraps bare URL but preserves adjacent markdown link', () => {
      const input = 'See https://bare.example.com and [linked.example.com - Title](https://linked.example.com/page)'
      const result = preprocessLinks(input)
      // The bare URL should be wrapped
      expect(result).toContain('[https://bare.example.com](https://bare.example.com)')
      // The existing markdown link should be untouched
      expect(result).toContain('[linked.example.com - Title](https://linked.example.com/page)')
    })
  })

  describe('strips trailing markdown formatting from URLs', () => {
    it('does not include trailing ** from bold-wrapped URL', () => {
      const input = 'PR created: **https://github.com/lukilabs/craft-growth/pull/1363**'
      const result = preprocessLinks(input)
      expect(result).toBe('PR created: **[https://github.com/lukilabs/craft-growth/pull/1363](https://github.com/lukilabs/craft-growth/pull/1363)**')
    })

    it('does not include trailing * from italic-wrapped URL', () => {
      const input = '*https://example.com/page*'
      const result = preprocessLinks(input)
      expect(result).toBe('*[https://example.com/page](https://example.com/page)*')
    })

    it('handles bold-wrapped URL with path and trailing text', () => {
      const input = 'See **https://github.com/org/repo/pull/42** for details'
      const result = preprocessLinks(input)
      expect(result).toBe('See **[https://github.com/org/repo/pull/42](https://github.com/org/repo/pull/42)** for details')
    })
  })

  describe('does not touch links inside code blocks', () => {
    it('skips URLs in fenced code blocks', () => {
      const input = '```\nhttps://example.com\n```'
      expect(preprocessLinks(input)).toBe(input)
    })

    it('skips URLs in inline code', () => {
      const input = 'Run `curl https://example.com` to test'
      expect(preprocessLinks(input)).toBe(input)
    })
  })
})

// ============================================================================
// preprocessLinks — strips placeholder/fabricated URLs
// ============================================================================

describe('preprocessLinks — placeholder URL stripping', () => {
  it('strips GitHub link with /... placeholder to plain text', () => {
    const input = '**[6610172ec](https://github.com/...) - feat: Browse cache (#6644)**'
    const result = preprocessLinks(input)
    expect(result).toContain('6610172ec')
    expect(result).not.toContain('https://github.com/...')
    expect(result).not.toContain('[6610172ec]')
  })

  it('strips any link with /... in the URL path', () => {
    const input = 'See [commit abc123](https://github.com/.../commit/abc123) for details'
    const result = preprocessLinks(input)
    expect(result).toBe('See commit abc123 for details')
  })

  it('strips link with /... at end of URL', () => {
    const input = 'Check [docs](https://docs.example.com/...)'
    const result = preprocessLinks(input)
    expect(result).toBe('Check docs')
  })

  it('preserves valid GitHub URLs that do not contain /...', () => {
    const input = '[PR #42](https://github.com/lukilabs/craft-agents/pull/42)'
    expect(preprocessLinks(input)).toBe(input)
  })

  it('preserves valid URLs with actual path segments', () => {
    const input = '[Click here](https://example.com/real/path/to/page)'
    expect(preprocessLinks(input)).toBe(input)
  })

  it('handles multiple links where some are placeholders', () => {
    const input = 'See [real link](https://github.com/org/repo/issues/1) and [fake link](https://github.com/...)'
    const result = preprocessLinks(input)
    expect(result).toContain('[real link](https://github.com/org/repo/issues/1)')
    expect(result).toContain('and fake link')
    expect(result).not.toContain('[fake link]')
  })

  it('does not strip placeholder links inside fenced code blocks', () => {
    const input = '```\n[commit](https://github.com/...)\n```'
    expect(preprocessLinks(input)).toBe(input)
  })

  it('does not strip placeholder links inside inline code', () => {
    const input = 'Example: `[commit](https://github.com/...)`'
    expect(preprocessLinks(input)).toBe(input)
  })

  it('preserves empty link text with placeholder URL as-is', () => {
    const input = '[](https://github.com/...)'
    expect(preprocessLinks(input)).toBe(input)
  })
})

// ============================================================================
// isPlaceholderUrl — unit tests for placeholder detection
// ============================================================================

describe('isPlaceholderUrl', () => {
  it('detects https://github.com/... as placeholder', () => {
    expect(isPlaceholderUrl('https://github.com/...')).toBe(true)
  })

  it('detects URL with /... in middle of path', () => {
    expect(isPlaceholderUrl('https://github.com/.../commit/abc')).toBe(true)
  })

  it('does not flag valid GitHub URLs', () => {
    expect(isPlaceholderUrl('https://github.com/org/repo')).toBe(false)
    expect(isPlaceholderUrl('https://github.com/org/repo/pull/42')).toBe(false)
    expect(isPlaceholderUrl('https://github.com/org/repo/commit/abc123')).toBe(false)
  })

  it('does not flag URLs with triple dots in query params', () => {
    expect(isPlaceholderUrl('https://example.com/search?q=test...more')).toBe(false)
  })

  it('does not flag compare URLs with two dots', () => {
    expect(isPlaceholderUrl('https://github.com/org/repo/compare/main..feature')).toBe(false)
  })

  it('does not flag three-dot GitHub compare URLs', () => {
    expect(isPlaceholderUrl('https://github.com/org/repo/compare/main...feature')).toBe(false)
    expect(isPlaceholderUrl('https://github.com/org/repo/compare/v1.0.0...v2.0.0')).toBe(false)
  })
})

// ============================================================================
// detectLinks — basic detection sanity checks
// ============================================================================

describe('detectLinks', () => {
  it('detects a bare URL', () => {
    const links = detectLinks('Visit https://example.com today')
    expect(links).toHaveLength(1)
    expect(links[0]).toBeDefined()
    expect(links[0]!.url).toBe('https://example.com')
    expect(links[0]!.type).toBe('url')
  })

  it('detects a bare domain', () => {
    const links = detectLinks('Check example.com')
    expect(links).toHaveLength(1)
    expect(links[0]).toBeDefined()
    expect(links[0]!.type).toBe('url')
  })

  // "Kestrel is built into ASP.NET Core" linked to the web site asp.net (#1112)
  it('leaves a name with a capital ending alone: .NET product names and names of code', () => {
    for (const name of ['ASP.NET', 'VB.NET', 'ADO.NET', 'Microsoft.AspNetCore.App', 'Order.Id', 'eShop.Web', 'Console.In', 'Basket.API']) {
      expect(detectLinks(`It runs on ${name} here, or (${name}).`)).toEqual([])
    }
    expect(preprocessLinks('Kestrel is built into ASP.NET Core.')).toBe('Kestrel is built into ASP.NET Core.')
    // Still addresses: small letters at the end, a scheme, www, or a path
    expect(detectLinks('see Example.com, https://ASP.NET, www.ASP.NET and ASP.NET/learn').map(link => link.text)).toEqual(['Example.com', 'https://ASP.NET', 'www.ASP.NET', 'ASP.NET/learn'])
  })

  it('strips trailing ** from bold-wrapped URL', () => {
    const links = detectLinks('**https://github.com/org/repo/pull/42**')
    expect(links).toHaveLength(1)
    expect(links[0]!.url).toBe('https://github.com/org/repo/pull/42')
    expect(links[0]!.text).toBe('https://github.com/org/repo/pull/42')
  })

  it('detects file paths', () => {
    const links = detectLinks('See /Users/foo/bar.ts for details')
    expect(links).toHaveLength(1)
    expect(links[0]).toBeDefined()
    expect(links[0]!.type).toBe('file')
    expect(links[0]!.url).toBe('/Users/foo/bar.ts')
  })

  it('detects bare repo-relative file paths', () => {
    const links = detectLinks('Open packages/agent-resources/resources/docs/browser-tools.md')
    expect(links).toHaveLength(1)
    expect(links[0]).toBeDefined()
    expect(links[0]!.type).toBe('file')
    expect(links[0]!.url).toBe('packages/agent-resources/resources/docs/browser-tools.md')
  })

  it('detects parent-relative file paths', () => {
    const links = detectLinks('See ../README.md for setup steps')
    expect(links).toHaveLength(1)
    expect(links[0]).toBeDefined()
    expect(links[0]!.type).toBe('file')
    expect(links[0]!.url).toBe('../README.md')
  })
})

describe('isFilePathTarget', () => {
  it('accepts absolute unix image paths', () => {
    expect(isFilePathTarget('/Users/balintorosz/.nexgile/sessions/abc/image.jpg')).toBe(true)
  })

  it('accepts parent-relative image paths', () => {
    expect(isFilePathTarget('../downloads/assets/screenshot.png')).toBe(true)
  })

  it('accepts repo-relative markdown paths', () => {
    expect(isFilePathTarget('packages/agent-resources/resources/docs/browser-tools.md')).toBe(true)
  })

  it('accepts Windows absolute paths (backslashes, forward slashes, spaces, UNC)', () => {
    expect(isFilePathTarget('C:\\Users\\me\\AppData\\Local\\Temp\\project\\spec.md')).toBe(true)
    expect(isFilePathTarget('C:/Users/me/project/spec.md')).toBe(true)
    expect(isFilePathTarget('D:\\Work Files\\John Smith\\notes.md')).toBe(true)
    expect(isFilePathTarget('\\\\server\\share\\docs\\plan.md')).toBe(true)
  })

  it('accepts explicit Windows folder links', () => {
    expect(isFilePathTarget('C:\\Users\\me\\project')).toBe(true)
    expect(isFilePathTarget('\\\\server\\share\\project')).toBe(true)
  })

  it('rejects invalid or drive-relative Windows paths', () => {
    expect(isFilePathTarget('C:\\Users\\me\\what?.md')).toBe(false)
    expect(isFilePathTarget('c:spec.md')).toBe(false)
  })

  it('rejects web URLs', () => {
    expect(isFilePathTarget('https://example.com/image.jpg')).toBe(false)
  })

  it('rejects file URLs because they are resolved by link-target.ts', () => {
    expect(isFilePathTarget('file:///Users/tester/report.xlsx')).toBe(false)
  })

  it('rejects non-file strings', () => {
    expect(isFilePathTarget('not a link at all')).toBe(false)
  })
})

describe('Windows file links in chat replies (QA run F12)', () => {
  it('links bare drive paths with either separator', () => {
    expect(preprocessLinks('Open C:/NexgileQA/project/server.js now')).toBe('Open [C:/NexgileQA/project/server.js](C:/NexgileQA/project/server.js) now')
    expect(preprocessLinks('Open C:\\NexgileQA\\project\\README.md.')).toBe('Open [C:\\NexgileQA\\project\\README.md](C:\\NexgileQA\\project\\README.md).')
  })

  it('links a drive path with a short (8.3) name in it', () => {
    expect(preprocessLinks('See C:/Users/ADMINI~1/AppData/Local/Temp/run/server.js now'))
      .toBe('See [C:/Users/ADMINI~1/AppData/Local/Temp/run/server.js](C:/Users/ADMINI~1/AppData/Local/Temp/run/server.js) now')
  })

  it('treats a bare file name as a file, not a country domain', () => {
    expect(preprocessLinks('Read spec.md first')).toBe('Read [spec.md](spec.md) first')
    expect(preprocessLinks('Run deploy.sh now')).toBe('Run [deploy.sh](deploy.sh) now')
    // Real web addresses are unchanged
    expect(preprocessLinks('Visit example.com')).toBe('Visit [example.com](http://example.com)')
    expect(preprocessLinks('Visit www.site.md')).toBe('Visit [www.site.md](http://www.site.md)')
  })
})

describe('a path with a line', () => {
  it('links the line with the path, in running text and at the end of a sentence', () => {
    expect(preprocessLinks('See crates/api_models/src/refunds.rs:49.')).toBe('See [crates/api_models/src/refunds.rs:49](crates/api_models/src/refunds.rs:49).')
    expect(preprocessLinks('(src/main.ts:49-61)')).toBe('([src/main.ts:49-61](src/main.ts:49-61))')
    expect(preprocessLinks('error in ./src/main.ts:49:7: unexpected token')).toBe('error in [./src/main.ts:49:7](./src/main.ts:49:7): unexpected token')
  })

  it('never makes a web address of a file name with a line (.rs and .md are country domains)', () => {
    expect(preprocessLinks('Look at refunds.rs:49 first')).toBe('Look at [refunds.rs:49](refunds.rs:49) first')
    expect(isFilePathTarget('refunds.rs:49')).toBe(true)
    expect(isFilePathTarget('example.test:3000')).toBe(false)
  })
})

describe('an address or a file in a Chinese sentence, which has no spaces around it', () => {
  it('ends before the marks of the sentence', () => {
    const pr = 'https://git.example.com/acme/shop/pull/1'
    expect(preprocessLinks(`PR 已创建：${pr}（中文标题和正文）。`)).toBe(`PR 已创建：[${pr}](${pr})（中文标题和正文）。`)
    expect(preprocessLinks(`见“${pr}”，再看 ${pr}。`)).toBe(`见“[${pr}](${pr})”，再看 [${pr}](${pr})。`)
    expect(preprocessLinks('参考 www.example.com/a；完毕')).toBe('参考 [www.example.com/a](http://www.example.com/a)；完毕')
    expect(preprocessLinks('修改（src/main/java/A.java），然后测试')).toBe('修改（[src/main/java/A.java](src/main/java/A.java)），然后测试')
  })

  it('keeps the letters of an address, whatever their script', () => {
    expect(preprocessLinks('https://zh.example.com/wiki/商城 是')).toContain('](https://zh.example.com/wiki/')
    expect(preprocessLinks('https://zh.example.com/wiki/商城 是')).toStartWith('[https://zh.example.com/wiki/商城](')
  })
})

describe('HTML in a message', () => {
  it('leaves the addresses inside tags and autolinks as they are, and links those beside them', () => {
    const pasted = '<img alt="web" src="https://example.com/x.png"><a href="/docs/guide.html">guide</a><br/>'
    expect(preprocessLinks(pasted)).toBe(pasted)
    expect(preprocessLinks('<https://example.com/a>')).toBe('<https://example.com/a>')
    expect(preprocessLinks('<b>https://example.com/a</b>')).toBe('<b>[https://example.com/a](https://example.com/a)</b>')
    expect(preprocessLinks('a < b, see https://example.com/a > c')).toBe('a < b, see [https://example.com/a](https://example.com/a) > c')
    expect(preprocessLinks('in <src/main.ts>')).toBe('in <[src/main.ts](src/main.ts)>')
  })
})

describe('names in the letters of any language', () => {
  const found = (text: string) => detectLinks(text).map(link => `${link.type} ${link.text}`)

  it.each([
    // a real model wrote this to somebody who writes German: the name was no link
    ['die neue Seite site/商品案内.html listet alle Produkte', ['file site/商品案内.html']],
    ['docs/übersicht.md und Größe.xlsx.', ['file docs/übersicht.md', 'file Größe.xlsx']],
    ['отчёт.xlsx и src/main.ts:12', ['file отчёт.xlsx', 'file src/main.ts:12']],
    ['الملف تقرير.docx، ثم docs/دليل.md.', ['file تقرير.docx', 'file docs/دليل.md']],
    ['파일 보고서.pdf를 엽니다', ['file 보고서.pdf']],
    ['C:\\Users\\jörg\\bericht.docx ist da', ['file C:\\Users\\jörg\\bericht.docx']],
    // no space between the words: the sentence around a name is no part of it
    ['次にsite/商品案内.htmlを開いて、prices.jsonの値段を見る', ['file site/商品案内.html', 'file prices.json']],
    ['site/商品案内.htmlを開いて次にindex.htmlを見る', ['file site/商品案内.html', 'file index.html']],
    ['src/components/のButton.tsx', ['file Button.tsx']],
    ['打开index.html，再看', ['file index.html']],
    ['「商品案内.html」と（資料/商品.csv）を作りました', ['file 商品案内.html', 'file 資料/商品.csv']],
    // nothing tells where these begin
    ['次に商品案内.htmlを開く', []],
    ['次に資料/商品.csvを開く', []],
    // .md is a country too, and a name is no address
    ['ü.md と 見て案内.md', ['file ü.md']],
    ['Node.jsを使う', []],
    ['münchen.de', ['url münchen.de']],
    ['http://例え.jp/ファイル.html', ['url http://例え.jp/ファイル.html']],
  ] as Array<[string, string[]]>)('%s', (text, names) => { expect(found(text)).toEqual(names) })

  it('takes a link to such a file for a file', () => {
    expect(['site/商品案内.html', '商品案内.md', 'docs/übersicht.md', 'https://example.test/ä.md', 'mailto:ä@example.md'].map(isFilePathTarget)).toEqual([true, true, true, false, false])
  })

  it('reads a long text without a space or a file in a moment', () => {
    const began = performance.now()
    for (const part of ['a.', 'a/', 'ſ', '商a/', '商a.', '「商.', '商~/a', 'كلمة', '商品/', '商.md']) expect(found(part.repeat(4_000) + '!').length).toBeLessThan(4_001)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})
