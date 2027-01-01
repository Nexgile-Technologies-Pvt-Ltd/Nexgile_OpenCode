/** PRQ-10: the rules of a stack of pull requests: its order, what waits for what, the line in each text, and what cannot be a stack. */
import { describe, expect, test } from 'bun:test'
import {
  isMerging, mergeableParts, ONE_REPOSITORY, partsFromBelow, partsOfStarted, STACK_PARTS_MAX, stackByPart, stackHold, stackHoldText, stackLines, stackNewsText, stackPlaces, stackRefusal, stackRows,
  stackRules, stacksIn, stacksOf, stackTakeText, standsOn, waitsForStack, wantedBase, withStackLines, type StackNews,
} from '../stacks.ts'
import type { ThreadPr, ThreadRecord } from '../types.ts'

const at = '2027-01-01T08:00:00.000Z'
const commit = (n: number) => String(n).repeat(40).slice(0, 40)
type Stack = NonNullable<ThreadRecord['stack']>
const part = (id: string, more: Partial<Omit<ThreadRecord, 'pr'>> & { pr?: Partial<ThreadPr> | number } = {}): ThreadRecord => {
  const { pr, ...rest } = more
  const given = typeof pr === 'number' ? { number: pr } : pr
  return {
    id, title: `Part ${id}`, task: 'x', state: 'idle', createdAt: at, branch: `threads/${id}`, base: 'origin/main', isolation: 'worktree', ...rest,
    ...(given ? { pr: { number: 1, state: 'open', url: `https://github.com/acme/shop/pull/${given.number ?? 1}`, checks: 'passing', review: 'none', mergeable: 'mergeable', ...given } } : {}),
  } as unknown as ThreadRecord
}
const on = (id: string, more: Partial<Stack> = {}): Stack => ({ on: id, ...more })
const three = (a: Parameters<typeof part>[1] = {}, b: Parameters<typeof part>[1] = {}, c: Parameters<typeof part>[1] = {}) => [
  part('a', { pr: 220, ...a }), part('b', { pr: 221, ...b, stack: on('a', b?.stack) }), part('c', { pr: 222, ...c, stack: on('b', c?.stack) }),
]
const ids = (parts: readonly ThreadRecord[]) => parts.map(th => th.id).join('')
const states = (threads: readonly ThreadRecord[]) => stackRows(stacksIn(threads)[0]!, threads).map(row => (row.waitsFor ? `${row.state} ${row.waitsFor}` : row.state))

describe('the order', () => {
  test('follows from what each part stands on, however the threads are listed', () => {
    const threads = three()
    for (const list of [threads, [...threads].reverse(), [threads[1]!, threads[2]!, threads[0]!]]) {
      expect(stacksIn(list).map(ids)).toEqual(['abc'])
      expect(ids(partsFromBelow(list))).toBe('abc')
      expect(ids(stackByPart(list).get('b')!)).toBe('abc')
      expect([...stackPlaces(list).values()].map(row => [row.thread.id, row.place, row.of])).toEqual([['a', 1, 3], ['b', 2, 3], ['c', 3, 3]])
    }
  })

  test('two parts on the same one are two stacks with the same beginning', () => {
    const threads = [...three(), part('d', { pr: 223, stack: on('b') })]
    expect(stacksIn(threads).map(ids)).toEqual(['abc', 'abd'])
    expect(stacksOf('b', threads).length).toBe(2)
    expect(stacksOf('d', threads).map(ids)).toEqual(['abd'])
    expect(stackLines('b', threads)).toHaveLength(2)
    // a card shows the one that it started most of
    expect(ids(partsOfStarted(['b', 'd'], threads))).toBe('abd')
  })

  test('ordinary threads are none, and a thread that is gone or a circle breaks nothing', () => {
    expect(stacksIn([part('a'), part('b')])).toEqual([])
    expect(stacksIn([part('b', { stack: on('gone') })])).toEqual([])
    const circle = [part('a', { stack: on('b') }), part('b', { stack: on('a') })]
    expect(stacksIn(circle)).toEqual([])
    expect(partsFromBelow(circle).length).toBe(2)
    expect(standsOn(circle[0]!, circle).below?.id).toBe('b')
    expect(partsOfStarted(['a', 'gone'], [part('a')]).map(th => th.id)).toEqual(['a'])
    expect(partsOfStarted(['gone'], [part('a')])).toEqual([])
  })

  test('a thousand threads in stacks of ten are ordered quickly', () => {
    const threads = Array.from({ length: 1000 }, (_, i) => part(`t${i}`, { pr: i + 1, ...(i % 10 ? { stack: on(`t${i - 1}`) } : {}) }))
    const began = performance.now()
    expect(stacksIn(threads).length).toBe(100)
    expect(stackPlaces(threads).size).toBe(1000)
    expect(performance.now() - began).toBeLessThan(500)
  })
})

