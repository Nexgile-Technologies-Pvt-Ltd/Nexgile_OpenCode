/**
 * DBR-3.2: what "Why?" beside a rule gathers of the changes of its code (collect.ts), against a runner, a Git host and a
 * ticket system made up here: which commits and texts are read, what each ticket is, what is not read twice, what is
 * missing when somebody does not answer, that nobody is named and no credential goes on; and what of a runner's answer is
 * taken for one (history-answer.ts).
 */
import { describe, expect, test } from 'bun:test'
import type { CodeHistoryAnswer, CodeHistoryChange } from '@nexgile/shared/protocol'
import type { GitHostClient, HostChangeText } from '../../repo-sync/git-host.ts'
import { answerOf, collectChanges, RULE_WHY_LIMITS, type CollectDeps, type FoundTicket, type RuleCode } from '../collect.ts'
import { historyAnswer } from '../history-answer.ts'

const sha = (n: number) => n.toString(16).padStart(40, '0')
const code = (o: Partial<RuleCode> = {}): RuleCode => ({
  repository: { id: 'c1', projectId: 'p1', gitRepositoryId: 'r1', installationId: 'i1', provider: 'github', fullName: 'acme/shop', owner: 'acme', name: 'shop', defaultBranch: 'main', specsRoot: null, steeringRoot: null, removed: false } as never,
  provider: 'github',
  htmlUrl: 'https://github.test/acme/shop',
  path: 'src/terms.ts',
  lineFrom: 2,
  lineTo: 2,
  commit: sha(1),
  ...o,
})
const change = (n: number, o: Partial<CodeHistoryChange> = {}): CodeHistoryChange => ({ commit: sha(n), date: new Date(Date.UTC(2020, 0, n)).toISOString(), how: 'changed', file: 'src/terms.ts', from: 2, to: 2, message: `Change ${n}`, difference: `+   2| x = ${n}`, ...o })
const history = (changes: CodeHistoryChange[], o: Partial<Extract<CodeHistoryAnswer, { state: 'answered' }>> = {}): CodeHistoryAnswer => ({ state: 'answered', changes, total: changes.length, passedOver: 0, end: 'first', comments: [], commentsCommit: null, people: [], ...o })
const pull = (o: Partial<HostChangeText> = {}): HostChangeText => ({ name: '#45', title: 'Pay within 37 days', body: 'The law says so.', url: 'https://github.test/acme/shop/pull/45', comments: [], people: [], ...o })

function world(o: { history?: (c: RuleCode) => CodeHistoryAnswer | null; pulls?: (sha: string) => HostChangeText[]; issues?: Record<string, HostChangeText>; tickets?: Record<string, FoundTicket>; host?: null } = {}) {
  const asked = { history: [] as string[], pulls: [] as string[], issues: [] as string[], tickets: [] as string[][] }
  const warned: Array<Record<string, unknown>> = []
  let now = 0
  const host: Pick<GitHostClient, 'pullRequestsOf' | 'readIssue'> = {
    async pullRequestsOf(_ref, commit) {
      asked.pulls.push(commit)
      return o.pulls?.(commit) ?? []
    },
    async readIssue(_ref, kind, number) {
      const name = `${kind === 'issue' ? '#' : '!'}${number}`
      asked.issues.push(name)
      return o.issues?.[name] ?? null
    },
  }
  const deps: CollectDeps = {
    async history(c) {
      asked.history.push(c.path)
      return (o.history ?? (() => history([change(1)])))(c)
    },
    host: () => (o.host === null ? null : host),
    async tickets(keys) {
      asked.tickets.push([...keys])
      return new Map(Object.entries(o.tickets ?? {}).filter(([key]) => keys.includes(key)))
    },
    orgId: 'org',
    logger: { warn: (_message: string, fields: Record<string, unknown>) => warned.push(fields) } as never,
    now: () => now,
  }
  return { deps, asked, warned, host, pass: (ms: number) => (now += ms) }
}

