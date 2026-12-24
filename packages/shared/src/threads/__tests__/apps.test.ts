/**
 * THR-14 (#155): a thread's port, the app section of its first message, the page files that ask
 * for screenshots, and the recordings its own reruns leave.
 */

import { describe, expect, it } from 'bun:test'
import {
  nextRecordings,
  pageFiles,
  screenshotsSentBackMessage,
  THREAD_APP_BASE_PORT_DEFAULT,
  threadAppBasePort,
  threadAppFallbackStart,
  threadAppOwner,
  threadAppPort,
  threadAppRefusal,
  threadAppSection,
  accessibilityAsked,
  accessibilityCheckLine,
  pageHealthCheckLine,
  threadNumber,
} from '../apps.ts'

const threads = [
  { id: 'b', createdAt: '2026-11-11T10:01:00.000Z' },
  { id: 'a', createdAt: '2026-11-11T10:00:00.000Z' },
  { id: 'c', createdAt: '2026-11-11T10:02:00.000Z' },
]

describe("a thread's port", () => {
  it('is the Base port plus the thread number, counted from the first thread made', () => {
    expect(threadNumber('a', threads)).toBe(1)
    expect(threadNumber('b', threads)).toBe(2)
    expect(threadNumber('x', threads)).toBe(0)
    const config = { environment: { basePort: 5000 } }
    expect(threadAppPort(config, 'a', threads)).toBe(5000)
    expect(threadAppPort(config, 'b', threads)).toBe(5001)
    expect(threadAppPort(config, 'c', threads)).toBe(5002)
    // A taken port moves past all the threads' own ports.
    expect(threadAppFallbackStart(config, threads)).toBe(5003)
  })

  it('starts at 4000 when the project names no Base port', () => {
    expect(threadAppBasePort({})).toBe(THREAD_APP_BASE_PORT_DEFAULT)
    expect(threadAppBasePort({ environment: { basePort: 0 } })).toBe(4000)
    expect(threadAppPort({ environment: null }, 'b', threads)).toBe(4001)
  })

  it('runs under an owner of its own, apart from sessions and the project Run', () => {
    expect(threadAppOwner('thr_1')).toBe('thread-app-thr_1')
  })

  it('is refused without a run command, for a resolved thread, or with no folder', () => {
    const config = { environment: { runCommand: 'npm run dev' } }
    expect(threadAppRefusal({ environment: { runCommand: '  ' } }, {}, '/w')).toBe('no_run_command')
    expect(threadAppRefusal(config, { resolvedAt: '2026-11-11T10:00:00.000Z' }, '/w')).toBe('resolved')
    expect(threadAppRefusal(config, {}, 'none')).toBe('no_folder')
    expect(threadAppRefusal(config, {}, '/w')).toBeUndefined()
  })
})

describe('the first message', () => {
  it('names the port, run_app and the two screenshots of each changed page', () => {
    const text = threadAppSection({ port: 4002, command: 'npm run dev' })
    expect(text).toContain("Your app's port is 4002")
    expect(text).toContain('`npm run dev`')
    expect(text).toContain('PORT=4002')
    expect(text).toContain('`run_app`')
    expect(text).toContain('http://localhost:4002')
    expect(text).toContain('--device phone')
    expect(text).toContain('`screenshots`')
  })

  it('makes each changed page a Page health check, and an Accessibility check only when the person asked', () => {
    const plain = threadAppSection({ port: 4002, command: 'npm run dev' })
    expect(plain).toContain('"Page health of <path>"')
    expect(plain).toContain('check-accessibility')
    expect(plain).toContain('Nobody asked for accessibility, so add no "Accessibility of" row')
    const asked = threadAppSection({ port: 4002, command: 'npm run dev', accessibilityAsked: true })
    expect(asked).toContain('add a row "Accessibility of <path>"')
    expect(asked).toContain('serious or critical violation')
    expect(pageHealthCheckLine('/broken')).toBe('Page health of /broken')
    expect(accessibilityCheckLine('/a11y')).toBe('Accessibility of /a11y')
  })

  it('reads accessibility as asked only from words that name it', () => {
    expect(accessibilityAsked(['Make the form meet WCAG 2.2 level AA'])).toBe(true)
    expect(accessibilityAsked([undefined, 'All pages must work with a screen reader.'])).toBe(true)
    expect(accessibilityAsked(['It has to be keyboard accessible'])).toBe(true)
    expect(accessibilityAsked(['Add a cart page', 'Use TypeScript.'])).toBe(false)
    expect(accessibilityAsked([])).toBe(false)
  })
})

describe('screenshots', () => {
  it('are asked for after a change to a file a page shows, not a server file', () => {
    expect(pageFiles(['src/App.tsx', 'server.js', 'styles/site.css', 'README.md', 'app/cart.component.ts'])).toEqual(['src/App.tsx', 'styles/site.css', 'app/cart.component.ts'])
    expect(pageFiles(['node_modules/playwright-core/lib/index.html', 'web/node_modules/x/a.css', '.venv/lib/site-packages/y/t.html', 'web/node_modules_page.html'])).toEqual(['web/node_modules_page.html'])
    const message = screenshotsSentBackMessage(['a.html', 'b.css', 'c.tsx', 'd.vue', 'e.svelte', 'f.astro'], 4001)
    expect(message).toContain('`a.html`, `b.css`, `c.tsx`, `d.vue`, `e.svelte` and 1 more')
    expect(message).toContain('http://localhost:4001')
    expect(message).toContain('sent once')
  })
})

describe('recordings', () => {
  const columns = [
    { key: 'local/desktop', environment: 'local', device: 'desktop', browser: 'chromium' },
    { key: 'local/phone/webkit', environment: 'local', device: 'phone', browser: 'webkit' },
  ]

  it('keep the journeys that passed with a video or trace; a newer failure drops one', () => {
    const first = nextRecordings(undefined, {
      columns,
      journeys: [
        { file: 'e2e/cart.spec.ts', title: 'cart', cells: { 'local/desktop': { status: 'pass', video: '/r/cart.webm', trace: '/r/cart.zip' }, 'local/phone/webkit': { status: 'pass', trace: '/r/cart-phone.zip' } } },
        { file: 'e2e/pay.spec.ts', title: '', cells: { 'local/desktop': { status: 'not_checked' } } },
      ],
    }, '2026-11-11T10:00:00.000Z')
    expect(first.map(r => [r.journey, r.environment, r.video ?? null, r.trace])).toEqual([
      ['cart', 'local · desktop', '/r/cart.webm', '/r/cart.zip'],
      ['cart', 'local · phone · webkit', null, '/r/cart-phone.zip'],
    ])
    const second = nextRecordings(first, {
      columns,
      journeys: [{ file: 'e2e/cart.spec.ts', title: 'cart', cells: { 'local/desktop': { status: 'fail', trace: '/r2/cart.zip' }, 'local/phone/webkit': { status: 'pass', video: '/r2/p.webm' } } }],
    }, '2026-11-11T11:00:00.000Z')
    expect(second.map(r => [r.environment, r.video, r.at])).toEqual([['local · phone · webkit', '/r2/p.webm', '2026-11-11T11:00:00.000Z']])
  })
})
