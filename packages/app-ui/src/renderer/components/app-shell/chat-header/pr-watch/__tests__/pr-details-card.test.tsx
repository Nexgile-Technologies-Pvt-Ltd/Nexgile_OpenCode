/** The pull request's card in the chat's header: what it says once the pull request is merged or closed. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

import { PrDetailsCard } from '../PrDetailsCard'
import type { PrSummary } from '../pr-watch-state'

setupI18n()

const summary: PrSummary = {
  number: 1, title: 'Borrow a telescope', url: 'https://git.example.test/shop/pull/1', state: 'open', headRef: 'loans', baseRef: 'main', checks: 'none',
  reviewDecision: 'none', mergeState: 'unknown', unresolvedThreads: 0, localAhead: 0, localDirty: false, fetchedAt: Date.now(), via: 'gh',
}
const card = (state: PrSummary['state']) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}>
    <PrDetailsCard summary={{ ...summary, state }} onRefresh={() => {}} onOpenUrl={() => {}} onSetAutoMerge={async () => ({ ok: true })} />
  </I18nextProvider>,
)

describe('PrDetailsCard', () => {
  test('says whether an open pull request can be merged', () => {
    for (const state of ['open', 'draft'] as const) {
      expect(card(state)).toContain('Mergeability not computed yet')
      expect(card(state)).toContain('Auto-merge')
    }
  })

  test('says nothing about merging a merged or closed one', () => {
    for (const state of ['merged', 'closed'] as const) {
      expect(card(state)).toContain('Borrow a telescope')
      expect(card(state)).not.toContain('Mergeability')
      expect(card(state)).not.toContain('Auto-merge')
    }
  })
})
