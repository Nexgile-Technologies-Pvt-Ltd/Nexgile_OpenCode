/** PRQ-11: the text of a pull request on its card: other people's words, drawn without their HTML and pictures. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PrText, ShownText } from '../PrText'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const url = 'https://gitlab.com/acme/shop/-/merge_requests/12'
const text = (shown: React.ComponentProps<typeof ShownText>['shown']) => renderToStaticMarkup(<ShownText shown={shown} url={url} title="Text" />)

const before = (globalThis as { window?: unknown }).window
let offered: string[]
beforeEach(() => {
  offered = ['threads:getPrText']
  ;(globalThis as { window?: unknown }).window = { electronAPI: { isChannelAvailable: (channel: string) => offered.includes(channel) } }
})
afterAll(() => { (globalThis as { window?: unknown }).window = before })

describe('the text of a pull request', () => {
  test('is read only when a person asks for it', () => {
    let read = 0
    const html = renderToStaticMarkup(<PrText pr={{ number: 12, url }} read={async () => { read++; return { text: 'x' } }} />)
    expect(read).toBe(0)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('pr-text-body')
    expect(html).not.toContain('pr-text-template')
  })

  test('is not offered by an engine from before that cannot read it', () => {
    offered = ['threads:getPrJobLog']
    expect(renderToStaticMarkup(<PrText pr={{ number: 12, url }} read={async () => ({ text: 'x' })} />)).toBe('')
  })

  test('shows headings and boxes', () => {
    const html = text({ text: '## What and why\n\nOff once.\n\n- [x] unit\n- [ ] load test' })
    expect(html).toMatch(/<h2[^>]*>What and why<\/h2>/)
    expect(html.match(/data-state="checked"|checked=""|aria-checked="true"/g)?.length).toBe(1)
  })

  test('makes no element of its HTML, loads no picture and follows no address that is not of the web', () => {
    const html = text({ text: '<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n![seen](https://tracker.example.test/p.png)\n\n[run](javascript:alert(1))\n\n```html-preview\n{"src":"/etc/passwd"}\n```' })
    expect(html).not.toMatch(/<(?:img|script|iframe)\b/)
    expect(html).not.toContain('href="javascript:')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('title="https://tracker.example.test/p.png"')
  })

  test('says when there is none, when it goes on at the host, and when it could not be read', () => {
    expect(text({ text: '' })).toContain('pr-text-empty')
    expect(text({ text: 'x', isCut: true }).length).toBeGreaterThan(text({ text: 'x' }).length)
    expect(text({ error: 'That pull request is no longer on this card.' })).toContain('pr-text-error')
  })
})
