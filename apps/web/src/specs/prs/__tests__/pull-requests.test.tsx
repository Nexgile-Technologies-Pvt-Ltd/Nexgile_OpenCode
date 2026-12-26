/**
 * SPC-12 step 8: the pull request views as data and as markup (react-dom/server). A pull request title with a
 * `<script>` tag shows as text on the item page and in the badge; checks, review, branch, author and "Not reachable"
 * show; Unlink only for people who may change the item; a Done item with an open pull request says so; the settings
 * section shows the switches (read-only without `project.manage`), the privacy note next to the comment switch, the
 * repositories that cannot get a comment, the last delivery and Re-scan.
 */
import { describe, expect, test } from 'bun:test'
import type { ProjectSettings, PullRequestLink, WorkItemLink } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { PrBadge } from '../PrBadge'
import { PullRequestList } from '../PullRequestList'
import { prSettingsProblem, PullRequestSettingsView } from '../PullRequestSettings'
import { badgeParts, doneWithOpenPullRequest, githubSourceRef, pullRequestLinks, rescanWaitMinutes, safePullRequestUrl } from '../model'

const now = Date.parse('2026-12-03T12:00:00.000Z')
const SCRIPT = '<script>alert(1)</script> NEX-12'
let n = 0xa00
const id = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`

function pr(ref: Partial<PullRequestLink['ref']> = {}, link: Partial<PullRequestLink> = {}): PullRequestLink {
  return {
    id: id(),
    origin: 'mention',
    createdBy: null,
    createdAt: '2026-12-03T10:00:00.000Z',
    ...link,
    ref: { repo: 'acme-dev/specs-demo', number: 7, url: 'https://github.com/acme-dev/specs-demo/pull/7', title: 'NEX-12 Lock the account', state: 'open', checks: 'passing', review: 'approved', headRef: 'nex-12-lockout', author: 'octocat', updatedAt: '2026-12-03T11:00:00.000Z', mergedAt: null, staleSince: null, ...ref },
  }
}

function settings(overrides: Partial<ProjectSettings['prSync']> = {}, repositories: ProjectSettings['pullRequests']['repositories'] = []): ProjectSettings {
  return { prSync: { moveItems: true, doneOnMerge: true, commentOnPr: false, ...overrides }, pullRequests: { lastDeliveryAt: '2026-12-03T11:58:00.000Z', repositories } }
}

const repo = (overrides: Partial<ProjectSettings['pullRequests']['repositories'][number]> = {}) => ({
  id: id(),
  fullName: 'acme-dev/specs-demo',
  removed: false,
  canComment: true,
  rescannedAt: null,
  backfilledAt: '2026-12-03T09:00:00.000Z',
  rescanAvailableAt: null,
  ...overrides,
})

describe('model', () => {
  test('pull request links of an item, in order; threads are left out', () => {
    const a = pr({ number: 1 })
    const b = pr({ number: 2 })
    const links: WorkItemLink[] = [
      { kind: 'pull_request', ...a },
      { kind: 'thread', id: id(), ref: { workspaceId: id(), threadId: 't1', url: null }, origin: 'thread', createdBy: null, createdAt: a.createdAt },
      { kind: 'pull_request', ...b },
    ]
    expect(pullRequestLinks(links).map(l => l.ref.number)).toEqual([1, 2])
  })

  test('only GitHub addresses become links', () => {
    expect(safePullRequestUrl('https://github.com/a/b/pull/1')).toBe('https://github.com/a/b/pull/1')
    expect(safePullRequestUrl('javascript:alert(1)')).toBeNull()
    expect(safePullRequestUrl('https://github.com.evil.test/a/b/pull/1')).toBeNull()
    expect(safePullRequestUrl('http://github.com/a/b/pull/1')).toBeNull()
  })

  test('Done with an open or draft pull request', () => {
    expect(doneWithOpenPullRequest('done', [{ state: 'open' }])).toBe(true)
    expect(doneWithOpenPullRequest('done', [{ state: 'draft' }, { state: 'merged' }])).toBe(true)
    expect(doneWithOpenPullRequest('done', [{ state: 'merged' }])).toBe(false)
    expect(doneWithOpenPullRequest('in_review', [{ state: 'open' }])).toBe(false)
  })

  test('the badge names the pull request that most needs attention', () => {
    expect(badgeParts([])).toBeNull()
    const merged = pr({ number: 1, state: 'merged', checks: 'passing' }).ref
    const open = pr({ number: 2, state: 'open', checks: 'passing', review: 'none' }).ref
    const failing = pr({ number: 3, state: 'open', checks: 'failing', review: 'none' }).ref
    expect(badgeParts([merged, open])!.ref.number).toBe(2)
    const parts = badgeParts([merged, open, failing])!
    expect(parts).toMatchObject({ count: 3, stateKey: 'specs.prs.state.open', checksKey: 'specs.prs.checks.failing', reviewKey: null, stale: false })
    expect(parts.ref.number).toBe(3)
    // checks and review of a merged pull request are not shown
    expect(badgeParts([merged])).toMatchObject({ stateKey: 'specs.prs.state.merged', checksKey: null, reviewKey: null })
    expect(badgeParts([pr({ state: null, checks: null, review: null }).ref])).toMatchObject({ stateKey: null })
  })

  test('a GitHub history entry names its pull request; others do not', () => {
    expect(githubSourceRef({ source: 'github', sourceRef: 'acme-dev/specs-demo#7' })).toBe('acme-dev/specs-demo#7')
    expect(githubSourceRef({ source: 'person', sourceRef: 'acme-dev/specs-demo#7' })).toBeNull()
    expect(githubSourceRef({ source: 'github', sourceRef: null })).toBeNull()
  })

  test('re-scan wait in minutes, rounded up', () => {
    expect(rescanWaitMinutes(1)).toBe(1)
    expect(rescanWaitMinutes(61)).toBe(2)
    expect(rescanWaitMinutes(600)).toBe(10)
    expect(rescanWaitMinutes(undefined)).toBe(10)
  })

  test('a refused re-scan says when the next is allowed; other failures use the specs words', () => {
    const tooSoon = Object.assign(new Error('x'), { code: 'rescan_too_soon', status: 429, retryAfterSeconds: 240 })
    expect(prSettingsProblem(tooSoon)).toEqual({ key: 'specs.prs.errors.rescanTooSoon', values: { minutes: 4 } })
    expect(prSettingsProblem(Object.assign(new Error('x'), { code: 'forbidden', status: 403 }))).toMatchObject({ notAllowed: true })
  })
})

describe('the item page list', () => {
  test('a <script> title shows as text with its state, checks, review, branch, author and origin', () => {
    const html = render(<PullRequestList links={[pr({ title: SCRIPT })]} status="in_review" canUnlink now={now} onUnlink={() => {}} />)
    expect(html).not.toContain('<script')
    expect(textOf(html)).toContain(SCRIPT)
    const text = textOf(html)
    for (const words of ['acme-dev/specs-demo#7', 'Open', 'Checks: Passing', 'Review: Approved', 'nex-12-lockout', 'by octocat', 'Linked from a mention', 'Unlink']) expect(text).toContain(words)
    expect(html).toContain('href="https://github.com/acme-dev/specs-demo/pull/7"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
  })

  test('no Unlink without the right; an address other than GitHub is text', () => {
    const html = render(<PullRequestList links={[pr({ url: 'javascript:alert(1)' })]} status="in_review" canUnlink={false} now={now} onUnlink={() => {}} />)
    expect(html).not.toContain('data-pr-unlink')
    expect(html).not.toContain('href=')
  })

  test('checks that still ran when the pull request merged or closed are not called pending for ever', () => {
    const shown = (ref: Partial<PullRequestLink['ref']>) => textOf(render(<PullRequestList links={[pr(ref)]} status="done" canUnlink={false} now={now} onUnlink={() => {}} />))
    expect(shown({ state: 'open', checks: 'pending' })).toContain('Checks: Pending')
    expect(shown({ state: 'draft', checks: 'pending' })).toContain('Checks: Pending')
    expect(shown({ state: 'merged', checks: 'pending' })).not.toContain('Checks:')
    expect(shown({ state: 'closed', checks: 'pending' })).not.toContain('Checks:')
    expect(shown({ state: 'merged', checks: 'failing' })).toContain('Checks: Failing')
  })

  test('Not reachable since, and a link never read', () => {
    const stale = render(<PullRequestList links={[pr({ staleSince: '2026-12-02T08:00:00.000Z' })]} status="in_review" canUnlink={false} now={now} onUnlink={() => {}} />)
    expect(textOf(stale)).toContain('Not reachable since Dec 2, 2026')
    const unread = render(<PullRequestList links={[pr({ title: null, state: null, checks: null, review: null, headRef: undefined, author: undefined, updatedAt: undefined })]} status="ready" canUnlink={false} now={now} onUnlink={() => {}} />)
    expect(textOf(unread)).toContain('Not read from GitHub yet')
  })

  test('"Done, with an open pull request"', () => {
    expect(textOf(render(<PullRequestList links={[pr({ state: 'open' })]} status="done" canUnlink={false} now={now} onUnlink={() => {}} />))).toContain('Done, with an open pull request')
    expect(render(<PullRequestList links={[pr({ state: 'merged' })]} status="done" canUnlink={false} now={now} onUnlink={() => {}} />)).not.toContain('data-pr-done-open')
  })
})

describe('the badge', () => {
  test('a <script> title is an escaped attribute; the accessible name says state, checks and how many more', () => {
    const html = render(<PrBadge refs={[pr({ title: SCRIPT, checks: 'failing', review: 'none' }).ref, pr({ number: 8, state: 'merged' }).ref]} />)
    expect(html).not.toContain('<script')
    expect(html).toContain('title="&lt;script&gt;alert(1)&lt;/script&gt; NEX-12"')
    expect(html).toContain('aria-label="acme-dev/specs-demo#7, Open, Failing, 1 more"')
    expect(html).toContain('data-pr-badge="open"')
  })

  test('nothing without pull requests', () => {
    expect(render(<PrBadge refs={[]} />)).toBe('')
  })
})

describe('the settings section', () => {
  test('the switches, the privacy note next to the comment switch, the last delivery and Re-scan', () => {
    const html = render(<PullRequestSettingsView settings={settings({}, [repo()])} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />)
    const text = textOf(html)
    for (const words of ['Move items with their pull requests', 'Done when merged', 'Comment on pull requests', 'puts the item keys and titles into the pull request', 'Last delivery 2 minutes ago', 'acme-dev/specs-demo', 'Re-scan']) expect(text).toContain(words)
    expect(html).toContain('data-pr-setting="moveItems"')
    expect(html.match(/role="switch"/g)).toHaveLength(3)
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('aria-checked="true"')
  })

  test('without project.manage the switches are read-only; without repositories.manage there is no Re-scan', () => {
    const html = render(<PullRequestSettingsView settings={settings({}, [repo()])} canManage={false} canRescan={false} now={now} onToggle={() => {}} onRescan={() => {}} />)
    expect(html.match(/role="switch"[^>]*disabled=""/g)?.length ?? html.match(/disabled=""[^>]*role="switch"/g)?.length).toBe(3)
    expect(html).toContain('data-pr-read-only')
    expect(html).not.toContain('data-pr-rescan=""')
  })

  test('with the comment on, repositories whose installation cannot comment are named; a re-scan within 10 minutes waits', () => {
    const html = render(<PullRequestSettingsView settings={settings({ commentOnPr: true }, [repo({ fullName: 'acme-dev/read-only', canComment: false, rescanAvailableAt: '2026-12-03T12:05:00.000Z' })])} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />)
    expect(textOf(html)).toContain('cannot comment on pull requests in acme-dev/read-only')
    expect(html).toMatch(/disabled=""[^>]*data-pr-rescan=""|data-pr-rescan=""[^>]*disabled=""/)
  })

  test("RPO-2.2, a GitLab repository: its merge requests are not linked to items, and nothing there is said of GitHub", () => {
    const view = (repositories: ProjectSettings['pullRequests']['repositories']) =>
      render(<PullRequestSettingsView settings={{ ...settings({ commentOnPr: true }, repositories), pullRequests: { lastDeliveryAt: null, repositories } }} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />)
    const gitlab = repo({ fullName: 'acme/platform/api', provider: 'gitlab', canComment: false, backfilledAt: null })
    const alone = view([gitlab])
    expect(textOf(alone)).toContain('acme/platform/api Merge requests of this repository are not linked to items yet')
    expect(textOf(alone)).not.toContain('GitHub')
    expect(alone).not.toContain('data-pr-rescan=""')
    // beside a GitHub repository, that one keeps its own line, its Re-scan and the last delivery
    const both = view([gitlab, repo({ provider: 'github', canComment: false })])
    expect(textOf(both)).toContain('cannot comment on pull requests in acme-dev/specs-demo:')
    expect(textOf(both)).toContain('No delivery from GitHub in the last 7 days')
    expect(both.match(/data-pr-rescan=""/g)).toHaveLength(1)
  })

  test('a repository of another host: its requests are called pull requests, as people there do', () => {
    for (const provider of ['azure_devops', 'bitbucket', 'generic'] as const) {
      const text = textOf(render(<PullRequestSettingsView settings={{ ...settings({}, []), pullRequests: { lastDeliveryAt: null, repositories: [repo({ fullName: 'fabrikam/web', provider, canComment: false, backfilledAt: null })] } }} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />))
      expect(text).toContain('fabrikam/web Pull requests of this repository are not linked to items yet')
      expect(text).not.toContain('Merge requests')
    }
  })

  test('no repository and no delivery yet', () => {
    const empty = { prSync: { moveItems: true, doneOnMerge: true, commentOnPr: false }, pullRequests: { lastDeliveryAt: null, repositories: [] } }
    const text = textOf(render(<PullRequestSettingsView settings={empty} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />))
    expect(text).toContain('No delivery from GitHub in the last 7 days')
    expect(text).toContain('Connect a repository')
  })
})
