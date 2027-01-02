/** PRQ-2: what Settings, Git, Automatic review says and sends. The page with a server behind it is in apps/web/e2e/automatic-review.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { PlatformApiError, ReviewRepositoryBody, type ReviewOverviewRepository, type ReviewSettings } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { RepositoriesCard, type RepositoriesCardProps } from '../pages/automatic-review/RepositoriesCard'
import { Sums } from '../pages/automatic-review/NumbersCard'
import {
  bodyOf, closedPercent, fileMonths, fileName, formOf, formProblems, hasForks, holdsKey, isMatch, isOwnServer, languageChoices, linesOf, monthsSince, monthSums, nameOfRepository, rebasedForm, reviewSettingsProblem, whenWords, type ReviewForm,
} from '../pages/automatic-review/review-model'

const t = en as unknown as TFunction
const ID = '00000000-0000-4000-8000-0000000000b1'
const settingOf = (over: Partial<ReviewSettings> = {}): ReviewSettings => ({
  repositoryId: ID, isOn: true, forks: false, drafts: true, branches: [], authors: [], authorsNot: [], pathsNot: [], strictness: 'should', language: null, holdsMerge: false, limitPrUsd: null, limitDayUsd: null, limitMonthUsd: null, version: 3,
  changedAt: '2026-12-31T00:00:00.000Z', ...over,
})
const NONE = { pullRequests: 0, must: 0, should: 0, note: 0, solved: 0, closed: 0, mustSolved: 0, costUsd: 0 }
const repositoryOf = ({ settings, numbers, ...over }: Partial<Omit<ReviewOverviewRepository, 'settings' | 'numbers'>> & { settings?: Partial<ReviewSettings>; numbers?: Partial<typeof NONE> } = {}): ReviewOverviewRepository => ({
  repositoryId: ID, fullName: 'acme/shop-demo', provider: 'github', url: null, defaultBranch: 'main', settings: settingOf(settings), numbers: { ...NONE, ...numbers }, spentDayUsd: 0, spentMonthUsd: 0, limitReached: null, proposed: 0, start: { by: 'webhook', heardAt: null, lookedAt: null, everyMinutes: null }, missingRight: null, ...over,
})
const refusal = (details: Record<string, unknown>) => new PlatformApiError({ status: 409, code: 'conflict' as never, message: 'conflict', details } as never)

describe('a repository in the list', () => {
  test('is called by its last name, whatever stands before it', () => {
    expect(['acme/shop-demo', 'group/sub/übung 🚀', 'alone', 'acme/<b>'].map(nameOfRepository)).toEqual(['shop-demo', 'übung 🚀', 'alone', '<b>'])
    expect(nameOfRepository('acme/חנות')).toBe('\u2068חנות\u2069')
    expect(isMatch({ fullName: 'Acme/Shop-Demo' }, ' shop ')).toBe(true)
    expect(isMatch({ fullName: 'Acme/Shop-Demo' }, 'invoice')).toBe(false)
  })

  test('says when a pull request is reviewed, and what is left out', () => {
    const words = (over: Partial<ReviewSettings>) => { const { main, more } = whenWords(settingOf(over), 'en', t); return [main, ...more] }
    expect(words({ isOn: false, branches: ['main'] })).toEqual(['Off'])
    expect(words({})).toEqual(['Each new commit'])
    expect(words({ drafts: false })).toEqual(['Not for drafts'])
    expect(words({ branches: ['main'], authors: ['mia', 'eddie'], authorsNot: ['*[bot]', 'a', 'b', 'c'], pathsNot: ['docs/**'], forks: true })).toEqual([
      'Each new commit', 'Only into main', 'Only of mia or eddie', 'Never of *[bot], a and 2 more', '1 path is never read', 'From forks too',
    ])
  })
})

describe('the form', () => {
  const form = (over: Partial<ReviewForm> = {}): ReviewForm => ({ ...formOf(settingOf()), ...over })

  test('sends what stands in it, and an empty field as no limit', () => {
    const saved = settingOf({ branches: ['main', 'release/*'], limitMonthUsd: 40, language: 'de', holdsMerge: true, strictness: 'must' })
    const { repositoryId: _r, changedAt: _c, ...rest } = saved
    expect(bodyOf(formOf(saved), saved.version)).toEqual(rest)
    // the platform takes it
    expect(ReviewRepositoryBody.parse(bodyOf(formOf(saved), 3))).toEqual(rest)
    expect(bodyOf(form({ branches: ' main \r\n\n release/* \nmain', limitDayUsd: ' 2.50 ', limitMonthUsd: '' }), 3)).toMatchObject({ branches: ['main', 'release/*'], limitDayUsd: 2.5, limitMonthUsd: null, limitPrUsd: null, language: null, version: 3 })
    // as a Chinese or Japanese keyboard writes it
    expect(bodyOf(form({ limitPrUsd: '１．５０' }), 3).limitPrUsd).toBe(1.5)
  })

  test('says what is wrong before it is sent', () => {
    const problems = (over: Partial<ReviewForm>) => Object.fromEntries(Object.entries(formProblems(form(over), 'en')).map(([field, p]) => [field, en(p.key, p.values)]))
    expect(problems({})).toEqual({})
    expect([problems({ limitPrUsd: '1,5' }), bodyOf(form({ limitPrUsd: '1,5' }), 3).limitPrUsd]).toEqual([{}, 1.5])
    expect(problems({ limitPrUsd: '1.500' })).toEqual({ limitPrUsd: '“1.500” can be read in two ways. Write 1500 or 1.5.' })
    expect(problems({ limitPrUsd: 'much', limitDayUsd: '0.05', limitMonthUsd: '200000' })).toEqual({
      limitPrUsd: 'Write an amount such as 40 or 2.50.', limitDayUsd: 'Write an amount from $0.10 to $100,000.', limitMonthUsd: 'Write an amount from $0.10 to $100,000.',
    })
    expect(problems({ limitPrUsd: '-1', limitDayUsd: '2.505', limitMonthUsd: 'viel' })).toMatchObject({ limitPrUsd: expect.any(String), limitDayUsd: expect.any(String), limitMonthUsd: expect.any(String) })
    expect(problems({ branches: Array.from({ length: 51 }, (_, i) => `b${i}`).join('\n') })).toEqual({ branches: 'At most 50 lines.' })
    expect(problems({ branches: Array.from({ length: 50 }, (_, i) => `b${i}`).join('\n'), pathsNot: 'x'.repeat(200) })).toEqual({})
    expect(problems({ pathsNot: 'x'.repeat(201) })).toEqual({ pathsNot: `“${'x'.repeat(39)}…” is too long. A line has at most 200 characters.` })
    expect(linesOf('a\u2028b')).toEqual(['a', 'b'])
  })

  test('keeps what this person changed when somebody else saved meanwhile, and takes the rest from them', () => {
    const before = settingOf({ limitMonthUsd: 40 })
    const now = settingOf({ limitMonthUsd: 60, drafts: false, strictness: 'must', version: 4 })
    const mine = { ...formOf(before), strictness: 'note' as const, pathsNot: 'docs/**' }
    expect(rebasedForm(mine, before, now)).toEqual({ ...formOf(now), strictness: 'note', pathsNot: 'docs/**' })
    // both wanted the same: nothing is left to change
    expect(rebasedForm({ ...formOf(before), drafts: false }, before, now)).toEqual(formOf(now))
  })

  test('offers languages by their names, and keeps one that it does not know', () => {
    const names = languageChoices('', 'en').map((l) => l.name)
    expect(names).toContain('German')
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')))
    expect(languageChoices('gsw', 'en').map((l) => l.code)).toContain('gsw')
  })
})

describe('the numbers', () => {
  const rows = [
    repositoryOf({ numbers: { pullRequests: 100, must: 40, should: 30, note: 10, solved: 60, closed: 5, mustSolved: 35, costUsd: 40.1 } }),
    repositoryOf({ numbers: { pullRequests: 48, must: 21, should: 10, note: 9, solved: 20, closed: 6, mustSolved: 19, costUsd: 12 } }),
    repositoryOf(),
  ]
  test('of the month are the sum over the repositories', () => {
    expect(monthSums(rows)).toMatchObject({ pullRequests: 148, must: 61, mustSolved: 54, closed: 11, found: 120, repositories: 2 })
    expect(textOf(render(<Sums repositories={rows} month="2026-12" isNow />))).toBe(
      'Reviewed this month 148 pull requests in 2 repositories Must be fixed 61 54 of them were repaired Closed as “not a problem” 9% the same kind is not written again Cost $52.10 US dollars, $0.35 for each pull request',
    )
    expect(textOf(render(<Sums repositories={[]} month="2026-11" isNow={false} />))).toBe('Reviewed in November 2026 0 pull requests in 0 repositories Must be fixed 0 0 of them were repaired Closed as “not a problem” 0% the same kind is not written again Cost $0.00 US dollars')
  })
  test('something is never said to be nothing', () => {
    expect([closedPercent({ closed: 0, found: 0 }), closedPercent({ closed: 1, found: 1000 }), closedPercent({ closed: 9, found: 100 }), closedPercent({ closed: 3, found: 3 })]).toEqual([0, 1, 9, 100])
  })
  test('the months since the first review, and the one that the address names', () => {
    expect(monthsSince(null, '2026-12', '2026-12')).toEqual(['2026-12'])
    expect(monthsSince('2026-10', '2027-01', '2027-01')).toEqual(['2027-01', '2026-12', '2026-11', '2026-10'])
    expect(monthsSince('2026-12', '2027-01', '2026-03')).toEqual(['2027-01', '2026-12', '2026-03'])
    expect(monthsSince('2020-01', '2027-01', '2027-01')).toHaveLength(14)
  })
  test('a file holds the month, or the twelve months to it', () => {
    expect(fileMonths('month', '2026-12')).toEqual({ from: '2026-12', to: '2026-12' })
    expect(fileMonths('year', '2027-01')).toEqual({ from: '2026-02', to: '2027-01' })
    expect(fileName('acme-dev', fileMonths('year', '2027-01'))).toBe('acme-dev-reviews-2026-02-2027-01.csv')
    expect(fileName('acme-dev', fileMonths('month', '2027-01'))).toBe('acme-dev-reviews-2027-01.csv')
  })
})

describe('the table', () => {
  const card = (over: Partial<RepositoriesCardProps> = {}) =>
    render(<RepositoriesCard repositories={[repositoryOf({ spentMonthUsd: 12.3, proposed: 1, settings: { limitMonthUsd: 40, holdsMerge: true } }), repositoryOf({ repositoryId: ID.replace('b1', 'b2'), fullName: 'acme/website', settings: { isOn: false } })]} canEdit gitPath="/o/acme/settings/git" busy={new Set()} problem={null} onPut={() => {}} onChange={() => {}} onRules={() => {}} {...over} />)

  test('has the settings of each repository, a switch and one button', () => {
    const html = card()
    // on a phone, where three columns have no room, the same stands under the time; a wide screen hides it there
    const narrow = 'Must and should Holds a merge $40 a month $12.30 used'
    expect(textOf(html)).toContain(`shop-demo GitHub · acme 1 line proposed for the rules of acme/shop-demo Each new commit ${narrow} Must and should $40 $12.30 used Change`)
    expect(textOf(html)).toContain('website GitHub · acme Off Switch on')
    expect(html).toContain('aria-label="Change: acme/shop-demo"')
    expect(html).toContain('aria-label="Switch on: acme/website"')
    // nobody holds back a merge with a review that is off
    expect(html.match(/<input[^>]*role="switch"[^>]*>/g)!.map((i) => [i.includes('checked=""'), i.includes('disabled=""')])).toEqual([[true, false], [false, true]])
  })
  test('has nothing to press for whoever only reads', () => {
    const html = card({ canEdit: false })
    expect(html).not.toContain('role="switch"')
    expect(html).not.toContain('data-review-change')
    expect(textOf(html)).toContain('$40 $12.30 used Yes')
    expect(textOf(html)).toContain('Owners and admins change it.')
  })
  test('says which limit is reached', () => {
    const at = (limitReached: 'day' | 'month') => textOf(card({ repositories: [repositoryOf({ limitReached, spentMonthUsd: 40, settings: { limitMonthUsd: 40, limitDayUsd: 5 } })] }))
    expect(at('month')).toContain('$40 $5 a day $40.00 used The limit is reached')
    expect(at('day')).toContain('The limit of today is reached')
  })
  describe('PRQ-3: other code hosts', () => {
    const start = (by: 'webhook' | 'look', everyMinutes: number | null) => ({ by, heardAt: null, lookedAt: null, everyMinutes })
    const row = (over: Parameters<typeof repositoryOf>[0], props: Partial<RepositoriesCardProps> = {}) => card({ repositories: [repositoryOf({ provider: 'gitlab', url: 'https://gitlab.com/acme/shop', ...over })], ...props })

    test('a server of the company is told from the host of everybody, and forks are asked for where they can be read', () => {
      const at = (provider: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket', url: string | null) => [isOwnServer({ provider, url }), hasForks({ provider, url })]
      expect(at('gitlab', 'https://gitlab.com/acme/shop')).toEqual([false, true])
      expect(at('gitlab', 'https://git.acme.test/code/acme/shop')).toEqual([true, true])
      expect(at('gitlab', null)).toEqual([false, true])
      expect(at('bitbucket', 'https://bitbucket.org/acme/shop')).toEqual([false, false])
      expect(at('bitbucket', 'https://git.acme.test/projects/ACME/repos/shop')).toEqual([true, true])
      expect(at('github', 'https://github.com/acme/shop')).toEqual([false, true])
      expect(textOf(row({ url: 'https://git.acme.test/acme/shop' }))).toContain('GitLab, own server · acme')
      expect(textOf(row({}))).toContain('GitLab · acme')
      expect(textOf(row({ provider: 'azure_devops', url: 'https://dev.azure.com/acme/web/_git/shop' }))).toContain('Azure DevOps · acme')
    })

    test('how a review begins: at once by the webhook, or by a look, with the way to the webhook', () => {
      const webhook = row({ start: start('webhook', 5) })
      expect(textOf(webhook)).toContain('At once: a webhook tells of new commits.')
      expect(webhook).not.toContain('href="/o/acme/settings/git"')
      const look = row({ start: start('look', 5) })
      expect(textOf(look)).toContain('Every 5 minutes Nexgile looks for new commits, because no webhook tells of them. Set up the webhook')
      expect(look).toContain('href="/o/acme/settings/git"')
      // who cannot set one up reads it without the way there
      const reader = row({ start: start('look', 5) }, { canEdit: false })
      expect(textOf(reader)).toContain('Every 5 minutes Nexgile looks')
      expect(reader).not.toContain('Set up the webhook')
      // GitHub's app always tells: nothing to say
      expect(row({ provider: 'github', start: start('webhook', null) })).not.toContain('data-review-start')
      // nor where the review is off
      expect(row({ start: start('look', 5), settings: { isOn: false } })).not.toContain('data-review-start')
    })

    test('a right that the connection lacks is named as its host calls it, and what the relay refuses says where to change it', () => {
      type Missing = NonNullable<ReviewOverviewRepository['missingRight']>
      const says = (missing: Omit<Missing, 'since'>, provider: ReviewOverviewRepository['provider'] = 'gitlab') => textOf(row({ provider, missingRight: { ...missing, since: '2026-12-31T00:00:00.000Z' } }))
      expect(says({ right: 'api', for: 'comments' })).toContain('GitLab did not take the comments. The connection needs: api. Open Git')
      expect(says({ right: 'Code (status)', for: 'status' }, 'azure_devops')).toContain('Azure DevOps did not take the check. The connection needs: Code (status). Open Git')
      expect(says({ right: 'read_api', for: 'read' })).toContain('GitLab does not let Nexgile read this repository. The connection needs: read_api.')
      expect(says({ right: 'relay:repository_not_listed', for: 'read' })).toContain('The file of the relay does not list this repository.')
      expect(says({ right: 'relay:push_not_allowed', for: 'comments' })).toContain('To write comments, it needs “push”.')
      expect(says({ right: 'relay:request_not_allowed', for: 'comments' })).toContain('Install its newest version.')
      // what the platform may name one day stays words, and no list's own property is read
      expect(says({ right: 'constructor', for: 'comments' })).toContain('The connection needs: constructor.')
      expect(row({ missingRight: { right: 'api', for: 'comments', since: '2026-12-31T00:00:00.000Z' } }, { canEdit: false })).not.toContain('href="/o/acme/settings/git"')
    })

    test('what stops a merge is said in the words of the host', () => {
      expect(['github', 'gitlab', 'azure_devops', 'bitbucket', 'constructor'].map(holdsKey).map((key) => en(key, { host: 'GitHub' }))).toEqual([
        expect.stringContaining('rule of the branch'), expect.stringContaining('Pipelines must succeed'), expect.stringContaining('policy of the branch'), expect.stringContaining('successful builds'), expect.stringContaining('rule of the branch'),
      ])
    })
  })
  test('says what to do first when there is none', () => {
    expect(textOf(card({ repositories: [] }))).toContain('No repository yet Connect one under Git first.')
    expect(textOf(card({ repositories: [], canEdit: false }))).toContain('You see a repository here once you can open a workspace with it.')
  })
})

test('a refusal has its own words, and the pull request that has the line already', () => {
  expect(reviewSettingsProblem(refusal({ reason: 'asked', url: 'https://github.com/acme/shop/pull/7' }))).toEqual({ key: 'web.settings.review.refused.asked', reason: 'asked', url: 'https://github.com/acme/shop/pull/7' })
  for (const reason of ['changed_meanwhile', 'access_lost', 'unavailable', 'too_large']) expect(en(reviewSettingsProblem(refusal({ reason })).key)).not.toContain('web.settings')
  expect(reviewSettingsProblem(refusal({ reason: 'constructor' })).reason).toBeUndefined()
})
