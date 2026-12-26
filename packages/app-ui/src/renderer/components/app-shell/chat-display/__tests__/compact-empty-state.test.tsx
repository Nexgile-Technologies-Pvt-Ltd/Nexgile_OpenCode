/** What the small window of "Edit" and "Add" asks before anything was written in it. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setupI18n } from '@nexgile/shared/i18n'
import { CompactEmptyState } from '../TranscriptStates'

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

describe('the empty chat of an edit window', () => {
  test('asks what to add where something is added', () => {
    const html = renderToStaticMarkup(<CompactEmptyState question="What should happen, and when?" />)
    expect(html).toContain('What should happen, and when?')
    expect(html).not.toMatch(/What would you like to change\?|editPopover\.whatToChange/)
  })

  test('asks what to change everywhere else', () => {
    expect(renderToStaticMarkup(<CompactEmptyState />)).toMatch(/What would you like to change\?|editPopover\.whatToChange/)
  })
})
