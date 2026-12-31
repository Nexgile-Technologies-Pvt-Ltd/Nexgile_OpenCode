/** PRQ-8: the failed jobs on the card of a pull request: their names and links, the missing right, and the lines of a log. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import { FailedJobs, JobLogText } from '../FailedJobs'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const pr = (over: Partial<ThreadPr> = {}): ThreadPr => ({
  number: 12, url: 'https://gitlab.com/acme/shop/-/merge_requests/12', repo: 'acme/shop', state: 'open', checks: 'failing', review: 'none', at: '2026-12-31T10:00:00.000Z',
  failing: { of: 6, count: 1, jobs: [{ name: 'test / integration tests', url: 'https://gitlab.com/acme/shop/-/jobs/9921' }] }, ...over,
})
const card = (over: Partial<ThreadPr> = {}) => renderToStaticMarkup(<FailedJobs pr={pr(over)} read={async () => ({})} />)

describe('the failed jobs on a card', () => {
  test('are named, each with a link to its page and a button for its log', () => {
    const html = card()
    expect(html).toContain('data-failed-job="test / integration tests"')
    expect(html).toContain('href="https://gitlab.com/acme/shop/-/jobs/9921"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('aria-expanded="false"')
  })

  test('are not there once nothing fails, once the request is over, or on a record from before', () => {
    const over: Array<Parameters<typeof card>[0]> = [{ checks: 'passing' }, { checks: 'pending' }, { state: 'merged' }, { state: 'closed' }, { failing: undefined }, { failing: { of: 3, count: 0, jobs: [] } }]
    for (const one of over) expect(card(one)).toBe('')
  })

  test('have no link that is no address of the web, and no button where a right is missing', () => {
    expect(card({ failing: { of: 1, count: 1, jobs: [{ name: 'unit', url: 'javascript:alert(1)' }] } })).not.toContain('href')
    const html = card({ logsLack: 'the scope "read_api"' })
    expect(html).toContain('data-testid="pr-logs-lack"')
    expect(html).not.toContain('pr-job-log-toggle')
    expect(html).toContain('href="https://gitlab.com/acme/shop/-/jobs/9921"')
  })

  test('show a log as text only, with the lines that say what is wrong marked', () => {
    const html = renderToStaticMarkup(<JobLogText url={pr().url} log={{ text: '[line 4]\n✗ basket keeps the voucher\n<img src=x onerror=alert(1)>', failures: [1] }} />)
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html.match(/text-destructive/g)).toHaveLength(1)
    expect(renderToStaticMarkup(<JobLogText url={pr().url} log={{ why: 'GitLab does not keep the log of this job any more.' }} />)).toContain('any more')
    expect(renderToStaticMarkup(<JobLogText url={pr().url} log={{ lacks: 'the scope "read_api"', why: 'x' }} />)).toContain('pr-logs-lack')
    expect(renderToStaticMarkup(<JobLogText url={pr().url} log={{ error: 'Look at the card again.' }} />)).toContain('pr-job-log-error')
  })
})
