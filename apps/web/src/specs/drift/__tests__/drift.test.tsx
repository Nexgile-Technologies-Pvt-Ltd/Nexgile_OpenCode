/**
 * SAG-06 step 7: the "Drift checks" tab (its words, the read-only view, the list's rows and Retry) and the spec page's
 * `?drift=<id>` address.
 */
import { describe, expect, test } from 'bun:test'
import type { DifferenceChecks, DriftCheck, DriftSettings } from '@nexgile/platform-client'
import { AfterMergesView } from '../AfterMerges'
import { checksWith, DriftSettingsView, type DriftSettingsViewProps } from '../DriftSettings'
import { countsWords, driftFilterOf, linkedCheckOf, pullRequestLabel, reasonWords, safeGitHubUrl, shortSha, stateTone, stateWords } from '../model'
import { daysOf, NobodyAnswers } from '../NobodyAnswers'
import { driftSuggestionsPath } from '../../paths'
import { en, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'

const NOW = Date.parse('2026-12-03T12:00:00.000Z')
const SHA = '0123456789abcdef0123456789abcdef01234567'
const SCRIPT = '<script>alert(1)</script>'
let n = 0xd00
const id = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`

function check(overrides: Partial<DriftCheck> = {}): DriftCheck {
  return {
    id: id(),
    repository: { id: '00000000-0000-4000-8000-0000000000f1', fullName: 'acme-dev/specs-demo' },
    pullRequest: { number: 12, url: 'https://github.com/acme-dev/specs-demo/pull/12' },
    headSha: SHA,
    status: 'completed',
    conclusion: 'neutral',
    reason: null,
    counts: { items: 2, matches: 1, partial: 0, differs: 1, notAddressed: 0, specUpdates: 1, unexpected: 0, suggestions: 2 },
    checkRunUrl: 'https://github.com/acme-dev/specs-demo/runs/7',
    jobId: '00000000-0000-4000-8000-0000000000e1',
    retryable: false,
    createdAt: '2026-12-03T11:58:00.000Z',
    completedAt: '2026-12-03T11:59:00.000Z',
    ...overrides,
  }
}

const SETTINGS: DriftSettings = {
  checks: 'linked_prs',
  conclusionOnDifference: 'neutral',
  secondAfterDays: 3,
  adminsAfterDays: 7,
  timeZone: 'UTC',
  comment: false,
  forkPullRequests: false,
  responsible: { userId: '00000000-0000-4000-8000-0000000000b1', displayName: 'Ann Owner', canSuggest: true },
}

function props(overrides: Partial<DriftSettingsViewProps> = {}): DriftSettingsViewProps {
  return { projectId: 'p', settings: SETTINGS, checks: [check()], hasMore: false, canManage: true, now: NOW, onChange: () => undefined, onRetry: () => undefined, onMore: () => undefined, reviewHref: (id, to) => driftSuggestionsPath('acme-dev', 'NEX', id, to), ...overrides }
}

describe('when nobody answers (DFT-5)', () => {
  const form = { second: { on: true, days: '3' }, admins: { on: true, days: '7' }, timeZone: 'UTC' }

  test('only what was changed is sent; a step that is off is null, and its number is not looked at', () => {
    expect(daysOf(form, SETTINGS)).toEqual({ change: {}, faults: [] })
    expect(daysOf({ ...form, second: { on: true, days: ' 5 ' } }, SETTINGS)).toEqual({ change: { secondAfterDays: 5 }, faults: [] })
    expect(daysOf({ ...form, admins: { on: false, days: 'x' }, timeZone: 'Europe/Berlin' }, SETTINGS)).toEqual({ change: { adminsAfterDays: null, timeZone: 'Europe/Berlin' }, faults: [] })
    expect(daysOf({ ...form, second: { on: false, days: '' } }, { ...SETTINGS, secondAfterDays: null })).toEqual({ change: {}, faults: [] })
    expect(daysOf(form, { ...SETTINGS, adminsAfterDays: null })).toEqual({ change: { adminsAfterDays: 7 }, faults: [] })
  })

  test('a number that no step takes is wrong, and the first and the last one are not', () => {
    const second = (days: string) => daysOf({ ...form, second: { on: true, days } }, SETTINGS)
    for (const days of ['', ' ', '0', '31', '-1', '2.5', '2,5', '1,500', '5-', '1e', '1e1', 'three']) expect([days, second(days)]).toEqual([days, { change: {}, faults: ['second'] }])
    for (const days of ['1', '30', '030', '0005']) expect([days, second(days)]).toEqual([days, { change: { secondAfterDays: Number(days) }, faults: [] }])
    expect(second('٥').change).toEqual({ secondAfterDays: 5 })
    const admins = (days: string) => daysOf({ ...form, admins: { on: true, days } }, SETTINGS)
    expect([admins('60').change, admins('61').faults]).toEqual([{ adminsAfterDays: 60 }, ['admins']])
  })

  test('who manages the project changes them, the others read them', () => {
    const edit = render(<NobodyAnswers settings={SETTINGS} canManage onSave={async () => SETTINGS} />)
    expect(textOf(edit)).toStartWith('When nobody answers One person is asked which side of a difference is right.')
    expect(edit).toContain('data-drift-days-save')
    expect(edit.match(/ disabled=""/g)).toHaveLength(1) // Save, while nothing is changed
    const read = render(<NobodyAnswers settings={{ ...SETTINGS, secondAfterDays: null, timeZone: 'America/New_York' }} canManage={false} onSave={async () => SETTINGS} />)
    expect(read).not.toContain('data-drift-days-save')
    expect(read).not.toContain('data-drift-days="second"')
    expect(read.match(/ disabled=""/g)).toHaveLength(4) // two steps, one number, the zone
    expect(read).toMatch(/<option value="America\/New_York" selected="">America\/New York<\/option>/)
  })
})

describe('the words of a check', () => {
  test('every reason the server writes has its sentence; an unknown code is named as what support asks for', () => {
    const words = (reason: string) => {
      const w = reasonWords(reason)!
      return en(w.key, w.values)
    }
    expect(words('hourly_limit')).toBe('Skipped: this repository reached its hourly limit of drift checks.')
    expect(words('turned_off')).toBe('Drift checks are turned off for now.')
    expect(words('responsible_missing')).toContain('Set who drift checks are attributed to')
    expect(words('github_access_lost')).toContain('GitHub refused the update')
    expect(words('github_unavailable')).toBe('GitHub did not answer: use Retry.')
    expect(words('feature_disabled')).toContain('Agent drafting is turned off')
    expect(words('cost_limit')).toContain('daily cost limit')
    expect(words('jobs_limit')).toContain('daily limit of agent jobs')
    expect(words('could_not_run:timeout')).toBe(en('specs.agent.errors.timeout'))
    expect(words('could_not_run:checkout_failed')).toContain('the code that is to be merged')
    expect(words('could_not_run:no_verdict')).toContain('the agent answered without a result')
    expect(words('could_not_run:target_gone')).toContain('the pull request was closed')
    expect(words('could_not_run:something_new')).toBe('The drift check could not run. The code of the error, for support: something_new.')
    expect(words('something_new')).toBe('The drift check could not run. The code of the error, for support: something_new.')
    // QAL-1: refused before an agent began
    expect(words('could_not_run:agent_not_ready')).toBe('The agent has no AI connection to work with. An Owner or Admin can set one up under Settings, AI.')
    for (const code of ['forbidden', 'rate_limited', 'unavailable']) expect(words(`could_not_run:${code}`)).not.toContain(code)
    expect(reasonWords(null)).toBeNull()
    for (const reason of ['hourly_limit', 'turned_off', 'responsible_missing', 'github_access_lost', 'github_unavailable', 'feature_disabled', 'cost_limit', 'jobs_limit', 'could_not_run:x', 'urgent_fix', 'urgent_blocked']) {
      expect(words(reason)).not.toBe(reasonWords(reason)!.key)
    }
  })

  test('the state is the conclusion once completed, else the status; each has words', () => {
    expect(en(stateWords(check()).key)).toBe('Neutral')
    expect(en(stateWords(check({ conclusion: 'success' })).key)).toBe('Success')
    expect(en(stateWords(check({ conclusion: 'failure' })).key)).toBe('Failure')
    for (const status of ['queued', 'running', 'canceled', 'skipped', 'stale'] as const) {
      const w = stateWords(check({ status, conclusion: null }))
      expect(en(w.key)).not.toBe(w.key)
    }
    expect(en(stateWords(check({ status: 'stale', conclusion: 'neutral' })).key)).toBe('GitHub not updated')
  })

  test('tones: success good, a difference or a stale row stands out, a reason or a cancel is muted', () => {
    expect(stateTone(check({ conclusion: 'success' }))).toBe('good')
    expect(stateTone(check())).toBe('attention')
    expect(stateTone(check({ conclusion: 'failure' }))).toBe('attention')
    expect(stateTone(check({ status: 'stale' }))).toBe('attention')
    expect(stateTone(check({ reason: 'could_not_run:timeout', counts: null }))).toBe('muted')
    expect(stateTone(check({ conclusion: 'cancelled' }))).toBe('muted')
    expect(stateTone(check({ status: 'queued', conclusion: null }))).toBe('muted')
  })

  test('counts: "1 of 2 items match" first, then what is not zero', () => {
    const words = countsWords(check().counts)!.map(w => en(w.key, w.values))
    expect(words).toEqual(['1 of 2 items match', '1 differs', '2 suggestions to review'])
    expect(countsWords({ items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 })!.map(w => en(w.key, w.values))).toEqual(['1 of 1 item matches'])
    expect(countsWords({ items: 3, matches: 0, partial: 1, differs: 0, notAddressed: 2, specUpdates: 0, unexpected: 1, suggestions: 1 })!.map(w => en(w.key, w.values))).toEqual([
      '0 of 3 items match',
      '1 partly matches',
      '2 not addressed',
      '1 suggestion to review',
      '1 change no item covers',
    ])
    expect(countsWords(null)).toBeNull()
  })

  test('#1732: suggestions that wait lead to the document, with only this check\'s; once decided the row says so', () => {
    const waiting = check({ toReview: { count: 1, specSlug: 'safer-lockout', document: 'requirements' } })
    const html = render(<DriftSettingsView {...props({ checks: [waiting] })} />)
    expect(textOf(html)).toContain('1 of 2 items match · 1 differs · 1 suggestion to review')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/s/safer-lockout/requirements?drift=${waiting.id}"`)
    const decided = render(<DriftSettingsView {...props({ checks: [check({ toReview: null })] })} />)
    expect(textOf(decided)).toContain('1 differs · 2 suggestions, all decided')
    expect(decided).not.toContain('data-drift-review')
    // an answer that does not say what waits keeps the check's own number
    const older = render(<DriftSettingsView {...props()} />)
    expect(textOf(older)).toContain('2 suggestions to review')
    expect(older).not.toContain('data-drift-review')
  })

  test('SYNC-6: the changed files no document covers come last, only when there are some (older checks have no count)', () => {
    const base = { items: 2, matches: 2, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
    expect(countsWords({ ...base, uncovered: 3 })!.map(w => en(w.key, w.values))).toEqual(['2 of 2 items match', '3 changed files no document covers'])
    expect(countsWords({ ...base, uncovered: 1 })!.map(w => en(w.key, w.values))).toEqual(['2 of 2 items match', '1 changed file no document covers'])
    expect(countsWords({ ...base, uncovered: 0 })!.map(w => en(w.key, w.values))).toEqual(['2 of 2 items match'])
    expect(countsWords(base)!.map(w => en(w.key, w.values))).toEqual(['2 of 2 items match'])
  })

  test("IMP-2: files that should stay as they are while tests hold today's behaviour, only when there are some", () => {
    const base = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
    expect(countsWords({ ...base, heldChanges: 1 })!.map(w => en(w.key, w.values)).at(-1)).toBe('1 changed file should stay as it is')
    expect(countsWords({ ...base, heldChanges: 3 })!.map(w => en(w.key, w.values)).at(-1)).toBe('3 changed files should stay as they are')
    expect(countsWords({ ...base, heldChanges: 0 })).toHaveLength(1)
  })

  test('DFT-2: the differences between code and documents, with those that are counted only', () => {
    const base = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
    expect(countsWords({ ...base, differences: 1 })!.map(w => en(w.key, w.values))).toEqual(['1 of 1 item matches', '1 difference between code and documents'])
    expect(countsWords({ ...base, differences: 20, differencesLeft: 3 })!.map(w => en(w.key, w.values)).at(-1)).toBe('23 differences between code and documents')
    expect(countsWords({ ...base, differences: 0, differencesLeft: 0 })).toHaveLength(1)
  })

  test('the commit is shortened as GitHub does; only web links are drawn', () => {
    expect(shortSha(SHA)).toBe('0123456')
    expect(safeGitHubUrl('https://github.com/a/b/pull/1')).toBe('https://github.com/a/b/pull/1')
    expect(safeGitHubUrl('javascript:alert(1)')).toBeNull()
    expect(safeGitHubUrl('not a url')).toBeNull()
    expect(safeGitHubUrl(null)).toBeNull()
  })

  test('?drift=<id> on the spec page: an id only', () => {
    expect(driftFilterOf('?drift=0198F3A2-1111-7000-8000-000000000001')).toBe('0198f3a2-1111-7000-8000-000000000001')
    expect(driftFilterOf('?x=1&drift=0198f3a2-1111-7000-8000-000000000001')).toBe('0198f3a2-1111-7000-8000-000000000001')
    expect(driftFilterOf('')).toBeNull()
    expect(driftFilterOf('?drift=')).toBeNull()
    expect(driftFilterOf('?drift=1')).toBeNull()
    expect(driftFilterOf(`?drift=${encodeURIComponent(SCRIPT)}`)).toBeNull()
  })

  test('?check=<id> on the Drift checks tab (a check run\'s or commit status\'s "Details" link): an id only', () => {
    expect(linkedCheckOf('?check=0198F3A2-1111-7000-8000-000000000001')).toBe('0198f3a2-1111-7000-8000-000000000001')
    expect(linkedCheckOf('?drift=0198f3a2-1111-7000-8000-000000000001')).toBeNull()
    expect(linkedCheckOf('')).toBeNull()
    expect(linkedCheckOf('?check=1')).toBeNull()
    expect(linkedCheckOf(`?check=${encodeURIComponent(SCRIPT)}`)).toBeNull()
  })
})

