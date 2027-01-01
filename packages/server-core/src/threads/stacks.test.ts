/** PRQ-10 (#2324): a stack of pull requests stays right, against a real Git server: what each request shows, whose commits stay, what is asked of whom. */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { project, StackWorld } from './stacks.test-support'

setDefaultTimeout(30_000)

let w: StackWorld
beforeEach(() => { w = new StackWorld() })
afterEach(() => { w.dispose() })

const lines = (n: number, change: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join('\n') + '\n'

/** Three parts: a changes the shared file at 3, b at 10, c at 20, and each adds a file of its own. */
async function three(): Promise<void> {
  w.byHand('main', { 'shared.txt': lines(30) })
  w.part('a')
  w.work('a', { 'shared.txt': lines(30, { 3: 'of a' }), 'a.txt': 'a\n' })
  w.part('b', 'a')
  w.work('b', { 'shared.txt': lines(30, { 3: 'of a', 10: 'of b' }), 'b.txt': 'b\n' })
  w.part('c', 'b')
  w.work('c', { 'shared.txt': lines(30, { 3: 'of a', 10: 'of b', 20: 'of c' }), 'c.txt': 'c\n' })
  for (const id of ['a', 'b', 'c']) w.open(id)
  await w.settle()
}
const own = (id: string, at: number) => `+++ b/${id}.txt\n+${id}\n+++ b/shared.txt\n-line ${at}\n+of ${id}`

describe('a stack that is begun', () => {
  it('each request shows its own change, its size, and where it stands', async () => {
    await three()
    expect([w.shows('a'), w.shows('b'), w.shows('c')]).toEqual([own('a', 3), own('b', 10), own('c', 20)])
    expect(w.threads.map(th => th.stack!.size)).toEqual([{ added: 2, removed: 1 }, { added: 2, removed: 1 }, { added: 2, removed: 1 }])
    expect(w.requests.map(one => one.body)).toEqual([
      'Part a does this.\n\n<!-- nexgile-stack -->\nPart 1 of 3: **#220** → [#221](https://github.com/acme/shop/pull/221) → [#222](https://github.com/acme/shop/pull/222)\n<!-- /nexgile-stack -->\n\n## How it was checked\nTests.',
      'Part b does this.\n\n<!-- nexgile-stack -->\nPart 2 of 3: [#220](https://github.com/acme/shop/pull/220) → **#221** → [#222](https://github.com/acme/shop/pull/222)\n<!-- /nexgile-stack -->\n\n## How it was checked\nTests.',
      'Part c does this.\n\n<!-- nexgile-stack -->\nPart 3 of 3: [#220](https://github.com/acme/shop/pull/220) → [#221](https://github.com/acme/shop/pull/221) → **#222**\n<!-- /nexgile-stack -->\n\n## How it was checked\nTests.',
    ])
  })

  it('a second look does nothing: no commit, no call, no line in the chat', async () => {
    await three()
    const before = [w.calls.length, w.news.length, ...w.threads.map(th => w.onServer(th.branch!))]
    await w.settle()
    w.start()
    await w.settle()
    expect([w.calls.length, w.news.length, ...w.threads.map(th => w.onServer(th.branch!))]).toEqual(before)
  })

  it('with the switch off nothing of it happens', async () => {
    w.isOn = false
    await three()
    w.merge('a', 'squash')
    await w.settle()
    expect([w.calls, w.news, w.of('b').into]).toEqual([[], [], w.thread('a').branch!])
  })
})

describe('the lowest is merged', () => {
  for (const method of ['squash', 'rebase', 'merge'] as const) {
    it(`with a ${method}: the next one goes into the default branch, and shows only its own change`, async () => {
      await three()
      w.byHand('main', { 'elsewhere.txt': 'x\n' })
      w.merge('a', method)
      await w.settle()
      expect(w.of('b').into).toBe('main')
      expect(w.of('c').into).toBe(w.thread('b').branch!)
      expect([w.shows('b'), w.shows('c')]).toEqual([own('b', 10), own('c', 20)])
      expect(w.news).toEqual([expect.objectContaining({ what: 'moved', threadId: 'b', request: '#221', below: '#220', how: method, onto: 'main' })])
      expect(w.thread('b')).toMatchObject({ base: 'origin/main', stack: { on: 'a', landed: { base: 'origin/main', how: method } } })
      expect(w.of('b').body).toContain('Part 2 of 3: [#220](https://github.com/acme/shop/pull/220) (merged) → **#221**')
      // both worktrees have it, and nothing is left open
      for (const id of ['b', 'c']) {
        expect(w.sh(w.thread(id).worktree!, 'rev-parse', 'HEAD')).toBe(w.onServer(w.thread(id).branch!)!)
        expect(w.sh(w.thread(id).worktree!, 'status', '--porcelain')).toBe('')
        expect(w.thread(id).stack).not.toContainAnyKeys(['moving', 'work', 'conflict', 'problem'])
      }
      w.merge('b', method)
      await w.settle()
      w.merge('c', method)
      await w.settle()
      expect(w.file('main', 'shared.txt')).toBe(lines(30, { 3: 'of a', 10: 'of b', 20: 'of c' }).trim())
      expect(w.sh(w.origin, 'ls-tree', '--name-only', 'main').split('\n')).toEqual(['README.md', 'a.txt', 'b.txt', 'c.txt', 'elsewhere.txt', 'shared.txt'])
    })
  }

  for (const onDelete of ['retargets', 'closes', 'nothing'] as const) {
    it(`and its branch is deleted, on a host that ${onDelete === 'closes' ? 'closes requests whose branch below goes, but not after a merge' : onDelete === 'nothing' ? 'does nothing about it' : 'changes the base itself'}`, async () => {
      w.onDelete = onDelete
      await three()
      w.merge('a', 'squash', { deletes: true })
      expect(w.of('b').into).toBe(onDelete === 'retargets' ? 'main' : w.thread('a').branch!)
      await w.settle()
      expect([w.of('b').state, w.of('b').into, w.shows('b'), w.shows('c')]).toEqual(['open', 'main', own('b', 10), own('c', 20)])
      w.merge('b', 'squash', { deletes: true })
      await w.settle()
      expect([w.of('c').state, w.of('c').into, w.shows('c')]).toEqual(['open', 'main', own('c', 20)])
    })
  }

  it('two at once, before anybody looked', async () => {
    await three()
    w.merge('a', 'squash')
    w.of('b').into = 'main'
    w.read()
    // the host merges what the page shows: both changes of b and a, with a's twice, as Git puts them together
    w.merge('b', 'squash')
    await w.settle()
    expect([w.of('c').into, w.shows('c')]).toEqual(['main', own('c', 20)])
  })

  it('into the branch of the one below it: the next stands on that one then', async () => {
    await three()
    w.merge('b', 'squash')
    await w.settle()
    expect(w.thread('c').stack!.on).toBe('a')
    expect([w.of('c').into, w.shows('c')]).toEqual([w.thread('a').branch!, own('c', 20)])
    w.merge('a', 'squash')
    await w.settle()
    expect([w.of('c').into, w.shows('c')]).toEqual(['main', own('c', 20)])
  })
})

describe('a lower one changes', () => {
  for (const how of ['merge', 'rebase'] as const) {
    it(`those above get it in order (${how}), and the chat says it once`, async () => {
      w.how = how
      await three()
      const before = w.onServer(w.thread('c').branch!)!
      w.work('a', { 'shared.txt': lines(30, { 3: 'of a', 5: 'more of a' }) })
      await w.settle()
      expect(w.file(w.thread('c').branch!, 'shared.txt')).toBe(lines(30, { 3: 'of a', 5: 'more of a', 10: 'of b', 20: 'of c' }).trim())
      expect([w.shows('b'), w.shows('c')]).toEqual([own('b', 10), own('c', 20)])
      expect(w.news.filter(one => one.what === 'updated')).toEqual([expect.objectContaining({ request: '#221, #222', below: '#220', count: 2 })])
      const merges = w.sh(w.origin, 'rev-list', '--merges', '--count', w.thread('c').branch!)
      expect(merges).toBe(how === 'rebase' ? '0' : '2')
      expect(w.sh(w.origin, 'log', '--format=%H', w.thread('c').branch!).includes(before)).toBe(how === 'merge')
      expect(w.sh(w.thread('c').worktree!, 'rev-parse', 'HEAD')).toBe(w.onServer(w.thread('c').branch!)!)
      expect(w.told).toEqual([])
    })
  }

  it('a person pushed to the middle one by hand: their commit stays, also where the workstream rebases', async () => {
    w.how = 'rebase'
    await three()
    const theirs = w.byHand(w.thread('b').branch!, { 'hand.txt': 'by hand\n' })
    await w.settle()
    expect(w.sh(w.thread('b').worktree!, 'rev-parse', 'HEAD')).toBe(theirs)
    w.work('a', { 'a.txt': 'a\nmore\n' })
    await w.settle()
    w.merge('a', 'squash')
    await w.settle()
    for (const id of ['b', 'c']) expect(w.sh(w.origin, 'log', '--format=%H %an', w.thread(id).branch!)).toContain(`${theirs} Ann`)
    expect(w.shows('b')).toBe(`+++ b/b.txt\n+b\n+++ b/hand.txt\n+by hand\n+++ b/shared.txt\n-line 10\n+of b`)
    expect(w.shows('c')).toBe(own('c', 20))
  })

  it('a conflict goes to the thread whose part it is, once, and the rest waits for it', async () => {
    await three()
    w.work('a', { 'shared.txt': lines(30, { 3: 'of a', 10: 'a takes ten' }) })
    await w.settle()
    expect(w.told.map(one => one.threadId)).toEqual(['b'])
    expect(w.told[0]!.text).toContain('#220, which your branch `nexgile/thread-12345678/b` stands on, has changed. Bringing your branch up to date has a conflict in: shared.txt.')
    expect(w.thread('b').stack!.conflict).toMatchObject({ files: ['shared.txt'], isTold: true })
    await w.settle()
    w.start()
    await w.settle()
    expect(w.told).toHaveLength(1)
    expect(w.news.filter(one => one.what === 'conflict')).toEqual([expect.objectContaining({ request: '#221', below: '#220', files: ['shared.txt'] })])

    w.doAsTold('b', () => lines(30, { 3: 'of a', 10: 'a takes ten, of b' }))
    await w.settle()
    expect(w.thread('b').stack!.conflict).toBeUndefined()
    expect(w.shows('b')).toBe('+++ b/b.txt\n+b\n+++ b/shared.txt\n-a takes ten\n+a takes ten, of b')
    expect(w.shows('c')).toBe(own('c', 20))
  })

  it('a conflict after a squash below is the thread\'s too, and then the request moves', async () => {
    await three()
    w.byHand('main', { 'shared.txt': lines(30, { 10: 'main takes ten' }) })
    w.merge('a', 'squash')
    await w.settle()
    expect(w.told[0]!.text).toContain('#220, which your branch `nexgile/thread-12345678/b` stood on, was merged')
    // it did not change: `onto` says that the part moves
    expect(w.news.filter(one => one.what === 'conflict')).toEqual([expect.objectContaining({ request: '#221', onto: 'main', files: ['shared.txt'] })])
    expect(w.of('b').into).toBe(w.thread('a').branch!)
    w.doAsTold('b', () => lines(30, { 3: 'of a', 10: 'main takes ten, of b' }))
    await w.settle()
    expect(w.of('b').into).toBe('main')
    expect(w.shows('b')).toBe('+++ b/b.txt\n+b\n+++ b/shared.txt\n-main takes ten\n+main takes ten, of b')
    expect([w.told.length, w.shows('c')]).toEqual([1, own('c', 20)])
  })

  it('a thread that works is left alone until its turn ends', async () => {
    await three()
    w.busy.add('b')
    const before = w.onServer(w.thread('b').branch!)
    w.work('a', { 'a.txt': 'a\nmore\n' })
    await w.settle()
    expect(w.onServer(w.thread('b').branch!)).toBe(before)
    w.busy.clear()
    await w.settle()
    expect(w.file(w.thread('c').branch!, 'a.txt')).toBe('a\nmore')
  })

  it('one that begins to work while its stack is looked at keeps its branch', async () => {
    await three()
    const before = w.onServer(w.thread('b').branch!)
    w.merge('a', 'squash')
    w.cut = where => { if (where === 'record') w.busy.add('b') }
    await w.settle()
    expect([w.onServer(w.thread('b').branch!), w.of('b').into]).toEqual([before, w.thread('a').branch!])
    w.cut = undefined
    w.busy.clear()
    await w.settle()
    expect([w.of('b').into, w.shows('b')]).toEqual(['main', own('b', 10)])
  })

  it('work that the thread did not push stays its own, and work that it did not commit is not touched', async () => {
    await three()
    w.work('b', { 'later.txt': 'not pushed\n' }, { push: false })
    w.work('a', { 'a.txt': 'a\nmore\n' })
    await w.settle()
    expect(w.file(w.thread('b').branch!, 'later.txt')).toBeUndefined()
    expect(w.file(w.thread('b').branch!, 'a.txt')).toBe('a\nmore')
    const at = w.thread('b').worktree!
    expect(readFileSync(join(at, 'later.txt'), 'utf8') + readFileSync(join(at, 'a.txt'), 'utf8')).toBe('not pushed\na\nmore\n')
    writeFileSync(join(at, 'b.txt'), 'in the middle of it\n')
    w.work('a', { 'a.txt': 'a\neven more\n' })
    await w.settle()
    expect(w.file(w.thread('b').branch!, 'a.txt')).toBe('a\neven more')
    expect(readFileSync(join(at, 'b.txt'), 'utf8')).toBe('in the middle of it\n')
    w.sh(at, 'checkout', '-q', '--', 'b.txt')
    await w.settle()
    expect(readFileSync(join(at, 'a.txt'), 'utf8')).toBe('a\neven more\n')
  })
})

describe('who may', () => {
  it('pushes that are asked about are the thread\'s: it is told the merge, and the request moves after its push', async () => {
    await three()
    w.isFree = false
    const before = w.onServer(w.thread('b').branch!)
    w.merge('a', 'squash')
    await w.settle()
    await w.settle()
    expect(w.onServer(w.thread('b').branch!)).toBe(before)
    expect(w.told).toHaveLength(1)
    expect(w.told[0]!.text).toContain('Bring your branch up to date: it is one merge without a conflict.')
    w.doAsTold('b', () => '')
    await w.settle()
    expect([w.of('b').into, w.shows('b')]).toEqual(['main', own('b', 10)])
  })

  it('people who may not write there: nothing is pushed or changed, and the card says why', async () => {
    await three()
    w.noWrite = 'Olivia may not write to acme/shop.'
    const before = w.onServer(w.thread('b').branch!)
    w.merge('a', 'squash')
    await w.settle()
    expect([w.onServer(w.thread('b').branch!), w.of('b').into, w.thread('b').stack!.problem]).toEqual([before, w.thread('a').branch!, w.noWrite])
    w.noWrite = undefined
    await w.settle()
    expect([w.of('b').into, w.shows('b'), w.thread('b').stack!.problem]).toEqual(['main', own('b', 10), undefined])
  })

  it('and lost the right between two steps: the request is not moved either', async () => {
    await three()
    w.bases = false
    w.merge('a', 'squash')
    await w.settle()
    w.bases = true
    w.noWrite = 'Olivia may not write to acme/shop.'
    await w.settle()
    expect([w.of('b').into, w.thread('b').stack!.problem]).toEqual([w.thread('a').branch!, w.noWrite])
    w.noWrite = undefined
    await w.settle()
    expect([w.of('b').into, w.shows('b')]).toEqual(['main', own('b', 10)])
  })

  it('nor is a closed one opened again, or the branch below it put back', async () => {
    w.onDelete = 'closes'
    await three()
    w.deleteBranch(w.thread('a').branch!)
    await w.settle()
    w.noWrite = 'Olivia may not write to acme/shop.'
    await w.stacks.letGo('ws', project, 'b', 'without').catch(() => {})
    await w.settle()
    expect([w.of('b').state, w.thread('b').stack!.problem, w.onServer(w.thread('a').branch!)]).toEqual(['closed', w.noWrite, undefined])
    expect(w.calls.filter(call => call.startsWith('reopen'))).toEqual([])
  })

  it('a request that somebody let go into another branch is left alone, and said once', async () => {
    await three()
    w.byHand('main', {}, 'x')
    w.sh(w.person, 'push', '-q', 'origin', 'HEAD:refs/heads/release')
    w.of('b').into = 'release'
    w.read()
    const before = w.onServer(w.thread('b').branch!)
    w.work('a', { 'a.txt': 'a\nmore\n' })
    await w.settle()
    await w.settle()
    expect([w.of('b').into, w.onServer(w.thread('b').branch!), w.thread('b').stack!.elsewhere]).toEqual(['release', before, 'release'])
    expect(w.news.filter(one => one.what === 'elsewhere')).toHaveLength(1)
    w.of('b').into = w.thread('a').branch!
    w.read()
    await w.settle()
    expect(w.thread('b').stack!.elsewhere).toBeUndefined()
    expect(w.file(w.thread('b').branch!, 'a.txt')).toBe('a\nmore')
  })
})

describe('a part that goes away', () => {
  it('closed without a merge: a person decides, and the change can come along', async () => {
    await three()
    w.close('a')
    await w.settle()
    await w.settle()
    expect(w.news.filter(one => one.what === 'closed_below')).toEqual([expect.objectContaining({ request: '#221', below: '#220' })])
    expect(w.of('b').into).toBe(w.thread('a').branch!)
    await w.stacks.letGo('ws', project, 'b', 'along')
    expect(w.of('b').into).toBe('main')
    expect(w.shows('b')).toContain('+of a')
    expect(w.shows('c')).toBe(own('c', 20))
  })

  for (const isForeign of [false, true]) {
    it(`or be left out${isForeign ? ', with a commit of a person in it' : ''}`, async () => {
      await three()
      const theirs = isForeign ? w.byHand(w.thread('b').branch!, { 'hand.txt': 'by hand\n' }) : undefined
      w.close('a')
      await w.settle()
      await w.stacks.letGo('ws', project, 'b', 'without')
      expect(w.of('b').into).toBe('main')
      expect(w.shows('b')).toBe(isForeign ? '+++ b/b.txt\n+b\n+++ b/hand.txt\n+by hand\n+++ b/shared.txt\n-line 10\n+of b' : own('b', 10))
      expect(w.shows('c')).toBe(own('c', 20))
      expect(w.news.at(-1)).toMatchObject({ what: 'let_go', request: '#221', below: '#220', how: 'without', onto: 'main' })
      if (theirs) expect(w.sh(w.origin, 'log', '--format=%H', w.thread('b').branch!)).toContain(theirs)
      expect(() => w.stacks.letGo('ws', project, 'b', 'without')).toThrow('not closed any more')
    })
  }

  it('a middle one: the next stands on the lowest then', async () => {
    await three()
    w.close('b')
    await w.settle()
    await w.stacks.letGo('ws', project, 'c', 'without')
    expect([w.thread('c').stack!.on, w.of('c').into, w.shows('c')]).toEqual(['a', w.thread('a').branch!, own('c', 20)])
  })

  it('the host closed the one above because the branch went: it is opened again with the decision', async () => {
    w.onDelete = 'closes'
    await three()
    w.deleteBranch(w.thread('a').branch!)
    expect([w.of('a').state, w.of('b').state]).toEqual(['closed', 'closed'])
    await w.settle()
    expect(w.thread('b').stack!.isClosedWithBase).toBe(true)
    await w.stacks.letGo('ws', project, 'b', 'without')
    expect([w.of('b').state, w.of('b').into, w.shows('b')]).toEqual(['open', 'main', own('b', 10)])
    expect(w.onServer(w.thread('a').branch!)).toBeUndefined()
    expect(w.news.map(one => one.what)).toContain('reopened')
  })

  it('one that a person closed stays closed', async () => {
    w.onDelete = 'closes'
    await three()
    w.close('b')
    w.merge('a', 'squash', { deletes: true })
    await w.settle()
    expect([w.of('b').state, w.thread('b').stack!.isClosedWithBase]).toEqual(['closed', undefined])
  })

  it('nothing is left of one: it is said, and the next stands on what is below', async () => {
    await three()
    w.work('a', { 'shared.txt': lines(30, { 3: 'of a', 10: 'of b' }), 'b.txt': 'b\n' })
    await w.settle()
    expect(w.thread('b').stack!.isEmpty).toBe(true)
    expect(w.news.filter(one => one.what === 'empty')).toEqual([expect.objectContaining({ request: '#221', below: '#220' })])
    expect([w.of('c').into, w.shows('c')]).toEqual([w.thread('a').branch!, own('c', 20)])
    w.merge('a', 'squash')
    await w.settle()
    expect([w.of('c').into, w.shows('c')]).toEqual(['main', own('c', 20)])
  })

  it('two stacks on the same one both go on', async () => {
    await three()
    w.part('d', 'a')
    w.work('d', { 'd.txt': 'd\n' })
    w.open('d')
    await w.settle()
    expect(w.of('a').body).toContain('Part 1 of 3: **#220**')
    expect(w.of('a').body).toContain('Part 1 of 2: **#220** → [#223]')
    w.merge('a', 'squash')
    await w.settle()
    expect([w.of('b').into, w.of('d').into, w.shows('b'), w.shows('d')]).toEqual(['main', 'main', own('b', 10), '+++ b/d.txt\n+d'])
  })
})

describe('trouble', () => {
  it('a Git server that is away, and a host that refuses: said on the part, and done the next time', async () => {
    await three()
    w.merge('a', 'squash')
    w.bases = false
    await w.settle()
    expect(w.thread('b').stack!.problem).toBe('HTTP 502')
    w.bases = true
    w.sh(w.repo, 'remote', 'set-url', 'origin', join(w.dir, 'nowhere.git'))
    await w.settle()
    expect(w.thread('b').stack!.problem).toContain('nowhere.git')
    w.sh(w.repo, 'remote', 'set-url', 'origin', w.origin)
    await w.settle()
    expect([w.of('b').into, w.shows('b'), w.thread('b').stack!.problem]).toEqual(['main', own('b', 10), undefined])
    expect(w.news.filter(one => one.what === 'moved')).toHaveLength(1)
  })

  it('a thread on a machine of its own gets its requests right, and does the merge itself when there is a conflict', async () => {
    await three()
    w.far.add('b')
    const before = w.sh(w.thread('b').worktree!, 'rev-parse', 'HEAD')
    w.merge('a', 'squash')
    await w.settle()
    expect([w.of('b').into, w.shows('b')]).toEqual(['main', own('b', 10)])
    expect(w.sh(w.thread('b').worktree!, 'rev-parse', 'HEAD')).toBe(before)
  })
})
