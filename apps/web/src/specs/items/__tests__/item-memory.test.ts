/** WRK-1: what a person begins in an item beside a list is there again when they come back to it, and nothing of it is lost in silence. */
import { describe, expect, test } from 'bun:test'
import { workItemPath } from '../../paths'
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

  describe('a page that is not open any more', () => {
    const org = { orgId: 'org-1', slug: 'acme' }
    function page(of = org) {
      const said: string[] = []
      const memories = new ItemMemories(of, ({ path, name, problem }) => said.push(`${path} ${name} ${problem.key}`), (key) => said.push(`open again: ${key}`))
      memories.arrive()
      return { memories, said }
    }

    test('says elsewhere what is refused then, once, and the item has the words again where it is opened next', async () => {
      const list = page()
      const one = list.memories.of('SHOP-1')
      one.set({ isSaving: true })
      list.memories.leave()
      one.turns.refused({ title: 'Table for every shop' }, 3, refused)
      one.set({ problem: refused })
      one.set({ isSaving: false })
      expect(list.said).toEqual([`${workItemPath('acme', 'SHOP', 'SHOP-1')} SHOP-1 specs.workItems.errors.unavailable`])

      // another organisation has a SHOP-1 too, and another item is another item
      expect(page({ orgId: 'org-2', slug: 'globex' }).memories.of('SHOP-1').now().problem).toBeNull()
      const next = page()
      expect(next.memories.of('SHOP-2').now().problem).toBeNull()
      const again = next.memories.of('SHOP-1')
      await Promise.resolve()
      expect(again.now().problem).toBe(refused)
      expect(again.turns.unstored).toEqual({ change: { title: 'Table for every shop' }, version: 3 })
      expect(next.said).toEqual(['open again: SHOP-1'])
      expect(next.memories.now()).toEqual({ isBegun: true, refused: [{ key: 'SHOP-1', problem: refused }] })
      // given up there, or stored: nothing of it is left
      again.giveUp()
      next.memories.leave()
      expect(page().memories.of('SHOP-1')).not.toBe(again)
      expect(list.said).toHaveLength(1)
    })

    test('what was refused before was said on the page itself, and is not said again', () => {
      const list = page()
      list.memories.of('SHOP-7').set({ problem: refused })
      list.memories.leave()
      list.memories.of('SHOP-7').set({ isSaving: false })
      expect(list.said).toEqual([])
      expect(page().memories.of('SHOP-7').now().problem).toBeNull()
    })

    test('a page that is drawn twice at its start, as in development, is open', () => {
      const list = page()
      list.memories.leave()
      list.memories.arrive()
      list.memories.of('SHOP-8').set({ problem: refused })
      expect(list.said).toEqual([])
    })
  })
})
