/**
 * #2305: a person merges or closes a thread's pull request by hand, and the thread gets more work, or has some at that moment.
 * Real Git repositories and the PR watcher; only the host is made up. As every host, it keeps the last commit of a request that has ended.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { newThreadsId, updateThreads } from '@nexgile/shared/threads'
import { laterWork } from '@nexgile/shared/threads/ended-requests'
import { threadState } from '@nexgile/shared/threads/state'
import { bare, begin, bringMainIn, buttons, cards, count, dir, finish, get, heard, host, news, poll, projectId, repo, rest, root, runner, say, sayByCoordinator, setUp, sh, slug, tearDown, watcher, withRequest, work } from './__fixtures__/git-host-world'

setDefaultTimeout(60_000)

beforeEach(setUp)
afterEach(tearDown)

describe('more work after the merge', () => {
  for (const by of ['gitlab', 'azure_devops', 'bitbucket'] as const) {
    it(`${by}: the app opens a second request for it, with what is new alone`, async () => {
      begin(by)
      const id = await withRequest()
      host.merge(1)
      await poll(id)
      expect(get(id)).toMatchObject({ resolvedBy: 'coordinator', pr: { number: 1, state: 'merged' } })

      await say(id, 'And now the logout, please.')
      expect(heard(id)).toContain('request')
      expect(heard(id)).toContain('was merged into `main`')
      expect(heard(id)).toContain('is opened from it when your turn ends')
      bringMainIn(id)
      work(id, 'logout.ts')
      await finish(id)

      expect(host.requests.map(({ number, title, state }) => [number, title, state])).toEqual([[1, 'Add the login', 'merged'], [2, 'Add logout.ts', 'open']])
      expect(get(id)).toMatchObject({ pr: { number: 2, state: 'open' } })
      expect(get(id).resolvedAt).toBeUndefined()
      expect(cards()).toEqual([1, 2])
      // what its reviewer sees: the new file, and not the one that is in already
      expect(sh(bare, 'diff', '--name-only', `main...${get(id).branch!}`)).toBe('logout.ts')

      // merged too: nothing is left
      host.merge(2)
      await poll(id)
      expect(get(id).resolvedBy).toBe('coordinator')
      expect(news()).toEqual(['merged', 'merged'])
    })
  }

  it('GitHub: the agent is told with the next message, once, and opens the second one itself', async () => {
    begin('agent')
    const id = await withRequest()
    host.merge(1)
    await poll(id)
    await say(id, 'And now the logout, please.')
    expect(heard(id)).toContain('And now the logout, please.')
    expect(heard(id)).toContain('Pull request #1, which is yours, was merged into `main`.')
    expect(heard(id)).toContain('merge `origin/main` into your branch')
    bringMainIn(id)
    work(id, 'logout.ts')
    host.open(get(id).branch!, 'Add the logout')
    await finish(id)
    expect(get(id)).toMatchObject({ pr: { number: 2, state: 'open' } })
    await say(id, 'Thanks. Rename it, please.')
    expect(heard(id)).not.toContain('was merged')
  })

  it('an answer without a change opens nothing, and the thread stays open for whoever asked', async () => {
    begin('gitlab')
    const id = await withRequest()
    host.merge(1)
    await poll(id)
    await say(id, 'How do I use it?')
    await finish(id)
    expect(host.requests).toHaveLength(1)
    expect(get(id).resolvedAt).toBeUndefined()
    expect(buttons(get(id))).toEqual(['review_pr'])

    // the host tells of the merge a second time, as it does when it got no answer
    await poll(id)
    await poll(id)
    expect(get(id).resolvedAt).toBeUndefined()
    expect(news()).toEqual(['merged'])
  })

  it('where a request is opened only when asked, the card has Create PR for what was pushed since', async () => {
    {
      begin('gitlab', { landing: 'push_branch' })
      const th = newThreadsId('thr')
      updateThreads(root, slug, threads => { threads.push({ id: th, title: 'Add the login', task: 'x', createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] } as never) })
      await runner.schedule('ws', projectId)
      await rest()
      work(th, 'login.ts')
      await finish(th)
      expect(buttons(get(th))).toEqual(['create_pr'])
      await runner.prAction('ws', projectId, th, 'create_pr')
      host.merge(1)
      await poll(th)
      await say(th, 'And the logout.')
      expect(heard(th)).toContain('with Create PR on your card')
      work(th, 'logout.ts')
      await finish(th)
      expect(host.requests).toHaveLength(1)
      expect(get(th).pr?.number).toBe(1)
      expect(buttons(get(th))).toEqual(['create_pr', 'review_pr'])
      await runner.prAction('ws', projectId, th, 'create_pr')
      await rest()
      expect(get(th).pr).toMatchObject({ number: 2, state: 'open' })
      expect(buttons(get(th))).not.toContain('create_pr')
    }
  })
})

describe('merged while the thread works', () => {
  it('it stays open, is told at once, and its later commits get a request', async () => {
    begin('gitlab')
    const id = await withRequest()
    await say(id, 'And now the logout, please.')
    host.merge(1)
    await poll(id)
    expect(threadState(get(id))).toBe('working')
    expect(heard(id)).toContain('Merge request !1, which is yours, was merged into `main` while you work.')
    expect(news()).toEqual(['merged_goes_on'])
    bringMainIn(id)
    work(id, 'logout.ts')
    await finish(id)
    expect(get(id)).toMatchObject({ pr: { number: 2, state: 'open' } })
    expect(get(id).resolvedAt).toBeUndefined()
    expect(news()).toEqual(['merged_goes_on'])
  })

  it('with nothing that came later it is resolved after its turn', async () => {
    begin('gitlab')
    const id = await withRequest()
    // not the person's words, which would want more of it: the coordinator's
    await sayByCoordinator(id, 'Look at the last comment.')
    host.merge(1)
    await poll(id)
    expect(threadState(get(id))).toBe('working')
    await finish(id)
    expect(get(id).resolvedBy).toBe('coordinator')
    expect(news()).toEqual(['merged_goes_on', 'merged'])
  })

  it('commits that it did not push keep it open', async () => {
    begin('gitlab')
    const id = await withRequest()
    await sayByCoordinator(id, 'Add the logout.')
    host.merge(1)
    await poll(id)
    work(id, 'logout.ts', { pushes: false })
    await finish(id)
    expect(get(id).resolvedAt).toBeUndefined()
    expect(get(id).endedPrs).toMatchObject([{ later: 'here' }])
    expect(buttons(get(id))).toEqual(['review_pr'])
    expect(host.requests).toHaveLength(1)
  })

  it('GitHub, and nobody knew of the merge before it pushed: the agent is sent back to it, once', async () => {
    begin('agent')
    const id = await withRequest()
    await say(id, 'And now the logout, please.')
    host.merge(1, { keepsBranch: true })
    work(id, 'logout.ts')
    const before = count(id)
    await finish(id)
    expect(count(id)).toBe(before + 1)
    expect(heard(id)).toContain('You pushed commits after the merge, so they are in no pull request now.')
    expect(heard(id)).toContain('open a new pull request')
    expect(news()).toEqual(['merged_goes_on'])
    expect(threadState(get(id))).toBe('working')
    // it says that they are not needed: nobody asks again, and the card offers them
    await finish(id)
    expect(count(id)).toBe(before + 1)
    expect(buttons(get(id))).toEqual(['create_pr', 'review_pr'])
    expect(get(id).resolvedAt).toBeUndefined()
  })

  it('what the host brought into the branch itself is no later work', async () => {
    begin('agent')
    const id = await withRequest()
    await say(id, 'Look at the last comment.')
    // "Update branch" on the page of the request, then the merge: this clone has seen neither
    const desk = join(dir, 'desk')
    execFileSync('git', ['clone', '-q', '-b', get(id).branch!, bare, desk])
    sh(desk, 'config', 'user.email', 'lead@example.com')
    sh(desk, 'config', 'user.name', 'Lead')
    sh(desk, 'commit', '-q', '--allow-empty', '-m', 'By the lead')
    sh(desk, 'push', '-q', 'origin', 'HEAD')
    host.merge(1, { keepsBranch: true })
    const before = count(id)
    await finish(id)
    expect(count(id)).toBe(before)
    expect(laterWork(get(id))).toBeUndefined()
  })
})

describe('closed without a merge', () => {
  it('nobody opens another one by itself; the thread is told, and the card offers it', async () => {
    begin('gitlab')
    const id = await withRequest()
    host.close(1)
    await poll(id)
    expect(news()).toEqual(['closed'])
    expect(get(id).resolvedAt).toBeUndefined()
    await say(id, 'Do it with a cookie instead.')
    expect(heard(id)).toContain('Merge request !1, which is yours, was closed without being merged.')
    expect(heard(id)).toContain('open no other merge request on your own')
    work(id, 'cookie.ts')
    await finish(id)
    expect(host.requests).toHaveLength(1)
    expect(buttons(get(id))).toEqual(['create_pr', 'review_pr'])
    // pressed by two people at the same moment: one request, and both have it
    const both = await Promise.all(['ann', 'bob'].map(who => runner.prAction('ws', projectId, id, 'create_pr', who)))
    expect(both.map(({ pr }) => pr?.number)).toEqual([2, 2])
    await rest()
    expect(host.requests).toHaveLength(2)
    expect(get(id).pr).toMatchObject({ number: 2, state: 'open' })
  })

  it('open again at its host: the same request goes on, and its next end is news', async () => {
    begin('gitlab')
    const id = await withRequest()
    host.close(1)
    await poll(id)
    host.requests[0]!.state = 'open'
    await poll(id)
    expect(get(id).endedPrs).toBeUndefined()
    await say(id, 'More.')
    expect(heard(id)).not.toContain('was closed')
    work(id, 'cookie.ts')
    await finish(id)
    expect(host.requests).toHaveLength(1)
    host.merge(1)
    await poll(id)
    expect(news()).toEqual(['closed', 'merged'])
    expect(get(id).resolvedBy).toBe('coordinator')
  })
})

it('a host that is busy just then: nothing is resolved or opened on a guess, and it is looked at again', async () => {
  begin('gitlab')
  const id = await withRequest()
  await sayByCoordinator(id, 'Add the logout.')
  host.merge(1)
  await poll(id)
  work(id, 'logout.ts')
  host.away = 1
  await finish(id)
  expect(get(id).resolvedAt).toBeUndefined()
  expect(get(id).pr).toMatchObject({ number: 1, state: 'merged' })
  expect(get(id).prLookup).toBe(1)
  await watcher.tick()
  await rest()
  expect(get(id).pr).toMatchObject({ number: 2, state: 'open' })
})

it('pushed after a merge that nobody knew of, and the host was down when the turn ended: the watcher finds it, and does not resolve the thread over it', async () => {
  begin('gitlab')
  const id = await withRequest()
  await sayByCoordinator(id, 'Add the logout.')
  host.merge(1, { keepsBranch: true })
  work(id, 'logout.ts')
  host.isDown = true
  await finish(id)
  expect(get(id).pr).toMatchObject({ number: 1, state: 'open' })
  // what the watcher asks for first answers again, the rest not yet
  await poll(id)
  expect(get(id).pr).toMatchObject({ number: 1, state: 'merged' })
  expect(get(id).resolvedAt).toBeUndefined()
  expect(news()).toEqual([])
  host.isDown = false
  await poll(id)
  expect(get(id).resolvedAt).toBeUndefined()
  expect(get(id).pr).toMatchObject({ number: 2, state: 'open' })
  expect(news()).toEqual(['merged_goes_on'])
})
