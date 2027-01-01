/** SHW-6: what the panel of the editor says, without a browser. The way through it is in apps/web/e2e/web-editor.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { WebEditorStatus } from '@nexgile/platform-client'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { type EditorState, type EditorStore } from '../editor-store'
import EditorPane from '../EditorPane'
import { problemKey } from '../editor-words'
import { APP_LEAST, PANE_LEAST, paneWidth } from '../pane-width'
import messages from '../../../../../../packages/shared/src/i18n/locales/en.json'

const en = (key: string): string | undefined => (messages as Record<string, string>)[key]

const status = (over: Partial<WebEditorStatus> = {}): WebEditorStatus => ({
  phase: 'ready', percent: null, problem: null, detail: null, startedAt: '2026-12-31T08:00:00.000Z', readyMs: 6_200, memoryMb: 410, workspaceMemoryMb: 4_096, fetchMb: null, windows: 1, folder: '/workspace/shop', store: 'ok', storeHost: 'open-vsx.org', extensions: [], settings: 'kept', ...over,
})
const extension = (name: string, isMissing = false) => ({ id: `made.${name.toLowerCase().replace(/\W/g, '')}`, name, version: '1.0.0', isMissing })

function show(state: Partial<EditorState>, { networkPath = null as string | null, layout = 'beside' as 'beside' | 'wide' | 'narrow' } = {}) {
  const whole: EditorState = { isOpen: true, isAside: false, face: 'waits', status: null, frame: null, isOver: false, problem: null, tookMs: 6_200, focus: { to: 'panel', turn: 0 }, ...state }
  const store = { snapshot: () => whole, subscribe: () => () => undefined } as unknown as EditorStore
  return render(<EditorPane store={store} networkPath={networkPath} layout={layout} room={1_440} width={640} onResize={() => undefined} onWide={() => undefined} />)
}

describe('the panel of the editor', () => {
  test('open: how fast and how much memory, what came along, the store, and the names of the extensions', () => {
    const markup = show({ face: 'shows', frame: { id: 1, url: 'https://calm-fox-11.previews.test/x', origin: 'https://calm-fox-11.previews.test' }, status: status({ extensions: ['Go', 'Prettier', 'GitLens', 'Tailwind'].map((name) => extension(name)) }) })
    const text = textOf(markup)
    for (const words of ['VS Code in the browser', 'Ready in 6 s · 410 MB', 'Your settings and 4 extensions came along. Store: Open VSX.', 'Go, Prettier, GitLens, Tailwind']) expect(text).toContain(words)
    expect(markup).toContain('src="https://calm-fox-11.previews.test/x"')
    // it is a page of its own, that reaches nothing of this one, and it may copy and paste
    expect(markup).toMatch(/sandbox="(?!.*allow-top-navigation)[^"]*allow-same-origin/)
    expect(markup).toContain('allow="clipboard-read; clipboard-write; fullscreen"')
  })

  test('its editor stopped, and what was typed last may be only there: the page stays, with one sentence and a way on', () => {
    const over = { face: 'shows' as const, frame: { id: 1, url: 'https://calm-fox-11.previews.test/x', origin: 'https://calm-fox-11.previews.test' }, status: status({ phase: 'off' }) }
    const markup = show({ ...over, isOver: true })
    expect(markup).toContain('src="https://calm-fox-11.previews.test/x"')
    expect(markup).toMatch(/role="alert"[^>]*data-editor-over/)
    for (const key of ['cloud.webEditor.over.text', 'cloud.webEditor.over.again']) expect(textOf(markup)).toContain(en(key)!)
    expect(textOf(markup)).not.toContain('came along')
    expect(show(over)).not.toContain('data-editor-over')
  })

  test('one extension, none, and those that are not there', () => {
    expect(textOf(show({ face: 'shows', status: status({ extensions: [extension('Go')] }) }))).toContain('Your settings and 1 extension came along.')
    expect(textOf(show({ face: 'shows', status: status() }))).toContain('Your settings came along.')
    const text = textOf(show({ face: 'shows', status: status({ extensions: [extension('Go'), extension('Gone <b>', true)] }) }))
    expect(text).toContain('Not installed here: Gone <b>.')
    expect(text).toContain('Your settings and 1 extension came along.')
  })

  test('the store: not on the list of the workspace, with the way there for who may change it, and away', () => {
    const closed = { face: 'shows' as const, status: status({ store: 'not_allowed' }) }
    expect(textOf(show(closed))).toContain('The network list of this workspace does not have the store of the extensions, open-vsx.org.')
    expect(show(closed)).not.toContain('href=')
    expect(show(closed, { networkPath: '/o/acme/settings/network' })).toContain('href="/o/acme/settings/network"')
    expect(textOf(show({ face: 'shows', status: status({ store: 'away' }) }))).toContain('Open VSX, the store of the extensions, does not answer. What is installed works.')
    expect(textOf(show({ face: 'shows', status: status({ storeHost: 'mirror.acme.test' }) }))).toContain('Store: mirror.acme.test.')
    expect(textOf(show({ face: 'shows', status: status({ settings: 'too_large' }) }))).toContain('Your settings are too large to be kept')
  })

  test('before the start on a small workspace: what it needs', () => {
    const text = textOf(show({ face: 'asks', status: status({ phase: 'off', workspaceMemoryMb: 2_048, fetchMb: 211 }) }))
    for (const words of ['VS Code needs about 450 MB of memory', 'This workspace has 2 GB', '211 MB', 'Start VS Code', 'Not now']) expect(text).toContain(words)
  })

  test('the start: how far, and how the keyboard comes back', () => {
    const markup = show({ face: 'waits', status: status({ phase: 'fetching', percent: 45 }) })
    expect(markup).toContain('aria-valuenow="45"')
    expect(textOf(markup)).toContain('45 %')
    expect(textOf(show({ face: 'waits', status: status({ phase: 'starting' }) }))).toContain('Alt+Shift+F6')
  })

  test('every reason has a sentence, and an unknown one does too', () => {
    for (const problem of ['memory', 'disk', 'processor', 'not_reached', 'damaged', 'ended', 'not_started', 'busy', 'switched_off', 'forbidden', 'workspace_not_running', 'workspace_outdated', 'previews_not_configured', 'something_new']) {
      const text = textOf(show({ face: 'failed', problem }))
      expect(text).toContain(en(problemKey(problem))!)
      expect(text).toContain('Try again')
    }
    expect(textOf(show({ face: 'failed', problem: 'not_started', status: status({ phase: 'failed', detail: 'no such library' }) }))).toContain('no such library')
  })

  test('where there is room for one of the two, there is a way back to the app, and nothing to make wider', () => {
    const narrow = show({ face: 'shows', status: status() }, { layout: 'narrow' })
    expect(narrow).toContain('aria-label="Back to the app. VS Code stays open"')
    expect(narrow).not.toContain('role="separator"')
    expect(narrow).not.toContain('aria-label="Fill the page"')
    expect(show({ face: 'shows', status: status() })).toContain('aria-label="Fill the page"')
  })
})

describe('its width', () => {
  test('half of the page, and the app keeps its columns where both have room', () => {
    expect(paneWidth(1_920, null)).toBe(960)
    expect(paneWidth(1_440, null)).toBe(640)
    expect(paneWidth(1_280, null)).toBe(480)
    expect(paneWidth(1_000, null)).toBe(560)
  })
  test('a wish counts between the two ends', () => {
    expect(paneWidth(1_440, 700)).toBe(700)
    expect(paneWidth(1_440, 5_000)).toBe(1_440 - APP_LEAST)
    expect(paneWidth(1_440, 10)).toBe(PANE_LEAST)
  })
})