describe('which changes', () => {
  test('the newest and the oldest of many, of up to three places, the newest first', async () => {
    const { deps, asked } = world({ history: () => history(Array.from({ length: 20 }, (_, i) => change(20 - i)), { total: 41 }) })
    const got = await collectChanges(deps, [code()])
    expect(got.changes.map((c) => c.sha)).toEqual([20, 19, 18, 17, 16, 15, 2, 1].map(sha))
    expect(got).toMatchObject({ total: 41, notRead: [], none: null })
    expect(asked.pulls).toHaveLength(RULE_WHY_LIMITS.newest + RULE_WHY_LIMITS.oldest)

    const places = world()
    await collectChanges(places.deps, Array.from({ length: 5 }, (_, i) => code({ path: `src/${i}.ts` })))
    expect(places.asked.history).toEqual(['src/0.ts', 'src/1.ts', 'src/2.ts'])
  })

  test('two places that one commit changed are one change with both differences; the same commit of another repository is another', async () => {
    const other = code({ repository: { ...code().repository, id: 'c2', fullName: 'acme/billing' }, path: 'src/b.ts' })
    const { deps } = world({ history: (c) => history([change(3, { file: c.path, difference: `+   2| of ${c.path}` })]) })
    const got = await collectChanges(deps, [code(), code({ path: 'src/check.ts' }), other])
    expect(got.changes.map((c) => [c.code.repository.fullName, c.file])).toEqual([['acme/shop', 'src/terms.ts'], ['acme/billing', 'src/b.ts']])
    expect(got.changes[0]!.difference).toBe('+   2| of src/terms.ts\nsrc/check.ts:\n+   2| of src/check.ts')
    expect(got.total).toBe(2)
  })

  test('none: why, and whether something is missing', async () => {
    const none = async (answer: CodeHistoryAnswer | null) => {
      const { none, notRead } = await collectChanges(world({ history: () => answer }).deps, [code()])
      return [none, notRead]
    }
    expect(await none({ state: 'none', code: 'hidden' })).toEqual(['hidden', []])
    expect(await none({ state: 'none', code: 'time' })).toEqual(['time', ['history']])
    expect(await none({ state: 'none', code: 'not_opened' })).toEqual(['not_opened', ['history']])
    expect(await none(null)).toEqual(['not_found', ['history']])
    // it was found, and does not go back to where the lines came in
    expect((await collectChanges(world({ history: () => history([change(1)], { end: 'shallow' }) }).deps, [code()])).notRead).toEqual(['history'])
  })
})

