import { describe, expect, test } from 'bun:test'
import { ALL_TOGETHER, NoticePile, NOTICES_AT_ONCE, ReadTogether, type NoticeOptions, type Toasts } from '../many-at-once'
import { READ_IDS_PER_CALL } from '../inbox-store'

/** The page's notices as sonner keeps them: a second one with the same id takes the place of the first. */
function page() {
  const lies = new Map<string, { title: string; options: NoticeOptions }>()
  let drawn = 0
  const toasts = Object.assign(
    (title: string, options: NoticeOptions) => {
      drawn++
      lies.set(options.id, { title, options })
    },
    { dismiss: (id: string) => lies.delete(id), getToasts: () => [...lies.keys()].map((id) => ({ id })) },
  ) satisfies Toasts
  let later: (() => void)[] = []
  const pile = new NoticePile({
    together: (count) => ({ title: `${count} unread`, action: { label: 'View', onClick: () => {} } }),
    setTimeout: (work) => later.push(work),
  })
  return {
    pile,
    lies,
    drawn: () => drawn,
    done: (id: string) => pile.show(toasts, `Done ${id}`, { id }, false),
    asks: (id: string) => pile.show(toasts, `Asks ${id}`, { id }, true),
    close: (id: string) => lies.delete(id),
    /** Half a second goes by. */
    wait: () => {
      const now = later
      later = []
      for (const work of now) work()
    },
    says: () => [...lies.values()].map(({ title }) => title),
  }
}

describe('the notices of many notifications', () => {
  test('up to three have a notice of their own', () => {
    const { done, asks, says } = page()
    done('a')
    asks('b')
    done('c')
    expect(says()).toEqual(['Done a', 'Asks b', 'Done c'])
  })

  test('with the fourth, one notice tells of all, and its number grows while it lies there', () => {
    const { done, says, wait, pile, lies } = page()
    for (const id of ['a', 'b', 'c', 'd']) done(id)
    expect(says()).toEqual(['4 unread'])
    expect(lies.get(ALL_TOGETHER)!.options.action!.label).toBe('View')
    done('e')
    pile.count(12)
    // not at once: the number would run
    expect(says()).toEqual(['4 unread'])
    wait()
    expect(says()).toEqual(['12 unread'])
  })

  test('a thousand at once draw a handful of notices, and never more than three lie there', () => {
    const { done, asks, lies, drawn, wait, says } = page()
    let most = 0
    for (let at = 0; at < 1_000; at++) {
      if (at % 100 === 0) asks(`q${at}`)
      else done(`n${at}`)
      most = Math.max(most, lies.size)
    }
    wait()
    expect(most).toBe(NOTICES_AT_ONCE)
    expect(drawn()).toBeLessThan(20)
    expect(says().sort()).toEqual(['998 unread', 'Asks q800', 'Asks q900'])
  })

  test('what waits for the person stays beside the one for all, and comes beside it', () => {
    const { done, asks, says } = page()
    asks('a')
    for (const id of ['b', 'c', 'd']) done(id)
    expect(says()).toEqual(['Asks a', '3 unread'])
    asks('e')
    expect(says()).toEqual(['Asks a', '3 unread', 'Asks e'])
    asks('f')
    expect(says().filter((one) => one.startsWith('Asks'))).toEqual(['Asks e', 'Asks f'])
  })

  test('once the person has closed it, or its time is over, the next ones come one by one again', () => {
    const { done, close, says, wait, pile } = page()
    for (const id of ['a', 'b', 'c', 'd', 'e']) done(id)
    close(ALL_TOGETHER)
    // what came in the same half second does not bring it back
    wait()
    pile.count(5)
    expect(says()).toEqual([])
    done('f')
    expect(says()).toEqual(['Done f'])
    for (const id of ['g', 'h', 'i']) done(id)
    // the platform has not counted these yet
    expect(says()).toEqual(['5 unread'])
  })

  test('closed ones make room', () => {
    const { done, close, says } = page()
    for (const id of ['a', 'b', 'c']) done(id)
    close('a')
    done('d')
    expect(says()).toEqual(['Done b', 'Done c', 'Done d'])
  })

  test('the same one again takes its own place', () => {
    const { done, says } = page()
    for (const id of ['a', 'b', 'c', 'c']) done(id)
    expect(says()).toEqual(['Done a', 'Done b', 'Done c'])
  })

  test('it goes when everything was read elsewhere, and its number falls with what was read', () => {
    const { done, says, wait, pile } = page()
    for (const id of ['a', 'b', 'c', 'd']) done(id)
    wait()
    pile.count(2)
    expect(says()).toEqual(['2 unread'])
    pile.count(0)
    expect(says()).toEqual([])
  })

  test('a count changes nothing where no such notice lies', () => {
    const { done, says, pile, drawn } = page()
    pile.count(7)
    done('a')
    pile.count(8)
    expect(says()).toEqual(['Done a'])
    expect(drawn()).toBe(1)
  })
})

describe('what the page says already is marked read', () => {
  test('the first at once, the others together as soon as the call before is over', async () => {
    const calls: string[][] = []
    const ends: (() => void)[] = []
    const together = new ReadTogether((ids) => {
      calls.push(ids)
      return new Promise((resolve) => ends.push(resolve))
    })
    const all = together.add('n0')
    for (let at = 1; at <= READ_IDS_PER_CALL + 20; at++) void together.add(`n${at}`)
    expect(calls).toEqual([['n0']])
    for (let call = 0; call < 3; call++) {
      ends[call]!()
      await Bun.sleep(0)
    }
    await all
    expect(calls.map((ids) => ids.length)).toEqual([1, READ_IDS_PER_CALL, 20])
    expect(new Set(calls.flat()).size).toBe(READ_IDS_PER_CALL + 21)
  })

  test('a call that fails does not hold up the next one', async () => {
    const calls: string[][] = []
    const together = new ReadTogether(async (ids) => {
      calls.push(ids)
      if (calls.length === 1) throw new Error('the platform is away')
    })
    await together.add('a')
    await together.add('b')
    expect(calls).toEqual([['a'], ['b']])
  })
})
