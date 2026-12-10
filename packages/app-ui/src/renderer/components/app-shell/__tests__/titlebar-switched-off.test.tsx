/**
 * WEB-08: OPS-16's kill switches on the top bar's toggles. While the terminal (`cloud.terminal`) or the workspace's
 * browser (`cloud.browser_tool`) is turned off, its toggle cannot open the panel: it stays in place, marked
 * `aria-disabled` with `web.flags.disabled` as its description (not `disabled`, so it keeps its tooltip), and still
 * closes a panel that is open (the panel says it is turned off). On, and on the desktop, nothing changes.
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

/** The opening tag of the toggle labelled `label` (keys, as no language is loaded) */
function toggle(html: string, label: string): string {
  return new RegExp(`<button[^>]*aria-label="${label.replace('.', '\\.')}"[^>]*>`).exec(html)?.[0] ?? ''
}

describe('the top bar\'s terminal and browser toggles with OPS-16\'s switches', () => {
  test('on (and on the desktop): both toggles work as before', () => {
    const html = render()
    for (const label of ['terminal.togglePane', 'browser.togglePane']) {
      expect(toggle(html, label)).not.toBe('')
      expect(toggle(html, label)).not.toContain('aria-disabled')
    }
  })

  test('switched off and closed: each toggle is aria-disabled and says the feature is turned off for now', () => {
    const html = render({ terminalSwitchedOff: true, browserSwitchedOff: true })
    for (const label of ['terminal.togglePane', 'browser.togglePane']) {
      const tag = toggle(html, label)
      expect(tag).toContain('aria-disabled="true"')
      expect(tag).toContain('aria-description="web.flags.disabled"')
      expect(tag).not.toMatch(/\sdisabled=""/)
    }
  })

  test('switched off while open: the toggle still closes the panel', () => {
    const html = render({ terminalSwitchedOff: true, browserSwitchedOff: true, terminalOpen: true, browserOpen: true })
    for (const label of ['terminal.togglePane', 'browser.togglePane']) {
      expect(toggle(html, label)).not.toContain('aria-disabled')
      expect(toggle(html, label)).toContain('aria-pressed="true"')
    }
  })
})
