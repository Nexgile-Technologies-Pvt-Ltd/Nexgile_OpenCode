/** BRW-11: the page cards' lists, calendars and swatches with the keyboard alone, and when a card may take the focus. */
import { describe, expect, test } from 'bun:test'
import { cardMayTakeFocus, nextDay, nextMonth, nextOption, optionByLetter } from '../page-card-keys'

describe('page card keys', () => {
  test('arrows, Home and End go over the options that cannot be chosen, and stop at the ends', () => {
    const enabled = [false, true, false, true, false]
    expect(nextOption('ArrowDown', 1, enabled)).toBe(3)
    expect(nextOption('ArrowDown', 3, enabled)).toBeNull()
    expect(nextOption('ArrowUp', 3, enabled)).toBe(1)
    expect(nextOption('ArrowUp', 1, enabled)).toBeNull()
    expect(nextOption('Home', 3, enabled)).toBe(1)
    expect(nextOption('End', 1, enabled)).toBe(3)
    expect(nextOption('Home', -1, [])).toBeNull()
    // A list has no left and right; swatches in rows do
    expect(nextOption('ArrowRight', 1, enabled)).toBeNull()
    expect(nextOption('ArrowRight', 0, [true, true, true, true], 2)).toBe(1)
    expect(nextOption('ArrowDown', 1, [true, true, true, true], 2)).toBe(3)
    expect(nextOption('a', 1, enabled)).toBeNull()
  })

  test('a letter goes to the next option that begins with it, from the top again at the end', () => {
    const labels = ['Alpha', 'beta', 'Gamma', 'Älter', 'Bravo']
    const all = labels.map(() => true)
    expect(optionByLetter('b', 0, labels, all)).toBe(1)
    expect(optionByLetter('b', 1, labels, all)).toBe(4)
    expect(optionByLetter('B', 4, labels, all)).toBe(1)
    expect(optionByLetter('ä', 0, labels, all)).toBe(3)
    expect(optionByLetter('b', 0, labels, [true, false, true, true, false])).toBeNull()
    for (const key of ['x', ' ', 'Enter', 'Escape', 'Tab']) expect(optionByLetter(key, 0, labels, all)).toBeNull()
    expect(optionByLetter('b', -1, [], [])).toBeNull()
  })

  test('the calendar goes by days, weeks and months, over the months\' edges and over days the field refuses', () => {
    const any = () => true
    expect(nextDay('ArrowRight', { year: 2026, month: 12, day: 31 }, any)).toEqual({ year: 2027, month: 1, day: 1 })
    expect(nextDay('ArrowUp', { year: 2026, month: 3, day: 3 }, any)).toEqual({ year: 2026, month: 2, day: 24 })
    expect(nextDay('PageDown', { year: 2027, month: 1, day: 31 }, any)).toEqual({ year: 2027, month: 2, day: 28 })
    expect(nextDay('PageUp', { year: 2028, month: 3, day: 30 }, any)).toEqual({ year: 2028, month: 2, day: 29 })
    expect(nextDay('ArrowRight', { year: 2026, month: 12, day: 24 }, date => date.day === 28)).toEqual({ year: 2026, month: 12, day: 28 })
    expect(nextDay('ArrowLeft', { year: 2026, month: 12, day: 24 }, () => false)).toBeNull()
    expect(nextDay('Enter', { year: 2026, month: 12, day: 24 }, any)).toBeNull()
  })

  test('months go four in a row and over the year\'s edge', () => {
    const any = () => true
    expect(nextMonth('ArrowDown', { year: 2026, month: 10 }, any)).toEqual({ year: 2027, month: 2 })
    expect(nextMonth('ArrowLeft', { year: 2026, month: 1 }, any)).toEqual({ year: 2025, month: 12 })
    expect(nextMonth('PageUp', { year: 2026, month: 5 }, any)).toEqual({ year: 2025, month: 5 })
    expect(nextMonth('ArrowRight', { year: 2026, month: 5 }, () => false)).toBeNull()
  })

  test('a card takes the focus from its panel or from nothing, never from the message being written in the chat', () => {
    const inside = { tagName: 'TEXTAREA' } as Element
    const composer = { tagName: 'DIV' } as Element
    const panel = { contains: (node: Node) => node === (inside as unknown as Node) } as unknown as Element
    expect(cardMayTakeFocus(null, panel)).toBe(true)
    expect(cardMayTakeFocus({ tagName: 'BODY' } as Element, panel)).toBe(true)
    expect(cardMayTakeFocus(inside, panel)).toBe(true)
    expect(cardMayTakeFocus(composer, panel)).toBe(false)
    expect(cardMayTakeFocus(composer, null)).toBe(false)
  })
})
