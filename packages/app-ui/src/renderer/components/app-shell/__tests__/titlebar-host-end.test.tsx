/**
 * WEB-15 follow-up: a host's own control (the web's notification bell, `AppHost.topBarEnd`) on the desktop layout.
 * The compact top bar already holds it; on the desktop layout it sits in the title-bar controls, after the session's
 * toggles, and shows alone on a page without a session. Without one (the desktop app) the controls are as before.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { TooltipProvider } from '@nexgile/ui'
import { ActionRegistryProvider } from '../../../actions'
import { TitleBarActions } from '../TitleBar'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const originalConsoleError = console.error
const originalConsoleWarn = console.warn
afterEach(() => {
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
})

function render(props: Partial<React.ComponentProps<typeof TitleBarActions>> = {}) {
  // A server render warns about useLayoutEffect and the i18n instance no test loads: kept out of the output
  console.error = () => {}
  console.warn = () => {}
  const noop = () => {}
  return renderToStaticMarkup(
    <ActionRegistryProvider>
    <TooltipProvider>
    <TitleBarActions
      browserOpen={false}
      onToggleBrowser={noop}
      editorOpen={false}
      onToggleEditor={noop}
      sourceControlOpen={false}
      onToggleSourceControl={noop}
      terminalOpen={false}
      onToggleTerminal={noop}
      onInsetChange={noop}
      {...props}
    />
    </TooltipProvider>
    </ActionRegistryProvider>,
  )
}

const TOGGLES = ['terminal.togglePane', 'workbench.toggle', 'sourceControl.title', 'browser.togglePane']

function HostBell() {
  return <button type="button" data-host-bell="">bell</button>
}

describe('the title-bar controls with a host\'s own control', () => {
  test('without one (the desktop app): the session\'s toggles only, no slot for it', () => {
    const html = render()
    for (const label of TOGGLES) expect(html).toContain(`aria-label="${label}"`)
    expect(html).not.toContain('data-titlebar-host-end')
  })

  test('with one: it follows the toggles, at the right end, in its own slot', () => {
    const html = render({ hostEnd: HostBell })
    expect(html).toMatch(/<div[^>]*data-titlebar-host-end=""[^>]*><button type="button" data-host-bell="">bell<\/button><\/div><\/div>$/)
    for (const label of TOGGLES) expect(html.indexOf(`aria-label="${label}"`)).toBeLessThan(html.indexOf('data-titlebar-host-end'))
  })

  test('on a page without a session: the host\'s control alone', () => {
    const html = render({ hostEnd: HostBell, sessionControls: false })
    expect(html).toContain('data-host-bell')
    for (const label of TOGGLES) expect(html).not.toContain(`aria-label="${label}"`)
  })
})
