/** #2503: a decision counts for what its person read, not for what the page behind the dialog has read since. */
import { describe, expect, test } from 'bun:test'
import { createElement, useState } from 'react'
import { render } from '../../__tests__/fixtures'
import { afterRefusal, holdOn, useOpenedWith, type Held } from '../SavedMeanwhile'

/** What is sent with each look at the page. */
const sent = <T,>(held: Held<T>, live: T) => (held.until === null ? held.value : live)

describe('what a dialog was opened with', () => {
  test('stays while the page reads on, and goes on from what the person was told', () => {
    let held = holdOn<number>({ value: 5, until: null }, 5, true)
    held = holdOn(held, 6, true)
    expect(sent(held, 6)).toBe(5)
    // refused, and the page has the newer one already: the next press is about that
    held = afterRefusal(held, 6)
    expect(sent(held, 6)).toBe(6)
    // and a further change is refused again
    held = holdOn(held, 7, true)
    expect(sent(held, 7)).toBe(6)
  })
  test('refused before the page has read the newer one: the old one is refused again until it is there', () => {
    let held = afterRefusal<number>({ value: 5, until: null }, 5)
    expect(sent(held, 5)).toBe(5)
    held = holdOn(held, 5, true)
    expect(sent(held, 5)).toBe(5)
    held = holdOn(held, 6, true)
    expect(held).toEqual({ value: 6, until: null })
    expect(sent(holdOn(held, 7, true), 7)).toBe(6)
  })
  test('while the page reads what the dialog is opened with, that is followed; a refusal meanwhile changes nothing', () => {
    let held = holdOn<number>({ value: 5, until: 'read' }, 5, false)
    held = holdOn(held, 6, false)
    expect(sent(held, 6)).toBe(6)
    expect(afterRefusal(held, 6)).toBe(held)
    // read, and the same as before: it counts all the same
    held = holdOn(held, 6, true)
    expect(sent(holdOn(held, 7, true), 7)).toBe(6)
  })
  test('the same words in another object are the same', () => {
    const of = (revision: number) => ({ revision, contracts: [{ documentId: 'a', revision: 2 }] })
    expect(afterRefusal({ value: of(5), until: null }, of(5)).until).toBe('other')
    const waits = afterRefusal({ value: of(5), until: null }, of(5))
    expect(holdOn(waits, of(5), true)).toBe(waits)
  })
  test('the hook: what it was opened with is sent although the page shows another one', () => {
    const seen: number[] = []
    render(
      createElement(() => {
        const [live, setLive] = useState(5)
        const opened = useOpenedWith(live)
        seen.push(opened.seen)
        if (live < 7) setLive(live + 1)
        return null
      }),
    )
    expect(seen.at(-1)).toBe(5)
  })
})
