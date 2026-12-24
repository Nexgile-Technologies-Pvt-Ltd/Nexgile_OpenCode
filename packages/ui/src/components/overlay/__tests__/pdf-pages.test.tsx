/** A long PDF keeps a place for every page and draws only those near the screen: 1,200 drawn pages took 5 GB of memory. */
import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { DRAWN_AT_ONCE, drawnPages, PdfPages } from '../PdfPages'

const html = (count: number) => renderToStaticMarkup(<PdfPages count={count} size={{ width: 600, height: 800 }} renderPage={page => <canvas data-drawn={page} />} />)
const count = (text: string, what: string) => text.split(what).length - 1

describe('PdfPages', () => {
  it('a long document: a place of the right size for every page, only the first ones drawn', () => {
    const text = html(1200)
    expect(count(text, 'data-pdf-page=')).toBe(1200)
    expect(count(text, 'min-height:800px')).toBe(1200)
    expect(count(text, '<canvas')).toBe(3)
  })

  it('a short document is drawn whole', () => {
    expect(count(html(DRAWN_AT_ONCE), '<canvas')).toBe(DRAWN_AT_ONCE)
  })

  it('draws what came near the screen and lets go of what went away', () => {
    const first = new Set([1, 2, 3])
    const next = drawnPages(first, [{ page: 1, near: false }, { page: 2, near: false }, { page: 4, near: true }])
    expect([...next]).toEqual([3, 4])
    // Nothing new: the same set, so nothing is drawn again
    expect(drawnPages(next, [{ page: 3, near: true }, { page: 900, near: false }])).toBe(next)
  })
})
