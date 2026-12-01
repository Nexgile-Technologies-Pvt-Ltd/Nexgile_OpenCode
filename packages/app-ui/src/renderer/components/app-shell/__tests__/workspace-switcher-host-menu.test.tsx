/**
 * WEB-04 step 6: with a host workspace menu (`AppHost.workspaceMenu`, the web host's cloud workspaces), both workspace
 * switchers show the host's current workspace and never the local switcher; without one (the desktop app) they keep the
 * local workspaces. The open menus (items with their state, All workspaces, New workspace only with `newHref`, WEB-05's
 * Account and Sign out, no Add or Remove workspace) are drawn by Radix only once opened, so the e2e test checks them
 * on the workspace page (`apps/web/e2e/workspaces.e2e.ts`).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'
import type { HostWorkspaceMenu, WorkspaceItem } from '../../../host/types'
import { ModalProvider } from '../../../context/ModalContext'
import { CompactWorkspaceSwitcher } from '../CompactWorkspaceSwitcher'
import { WorkspaceSwitcher } from '../WorkspaceSwitcher'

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
const originalConsoleError = console.error
const originalConsoleWarn = console.warn

function install(workspaceMenu?: HostWorkspaceMenu) {
  const host = createTestHost({ logger: quiet })
  // The bottom sheet (vaul) reads the address while rendering
  // eslint-disable-next-line craft-agent/no-localstorage -- a stub of the window property, nothing is stored
  g.window = { electronAPI: host.api, localStorage: undefined, location: { href: 'http://localhost:5180/o/acme-dev/agents/w/w1', assign() {} } }
  installAppHost(workspaceMenu ? { ...host, workspaceMenu } : host)
}

function menuOf(items: WorkspaceItem[], newHref: string | null = '/o/acme-dev/agents/new'): HostWorkspaceMenu {
  return { useItems: () => ({ items, allHref: '/o/acme-dev/agents', newHref }) }
}

const ITEMS: WorkspaceItem[] = [
  { id: 'w1', name: '<img src=x onerror=alert(1)>', state: 'Running', current: true, href: '/o/acme-dev/agents/w/w1' },
  { id: 'w2', name: 'specs-demo', state: 'Stopped', current: false, href: '/o/acme-dev/agents/w/w2' },
]

const LOCAL = [{ id: 'local-1', name: 'Local folder workspace', rootPath: '/tmp/local', createdAt: 0 }]

function render(element: React.ReactElement): string {
  // A server render warns about useLayoutEffect and the i18n instance no test loads: kept out of the output
  console.error = () => {}
  console.warn = () => {}
  // The local switchers' remove dialog registers with the shell's modal registry
  return renderToStaticMarkup(<ModalProvider>{element}</ModalProvider>)
}

beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('WorkspaceSwitcher', () => {
  for (const variant of ['topbar', 'sidebar'] as const) {
    test(`${variant}: with the host's menu, the trigger names the current cloud workspace as text, never a local one`, () => {
      install(menuOf(ITEMS))
      const html = render(<WorkspaceSwitcher variant={variant} workspaces={LOCAL as never} activeWorkspaceId="local-1" onSelect={() => {}} />)
      expect(html).toContain('data-host-menu=""')
      expect(html).toContain(`data-workspace-switcher="${variant}"`)
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
      expect(html).not.toContain('<img src=x')
      expect(html).not.toContain('Local folder workspace')
    })
  }

  test('with no current workspace among the items, the trigger says All workspaces', () => {
    install(menuOf([{ ...ITEMS[1]! }]))
    const html = render(<WorkspaceSwitcher variant="topbar" workspaces={[]} activeWorkspaceId={null} onSelect={() => {}} />)
    expect(html).toContain('cloud.agents.switcher.all')
  })

  test('collapsed, the trigger is named by its label', () => {
    install(menuOf(ITEMS))
    const html = render(<WorkspaceSwitcher variant="sidebar" isCollapsed workspaces={[]} activeWorkspaceId={null} onSelect={() => {}} />)
    expect(html).toContain('aria-label="workspace.selectWorkspace"')
  })

  test('without a host menu (the desktop app), the local switcher shows the local workspace', () => {
    install()
    const html = render(<WorkspaceSwitcher variant="topbar" workspaces={LOCAL as never} activeWorkspaceId="local-1" onSelect={() => {}} />)
    expect(html).not.toContain('data-host-menu')
    expect(html).toContain('Local folder workspace')
  })
})

describe('CompactWorkspaceSwitcher', () => {
  test("with the host's menu, the trigger names the current cloud workspace as text", () => {
    install(menuOf(ITEMS))
    const html = render(<CompactWorkspaceSwitcher workspaces={LOCAL as never} activeWorkspaceId="local-1" onSelect={() => {}} />)
    expect(html).toContain('data-host-menu=""')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('Local folder workspace')
  })

  test('the trigger is named by its visible text after a hidden "Select Workspace", with no aria-label over it (WEB-05, axe)', () => {
    install(menuOf(ITEMS))
    const html = render(<CompactWorkspaceSwitcher workspaces={LOCAL as never} activeWorkspaceId="local-1" onSelect={() => {}} />)
    const trigger = /<button[^>]*data-host-menu=""[^>]*>/.exec(html)?.[0] ?? ''
    expect(trigger).not.toBe('')
    expect(trigger).not.toContain('aria-label')
    expect(html).toContain('<span class="sr-only">workspace.selectWorkspace: </span>')
  })

  test('without a host menu, the local workspace', () => {
    install()
    const html = render(<CompactWorkspaceSwitcher workspaces={LOCAL as never} activeWorkspaceId="local-1" onSelect={() => {}} />)
    expect(html).not.toContain('data-host-menu')
    expect(html).toContain('Local folder workspace')
  })
})
