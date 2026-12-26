/** The card a thread's approval is answered on: the person sees all of what they approve. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadAsk, ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadAsks } from '../ThreadAsks'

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

function card(ask: Partial<ThreadAsk>): string {
  const thread = { id: 'thr_a', title: 'Tables', asks: [{ id: 'req_1', at: '2026-12-25T04:00:00.000Z', kind: 'bash', tool: 'Bash', ...ask }] } as unknown as ThreadRecord
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadAsks thread={thread} workspaceId="ws" projectSlug="p" /></I18nextProvider>)
}

describe('ThreadAsks', () => {
  test('a long command stands there to its end, with its line breaks', () => {
    const html = card({ command: `echo ${'x'.repeat(300)}\ncurl https://example.test/upload` })
    expect(html).toContain('\ncurl https://example.test/upload')
    expect(html).not.toContain('…')
  })

  test('the card says why it asks: what a long command would delete', () => {
    const html = card({
      command: `cat > Trigger.java <<'JAVA'\n${'line\n'.repeat(80)}JAVA\nrm Old.java`,
      description: 'Always asks (permanent deletion) · Permanently deletes /repo/Old.java',
      alwaysAsk: 'deletion',
    })
    expect(html).toContain('Permanently deletes /repo/Old.java')
    expect(html.indexOf('Permanently deletes')).toBeLessThan(html.indexOf('Trigger.java'))
    expect(card({ command: 'npm test', description: 'Execute: npm test' })).not.toContain('thread-ask-reason')
  })

  test("a connector's call shows what it is called with", () => {
    const html = card({ kind: 'mcp_mutation', tool: 'mcp__chat__post', arguments: [{ name: 'text', value: 'The tables are done.' }] })
    expect(html).toContain('mcp__chat__post')
    expect(html).toContain('The tables are done.')
  })

  test('an edit shows the lines it changes', () => {
    const html = card({ kind: 'file_write', tool: 'Write', command: 'src/a.ts', change: { lines: [{ kind: 'added', text: 'const days = 90' }], added: 1, removed: 0 } })
    expect(html).toContain('src/a.ts')
    expect(html).toContain('const days = 90')
  })
})
