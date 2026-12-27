/** A thread without "Done when" lines of its own: once its report lists what it checked, the card does not say that nothing does. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadCardChecks } from '../ThreadChecks'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const card = (thread: Partial<ThreadRecord>) => renderToStaticMarkup(
  <ThreadCardChecks workspaceId="w" projectSlug="magma" thread={{ id: 'thr_1', title: 'Greet the world', doneWhen: [], ...thread } as ThreadRecord} />,
)
const report = (doneWhen: Array<{ line: string; met: boolean; how: string }>) => ({ at: '2026-12-27T10:00:00.000Z', report: { outcome: 'finished', doneWhen } }) as unknown as ThreadRecord['lastReport']

// Another file of the same process may have loaded the texts
const NONE = /threads\.doneWhen\.none|Nothing says how its result is checked yet/
const IN_REPORT = /threads\.doneWhen\.inReport|Its report says what it checked/

describe('a thread without "Done when" lines', () => {
  test('points to its report once that lists what it checked', () => {
    expect(card({})).toMatch(NONE)
    expect(card({ lastReport: report([]) })).toMatch(NONE)
    const checked = card({ lastReport: report([{ line: 'npm test passes', met: true, how: 'ran it' }]) })
    expect(checked).toMatch(IN_REPORT)
    expect(checked).not.toMatch(NONE)
  })
})
