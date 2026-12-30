/** A review, a push, a workflow run that failed and a release start a run: what a start hears of, what it leaves out, and that nothing is missed. */
import { describe, expect, test } from 'bun:test'
import { AtGithub, SHOP, START } from './github-world.ts'

const hub = new AtGithub()
const TOOLS = 'acme/tools'
const MINUTE = 60_000
const PULL = 5

describe('a review was written', () => {
  test('gives what a person has said, at which pull request, and how many remarks it has', async () => {
    hub.later(MINUTE)
    await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'APPROVED', text: 'Good.', person: 'mia' })
    const all = await hub.heard('review-written')
    expect(all).toMatchObject([{ repo: SHOP, pull: PULL, into: 'main', verdict: 'approved', text: 'Good.', remarks: 0, by: 'mia', at: '2027-03-31T09:01:00Z' }])
    expect(all[0].link).toBe(`https://github.com/acme/shop/pull/5#pullrequestreview-${all[0].review}`)
    // the same number as in the action that reads them
    expect((await hub.done('read-reviews', { repo: SHOP, pull: PULL })).find((one: any) => one.text === 'Good.').link).toBe(all[0].link)
  })
  test('hears of a remark that stands alone and of an answer to one, and not of what the account has written itself', async () => {
    hub.later(MINUTE)
    const { remark } = await hub.do('remark', { pull: `${SHOP}#${PULL}`, path: 'src/checkout.ts', line: 1, text: 'And this?', person: 'adam' })
    await hub.do('remark', { pull: `${SHOP}#${PULL}`, path: 'src/checkout.ts', line: 1, text: 'Because.', person: 'mia', answers: remark })
    await hub.done('answer-review-comment', { repo: SHOP, pull: PULL, comment: remark, text: 'It is a test.' })
    await hub.done('write-review', { repo: SHOP, pull: PULL, text: 'I have looked at it.' })
    expect((await hub.heard('review-written')).map(({ by, text, remarks }) => [by, text, remarks])).toEqual([['adam', '', 1], ['mia', '', 1]])
    expect((await hub.heard('review-written', { alsoOwn: true })).map(({ by, text }) => [by, text])).toEqual([['adam', ''], ['mia', ''], ['eddie', ''], ['eddie', 'I have looked at it.']])
  })
  test('only with this verdict, only into this branch, only at pull requests of the account', async () => {
    const { pull } = await hub.do('pull', { title: 'Of Mia', from: 'drafts', repository: 'acme/handbook', person: 'mia' }).then((made: any) => ({ pull: made.pull ?? made.number ?? made.issue }))
    hub.later(MINUTE)
    await hub.do('review', { pull: String(pull).includes('#') ? pull : `acme/handbook#${pull}`, verdict: 'COMMENTED', text: 'Hm.', person: 'adam' })
    await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'CHANGES_REQUESTED', text: 'No.', person: 'adam' })
    expect((await hub.heard('review-written', { verdict: 'approved' })).length).toBe(0)
    expect((await hub.heard('review-written', { verdict: 'changes_wanted', into: 'main' })).length).toBe(1)
    expect((await hub.heard('review-written', { into: 'next' })).length).toBe(0)
    const author = (await hub.heard('review-written'))[0].author
    hub.be(author)
    expect((await hub.heard('review-written', { onlyOwn: true })).length).toBe(1)
    hub.be(author === 'mia' ? 'eddie' : 'mia')
    expect((await hub.heard('review-written', { onlyOwn: true, alsoOwn: true })).length).toBe(0)
  })
  test('one that nobody has sent yet, and one from before, is none', async () => {
    await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'COMMENTED', text: 'Before', person: 'adam' })
    hub.later(10 * MINUTE)
    await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'PENDING', text: 'Not yet', person: 'eddie' })
    expect(await hub.heard('review-written', { alsoOwn: true }, { since: new Date(START.getTime() + MINUTE) })).toEqual([])
  })
  test('misses none of 130 at one pull request, and asks for no page that cannot hold one', async () => {
    hub.later(MINUTE)
    for (let more = 0; more < 130; more++) await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'COMMENTED', text: `Number ${more}`, person: 'mia' })
    hub.asked()
    const { entries } = await hub.started('review-written')
    expect(new Set(entries.map(({ output }: any) => output.text)).size).toBe(130)
    expect(new Set(entries.map(({ name }) => name)).size).toBe(130)
    // the pull requests with their last 50, and the 80 before
    expect(hub.asked().length).toBe(2)
  })
  test('finds one at a pull request that is far down in the list', async () => {
    hub.later(MINUTE)
    for (let more = 0; more < 35; more++) {
      await hub.do('branch', { branch: `far-${more}`, person: 'mia' })
      await hub.do('file', { path: `far-${more}.txt`, text: 'x', branch: `far-${more}`, person: 'mia' })
    }
    await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'APPROVED', person: 'mia' })
    hub.later(1000)
    for (let more = 0; more < 35; more++) await hub.do('pull', { title: `Far ${more}`, from: `far-${more}`, person: 'mia' })
    expect((await hub.heard('review-written')).map(({ pull }) => pull)).toEqual([PULL])
  })
})

