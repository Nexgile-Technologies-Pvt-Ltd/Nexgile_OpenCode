/** The bridge of a drawing in a frame of its own, for drawing-bridge.browser.test.ts: `show` opens a page, `said` is what it told us. */
import { drawingPage, readDrawingMessage, wishMessage, PING, type DrawingMessage, type DrawingWish } from '../../bridge'
import { pageWithLoopCalls } from '../../loops'

export interface BridgePage {
  show(html: string, of?: { kind?: 'clickable' | 'slides'; isPrint?: boolean }): void
  wish(change: Partial<DrawingWish>, isAsked?: boolean): void
  ping(): void
  said: DrawingMessage[]
  raw: unknown[]
}

const NONE: DrawingWish = { isCommenting: false, pins: [], marked: null, slide: 1, pin: null }
let frame: HTMLIFrameElement | null = null
let wanted = NONE
const page: BridgePage = {
  said: [],
  raw: [],
  show(html, { kind = 'clickable', isPrint = false } = {}) {
    frame?.remove()
    page.said.length = 0
    wanted = NONE
    frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-forms')
    frame.style.cssText = 'width:390px;height:600px;border:0'
    frame.srcdoc = drawingPage(pageWithLoopCalls(html), { kind, isPrint, app: location.origin })
    document.getElementById('root')!.append(frame)
  },
  wish(change, isAsked = false) {
    wanted = { ...wanted, ...change }
    frame!.contentWindow!.postMessage(wishMessage(wanted, isAsked), '*')
  },
  ping: () => frame!.contentWindow!.postMessage(PING, '*'),
}
addEventListener('message', (event) => {
  const message = readDrawingMessage(event.data)
  if (event.source !== frame?.contentWindow && !(event.source === null && message?.op === 'gone')) return
  page.raw.push(event.data)
  if (message) page.said.push(message)
})
Object.assign(window, { drawing: page })
