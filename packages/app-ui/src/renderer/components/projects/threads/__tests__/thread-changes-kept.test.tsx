/** Review changes: comments that were added to the review are still there when the review is opened again, for their thread only. */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadChanges } from '../ThreadChanges'
import { keepComments, keptComments, type KeptComment } from '../kept-comments'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const comment: KeptComment = { id: '1', comment: { path: 'app.ts', line: 3, side: 'new', quote: 'const a = 2', text: 'Use a name.' } }
const opened = (id: string) => renderToStaticMarkup(
  <ThreadChanges workspaceId="w" projectSlug="magma" thread={{ id } as ThreadRecord} onClose={() => {}} />,
)

afterEach(() => keepComments('w', 'magma', 'thr_1', []))

describe('comments added to a review', () => {
  test('wait for Send all comments when the review opens again', () => {
    expect(opened('thr_1')).not.toContain('review-send-all')
    keepComments('w', 'magma', 'thr_1', [comment])
    expect(opened('thr_1')).toContain('review-send-all')
  })

  test('stay with their thread, and go once they are sent', () => {
    keepComments('w', 'magma', 'thr_1', [comment])
    expect(opened('thr_2')).not.toContain('review-send-all')
    expect(keptComments('w', 'magma', 'thr_1')).toEqual([comment])
    keepComments('w', 'magma', 'thr_1', [])
    expect(keptComments('w', 'magma', 'thr_1')).toEqual([])
  })
})
