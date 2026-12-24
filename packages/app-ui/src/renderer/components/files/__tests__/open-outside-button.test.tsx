/**
 * A file the app does not show itself (an Office file, a binary or too large file in the editor) has one way out. In a
 * browser the file is on the cloud runner and that way is a download, so the button must not promise a "system app".
 * No i18n instance is loaded here, so `t` answers with the key, which is what these tests read.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'
import { OpenOutsideButton } from '../OpenOutsideButton'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
const originalConsoleWarn = console.warn

function renderOn(localFolders: boolean, opens?: 'system' | 'browser'): string {
  const host = createTestHost({ logger: quiet })
  g.window = { electronAPI: host.api }
  installAppHost({ ...host, capabilities: { ...host.capabilities, localFolders } })
  // The i18n instance no test loads: kept out of the output
  console.warn = () => {}
  return renderToStaticMarkup(<OpenOutsideButton filePath="/data/workspace/team/book.xlsx" onOpenExternal={() => {}} opens={opens} />)
}

beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('the way out for a file the app does not show', () => {
  test('in a browser, where the file is not on this computer, it is a download', () => {
    const html = renderOn(false)
    expect(html).toContain('web.files.download')
    expect(html).not.toContain('deliverables.openInSystemApp')
  })

  test("on the desktop it opens in the system's app", () => {
    const html = renderOn(true)
    expect(html).toContain('deliverables.openInSystemApp')
    expect(html).not.toContain('web.files.download')
  })

  test('a page: the default browser on the desktop, a download in the web app, which cannot open it in a tab', () => {
    expect(renderOn(true, 'browser')).toContain('deliverables.openInBrowser')
    resetAppHostForTests()
    const web = renderOn(false, 'browser')
    expect(web).toContain('web.files.download')
    expect(web).not.toContain('deliverables.openInBrowser')
  })
})
