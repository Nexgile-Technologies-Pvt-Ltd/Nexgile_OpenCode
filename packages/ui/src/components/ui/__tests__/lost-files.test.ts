import { describe, expect, it } from 'bun:test'
import { LostFiles } from '../lost-files'

const link = (href: string, rel = 'modulepreload', as = '') => ({ target: { tagName: 'LINK', rel, href, as } as unknown as EventTarget })
/** Answers each file with its status; without one there is no network. */
const site = (answers: Record<string, number | undefined>) => {
  const asked: string[] = []
  const lost = new LostFiles(async (file) => {
    asked.push(file)
    const status = answers[file]
    if (status === undefined) throw new TypeError('Load failed')
    return { status, blob: async () => new Blob([]) }
  })
  return { lost, asked }
}

describe('LostFiles', () => {
  it('asks for each file whose preload failed, once, and then no more', async () => {
    const { lost, asked } = site({ '/a.js': 200, '/b.js': 200 })
    await lost.askAgain()
    expect(asked).toEqual([])
    for (const file of ['/a.js', '/a.js']) lost.onError(link(file))
    lost.onError(link('/b.js', 'preload', 'script'))
    await lost.askAgain()
    await lost.askAgain()
    expect(asked).toEqual(['/a.js', '/b.js'])
  })

  it('asks again for what does not arrive then either, or what the server could not give; not for a file that is gone', async () => {
    const answers: Record<string, number | undefined> = { '/busy.js': 502, '/gone.js': 404 }
    const { lost, asked } = site(answers)
    for (const file of ['/away.js', '/busy.js', '/gone.js']) lost.onError(link(file))
    await lost.askAgain()
    expect(lost.areMissing).toBe(true)
    Object.assign(answers, { '/away.js': 200, '/busy.js': 200 })
    await lost.askAgain()
    await lost.askAgain()
    expect(asked).toEqual(['/away.js', '/busy.js', '/gone.js', '/away.js', '/busy.js'])
    expect(lost.areMissing).toBe(false)
  })

  it('leaves styles, pictures and other faults of the page alone', async () => {
    const { lost, asked } = site({})
    lost.onError(link('/a.css', 'stylesheet'))
    lost.onError(link('/a.woff2', 'preload', 'font'))
    lost.onError({ target: { tagName: 'IMG', src: '/a.png' } as unknown as EventTarget })
    lost.onError({ target: null })
    await lost.askAgain()
    expect(asked).toEqual([])
  })
})
