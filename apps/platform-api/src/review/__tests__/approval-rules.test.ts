/** Which pull requests a rule approves (PRQ-9): review/approvals/rules.ts and owners.ts. */
import { describe, expect, test } from 'bun:test'
import type { ApprovalWhy } from '@nexgile/platform-client'
import { bitbucketOwners, ownersAt } from '../approvals/owners.ts'
import { approvesFrom, DAY_MS, isGuarded, isOtherRule, judge, nextDay, pushersOf, watchDay, type Modes, type PullRequestSeen, type Pusher, type RuleToJudge } from '../approvals/rules.ts'

const SHA = 'a'.repeat(40)
const RULE: RuleToJudge = { paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10, state: 'approve' }
type File = PullRequestSeen['files'][number]
const file = (path: string, more: Partial<File> = {}): File => ({ path, previousPath: null, status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1,3 @@', without: null, ...more }) as File
const PLAIN: Modes = { before: '100644', after: '100644' }
const modesOf = (files: readonly File[], of: Record<string, Modes> = {}) => new Map(files.flatMap((f) => [f.previousPath, f.path].filter((p): p is string => p !== null)).map((p) => [p, of[p] ?? PLAIN]))
const check = (name: string, state: 'passed' | 'failed' | 'pending' | 'skipped', more = {}) => ({ name, state, url: null, ...more }) as PullRequestSeen['checks'][number]

const who = (login: string | null, id: string | null, isProgram = false): Pusher => ({ login, id, name: login ?? 'somebody', isProgram })
const [EDDIE, OLIVIA, VERSIONS] = [who('eddie', '7'), who('olivia', '8'), who('versions[bot]', '9', true)]

function pr(more: Partial<PullRequestSeen> = {}): PullRequestSeen {
  const files = more.files ?? [file('docs/guide.md')]
  return {
    headSha: SHA, isDraft: false, fork: false, author: { login: 'eddie', id: '7', name: 'Eddie Editor' } as PullRequestSeen['author'], isByProgram: false, authorMayWrite: true, us: { login: 'nexgile[bot]', accountId: null, isProgram: true }, usIsPerson: false, isReviewed: true,
    pushers: [EDDIE], hasOwnCommits: false, files, moreFiles: false, modes: modesOf(files), ownerOf: () => null, checks: [check('build', 'passed')], moreChecks: false, reviewers: [],
    review: { status: 'completed', headSha: SHA, counts: { must: 0, should: 0, note: 0, partly: 0 } as never, notRead: [], findings: [] }, ...more,
  }
}
const said = (p: Partial<PullRequestSeen>, rule: Partial<RuleToJudge> = {}): [string, ApprovalWhy | null, string | null] => {
  const j = judge({ ...RULE, ...rule }, pr(p))
  return [j.is, j.why, j.about]
}
const files = (...list: File[]) => ({ files: list, modes: modesOf(list) })
const FITS = ['fits', null, null] as [string, ApprovalWhy | null, string | null]

describe('the files of a pull request', () => {
  test('one that is small and where the rule says', () => {
    expect(said({})).toEqual(FITS)
    expect(judge(RULE, pr(files(file('docs/a.md', { additions: 30, deletions: 20 }))))).toMatchObject({ is: 'fits', files: 1, lines: 50 })
    expect(said(files(file('docs/a.md', { additions: 30, deletions: 21 })))).toEqual(['no', 'lines', '51'])
    expect(said(files(file('docs/a.md', { additions: 30 }), file('docs/b.md', { additions: 30 })))).toEqual(['no', 'lines', '62'])
  })

  test.each<[string, Partial<PullRequestSeen>, ApprovalWhy, string | null]>([
    ['one other file', files(file('docs/a.md'), file('src/a.ts')), 'path', 'src/a.ts'],
    ['a file that moves into the folder', files(file('docs/a.md', { status: 'renamed', previousPath: 'src/a.md' })), 'path', 'src/a.md'],
    ['a file that moves out of it', files(file('src/a.md', { status: 'renamed', previousPath: 'docs/a.md' })), 'path', 'src/a.md'],
    ['a folder of nearly that name', files(file('docs2/a.md')), 'path', 'docs2/a.md'],
    ['the name with other letters', files(file('Docs/a.md')), 'path', 'Docs/a.md'],
    ['no file', files(), 'no_files', null],
    ['a list that the host cuts', { moreFiles: true }, 'files_unknown', null],
    ['modes that nobody knows', { modes: null }, 'files_unknown', null],
    ['a file without a difference', files(file('docs/a.md', { without: 'too_large' as never })), 'no_difference', 'docs/a.md'],
    ['a picture', files(file('docs/a.png', { without: 'binary' })), 'binary', 'docs/a.png'],
    ['lines that the host does not count', files(file('docs/a.md', { additions: null })), 'no_difference', 'docs/a.md'],
    ['rules of an agent', files(file('docs/AGENTS.md')), 'guarded', 'docs/AGENTS.md'],
    ['a folder of a tool', files(file('docs/.vitepress/config.ts')), 'guarded', 'docs/.vitepress/config.ts'],
  ])('%s', (_name, p, why, about) => expect(said(p)).toEqual(['no', why, about]))

  test('more files than a small pull request has', () => {
    expect(said(files(...Array.from({ length: 51 }, (_, i) => file(`docs/${i}.md`, { additions: 0, deletions: 0 }))))).toEqual(['no', 'many_files', '51'])
    expect(said(files(...Array.from({ length: 50 }, (_, i) => file(`docs/${i}.md`, { additions: 1, deletions: 0 }))))).toEqual(FITS)
  })

  test('what a file is counts, not only what stands in it', () => {
    const one = (f: Partial<File>, m: Modes) => { const f1 = file('docs/a', f); return said({ files: [f1], modes: new Map([['docs/a', m]]) }) }
    expect(one({}, { before: '100644', after: '100755' })).toEqual(['no', 'mode', 'docs/a'])
    expect(one({ status: 'added' }, { before: null, after: '100755' })).toEqual(['no', 'mode', 'docs/a'])
    expect(one({ additions: 49, deletions: 0 }, { before: '100755', after: '100644' })).toEqual(['no', 'mode', 'docs/a'])
    expect(one({ status: 'added' }, { before: null, after: '120000' })).toEqual(['no', 'link', 'docs/a'])
    expect(one({}, { before: '120000', after: '120000' })).toEqual(['no', 'link', 'docs/a'])
    expect(one({ status: 'removed' }, { before: '120000', after: null })).toEqual(['no', 'link', 'docs/a'])
    expect(one({}, { before: '100644', after: '160000' })).toEqual(['no', 'submodule', 'docs/a'])
    expect(one({ status: 'added' }, { before: null, after: '100644' })).toEqual(FITS)
    expect(one({ status: 'removed' }, { before: '100644', after: null })).toEqual(FITS)
    // the newest commit does not have it, though nobody said that it went
    expect(one({}, { before: '100644', after: null })).toEqual(['no', 'no_difference', 'docs/a'])
    // an executable that stays one
    expect(one({}, { before: '100755', after: '100755' })).toEqual(FITS)
  })

  test('whatever has an owner is for that owner, also under the name that it had', () => {
    const ownerOf = (path: string) => (path === 'docs/law.md' ? '@legal' : null)
    expect(said({ ownerOf })).toEqual(FITS)
    expect(said({ ...files(file('docs/law.md')), ownerOf })).toEqual(['no', 'owner', 'docs/law.md'])
    expect(said({ ...files(file('docs/free.md', { status: 'renamed', previousPath: 'docs/law.md' })), ownerOf })).toEqual(['no', 'owner', 'docs/law.md'])
    expect(said({ ownerOf: null })).toEqual(['no', 'owners_unreadable', null])
  })

  test('a rule for everything does not open what says who may do what', () => {
    for (const path of ['CODEOWNERS', '.github/workflows/ci.yml', 'docs/CODEOWNERS', '.gitlab-ci.yml', 'azure-pipelines.yml', 'azure-pipelines-release.yml', 'Jenkinsfile', 'REVIEW.md', 'sub/CLAUDE.md', '.gitmodules', 'a/.env', '．github/x', 'docs/AGENTS.override.md', 'docs/Agent.md', 'CLAUDE.local.md', 'docs/renovate.json', 'tools/lint/action.yml', 'docs/build.gitlab-ci.yml', 'cloudbuild.yml']) {
      expect([path, isGuarded(path)]).toEqual([path, true])
      expect(said(files(file(path)), { paths: ['**'] })[0]).toBe('no')
    }
    for (const path of ['docs/a.md', 'src/codeowners.ts', 'a.b/c', 'docs/actions.yml', 'docs/gitlab-ci.yml.md', 'docs/agents.html']) expect([path, isGuarded(path)]).toEqual([path, false])
  })
})

describe('who opened it', () => {
  test.each<[string, Partial<PullRequestSeen>, Partial<RuleToJudge>, ApprovalWhy | null, string | null]>([
    ['our own account', { author: { login: 'Nexgile[bot]', id: null, name: null } as never }, {}, 'own', null],
    ['a person, with a commit of our agent', { hasOwnCommits: true }, {}, 'own', null],
    ['commits that nobody knows', { hasOwnCommits: null }, {}, 'commits_unknown', null],
    ['a fork', { fork: true }, {}, 'fork', null],
    ['nobody whom the host names', { author: null }, {}, 'author_unknown', null],
    ['somebody who left', { authorMayWrite: false }, {}, 'author_left', 'eddie'],
    ['somebody whom the rule does not name', {}, { authors: ['olivia', 'team-*'] }, 'author', 'eddie'],
    ['somebody whom it names', {}, { authors: ['Eddie'] }, null, null],
    ['another program', { isByProgram: true, author: { login: 'versions[bot]', id: '9', name: null } as never }, {}, 'author_program', 'versions[bot]'],
    ['another program, by a star', { isByProgram: true, author: { login: 'versions[bot]', id: '9', name: null } as never }, { authors: ['*'] }, 'author_program', 'versions[bot]'],
    ['another program, by its name', { isByProgram: true, author: { login: 'versions[bot]', id: '9', name: null } as never, pushers: [VERSIONS] }, { authors: ['versions'] }, null, null],
    ['an approval that would be a person\'s', { usIsPerson: true }, {}, 'us_person', 'nexgile[bot]'],
    ['nobody who could approve', { us: null }, {}, 'us_unknown', null],
    ['a draft', { isDraft: true }, {}, 'draft', null],
  ])('%s', (_name, p, rule, why, about) => expect(said(p, rule)).toEqual([why === null ? 'fits' : 'no', why, about]))
})

describe('who pushed to it', () => {
  const OF_EDDIE = { authors: ['eddie'] }
  test.each<[string, Partial<PullRequestSeen>, Partial<RuleToJudge>, ApprovalWhy | null, string | null]>([
    ['whoever opened it', {}, OF_EDDIE, null, null],
    ['whoever opened it, under a new name', { pushers: [who('eddie-new', '7')] }, OF_EDDIE, null, null],
    ['somebody else whom the rule names', { pushers: [EDDIE, OLIVIA] }, { authors: ['eddie', 'OLIVIA'] }, null, null],
    ['somebody else whom it does not name', { pushers: [EDDIE, OLIVIA] }, OF_EDDIE, 'pusher', 'olivia'],
    ['somebody else, for a rule for everybody', { pushers: [OLIVIA] }, {}, null, null],
    ['somebody with the name of the author and another number', { pushers: [who('eddie', '70')] }, { authors: ['ed*'] }, null, null],
    ['a person who pushes to the branch of a program', { isByProgram: true, author: VERSIONS, pushers: [VERSIONS, EDDIE] }, { authors: ['versions[bot]'] }, 'pusher', 'eddie'],
    ['a program by a star', { pushers: [EDDIE, VERSIONS] }, { authors: ['*'] }, 'pusher', 'versions[bot]'],
    ['a program by its name', { pushers: [EDDIE, VERSIONS] }, { authors: ['eddie', 'versions'] }, null, null],
    ['our own account', { pushers: [EDDIE, who('nexgile[bot]', '1', true)] }, { authors: ['eddie', 'nexgile'] }, 'own', null],
    ['an account without a login', { pushers: [who(null, '12')] }, { authors: ['*'] }, 'pusher', 'somebody'],
  ])('%s', (_name, p, rule, why, about) => expect(said(p, rule)).toEqual([why === null ? 'fits' : 'no', why, about]))

  test('nobody knows: it waits, unless something else says no', () => {
    expect(said({ pushers: null }, OF_EDDIE)).toEqual(['waits', 'pushers_unknown', null])
    expect(said({ pushers: null })).toEqual(FITS)
    expect(said({ pushers: null, ...files(file('src/a.ts')) }, OF_EDDIE)).toEqual(['no', 'path', 'src/a.ts'])
  })

  const sha = (sign: string) => sign.repeat(40)
  const [A, B, C, D, OLD] = [sha('a'), sha('b'), sha('c'), sha('d'), sha('0') + '1'] as [string, string, string, string, string]
  const push = (before: string | null, after: string, by: Pusher | null = EDDIE) => ({ before, after, by })
  const names = (...args: Parameters<typeof pushersOf>) => pushersOf(...args)?.map((p) => p.login) ?? null

  test('from the newest commit back to where the pull request begins', () => {
    expect(names([push(B, C), push(A, B, OLIVIA), push(null, A)], C, [A, B, C])).toEqual(['eddie', 'olivia'])
    // one push with all of them, on a commit that is not of the pull request
    expect(names([push(OLD, C)], C, [A, B, C])).toEqual(['eddie'])
    expect(names([push(null, C, OLIVIA)], C, [A, B, C])).toEqual(['olivia'])
  })
  test('what was thrown away does not count, and what stands again does', () => {
    expect(names([push(B, C), push(A, B, OLIVIA), push(null, A)], C, [C])).toEqual(['eddie'])
    expect(names([push(C, B), push(B, C), push(A, B, OLIVIA), push(null, A)], B, [A, B])).toEqual(['eddie'])
    expect(names([push(D, C, OLIVIA), push(C, D), push(A, C), push(null, A)], C, [A, C])).toEqual(['olivia'])
  })
  test('pushes to come, pushes that are missing and pushes of nobody leave it open', () => {
    expect(names([], C, [C])).toBeNull()
    expect(names([push(A, B)], C, [A, B, C])).toBeNull()
    expect(names([push(B, C), push(null, A)], C, [A, B, C])).toBeNull()
    expect(names([push(B, C), push(null, B, null)], C, [B, C])).toBeNull()
    expect(names([push(null, C, who(null, null))], C, [C])).toBeNull()
    // the newest push is not the one that the pull request was read at
    expect(names([push(C, D, OLIVIA), push(null, C)], C, [C])).toEqual(['eddie'])
  })
  test('a commit by its first twelve signs, and no fewer', () => {
    const short = (s: string) => s.slice(0, 12)
    expect(names([push(short(B), short(C)), push(short(OLD), short(B), OLIVIA)], C, [B, C])).toEqual(['eddie', 'olivia'])
    expect(names([push(null, C.slice(0, 7))], C, [C])).toBeNull()
    expect(names([push(null, '')], C, [C])).toBeNull()
  })
  test('ten thousand pushes there and back end', () => {
    const there = Array.from({ length: 10_000 }, (_, i) => (i % 2 === 0 ? push(A, B) : push(B, A)))
    expect(names(there, B, [A, B])).toBeNull()
  })
})

describe('the review', () => {
  const review = (more: object) => ({ review: { ...pr().review!, ...more } })
  const finding = (severity: 'must' | 'should' | 'note', status: 'open' | 'solved' | 'closed' = 'open') => ({ findings: [{ path: 'docs/a.md', severity, status }] })
  test('nothing that must or should be repaired', () => {
    expect(said(review(finding('must')))).toEqual(['no', 'finding', 'docs/a.md'])
    expect(said(review(finding('should')))).toEqual(['no', 'finding', 'docs/a.md'])
    expect(said(review(finding('note')))).toEqual(FITS)
    expect(said(review(finding('must', 'solved')))).toEqual(FITS)
    // somebody said that it is no problem: then a person approves too
    expect(said(review(finding('must', 'closed')))).toEqual(['no', 'finding_closed', 'docs/a.md'])
  })
  test('of this commit, over, and of every line', () => {
    expect(said({ review: null })).toEqual(['waits', 'review_waits', null])
    expect(said(review({ headSha: 'b'.repeat(40) }))).toEqual(['waits', 'review_waits', null])
    expect(said(review({ status: 'running' }))).toEqual(['waits', 'review_waits', null])
    for (const status of ['failed', 'canceled', 'skipped']) expect(said(review({ status }))).toEqual(['no', 'not_reviewed', null])
    expect(said({ isReviewed: false })).toEqual(['no', 'not_reviewed', null])
    expect(said(review({ notRead: [{ path: 'docs/big.md', why: 'too_large' }] }))).toEqual(['no', 'not_read', 'docs/big.md'])
    expect(said(review({ notRead: [{ path: 'docs/old.md', why: 'removed' }] }))).toEqual(FITS)
    expect(said(review({ counts: { must: 0, should: 0, note: 0, partly: 1 } }))).toEqual(['no', 'not_read', null])
    // a review from before that was counted
    expect(said(review({ counts: { must: 0, should: 0, note: 0 } }))).toEqual(['no', 'not_read', null])
  })
  test('a person who asked for changes is not passed over', () => {
    expect(said({ reviewers: [{ login: 'olivia', id: '3', name: null, state: 'changes_requested' }] as never })).toEqual(['no', 'changes_requested', 'olivia'])
    expect(said({ reviewers: [{ login: 'olivia', id: '3', name: null, state: 'commented' }] as never })).toEqual(FITS)
  })
})

describe('the checks', () => {
  test.each<[string, PullRequestSeen['checks'], string[], [string, ApprovalWhy | null, string | null]]>([
    ['one failed', [check('build', 'passed'), check('lint', 'failed')], [], ['no', 'check_failed', 'lint']],
    ['one was stopped', [check('build', 'passed'), check('lint', 'skipped', { isStopped: true })], [], ['no', 'check_failed', 'lint']],
    ['one runs', [check('build', 'pending')], [], ['waits', 'check_waits', 'build']],
    ['none', [], [], ['waits', 'no_checks', null]],
    ['our own alone', [check('Nexgile review', 'passed')], [], ['waits', 'no_checks', null]],
    ['skipped ones alone', [check('build', 'skipped')], [], ['waits', 'no_checks', null]],
    ['the one that the rule names is not there yet', [check('build', 'passed')], ['tests'], ['waits', 'check_missing', 'tests']],
    ['the one that the rule names was skipped', [check('build', 'passed'), check('tests', 'skipped')], ['tests'], ['no', 'check_failed', 'tests']],
    ['the one that the rule names passed', [check('tests', 'passed')], ['tests'], FITS],
    ['another in nearly the same name', [check('Tests', 'passed')], ['tests'], ['waits', 'check_missing', 'tests']],
  ])('%s', (_name, checks, named, expected) => expect(said({ checks }, { checks: named })).toEqual(expected))
  test('more checks than the host lists', () => expect(said({ moreChecks: true })).toEqual(['no', 'checks_unknown', null]))
  test('what will never fit does not wait for a check', () => expect(said({ checks: [], ...files(file('src/a.ts')) })[1]).toBe('path'))
})

test('of 2,000 made-up pull requests none fits that breaks a condition', () => {
  let seed = 20_261_231
  const random = () => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) / 2 ** 32)
  const wrong: Array<(p: PullRequestSeen) => Partial<PullRequestSeen>> = [
    (p) => files(...p.files, file('src/a.ts')), (p) => files(...p.files, file('docs/x.md', { previousPath: 'src/x.md', status: 'renamed' })), (p) => files(...p.files, file('docs/x.md', { additions: 60 })),
    (p) => ({ modes: new Map([...(p.modes ?? []), [p.files[0]!.path, { before: '100644', after: '120000' }]]) }), (p) => ({ modes: new Map([...(p.modes ?? []), [p.files[0]!.path, { before: '100644', after: '100755' }]]) }),
    () => ({ ownerOf: () => '@team' }), () => ({ ownerOf: null }), () => ({ modes: null }), () => ({ fork: true }), () => ({ isDraft: true }), () => ({ hasOwnCommits: true }), () => ({ hasOwnCommits: null }), () => ({ us: null }), () => ({ usIsPerson: true }),
    () => ({ authorMayWrite: false }), () => ({ author: null }), () => ({ isByProgram: true }), () => ({ moreFiles: true }), () => ({ moreChecks: true }), () => ({ isReviewed: false }), () => ({ review: null }), () => ({ checks: [] }),
    (p) => ({ checks: [...p.checks, check('x', 'failed')] }), (p) => ({ checks: [...p.checks, check('x', 'pending')] }), (p) => ({ review: { ...(p.review ?? pr().review!), headSha: 'c'.repeat(40) } }), (p) => ({ review: { ...(p.review ?? pr().review!), status: 'failed' } }),
    (p) => ({ review: { ...(p.review ?? pr().review!), findings: [{ path: 'docs/a.md', severity: 'must', status: 'open' }] } }), () => ({ reviewers: [{ login: 'o', id: '1', name: null, state: 'changes_requested' }] as never }),
  ]
  let fitted = 0
  for (let i = 0; i < 2_000; i++) {
    let p = pr(files(...Array.from({ length: 1 + Math.floor(random() * 5) }, (_, n) => file(`docs/${n}/${Math.floor(random() * 9)}.md`, { additions: Math.floor(random() * 5), deletions: Math.floor(random() * 5) }))))
    if (judge(RULE, p).is === 'fits') fitted++
    for (let n = 1 + Math.floor(random() * 3); n > 0; n--) p = { ...p, ...wrong[Math.floor(random() * wrong.length)]!(p) }
    const j = judge(RULE, p)
    expect([i, j.is === 'fits', j.why === null]).toEqual([i, false, false])
  }
  expect(fitted).toBe(2_000)
})

