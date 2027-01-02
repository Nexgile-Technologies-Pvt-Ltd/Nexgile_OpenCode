/** AUT-3 (#2350): what of a host's lists is news, by itself: the keys, what is compared with the last look, our own work, whose right counts, and what a loop is. */
import { describe, expect, test } from 'bun:test'
import { REPOSITORY_EVENT_TYPES, triggerFields } from '@nexgile/platform-client'
import { eventOfRepository } from '../look.ts'
import { isOfWriter, newsOfChecks, newsOfComments, newsOfDeployments, newsOfIssues, newsOfPulls, newsOfReleases, PULLS_SEEN_MAX, type PullsSeen } from '../news.ts'
import type { CheckNow, CommentNow, IssueNow, NewsHost, NewsPerson, PullNow, ReviewNow } from '../shape.ts'
import { newestOf } from '../try.ts'

const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 12, minute))
const mia: NewsPerson = { id: '1', login: 'mia', name: 'Mia Member', isProgram: false }
const eve: NewsPerson = { id: '2', login: null, name: 'Eve', isProgram: false }
const bot: NewsPerson = { id: '3', login: 'ci[bot]', name: null, isProgram: true }
const [A, B] = ['a'.repeat(40), 'b'.repeat(40)]
const pull = (more: Partial<PullNow> = {}): PullNow => ({
  number: 7, title: 'Fix the total', text: 'It was wrong', author: mia, base: 'main', head: 'fix/total', sha: A, labels: ['bug', 'Shop'], isDraft: false, state: 'open', isFromFork: false, link: 'https://git.example/7', openedAt: at(0), mergedAt: null, changedAt: at(0), reviews: null, ...more,
})
const review = (more: Partial<ReviewNow> = {}): ReviewNow => ({ id: 'r1', by: eve, said: 'changes_requested', text: 'Not yet', at: at(5), ...more })
const before = (seen: PullsSeen, minute = 10) => ({ at: at(minute), seen })
const typesOf = (o: Parameters<typeof newsOfPulls>[0]) => newsOfPulls(o).events.map((e) => e.type)

