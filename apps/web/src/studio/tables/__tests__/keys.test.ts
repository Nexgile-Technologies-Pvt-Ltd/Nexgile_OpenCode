/** The keyboard of a decision table (STU-9): each key as a spreadsheet has it, and a way out of the table. */
import { describe, expect, test } from 'bun:test'
import { at, commandFor, edges, type Area, type Command, type KeyPress, type Mode } from '../keys'

const SIZE = { rows: 6, columns: 4, page: 3 }
const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({ key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more })
const run = (key: string, area: Area, { mode = 'ready', mayEdit = true, ...more }: Partial<KeyPress> & { mode?: Mode; mayEdit?: boolean } = {}): Command | null => commandFor(press(key, more), mode, area, SIZE, mayEdit)
/** Where the keys lead, one after the other. */
function walk(from: Area, ...keys: (string | [string, Partial<KeyPress>])[]): Area {
  return keys.reduce((area, key) => {
    const [name, more] = typeof key === 'string' ? [key, {}] : key
    const command = run(name, area, more)
    if (command?.do !== 'go') throw new Error(`${name} goes nowhere`)
    return command.area
  }, from)
}
const cell = ({ active }: Area) => [active.row, active.column]
const SHIFT = { shiftKey: true }
const CTRL = { ctrlKey: true }

