import { describe, expect, test } from 'bun:test'
import { ALL_TOGETHER, COUNT_EVERY_MS, DESKTOP_AT_ONCE, DESKTOP_WITHIN_MS, DesktopPile, GATHER_MS, NoticePile, NOTICES_AT_ONCE, ReadTogether, type NoticeOptions, type Toasts } from '../many-at-once'
import { READ_IDS_PER_CALL } from '../inbox-store'

/**
 * The page's notices as sonner keeps them: a second one with the same id takes the place of the first. `isOneMoment`: what is shown until `wait` came in the
 * same moment; otherwise each came by itself.
 */
function page({ isOneMoment = false } = {}) {
  const lies = new Map<string, { title: string; options: NoticeOptions }>()
  let drawn = 0
  let most = 0
  const toasts = Object.assign(
    (title: string, options: NoticeOptions) => {
      drawn++
      lies.set(options.id, { title, options })
      most = Math.max(most, lies.size)
    },
    { dismiss: (id: string) => lies.delete(id), getToasts: () => [...lies.keys()].map((id) => ({ id })) },
  ) satisfies Toasts
  let later: (() => void)[] = []
  const pile = new NoticePile({
    together: (count) => ({ title: `${count} unread`, action: { label: 'View', onClick: () => {} } }),
    setTimeout: (work, ms) => (ms === GATHER_MS && !isOneMoment ? work() : later.push(work)),
  })
  return {
    pile,
    lies,
    drawn: () => drawn,
    most: () => most,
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

  test('of a hundred that came in one moment the library gets three: one that it has not drawn yet it cannot take away', () => {
    const { done, asks, pile, drawn, most, wait, says } = page({ isOneMoment: true })
    for (let at = 0; at < 100; at++) (at % 2 === 0 ? asks : done)(String(at))
    pile.count(130)
    expect(drawn()).toBe(0)
    wait()
    expect(says()).toEqual(['130 unread', 'Asks 96', 'Asks 98'])
    expect([drawn(), most()]).toEqual([3, 3])
    // and the next moment takes the place of the one before
    for (const id of ['x', 'y', 'z']) asks(id)
    done('n')
    wait()
    expect(says()).toEqual(['130 unread', 'Asks y', 'Asks z'])
  })

  test('two that came in one moment have a notice each, and the same one twice has one', () => {
    const { done, asks, says, wait, drawn } = page({ isOneMoment: true })
    done('a')
    asks('b')
    done('a')
    wait()
    expect(says()).toEqual(['Done a', 'Asks b'])
    expect(drawn()).toBe(2)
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

/** The desktop of somebody whose tab is in the background, with a clock of its own. */
function desktop() {
  const shown: string[] = []
  let now = 0
  let later: { at: number; work: () => void }[] = []
  const pile = new DesktopPile({
    together: (count) => shown.push(`${count} unread`),
    setTimeout: (work, ms) => later.push({ at: now + ms, work }),
    now: () => now,
  })
  return {
    pile,
    shown,
    comes: (...ids: string[]) => {
      for (const id of ids) pile.show(() => shown.push(id) > 0)
    },
    goesBy: (ms: number) => {
      const end = now + ms
      for (let next = later.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0]; next; next = later.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0]) {
        now = next.at
        later = later.filter((one) => one !== next)
        next.work()
      }
      now = end
    },
  }
}

describe('on the desktop, for a tab in the background', () => {
  const night = Array.from({ length: 40 }, (_, i) => `n${i}`)

  test('each has a notification of its own while they come one by one', () => {
    const { comes, goesBy, shown } = desktop()
    for (const id of night) {
      comes(id)
      goesBy(Math.ceil(DESKTOP_WITHIN_MS / DESKTOP_AT_ONCE))
    }
    expect(shown).toEqual(night)
  })

  test('what came in a night: three of their own, and one for all with the number of unread ones', () => {
    const { comes, goesBy, shown, pile } = desktop()
    // the number comes when the connection is there again, and what was missed after it
    pile.count(45)
    comes(...night)
    expect(shown).toEqual(['n0', 'n1', 'n2'])
    goesBy(COUNT_EVERY_MS)
    expect(shown).toEqual(['n0', 'n1', 'n2', '45 unread'])
    goesBy(10 * DESKTOP_WITHIN_MS)
    expect(shown).toHaveLength(4)
    comes('next')
    expect(shown.at(-1)).toBe('next')
  })

  test('the number that comes after them shows it at once, also while the clock of a hidden tab waits', () => {
    const { comes, goesBy, shown, pile } = desktop()
    comes('a', 'b', 'c', 'd', 'e')
    pile.count(5)
    expect(shown).toEqual(['a', 'b', 'c', '5 unread'])
    // and it is not said twice
    goesBy(3 * DESKTOP_WITHIN_MS)
    expect(shown).toHaveLength(4)
  })

  test('while more and more comes, the one for all is renewed now and then, and its last number is right', () => {
    const { comes, goesBy, shown, pile } = desktop()
    for (let second = 1; second <= 60; second++) {
      comes(`${second}a`, `${second}b`, `${second}c`, `${second}d`)
      pile.count(second * 4)
      goesBy(1_000)
    }
    goesBy(2 * DESKTOP_WITHIN_MS)
    const all = shown.filter((words) => words.endsWith('unread'))
    expect(all.length).toBeLessThanOrEqual(8)
    expect(all.at(-1)).toBe('240 unread')
    // three in ten seconds
    expect(shown.length - all.length).toBeLessThanOrEqual(21)
  })

  test('those that come right after the one for all are told of too, also when no number follows', () => {
    const { comes, goesBy, shown, pile } = desktop()
    comes('a', 'b', 'c', 'd')
    pile.count(4)
    comes(...night)
    goesBy(2 * DESKTOP_WITHIN_MS)
    expect(shown).toEqual(['a', 'b', 'c', '4 unread', '40 unread'])
  })

  test('read on another device meanwhile: nothing is told', () => {
    const { comes, goesBy, shown, pile } = desktop()
    comes('a', 'b', 'c', 'd')
    pile.count(0)
    goesBy(2 * DESKTOP_WITHIN_MS)
    expect(shown).toEqual(['a', 'b', 'c'])
  })

  test('where the browser refuses, each goes to the page, as before', () => {
    const { pile, goesBy, shown } = desktop()
    for (const _ of night) expect(pile.show(() => false)).toBe(false)
    goesBy(2 * DESKTOP_WITHIN_MS)
    expect(shown).toEqual([])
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
