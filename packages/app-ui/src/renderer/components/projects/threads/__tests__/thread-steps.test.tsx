/** The steps of a thread: which tool a step used is said in words, never as `mcp__session__report_to_project`. */
import { expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadStep } from '@nexgile/shared/threads/pane'
import { StepItem } from '../ThreadStepItem'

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

const heading = (tool: string) => {
  const step: ThreadStep = { id: 's1', kind: 'tool', tool, text: 'Report recorded.', chars: 16, at: 1 }
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <StepItem step={step} workspaceId="w" projectSlug="p" threadId="t" />
    </I18nextProvider>,
  )
  return /<span class="font-medium">(.*?)<\/span>/.exec(html)?.[1]
}

test('a step names its tool in words, another server\'s tool with its server, and a name that is one already as it is', () => {
  expect(heading('mcp__session__report_to_project')).toBe('Tool · Report to Workstream')
  expect(heading('mcp__desk__count_leaks')).toBe('Tool · count_leaks (desk)')
  expect(heading('Run Command')).toBe('Tool · Run Command')
})
