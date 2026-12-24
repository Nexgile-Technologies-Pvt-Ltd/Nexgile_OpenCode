import { beforeAll, describe, expect, it } from 'bun:test'
import * as React from 'react'
import { PassThrough } from 'node:stream'
import { renderToPipeableStream } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { isLoadFailure, lazyPart, PartNotLoaded } from '../lazy-part'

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

  it('leaves an error of the part\'s own code to the app', async () => {
    const Part = lazyPart<React.ComponentType>(() => Promise.reject(new Error('x is not a function')))
    expect(await html(<Part />)).not.toContain(i18n.t('crash.partNotLoadedTitle'))
  })

  it('shows nothing for an overlay that is closed', async () => {
    expect(await html(<PartNotLoaded isOpen={false} onClose={() => {}} />)).not.toContain('button')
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
