/**
 * THR-10: a thread whose wait failed says "Needs you". Its card and its pane both say why, and what the person can do:
 * found in #1112, the pane said nothing, and nothing said that resolving the other thread starts this one.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ChatCostLimit } from '../../../app-shell/ChatCostLimit'
import { ThreadBudgetLine, ThreadWaitsLine } from '../ThreadWaits'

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

const other = { id: 'thr_a', title: 'Slow list', waitsFor: [] } as unknown as ThreadRecord
const words = (more: Partial<ThreadRecord>, ways?: boolean) => {
  const thread = { id: 'thr_b', title: 'After it', waitsFor: ['thr_a'], ...more } as ThreadRecord
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}><ThreadWaitsLine thread={thread} threads={[other, thread]} ways={ways} /></I18nextProvider>,
  ).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}
const waitFailed = { threadId: 'thr_a', kind: 'stopped' as const, why: 'it was stopped', at: '2026-12-24T19:43:00.000Z' }

describe('ThreadWaitsLine', () => {
  test('one that did not start says why, and how to go on', () => {
    expect(words({ waitFailed }, true)).toBe('Did not start: “Slow list”, which it waits for, was stopped Write to “Slow list” to carry it on, or resolve it to start this one without it.')
    // A row of the overview has one line
    expect(words({ waitFailed })).toBe('Did not start: “Slow list”, which it waits for, was stopped')
  })

  test('one that waits for a thread at work has nothing to do', () => {
    expect(words({}, true)).toBe('Waits for “Slow list”')
  })

  test('the pane of a thread shows it, as its card does', () => {
    for (const file of ['ThreadPane.tsx', 'ProjectThreadsTabs.tsx']) {
      expect(readFileSync(join(import.meta.dir, '..', file), 'utf-8')).toMatch(/<ThreadWaitsLine [^>]* ways \/>/)
    }
  })
})

describe('what a thread and a chat may cost', () => {
  const textOf = (element: React.ReactElement) => {
    const markup = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>)
    return { markup, text: markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() }
  }
  const budgetOf = (budget: ThreadRecord['budget']) => textOf(<ThreadBudgetLine thread={{ id: 'thr_a', budget } as ThreadRecord} workspaceId="ws" projectSlug="shop" />).text

  test('without a price "$0.00 of $5.00" would say that the limit holds: the cost is not known, and the limit does not stop it', () => {
    expect(budgetOf({ usd: 5, base: 5, spentUsd: 1.2 })).toBe('$1.20 of $5.00')
    expect(budgetOf({ usd: 5, base: 5, spentUsd: 0 })).toBe('$0.00 of $5.00')
    expect(budgetOf({ usd: 5, base: 5, spentUsd: 0, withoutPrice: true })).toBe('Cost not known: its model has no price, so its limit of $5.00 does not stop it')
  })

  test('the details of a chat say the same, and draw no bar of nothing', () => {
    const chat = (spentUsd: number, isUnpriced: boolean, limitUsd: number | null = 5) => textOf(<ChatCostLimit sessionId="s1" spentUsd={spentUsd} isUnpriced={isUnpriced} limitUsd={limitUsd} />)
    expect(chat(1.2, false).text).toContain('$1.20 of $5.00')
    expect(chat(1.2, false).markup).toContain('role="meter"')
    for (const limit of [5, null]) {
      const { markup, text } = chat(0, true, limit)
      expect(text).toContain('Cost not known')
      expect(text).toContain('the limit does not stop it')
      expect(text).not.toContain('$0.00 of')
      expect(markup).not.toContain('role="meter"')
    }
  })
})