describe('where a pull request goes', () => {
  test('into the branch below; into the base of the lowest once that is merged; past a part of which nothing is left', () => {
    const threads = three()
    expect(threads.map(th => wantedBase(th, threads))).toEqual(['main', 'threads/a', 'threads/b'])
    const landed = three({ pr: { number: 220, state: 'merged' } }, { stack: on('a', { landed: { base: 'origin/main', how: 'squash', at } }) })
    expect(landed.map(th => wantedBase(th, landed))).toEqual(['main', 'main', 'threads/b'])
    const empty = three({}, { stack: on('a', { isEmpty: true }) })
    expect(wantedBase(empty[2]!, empty)).toBe('threads/a')
  })
})

describe('what a part is and waits for', () => {
  test('the picture of the issue: merged, ready, waits for 2', () => {
    const threads = three({ pr: { number: 220, state: 'merged' } }, { stack: on('a', { landed: { base: 'origin/main', how: 'squash', at }, size: { added: 340, removed: 25 } }) })
    expect(states(threads)).toEqual(['merged', 'ready', 'waits 2'])
    expect(stackRows(threads, threads)[1]!.size).toEqual({ added: 340, removed: 25 })
  })

  test.each([
    ['nothing is merged', three(), ['ready', 'waits 1', 'waits 2']],
    ['the next is not moved yet', three({ pr: { number: 220, state: 'merged' } }), ['merged', 'moving', 'waits 2']],
    ['checks fail', three({ pr: { number: 220, checks: 'failing' } }), ['failing', 'waits 1', 'waits 2']],
    ['checks run', three({ pr: { number: 220, checks: 'pending' } }), ['running', 'waits 1', 'waits 2']],
    ['a review is needed', three({ pr: { number: 220, review: 'review_required' } }), ['review', 'waits 1', 'waits 2']],
    ['changes are asked for', three({}, { pr: { number: 221, review: 'changes_requested' } }), ['ready', 'changes', 'waits 2']],
    ['a draft', three({ pr: { number: 220, state: 'draft' } }), ['draft', 'waits 1', 'waits 2']],
    ['the host finds a conflict', three({ pr: { number: 220, mergeable: 'conflicting' } }), ['conflict', 'waits 1', 'waits 2']],
    ['a conflict with the part below', three({}, { stack: on('a', { conflict: { commit: 'x', onto: commit(1), files: ['a.ts'], at } }) }), ['ready', 'conflict', 'waits 2']],
    ['the lowest was closed', three({ pr: { number: 220, state: 'closed' } }), ['closed', 'below_closed 1', 'waits 2']],
    ['closed by its host with the branch below', three({ pr: { number: 220, state: 'merged' } }, { pr: { number: 221, state: 'closed' }, stack: on('a', { isClosedWithBase: true }) }), ['merged', 'below_closed 1', 'below_closed 2']],
    ['nothing is left of the middle', three({}, { stack: on('a', { isEmpty: true }) }), ['ready', 'empty', 'waits 1']],
    ['somebody changed its base to another branch', three({}, { stack: on('a', { elsewhere: 'release/2' }) }), ['ready', 'elsewhere', 'waits 2']],
    ['no pull request yet', [part('a', { pr: 220 }), part('b', { stack: on('a') })], ['ready', 'not_open']],
  ] as const)('%s', (_name, threads, expected) => {
    expect(states(threads)).toEqual([...expected])
  })

  test('a part is held until the one below is merged and its own branch has followed', () => {
    const waits = three()
    expect(stackHold(waits[0]!, waits)).toBeUndefined()
    expect(stackHold(waits[1]!, waits)).toMatchObject({ why: 'below', below: { id: 'a' } })
    const merged = three({ pr: { number: 220, state: 'merged' } })
    expect(stackHold(merged[1]!, merged)).toEqual({ why: 'moving' })
    const moved = three({ pr: { number: 220, state: 'merged' } }, { stack: on('a', { landed: { base: 'origin/main', how: 'squash', at } }) })
    expect(stackHold(moved[1]!, moved)).toBeUndefined()
    // its branch followed, and its request did not yet: pressed now, it would go into the branch of the one below
    const late = three({ pr: { number: 220, state: 'merged' } }, { pr: { number: 221, into: 'threads/a' }, stack: on('a', { landed: { base: 'origin/main', how: 'squash', at } }) })
    expect(stackHold(late[1]!, late)).toEqual({ why: 'moving' })
    expect(stackHold(moved[1]!, new Map(moved.map(th => [th.id, th])))).toBeUndefined()
    const torn = three({ pr: { number: 220, state: 'merged' } }, { stack: on('a', { landed: { base: 'origin/main', how: 'squash', at }, conflict: { commit: 'x', onto: commit(1), files: ['a.ts'], at } }) })
    expect(stackHold(torn[1]!, torn)).toEqual({ why: 'conflict' })
    const away = three({}, { stack: on('a', { elsewhere: 'release/2' }) })
    expect(stackHold(away[1]!, away)).toEqual({ why: 'elsewhere', branch: 'release/2' })
    expect(stackHoldText(stackHold(waits[1]!, waits)!)).toContain('"Part a", which is not merged yet')
    expect(stackHoldText({ why: 'elsewhere', branch: 'release/2' })).toContain('`release/2`')
  })

  test('merging goes from below up to the first part that has nothing to merge', () => {
    expect(ids(mergeableParts(three()))).toBe('abc')
    expect(ids(mergeableParts(three({ pr: { number: 220, state: 'merged' } })))).toBe('bc')
    expect(ids(mergeableParts(three({}, { pr: { number: 221, state: 'closed' } })))).toBe('a')
    expect(ids(mergeableParts(three({}, { stack: on('a', { isEmpty: true }) })))).toBe('ac')
    expect(ids(mergeableParts(three({}, { stack: on('a', { elsewhere: 'x' }) })))).toBe('a')
    expect(mergeableParts([part('a'), part('b', { pr: 1, stack: on('a') })])).toEqual([])
    // the lowest was closed: nobody said yet how it goes on, and then that it goes on without it
    const closed = { pr: { number: 220, state: 'closed' } } as const
    expect(ids(mergeableParts(three(closed)))).toBe('')
    expect(ids(mergeableParts(three(closed, { stack: on('a', { landed: { base: 'origin/main', how: 'without', at: '2027-01-01T00:00:00.000Z' } }) })))).toBe('bc')
    expect(isMerging(three())).toBe(false)
    expect(isMerging(three({}, {}, { pr: { number: 222, mergeWhenReady: true } }))).toBe(true)
    expect(isMerging(three({ pr: { number: 220, state: 'merged', mergeWhenReady: true } }))).toBe(false)
  })

  test('a part that did not start waits while the one below is closed', () => {
    const threads = [part('a', { pr: { number: 220, state: 'closed' } }), part('b', { branch: undefined, stack: on('a') })]
    expect(waitsForStack(threads[1]!, threads)).toBe(true)
    expect(waitsForStack(part('b', { stack: on('a') }), threads)).toBe(false)
    expect(waitsForStack(threads[0]!, threads)).toBe(false)
  })
})