describe('there are new commits in a branch', () => {
  test('says how they came: written, merged, with a new branch, or in place of others', async () => {
    hub.later(MINUTE)
    await hub.do('file', { path: 'README.md', text: 'New', person: 'mia' })
    hub.later(1000)
    await hub.do('branch', { branch: 'feature/new', person: 'mia' })
    hub.later(1000)
    await hub.do('merge', { pull: `${SHOP}#${PULL}`, person: 'adam' })
    const before = (await hub.done('list-commits', { repo: SHOP, branch: 'feature/new' }))
    hub.later(1000)
    await hub.direct(`/repos/${SHOP}/git/refs/heads/feature/new`, { method: 'PATCH', body: { sha: before[1].commit, force: true }, person: 'mia' })
    hub.later(1000)
    await hub.do('branch', { branch: 'feature/new', gone: true, person: 'mia' })
    const all = await hub.heard('commits-pushed')
    expect(all.map(({ branch, kind, isMain, by }) => [branch, kind, isMain, by])).toEqual([['main', 'written', true, 'mia'], ['feature/new', 'made', false, 'mia'], ['main', 'merged', true, 'adam'], ['feature/new', 'replaced', false, 'mia']])
    expect(all[0].link).toBe(`https://github.com/acme/shop/compare/${all[0].before}...${all[0].commit}`)
    expect(all[1]).toMatchObject({ before: null, link: 'https://github.com/acme/shop/tree/feature/new', commit: before[0].commit })
    expect(all[3]).toMatchObject({ before: before[0].commit, commit: before[1].commit })
    expect((await hub.heard('commits-pushed', { branch: 'main' })).map(({ kind }) => kind)).toEqual(['written', 'merged'])
    expect((await hub.heard('commits-pushed', { branch: 'main', kind: 'merged' })).length).toBe(1)
    expect((await hub.heard('commits-pushed', { branch: 'mai' })).length).toBe(0)
  })
  test('leaves out the commits of the account itself', async () => {
    hub.later(MINUTE)
    await hub.done('make-branch', { repo: SHOP, branch: 'agent/one' })
    await hub.done('write-file', { repo: SHOP, branch: 'agent/one', path: 'a.txt', text: 'a', message: 'A' })
    expect(await hub.heard('commits-pushed')).toEqual([])
    expect((await hub.heard('commits-pushed', { alsoOwn: true })).map(({ kind }) => kind)).toEqual(['made', 'written'])
  })
  test('misses none of 230, page after page by the sign that GitHub gives: it says when there are more than one look takes', async () => {
    for (let more = 0; more < 230; more++) {
      hub.later(10_000)
      await hub.do('file', { path: 'README.md', text: `Text ${more}`, person: 'mia' })
    }
    const all = new Set<string>()
    const look = async (since: Date, until: Date): Promise<void> => {
      const { entries, more } = await hub.started('commits-pushed', {}, { since, until })
      if (!more) return entries.forEach(({ name }) => all.add(name))
      const half = new Date((since.getTime() + until.getTime()) / 2)
      await look(since, half)
      await look(half, until)
    }
    await look(START, hub.time)
    expect(all.size).toBe(230)
    hub.asked()
    await hub.heard('commits-pushed', {}, { since: new Date(hub.time.getTime() - MINUTE), until: hub.time })
    // the repository, and the first page alone
    expect(hub.asked().length).toBe(2)
  })
})

describe('a workflow run failed', () => {
  const failed = (more: object = {}) => hub.do('workflow_run', { result: 'failure', person: 'mia', ...more })
  test('gives the run with its result, and nothing of one that has passed, was stopped, or still works', async () => {
    hub.later(MINUTE)
    const { run } = await failed({ title: 'Wide labels' })
    for (const result of ['success', 'cancelled', 'skipped', null]) await hub.do('workflow_run', { result, person: 'mia' })
    const { run: late } = await failed({ result: 'timed_out' })
    const all = await hub.heard('workflow-run-failed', { repo: TOOLS })
    expect(all.map((one) => [one.run, one.result, one.by, one.attempt])).toEqual([[run, 'failed', 'mia', 1], [late, 'failed', 'mia', 1]])
    expect(all[0]).toMatchObject({ repo: TOOLS, workflow: 'ci.yml', title: 'Wide labels', branch: 'main' })
  })
  test('hears of one that was begun long before, and of the second attempt of one that has failed already', async () => {
    const { run } = await hub.do('workflow_run', { result: null, person: 'mia' })
    hub.later(20 * 86_400_000)
    await hub.do('workflow_run', { run, result: 'failure' })
    const between = { since: new Date(hub.time.getTime() - MINUTE), until: new Date(hub.time.getTime() + MINUTE) }
    expect((await hub.heard('workflow-run-failed', { repo: TOOLS }, between)).map((one) => [one.run, one.attempt])).toEqual([[run, 1]])
    hub.later(10 * MINUTE)
    await hub.done('run-again', { repo: TOOLS, run, onlyFailed: true }).catch(async () => hub.done('run-again', { repo: TOOLS, run }))
    await hub.do('workflow_run', { run, result: 'failure' })
    const next = { since: new Date(hub.time.getTime() - MINUTE), until: new Date(hub.time.getTime() + MINUTE) }
    const { entries } = await hub.started('workflow-run-failed', { repo: TOOLS, alsoOwn: true }, next)
    expect(entries.map(({ name }) => name)).toEqual([expect.stringContaining(`${run}/2`)])
    // the account has set off this attempt itself
    expect(await hub.heard('workflow-run-failed', { repo: TOOLS }, next)).toEqual([])
  })
  test('only of this workflow and only of this branch', async () => {
    hub.later(MINUTE)
    await failed()
    expect((await hub.heard('workflow-run-failed', { repo: TOOLS, workflow: 'ci.yml', branch: 'main' })).length).toBe(1)
    expect((await hub.heard('workflow-run-failed', { repo: TOOLS, branch: 'wide' })).length).toBe(0)
    const none = await hub.connector.happened({ areaId: 'office', connection: 'mine', app: 'github', start: 'workflow-run-failed', version: '1', chosen: { repo: TOOLS, workflow: '../x' }, since: START, until: hub.time } as never)
    expect(none).toMatchObject({ ok: false })
  })
})

