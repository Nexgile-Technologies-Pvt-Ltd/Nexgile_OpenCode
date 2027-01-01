/** EVR-4: where **Talk** stands in the title row of a chat. What it opens is the browser's: apps/web/e2e/talk-runner.e2e.ts. */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { TooltipProvider } from '@nexgile/ui'
import { installAppHost, resetAppHostForTests, type HostTalk } from '../../../../host'
import { createConsoleLogger } from '../../../../host/console'
import { createTestHost } from '../../../../host/test'
import { TalkButton } from '../TalkButton'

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
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
function draw(talk?: HostTalk): string {
  resetAppHostForTests()
  const made = createTestHost({ logger: createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} }) })
  g.window = { electronAPI: made.api }
  installAppHost({ ...made, ...(talk && { talk }) })
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><TooltipProvider><TalkButton chatId="c1" /></TooltipProvider></I18nextProvider>)
}
afterEach(() => {
  resetAppHostForTests()
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('Talk in the title row of a chat', () => {
  test('is not there where the app offers no talk, as the desktop app, nor for whoever may not talk', () => {
    expect(draw()).toBe('')
    expect(draw({ useIsOffered: () => false, open() {} })).toBe('')
  })
  test('is a button with its name for whoever may', () => {
    expect(draw({ useIsOffered: () => true, open() {} })).toMatch(/<button[^>]*aria-label="Talk"/)
  })
})