test('the days of watching, and the day of the limit', () => {
  const since = new Date('2027-03-01T10:30:00Z')
  expect(approvesFrom(since).toISOString()).toBe('2027-03-15T10:30:00.000Z')
  expect([0, DAY_MS - 1, DAY_MS, 14 * DAY_MS].map((ms) => watchDay(since, since.getTime() + ms))).toEqual([1, 1, 2, 15])
  expect(watchDay(since, since.getTime() - DAY_MS)).toBe(1)
  expect(nextDay(Date.parse('2027-03-01T23:59:59Z')).toISOString()).toBe('2027-03-02T00:00:00.000Z')
  expect(isOtherRule(RULE, { ...RULE, paths: ['docs/**'] })).toBe(false)
  expect(isOtherRule({ ...RULE, checks: ['a', 'b'] }, { ...RULE, checks: ['b', 'a'] })).toBe(false)
  for (const more of [{ paths: ['**'] }, { maxLines: 51 }, { authors: ['x'] }, { checks: ['x'] }, { maxPerDay: 11 }]) expect(isOtherRule(RULE, { ...RULE, ...more })).toBe(true)
})

describe('the owners of the code', () => {
  const host = (texts: Record<string, string | null>) => ({ readFileAt: async (_r: unknown, _c: unknown, path: string) => { const text = texts[path]; return text === null || text === undefined ? null : ({ bytes: new TextEncoder().encode(text) } as never) } })
  const entries = (texts: Record<string, string | null>, mode = '100644') => Object.keys(texts).map((path) => ({ path, type: 'blob', mode, sha: SHA, size: 1 })) as never
  const owners = (texts: Record<string, string | null>, mode?: string, syntax: 'github' | 'gitlab' = 'github') => ownersAt(host(texts) as never, {} as never, SHA, entries(texts, mode), syntax)

  test('of every place at once', async () => {
    const of = (await owners({ '.github/CODEOWNERS': 'docs/law/ @legal\n', CODEOWNERS: '*.sql @data\n', '.bitbucket/CODEOWNERS': 'docs/price.md @@sales\n' }))!
    expect(['docs/law/a.md', 'x/y.sql', 'docs/price.md', 'docs/a.md'].map((p) => of(p) !== null)).toEqual([true, true, true, false])
    expect((await owners({}))!('docs/a.md')).toBeNull()
  })
  test('one that cannot be read says so', async () => {
    expect(await owners({ CODEOWNERS: null })).toBeNull()
    expect(await owners({ CODEOWNERS: '* @a\n' }, '120000')).toBeNull()
  })
  test('the file of Bitbucket', () => {
    const of = bitbucketOwners('# who\n@@@Docs @anna @ben\nCODEOWNERS.destination_branch_pattern main\ndocs/** @@Docs\n!docs/free.md\n"my file.txt" anna@example.test\n')!
    expect(['docs/free.md', 'docs/a/b.md', 'my file.txt', 'src/a.ts'].map((p) => of(p) !== null)).toEqual([true, true, true, false])
  })
})
