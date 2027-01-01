import { beforeAll, describe, expect, it } from 'bun:test'
import * as React from 'react'
import { PassThrough } from 'node:stream'
import { renderToPipeableStream } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { fetchCode, isLoadFailure, lazyPart, PartNotLoaded } from '../lazy-part'

const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://app.example.test/assets/Part-1.js'))

/** The page's HTML once every part has arrived or failed. */
function html(node: React.ReactNode): Promise<string> {
  return new Promise((resolve, reject) => {
    const out = new PassThrough()
    let text = ''
    out.on('data', (chunk: Buffer) => { text += chunk.toString('utf8') })
    out.on('end', () => resolve(text))
    const stream = renderToPipeableStream(<I18nextProvider i18n={i18n}><React.Suspense fallback={null}>{node}</React.Suspense></I18nextProvider>, {
      onAllReady: () => { stream.pipe(out) },
      onShellError: reject,
      onError: () => {},
    })
  })
}

describe('lazyPart', () => {
  // The provider above, not React's global texts: other test files of the same run may be there first, or come after
  beforeAll(() => { if (!i18n.isInitialized) setupI18n() })

  it('shows the part when its code arrives', async () => {
    const Part = lazyPart(async () => ({ default: ({ name }: { name: string }) => <p>the part {name}</p> }))
    expect(await html(<Part name="of the shop" />)).toContain('of the shop')
  })

  it('says that a part did not arrive, and leaves what is around it alone', async () => {
    const Part = lazyPart<React.ComponentType>(gone)
    const page = await html(<div>unsaved text<Part /></div>)
    expect(page).toContain('unsaved text')
    expect(page).toContain(i18n.t('crash.partNotLoadedTitle'))
    expect(page).toContain(i18n.t('crash.reload'))
  })

  it('says nothing in the place of a note that did not arrive', async () => {
    const Note = lazyPart<React.ComponentType>(gone, { isQuiet: true })
    const page = await html(<div>the project<Note /></div>)
    expect(page).toContain('the project')
    expect(page).not.toContain(i18n.t('crash.partNotLoadedTitle'))
  })

  it('leaves an error of the part\'s own code to the app', async () => {
    const Part = lazyPart<React.ComponentType>(() => Promise.reject(new Error('x is not a function')))
    expect(await html(<Part />)).not.toContain(i18n.t('crash.partNotLoadedTitle'))
  })

  it('shows nothing for an overlay that is closed', async () => {
    expect(await html(<PartNotLoaded isOpen={false} onClose={() => {}} />)).not.toContain('button')
  })
})

describe('fetchCode', () => {
  const lost = () => new TypeError('Failed to fetch dynamically imported module: https://app.example.test/assets/Part-1.js')
  /** Answers with the errors, one for each try, and then with the code. */
  const after = (...errors: Error[]) => {
    const waits: number[] = []
    let tries = 0
    return { fetch: () => fetchCode(async () => { if (tries++ < errors.length) throw errors[tries - 1]!; return 'the code' }, async (ms) => { waits.push(ms) }), waits, tries: () => tries }
  }

  it('asks again for what got lost on the way, twice at most and later each time', async () => {
    const once = after(lost())
    expect(await once.fetch()).toBe('the code')
    expect(once.waits).toEqual([400])
    const gone = after(lost(), lost(), lost())
    await expect(gone.fetch()).rejects.toThrow('dynamically imported module')
    expect(gone.tries()).toBe(3)
    expect(gone.waits).toEqual([400, 1_500])
  })

  it('asks for the files that got lost ahead of each try', async () => {
    const order: string[] = []
    const load = async () => {
      order.push('load')
      if (order.length < 5) throw lost()
      return 'the code'
    }
    expect(await fetchCode(load, async () => {}, async () => { order.push('ask') })).toBe('the code')
    expect(order).toEqual(['ask', 'load', 'ask', 'load', 'ask', 'load'])
  })

  it('does not ask again for code that is broken, or without a network', async () => {
    const broken = after(new Error('x is not a function'))
    await expect(broken.fetch()).rejects.toThrow('x is not a function')
    expect(broken.tries()).toBe(1)
    const line = Object.getOwnPropertyDescriptor(navigator, 'onLine')
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    try {
      const away = after(lost())
      await expect(away.fetch()).rejects.toThrow('dynamically imported module')
      expect(away.tries()).toBe(1)
    } finally {
      if (line) Object.defineProperty(navigator, 'onLine', line)
      else Reflect.deleteProperty(navigator, 'onLine')
    }
  })
})

describe('isLoadFailure', () => {
  it('knows the words of each browser and of Vite', () => {
    for (const words of ['Failed to fetch dynamically imported module: x', 'error loading dynamically imported module: x', 'Importing a module script failed.', 'Unable to preload CSS for /assets/x.css']) {
      expect(isLoadFailure(new TypeError(words))).toBe(true)
    }
    expect(isLoadFailure(new Error('Cannot read properties of undefined'))).toBe(false)
    expect(isLoadFailure('text')).toBe(false)
  })
})
