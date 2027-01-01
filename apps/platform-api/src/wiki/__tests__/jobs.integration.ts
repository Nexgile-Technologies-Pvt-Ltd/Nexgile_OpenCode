/** WIS-3: what goes by itself: pushes, repositories that were just connected, runs that nobody is at; and the wiki as files with a pull request. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { whileShut } from '../../../test/helpers/shut-organisation.ts'
import { firstTimes, whileDbAway } from '../../../test/helpers/db-away.ts'
import { GitHubError } from '../../modules/git/github/client.ts'
import { AUTOMATIC_A_DAY, WIKI_RUN_JOB } from '../jobs.ts'
import { withoutCommit } from '../markdown.ts'
import * as store from '../store.ts'
import { madeUpRepository, partFile } from './made-up-repository.ts'
import { wikiWorld, type WikiWorld } from './wiki-world.ts'

let x: WikiWorld
const FILES = madeUpRepository(20)
const HOUR = 3_600_000
beforeAll(async () => {
  x = await wikiWorld()
  // the organisations take part from now on, and the clock goes on
  await x.due()
  x.w.clock.now += 1_000
}, 120_000)
afterAll(() => x?.close(), 60_000)

const settings = async (repositoryId: string, over: object) => {
  const wiki = await x.wiki(repositoryId)
  const res = await x.api.call(x.P.admin, 'PUT', `${x.at(repositoryId)}/settings`, { expectedVersion: wiki.version, ...wiki.settings, ...over })
  expect([res.status, res.body.error ?? null]).toEqual([200, null])
}
const queued = async () => (await x.w.t.admin`select count(*)::int as n from jobs where kind = ${WIKI_RUN_JOB} and status = 'queued'`)[0].n as number

describe('after a push', () => {
  test('it waits for its pace, takes all pushes of that time together, and writes only the pages whose lines changed', async () => {
    const repo = await x.written(FILES)
    const before = await x.wiki(repo.id)
    x.w.clock.now += 60_000
    await x.push(repo.id, { 'src/orders/orders1.ts': partFile('orders', 1, 'counts') })
    const last = await x.push(repo.id, { 'src/orders/orders1.ts': partFile('orders', 1, 'weighs') })
    const waiting = await x.wiki(repo.id)
    expect(waiting.nextAt).toBe(new Date(Date.parse(before.checkedAt!) + HOUR).toISOString())
    await x.due()
    expect(await queued()).toBe(0)
    x.w.clock.now += HOUR
    x.asked.length = 0
    await whileShut(x.w.t.admin, x.A, async () => {
      await x.due()
      expect(await queued()).toBe(0)
    })
    await x.due()
    await x.due()
    expect(await queued()).toBe(1)
    await x.work()
    const after = await x.wiki(repo.id)
    expect(after).toMatchObject({ commit: last, nextAt: null, run: { kind: 'update', state: 'done' } })
    expect(after.lastUpdate!.of).toBe(after.pages.length)
    expect(after.lastUpdate!.pages).toBeGreaterThan(0)
    expect(after.lastUpdate!.pages).toBeLessThan(after.pages.length)
    expect(x.asked.filter((one) => one.kind === 'plan').length).toBe(0)
  })

  test('another branch, a deleted branch, a message twice, and a wiki that is off: nothing happens', async () => {
    const repo = await x.written(FILES)
    await x.push(repo.id, { 'src/log.ts': 'export const log = 1\n' }, 'main')
    await settings(repo.id, { isOn: false })
    x.w.clock.now += 2 * HOUR
    await x.due()
    expect(await queued()).toBe(0)
    expect((await x.wiki(repo.id)).nextAt).toBeNull()
    await x.push(repo.id, { 'src/log.ts': 'export const log = 2\n' })
    await x.due()
    expect(await queued()).toBe(0)
    // on again: what came meanwhile is looked at
    await settings(repo.id, { isOn: true })
    await x.due()
    await x.work()
    const { commit } = await x.wiki(repo.id)
    expect(commit).toBe(repo.host.branches.get('main')!)

    repo.host.branches.set('try', repo.host.branches.get('main')!)
    await x.push(repo.id, { 'src/log.ts': 'export const log = 3\n' }, 'try')
    expect((await x.wiki(repo.id)).nextAt).toBeNull()
    // the same commit once more
    await x.tell({ event: 'push', repositoryId: repo.id, payload: { ref: 'refs/heads/main', before: commit, after: commit, repository: { default_branch: 'main' }, commits: [] } })
    expect((await x.wiki(repo.id)).nextAt).toBeNull()
  })

  test('while the pages are written: that run ends first, and the next one takes the push', async () => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    let last = ''
    x.model.answer = async (one) => {
      if (one.kind === 'page' && last === '') {
        last = 'now'
        last = await x.push(repo.id, { 'README.md': `${FILES['README.md']}\nNow with coffee.\n` })
        await x.due()
      }
      return undefined
    }
    try {
      await x.work()
    } finally {
      x.model.answer = () => undefined
    }
    expect((await x.wiki(repo.id)).commit).not.toBe(last)
    for (let n = 0; n < 4; n++) {
      x.w.clock.now += HOUR
      await x.due()
      await x.work()
    }
    expect((await x.wiki(repo.id)).commit).toBe(last)
  })

  test('every push, when somebody wants that; a week is a week', async () => {
    const repo = await x.written(FILES)
    await settings(repo.id, { pace: 'push' })
    await x.push(repo.id, { 'src/log.ts': 'export const log = 1\n' })
    expect(Date.parse((await x.wiki(repo.id)).nextAt!)).toBeLessThanOrEqual(x.w.clock.now)
    await x.due()
    await x.work()
    await settings(repo.id, { pace: 'week' })
    await x.push(repo.id, { 'src/log.ts': 'export const log = 2\n' })
    const wiki = await x.wiki(repo.id)
    expect(Date.parse(wiki.nextAt!) - Date.parse(wiki.checkedAt!)).toBe(7 * 24 * HOUR)
  })
})

describe('a repository that was just connected', () => {
  test('gets its wiki by itself, ten in a day, and none that was there before the organisation took part', async () => {
    const old = await x.repository(FILES, { at: x.w.clock.now - 30 * 24 * HOUR })
    await x.w.t.admin`update repository_wikis set created_at = created_at - interval '2 days' where is_automatic`
    const fresh = []
    for (let n = 0; n < AUTOMATIC_A_DAY + 2; n++) fresh.push(await x.repository({ 'README.md': `# Number ${n}\n` }))
    await x.due()
    const made = async () => (await x.w.t.admin`select repository_id as id from repository_wikis where is_automatic and created_at > now() - interval '1 day'`).map((row: { id: string }) => row.id) as string[]
    expect((await made()).length).toBe(AUTOMATIC_A_DAY)
    expect(await made()).not.toContain(old.id)
    await x.due()
    expect((await made()).length).toBe(AUTOMATIC_A_DAY)
    await x.work()
    const [first] = await made()
    expect((await x.wiki(first!)).run).toMatchObject({ kind: 'first', state: 'done' })
    expect((await x.audits(first!)).map((row) => [row.action, row.actor, row.by, row.details.automatic])).toEqual([['wiki.write_requested', 'system', null, true]])
    // the next day the rest
    await x.w.t.admin`update repository_wikis set created_at = created_at - interval '2 days' where is_automatic`
    await x.due()
    expect((await x.w.t.admin`select count(*)::int as n from repository_wikis where is_automatic and repository_id = any(${`{${fresh.map((one) => one.id).join()}}`}::text[]::uuid[])`)[0].n).toBe(AUTOMATIC_A_DAY + 2)
    await x.work()
  })

  test('not while nobody can write it, not for an organisation that turned it off, not with the switch off', async () => {
    const repo = await x.repository({ 'README.md': '# Later\n' })
    const has = async () => (await x.w.t.admin`select 1 from repository_wikis where repository_id = ${repo.id}`).length > 0
    await x.w.t.admin`update repository_wikis set created_at = created_at - interval '2 days' where is_automatic`
    x.model.isThere = false
    await x.due()
    x.model.isThere = true
    expect(await has()).toBe(false)
    await x.flag(false)
    await x.due()
    await x.flag(true, { denyOrgs: [x.A] })
    await x.due()
    await x.flag(true)
    expect(await has()).toBe(false)
    const path = `/api/v1/orgs/${x.A}/wiki-settings`
    const put = async (isAutomatic: boolean) => {
      const { version, settings } = (await x.api.call(x.P.owner, 'GET', path)).body
      expect((await x.api.call(x.P.owner, 'PUT', path, { expectedVersion: version, isAutomatic, monthlyUsd: settings.monthlyUsd })).status).toBe(200)
    }
    await put(false)
    await x.due()
    expect(await has()).toBe(false)
    // on again: from now on, so this one stays without
    x.w.clock.now += 1_000
    await put(true)
    await x.due()
    expect(await has()).toBe(false)
    const next = await x.repository({ 'README.md': '# Now\n' })
    await x.due()
    expect((await x.wiki(next.id)).run!.state).toBe('waiting')
    await x.work()
  })
})

describe('when something falls', () => {
  test('a run whose job is lost is found again, and goes on where it was', async () => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    await x.w.t.admin`delete from jobs where kind = ${WIKI_RUN_JOB} and status = 'queued'`
    await x.due()
    expect(await queued()).toBe(0)
    x.w.clock.now += 5 * 60_000
    await Promise.all([x.due(), x.due()])
    expect(await queued()).toBe(1)
    await x.work()
    expect((await x.wiki(repo.id)).run!.state).toBe('done')
  })

  test('the switch goes off in the middle: the run stands still, and goes on when it is on again', async () => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    await x.flag(false)
    x.asked.length = 0
    await x.work()
    expect(x.asked.length).toBe(0)
    await x.flag(true)
    x.w.clock.now += 10 * 60_000
    await x.due()
    await x.work()
    expect((await x.wiki(repo.id)).run!.state).toBe('done')
  })

  test('the database is away for the plan, a page and the end: nothing is asked twice, and the wiki is whole', async () => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    x.asked.length = 0
    const names = ['wiki.run.plan', 'wiki.page.save', 'wiki.run.end', 'wiki.money.paid']
    const refused = await whileDbAway(x.w.t.db, firstTimes(1, ...names), async () => void (await x.work()))
    expect([...new Set(refused)].sort()).toEqual([...names].sort())
    const wiki = await x.wiki(repo.id)
    expect(wiki.run!.state).toBe('done')
    const pages = x.asked.filter((one) => one.kind === 'page').map((one) => one.message.match(/The page: "([^"]+)"/)![1])
    expect(new Set(pages).size).toBe(pages.length)
    expect(wiki.run!.costUsd).toBeCloseTo(x.asked.length * x.model.usd, 6)
  }, 60_000)

  test('a mistake of ours is tried a few times and then said, not begun for ever', async () => {
    const repo = await x.repository(FILES)
    await x.api.call(x.P.admin, 'POST', `${x.at(repo.id)}/runs`, {})
    x.model.answer = () => new TypeError('undefined is not a function')
    let steps = 0
    try {
      steps = await x.work()
    } finally {
      x.model.answer = () => undefined
    }
    expect(steps).toBeLessThan(12)
    expect((await x.wiki(repo.id)).run).toMatchObject({ state: 'failed', problem: 'failed' })
    // it is told to those who look after the service, without a word of the repository
    const said = x.logs().filter((line) => line.includes('wiki.run_failed'))
    expect(said.length).toBeGreaterThan(0)
    expect(said.join()).not.toContain('orders1.ts')
  })
})

describe('into the repository', () => {
  const bring = (id: string, who = x.P.editor) => x.api.call(who, 'POST', `${x.at(id)}/pull-request`)

  test('a pull request with one file for each page; asked again it says that nothing is new; after a change it is a commit on the same one', async () => {
    const repo = await x.written(FILES)
    const wiki = await x.wiki(repo.id)
    const first = await bring(repo.id)
    expect([first.status, first.body.error ?? null, first.body.isNew]).toEqual([200, null, true])
    const [pr] = repo.host.pulls
    expect(first.body.pullRequest).toEqual({ number: pr!.number, url: pr!.url, state: 'open', commit: repo.host.branches.get(pr!.head)! })
    const files = () => repo.host.pathsAt(pr!.head).filter((path) => !(path in FILES))
    expect(files()).toEqual(['README', ...wiki.pages.map((page) => page.slug)].map((name) => `docs/wiki/${name}.md`).sort())
    const index = repo.host.fileAt(pr!.head, 'docs/wiki/README.md')!
    for (const page of wiki.pages) expect(index).toContain(`](<${encodeURIComponent(page.slug)}.md>)`)
    const text = repo.host.fileAt(pr!.head, 'docs/wiki/start-and-test-it.md')!
    expect(text).toMatch(/^# Start and test it\n/)
    expect(text).toContain(`https://github.com/${repo.name}/blob/${wiki.commit}/`)
    // only the wiki's own folder
    for (const [path, before] of Object.entries(FILES)) expect(repo.host.fileAt(pr!.head, path)).toBe(before)
    expect((await x.wiki(repo.id)).pullRequest).toEqual(first.body.pullRequest)

    const same = await bring(repo.id)
    expect([same.status, same.body.isNew, same.body.pullRequest.commit]).toEqual([200, false, first.body.pullRequest.commit])
    const page = await x.page(repo.id, 'start-and-test-it')
    await x.api.call(x.P.editor, 'PUT', `${x.at(repo.id)}/pages/${page.slug}`, { expectedVersion: page.version, text: `${page.text}\n\n## By hand\n\nAsk | first, *please*.\n` })
    const next = await bring(repo.id)
    expect([next.status, next.body.isNew, next.body.pullRequest.number]).toEqual([200, false, pr!.number])
    expect(next.body.pullRequest.commit).not.toBe(first.body.pullRequest.commit)
    expect(repo.host.fileAt(pr!.head, 'docs/wiki/start-and-test-it.md')).toContain('Ask \\| first, *please*.')
    expect(repo.host.pulls.length).toBe(1)
    expect((await x.audits(repo.id)).filter((row) => row.action === 'wiki.brought_into_repository').map((row) => row.details)).toEqual([
      { number: 1, new: true, files: wiki.pages.length + 1 }, { number: 1, new: false, files: 1 },
    ])
  })

  test('merged: the pages of the wiki are not material for the wiki, nothing is new, and a new commit alone changes no file', async () => {
    const repo = await x.written(FILES)
    await bring(repo.id)
    const merged = repo.host.merge(1)
    await x.tell({ event: 'pull_request', action: 'closed', repositoryId: repo.id, payload: { number: 1, pull_request: { number: 1, merged: true, merge_commit_sha: merged, head: { ref: 'nexgile/wiki' } } } })
    expect((await x.wiki(repo.id)).pullRequest!.state).toBe('merged')
    x.asked.length = 0
    await x.push(repo.id, {})
    x.w.clock.now += 2 * HOUR
    await x.due()
    await x.work()
    expect(x.asked.length).toBe(0)
    expect((await x.wiki(repo.id)).commit).toBe(repo.host.branches.get('main')!)
    const again = await bring(repo.id)
    expect([again.status, again.body.error.details.reason]).toEqual([409, 'up_to_date'])
    // the lock is let go: after a change it goes on, on a branch of its own
    await x.push(repo.id, { 'src/orders/orders1.ts': partFile('orders', 1, 'counts') })
    x.w.clock.now += 2 * HOUR
    await x.due()
    await x.work()
    const second = await bring(repo.id)
    expect([second.status, second.body.isNew, repo.host.pulls[1]!.head]).toEqual([200, true, 'nexgile/wiki-2'])
    const before = repo.host.pathsAt('main').filter((path) => path.startsWith('docs/wiki/'))
    const changed = before.filter((path) => repo.host.fileAt('main', path) !== repo.host.fileAt('nexgile/wiki-2', path))
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.length).toBeLessThan(before.length)
    for (const path of changed) expect(withoutCommit(repo.host.fileAt('main', path)!)).not.toBe(withoutCommit(repo.host.fileAt('nexgile/wiki-2', path)!))
  })

  test('somebody pushed to its branch: their work stays, and there is a new one', async () => {
    const repo = await x.written(FILES)
    await bring(repo.id)
    const theirs = repo.host.push('nexgile/wiki', { 'docs/wiki/our-own.md': '# Ours\n' })
    const next = await bring(repo.id)
    expect([next.status, next.body.isNew, next.body.pullRequest.number]).toEqual([200, true, 2])
    expect(repo.host.branches.get('nexgile/wiki')).toBe(theirs)
    expect(repo.host.pathsAt('nexgile/wiki-2')).not.toContain('docs/wiki/our-own.md')
  })

  test('a page that is gone goes with the next one; a file of somebody else in the folder stays', async () => {
    const repo = await x.written({ ...FILES, 'docs/wiki/our-own.md': '# Ours\n' })
    await bring(repo.id)
    expect(repo.host.fileAt('nexgile/wiki', 'docs/wiki/our-own.md')).toBe('# Ours\n')
    await x.w.t.admin`delete from repository_wiki_pages where repository_id = ${repo.id} and slug = 'ten-usual-tasks'`
    expect((await bring(repo.id)).status).toBe(200)
    expect(repo.host.pathsAt('nexgile/wiki')).not.toContain('docs/wiki/ten-usual-tasks.md')
    expect(repo.host.fileAt('nexgile/wiki', 'docs/wiki/our-own.md')).toBe('# Ours\n')
  })

  test('two people at once: one pull request', async () => {
    const repo = await x.written(FILES)
    const answers = await Promise.all([bring(repo.id), bring(repo.id, x.P.owner), bring(repo.id, x.P.admin)])
    expect(answers.filter((res) => res.status === 200 && res.body.isNew).length).toBe(1)
    expect(answers.filter((res) => res.status !== 200).every((res) => res.status === 409 && res.body.error.details.reason === 'being_brought')).toBe(true)
    expect(repo.host.pulls.length).toBe(1)
  })

  test('the host does what it is asked and its answer is lost: the next press finds it, and there is one branch and one pull request', async () => {
    for (const op of ['createBranch', 'openPullRequest', 'updateBranch', 'updatePullRequestBody'] as const) {
      const repo = await x.written(FILES)
      const isLater = op === 'updateBranch' || op === 'updatePullRequestBody'
      const change = async () => {
        const page = await x.page(repo.id, 'start-and-test-it')
        await x.api.call(x.P.editor, 'PUT', `${x.at(repo.id)}/pages/${page.slug}`, { expectedVersion: page.version, text: `${page.text}\n\nAsk first.\n` })
      }
      if (isLater) {
        await bring(repo.id)
        await change()
      }
      const does = repo.host[op].bind(repo.host) as (...args: unknown[]) => Promise<unknown>
      const lose = { [op]: async (...args: unknown[]) => {
        Object.assign(repo.host, { [op]: does })
        await does(...args)
        throw new GitHubError(op, null, 'No answer.')
      } }
      Object.assign(repo.host, lose)
      const lost = await bring(repo.id)
      expect([op, lost.status >= 400]).toEqual([op, true])
      const next = await bring(repo.id)
      expect([op, next.status, next.body.isNew, next.body.pullRequest?.commit]).toEqual([op, 200, !isLater, repo.host.branches.get('nexgile/wiki')])
      expect([op, repo.host.pulls.length, [...repo.host.branches.keys()].sort()]).toEqual([op, 1, ['main', 'nexgile/wiki']])
      if (isLater) expect(repo.host.fileAt('nexgile/wiki', 'docs/wiki/start-and-test-it.md')).toContain('Ask first.')
      // and the one after a change goes on with it
      await change()
      const after = await bring(repo.id)
      expect([op, after.status, after.body.isNew, after.body.pullRequest.number]).toEqual([op, 200, false, next.body.pullRequest.number])
    }
  }, 60_000)

  test('the host falls at every step: it says so, the next try works, and there is one pull request', async () => {
    const repo = await x.written(FILES)
    for (const op of ['getBranchHead', 'readTree', 'createCommit', 'createBranch', 'findOpenPullRequest', 'openPullRequest'] as const) {
      repo.host.failNext(op, new GitHubError(op, 502, 'away'))
      const res = await bring(repo.id)
      expect([op, res.status, res.body.error?.details?.reason]).toEqual([op, 503, 'host_unavailable'])
    }
    const done = await bring(repo.id)
    expect([done.status, done.body.isNew]).toEqual([200, true])
    expect(repo.host.pulls.length).toBe(1)
    // what a press left behind is what the next one goes on with
    expect([...repo.host.branches.keys()].filter((name) => name.startsWith('nexgile/wiki'))).toEqual(['nexgile/wiki'])
  })

  test('before the first page there is nothing to bring, and the host may refuse it', async () => {
    const repo = await x.repository(FILES)
    expect((await bring(repo.id)).status).toBe(404)
    await settings(repo.id, { isOn: true, pace: 'hour', monthlyUsd: 20, audience: 'x', language: 'en', leftOut: [], model: null })
    expect((await bring(repo.id)).body.error.details.reason).toBe('no_pages')
  })
})

test('nothing that a person or a repository said is in a log or in the audit log', async () => {
  const lines = x.logs().join('\n')
  const audits = JSON.stringify(await x.w.t.admin`select details from audit_events where action like 'wiki.%'`)
  for (const secret of ['Ask | first', 'Northwind Shop', 'orders1.ts', 'npm install']) for (const text of [lines, audits]) expect(text).not.toContain(secret)
  expect(store.HELD_MS).toBeGreaterThan(300_000)
})
