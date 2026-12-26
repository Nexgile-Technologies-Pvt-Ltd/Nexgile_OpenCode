/** `/context`: a chat without a message has nothing to count, so there is no table of zeros and no "Compact now". */
import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ContextReport } from '../EditorCommandCards'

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

type Report = React.ComponentProps<typeof ContextReport>['data']
const zeros = { limitTokens: null, compacted: false, categories: [{ id: 'messages', tokens: 0 }, { id: 'tool-calls', tokens: 0 }] }
const draw = (data: object) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ContextReport data={{ ...zeros, ...data } as unknown as Report} onCompact={() => {}} /></I18nextProvider>)

describe('ContextReport', () => {
  it('says only that nothing is known yet while the chat has no message', () => {
    const html = draw({ usedTokens: null, messageCount: 0 })
    expect(html).toContain('Send a message first.')
    expect(html).not.toContain('Compact now')
    expect(html).not.toContain('<table')
  })

  it('counts and offers to compact as soon as there is a message', () => {
    expect(draw({ usedTokens: null, messageCount: 2 })).toContain('Compact now')
    expect(draw({ usedTokens: 51_000, limitTokens: 115_000, messageCount: 8 })).toContain('(44%)')
  })
})
