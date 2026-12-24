/**
 * The Workflows page where there is no room for the list and the run side by side: on a phone the run's box was 14
 * pixels wide beside the list, and nothing led to its steps. No i18n instance is loaded, so `t` answers with the key.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { WorkflowPanes } from '../WorkflowsPage'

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
afterEach(() => { console.warn = originalConsoleWarn })

/** The classes of the two panes, as the page draws them. */
function panes(runOpen: boolean): { list: string[]; run: string[]; html: string } {
  console.warn = () => {}
  const html = renderToStaticMarkup(<WorkflowPanes runOpen={runOpen} onBack={() => {}} list={<i>the list</i>} run={<b>the run</b>} />)
  const classes = [...html.matchAll(/class="([^"]*)"/g)].map(m => m[1]!.split(' '))
  return { html, list: classes.find(c => c.includes('w-82'))!, run: classes.find(c => c.includes('border'))! }
}

const HIDDEN = '@max-2xl/workflows:hidden'

describe('the workflows page without room for two', () => {
  test('with no run opened the list has the whole width', () => {
    const { list, run, html } = panes(false)
    expect(list).not.toContain(HIDDEN)
    expect(list).toContain('@max-2xl/workflows:flex-1')
    expect(run).toContain(HIDDEN)
    expect(html).not.toContain('<button')
  })

  test('an opened run has it, with a way back to the list', () => {
    const { list, run, html } = panes(true)
    expect(list).toContain(HIDDEN)
    expect(run).not.toContain(HIDDEN)
    expect(html).toMatch(/<button[^>]*>.*workflows\.title<\/button>/)
  })
})