describe('pull requests', () => {
  test('the first look tells what has a time of its own, and remembers the rest', () => {
    const { events, seen } = newsOfPulls({ pulls: [pull({ isDraft: true })], before: null })
    expect(events).toEqual([expect.objectContaining({ type: 'pr_opened', key: 'pr_opened:7', at: at(0), title: 'Fix the total', by: mia, isByWriter: 'unless_told' })])
    expect(events[0]!.values).toEqual({ author: 'mia', title: 'Fix the total', text: 'It was wrong', base: 'main', head: 'fix/total', labels: ['bug', 'Shop'], draft: 'yes' })
    expect(events[0]!.fields).toEqual({ title: 'Fix the total', number: 7, author: 'mia', text: 'It was wrong', head: 'fix/total', base: 'main', commit: A, labels: 'bug, Shop', draft: true, link: 'https://git.example/7' })
    expect(seen).toEqual({ 7: { s: A, d: true } })
  })
  test('new commits and a draft: only against the last look, with its time, once for each commit', () => {
    const changed = newsOfPulls({ pulls: [pull({ sha: B, isDraft: true })], before: before({ 7: { s: A, d: false } }) })
    expect(changed.events.map((e) => [e.type, e.key, e.at])).toEqual([['pr_opened', 'pr_opened:7', at(0)], ['pr_updated', `pr_updated:7:${B}`, at(10)], ['pr_draft', `pr_draft:7:${B}`, at(10)]])
    expect(typesOf({ pulls: [pull({ sha: B, isDraft: true })], before: before(changed.seen) })).toEqual(['pr_opened'])
    // it left the draft behind: nothing that anybody waits for
    expect(typesOf({ pulls: [pull({ sha: B })], before: before(changed.seen) })).toEqual(['pr_opened'])
    // one that the last look did not know has nothing to be compared with
    expect(typesOf({ pulls: [pull({ sha: B })], before: before({}) })).toEqual(['pr_opened'])
    // a commit that is named by its beginning is the same one
    expect(typesOf({ pulls: [pull({ sha: A })], before: before({ 7: { s: A.slice(0, 12), d: false } }) })).toEqual(['pr_opened'])
    // the host does not say the commit now
    const unknown = newsOfPulls({ pulls: [pull({ sha: null })], before: before({ 7: { s: A, d: false } }) })
    expect([unknown.events.map((e) => e.type), unknown.seen]).toEqual([['pr_opened'], { 7: { s: A, d: false } }])
  })
  test('merged: whoever opened it; closed: nothing, and neither is remembered', () => {
    const merged = newsOfPulls({ pulls: [pull({ state: 'merged', mergedAt: at(20), isFromFork: true, sha: B })], before: before({ 7: { s: A, d: false } }) })
    expect(merged.events.map((e) => [e.type, e.key, e.at, e.isByWriter])).toEqual([['pr_opened', 'pr_opened:7', at(0), false], ['pr_merged', 'pr_merged:7', at(20), true]])
    expect(merged.seen).toEqual({})
    expect(typesOf({ pulls: [pull({ state: 'closed', openedAt: null, isDraft: true })], before: before({ 7: { s: B, d: false } }) })).toEqual([])
  })
  test('a pull request between two branches of the repository counts as of a writer, unless the host says that whoever asks for it may only read', () => {
    const of = (more: Partial<PullNow>) => newsOfPulls({ pulls: [pull({ sha: B, isDraft: true, ...more })], before: before({ 7: { s: A, d: false } }) }).events
    const counts = (more: Partial<PullNow>) => of(more).map((e) => [e.type, ...[true, false, null].map((told) => isOfWriter(e, told))])
    expect(counts({ author: eve })).toEqual([['pr_opened', true, false, true], ['pr_updated', true, false, true], ['pr_draft', true, false, true]])
    expect(counts({ author: eve, isFromFork: true })).toEqual([['pr_opened', true, false, false], ['pr_updated', true, false, false], ['pr_draft', true, false, false]])
    // a program that keeps the versions new pushed the branch itself
    expect(of({ author: bot }).map((e) => e.isByWriter)).toEqual([true, true, true])
    expect(of({ author: bot, isFromFork: true }).map((e) => e.isByWriter)).toEqual([false, false, false])
  })
  test('what the branches of our own threads do is no news; the same name in a fork is somebody else', () => {
    const ours = pull({ head: 'nexgile/thread-1', sha: B, isDraft: true, state: 'open' })
    expect(typesOf({ pulls: [ours], before: before({ 7: { s: A, d: false } }) })).toEqual([])
    expect(typesOf({ pulls: [{ ...ours, isFromFork: true }], before: null })).toEqual(['pr_opened'])
    // what a person says about it is
    expect(typesOf({ pulls: [{ ...ours, reviews: [review()] }], before: null })).toEqual(['review_given'])
  })
  test('a review with an id of its own; a comment of ours is none', () => {
    const { events } = newsOfPulls({ pulls: [pull({ openedAt: null, reviews: [review(), review({ id: 'r2', text: '<!-- nexgile-review --> Fine' })] })], before: null })
    expect(events.map((e) => [e.key, e.at, e.by, e.isByWriter, e.values.result, e.values.text, e.values.author, e.fields.author, e.fields.number])).toEqual([['review:r1', at(5), eve, false, 'changes_requested', 'Not yet', 'Eve', 'Eve', 7]])
  })
  test('a mark beside a name has neither id nor time: it is news when the last look saw another one', () => {
    const mark = (said: ReviewNow['said']) => pull({ openedAt: at(0), reviews: [review({ id: null, at: null, text: '', said })] })
    const news = (said: ReviewNow['said'], seen: PullsSeen | null) => newsOfPulls({ pulls: [mark(said)], before: seen && before(seen) }).events.filter((e) => e.type === 'review_given').map((e) => [e.key, e.at])
    expect(news('approved', { 7: { s: A, d: false, r: {} } })).toEqual([[`review:7:2:approved:${A}`, at(10)]])
    expect(news('approved', { 7: { s: A, d: false, r: { 2: 'changes_requested' } } })).toHaveLength(1)
    expect(news('approved', { 7: { s: A, d: false, r: { 2: 'approved' } } })).toEqual([])
    // nobody asked for the marks before, or there was no look: they may be old
    expect(news('approved', { 7: { s: A, d: false } })).toEqual([])
    expect(news('approved', null)).toEqual([])
    // the pull request is younger than the last look: so is its mark
    expect(newsOfPulls({ pulls: [{ ...mark('approved'), openedAt: at(11) }], before: before({}) }).events.map((e) => e.type)).toEqual(['pr_opened', 'review_given'])
    expect(newsOfPulls({ pulls: [mark('approved')], before: before({}) }).events.map((e) => e.type)).toEqual(['pr_opened'])
    // what was known stays when nobody asks now
    expect(newsOfPulls({ pulls: [pull()], before: before({ 7: { s: A, d: false, r: { 2: 'approved' } } }) }).seen).toEqual({ 7: { s: A, d: false, r: { 2: 'approved' } } })
  })
  test('what is kept before tasks are started: what is new is new once more with the same key, and the commits after it are an event of their own', () => {
    const [C, mark] = ['c'.repeat(40), [review({ id: null, at: null, text: '', said: 'approved' })]]
    const keys = (o: Parameters<typeof newsOfPulls>[0]) => newsOfPulls(o).events.map((e) => e.key)
    // nothing is new: nothing has to be kept
    expect(newsOfPulls({ pulls: [pull({ sha: B })], before: before({ 7: { s: A, d: false } }) }).first).toBeNull()
    // one that is there for the first time, with a word of somebody
    const fresh = newsOfPulls({ pulls: [pull({ openedAt: at(11), reviews: mark })], before: before({ 3: { s: A, d: true } }) })
    expect(fresh.first).toEqual({ 3: { s: A, d: true }, 7: { s: A, d: false, r: {}, f: { r: { '2:approved': A } } } })
    expect(fresh.seen).toEqual({ 3: { s: A, d: true }, 7: { s: A, d: false, r: { 2: 'approved' } } })
    const next = newsOfPulls({ pulls: [pull({ openedAt: at(11), reviews: mark, sha: B })], before: before(fresh.first!) })
    expect(next.events.map((e) => [e.key, e.at])).toEqual([['pr_opened:7', at(11)], [`pr_updated:7:${B}`, new Date(at(11).getTime() + 1)], [`review:7:2:approved:${A}`, at(10)]])
    expect(next.seen).toEqual({ 3: { s: A, d: true }, 7: { s: B, d: false, r: { 2: 'approved' } } })
    // it became a draft: the next look, and the one after that, tell of it with the commit of the first one
    const draft = newsOfPulls({ pulls: [pull({ sha: B, isDraft: true })], before: before({ 7: { s: A, d: false } }) })
    expect(draft.first).toEqual({ 7: { s: A, d: false, f: { d: B } } })
    const again = newsOfPulls({ pulls: [pull({ sha: C, isDraft: true })], before: before(draft.first!) })
    expect(again.events.map((e) => e.key)).toEqual(['pr_opened:7', `pr_updated:7:${C}`, `pr_draft:7:${B}`])
    expect(keys({ pulls: [pull({ sha: C, isDraft: true })], before: before(again.first!) })).toContain(`pr_draft:7:${B}`)
    expect(again.seen).toEqual({ 7: { s: C, d: true } })
    // the very first look: what was there before it is no news afterwards either
    const very = newsOfPulls({ pulls: [pull({ isDraft: true, reviews: mark })], before: null })
    expect(very.first).toEqual({ 7: { s: A, d: true, r: { 2: 'approved' } } })
    expect(keys({ pulls: [pull({ isDraft: true, reviews: mark })], before: before(very.first!) })).toEqual(['pr_opened:7'])
  })
  test('one that the list leaves out stays as it was known, and no more than 500 are kept, the newest', () => {
    const seen = Object.fromEntries(Array.from({ length: PULLS_SEEN_MAX }, (_, i) => [String(i + 1), { s: A, d: false }]))
    const next = newsOfPulls({ pulls: [pull({ number: 900 })], before: before(seen) }).seen
    expect([Object.keys(next).length, '900' in next, '1' in next, '2' in next]).toEqual([PULLS_SEEN_MAX, true, false, true])
  })
  test('ten that one person opens are a loop; the eleven of eleven people are not', () => {
    const subjects = [mia, mia, eve, null].map((author, i) => newsOfPulls({ pulls: [pull({ number: i, author })], before: null }).events[0]!.subject)
    expect(subjects).toEqual(['pr_opened:1', 'pr_opened:1', 'pr_opened:2', 'pr_opened:?'])
  })
})

