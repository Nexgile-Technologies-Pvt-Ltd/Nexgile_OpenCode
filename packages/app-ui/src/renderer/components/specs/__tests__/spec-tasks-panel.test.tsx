/** The tasks of a spec: what "Run all Tasks" would do in words, and a Sync Files check that waits for the person says so. */
import { beforeAll, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setupI18n } from '@nexgile/shared/i18n'
import { initReactI18next } from 'react-i18next'
import { SpecTasksPanel, type SpecTasksPanelProps } from '../SpecTasksPanel'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

beforeAll(() => { setupI18n([initReactI18next]) })

const nothing = () => {}
const panel = (markdown: string, more: Partial<SpecTasksPanelProps> = {}) => renderToStaticMarkup(
  <SpecTasksPanel markdown={markdown} onRun={nothing} onStop={nothing} onSync={nothing} {...more} />,
)
const ONE = '# Plan\n\n- [ ] 1. First\n'
/** Both wait only for a task that is done, so they run together. */
const TWO = '# Plan\n\n- [x] 1. First\n- [ ] 2. Second\n  - _Depends: 1_\n- [ ] 3. Third\n  - _Depends: 1_\n'
const WAVES = '# Plan\n\n- [ ] 1. First\n- [ ] 2. Second\n  - _Depends: 1_\n'

describe('the tasks of a spec', () => {
  test('says how many tasks there are to do, and waves only when there is more than one', () => {
    expect(panel(ONE)).toContain('1 task to do')
    expect(panel(TWO)).toContain('2 tasks to do')
    expect(panel(TWO)).not.toContain('2 tasks to do,')
    expect(panel(WAVES)).toContain('2 tasks to do, in 2 parallel waves')
  })

  test('a running check says where it runs, and that it waits for an answer there', () => {
    expect(panel(ONE)).not.toContain('sync-running')
    const running = panel(ONE, { syncing: true, onOpenSyncChat: nothing })
    expect(running).toContain('The agent reads the code in a chat of its own.')
    expect(running).toContain('Open the chat')
    const waiting = panel(ONE, { syncing: true, syncWaiting: true, onOpenSyncChat: nothing })
    expect(waiting).toContain('The check waits for your answer in its chat.')
    expect(waiting).toContain('Open the chat')
  })
})
