import { afterEach, describe, expect, it } from 'bun:test'
import { copyText } from '../copy-text'

/** A document as far as copying goes: `execCommand('copy')` tells whoever listens, as a browser does. */
function pageThat(old: 'copies' | 'refuses' | 'breaks' | 'tells nobody' | 'has none') {
  const listeners = new Set<(event: ClipboardEvent) => void>()
  let held: string | null = null
  let isStopped = false
  const doc = {
    addEventListener: (_: string, listener: (event: ClipboardEvent) => void) => void listeners.add(listener),
    removeEventListener: (_: string, listener: (event: ClipboardEvent) => void) => void listeners.delete(listener),
    ...(old === 'has none' ? {} : {
      execCommand: () => {
        if (old === 'breaks') throw new Error('not here')
        if (old === 'refuses') return false
        if (old === 'tells nobody') return true
        for (const listener of listeners) listener({ clipboardData: { setData: (_: string, words: string) => void (held = words) }, preventDefault() {}, stopImmediatePropagation: () => void (isStopped = true) } as unknown as ClipboardEvent)
        return true
      },
    }),
  }
  return { doc, listeners, held: () => held, isStopped: () => isStopped }
}

const before = { document: Object.getOwnPropertyDescriptor(globalThis, 'document'), clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard') }
const put = (target: object, name: string, was?: PropertyDescriptor) => (was ? Object.defineProperty(target, name, was) : delete (target as Record<string, unknown>)[name])
const use = (page: ReturnType<typeof pageThat>, clipboard: unknown) => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page.doc })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
}
const refused = { writeText: () => Promise.reject(new Error('refused')) }

afterEach(() => {
  put(globalThis, 'document', before.document)
  put(navigator, 'clipboard', before.clipboard)
})

describe('copyText', () => {
  it('uses the clipboard of the browser where it may', async () => {
    const page = pageThat('copies')
    const written: string[] = []
    use(page, { writeText: async (words: string) => void written.push(words) })
    await copyText('an address')
    expect(written).toEqual(['an address'])
    expect(page.held()).toBeNull()
  })

  for (const [name, clipboard] of [['refuses', refused], ['has none', undefined]] as const) {
    it(`copies the older way where the browser ${name}, and no editor of the page hears of it`, async () => {
      const page = pageThat('copies')
      use(page, clipboard)
      await copyText('an address')
      expect(page.held()).toBe('an address')
      expect(page.isStopped()).toBe(true)
      expect(page.listeners.size).toBe(0)
    })
  }

  for (const old of ['refuses', 'breaks', 'tells nobody', 'has none'] as const) {
    it(`says that nothing was copied when the older way ${old} too`, async () => {
      const page = pageThat(old)
      use(page, refused)
      await expect(copyText('an address')).rejects.toThrow('refused')
      expect(page.listeners.size).toBe(0)
    })
  }
})
