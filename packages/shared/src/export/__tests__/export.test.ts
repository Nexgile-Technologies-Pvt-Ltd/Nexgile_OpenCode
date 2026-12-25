import { describe, expect, it } from 'bun:test'
import {
  buildPageExportHtml,
  EXPORT_CSP_NO_SCRIPTS,
  EXPORTED_PAGE_ACTION_ERROR,
  exportBaseName,
  markdownToHtmlDocument,
  renderExportMarkdown,
  sessionToHtml,
} from '../index'

const snapshot = { version: 1 as const, generatedAt: 1, kv: { revenue: 42, note: '</script><script>alert(1)</script>' }, series: {} }

describe('markdownToHtmlDocument', () => {
  it('is a complete document that blocks all network access', () => {
    const html = markdownToHtmlDocument('# Hello\n\nSome **bold** text.', { title: 'Hello <world>', footer: 'Exported' })
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain(`content="${EXPORT_CSP_NO_SCRIPTS}"`)
    expect(EXPORT_CSP_NO_SCRIPTS).toContain("default-src 'none'")
    expect(EXPORT_CSP_NO_SCRIPTS).toContain("connect-src 'none'")
    expect(EXPORT_CSP_NO_SCRIPTS).not.toContain('script-src')
    expect(html).toContain('<title>Hello &lt;world&gt;</title>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<footer>Exported</footer>')
    expect(html).not.toMatch(/<(script|link)\b/i)
  })

  it('draws bold words in a Chinese sentence, which has no space around them', () => {
    const html = markdownToHtmlDocument('# 规则\n\n**注意：**每人限一张，**“满100减10”**只用一次。', { title: '规则' })
    expect(html).toContain('<strong>注意：</strong>每人限一张，<strong>“满100减10”</strong>只用一次。')
  })

  it('shows raw HTML from chat text as text, but keeps tool-call blocks', () => {
    const html = renderExportMarkdown([
      'Look: <script>alert(1)</script> and <img src="https://tracker.example/x.png">',
      '',
      '<iframe src="https://evil.example"></iframe>',
      '',
      '<details>\n<summary>Read: package.json</summary>\n',
      'Result:',
      '',
      '</details>',
    ].join('\n'))
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/<img/i)
    expect(html).not.toMatch(/<iframe/i)
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('<details>')
    expect(html).toContain('<summary>Read: package.json</summary>')
    expect(html).toContain('</details>')
  })

  it('keeps web links and drops script and remote image URLs', () => {
    const html = renderExportMarkdown('[site](https://nexgile.com) [bad](javascript:alert(1)) ![logo](https://example.com/logo.png)')
    expect(html).toContain('<a href="https://nexgile.com" rel="noopener noreferrer">site</a>')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('https://example.com/logo.png')
    expect(html).toContain('[image: logo]')
  })
})

describe('sessionToHtml', () => {
  it('renders the chat with its title, speakers and tool calls', () => {
    const { html, baseName } = sessionToHtml({
      id: 's1',
      name: 'Fix the login bug',
      createdAt: Date.UTC(2026, 10, 9),
      model: 'deepseek-chat',
      messages: [
        { role: 'user', content: 'Why does login fail?' },
        { role: 'tool', content: '', toolName: 'Read', toolIntent: 'auth.ts', toolInput: { path: 'auth.ts' }, toolResult: 'export const x = 1' },
        { role: 'assistant', content: 'The token **expired**.' },
      ],
    }, { exportedAt: new Date(Date.UTC(2026, 10, 9, 12)) })
    expect(baseName).toBe('fix-the-login-bug')
    expect(html).toContain('<title>Fix the login bug</title>')
    expect(html).toContain('<h1>Fix the login bug</h1>')
    expect(html).toContain('<h2>You</h2>')
    expect(html).toContain('<h2>Nexgile Code</h2>')
    expect(html).toContain('<strong>expired</strong>')
    expect(html).toContain('<summary>Read: auth.ts</summary>')
    expect(html).toContain('Exported from Nexgile Code on 2026-11-09')
  })
})

describe('buildPageExportHtml', () => {
  const content = '<!doctype html><html><head><title>Sales</title></head><body><div id="out"></div><script>window.parent.postMessage({protocol:"craft-pages/v1",type:"ready"},"*")</script></body></html>'

  it('inlines the bridge stand-in and the data snapshot into the page head', () => {
    const { html, fileName } = buildPageExportHtml({ slug: 'sales', title: 'Sales Dashboard', kind: 'interactive', content, snapshot })
    expect(fileName).toBe('sales-dashboard.html')
    const headStart = html.indexOf('<head>') + '<head>'.length
    expect(html.indexOf('Content-Security-Policy')).toBeGreaterThan(headStart)
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<title>Sales</title>'))
    expect(html).toContain("script-src 'unsafe-inline'")
    expect(html).toContain('"revenue":42')
    // The snapshot can't close the script early
    expect(html).not.toContain('</script><script>alert(1)')
    expect(html).toContain('\\u003c/script\\u003e')
    expect(html).toContain(EXPORTED_PAGE_ACTION_ERROR)
  })

  it('gives static pages no scripts at all', () => {
    const { html } = buildPageExportHtml({ slug: 'notes', title: 'Notes', kind: 'static', content: '<html><body><p>Hi</p></body></html>', snapshot: null })
    expect(html).toContain(`content="${EXPORT_CSP_NO_SCRIPTS}"`)
    expect(html).not.toContain('<script>')
    expect(html).toContain('<head>')
  })

  it('wraps a fragment into a document', () => {
    const { html } = buildPageExportHtml({ slug: 'frag', title: 'Frag', kind: 'static', content: '<p>Just a fragment</p>', snapshot: null })
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain('<title>Frag</title>')
    expect(html).toContain('<p>Just a fragment</p>')
  })

  it('answers the page like the app does: init on ready, refused actions', () => {
    const { html } = buildPageExportHtml({ slug: 'sales', title: 'Sales', kind: 'live', content, snapshot })
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!
    const posted: unknown[] = []
    const listeners: Record<string, Array<(e: unknown) => void>> = {}
    const win: Record<string, unknown> = {
      postMessage: (m: unknown) => posted.push(m),
      addEventListener: (type: string, fn: (e: unknown) => void) => { (listeners[type] ??= []).push(fn) },
      open: () => null,
    }
    new Function('window', script)(win)
    const send = (data: unknown) => listeners.message!.forEach(fn => fn({ source: win, data }))
    send({ protocol: 'craft-pages/v1', type: 'ready' })
    send({ protocol: 'craft-pages/v1', type: 'action', requestId: 'r1', nonce: 'exported-copy', grantId: 'g', invocation: {} })
    send({ protocol: 'other', type: 'ready' })
    expect(posted).toHaveLength(2)
    expect(posted[0]).toMatchObject({ type: 'init', payload: { page: { slug: 'sales', kind: 'live' }, snapshot } })
    expect(posted[1]).toMatchObject({ type: 'action-result', payload: { result: { requestId: 'r1', ok: false } } })
  })
})

describe('exportBaseName', () => {
  it('makes a safe file name', () => {
    expect(exportBaseName('Q3 Plan: "Final" / v2')).toBe('q3-plan-final-v2')
    expect(exportBaseName('   ', 'chat')).toBe('chat')
    expect(exportBaseName('Café déjà vu')).toBe('cafe-deja-vu')
  })
})
