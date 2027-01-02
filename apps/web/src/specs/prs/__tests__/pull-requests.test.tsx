/**
 * SPC-12 step 8: the pull request views as data and as markup (react-dom/server). A pull request title with a
 * `<script>` tag shows as text on the item page and in the badge; checks, review, branch, author and "Not reachable"
 * show; Unlink only for people who may change the item; a Done item with an open pull request says so; the settings
 * section shows the switches (read-only without `project.manage`), the privacy note next to the comment switch, the
 * repositories that cannot get a comment, the last delivery and Re-scan.
 */
import { describe, expect, test } from 'bun:test'
import type { ProjectSettings, PullRequestLink, WorkItemDetail, WorkItemLink } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { PrBadge } from '../PrBadge'
import { workItem } from '../../items/__tests__/fixtures'
import { ItemCode } from '../../items/ItemCode'
import { prSettingsProblem, PullRequestSettingsView } from '../PullRequestSettings'
import { RunVideos, videoChange } from '../RunVideos'
import { badgeParts, doneNote, pullRequestLinks, pullRequestName, pullRequestSource, rescanWaitMinutes, safePullRequestUrl } from '../model'

const now = Date.parse('2026-12-03T12:00:00.000Z')
const noop = () => undefined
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

  test('only the https address of a pull request, on any host, becomes a link', () => {
    for (const url of [
      'https://github.com/a/b/pull/1',
      'https://gitlab.acme.test/group/sub/shop/-/merge_requests/12',
      'https://dev.azure.com/fabrikam/Web/_git/shop/pullrequest/12',
      'https://bitbucket.org/acme/shop/pull-requests/12',
      'https://git.acme.test/projects/SHOP/repos/web/pull-requests/12',
    ]) expect(safePullRequestUrl(url)).toBe(url)
    expect(safePullRequestUrl('javascript:alert(1)')).toBeNull()
    expect(safePullRequestUrl('javascript:alert(1)//a/b/pull/1')).toBeNull()
    expect(safePullRequestUrl('http://github.com/a/b/pull/1')).toBeNull()
    expect(safePullRequestUrl('https://github.com@evil.test/a/b/pull/1')).toBeNull()
    expect(safePullRequestUrl('https://github.com/a/b')).toBeNull()
    expect(safePullRequestUrl('https://github.com/a/b/pull/1?"><img src=x>')).toBeNull()
  })

  test('a pull request is named as its host writes it', () => {
    const name = (provider?: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket') => pullRequestName({ provider, repo: 'acme/shop', number: 12 })
    expect([name(), name('github'), name('bitbucket')]).toEqual(['acme/shop#12', 'acme/shop#12', 'acme/shop#12'])
    expect([name('gitlab'), name('azure_devops')]).toEqual(['acme/shop!12', 'acme/shop!12'])
  })

  test('what the page says of a Done item whose pull requests say something else', () => {
    const ref = (number: number, state: 'open' | 'draft' | 'merged' | 'closed', o: { back?: true; day?: number } = {}) => ({ repo: 'acme/shop', number, state, mergedAt: o.day ? `2026-09-${10 + o.day}T10:00:00.000Z` : null, ...(o.back ? { takesBack: true as const } : {}) })
    const open = { key: 'specs.prs.doneWithOpen' } as const
    expect(doneNote('done', [ref(1, 'open')])).toEqual(open)
    expect(doneNote('done', [ref(1, 'draft'), ref(2, 'merged', { day: 1 })])).toEqual(open)
    expect(doneNote('done', [ref(1, 'merged', { day: 1 })])).toBeNull()
    expect(doneNote('in_review', [ref(1, 'open')])).toBeNull()
    // a pull request that takes the change back: open, closed, merged, and the work merged again after it
    const work = ref(1, 'merged', { day: 1 })
    expect(doneNote('done', [work, ref(2, 'open', { back: true })])).toEqual({ key: 'specs.prs.doneMayBeTakenBack', pr: 'acme/shop#2' })
    expect(doneNote('done', [work, ref(2, 'closed', { back: true })])).toBeNull()
    expect(doneNote('done', [work, ref(2, 'merged', { back: true, day: 2 })])).toEqual({ key: 'specs.prs.doneTakenBack', pr: 'acme/shop#2' })
    expect(doneNote('done', [work, ref(2, 'merged', { back: true, day: 2 }), ref(3, 'merged', { day: 3 })])).toBeNull()
    expect(doneNote('done', [work, ref(2, 'merged', { back: true, day: 2 }), ref(3, 'open')])).toEqual({ key: 'specs.prs.doneTakenBack', pr: 'acme/shop#2' })
    expect(doneNote('in_progress', [work, ref(2, 'merged', { back: true, day: 2 })])).toBeNull()
  })

  test('the badge of an item whose change was taken back says so, until its work goes on', () => {
    const work = pr({ number: 1, state: 'merged', mergedAt: '2026-09-11T10:00:00.000Z' }).ref
    const back = pr({ number: 2, state: 'merged', mergedAt: '2026-09-12T10:00:00.000Z', takesBack: true }).ref
    expect(badgeParts([work, back])).toMatchObject({ ref: { number: 2 }, stateKey: 'specs.prs.takenBack', count: 2 })
    expect(badgeParts([work, { ...back, state: 'open', mergedAt: null }])).toMatchObject({ ref: { number: 1 }, stateKey: 'specs.prs.state.merged' })
    expect(badgeParts([work, back, pr({ number: 3, state: 'open' }).ref])).toMatchObject({ ref: { number: 3 }, stateKey: 'specs.prs.state.open' })
    expect(badgeParts([work, back, pr({ number: 3, state: 'merged', mergedAt: '2026-09-13T10:00:00.000Z' }).ref])!.stateKey).toBe('specs.prs.state.merged')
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

  test('a history entry that a pull request made names it and its host; others do not', () => {
    expect(pullRequestSource({ source: 'github', sourceRef: 'acme-dev/specs-demo#7' })).toEqual({ host: 'github', pr: 'acme-dev/specs-demo#7' })
    expect(pullRequestSource({ source: 'azure_devops', sourceRef: 'fabrikam/Web/shop!7' })).toEqual({ host: 'azure_devops', pr: 'fabrikam/Web/shop!7' })
    expect(pullRequestSource({ source: 'person', sourceRef: 'acme-dev/specs-demo#7' })).toBeNull()
    expect(pullRequestSource({ source: 'github', sourceRef: null })).toBeNull()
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

describe('the code of a work item', () => {
  const code = (status: WorkItemDetail['status'], link: PullRequestLink, canChange = false) =>
    render(<ItemCode item={workItem({ status, links: [{ kind: 'pull_request', ...link }] })} canChange={canChange} saving={false} now={now} isOpen={false} onDone={noop} onAdd={noop} onUnlink={noop} />)

  test('a <script> title shows as text with its state, checks, review, branch, author and origin', () => {
    const html = code('in_review', pr({ title: SCRIPT }), true)
    expect(html).not.toContain('<script')
    expect(textOf(html)).toContain(SCRIPT)
    const text = textOf(html)
    for (const words of ['acme-dev/specs-demo#7', 'Open', 'Checks: Passing', 'Review: Approved', 'nex-12-lockout', 'by octocat', 'Linked from a mention']) expect(text).toContain(words)
    expect(html).toContain('href="https://github.com/acme-dev/specs-demo/pull/7"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
    expect(html).toContain(`aria-label="${en('specs.prs.unlinkLabel', { pr: 'acme-dev/specs-demo#7' })}"`)
  })

  test('a pull request that takes the change back says so before its state', () => {
    const html = code('done', pr({ takesBack: true, state: 'merged', mergedAt: '2026-09-12T10:00:00.000Z', title: 'Revert "NEX-12 Lock the account"' }))
    expect(html).toContain('data-pr-takes-back="true"')
    expect(textOf(html)).toContain('Takes the change back · Merged')
    expect(textOf(html)).toContain('Done, but acme-dev/specs-demo#7 took its change back.')
    expect(code('done', pr({ state: 'merged' }))).not.toContain('data-pr-takes-back')
  })

  test('no Unlink without the right; an address that is no pull request is text', () => {
    const html = code('in_review', pr({ url: 'javascript:alert(1)' }))
    expect(html).not.toContain('data-item-rest-off')
    expect(html).not.toContain('href=')
  })

  test('a merge request of GitLab: its number with "!", and a link to its page', () => {
    const html = code('in_review', pr({ provider: 'gitlab', repo: 'acme/shop', number: 12, url: 'https://gitlab.com/acme/shop/-/merge_requests/12' }), true)
    expect(html).toContain('href="https://gitlab.com/acme/shop/-/merge_requests/12"')
    expect(html).toContain('data-pr="acme/shop!12"')
    expect(textOf(html)).toContain('acme/shop!12')
    expect(render(<PrBadge refs={[pr({ provider: 'gitlab', repo: 'acme/shop', number: 12 }).ref]} />)).toContain('aria-label="acme/shop!12, Open, Passing, Approved"')
  })

  test('checks that still ran when the pull request merged or closed are not called pending for ever', () => {
    const shown = (ref: Partial<PullRequestLink['ref']>) => textOf(code('done', pr(ref)))
    expect(shown({ state: 'open', checks: 'pending' })).toContain('Checks: Pending')
    expect(shown({ state: 'draft', checks: 'pending' })).toContain('Checks: Pending')
    expect(shown({ state: 'merged', checks: 'pending' })).not.toContain('Checks:')
    expect(shown({ state: 'closed', checks: 'pending' })).not.toContain('Checks:')
    expect(shown({ state: 'merged', checks: 'failing' })).toContain('Checks: Failing')
  })

  test('Not reachable since, and a link never read', () => {
    const stale = code('in_review', pr({ staleSince: '2026-12-02T08:00:00.000Z' }))
    expect(textOf(stale)).toContain('Not reachable since Dec 2, 2026')
    const unread = code('ready', pr({ title: null, state: null, checks: null, review: null, headRef: undefined, author: undefined, updatedAt: undefined }))
    expect(textOf(unread)).toContain('Not read yet')
  })

  test('"Done, with an open pull request"', () => {
    expect(textOf(code('done', pr({ state: 'open' })))).toContain('Done, with an open pull request')
    expect(code('done', pr({ state: 'merged' }))).not.toContain('data-pr-done-open')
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

  test('a repository of GitLab, Azure DevOps or Bitbucket: Re-scan, and why its comment cannot be written; nothing there is said of GitHub', () => {
    const view = (repositories: ProjectSettings['pullRequests']['repositories']) =>
      render(<PullRequestSettingsView settings={{ ...settings({ commentOnPr: true }, repositories), pullRequests: { lastDeliveryAt: null, repositories } }} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />)
    for (const provider of ['gitlab', 'azure_devops', 'bitbucket'] as const) {
      const alone = view([repo({ fullName: 'acme/platform/api', provider, canComment: false, backfilledAt: null })])
      const text = textOf(alone)
      expect(text).toContain('Nexgile cannot comment in acme/platform/api: the access token of the connection may not write there.')
      expect(text).toContain("No comment: the connection's access token may not write to it")
      expect(text).toContain('it asks the Git host every hour')
      expect(text).not.toContain('GitHub')
      expect(alone).toContain('data-pr-rescan=""')
      expect(textOf(view([repo({ provider, removed: true })]))).toContain('Not reachable: its connection can no longer read it')
    }
    // beside a GitHub repository, each is named with its own reason
    const both = textOf(view([repo({ fullName: 'acme/platform/api', provider: 'gitlab', canComment: false }), repo({ provider: 'github', canComment: false })]))
    expect(both).toContain('cannot comment on pull requests in acme-dev/specs-demo:')
    expect(both).toContain('cannot comment in acme/platform/api:')
    // GitHub tells of each change itself
    expect(textOf(view([repo({ provider: 'github' })]))).not.toContain('every hour')
  })

  test('a Git server that Nexgile only clones from has no pull requests to follow', () => {
    const html = render(<PullRequestSettingsView settings={settings({ commentOnPr: true }, [repo({ fullName: 'legacy/web', provider: 'generic', canComment: false, backfilledAt: null })])} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />)
    expect(textOf(html)).toContain('legacy/web Nexgile only clones from this Git server, so it has no pull requests to follow')
    expect(html).not.toContain('data-pr-rescan=""')
    expect(html).not.toContain('data-pr-no-comment')
  })

  test('no repository and no delivery yet', () => {
    const empty = { prSync: { moveItems: true, doneOnMerge: true, commentOnPr: false }, pullRequests: { lastDeliveryAt: null, repositories: [] } }
    const text = textOf(render(<PullRequestSettingsView settings={empty} canManage canRescan now={now} onToggle={() => {}} onRescan={() => {}} />))
    expect(text).toContain('No webhook delivery in the last 7 days')
    expect(text).toContain('Connect a repository')
  })
})

describe('the videos of runs (CWK-5)', () => {
  const now = { days: 90, pictureInPullRequest: true }
  test('only what was changed is sent, and a number that is none is not', () => {
    expect(videoChange({ days: '90', picture: true }, now)).toEqual({})
    expect(videoChange({ days: ' 30 ', picture: true }, now)).toEqual({ days: 30 })
    expect(videoChange({ days: '90', picture: false }, now)).toEqual({ pictureInPullRequest: false })
    expect(videoChange({ days: '365', picture: false }, now)).toEqual({ days: 365, pictureInPullRequest: false })
    for (const days of ['', '0', '366', '-1', '1.5', '1,5', '2,50', '1e', '5-', '1e2', 'abc', '9999999999']) expect(videoChange({ days, picture: false }, now)).toBeNull()
  })
  test('what is kept, what a shorter time does, and that the video is never in the pull request; read-only without the right', () => {
    const edit = render(<RunVideos settings={now} canManage onSave={async () => now} />)
    for (const words of ['Videos of runs', 'Days to keep a video', 'older videos are deleted within a day', 'Show the first picture in the pull request', 'Only in private repositories', 'The video itself is never put there.']) expect(textOf(edit)).toContain(words)
    expect(edit).toContain('value="90"')
    expect(edit).toContain('data-run-videos-save')
    const read = render(<RunVideos settings={{ days: 7, pictureInPullRequest: false }} canManage={false} onSave={async () => now} />)
    expect(read).toContain('value="7"')
    expect(read.match(/disabled=""/g)).toHaveLength(2)
    expect(read).not.toContain('data-run-videos-save')
  })
})