describe('the others', () => {
  const comment = (more: Partial<CommentNow> = {}) => ({ id: '44', on: 'pull_request' as const, number: 7, title: 'Fix the total', text: 'Please add a test', by: eve, at: at(1), link: null, ...more })
  test('a comment of an issue and one of a pull request never have the same key, and a mark of ours is no news', () => {
    const [one, other, untitled] = newsOfComments([comment(), comment({ on: 'issue' }), comment({ id: '45', title: null })])
    expect([one!.key, other!.key, one!.subject, other!.subject, untitled!.title]).toEqual(['comment:44', 'comment:issue:44', 'pr:7', 'issue:7', '#7'])
    expect([one!.isByWriter, one!.by]).toEqual([false, eve])
    expect(newsOfComments([comment({ text: 'Done.\n<!-- nexgile-thread:1 -->' }), comment({ text: '[//]: # (nexgile-thread)' })])).toEqual([])
    expect(newsOfComments([comment({ text: 'nexgile-thread is a word' })])).toHaveLength(1)
  })
  test('checks: their result, their branch, whose they are, and what a loop is', () => {
    const check = (more: Partial<CheckNow> = {}): CheckNow => ({ id: '9', name: 'Tests', result: 'failed', branch: 'main', sha: A, number: 31, by: mia, at: at(1), link: null, isOfFork: false, ...more })
    const one = (more: Partial<CheckNow>, main: string | null = 'main') => newsOfChecks([check(more)], main)[0]!
    expect(one({})).toMatchObject({ key: 'ci:9', title: 'Tests: failed (main)', values: { result: 'failed', name: 'Tests', author: 'mia', branch: 'main' }, isByWriter: true, subject: null })
    expect(one({ by: bot }).subject).toBe('ci:main')
    expect(one({ branch: 'fix' }).subject).toBe('ci:fix')
    expect(one({ isOfFork: true }).isByWriter).toBe(false)
    // everybody can begin it with a comment: then the host is asked, but not about a program, which only who may write lets in
    expect([one({ isOfAnybody: true }), one({ isOfAnybody: true, by: bot }), one({ isOfAnybody: true, by: bot, isOfFork: true }), one({ isOfAnybody: true, by: null })].map((e) => e.isByWriter)).toEqual([false, true, false, false])
    const without = one({ branch: null, result: 'stopped' })
    expect([without.title, 'branch' in without.values, without.subject]).toEqual([`Tests: was stopped (${A.slice(0, 12)})`, false, `ci:${A.slice(0, 12)}`])
    expect(one({ branch: null, sha: null }).title).toBe('Tests: failed')
    expect(newsOfChecks([check({ branch: 'nexgile/thread-4' })], 'main')).toEqual([])
  })
  test('releases and deployments are the work of people who may write', () => {
    expect(newsOfReleases([{ tag: 'v2', name: null, text: '', by: bot, at: at(1), link: null }])[0]).toMatchObject({ key: 'release:v2', title: 'v2', isByWriter: true, values: { tag: 'v2', title: 'v2', text: '', author: 'ci[bot]' }, fields: { text: null } })
    expect(newsOfDeployments([{ id: '5', environment: 'production', result: 'passed', branch: null, sha: A, by: null, at: at(1), link: null }])[0]).toMatchObject({ key: 'deployment:5', title: 'production: passed', isByWriter: true, subject: 'deployment:production', values: { environment: 'production', result: 'passed', author: '' } })
  })
  test('an issue, and a label that is put on: the label alone is what the filter reads, and an issue of ours is no news', () => {
    const issue: IssueNow = { number: 3, title: 'It is slow', text: 'Very', labels: ['bug', 'late'], author: eve, openedAt: at(1), link: null }
    const { 0: opened, 1: labelled, length } = newsOfIssues({ opened: [issue, { ...issue, number: 4, openedAt: null }, { ...issue, number: 5, text: '<!-- nexgile-issue -->' }], labelled: [{ id: '8', label: 'late', by: mia, at: at(2), issue }] })
    expect(length).toBe(2)
    expect(opened).toMatchObject({ key: 'issue_opened:3', isByWriter: false, by: eve, values: { labels: ['bug', 'late'] } })
    expect(labelled).toMatchObject({ key: 'issue_labeled:8', isByWriter: false, by: mia, values: { labels: ['late'], author: 'mia' }, fields: { label: 'late', labels: 'bug, late' } })
  })
})

