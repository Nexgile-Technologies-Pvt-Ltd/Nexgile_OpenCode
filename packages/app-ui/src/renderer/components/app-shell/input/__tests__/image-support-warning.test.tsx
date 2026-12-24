/**
 * The warning over the message box, "… is configured as text-only", offers "Enable image support". The organisation's
 * own connections are changed in the organisation's AI settings: a workspace's runner refuses every change of them, so
 * the button ended in an error for everybody (#1113). It is offered only where it works.
 * No i18n instance is loaded here, so `t` answers with the key, which is what these tests read.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createConsoleLogger } from '../../../../host/console'
import { createTestHost } from '../../../../host/test'
import { ImageSupportWarningBanner } from '../ImageSupportWarningBanner'
import { useMayToggleVision } from '../useModelVisionToggle'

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

function Warning({ slug, providerType }: { slug: string; providerType: 'pi_compat' | 'anthropic' }) {
  const mayToggleVision = useMayToggleVision()
  return <ImageSupportWarningBanner modelName="small" onEnable={mayToggleVision({ slug, providerType }) ? () => {} : undefined} />
}

function renderOn(providerHost: 'desktop' | 'cloud', slug: string, providerType: 'pi_compat' | 'anthropic' = 'pi_compat'): string {
  const host = createTestHost({ logger: quiet })
  g.window = { electronAPI: host.api }
  resetAppHostForTests()
  installAppHost({ ...host, capabilities: { ...host.capabilities, providerHost } })
  // The i18n instance no test loads: kept out of the output
  console.warn = () => {}
  return renderToStaticMarkup(<Warning slug={slug} providerType={providerType} />)
}

beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('"Enable image support" beside the warning about a text-only model', () => {
  test('a connection of the workspace or of the computer can be changed here', () => {
    for (const html of [renderOn('cloud', 'my-endpoint'), renderOn('desktop', 'my-endpoint'), renderOn('desktop', 'org-made-at-home')]) {
      expect(html).toContain('chat.imageWarning.title')
      expect(html).toContain('chat.imageWarning.action')
    }
  })

  test("the organisation's own connection cannot: the warning stays, without the button", () => {
    const html = renderOn('cloud', 'org-deepseek')
    expect(html).toContain('chat.imageWarning.title')
    expect(html).not.toContain('chat.imageWarning.action')
  })

  test('only a custom endpoint has the choice at all', () => {
    expect(renderOn('desktop', 'claude', 'anthropic')).not.toContain('chat.imageWarning.action')
  })
})
