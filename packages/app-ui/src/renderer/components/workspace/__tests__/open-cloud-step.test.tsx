/**
 * HND-05 (#470): Add workspace offers "Open a cloud workspace" only when the host can add one, and the step has no
 * address or token field (the address comes from the Nexgile Cloud setting, the tokens from the main process). What
 * the step lists once its call answers is checked in the e2e test (`apps/electron/e2e/cloud-workspace.e2e.ts`).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { AddWorkspaceStep_Choice } from '../AddWorkspaceStep_Choice'
import { AddWorkspaceStep_OpenCloud } from '../AddWorkspaceStep_OpenCloud'

// As workspace-switcher-host-menu.test.tsx: the renderer of the React build another file may have loaded first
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

function render(element: React.ReactElement): string {
  // A server render warns about the i18n instance no test loads: kept out of the output
  console.error = () => {}
  console.warn = () => {}
  return renderToStaticMarkup(element)
}

afterEach(() => {
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
})

describe('Add workspace: Open a cloud workspace (HND-05)', () => {
  test('the choice is offered with a handler and left out without one', () => {
    const offered = render(<AddWorkspaceStep_Choice onCreateNew={() => {}} onOpenFolder={() => {}} onOpenCloud={() => {}} />)
    expect(offered).toContain('data-testid="add-workspace-open-cloud"')
    expect(offered).toContain('workspace.cloud.choice')
    const left = render(<AddWorkspaceStep_Choice onCreateNew={() => {}} onOpenFolder={() => {}} />)
    expect(left).not.toContain('add-workspace-open-cloud')
  })

  test('the step has no address or token field and says nothing of a remote server', () => {
    const html = render(<AddWorkspaceStep_OpenCloud onBack={() => {}} onAdd={async () => {}} isCreating={false} />)
    expect(html).toContain('workspace.cloud.title')
    expect(html).not.toContain('<input')
    // Its icons' SVG namespace is the only address in it
    expect(html.replace(/<svg[^>]*>/g, '')).not.toMatch(/password|token|remote|https?:\/\//i)
  })
})
