/** SHW-6, CLI-4: where Open in VS Code and Open this file in are offered, in the browser and on the person's own computer, and what they open. The browser tests are `web-editor.e2e.ts` and `ssh-into-a-workspace.e2e.ts` in `apps/web/e2e`. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { installAppHost, resetAppHostForTests, type HostComputerEditor, type HostEditorPlace, type HostWebEditor } from '../../../host'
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
const onComputer: Array<HostEditorPlace | undefined> = []
const ownEditor = (isOffered = true): HostComputerEditor => ({ useIsOffered: () => isOffered, open: (place) => { onComputer.push(place) } })

/** What a menu's item draws, and how to press it. */
const Item = ({ children, onClick, ...rest }: React.ComponentProps<'button'>) => { press = onClick as () => void; return <button type="button" {...rest}>{children}</button> }
let press: () => void = () => undefined

function draw(element: React.ReactElement, host: HostWebEditor | undefined, computer?: HostComputerEditor): string {
  resetAppHostForTests()
  const made = createTestHost({ logger: quiet })
  g.window = { electronAPI: made.api }
  installAppHost({ ...made, ...(host && { webEditor: host }), ...(computer && { computerEditor: computer }) })
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>)
}
beforeEach(() => { opened.length = 0; onComputer.length = 0 })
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

describe("on the person's own computer", () => {
  const place = { file: '/workspace/shop/src/total.ts', line: 42 }
  test('is a second line in the menu, and the only one where the editor in the browser is not offered', () => {
    const item = <OpenInVsCodeItem item={Item} place={place} />
    const both = draw(item, editor(), ownEditor())
    expect(both.indexOf('data-testid="open-in-vscode"')).toBeGreaterThan(-1)
    expect(both.indexOf('data-testid="open-on-computer"')).toBeGreaterThan(both.indexOf('data-testid="open-in-vscode"'))
    press()
    expect([opened, onComputer]).toEqual([[], [place]])
    for (const other of [undefined, editor(false)]) expect(draw(item, other, ownEditor()).match(/<button/g)).toHaveLength(1)
  })
  test('is not there where it is not offered, and where there is nothing to open', () => {
    expect(draw(<OpenInVsCodeItem item={Item} place={place} />, editor(), ownEditor(false))).not.toContain('open-on-computer')
    expect(draw(<OpenInVsCodeItem item={Item} place={null} />, editor(), ownEditor())).toBe('')
  })
})

describe('Open this file in, below a file', () => {
  test('names the editor, and only where it is offered', () => {
    const row = <OpenThisFileIn place={() => Promise.resolve({ file: '/workspace/a.ts' })} />
    const markup = draw(row, editor())
    expect(markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('Open this file in VS Code in the browser')
    expect(draw(row, editor(false))).toBe('')
    expect(draw(row, undefined)).toBe('')
    const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    expect(words(draw(row, editor(), ownEditor()))).toBe('Open this file in VS Code in the browser VS Code on your computer')
    expect(words(draw(row, editor(false), ownEditor()))).toBe('Open this file in VS Code on your computer')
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