test('"Try with the last one" stands on the newest open pull request, whatever its commit is called', async () => {
  const [older, newer] = [pull({ number: 7, openedAt: at(0), changedAt: at(0) }), pull({ number: 8, title: 'The newer one', openedAt: at(1), changedAt: at(1) })]
  for (const first of '0123456789abcdef') {
    const host = { pulls: async () => [older, { ...newer, sha: first + 'c'.repeat(39) }] } as unknown as NewsHost
    const found = await newestOf(host, 'pr_updated', 'main', at(20).getTime())
    expect(found, first).toMatchObject({ isMade: true, event: { type: 'pr_updated', title: 'The newer one' } })
  }
  // both moved in the same second, as a host without fractions of it says
  const same = { pulls: async () => [older, { ...newer, openedAt: at(0), changedAt: at(0) }] } as unknown as NewsHost
  expect(await newestOf(same, 'pr_updated', 'main', at(20).getTime())).toMatchObject({ event: { title: 'The newer one' } })
})

test('what a run gets of each event is what the list of triggers promises, with the same names', () => {
  const issue: IssueNow = { number: 3, title: 'It is slow', text: 'Very', labels: [], author: eve, openedAt: at(1), link: null }
  const events = [
    ...newsOfPulls({ pulls: [pull({ sha: B, isDraft: true, reviews: [review()] }), pull({ number: 8, state: 'merged', mergedAt: at(1) })], before: before({ 7: { s: A, d: false } }) }).events,
    ...newsOfComments([{ id: '1', on: 'issue', number: 3, title: null, text: 'x', by: mia, at: at(1), link: null }]),
    ...newsOfChecks([{ id: '1', name: 'Tests', result: 'failed', branch: null, sha: null, number: null, by: null, at: at(1), link: null, isOfFork: false }], 'main'),
    ...newsOfReleases([{ tag: 'v2', name: null, text: '', by: null, at: at(1), link: null }]),
    ...newsOfDeployments([{ id: '5', environment: 'production', result: 'passed', branch: null, sha: null, by: null, at: at(1), link: null }]),
    ...newsOfIssues({ opened: [issue], labelled: [{ id: '8', label: 'late', by: mia, at: at(2), issue }] }),
  ]
  expect(new Set(events.map((e) => e.type))).toEqual(new Set(REPOSITORY_EVENT_TYPES))
  for (const e of events) {
    const { type, fields } = eventOfRepository(e, { id: '0197a1b2-0000-7000-8000-000000000001', fullName: 'acme/shop', provider: 'gitlab' })
    // in the order in which the page and the guide name them
    expect([type, Object.keys(fields)]).toEqual([type, triggerFields(type)])
  }
})