describe('the line in each pull request', () => {
  test('names the whole stack, this one bold, the others as links', () => {
    const threads = three({ pr: { number: 220, state: 'merged' } })
    expect(stackLines('b', threads)).toEqual(['Part 2 of 3: [#220](https://github.com/acme/shop/pull/220) (merged) → **#221** → [#222](https://github.com/acme/shop/pull/222)'])
  })

  test('a title in it becomes no link, mention, number or element', () => {
    const title = '<b>Fix</b> #12 @team [x](https://a.test) `a` *b* ~c~ & é 😀'
    const [line] = stackLines('a', [part('a', { pr: 1 }), part('b', { title, stack: on('a') })])
    expect(line).not.toMatch(/(?<!\\)[<>#[\]`*~&]/.exec(line!.replace(/^.*→ /, '')) ? /./ : /^$/)
    expect(line).not.toContain('@team')
    expect(line).toContain('é 😀')
  })

  const lines = ['Part 1 of 2: **#1** → #2']
  test.each([
    ['a team\'s template', '## What and why\n\nReads open baskets.\n\n## How it was tested\n\n- [x] unit', '## What and why\n\nReads open baskets.\n\n<!-- nexgile-stack -->\nPart 1 of 2: **#1** → #2\n<!-- /nexgile-stack -->\n\n## How it was tested\n\n- [x] unit'],
    ['one line', 'Adds the table.', 'Adds the table.\n\n<!-- nexgile-stack -->\nPart 1 of 2: **#1** → #2\n<!-- /nexgile-stack -->'],
    ['nothing', '', '<!-- nexgile-stack -->\nPart 1 of 2: **#1** → #2\n<!-- /nexgile-stack -->'],
    ['a list first', '- a\n- b', '<!-- nexgile-stack -->\nPart 1 of 2: **#1** → #2\n<!-- /nexgile-stack -->\n\n- a\n- b'],
  ])('stands after what %s begins with, and is replaced, not added, the next time', (_name, body, expected) => {
    const written = withStackLines(body, lines)
    expect(written).toBe(expected)
    expect(withStackLines(written, lines)).toBe(written)
    const later = withStackLines(written, ['Part 1 of 3: **#1** → #2 → #3'])
    expect(later.match(/nexgile-stack -->/g)?.length).toBe(2)
    expect(later).toContain('of 3')
    // no stack any more: the words of people are as they were
    expect(withStackLines(written, [])).toBe(body)
  })

  test('never cuts the words of people to make room', () => {
    expect(withStackLines('x'.repeat(95), lines, 100)).toBe('x'.repeat(95))
  })
})

describe('what cannot stand on another', () => {
  const below = part('a', { folder: '/repo' } as Partial<ThreadRecord>)
  const ask = (more: Partial<ThreadRecord>, input = { folder: '/repo' } as Parameters<typeof stackRefusal>[1]) => stackRefusal({ ...below, ...more } as ThreadRecord, input, [below])
  test('two repositories', () => {
    expect(ask({})).toBeUndefined()
    expect(ask({}, { folder: '/other' })).toBe(ONE_REPOSITORY)
    expect(ask({}, { folder: '/repo', repositories: 2 })).toBe(ONE_REPOSITORY)
    expect(ask({ repoFolders: ['/x'] } as Partial<ThreadRecord>)).toBe(ONE_REPOSITORY)
  })
  test.each([
    [{ isolation: 'folder' }, 'no branch of its own'],
    [{ pr: { state: 'merged' } }, 'is merged already'],
    [{ pr: { state: 'closed' } }, 'was closed'],
    [{ noPullRequest: true }, 'ends without a pull request'],
    [{ landsOn: { branch: 'fix/1' } }, 'a pull request that is not its own'],
    [{ resolvedAt: at }, 'is resolved'],
    [{ attempt: { card: 'c' } }, 'several attempts'],
  ])('%j', (more, words) => {
    expect(ask(more as unknown as Partial<ThreadRecord>)).toContain(words)
  })
  test('a stack that is as long as one may be', () => {
    const threads = Array.from({ length: STACK_PARTS_MAX }, (_, i) => part(`t${i}`, i ? { stack: on(`t${i - 1}`) } : {}))
    expect(stackRefusal(threads.at(-2)!, { folder: '' }, threads)).toBeUndefined()
    expect(stackRefusal(threads.at(-1)!, { folder: '' }, threads)).toContain(`at most ${STACK_PARTS_MAX} parts`)
  })
})

describe('words', () => {
  test('every kind of news has its own', () => {
    const news: StackNews[] = [
      { what: 'moved', how: 'merge' }, { what: 'moved', how: 'squash' }, { what: 'moved', how: 'rebase' }, { what: 'updated' }, { what: 'updated', count: 2 }, { what: 'conflict', onto: undefined, files: ['a.ts'] }, { what: 'conflict', onto: 'main', files: ['a.ts'] }, { what: 'closed_below' },
      { what: 'empty' }, { what: 'elsewhere' }, { what: 'reopened' }, { what: 'let_go', how: 'along' }, { what: 'let_go', how: 'without' }, { what: 'merging', count: 2 }, { what: 'merge_stopped' },
    ]
    const texts = news.map(one => stackNewsText({ request: '#221', below: '#220', onto: 'main', ...one }))
    expect(new Set(texts).size).toBe(news.length)
    for (const text of texts) expect(text).not.toMatch(/undefined|\{\{/)
    expect(texts[1]).toBe('#220 was merged with a squash. #221 was moved onto `main`. Its difference shows only its own change.')
  })

  test('a thread reads its place, what is below it, and that it changes nothing else', () => {
    const threads = three()
    const rules = stackRules(threads[1]!, threads, 'agent')!
    expect(rules).toContain('part 2 of 3')
    expect(rules).toContain('`threads/a`')
    expect(rules).toMatch(/never rebase/)
    expect(stackRules(part('x'), threads, 'agent')).toBeUndefined()
    const take = stackTakeText({ branch: 'threads/b', below: '#220', commit: commit(3), how: 'updated', files: ['a.ts'] })
    expect(take).toContain(`git merge --no-edit ${commit(3)}`)
    expect(take).toContain('Never rebase or force-push')
  })
})