describe('the Drift checks tab', () => {
  test('the four settings, who checks are attributed to, the advice, and a row per check', () => {
    const html = render(<DriftSettingsView {...props()} />)
    const text = textOf(html)
    for (const words of [
      'Check linked pull requests',
      'When the code and the spec differ',
      'Neutral: the check shows the differences without failing',
      'Failure: the check fails',
      'Comment on pull requests',
      'It is never posted on a public repository',
      'Check pull requests from forks',
      'attributed to Ann Owner',
      'Changing a setting makes you that person.',
      "don't make it a required status check",
      'acme-dev/specs-demo#12',
      '0123456',
      'Neutral',
      '1 of 2 items match · 1 differs · 2 suggestions to review',
      '1 minute ago',
      'Check run',
    ]) {
      expect(text).toContain(words)
    }
    expect(html.match(/role="switch"/g)).toHaveLength(3)
    expect(html).toContain('data-drift-setting="checks"')
    expect(html).toMatch(/aria-checked="true"[^>]*data-drift-setting="checks"/)
    expect(html).toMatch(/checked=""[^>]*data-drift-conclusion-option="neutral"|data-drift-conclusion-option="neutral"[^>]*checked=""/)
    expect(html).toContain('href="https://github.com/acme-dev/specs-demo/pull/12"')
    expect(html).toContain('href="https://github.com/acme-dev/specs-demo/runs/7"')
    expect(html).not.toContain('data-drift-retry')
    expect(html).not.toContain('disabled=""')
    expect(html).not.toContain('data-drift-responsible-missing')
  })

  test('a result is as old as itself: a check that was run again days after the commit was first checked', () => {
    const time = (over: Partial<DriftCheck>) => render(<DriftSettingsView {...props({ checks: [check(over)] })} />).match(/data-drift-time="">([^<]*)</)?.[1]
    expect(time({ createdAt: '2026-11-30T12:00:00.000Z', completedAt: '2026-12-03T11:59:00.000Z' })).toBe('1 minute ago')
    expect(time({ createdAt: '2026-12-03T11:58:00.000Z', completedAt: null, status: 'running', conclusion: null, counts: null })).toBe('2 minutes ago')
  })

  test('without project.manage the settings are read-only and there is no Retry', () => {
    const html = render(<DriftSettingsView {...props({ canManage: false, checks: [check({ status: 'stale', retryable: true, reason: 'github_unavailable' })] })} />)
    expect(html.match(/role="switch"[^>]*disabled=""|disabled=""[^>]*role="switch"/g)).toHaveLength(3)
    expect(html).toMatch(/<fieldset[^>]*disabled=""/)
    expect(html).toContain('data-drift-read-only')
    expect(html).not.toContain('data-drift-retry')
    expect(textOf(html)).not.toContain('Changing a setting makes you that person.')
    expect(textOf(html)).toContain('GitHub did not answer: use Retry.')
  })

  test('a stale check has Retry (labelled with its pull request); after it, Retry started', () => {
    const stale = check({ status: 'stale', retryable: true, reason: 'github_access_lost' })
    const html = render(<DriftSettingsView {...props({ checks: [stale] })} />)
    expect(html).toContain('data-drift-retry')
    expect(html).toContain('aria-label="Retry the GitHub update of acme-dev/specs-demo#12"')
    expect(textOf(html)).toContain('GitHub refused the update')
    const after = render(<DriftSettingsView {...props({ checks: [stale], retried: stale.id })} />)
    expect(after).toMatch(/disabled=""[^>]*data-drift-retry|data-drift-retry[^>]*disabled=""/)
    expect(textOf(after)).toContain('Retry started')
  })

  test('SYNC-6: a GitLab merge request reads group/project!iid, links to the merge request, has no check run, and its stale reasons and Retry say GitLab', () => {
    const repository = { id: '00000000-0000-4000-8000-0000000000f2', fullName: 'acme/platform/api', provider: 'gitlab' as const }
    const mr = check({ repository, pullRequest: { number: 3, url: 'https://gitlab.example.com/acme/platform/api/-/merge_requests/3' }, checkRunUrl: null })
    const html = render(<DriftSettingsView {...props({ checks: [mr] })} />)
    expect(textOf(html)).toContain('acme/platform/api!3')
    expect(html).toContain('href="https://gitlab.example.com/acme/platform/api/-/merge_requests/3"')
    expect(html).not.toContain('data-drift-run')
    expect(textOf(html)).toContain('On a GitLab merge request, the result is the commit status')
    const stale = check({ repository, pullRequest: mr.pullRequest, checkRunUrl: null, status: 'stale', retryable: true, reason: 'github_access_lost' })
    const staleHtml = render(<DriftSettingsView {...props({ checks: [stale] })} />)
    expect(staleHtml).toContain('aria-label="Retry the GitLab update of acme/platform/api!3"')
    expect(textOf(staleHtml)).toContain('GitLab refused the update')
    // the row itself never says GitHub
    const row = /<li[^>]*data-drift-check=[\s\S]*?<\/li>/.exec(staleHtml)![0]
    expect(textOf(row)).toContain('GitLab not updated')
    expect(textOf(row)).not.toContain('GitHub')
    expect(en(reasonWords('github_unavailable', 'gitlab')!.key)).toBe('GitLab did not answer: use Retry.')
    // the other reasons are the host's alike
    expect(reasonWords('hourly_limit', 'gitlab')).toEqual(reasonWords('hourly_limit'))
    expect(pullRequestLabel(check())).toBe('acme-dev/specs-demo#12')
  })

  test('RPO-3.2: an Azure DevOps pull request reads !number, links to its page, has no check run, and its stale reasons and Retry say Azure DevOps', () => {
    const repository = { id: '00000000-0000-4000-8000-0000000000f3', fullName: 'contoso/Fabrikam Fiber/Web Shop', provider: 'azure_devops' as const }
    const url = 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop/pullrequest/8'
    const pr = check({ repository, pullRequest: { number: 8, url }, checkRunUrl: null })
    const html = render(<DriftSettingsView {...props({ checks: [pr] })} />)
    expect(textOf(html)).toContain('contoso/Fabrikam Fiber/Web Shop!8')
    expect(html).toContain(`href="${url}"`)
    expect(html).not.toContain('data-drift-run')
    expect(textOf(html)).toContain('On an Azure DevOps pull request, the result is the status')
    const staleHtml = render(<DriftSettingsView {...props({ checks: [check({ repository, pullRequest: pr.pullRequest, checkRunUrl: null, status: 'stale', retryable: true, reason: 'github_access_lost' })] })} />)
    expect(staleHtml).toContain('aria-label="Retry the Azure DevOps update of contoso/Fabrikam Fiber/Web Shop!8"')
    const row = textOf(/<li[^>]*data-drift-check=[\s\S]*?<\/li>/.exec(staleHtml)![0])
    expect(row).toContain('Azure DevOps not updated')
    expect(row).toContain('Azure DevOps refused the update')
    expect(row).not.toMatch(/GitHub|GitLab/)
    expect(en(reasonWords('github_unavailable', 'azure_devops')!.key)).toBe('Azure DevOps did not answer: use Retry.')
    expect(reasonWords('hourly_limit', 'azure_devops')).toEqual(reasonWords('hourly_limit'))
    // RPO-4: Bitbucket's own words, and `#8` as Bitbucket writes it
    expect(en(reasonWords('github_unavailable', 'bitbucket')!.key)).toBe('Bitbucket did not answer: use Retry.')
    expect(en(stateWords({ status: 'stale', conclusion: null, repository: { provider: 'bitbucket' } }).key)).toBe('Bitbucket not updated')
    expect(pullRequestLabel(check({ repository: { ...repository, fullName: 'contoso/web', provider: 'bitbucket' } }))).toMatch(/^contoso\/web#\d+$/)
  })

  test('the check a "Details" link names is marked (aria-current) and no other', () => {
    const one = check()
    const two = check({ id: '0198f3a2-2222-7000-8000-000000000002', headSha: 'b'.repeat(40) })
    const html = render(<DriftSettingsView {...props({ checks: [one, two], linked: two.id })} />)
    const rows = [...html.matchAll(/<li[^>]*data-drift-check="([^"]+)"[^>]*>/g)].map(m => ({ id: m[1], current: m[0].includes('aria-current="true"'), linked: m[0].includes('data-drift-linked') }))
    expect(rows).toEqual([{ id: one.id, current: false, linked: false }, { id: two.id, current: true, linked: true }])
    // an id that is not in the list marks nothing
    expect(render(<DriftSettingsView {...props({ checks: [one], linked: two.id })} />)).not.toContain('aria-current')
  })

  test('a check that compared nothing shows its reason and no counts', () => {
    const html = render(<DriftSettingsView {...props({ checks: [check({ status: 'skipped', conclusion: 'skipped', reason: 'hourly_limit', counts: null, checkRunUrl: null })] })} />)
    expect(textOf(html)).toContain('Skipped: this repository reached its hourly limit of drift checks.')
    expect(html).not.toContain('data-drift-counts')
    expect(html).not.toContain('data-drift-run')
  })

  test('the person checks are attributed to can no longer suggest, or there is none: the tab says what to do', () => {
    const lost = render(<DriftSettingsView {...props({ settings: { ...SETTINGS, responsible: { ...SETTINGS.responsible!, canSuggest: false } } })} />)
    expect(lost).toContain('data-drift-responsible-missing')
    const none = render(<DriftSettingsView {...props({ settings: { ...SETTINGS, responsible: null } })} />)
    expect(textOf(none)).toContain('Nobody is set to attribute drift checks to.')
    expect(none).toContain('data-drift-responsible-missing')
    const removed = render(<DriftSettingsView {...props({ settings: { ...SETTINGS, responsible: { ...SETTINGS.responsible!, displayName: null } } })} />)
    expect(textOf(removed)).toContain('attributed to a removed account')
  })

  test('no check yet; Show more when there are more', () => {
    expect(textOf(render(<DriftSettingsView {...props({ checks: [] })} />))).toContain('No drift checks yet.')
    expect(render(<DriftSettingsView {...props({ hasMore: true })} />)).toContain('data-drift-more')
    expect(render(<DriftSettingsView {...props()} />)).not.toContain('data-drift-more')
  })

  test('repository names and links from the server stay text: no script, no javascript: link', () => {
    const html = render(<DriftSettingsView {...props({ checks: [check({ repository: { id: id(), fullName: SCRIPT }, pullRequest: { number: 3, url: 'javascript:alert(1)' }, checkRunUrl: 'javascript:alert(2)' })] })} />)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
    expect(textOf(html)).toContain(`${SCRIPT}#3`)
  })

  test('the words under a switch say what holds now', () => {
    const hint = (over: Partial<DriftSettings>, name: string) => new RegExp(`id="[^"]*-${name}-hint"[^>]*>([^<]*)<`).exec(render(<DriftSettingsView {...props({ settings: { ...SETTINGS, ...over } })} />))![1]
    expect(hint({ checks: 'linked_prs' }, 'checks')).toBe('On: each pull request that names a work item here gets a drift check.')
    expect(hint({ checks: 'off' }, 'checks')).toBe('Off: no pull request gets a drift check.')
    expect(hint({ forkPullRequests: true }, 'forks')).toStartWith('On: a pull request from a fork gets a drift check too')
    expect(hint({ forkPullRequests: false }, 'forks')).toStartWith('Off: a pull request from a fork gets no drift check')
  })

  test('after each merge: on, off, off for some, nothing to compare; who may switch it on, and what it says while nobody knows', () => {
    const checks: DifferenceChecks = { hasCode: true, pullRequests: true, merges: false, offer: { repositories: ['acme/shop'], isNew: false }, mayAnswer: true, people: [] }
    const view = (over: Partial<DifferenceChecks> | null, state: 'loading' | 'ready' | 'error' = 'ready') =>
      render(<AfterMergesView client={{ call: async () => ({}) } as never} org={{ orgId: id(), slug: 'acme' } as never} project={{ id: id(), key: 'NEX' } as never} now={{ state, checks: over && { ...checks, ...over }, problem: state === 'error' ? { key: 'specs.errors.generic' } : null, reload: () => {}, put: () => {} }} />)
    const off = view({})
    expect(off).toContain('data-drift-merges="off"')
    expect(off).toContain('href="/o/acme/specs/NEX/automations"')
    expect(textOf(off)).toContain('The automation “Compare code and documents” does this, one for each repository.')
    expect(textOf(off)).toContain('Off for acme/shop: code that changes on the main branch there is not compared with the documents.')
    expect(textOf(off)).toContain('Switch it on')
    expect(textOf(view({ offer: { repositories: ['a/1', 'a/2', 'a/3', 'a/4', 'a/5'], isNew: true } }))).toContain('Off for a/1, a/2, a/3, and 2 more')
    const on = view({ merges: true, offer: null })
    expect(on).toContain('data-drift-merges="on"')
    expect(textOf(on)).toContain('On: code that changes on the main branch is compared with the documents that belong to it.')
    // the other check is what the offer is about: this one is on all the same
    for (const one of [on, view({ merges: true, pullRequests: false })]) expect(one).not.toContain('<button')
    const none = view({ hasCode: false, offer: null })
    expect(none).toContain('data-drift-merges="none"')
    expect(textOf(none)).toContain('there is nothing to compare')
    // no document yet, or no automations in this organisation: it says that it is off, and offers nothing that would fail
    const nothing = view({ offer: null })
    expect(textOf(nothing)).toContain('Off: code that changes on the main branch is not compared with the documents.')
    expect(nothing).not.toContain('<button')
    const reader = view({ mayAnswer: false, people: ['Olivia Owner', 'Adam Admin'] })
    expect(textOf(reader)).toContain('Olivia Owner or Adam Admin can switch it on.')
    expect(reader).not.toContain('<button')
    expect(textOf(view({ mayAnswer: false }))).toContain('An Owner or Admin of the project can switch it on.')
    expect(view(null, 'loading')).toContain('data-specs-skeleton')
    expect(view(null, 'error')).toContain('role="alert"')
  })

  test('the settings turned off and the other choices show as such', () => {
    const html = render(<DriftSettingsView {...props({ settings: { ...SETTINGS, checks: 'off', conclusionOnDifference: 'failure', comment: true, forkPullRequests: true } })} />)
    expect(html).toMatch(/aria-checked="false"[^>]*data-drift-setting="checks"/)
    expect(html).toMatch(/aria-checked="true"[^>]*data-drift-setting="comment"/)
    expect(html).toMatch(/aria-checked="true"[^>]*data-drift-setting="forkPullRequests"/)
    expect(html).toMatch(/checked=""[^>]*data-drift-conclusion-option="failure"|data-drift-conclusion-option="failure"[^>]*checked=""/)
  })
})

describe('the AI provider refuses', () => {
  test('of several checks that could not run the newest one says why to an owner, once', async () => {
    const failed = (reason: string) => check({ status: 'stale', conclusion: null, reason, createdAt: minutesAgo(3), completedAt: minutesAgo(2) })
    const shown = (checks: DriftCheck[]) => renderRefused(<DriftSettingsView {...props({ projectId: REFUSED_PROJECT, checks })} />)
    const [first, second] = [failed('could_not_run:turn_failed'), failed('could_not_run:turn_failed')]
    const html = await shown([failed('could_not_run:timeout'), first, second])
    expect(refusals(html)).toBe(1)
    expect(html.indexOf('data-connection-trouble')).toBeGreaterThan(html.indexOf(`data-drift-check="${first.id}"`))
    expect(html.indexOf('data-connection-trouble')).toBeLessThan(html.indexOf(`data-drift-check="${second.id}"`))
    expect(refusals(await shown([failed('could_not_run:timeout'), check()]))).toBe(0)
  })
})

describe('the checks read again', () => {
  const many = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => check({ id: `c${from + i}` }))
  const ids = (shown: { checks: readonly DriftCheck[] }) => shown.checks.map((one) => one.id).join()
  test('older ones that somebody asked for with "Show more" stay below the newest page', () => {
    const page = { items: many(0, 3), nextCursor: 'first' }
    expect(checksWith(null, page)).toEqual({ checks: page.items, nextCursor: 'first' })
    const shown = { checks: many(1, 6), nextCursor: 'second' }
    const next = checksWith(shown, page)
    expect(ids(next)).toBe('c0,c1,c2,c3,c4,c5')
    expect(next.nextCursor).toBe('second')
    // nothing older was shown, and a page that nothing shown is on any more
    expect(checksWith({ checks: many(1, 3), nextCursor: 'x' }, page).nextCursor).toBe('first')
    expect(ids(checksWith({ checks: many(7, 9), nextCursor: 'x' }, page))).toBe('c0,c1,c2')
  })
})
