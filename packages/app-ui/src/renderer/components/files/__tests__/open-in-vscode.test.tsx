/** SHW-6: where Open in VS Code and Open this file in are offered, and what they open. The browser test is apps/web/e2e/web-editor.e2e.ts. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { installAppHost, resetAppHostForTests, type HostEditorPlace, type HostWebEditor } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'
import { threadEditorPlace } from '../../projects/threads/thread-editor-place'
import { OpenInVsCodeItem, OpenThisFileIn } from '../OpenInVsCode'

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
const opened: Array<HostEditorPlace | undefined> = []
const editor = (isOffered = true): HostWebEditor => ({ useIsOffered: () => isOffered, useIsBeside: () => false, open: (place) => { opened.push(place) } })

/** What a menu's item draws, and how to press it. */
const Item = ({ children, onClick, ...rest }: React.ComponentProps<'button'>) => { press = onClick as () => void; return <button type="button" {...rest}>{children}</button> }
let press: () => void = () => undefined

function draw(element: React.ReactElement, host: HostWebEditor | undefined): string {
  resetAppHostForTests()
  const made = createTestHost({ logger: quiet })
  g.window = { electronAPI: made.api }
  installAppHost({ ...made, ...(host && { webEditor: host }) })
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>)
}
beforeEach(() => { opened.length = 0 })
afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('Open in VS Code in a menu', () => {
  test('opens the file at its line', () => {
    expect(draw(<OpenInVsCodeItem item={Item} place={{ file: '/workspace/shop/src/total.ts', line: 42 }} />, editor())).toContain('Open in VS Code')
    press()
    expect(opened).toEqual([{ file: '/workspace/shop/src/total.ts', line: 42 }])
  })
  test('is not there on the desktop, where it is not offered, and where there is nothing to open', () => {
    const item = <OpenInVsCodeItem item={Item} place={{ folder: '/workspace/shop' }} />
    expect(draw(item, undefined)).toBe('')
    expect(draw(item, editor(false))).toBe('')
    expect(draw(<OpenInVsCodeItem item={Item} place={null} />, editor())).toBe('')
  })
})

describe('Open this file in, below a file', () => {
  test('names the editor, and only where it is offered', () => {
    const row = <OpenThisFileIn place={() => Promise.resolve({ file: '/workspace/a.ts' })} />
    const markup = draw(row, editor())
    expect(markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('Open this file in VS Code in the browser')
    expect(draw(row, editor(false))).toBe('')
    expect(draw(row, undefined)).toBe('')
  })
})

describe('what a thread opens', () => {
  test('its own copy of the project; the folder of its chat when it has none', () => {
    expect(threadEditorPlace({ worktree: '/workspace/.nexgile/threads/t1/shop' }, '/workspace/shop')).toEqual({ folder: '/workspace/.nexgile/threads/t1/shop' })
    expect(threadEditorPlace({}, '/workspace/shop')).toEqual({ folder: '/workspace/shop' })
    expect(threadEditorPlace({}, undefined)).toBeNull()
  })
  test('nothing when its copy is gone, or lies on a machine of its own', () => {
    expect(threadEditorPlace({ worktree: '/workspace/t', worktreeRemovedAt: '2026-12-31T08:00:00.000Z' }, '/workspace/shop')).toBeNull()
    expect(threadEditorPlace({ worktree: '/workspace/t', machine: {} as never }, '/workspace/shop')).toBeNull()
  })
})
