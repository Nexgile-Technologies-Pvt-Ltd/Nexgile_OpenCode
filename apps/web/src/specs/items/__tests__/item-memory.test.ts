/** WRK-1: what a person begins in an item beside a list is there again when they come back to it, and nothing of it is lost in silence. */
import { describe, expect, test } from 'bun:test'
import { ItemMemories, ItemMemory } from '../item-memory'

const refused = { key: 'specs.workItems.errors.unavailable' }

describe('what was begun in an item', () => {
  test('is kept by its name; the text of the start is nothing', () => {
    const memory = new ItemMemory()
    memory.keep('comment', 'Looks go', '', true)
    memory.keep('comment', 'Looks good', '', true)
    expect(memory.read('comment', '')).toBe('Looks good')
    expect(memory.isBegun).toBe(true)
    memory.keep('comment', '', '', false)
    expect(memory.now().kept.size).toBe(0)
    expect(memory.isBegun).toBe(false)
  })

  test('an edit that was only opened is kept, and closing the item does not ask because of it', () => {
    const memory = new ItemMemory()
    memory.keep('description', { draft: 'As before' }, null, false)
    expect(memory.isBegun).toBe(false)
    expect(memory.read<{ draft: string } | null>('description', null)?.draft).toBe('As before')
  })

  test('says once for each change that something changed, and nothing when it did not', () => {
    const memory = new ItemMemory()
    let heard = 0
    const stop = memory.subscribe(() => heard++)
    memory.keep('comment', 'a', '', true)
    memory.keep('comment', 'a', '', true)
    expect(heard).toBe(1)
    stop()
    memory.keep('comment', 'ab', '', true)
    expect(heard).toBe(1)
  })
})

describe('the items of a list', () => {
  test('each has its own words, and the list knows when any of them would be lost', () => {
    const memories = new ItemMemories()
    memories.of('SHOP-1').keep('comment', 'One', '', true)
    memories.of('SHOP-2').keep('comment', 'Two', '', true)
    expect(memories.of('SHOP-1').read('comment', '')).toBe('One')
    expect(memories.of('SHOP-3').read('comment', '')).toBe('')
    expect(memories.now().isBegun).toBe(true)
    memories.of('SHOP-1').keep('comment', '', '', false)
    expect(memories.now().isBegun).toBe(true)
    memories.of('SHOP-2').keep('comment', '', '', false)
    expect(memories.now().isBegun).toBe(false)
  })

  test('a change that is refused is named with its item, until it is given up', () => {
    const memories = new ItemMemories()
    memories.of('SHOP-1').set({ problem: refused })
    memories.of('SHOP-2').keep('comment', 'Two', '', true)
    expect(memories.now().refused).toEqual([{ key: 'SHOP-1', problem: refused }])
    memories.of('SHOP-1').giveUp()
    expect(memories.now().refused).toEqual([])
    expect(memories.of('SHOP-2').read('comment', '')).toBe('Two')
  })

  test('once the list is alone again nothing is left of them, but a change on its way that is then refused is still said', () => {
    const memories = new ItemMemories()
    const one = memories.of('SHOP-1')
    one.keep('comment', 'One', '', true)
    one.set({ isSaving: true, problem: refused })
    memories.forget()
    expect(memories.now()).toEqual({ isBegun: false, refused: [] })
    expect(one.read('comment', '')).toBe('')
    one.set({ problem: refused, isSaving: false })
    expect(memories.now().refused.map(({ key }) => key)).toEqual(['SHOP-1'])
  })
})
