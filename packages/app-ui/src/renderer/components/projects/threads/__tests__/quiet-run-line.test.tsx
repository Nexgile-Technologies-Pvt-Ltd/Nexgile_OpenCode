/** LST-3: a run that found nothing new is one line in the project chat, with the words of its report on hovering. */
import { expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { QuietRunLine } from '../QuietRunLine'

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

test('names the run and that there is nothing new, and opens its thread', () => {
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}><QuietRunLine threadId="thr_a" title="Invoices · 2027-01-02" said="INV-1 was told <before>." onOpen={() => {}} /></I18nextProvider>,
  )
  expect(html.replace(/<[^>]*>/g, '').trim()).toBe('Invoices · 2027-01-02· Nothing new')
  expect(html).toContain('data-chat-kind="quiet-run"')
  expect(html).toMatch(/<button type="button"[^>]* title="INV-1 was told &lt;before&gt;\."/)
})
