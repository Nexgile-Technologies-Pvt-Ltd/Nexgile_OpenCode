/**
 * WRK-5: diagrams are drawn one after the other in a worker that ends when one takes too long, so a text of somebody else never stops
 * the page. The worker itself and the cleaning in a real page: `diagram.browser.test.ts` and `e2e/specs/specs-diagrams.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createDiagramDrawer, type DiagramReply, type DiagramRequest, type DiagramWorkerLike } from '../diagram-drawer'
import { MERMAID_PREVIEW_MAX_BYTES } from '../mermaid-preview'

const FLOW = 'flowchart LR\n  A --> B'
const svgOf = (source: string) => ({ kind: 'svg' as const, svg: `<svg>${source}</svg>`, unread: null })

/** A worker whose answers the test gives. */
class HeldWorker implements DiagramWorkerLike {
  onmessage: ((event: { data: DiagramReply }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  asked: DiagramRequest[] = []
  isEnded = false
  postMessage(message: DiagramRequest) { this.asked.push(message) }
  terminate() { this.isEnded = true }
  ready() { this.onmessage?.({ data: { isReady: true } }) }
  answer(n = this.asked.length - 1) { this.onmessage?.({ data: { id: this.asked[n]!.id, preview: svgOf(this.asked[n]!.source) } }) }
}

function drawer(options: { limitMs?: number; clean?: (svg: string) => string } = {}) {
  const workers: HeldWorker[] = []
  const draw = createDiagramDrawer({
    start: () => workers[workers.push(new HeldWorker()) - 1]!,
    loadCleaning: async () => options.clean ?? ((svg) => svg),
    limitMs: options.limitMs ?? 5_000,
  })
  return { draw, workers }
}
const settled = () => Bun.sleep(0)

describe('drawing in a worker', () => {
  test('what cannot be drawn anyway loads nothing', async () => {
    const { draw, workers } = drawer()
    expect(await draw('  \n')).toEqual({ kind: 'empty' })
    expect(await draw('gantt\n title Plan')).toEqual({ kind: 'notDrawn' })
    expect(await draw(`${FLOW}\n%% ${'x'.repeat(MERMAID_PREVIEW_MAX_BYTES)}`)).toEqual({ kind: 'tooLarge' })
    expect(workers).toHaveLength(0)
  })

  test('one worker draws ten, one at a time and in their order', async () => {
    const { draw, workers } = drawer()
    const order: number[] = []
    const all = Array.from({ length: 10 }, (_, n) => draw(`${FLOW}${n}`).then((preview) => { order.push(n); return preview }))
    workers[0]!.ready()
    for (let n = 0; n < 10; n++) {
      expect(workers[0]!.asked).toHaveLength(n + 1)
      workers[0]!.answer()
      await settled()
    }
    expect(await Promise.all(all)).toEqual(Array.from({ length: 10 }, (_, n) => svgOf(`${FLOW}${n}`)))
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(workers).toHaveLength(1)
  })

  test('one that takes too long says so and ends its worker; the next one is drawn by a new one', async () => {
    const { draw, workers } = drawer({ limitMs: 20 })
    const [slow, next] = [draw(FLOW), draw(`${FLOW} --> C`)]
    workers[0]!.ready()
    expect(await slow).toEqual({ kind: 'tooSlow' })
    expect(workers[0]!.isEnded).toBe(true)
    workers[1]!.ready()
    workers[1]!.answer()
    expect(await next).toEqual(svgOf(`${FLOW} --> C`))
    await Bun.sleep(40)
    expect(workers[1]!.isEnded).toBe(false)
  })

  test('the time counts from when the code is there: a slow network is not a slow diagram', async () => {
    const { draw, workers } = drawer({ limitMs: 20 })
    const drawn = draw(FLOW)
    await Bun.sleep(60)
    workers[0]!.ready()
    workers[0]!.answer()
    expect(await drawn).toEqual(svgOf(FLOW))
  })

  test('code that does not arrive refuses all who wait, and the next ask loads it again', async () => {
    const { draw, workers } = drawer()
    const both = Promise.allSettled([draw(FLOW), draw(`${FLOW} --> C`)])
    workers[0]!.onerror!(new Event('error'))
    expect((await both).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    const again = draw(FLOW)
    expect(workers).toHaveLength(2)
    workers[1]!.ready()
    workers[1]!.answer()
    expect(await again).toEqual(svgOf(FLOW))
  })

  test('a browser that starts no worker is refused too, and not left waiting', async () => {
    const draw = createDiagramDrawer({ start: () => { throw new Error('no worker') }, loadCleaning: async () => (svg) => svg })
    expect(await draw(FLOW).catch((error: Error) => error.message)).toBe('no worker')
  })

  test('a drawing that nobody waits for any more is left out', async () => {
    const { draw, workers } = drawer()
    const gone = new AbortController()
    const [first, stale, last] = [draw(FLOW), draw(`${FLOW}1`, gone.signal).catch(() => 'left out'), draw(`${FLOW}2`)]
    gone.abort()
    workers[0]!.ready()
    workers[0]!.answer()
    expect([await first, await stale]).toEqual([svgOf(FLOW), 'left out'])
    workers[0]!.answer()
    expect(await last).toEqual(svgOf(`${FLOW}2`))
    expect(workers[0]!.asked).toHaveLength(2)
  })

  test('nothing is shown that was not cleaned', async () => {
    const { draw, workers } = drawer({ clean: (svg) => (svg.includes('bad') ? '' : svg.toUpperCase()) })
    const [good, bad] = [draw(FLOW), draw(`${FLOW}\n bad`)]
    workers[0]!.ready()
    workers[0]!.answer()
    expect(await good).toMatchObject({ svg: `<SVG>${FLOW.toUpperCase()}</SVG>` })
    workers[0]!.answer()
    expect(await bad).toEqual({ kind: 'error', message: '' })
  })
})
