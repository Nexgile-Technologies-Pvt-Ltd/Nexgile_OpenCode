/**
 * The "…" of a row on a phone. A list without a drawer of its own (automations, skills, sources, agents) drew the
 * button over the row's time, and a finger went through it to the row. No i18n instance is loaded, so `t` answers with
 * the key.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { EntityRow } from '../entity-row'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const originalConsoleWarn = console.warn
const originalConsoleError = console.error
afterEach(() => { console.warn = originalConsoleWarn; console.error = originalConsoleError })

function classesOf(menuContent: React.ReactNode): { row: string[]; actions?: string[]; meta: string[] } {
  console.warn = () => {}
  console.error = () => {}
  const html = renderToStaticMarkup(<EntityRow title="Look at new pull requests" titleTrailing="3h ago" menuContent={menuContent} />)
  const classOf = (mark: RegExp) => html.match(mark)?.[1]?.replaceAll('&amp;', '&').split(' ')
  return {
    row: classOf(/class="(entity-row-btn[^"]*)"/)!,
    actions: classOf(/data-touch-reveal="true" class="([^"]*)"/),
    meta: classOf(/data-slot="entity-row-meta" class="([^"]*)"/)!,
  }
}

describe('the actions button of a list row on a phone', () => {
  test('it has a place of its own beside the time, and takes the finger', () => {
    const { row, actions, meta } = classesOf(<span>menu</span>)
    expect(row).toContain('@max-mobile/shell:pr-11')
    expect(actions).toContain('@max-mobile/shell:pointer-events-auto')
    expect(actions).toContain('@max-mobile/shell:right-1.5')
    expect(meta).toContain('@max-mobile/shell:visible!')
  })

  test('a row without a menu keeps the whole width', () => {
    const { row, actions } = classesOf(undefined)
    expect(row).not.toContain('@max-mobile/shell:pr-11')
    expect(actions).toBeUndefined()
  })
})
