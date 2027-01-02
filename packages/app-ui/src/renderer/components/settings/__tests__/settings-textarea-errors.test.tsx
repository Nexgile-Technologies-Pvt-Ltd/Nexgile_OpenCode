/** Several errors of one text area (each wrong line of Settings > Browser > Sites) stand one a line (#1233). */
import { expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import * as React from 'react'
import { SettingsTextarea } from '../SettingsTextarea'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

test('each error keeps its own line', () => {
  const markup = renderToStaticMarkup(<SettingsTextarea label="Block-list" value="" onChange={() => {}} error={'http://: no host\nexa mple: a space'} />)
  expect(markup).toMatch(/<p[^>]* class="[^"]*whitespace-pre-line[^"]*text-destructive[^"]*">http:\/\/: no host\nexa mple: a space<\/p>/)
  // the field names them, for who does not see them
  expect(/<textarea[^>]* aria-describedby="([^"]+)"/.exec(markup)?.[1]).toBe(/<p id="([^"]+)"/.exec(markup)?.[1])
})

test('a field whose label is the title of its section has that title as its name', () => {
  const named = renderToStaticMarkup(<SettingsTextarea ariaLabel="Notes" value="" onChange={() => {}} />)
  expect(named).toMatch(/<textarea[^>]* aria-label="Notes"/)
  // With a visible label, that label names it
  const labelled = renderToStaticMarkup(<SettingsTextarea label="Block-list" ariaLabel="Notes" value="" onChange={() => {}} />)
  expect(labelled).not.toContain('aria-label')
})
