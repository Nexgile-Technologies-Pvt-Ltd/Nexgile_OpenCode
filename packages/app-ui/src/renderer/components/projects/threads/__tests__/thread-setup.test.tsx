/**
 * THR-05: a thread whose setup failed waits for the person. Its card and its pane both say so, with
 * Retry setup and Start anyway: a notification opens the pane, where the card is not to be seen.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadSetupLine } from '../ThreadSetup'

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

const markup = (setup: unknown, more: Partial<ThreadRecord> = {}) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}>
    <ThreadSetupLine thread={{ id: 'thr_1', setup, ...more } as ThreadRecord} onAction={() => {}} />
  </I18nextProvider>,
)

describe('the setup of a thread', () => {
  test('that failed is named with its output and the two ways on', () => {
    const html = markup({ state: 'failed', command: 'make', output: 'no rule to make', at: '2026-12-24T10:00:00.000Z' })
    for (const words of ['Setup failed', 'no rule to make', 'Retry setup', 'Start anyway']) expect(html).toContain(words)
  })

  test('says nothing when it is done, or the thread is resolved', () => {
    expect(markup({ state: 'done', command: 'make', at: '2026-12-24T10:00:00.000Z' })).toBe('')
    expect(markup({ state: 'failed', command: 'make', at: '2026-12-24T10:00:00.000Z' }, { resolvedAt: '2026-12-24T11:00:00.000Z' })).toBe('')
  })

  test('stands in the pane too, with what else the thread waits on', () => {
    const pane = readFileSync(join(import.meta.dir, '..', 'ThreadPane.tsx'), 'utf8')
    const waits = pane.slice(pane.indexOf('const waits = ('), pane.indexOf('const waits = (') + 2_000)
    expect(waits).toContain('<ThreadSetupLine thread={thread}')
  })
})