describe('a release was published', () => {
  test('gives a new one with its text, and no draft and no preview', async () => {
    hub.later(MINUTE)
    await hub.do('release', { tag: 'v3.0.0', title: 'Three', text: 'All new', person: 'olivia' })
    await hub.do('release', { tag: 'v3.1.0-rc1', preview: true, person: 'olivia' })
    await hub.do('release', { tag: 'v3.1.0', draft: true, person: 'olivia' })
    expect(await hub.heard('release-published', { repo: TOOLS })).toMatchObject([{ repo: TOOLS, tag: 'v3.0.0', title: 'Three', text: 'All new', by: 'olivia', isDraft: false, isPreview: false, at: '2027-03-31T09:01:00Z' }])
    expect((await hub.heard('release-published', { repo: TOOLS, alsoPreviews: true })).map(({ tag }) => tag).sort()).toEqual(['v3.0.0', 'v3.1.0-rc1'])
  })
  test('hears of an old draft that goes out today, below many others', async () => {
    const { release } = await hub.do('release', { tag: 'v0.9.9', draft: true, person: 'olivia' })
    for (let more = 0; more < 120; more++) await hub.do('release', { tag: `v4.0.${more}`, person: 'olivia' })
    hub.later(30 * MINUTE)
    await hub.do('release', { publish: release })
    expect((await hub.heard('release-published', { repo: TOOLS }, { since: new Date(START.getTime() + MINUTE) })).map(({ tag }) => tag)).toEqual(['v0.9.9'])
  })
})

test('each start goes on under the old name of a repository, and says the new one', async () => {
  hub.later(MINUTE)
  await hub.do('issue', { title: 'By Mia', person: 'mia' })
  await hub.do('comment', { issue: `${SHOP}#2`, text: 'By Mia', person: 'mia' })
  await hub.do('change', { issue: `${SHOP}#2`, person: 'mia', title: 'Other words' })
  await hub.do('change', { issue: `${SHOP}#2`, person: 'mia', state: 'completed' })
  await hub.do('branch', { branch: 'agent/x', person: 'mia' })
  await hub.do('file', { path: 'x.txt', text: 'x', branch: 'agent/x', person: 'mia' })
  await hub.do('pull', { title: 'X', from: 'agent/x', person: 'mia' })
  await hub.do('review', { pull: `${SHOP}#${PULL}`, verdict: 'APPROVED', person: 'mia' })
  await hub.do('release', { repository: SHOP, tag: 'v9', person: 'olivia' })
  await hub.do('repository', { repository: SHOP, name: 'store' })
  for (const start of ['issue-made', 'issue-changed', 'issue-moved', 'comment-written', 'pull-request-made', 'review-written', 'commits-pushed', 'release-published']) {
    const all = await hub.heard(start)
    expect([start, all.length > 0, [...new Set(all.map(({ repo }) => repo))]]).toEqual([start, true, ['acme/store']])
  }
  expect(await hub.heard('workflow-run-failed')).toEqual([])
})

test.each(['review-written', 'commits-pushed', 'workflow-run-failed', 'release-published'])('%s says it when the account may not see the repository, or misses the right', async (start) => {
  const ask = (repo: string) => hub.connector.happened({ areaId: 'office', connection: 'mine', app: 'github', start, version: '1', chosen: { repo }, since: START, until: hub.time } as never)
  hub.be('mia')
  expect(await ask('acme/payroll')).toMatchObject({ ok: false, code: 'not_found' })
  expect(await ask('acme')).toMatchObject({ ok: false })
  hub.be('eddie')
  await hub.do('rights', { contents: 'none', pulls: 'none', actions: 'none' })
  expect(await ask(TOOLS)).toMatchObject({ ok: false, code: 'not_allowed' })
})
