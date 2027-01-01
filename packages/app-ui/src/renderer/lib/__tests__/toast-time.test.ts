/** How long a notice stays (`toast-time.ts`). In a page with the shell's own notices: `apps/web/src/notifications/__tests__/toast-time.browser.test.ts`. */
import { describe, expect, it } from 'bun:test'
import { type Notice, readingTime, timeOf, ToastTimes } from '../toast-time'

const notice = (id: number, more: Partial<Notice> = {}): Notice => ({ id, title: 'Saved', type: 'success', ...more })
const trouble = (id: number, more: Partial<Notice> = {}): Notice => notice(id, { type: 'error', title: 'Could not be saved.', ...more })
const undo = { label: 'Undo', onClick: () => {} }

describe('how long the words take', () => {
  it('a short line, a list of files, and an end', () => {
    expect(readingTime('Pushed')).toBe(5_000)
    expect(readingTime(`Your local changes to the following files would be overwritten by merge:\n${'src/main/java/Order.java\n'.repeat(3)}Please commit your changes or stash them before you merge.`)).toBeGreaterThan(10_000)
    expect(readingTime('src/main/java/Order.java\n'.repeat(500))).toBe(30_000)
  })

  it('more with a button, and what matters never less than ten seconds', () => {
    expect(timeOf(notice(1))).toBe(5_000)
    expect(timeOf(notice(1, { action: undo }))).toBe(10_000)
    expect(timeOf(trouble(1))).toBe(10_000)
    expect(timeOf(notice(1, { title: 'x'.repeat(100), description: 'x'.repeat(99) }))).toBe(14_000)
    expect(timeOf(notice(1, { title: 'x'.repeat(100), description: 'x'.repeat(99), action: undo }))).toBe(19_000)
    // drawn, and not written: nobody here can count its words
    expect(timeOf(notice(1, { title: () => null }))).toBe(7_000)
  })
})

describe('which notices go', () => {
  it('"Saved" goes when its time is over, whatever the person does', () => {
    const times = new ToastTimes()
    expect(times.after(4_999, [notice(1)], true)).toEqual([])
    expect(times.after(1, [notice(1)], false)).toEqual([1])
  })

  it('what went wrong stays until its time is over and the person goes on after that', () => {
    const times = new ToastTimes()
    expect(times.after(9_000, [trouble(1)], true)).toEqual([])
    expect(times.after(3_600_000, [trouble(1)], false)).toEqual([])
    expect(times.after(250, [trouble(1)], true)).toEqual([1])
  })

  it('behind another one, what matters waits for its turn, and "Saved" does not', () => {
    const times = new ToastTimes()
    const pile = [notice(4, { description: 'x'.repeat(300) }), trouble(3), notice(2, { action: undo }), notice(1)]
    expect(times.after(20_000, pile, true)).toEqual([1])
    expect(times.after(5_000, pile.slice(0, 3), true)).toEqual([4])
    expect(times.after(9_000, pile.slice(1, 3), true)).toEqual([])
    expect(times.after(1_000, pile.slice(1, 3), true)).toEqual([3])
    expect(times.after(9_000, pile.slice(2, 3), false)).toEqual([])
    expect(times.after(1_000, pile.slice(2, 3), false)).toEqual([2])
  })

  it('other words in the same place begin anew, and the same ones do not', () => {
    const times = new ToastTimes()
    const loading = notice(1, { type: 'loading', title: 'Is saved…' })
    expect(times.after(60_000, [loading], true)).toEqual([])
    expect(times.after(4_000, [notice(1)], true)).toEqual([])
    expect(times.after(4_000, [notice(1, { title: 'Saved again' })], true)).toEqual([])
    expect(times.after(1_000, [notice(1, { title: 'Saved again' })], true)).toEqual([1])
  })

  it('a time of its own is left to the library', () => {
    const times = new ToastTimes()
    expect(times.after(3_600_000, [notice(1, { duration: 2_000 }), trouble(2, { duration: Number.POSITIVE_INFINITY })], true)).toEqual([])
  })

  it('what has gone is forgotten: the same one later has all its time again', () => {
    const times = new ToastTimes()
    times.after(4_000, [notice(1)], false)
    times.after(250, [], false)
    expect(times.after(4_000, [notice(1)], false)).toEqual([])
  })
})