describe('what was written about them', () => {
  test('the commit, its pull request, its comments, the tickets and the comments in the code, those that say most first', async () => {
    const { deps, asked } = world({
      history: () => history([change(3, { message: 'PAY-12 Terms\n\nfixes #7', difference: '-   2| x = 30\n+   2| x = 37 // agreed with the bank' }), change(2)], { comments: [{ line: 9, text: 'See the contract.' }], commentsCommit: sha(9) }),
      pulls: (commit) => (commit === sha(3) ? [pull({ comments: ['Fine with me.'], body: 'As in PAY-12 and OLD-1.' })] : []),
      issues: { '#7': pull({ name: '#7', title: 'Too short', body: 'Buyers complain.', url: 'https://github.test/acme/shop/issues/7' }) },
      tickets: { 'PAY-12': { title: 'Public buyers', body: 'By law.', url: 'https://jira.test/browse/PAY-12' } },
    })
    const got = await collectChanges(deps, [code()])
    expect(got.texts.map((t) => [t.kind, t.name, t.title, t.text, t.change, t.url])).toEqual([
      ['commit', `commit ${sha(3).slice(0, 12)}`, null, 'PAY-12 Terms\n\nfixes #7', 0, `https://github.test/acme/shop/commit/${sha(3)}`],
      ['commit', `commit ${sha(2).slice(0, 12)}`, null, 'Change 2', 1, `https://github.test/acme/shop/commit/${sha(2)}`],
      ['pull_request', '#45', 'Pay within 37 days', 'As in PAY-12 and OLD-1.', 0, 'https://github.test/acme/shop/pull/45'],
      ['ticket', 'PAY-12', 'Public buyers', 'By law.', 0, 'https://jira.test/browse/PAY-12'],
      ['ticket', '#7', 'Too short', 'Buyers complain.', 0, 'https://github.test/acme/shop/issues/7'],
      ['code_comment', 'src/terms.ts:2', null, 'agreed with the bank', 0, `https://github.test/acme/shop/blob/${sha(3)}/src/terms.ts#L2`],
      ['code_comment', 'src/terms.ts:9', null, 'See the contract.', null, `https://github.test/acme/shop/blob/${sha(9)}/src/terms.ts#L9`],
      ['pull_request_comment', '#45', null, 'Fine with me.', 0, 'https://github.test/acme/shop/pull/45'],
    ])
    expect(got.tickets).toEqual([
      [{ key: 'PAY-12', title: 'Public buyers', url: 'https://jira.test/browse/PAY-12' }, { key: '#7', title: 'Too short', url: 'https://github.test/acme/shop/issues/7' }, { key: 'OLD-1', title: null, url: null }],
      [],
    ])
    expect(asked.tickets).toEqual([['PAY-12', 'OLD-1']])
  })

  test('a pull request of several commits is read once, and is no ticket of its own; ten tickets are looked up', async () => {
    const { deps, asked } = world({
      history: () => history([change(3, { message: 'Terms (#45)' }), change(2, { message: Array.from({ length: 15 }, (_, i) => `#${100 + i}`).join(' ') })]),
      pulls: () => [pull()],
      issues: { '#101': pull({ name: '#101', title: 'One of them' }) },
    })
    const got = await collectChanges(deps, [code()])
    expect(got.texts.filter((t) => t.kind === 'pull_request')).toHaveLength(1)
    expect(got.changes.map((c) => c.pullRequest?.name)).toEqual(['#45', '#45'])
    expect(asked.issues).toHaveLength(10)
    expect(asked.issues).not.toContain('#45')
    expect(got.tickets.map((list) => list.length)).toEqual([0, 15])
    expect(got.tickets[1]![1]).toEqual({ key: '#101', title: 'One of them', url: 'https://github.test/acme/shop/pull/45' })
  })

  test('nobody is named: not who wrote, not in the lines, a title or a ticket; and no key goes on', async () => {
    const key = ['gh', 'p_', 'a1B2'.repeat(9)].join('')
    const { deps } = world({
      history: () => history([change(3, { message: 'Terms, as Rita asked\n\nCo-authored-by: Rita Reviewer <rita@acme.test>', difference: '+   2| x = 37 // Rita Reviewer wants it' })], { people: ['Rita Reviewer', 'rita@acme.test'] }),
      pulls: () => [pull({ title: 'Terms for kimlee', body: `Token ${key}, thanks @kimlee`, people: ['kimlee'], comments: ['kimlee is right'] })],
    })
    const got = await collectChanges(deps, [code()])
    const all = JSON.stringify([got.changes, got.texts, got.tickets])
    for (const name of ['Rita', 'Reviewer', 'rita@acme.test', 'kimlee', key]) expect([name, all.includes(name)]).toEqual([name, false])
    expect(got.changes[0]!.pullRequest!.title).toBe('Terms for [name]')
    expect(got.texts[0]!.text).toBe('Terms, as [name] asked')
  })
})

