/**
 * SHW-2: where a thread's app can be shared and where its address is read: on the thread's card, on its newest report, and in the workstream's settings. The
 * host brings what draws Share; the desktop has none, and shows what it showed before.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { installAppHost, resetAppHostForTests, usePreviewsOffered } from '../../../../host'
import { createConsoleLogger } from '../../../../host/console'
import { createTestHost } from '../../../../host/test'
import type { HostPreviews, HostPreviewsProps } from '../../../../host/types'
import { ReportPreviewLine, ThreadAppLine, ThreadAppsContext } from '../ThreadApp'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window

const asked: HostPreviewsProps[] = []
const previews = (isOffered = true): HostPreviews => ({ useIsOffered: () => isOffered, Share: (props) => { asked.push(props); return <button data-share="">Share</button> } })
function draw(element: React.ReactElement, host: HostPreviews | undefined): string {
  asked.length = 0
  resetAppHostForTests()
  const test = createTestHost({ logger: quiet })
  g.window = { electronAPI: test.api }
  installAppHost({ ...test, ...(host && { previews: host }) })
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>)
}
beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

const soon = new Date(Date.now() + 86_400_000).toISOString()
const thread = (over: Partial<ThreadRecord> = {}) => ({ id: 'thr_1', title: 'Voucher', sessionId: 'chat-1', createdAt: '2026-12-31T08:00:00.000Z', startedAt: '2026-12-31T08:00:00.000Z', ...over }) as unknown as ThreadRecord
const card = (record: ThreadRecord, isRunning: boolean) => (
  <ThreadAppsContext.Provider value={{ available: true, apps: new Map(isRunning ? [[record.id, { threadId: record.id, running: true, port: 5174, output: '', exitCode: null } as never]] : []), reload: () => {}, workspaceId: 'w1', projectSlug: 'p' }}>
    <ThreadAppLine thread={record} />
  </ThreadAppsContext.Provider>
)

describe('the card of a thread', () => {
  test('its running app can be shared, by its port and its chat', () => {
    expect(draw(card(thread(), true), previews())).toContain('data-share=""')
    expect(asked).toEqual([{ port: 5174, sessionId: 'chat-1', isThread: true, look: 'words' }])
  })
  test('one that does not run only when it has an address: opening that starts it again', () => {
    expect(draw(card(thread(), false), previews())).not.toContain('data-share')
    expect(draw(card(thread({ preview: { url: 'https://brave-otter-41.previews.test/', until: soon } }), false), previews())).toContain('data-share=""')
    expect(asked).toEqual([{ port: null, sessionId: 'chat-1', isThread: true, look: 'words' }])
  })
  test('the desktop has no Share', () => {
    const markup = draw(card(thread(), true), undefined)
    expect(markup).toContain('thread-app-stop')
    expect(markup).not.toContain('data-share')
  })
})

describe('its newest report', () => {
  const line = (preview: ThreadRecord['preview']) => draw(<ReportPreviewLine thread={thread({ preview })} />, previews())
  test('says where the app is seen, which commit it shows and until when', () => {
    const markup = line({ url: 'https://brave-otter-41.previews.test/', until: soon, commit: '0123456789abcdef0123456789abcdef01234567' })
    expect(markup).toContain('href="https://brave-otter-41.previews.test/" target="_blank"')
    expect(markup).toContain('See it running:')
    expect(markup).toContain('shows 0123456, until')
    expect(line({ url: 'https://brave-otter-41.previews.test/', until: soon })).toContain('>until ')
  })
  test('nothing about an address that ended, one that is none of ours, or none', () => {
    expect(line({ url: 'https://brave-otter-41.previews.test/', until: '2026-12-30T08:00:00.000Z' })).toBe('')
    expect(line({ url: 'javascript:alert(1)', until: soon })).toBe('')
    expect(line({ url: 'https://brave-otter-41.previews.test/', until: 'soon' })).toBe('')
    expect(line(undefined)).toBe('')
    expect(draw(<ReportPreviewLine thread={undefined} />, previews())).toBe('')
  })
})

describe('the setting of a workstream', () => {
  const Asks = () => <>{String(usePreviewsOffered())}</>
  test('is there where apps can be shared, and nowhere else', () => {
    expect([previews(), previews(false), undefined].map(host => draw(<Asks />, host))).toEqual(['true', 'false', 'false'])
  })
})
