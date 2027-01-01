/**
 * A column of `SettingsTable` that hides on narrow screens hides whole: a header without its cells would still be read
 * out by a screen reader (the header row of some tables is there for screen readers only), and the other way round.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { SettingsTable, type SettingsColumn } from '../components/SettingsTable'

// As ai-connection-last-error.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

interface Row { id: string }
const SNAPSHOT = { status: 'ready' as const, items: [{ id: 'one' }], hasMore: false, loadingMore: false, error: null }

/** The classes of the column's header and of its cell. */
function classesOf(column: Partial<SettingsColumn<Row>>): string[][] {
  const markup = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <SettingsTable<Row> caption="Rows" columns={[{ key: 'id', header: 'Id', cell: row => row.id, ...column }]} snapshot={SNAPSHOT} rowKey={row => row.id} rowLabel={row => row.id} emptyText="" onLoadMore={() => undefined} onRetry={() => undefined} />
    </I18nextProvider>,
  )
  return ['th', 'td'].map(tag => (new RegExp(`<${tag} [^>]*class="([^"]*)"`).exec(markup)?.[1] ?? '').split(' '))
}

describe('a column that hides on narrow screens', () => {
  for (const [wideOnly, hides] of [[true, 'max-md:!hidden'], ['lg', 'max-lg:!hidden'], ['xl', 'max-xl:!hidden'], ['table', '@max-2xl:!hidden'], ['small-table', '@max-lg:!hidden']] as const) {
    test(`${wideOnly}: its header and its cells hide at the same width`, () => {
      for (const classes of classesOf({ wideOnly })) expect(classes).toContain(hides)
    })
  }

  test('without wideOnly nothing hides, and className is on the cells alone', () => {
    const [header, cell] = classesOf({ className: 'text-right' })
    expect([...header!, ...cell!].filter(name => name.includes('hidden'))).toEqual([])
    expect(header).not.toContain('text-right')
    expect(cell).toContain('text-right')
  })
})