describe('a host that does not answer', () => {
  test('is asked once, and the answer says what is missing; the log has no text', async () => {
    const w = world({ history: () => history([change(3, { message: 'Secret plan, fixes #7' }), ...Array.from({ length: 6 }, (_, i) => change(2 - 0 + i + 5))]), pulls: () => { throw new Error('502 for a secret plan') } })
    const got = await collectChanges(w.deps, [code()])
    // those that were on their way when the first one failed
    expect(w.asked.pulls.length).toBeLessThanOrEqual(RULE_WHY_LIMITS.callsAtOnce)
    expect(w.asked.issues).toEqual([])
    expect(got.notRead.sort()).toEqual(['pull_requests', 'tickets'])
    expect(got.texts.filter((t) => t.kind === 'commit')).toHaveLength(7)
    expect(JSON.stringify(w.warned)).not.toContain('ecret')
    expect(w.warned[0]).toMatchObject({ event: 'specs.rule_why.host_silent', repository_id: 'c1' })
  })

  test('takes too long: no more is asked after the time for all of it', async () => {
    const w = world({ history: () => history(Array.from({ length: 8 }, (_, i) => change(i + 1))) })
    const slow = w.host.pullRequestsOf!
    w.host.pullRequestsOf = async (...args) => {
      w.pass(RULE_WHY_LIMITS.hostMs / 2)
      return slow(...args)
    }
    const got = await collectChanges(w.deps, [code()])
    expect(w.asked.pulls.length).toBeLessThan(8)
    expect(got.notRead).toEqual(['pull_requests'])
  })

  test('a repository without a host, an import: its commits are read, and nothing is missing', async () => {
    const got = await collectChanges(world({ host: null, history: () => history([change(3, { message: 'fixes #7' })]) }).deps, [code({ htmlUrl: null })])
    expect(got).toMatchObject({ notRead: [], changes: [{ pullRequest: null }], texts: [{ kind: 'commit', url: null }], tickets: [[{ key: '#7', title: null, url: null }]] })
  })
})

test('the answer names the change its reason is from, and the first line of a commit as its title', async () => {
  const got = await collectChanges(world({ history: () => history([change(3), change(2, { message: '\n  Pay within 37 days  \n\nThe law says so.', how: 'added', file: 'lib/old.ts', from: 7, to: 9 })]) }).deps, [code()])
  const source = got.texts.find((t) => t.change === 1)!
  expect(answerOf(got, 1, { text: 'The law.', source, quote: 'The law says so.' })).toEqual({
    outcome: 'reason',
    reason: 'The law.',
    source: { kind: 'commit', name: `commit ${sha(2).slice(0, 12)}`, title: 'Pay within 37 days', url: `https://github.test/acme/shop/commit/${sha(2)}`, quote: 'The law says so.' },
    change: { commit: sha(2), date: '2020-01-02T00:00:00.000Z', url: `https://github.test/acme/shop/commit/${sha(2)}`, how: 'added', repository: 'acme/shop', file: 'lib/old.ts', lineFrom: 7, lineTo: 9, pullRequest: null },
    tickets: [],
    changes: 2,
    notRead: [],
  })
  expect(answerOf(got, 0, null)).toMatchObject({ outcome: 'no_reason', source: null, change: { commit: sha(3) } })
})

describe('what a runner answered', () => {
  test('is taken when it has the shape and the size of an answer; anything else is none', () => {
    const ok = history([change(1)])
    expect(historyAnswer(ok)).toEqual(ok)
    expect(historyAnswer({ state: 'none', code: 'off' })).toEqual({ state: 'none', code: 'off' })
    for (const bad of [null, {}, 'x', { state: 'none', code: 'because' }, { ...ok, changes: [change(1, { commit: 'main' })] }, { ...ok, changes: [change(1, { date: 'yesterday' })] }, { ...ok, changes: [change(1, { message: 'x'.repeat(20_001) })] }, { ...ok, changes: Array.from({ length: 101 }, () => change(1)) }, { ...ok, end: 'soon' }, { ...ok, people: 'Rita' }]) {
      expect(historyAnswer(bad)).toBeNull()
    }
  })
})
