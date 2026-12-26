/** A permission card says what a connector's tool would do: its name alone is not enough to approve it. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { PermissionRequest as Request } from '../../../../../../shared/types'
import { PermissionRequest } from '../PermissionRequest'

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

const TOOL = 'mcp__fs__write_file'
const request: Request = { requestId: 'r', sessionId: 's', toolName: TOOL, command: TOOL, description: 'MCP: fs/write_file', type: 'mcp_mutation' }

const card = (more: Partial<Request>) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}>
    <PermissionRequest request={{ ...request, ...more }} onResponse={() => {}} />
  </I18nextProvider>,
)

describe('PermissionRequest', () => {
  test('shows each argument of the call as text', () => {
    const html = card({ arguments: [{ name: 'path', value: '/work/note.txt' }, { name: 'content', value: '<b>hello</b>' }, { name: 'suffix', value: '' }] })
    expect(html).toContain('/work/note.txt')
    expect(html).toContain('&lt;b&gt;hello&lt;/b&gt;')
    expect(html).toContain('Empty text')
  })

  test('says how much of a long argument is not shown', () => {
    expect(card({ arguments: [{ name: 'content', value: 'x', more: 1200 }] })).toContain('1,200 more characters are not shown here.')
  })

  test('names the tool once, and keeps the command of any other call', () => {
    expect(card({}).split(TOOL)).toHaveLength(2)
    expect(card({ toolName: 'Bash', command: 'rm old.txt', type: 'bash' })).toContain('rm old.txt')
  })
})
