/** #2305: **Names of branches** in a workstream's settings, and the line in its chat when the Git host refused a name. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { BranchNamesSetting } from '../BranchNamesSetting'
import { BranchNameRefusedLine } from '../threads/BranchNameRefusedLine'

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

const show = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const setting = (value: string | null, readOnly = false) => show(<BranchNamesSetting projectId="proj_1a2b3c4d" value={value} readOnly={readOnly} onSave={async () => true} />)

describe('Names of branches', () => {
  test('without a choice the field shows how they are called, and there is no example', () => {
    expect(setting(null)).toContain('placeholder="nexgile/thread-1a2b3c4d/{title}"')
    expect(words(setting(null))).not.toContain('For example')
    expect(words(setting(null))).toContain("{title} is the thread&#x27;s title, {ticket} the key of its ticket")
  })
  test('an example of what threads will be called, with a ticket and without one', () => {
    expect(words(setting('feature/{ticket}-{title}'))).toContain('For example feature/ABC-123-take-the-voucher-off-once, and feature/take-the-voucher-off-once for a thread without a ticket.')
    expect(words(setting('feature/{title}'))).toContain('For example feature/take-the-voucher-off-once.')
  })
  test('what is wrong, in its place', () => {
    expect(['feature/x', 'feature/{titel}', 'a b/{title}'].map(value => /role="alert">([^<]*)</.exec(setting(value))?.[1])).toEqual([
      'Every thread needs a branch of its own. Add {title} or {thread}.', 'Only {title}, {ticket}, {thread} and {project} can stand in braces.', 'Git does not take this as the name of a branch.',
    ])
  })
  test('whoever may not change the workstream reads it only', () => {
    expect(setting('feature/{title}', true)).toMatch(/^<fieldset disabled=""/)
  })
})

test('the line in the chat says what the host said, as text, and leads to the setting', () => {
  const html = show(<ul><BranchNameRefusedLine projectSlug="shop" thread={{ title: 'Take it off' } as ThreadRecord} entry={{ id: 'm1', at: '2027-01-02T10:00:00Z', kind: 'event', event: 'branch_name_refused', threadId: 't1', detail: "Branch name 'x' does not follow the pattern '<b>^feature/'" } as never} /></ul>)
  expect(words(html)).toContain('The Git host refused the name of the branch of &quot;Take it off&quot;. The thread chooses another one.')
  expect(html).toContain('&lt;b&gt;^feature/')
  expect(html).toMatch(/<button[^>]*data-testid="branch-name-refused-settings"[^>]*>Names of branches<\/button>/)
})
