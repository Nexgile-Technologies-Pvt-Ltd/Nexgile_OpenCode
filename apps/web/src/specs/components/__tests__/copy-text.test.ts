import { afterEach, describe, expect, it } from 'bun:test'
import { copyTable, copyText } from '../copy-text'

/** A document as far as copying goes: `execCommand('copy')` tells whoever listens, as a browser does. */
function pageThat(old: 'copies' | 'copies and says no' | 'refuses' | 'breaks' | 'tells nobody' | 'has none') {
  const listeners = new Set<(event: ClipboardEvent) => void>()
  let held: string | null = null
  let table: string | null = null
  let isStopped = false
  const doc = {
    addEventListener: (_: string, listener: (event: ClipboardEvent) => void) => void listeners.add(listener),
    removeEventListener: (_: string, listener: (event: ClipboardEvent) => void) => void listeners.delete(listener),
    ...(old === 'has none' ? {} : {
      execCommand: () => {
        if (old === 'breaks') throw new Error('not here')
        if (old === 'refuses') return false
        if (old === 'tells nobody') return true
        for (const listener of listeners) listener({ clipboardData: { setData: (type: string, words: string) => void (type === 'text/html' ? (table = words) : (held = words)) }, preventDefault() {}, stopImmediatePropagation: () => void (isStopped = true) } as unknown as ClipboardEvent)
        return old === 'copies'
      },
    }),
  }
  return { doc, listeners, held: () => held, table: () => table, isStopped: () => isStopped }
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

  it('takes the signs out that hold a name in Arabic in its place on a page', async () => {
    const page = pageThat('copies')
    const written: string[] = []
    use(page, { writeText: async (words: string) => void written.push(words) })
    await copyText('\u200e\u2068شركة\u2069, 3 rules, and “\u2068النور\u2069”.')
    expect(written).toEqual(['شركة, 3 rules, and “النور”.'])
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

  it('counts what is on the clipboard, and not the answer: Safari says no where nothing is marked', async () => {
    const page = pageThat('copies and says no')
    use(page, refused)
    await copyText('an address')
    expect([page.held(), page.listeners.size]).toEqual(['an address', 0])
  })

  for (const old of ['refuses', 'breaks', 'tells nobody', 'has none'] as const) {
    it(`says that nothing was copied when the older way ${old} too`, async () => {
      const page = pageThat(old)
      use(page, refused)
      await expect(copyText('an address')).rejects.toThrow('refused')
      expect(page.listeners.size).toBe(0)
    })
  }
})

describe('copyTable', () => {
  const table = { text: 'a\tb', html: '<table></table>' }

  it('gives both forms in the way that leaves the marks for a spreadsheet as they are', async () => {
    const page = pageThat('copies')
    const written: string[] = []
    use(page, { writeText: async (words: string) => void written.push(words) })
    await copyTable(table)
    expect([page.held(), page.table(), written, page.listeners.size]).toEqual([table.text, table.html, [], 0])
  })

  it('writes no text over the table where the browser copied and says no, as Safari does', async () => {
    const page = pageThat('copies and says no')
    const written: string[] = []
    use(page, { writeText: async (words: string) => void written.push(words) })
    await copyTable(table)
    expect([page.held(), page.table(), written]).toEqual([table.text, table.html, []])
  })

  for (const old of ['refuses', 'breaks', 'tells nobody', 'has none'] as const) {
    it(`gives the text alone where the older way ${old}`, async () => {
      const written: string[] = []
      use(pageThat(old), { writeText: async (words: string) => void written.push(words) })
      await copyTable(table)
      expect(written).toEqual([table.text])
    })
  }

  it('rejects when neither works', async () => {
    use(pageThat('refuses'), refused)
    await expect(copyTable(table)).rejects.toThrow('refused')
    use(pageThat('has none'), undefined)
    await expect(copyTable(table)).rejects.toThrow()
  })
})
