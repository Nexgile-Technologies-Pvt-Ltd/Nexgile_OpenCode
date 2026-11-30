/**
 * The HTML preview's size on load (`measureLoadedFrame`): the desktop reads a script-free srcdoc
 * page's document as before; a scripted page and the web (a frames origin set, WEB-13) never touch
 * the frame's document, so WebKit has no refused access to report.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { setIsolatedFrameHost } from '../../frames/IsolatedFrame'
import { measureLoadedFrame } from '../HTMLPreviewOverlay'

afterEach(() => setIsolatedFrameHost(null))

function stubFrame() {
  let reads = 0
  const body = {
    style: { width: '', overflow: '' } as Record<string, string>,
    get scrollWidth() { return this.style.width === 'fit-content' ? 512 : 1280 },
    scrollHeight: 900,
  }
  const doc = { documentElement: { style: { overflow: '' } as Record<string, string> }, body }
  const frame = { get contentDocument() { reads++; return doc as unknown as Document } }
  return { frame, doc, reads: () => reads }
}

describe('measureLoadedFrame', () => {
  it('the desktop: reads a script-free page\'s natural width and height, and hides its scrollbars', () => {
    const { frame, doc, reads } = stubFrame()
    expect(measureLoadedFrame(frame, false)).toEqual({ width: 512, height: 900 })
    expect(reads()).toBe(1)
    expect(doc.body.style.width).toBe('')
    expect(doc.body.style.overflow).toBe('hidden')
    expect(doc.documentElement.style.overflow).toBe('hidden')
  })

  it('a scripted page reports its own size: its document is not read', () => {
    const { frame, reads } = stubFrame()
    expect(measureLoadedFrame(frame, true)).toBeNull()
    expect(reads()).toBe(0)
  })

  it('the web: the frame host reports the size, so the frame\'s document is never read', () => {
    setIsolatedFrameHost({ framesOrigin: 'http://127.0.0.1:5181' })
    const { frame, reads } = stubFrame()
    expect(measureLoadedFrame(frame, false)).toBeNull()
    expect(reads()).toBe(0)
  })

  it('a document that cannot be read, or has no body yet, gives no size', () => {
    expect(measureLoadedFrame({ get contentDocument(): Document | null { throw new Error('SecurityError') } }, false)).toBeNull()
    expect(measureLoadedFrame({ contentDocument: null }, false)).toBeNull()
    expect(measureLoadedFrame({ contentDocument: { body: null } as unknown as Document }, false)).toBeNull()
  })
})
