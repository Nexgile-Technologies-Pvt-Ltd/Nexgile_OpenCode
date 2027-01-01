import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import en from '@nexgile/shared/i18n/locales/en.json'
import type { PermissionRequest as Request } from '../../../../../../shared/types'
import { PermissionRequest } from '../PermissionRequest'

const i18n = i18next.createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })

function card(request: Partial<Request>): string {
  const full: Request = { requestId: 'r1', sessionId: 's1', toolName: 'Write', description: '', ...request }
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><PermissionRequest request={full} onResponse={() => {}} /></I18nextProvider>)
}
const times = (html: string, text: string) => html.split(text).length - 1

describe('the permission card (#1113)', () => {
  it('shows what a file edit would change, the new and the removed lines marked', () => {
    const html = card({
      command: '/work/DELAYS.md',
      description: 'Write: /work/DELAYS.md',
      change: { lines: [{ kind: 'removed', text: 'a quarter' }, { kind: 'added', text: 'everything <b>back</b>' }], added: 1, removed: 1, more: 12, replaces: 40 },
    })
    expect(html).toContain('data-change-line="removed"')
    expect(html).toContain('everything &lt;b&gt;back&lt;/b&gt;')
    expect(html).toContain('Replaces the whole file, which has 40 lines now.')
    expect(html).toContain('and 12 more lines')
    // The change can be read with the keyboard alone and has a name
    expect(html).toMatch(/role="region" aria-label="The change: 1 added, 1 removed" tabindex="0"/)
  })

  it('writes out a sign that turns the text around or that nobody sees, in all that is said yes to', () => {
    const html = card({
      toolName: 'Bash',
      command: 'rm -rf ./build \u202e# ,tset\u2066',
      description: 'Always asks (deletion\u200b) · rm -rf ./build \u202e# ,tset\u2066',
      arguments: [{ name: 'to\u202ea', value: 'x\u3164y' }],
      change: { lines: [{ kind: 'added', text: 'if (admin\u2067) { // \u202e 👩\u200d💻' }], added: 1, removed: 0 },
      allowRule: { capability: 'shell', match: 'rm *\u202e', effect: 'allow' },
    })
    expect(html).not.toMatch(/[\u200b\u202a-\u202e\u2066-\u2069\u3164]/)
    for (const text of ['rm -rf ./build \\u{202e}# ,tset\\u{2066}', 'Always asks (deletion\\u{200b})', 'to\\u{202e}a', 'x\\u{3164}y', 'if (admin\\u{2067}) { // \\u{202e} 👩\u200d💻', 'rm *\\u{202e}']) expect(html).toContain(text)
  })

  it('names a command or a file once', () => {
    expect(times(card({ toolName: 'Bash', command: 'git reset --hard', description: 'Execute: git reset --hard' }), 'git reset --hard')).toBe(1)
    expect(times(card({ command: '/work/a.md', description: 'Write: /work/a.md' }), '/work/a.md')).toBe(1)
  })

  it("names a connection's tool once, with the connection, and keeps the rule that asks", () => {
    const html = card({ toolName: 'mcp__memory__search_nodes', command: 'query: orca', description: 'Always asks (rule: ask mcp memory) · mcp__memory__search_nodes' })
    expect(html).toContain('title="mcp__memory__search_nodes">search_nodes (memory)<')
    expect(times(html, 'mcp__memory__search_nodes')).toBe(1)
    expect(html).toContain('Always asks (rule: ask mcp memory)<')
  })

  it('says the call of an API once, and what goes along with it', () => {
    const html = card({
      toolName: 'mcp__shop__api_shop', type: 'api_mutation', command: 'POST /refunds/7', description: 'API: shop POST /refunds/7',
      arguments: [{ name: 'method', value: 'POST' }, { name: 'path', value: '/refunds/7' }, { name: 'params', value: '{"amount":5}' }],
    })
    expect(html).toContain('api_shop (shop)')
    expect(times(html, '/refunds/7')).toBe(1)
    expect(html).toContain('amount')
    // A path that the command does not say stays among the values
    expect(card({ toolName: 'mcp__shop__api_shop', type: 'api_mutation', command: 'POST /refunds', description: '', arguments: [{ name: 'path', value: '/refunds/7' }] })).toContain('/refunds/7')
    // A rule that asks is said, and not the call again
    expect(card({ toolName: 'mcp__shop__api_shop', type: 'api_mutation', command: 'POST /refunds/7', description: 'Always asks (rule: ask api shop) · API: shop POST /refunds/7' })).toContain('Always asks (rule: ask api shop)<')
  })

  it('cuts a long rule inside its button, which stays in the card, and writes it out in full below', () => {
    const rule = `node scripts/release.ts ${'--exclude=packages/a-long-name '.repeat(8)}`.trim()
    const html = card({ toolName: 'Bash', command: rule, description: '', allowRule: { capability: 'shell', match: rule, effect: 'allow' } })
    const button = [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>(.*?)<\/button>/gs)].find((m) => m[2]!.includes('--exclude='))!
    expect(button[1]).toContain('max-w-full')
    expect(button[2]).toMatch(/<span class="truncate">[^<]*--exclude=/)
  })

  it('keeps what a description says beyond the command, and the command once', () => {
    const html = card({ toolName: 'Bash', command: 'npm publish', description: 'Untrusted folder · Execute: npm publish' })
    expect(html).toContain('Untrusted folder<')
    expect(times(html, 'npm publish')).toBe(1)
  })
})
