/**
 * #2305: other people push to a thread's branch, or write its history anew, while the thread rests. Its next turn begins with what they did, and no message waits for a host
 * that does not answer. What Git does with each of these states is tested in `others-commits.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { updateThreads } from '@nexgile/shared/threads'
import { bare, begin, count, dir, finish, get, heard, host, projectId, rest, root, runner, say, sayByCoordinator, setUp, sh, slug, tearDown, withRequest, work } from './__fixtures__/git-host-world'

setDefaultTimeout(60_000)

beforeEach(setUp)
afterEach(tearDown)

/** A colleague's clone that stands on the thread's branch. */
function colleague(id: string): string {
  const desk = join(dir, 'colleague')
  execFileSync('git', ['clone', '-q', '-b', get(id).branch!, bare, desk])
  sh(desk, 'config', 'user.email', 'mia@example.com')
  sh(desk, 'config', 'user.name', 'Mia')
  return desk
}
function commits(desk: string, file: string, text = `export const by = 'Mia'\n`): string {
  writeFileSync(join(desk, file), text)
  sh(desk, 'add', '.')
  sh(desk, 'commit', '-qm', `Mia changes ${file}`)
  return sh(desk, 'rev-parse', 'HEAD')
}
const head = (id: string) => sh(get(id).worktree!, 'rev-parse', 'HEAD')

describe('a colleague pushed to the branch of a thread that rests', () => {
  for (const by of ['agent', 'gitlab'] as const) {
    it(`${by}: their commit is in its folder before the turn, the thread hears of it once, and it does not count as the turn's`, async () => {
      begin(by)
      const id = await withRequest()
      const desk = colleague(id)
      const theirs = commits(desk, 'review.ts')
      sh(desk, 'push', '-q')
      await say(id, 'Now the logout, please.')
      expect(head(id)).toBe(theirs)
      expect(heard(id)).toContain(`Other people pushed to your branch \`${get(id).branch}\` since your last turn. Your folder has their commits already.`)
      expect(heard(id)).toContain(`${theirs.slice(0, 10)} Mia changes review.ts (Mia)`)
      const start = sh(get(id).worktree!, 'for-each-ref', '--format=%(refname)', `refs/nexgile/turns/`).split('\n').filter(Boolean)
      expect(start.some(ref => sh(get(id).worktree!, 'ls-tree', '--name-only', ref).includes('review.ts'))).toBe(true)
      work(id, 'logout.ts')
      await finish(id)
      await say(id, 'Thank you.')
      expect(heard(id)).not.toContain('Other people pushed')
      expect(sh(bare, 'log', '--format=%an', '-2', get(id).branch!)).toBe('Dev\nMia')
    })
  }

  it('the message of the coordinator tells it too', async () => {
    begin('agent')
    const id = await withRequest()
    const desk = colleague(id)
    commits(desk, 'review.ts')
    sh(desk, 'push', '-q')
    await sayByCoordinator(id, 'Look at the tests again.')
    expect(heard(id)).toContain('Other people pushed to your branch')
    expect(existsSync(join(get(id).worktree!, 'review.ts'))).toBe(true)
  })

  it('it has a commit that it did not push: nothing moves, and it is told to merge', async () => {
    begin('agent')
    const id = await withRequest()
    const desk = colleague(id)
    commits(desk, 'review.ts')
    sh(desk, 'push', '-q')
    work(id, 'draft.ts', { pushes: false })
    const own = head(id)
    await say(id, 'Go on.')
    expect(head(id)).toBe(own)
    expect(heard(id)).toContain(`run \`git merge origin/${get(id).branch}\` before you go on`)
  })

  it('a rebase at the host: it stands at the new history, and the commit from before is kept', async () => {
    begin('agent')
    const id = await withRequest()
    const before = head(id)
    const desk = colleague(id)
    sh(desk, 'checkout', '-q', 'main')
    commits(desk, 'main.ts')
    sh(desk, 'push', '-q')
    sh(desk, 'checkout', '-q', get(id).branch!)
    sh(desk, 'rebase', '-q', 'main')
    sh(desk, 'push', '-q', '--force')
    await say(id, 'Go on.')
    expect(head(id)).toBe(sh(desk, 'rev-parse', 'HEAD'))
    expect(heard(id)).toContain('wrote the history of your branch')
    expect(sh(get(id).worktree!, 'for-each-ref', '--format=%(objectname)', 'refs/nexgile/rewritten/')).toBe(before)
    // what it does next goes onto it without force
    work(id, 'logout.ts')
    expect(sh(bare, 'rev-parse', get(id).branch!)).toBe(head(id))
  })

  it('its folder was removed meanwhile: it comes back, and then their commit', async () => {
    begin('agent')
    const id = await withRequest()
    await runner.resolveThread('ws', projectId, id, 'person')
    await rest()
    expect(existsSync(get(id).worktree!)).toBe(false)
    const desk = colleague(id)
    const theirs = commits(desk, 'review.ts')
    sh(desk, 'push', '-q')
    await say(id, 'One more thing.')
    expect(head(id)).toBe(theirs)
    expect(heard(id)).toContain('Other people pushed to your branch')
  })
})

describe('no message is lost or late because of the host', () => {
  it('it does not answer: the turn begins without a word about it', async () => {
    begin('agent')
    const id = await withRequest()
    host.isDown = true
    renameSync(bare, `${bare}.away`)
    await say(id, 'Go on.')
    expect(heard(id)).not.toContain('your branch `')
    renameSync(`${bare}.away`, bare)
  })

  it('it is slow: whoever wrote hears at once that the thread goes on, and the message arrives afterwards, with what is new', async () => {
    begin('agent')
    const id = await withRequest()
    const desk = colleague(id)
    commits(desk, 'review.ts')
    sh(desk, 'push', '-q')
    const slow = join(dir, 'slow.sh')
    writeFileSync(slow, '#!/bin/sh\nsleep 4\nexec git-upload-pack "$@"\n')
    chmodSync(slow, 0o755)
    sh(get(id).worktree!, 'config', 'remote.origin.uploadpack', slow)
    const [before, began] = [count(id), Date.now()]
    await runner.sendFromPerson('ws', projectId, id, 'Go on.')
    expect(Date.now() - began).toBeLessThan(3800)
    expect(count(id)).toBe(before)
    while (count(id) === before) await Bun.sleep(10)
    expect(heard(id)).toContain('Other people pushed to your branch')
  })

  it('a thread that pushed nothing asks no host', async () => {
    begin('agent')
    const id = await withRequest()
    updateThreads(root, slug, threads => { const th = threads.find(one => one.id === id)!; th.pr = undefined; th.pushed = undefined })
    const desk = colleague(id)
    commits(desk, 'review.ts')
    sh(desk, 'push', '-q')
    const before = head(id)
    await say(id, 'Go on.')
    expect(head(id)).toBe(before)
  })
})
