/**
 * #1113: the web workspace page shows a band of its own above the app (the time zone notice, View only) and says how
 * tall it is with --host-top-inset. The two screens that fill the app's box, the setup and the sign-in again, began at
 * the window's own top: their invisible drag region lay over the band, so its buttons took no click, and as tall as
 * the window below a band, their last rows could not be scrolled to.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { TooltipProvider } from '@nexgile/ui'
import { OnboardingWizard } from '../OnboardingWizard'
import { ReauthScreen } from '../ReauthScreen'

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

function render(screen: React.ReactElement): string {
  // A server render warns about useLayoutEffect and the i18n instance no test loads: kept out of the output
  console.error = () => {}
  console.warn = () => {}
  return renderToStaticMarkup(<TooltipProvider>{screen}</TooltipProvider>)
}

const noop = () => {}
const wizard = (className?: string) => (
  <OnboardingWizard
    state={{ step: 'welcome', loginStatus: 'idle', credentialStatus: 'idle', completionStatus: 'saving', apiSetupMethod: null, isExistingUser: false }}
    onContinue={noop}
    onBack={noop}
    onSelectApiSetupMethod={noop}
    onSubmitCredential={noop}
    onFinish={noop}
    className={className}
  />
)

const BELOW_THE_BAND = 'top:var(--host-top-inset, 0px)'
const AS_TALL_AS_THE_BOX = 'height:calc(100dvh - var(--host-top-inset, 0px))'
const dragRegion = (html: string) => /<div class="titlebar-drag-region [^>]*>/.exec(html)?.[0]
const root = (html: string) => /^<div [^>]*>/.exec(html)?.[0]

describe('a screen that fills the app stays below the band of its host', () => {
  test('the setup', () => {
    const html = render(wizard())
    expect(dragRegion(html)).toContain(BELOW_THE_BAND)
    expect(dragRegion(html)).not.toContain('top-0')
    expect(root(html)).toContain(AS_TALL_AS_THE_BOX)
  })

  test('the setup in a box that has its height', () => {
    expect(root(render(wizard('h-full')))).not.toContain('100dvh')
  })

  test('the sign-in again, which scrolls when it is taller', () => {
    const html = render(<ReauthScreen onLogin={async () => {}} />)
    expect(dragRegion(html)).toContain(BELOW_THE_BAND)
    expect(root(html)).toContain(AS_TALL_AS_THE_BOX)
    expect(root(html)).toContain('overflow-y-auto')
  })
})
