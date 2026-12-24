import { describe, expect, test } from 'bun:test'
import { createServerRead } from '../server-read'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Reads a "stored text" that follows the typed one by `lag` ms, as the server's does. */
function document(lag: number) {
  let stored = 'one'
  const reads: string[] = []
  const reader = createServerRead({ read: async () => void reads.push(stored), refreshMs: 60, storedAfterMs: 30 })
  const type = (text: string) => {
    setTimeout(() => (stored = text), lag)
    reader.ran(text)
  }
  return { reads, reader, type }
}

describe('when the server checks of a document are read', () => {
  test('once for a text that does not change, however often the checks run', async () => {
    const { reads, reader } = document(0)
    for (let i = 0; i < 5; i++) reader.ran('one')
    await wait(20)
    expect(reads).toEqual(['one'])
    reader.stop()
  })

  // #1121: a key pasted as the last thing was never warned about, since nothing was read until the next change
  test('a text typed right after a read is read too, once the server has stored it, without another change', async () => {
    const { reads, reader, type } = document(15)
    reader.ran('one')
    type('one and a key')
    await wait(120)
    expect(reads).toEqual(['one', 'one and a key'])
    await wait(100)
    expect(reads.length).toBe(2)
    reader.stop()
  })

  test('while somebody goes on typing it is read now and then, and at last for the last text', async () => {
    const { reads, reader, type } = document(15)
    reader.ran('one')
    for (let i = 0; i < 14; i++) {
      type(`typed ${i}`)
      await wait(12)
    }
    const during = reads.length
    expect(during).toBeGreaterThan(1)
    expect(during).toBeLessThan(6)
    await wait(200)
    expect(reads.at(-1)).toBe('typed 13')
    reader.stop()
  })

  test('Retry reads again at once, and a closed document reads no more', async () => {
    const { reads, reader, type } = document(0)
    reader.ran('one')
    await wait(1)
    reader.forget()
    reader.ran('one')
    await wait(5)
    expect(reads.length).toBe(2)
    type('two')
    reader.stop()
    await wait(120)
    expect(reads.length).toBe(2)
  })
})