describe('moving', () => {
  test('arrows, Home, End and the pages, and never out of the table', () => {
    expect(cell(walk(at(0, 0), 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'))).toEqual([1, 0])
    expect(cell(walk(at(0, 0), 'ArrowUp', 'ArrowLeft'))).toEqual([0, 0])
    expect(cell(walk(at(5, 3), 'ArrowDown', 'ArrowRight'))).toEqual([5, 3])
    expect(cell(walk(at(2, 1), 'End'))).toEqual([2, 3])
    expect(cell(walk(at(2, 1), 'Home'))).toEqual([2, 0])
    expect(cell(walk(at(2, 1), ['End', CTRL]))).toEqual([5, 3])
    expect(cell(walk(at(2, 1), ['Home', CTRL]))).toEqual([0, 0])
    expect(cell(walk(at(0, 1), 'PageDown'))).toEqual([2, 1])
    expect(cell(walk(at(5, 1), 'PageUp', 'PageUp', 'PageUp'))).toEqual([0, 1])
    expect(cell(walk(at(2, 1), ['ArrowDown', CTRL]))).toEqual([5, 1])
    expect(cell(walk(at(2, 1), ['ArrowRight', CTRL]))).toEqual([2, 3])
    expect(cell(walk(at(2, 1), ['ArrowUp', { metaKey: true }]))).toEqual([0, 1])
  })

  test('Shift makes what is chosen larger and smaller, and a plain arrow ends it', () => {
    const grown = walk(at(1, 1), ['ArrowDown', SHIFT], ['ArrowRight', SHIFT], ['ArrowRight', SHIFT], ['ArrowLeft', SHIFT])
    expect(edges(grown)).toEqual({ top: 1, bottom: 2, left: 1, right: 2 })
    expect(edges(walk(grown, ['ArrowUp', SHIFT], ['ArrowUp', SHIFT]))).toEqual({ top: 0, bottom: 1, left: 1, right: 2 })
    expect(edges(walk(grown, 'ArrowDown'))).toEqual({ top: 3, bottom: 3, left: 2, right: 2 })
    expect(edges(walk(at(2, 2), ['a', CTRL]))).toEqual({ top: 0, bottom: 5, left: 0, right: 3 })
    expect(edges(walk(at(2, 0), [' ', SHIFT]))).toEqual({ top: 2, bottom: 2, left: 0, right: 3 })
    expect(edges(walk(at(2, 3), [' ', SHIFT]))).toEqual({ top: 2, bottom: 2, left: 0, right: 3 })
  })

  test('a row filled with Tab goes on below its beginning with Enter', () => {
    expect(cell(walk(at(1, 1), 'Tab', 'Tab', 'Enter'))).toEqual([2, 1])
    // around the end of the row, the next one begins at its left
    expect(cell(walk(at(1, 1), 'Tab', 'Tab', 'Tab'))).toEqual([2, 0])
    expect(cell(walk(at(1, 1), 'Tab', 'Tab', 'Tab', 'Tab', 'Enter'))).toEqual([3, 0])
    // an arrow ends the row
    expect(cell(walk(at(1, 1), 'Tab', 'ArrowRight', 'Enter'))).toEqual([2, 3])
    expect(cell(walk(at(1, 1), 'Enter', ['Enter', SHIFT]))).toEqual([1, 1])
    expect(cell(walk(at(1, 0), ['Tab', SHIFT]))).toEqual([0, 3])
  })
})

describe('leaving', () => {
  test('nobody is caught in the table: Escape and then Tab, and Tab at both ends', () => {
    expect(run('Escape', at(2, 2))).toEqual({ do: 'leave' })
    expect(run('Tab', at(5, 3))).toBeNull()
    expect(run('Tab', at(0, 0), SHIFT)).toBeNull()
    // who only reads goes past the table with one press
    expect(run('Tab', at(2, 2), { mayEdit: false })).toBeNull()
  })
})

describe('changing', () => {
  test('ready: keys for the whole of what is chosen', () => {
    expect(run('F2', at(1, 1))).toEqual({ do: 'edit' })
    for (const key of ['Delete', 'Backspace']) expect(run(key, at(1, 1))).toEqual({ do: 'clear' })
    expect(run('z', at(1, 1), CTRL)).toEqual({ do: 'undo' })
    expect(run('Z', at(1, 1), { ctrlKey: true, shiftKey: true })).toEqual({ do: 'redo' })
    expect(run('y', at(1, 1), CTRL)).toEqual({ do: 'redo' })
    expect(run('d', at(1, 1), CTRL)).toEqual({ do: 'fill' })
    expect(run('ArrowUp', at(1, 1), { altKey: true })).toEqual({ do: 'shift', by: -1 })
    expect(run('ArrowDown', at(1, 1), { altKey: true })).toEqual({ do: 'shift', by: 1 })
    // letters go into the cell, and what the browser has for itself stays there
    for (const key of ['a', 'ф', '=', ' ']) expect(run(key, at(1, 1)), key).toBeNull()
    for (const key of ['c', 'v', 'x', 'f', 's', 'r']) expect(run(key, at(1, 1), CTRL), key).toBeNull()
  })

  test('typing: an arrow ends the cell. Editing: it moves in the text', () => {
    expect(cell(walk(at(1, 1), ['ArrowRight', { mode: 'typing' } as Partial<KeyPress>]))).toEqual([1, 2])
    expect(run('ArrowRight', at(1, 1), { mode: 'editing' })).toBeNull()
    for (const mode of ['typing', 'editing'] as const) {
      expect(run('Enter', at(1, 1), { mode })).toEqual({ do: 'go', area: at(2, 1) })
      expect(run('Tab', at(1, 1), { mode })).toEqual({ do: 'go', area: at(1, 2, 1) })
      expect(run('Escape', at(1, 1), { mode })).toEqual({ do: 'cancel' })
      expect(run('Enter', at(1, 1), { mode, altKey: true })).toEqual({ do: 'break' })
      // what the browser does in a text
      for (const [key, more] of [['z', CTRL], ['a', CTRL], ['Backspace', {}], ['Home', {}], ['ArrowLeft', SHIFT]] as const) expect(run(key, at(1, 1), { mode, ...more }), `${mode} ${key}`).toBeNull()
    }
    // Enter with something else chosen starts a new choice
    expect(run('Enter', { active: { row: 1, column: 1 }, anchor: { row: 3, column: 3 }, begun: null })).toEqual({ do: 'go', area: at(2, 1) })
  })

  test('who may not change the table moves, chooses and copies, and nothing else', () => {
    for (const [key, more] of [['Delete', {}], ['z', CTRL], ['y', CTRL], ['d', CTRL], ['ArrowUp', { altKey: true }]] as const) expect(run(key, at(1, 1), { mayEdit: false, ...more }), key).toBeNull()
    expect(cell(walk(at(1, 1), ['ArrowDown', { mayEdit: false } as Partial<KeyPress>]))).toEqual([2, 1])
    expect(run('a', at(1, 1), { mayEdit: false, ctrlKey: true })?.do).toBe('go')
  })
})
