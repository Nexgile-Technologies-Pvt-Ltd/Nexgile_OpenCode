/** The question a thread put to the person: a host, a path or a command in backticks is shown as code, not with the signs. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadQuestion } from '../ThreadAsks'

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

describe('ThreadQuestion', () => {
  test('words in backticks are code', () => {
    const thread = {
      id: 'thr_a',
      title: 'Planets',
      lastReport: { report: { outcome: 'blocked', summary: 'Blocked.', question: { text: 'The host `naif.jpl.nasa.gov` is blocked. Allow it?', suggestions: ['Allowed'] } } },
    } as unknown as ThreadRecord
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}><ThreadQuestion thread={thread} workspaceId="ws" projectSlug="p" /></I18nextProvider>,
    ).replace(/<code[^>]*>/g, '<code>')
    expect(html).toContain('The host <code>naif.jpl.nasa.gov</code> is blocked. Allow it?')
    expect(html).toContain('Allowed')
  })

  /** Two of three answers ran out of the list of threads at the right: a button keeps its text in one line. */
  test('a suggested answer that is a sentence wraps', () => {
    const suggestion = 'Allow read access to /data/workspace/notes and tell me where the price rules are'
    const thread = { id: 'thr_a', title: 'Rules', lastReport: { report: { outcome: 'blocked', summary: 'Blocked.', question: { text: 'How?', suggestions: [suggestion] } } } } as unknown as ThreadRecord
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadQuestion thread={thread} workspaceId="ws" projectSlug="p" /></I18nextProvider>)
    const button = html.match(/<button[^>]*thread-question-suggestion[^>]*>/)?.[0]
    expect(button).toContain('whitespace-normal')
    expect(button).not.toContain('whitespace-nowrap')
  })
})
