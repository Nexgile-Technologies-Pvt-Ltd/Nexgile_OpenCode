/**
 * RUN-14 step 4 (E1): the live view's flow control on a fake screencast and a fake clock: ack gating
 * (A1, A2), the drop rule, the frame rate and its crowded rate (C4), the limits (A5d, C5), the stop
 * after the last watcher and its reuse within 5 s (C2), stale acks (C3), a client that goes (C6),
 * a browser that closes (C7), the frame size (C1, A3f) and who may see the picture (A5c).
 */

import { describe, expect, test } from 'bun:test'
import { BROWSER_LIVE_VIEW_LIMITS, BROWSER_LIVE_VIEW_MESSAGES, fitFrame, frameBox } from '@nexgile/shared/protocol'
import { BrowserLiveView, CUT_FRAME_RECAPTURE_MS, CUT_FRAMES_DROPPED, frameFault, jpegSize, STALLED_PAUSE_MS, type BrowserLiveViewOptions } from '../live-view'
import { BrowserMetrics } from '../metrics'
import { FakeClock, FakeSource, jpegOf, type Pushed } from './live-view-helpers'

function setup(options: Partial<BrowserLiveViewOptions> & { ids?: string[] } = {}) {
  const clock = new FakeClock()
  const source = new FakeSource(options.ids)
  const pushed: Pushed[] = []
  const metrics = new BrowserMetrics()
  const lines: string[] = []
  const view = new BrowserLiveView({
    source,
    push: (clientId, instanceId, frame) => { pushed.push({ clientId, instanceId, frame }) },
    clock,
    metrics,
    log: { info: (m: string) => { lines.push(m) }, warn: (m: string) => { lines.push(m) }, error: (m: string) => { lines.push(m) } },
    ...options,
  })
  const framesTo = (clientId: string, instanceId = 'b1') => pushed.filter(p => p.clientId === clientId && p.instanceId === instanceId)
  return { clock, source, pushed, view, metrics, lines, framesTo }
}

describe('frames and acknowledgements', () => {
  test('a watcher gets a frame, then nothing until it acknowledges that frame; frames in between are dropped', async () => {
    const { view, source, clock, framesTo, metrics } = setup()
    expect(await view.watch('c1', 'b1')).toEqual({ ok: true, width: 1280, height: 800 })
    expect(source.starts).toBe(1)
    expect(source.current()!.box).toEqual({ maxWidth: 1280, maxHeight: 800, quality: 60 })
    source.paint()
    expect(framesTo('c1').length).toBe(1)
    const first = framesTo('c1')[0]!.frame
    expect(first.seq).toBe(1)
    expect([first.width, first.height]).toEqual([1280, 800])
    // Not acknowledged: three more paints, a second later, send nothing
    clock.advance(1000)
    source.paint(); source.paint(); source.paint()
    clock.advance(1000)
    expect(framesTo('c1').length).toBe(1)
    // The ack brings the newest frame only (seq 4), never the ones between
    view.ack('c1', 'b1', first.seq)
    expect(framesTo('c1').map(p => p.frame.seq)).toEqual([1, 4])
    expect(metrics.snapshot().framesSent).toBe(2)
    expect(metrics.snapshot().framesDropped).toBe(2)
  })

  test('a watcher that never acknowledges gets no more frames however long the page paints, and the screencast stops after 2 s (A2)', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    let paints = 0
    for (let i = 0; i < 3000; i++) {
      if (source.current()) { source.paint(); paints++ }
      clock.advance(100)
    }
    expect(framesTo('c1').length).toBe(1)
    // The first frame at 0 s, then paints until the first one 2 s after it: the screencast stopped there
    expect(paints).toBe(STALLED_PAUSE_MS / 100 + 1)
    expect(source.current()).toBeUndefined()
    expect([source.starts, source.stops]).toEqual([1, 1])
    // Nothing starts it again while nobody acknowledges
    clock.advance(60_000)
    expect(source.starts).toBe(1)
    expect(view.isWatched('b1')).toBe(true)
  })

  test('after the stop for a stalled watcher, its ack gets the newest frame at once and starts the screencast again', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    const first = framesTo('c1')[0]!.frame
    for (let i = 0; i < 25 && source.current(); i++) {
      clock.advance(100)
      source.paint()
    }
    expect(source.current()).toBeUndefined()
    const stopped = source.casts.at(-1)!
    // A frame the stopped screencast still sends is not kept
    stopped.onFrame({ data: jpegOf(1280, 800, 99), width: 1280, height: 800, at: 1 })
    view.ack('c1', 'b1', first.seq)
    const newest = framesTo('c1')[1]!.frame
    expect(newest.seq).toBeGreaterThan(first.seq)
    expect(newest.data).not.toBe(jpegOf(1280, 800, 99))
    await Promise.resolve()
    expect(source.starts).toBe(2)
    expect(source.current()!.box).toEqual({ maxWidth: 1280, maxHeight: 800, quality: 60 })
    // Frames flow again, each after its ack
    view.ack('c1', 'b1', newest.seq)
    clock.advance(100)
    source.paint()
    expect(framesTo('c1').length).toBe(3)
  })

  test('while one watcher still acknowledges, a stalled one does not stop the screencast', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('fast', 'b1')
    await view.watch('slow', 'b1')
    for (let i = 0; i < 60; i++) {
      source.paint()
      const last = framesTo('fast').at(-1)
      if (last) view.ack('fast', 'b1', last.frame.seq)
      clock.advance(150)
    }
    expect(source.stops).toBe(0)
    expect(framesTo('fast').length).toBe(60)
    expect(framesTo('slow').length).toBe(1)
  })

  test('a new watcher of a screencast stopped for a stalled one starts it again and gets the newest frame', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    for (let i = 0; i < 30 && source.current(); i++) {
      source.paint()
      clock.advance(100)
    }
    expect(source.current()).toBeUndefined()
    await view.watch('c2', 'b1')
    expect(source.starts).toBe(2)
    expect(framesTo('c2').length).toBe(1)
    expect(framesTo('c1').length).toBe(1)
  })

  test('at most 10 frames a second to one watcher that acknowledges at once', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    // The page paints at 60 a second for 3 s; the watcher acks each frame as it comes
    for (let i = 0; i < 180; i++) {
      source.paint()
      const last = framesTo('c1').at(-1)
      if (last) view.ack('c1', 'b1', last.frame.seq)
      clock.advance(1000 / 60)
    }
    const times = framesTo('c1').map((_p, i) => i)
    expect(times.length).toBeGreaterThanOrEqual(28)
    expect(times.length).toBeLessThanOrEqual(31)
  })

  test('the frame waiting for the rate is sent when its time comes, with no new paint', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    view.ack('c1', 'b1', 1)
    source.paint()
    expect(framesTo('c1').length).toBe(1)
    clock.advance(99)
    expect(framesTo('c1').length).toBe(1)
    clock.advance(1)
    expect(framesTo('c1').map(p => p.frame.seq)).toEqual([1, 2])
  })

  test('20 or more watchers of one browser get 2 frames a second each (C4)', async () => {
    const { view, source, clock, framesTo } = setup()
    const clients = Array.from({ length: 20 }, (_v, i) => `c${i}`)
    for (const client of clients) await view.watch(client, 'b1')
    for (let i = 0; i < 300; i++) {
      source.paint()
      for (const client of clients) {
        const last = framesTo(client).at(-1)
        if (last) view.ack(client, 'b1', last.frame.seq)
      }
      clock.advance(10)
    }
    // 3 s at 2 a second
    for (const client of clients) {
      expect(framesTo(client).length).toBeGreaterThanOrEqual(6)
      expect(framesTo(client).length).toBeLessThanOrEqual(7)
    }
  })

  test('an ack for an old seq, another browser, or before any frame is ignored (C3)', async () => {
    const { view, source, clock, framesTo } = setup({ ids: ['b1', 'b2'] })
    await view.watch('c1', 'b1')
    view.ack('c1', 'b1', 1)
    view.ack('c1', 'b1', 'one')
    source.paint()
    source.paint()
    expect(framesTo('c1').map(p => p.frame.seq)).toEqual([1])
    view.ack('c1', 'b1', 0)
    view.ack('c1', 'b2', 1)
    view.ack('c2', 'b1', 1)
    view.ack('c1', 'b1', 2)
    expect(framesTo('c1').length).toBe(1)
    view.ack('c1', 'b1', 1)
    clock.advance(100)
    expect(framesTo('c1').map(p => p.frame.seq)).toEqual([1, 2])
  })

  test('a new watcher of a still page gets the picture now, without a new paint', async () => {
    const { view, source, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    await view.watch('c2', 'b1')
    expect(source.starts).toBe(1)
    expect(framesTo('c2').map(p => p.frame.seq)).toEqual([1])
  })

  test('two watchers are gated each on its own acks', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('fast', 'b1')
    await view.watch('slow', 'b1')
    for (let i = 0; i < 10; i++) {
      source.paint()
      const last = framesTo('fast').at(-1)
      if (last) view.ack('fast', 'b1', last.frame.seq)
      clock.advance(150)
    }
    expect(framesTo('fast').length).toBe(10)
    expect(framesTo('slow').length).toBe(1)
  })

  test('a frame that is no JPEG is not sent', async () => {
    const { view, source, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.current()!.onFrame({ data: Buffer.from('not a jpeg').toString('base64'), width: 1280, height: 800, at: 1 })
    expect(framesTo('c1').length).toBe(0)
  })

  test('the frame carries the capture time', async () => {
    const { view, source, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint('b1', undefined, 123_456)
    expect(framesTo('c1')[0]!.frame.at).toBe(123_456)
  })
})

describe('the screencast runs only while someone watches (C2)', () => {
  test('it starts with the first watcher, stops 5 s after the last left, and is reused within 5 s', async () => {
    const { view, source, clock } = setup()
    expect(source.starts).toBe(0)
    await view.watch('c1', 'b1')
    await view.watch('c2', 'b1')
    expect(source.starts).toBe(1)
    view.unwatch('c1', 'b1')
    view.unwatch('c2', 'b1')
    clock.advance(4_999)
    expect(source.stops).toBe(0)
    await view.watch('c1', 'b1')
    expect(source.starts).toBe(1)
    view.unwatch('c1', 'b1')
    clock.advance(5_000)
    await Promise.resolve()
    expect(source.stops).toBe(1)
    expect(view.isWatched('b1')).toBe(false)
    expect(view.frameGeometry('b1')).toBeNull()
    await view.watch('c1', 'b1')
    expect(source.starts).toBe(2)
  })

  test('a watcher that leaves gets no more frames, even of a pending send', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    view.ack('c1', 'b1', 1)
    source.paint()
    view.unwatch('c1', 'b1')
    clock.advance(1000)
    expect(framesTo('c1').length).toBe(1)
    expect(clock.pending()).toBe(1) // only the 5 s stop
  })

  test('a screencast that cannot start fails the watch and leaves no watcher', async () => {
    const { view, source } = setup()
    source.failNextStart = new Error('The browser is switched off for this workspace right now.')
    await expect(view.watch('c1', 'b1')).rejects.toThrow('switched off')
    expect(view.isWatched('b1')).toBe(false)
    await view.watch('c1', 'b1')
    expect(view.isWatched('b1')).toBe(true)
  })

  test('two watches while the page opens start one screencast', async () => {
    const { view, source } = setup()
    let open!: () => void
    source.hold = new Promise(resolve => { open = resolve })
    const a = view.watch('c1', 'b1')
    const b = view.watch('c2', 'b1')
    open()
    await Promise.all([a, b])
    expect(source.starts).toBe(1)
    expect(view.watcherCount('b1')).toBe(2)
  })
})

describe('limits (step 5)', () => {
  test('a 51st watcher of one browser is refused with the step 5 message (A5d)', async () => {
    const { view } = setup()
    for (let i = 0; i < BROWSER_LIVE_VIEW_LIMITS.watchersPerBrowser; i++) await view.watch(`c${i}`, 'b1')
    await expect(view.watch('c50', 'b1')).rejects.toThrow(BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers)
    expect(view.watcherCount('b1')).toBe(50)
    // One who already watches may ask again (new sizes)
    await view.watch('c0', 'b1', { maxWidth: 640 })
  })

  test('a client watching 4 browsers is refused a 5th (C5)', async () => {
    const { view } = setup({ ids: ['b1', 'b2', 'b3', 'b4', 'b5'] })
    for (const id of ['b1', 'b2', 'b3', 'b4']) await view.watch('c1', id)
    await expect(view.watch('c1', 'b5')).rejects.toThrow('Too many people are watching this browser.')
    expect(view.isWatched('b5')).toBe(false)
    await view.watch('c2', 'b5')
  })

  test('watching a browser that is not open: "This browser is no longer open." (A5d)', async () => {
    const { view } = setup()
    await expect(view.watch('c1', 'gone')).rejects.toThrow('This browser is no longer open.')
  })
})

describe('clients and browsers that go', () => {
  test('a client that disconnects is removed from every watch list (C6)', async () => {
    const { view, metrics } = setup({ ids: ['b1', 'b2'] })
    await view.watch('c1', 'b1')
    await view.watch('c1', 'b2')
    await view.watch('c2', 'b1')
    expect(metrics.snapshot().watchers).toBe(3)
    view.releaseClient('c1')
    expect(view.watchersOf('b1')).toEqual(['c2'])
    expect(view.watchersOf('b2')).toEqual([])
    expect(metrics.snapshot().watchers).toBe(1)
  })

  test('a browser that closes while watched: watchers cleared, screencast stopped, no frame after (C7)', async () => {
    const { view, source, framesTo, lines } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    const cast = source.current()!
    source.open.delete('b1')
    view.instanceGone('b1')
    await Promise.resolve()
    expect(source.stops).toBe(1)
    expect(view.isWatched('b1')).toBe(false)
    cast.onFrame({ data: jpegOf(10, 10), width: 10, height: 10, at: 1 })
    expect(framesTo('c1').length).toBe(1)
    expect(lines).toContain('browser.watch instance=b1 watchers=0 reason=closed')
  })

  test('logs say how many watch, never what they see', async () => {
    const { view, lines } = setup()
    await view.watch('c1', 'b1')
    await view.watch('c2', 'b1')
    view.unwatch('c1', 'b1')
    expect(lines).toEqual(['browser.watch instance=b1 watchers=1', 'browser.watch instance=b1 watchers=2', 'browser.watch instance=b1 watchers=1'])
  })
})

describe('frame sizes (C1, A3f)', () => {
  test('a frame fits 1280 x 800 either way round; a smaller ask is kept, a larger one clamped', () => {
    expect(frameBox({ width: 1920, height: 1200 })).toEqual({ maxWidth: 1280, maxHeight: 800 })
    expect(fitFrame({ width: 1920, height: 1200 }, frameBox({ width: 1920, height: 1200 }))).toEqual({ width: 1280, height: 800 })
    expect(frameBox({ width: 390, height: 844 })).toEqual({ maxWidth: 800, maxHeight: 1280 })
    expect(fitFrame({ width: 390, height: 844 }, frameBox({ width: 390, height: 844 }))).toEqual({ width: 390, height: 844 })
    expect(frameBox({ width: 1280, height: 800 }, { maxWidth: 5000, maxHeight: 5000 })).toEqual({ maxWidth: 1280, maxHeight: 800 })
    expect(frameBox({ width: 1280, height: 800 }, { maxWidth: 640, maxHeight: 400 })).toEqual({ maxWidth: 640, maxHeight: 400 })
    expect(frameBox({ width: 1280, height: 800 }, { maxWidth: -3, maxHeight: Number.NaN })).toEqual({ maxWidth: 1280, maxHeight: 800 })
    expect(fitFrame({ width: 800, height: 600 }, { maxWidth: 1280, maxHeight: 800 })).toEqual({ width: 800, height: 600 })
  })

  test('the screencast fits the largest size any watcher asked for', async () => {
    const { view, source } = setup()
    expect(await view.watch('c1', 'b1', { maxWidth: 640, maxHeight: 400 })).toEqual({ ok: true, width: 640, height: 400 })
    expect(source.current()!.box).toMatchObject({ maxWidth: 640, maxHeight: 400 })
    expect(await view.watch('c2', 'b1', { maxWidth: 9999, maxHeight: 9999 })).toEqual({ ok: true, width: 1280, height: 800 })
    expect(source.starts).toBe(2)
    expect(source.current()!.box).toMatchObject({ maxWidth: 1280, maxHeight: 800 })
  })

  test('after a new page size the next frame has it; frames of the old size are not sent', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    view.ack('c1', 'b1', 1)
    const old = source.current()!
    source.sizes.set('b1', { width: 390, height: 844 })
    await view.restart('b1')
    expect(source.starts).toBe(2)
    old.onFrame({ data: jpegOf(1280, 800), width: 1280, height: 800, at: 1 })
    expect(framesTo('c1').length).toBe(1)
    source.paint()
    clock.advance(100)
    const next = framesTo('c1').at(-1)!.frame
    expect([next.width, next.height]).toEqual([390, 844])
    expect(view.frameGeometry('b1')).toEqual({ width: 390, height: 844, pageWidth: 390, pageHeight: 844 })
  })

  test('a client\'s input is measured on the frame it said it drew, not on a newer one that is on its way', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1', { maxWidth: 640, maxHeight: 400 })
    source.paint()
    // Not drawn yet: the newest is all there is
    expect(view.frameGeometry('b1', 'c1')).toMatchObject({ width: 640, height: 400 })
    view.ack('c1', 'b1', framesTo('c1').at(-1)!.frame.seq)
    await view.watch('c1', 'b1', { maxWidth: 1280, maxHeight: 800 })
    clock.advance(100)
    source.paint()
    expect(framesTo('c1').at(-1)!.frame.width).toBe(1280)
    expect(view.frameGeometry('b1')).toMatchObject({ width: 1280, height: 800 })
    expect(view.frameGeometry('b1', 'c1')).toMatchObject({ width: 640, height: 400, pageWidth: 1280, pageHeight: 800 })
    view.ack('c1', 'b1', framesTo('c1').at(-1)!.frame.seq)
    expect(view.frameGeometry('b1', 'c1')).toMatchObject({ width: 1280, height: 800 })
    // Somebody who watches nothing has no picture of their own
    expect(view.frameGeometry('b1', 'c2')).toMatchObject({ width: 1280 })
  })

  test('while the page is being resized (hold), frames of the running screencast are not sent; the restart after it sends the new size', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    view.ack('c1', 'b1', 1)
    const old = source.current()!
    view.hold('b1')
    expect(view.frameGeometry('b1')).toBeNull()
    // The cast is still the old one and paints mid-resize: nothing reaches the watcher
    source.sizes.set('b1', { width: 390, height: 844 })
    old.onFrame({ data: jpegOf(390, 757), width: 390, height: 757, at: 1 })
    old.onFrame({ data: jpegOf(1280, 800), width: 1280, height: 800, at: 2 })
    clock.advance(1000)
    expect(framesTo('c1').length).toBe(1)
    expect(source.starts).toBe(1)
    await view.restart('b1')
    expect(source.starts).toBe(2)
    expect(source.current()!.box).toMatchObject({ maxWidth: 800, maxHeight: 1280 })
    source.paint()
    clock.advance(100)
    expect(framesTo('c1').length).toBe(2)
    expect([framesTo('c1')[1]!.frame.width, framesTo('c1')[1]!.frame.height]).toEqual([390, 844])
  })

  test('after a hold, a new watcher starts another screencast at once, and the held one stays silent', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    const old = source.current()!
    view.hold('b1')
    await view.watch('c2', 'b1')
    expect(source.starts).toBe(2)
    old.onFrame({ data: jpegOf(1280, 800), width: 1280, height: 800, at: 1 })
    expect(framesTo('c2').length).toBe(0)
    source.paint()
    clock.advance(100)
    expect(framesTo('c2').length).toBe(1)
  })

  test('a frame Chromium cut while the page changed size is not sent; the screencast starts again for a whole one', async () => {
    const { view, source, clock, framesTo } = setup()
    source.sizes.set('b1', { width: 1920, height: 1200 })
    await view.watch('c1', 'b1')
    expect(source.starts).toBe(1)
    // The picture is 1280 x 742 of a page that says 1920 x 1200 (seen on full Chromium under load)
    source.current()!.onFrame({ data: jpegOf(1280, 742), width: 1920, height: 1200, at: 1 })
    expect(framesTo('c1').length).toBe(0)
    expect(view.frameGeometry('b1')).toBeNull()
    clock.advance(CUT_FRAME_RECAPTURE_MS)
    await Promise.resolve()
    expect(source.starts).toBe(2)
    source.paint()
    clock.advance(100)
    expect(framesTo('c1').map(p => [p.frame.width, p.frame.height])).toEqual([[1280, 800]])
  })

  test('after 3 cut frames in a row the next ones are sent as they come; a whole frame counts again from 0', async () => {
    const { view, source, clock, framesTo } = setup()
    source.sizes.set('b1', { width: 390, height: 844 })
    await view.watch('c1', 'b1')
    const cutOne = () => source.current()!.onFrame({ data: jpegOf(390, 757), width: 390, height: 844, at: 1 })
    for (let i = 0; i < CUT_FRAMES_DROPPED; i++) {
      cutOne()
      clock.advance(CUT_FRAME_RECAPTURE_MS)
      await Promise.resolve()
    }
    expect(framesTo('c1').length).toBe(0)
    expect(source.starts).toBe(1 + CUT_FRAMES_DROPPED)
    // A page that keeps sending such frames is still shown
    cutOne()
    expect(framesTo('c1').map(p => [p.frame.width, p.frame.height])).toEqual([[390, 757]])
    view.ack('c1', 'b1', framesTo('c1')[0]!.frame.seq)
    clock.advance(200)
    source.paint()
    clock.advance(200)
    expect(framesTo('c1').at(-1)!.frame.height).toBe(844)
    // The whole frame counted the cut ones from 0 again: the next is dropped
    view.ack('c1', 'b1', framesTo('c1').at(-1)!.frame.seq)
    const sent = framesTo('c1').length
    clock.advance(200)
    cutOne()
    expect(framesTo('c1').length).toBe(sent)
  })

  test('frameFault: rounding is no fault, nor a frame that names no page size; a cut picture or one of another box is', () => {
    const landscape = { maxWidth: 1280, maxHeight: 800 }
    const portrait = { maxWidth: 800, maxHeight: 1280 }
    expect(frameFault({ width: 1280, height: 800 }, { width: 1920, height: 1200 }, landscape)).toBeNull()
    expect(frameFault({ width: 390, height: 844 }, { width: 390, height: 844 }, portrait)).toBeNull()
    // A phone at 3 device pixels per CSS pixel, fitted into the box
    expect(frameFault({ width: 591, height: 1280 }, { width: 390, height: 844 }, portrait)).toBeNull()
    // A watcher that asked for 640 x 400, with a pixel of rounding
    expect(frameFault({ width: 640, height: 401 }, { width: 1280, height: 800 }, { maxWidth: 640, maxHeight: 400 })).toBeNull()
    expect(frameFault({ width: 1280, height: 800 }, { width: 0, height: 0 }, landscape)).toBeNull()
    expect(frameFault({ width: 1280, height: 800 }, { width: 1280, height: 800 }, null)).toBeNull()
    // Seen on full Chromium: cut while the page changed size
    expect(frameFault({ width: 390, height: 757 }, { width: 390, height: 844 }, portrait)).toBe('cut')
    expect(frameFault({ width: 370, height: 718 }, { width: 390, height: 844 }, portrait)).toBe('cut')
    expect(frameFault({ width: 1280, height: 742 }, { width: 1920, height: 1200 }, landscape)).toBe('cut')
    // Seen on full Chromium: the new page size fitted into the box before (1280 x 800), after the box became 800 x 1280
    expect(frameFault({ width: 370, height: 800 }, { width: 390, height: 844 }, portrait)).toBe('other-box')
    // Larger than the box
    expect(frameFault({ width: 1280, height: 800 }, { width: 1280, height: 800 }, { maxWidth: 640, maxHeight: 400 })).toBe('other-box')
  })

  test('a frame of the box before is not sent either, and the screencast starts again', async () => {
    const { view, source, clock, framesTo } = setup()
    await view.watch('c1', 'b1')
    source.paint()
    view.ack('c1', 'b1', 1)
    source.sizes.set('b1', { width: 390, height: 844 })
    await view.restart('b1')
    expect(source.current()!.box).toMatchObject({ maxWidth: 800, maxHeight: 1280 })
    // A frame of the new page size, made for 1280 x 800, comes through the new screencast
    source.current()!.onFrame({ data: jpegOf(370, 800), width: 390, height: 844, at: 1 })
    expect(framesTo('c1').length).toBe(1)
    clock.advance(CUT_FRAME_RECAPTURE_MS)
    await Promise.resolve()
    expect(source.starts).toBe(3)
    source.paint()
    clock.advance(100)
    expect(framesTo('c1').map(p => [p.frame.width, p.frame.height])).toEqual([[1280, 800], [390, 844]])
  })

  test('a browser that goes while a recapture waits starts nothing', async () => {
    const { view, source, clock } = setup()
    await view.watch('c1', 'b1')
    source.current()!.onFrame({ data: jpegOf(1280, 600), width: 1280, height: 800, at: 1 })
    view.instanceGone('b1')
    clock.advance(CUT_FRAME_RECAPTURE_MS * 2)
    await Promise.resolve()
    expect(source.starts).toBe(1)
  })

  test('hold on a browser nobody watches, or one that is gone, does nothing', async () => {
    const { view, source } = setup()
    view.hold('b1')
    view.hold('nope')
    await view.restart('b1')
    expect(source.starts).toBe(0)
    expect(view.isWatched('b1')).toBe(false)
  })
})

describe('who may see the picture (A5c)', () => {
  test('a client that may not see it gets no frame; once it may, it gets the newest within the frame rate', async () => {
    let signingIn = true
    const { view, source, clock, framesTo } = setup({ mayView: (_id, clientId) => !signingIn || clientId === 'holder' })
    await view.watch('holder', 'b1')
    await view.watch('other', 'b1')
    for (let i = 0; i < 20; i++) {
      source.paint()
      const last = framesTo('holder').at(-1)
      if (last) view.ack('holder', 'b1', last.frame.seq)
      clock.advance(100)
    }
    expect(framesTo('other').length).toBe(0)
    expect(framesTo('holder').length).toBe(20)
    signingIn = false
    view.refreshViewers('b1')
    expect(framesTo('other').length).toBe(1)
    expect(framesTo('other')[0]!.frame.seq).toBe(20)
  })
})

describe('jpegSize', () => {
  test('reads the size from the SOF marker, after other segments', () => {
    expect(jpegSize(jpegOf(390, 844))).toEqual({ width: 390, height: 844 })
    expect(jpegSize(jpegOf(1280, 800))).toEqual({ width: 1280, height: 800 })
    expect(jpegSize(Buffer.from('GIF89a').toString('base64'))).toBeNull()
    expect(jpegSize('')).toBeNull()
  })

  test('a marker past the first 6 KB is still found', () => {
    const big = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x20, 0x00]),
      Buffer.alloc(0x2000 - 2, 0x41),
      Buffer.from(jpegOf(321, 241), 'base64').subarray(2),
    ])
    expect(jpegSize(big.toString('base64'))).toEqual({ width: 321, height: 241 })
  })
})

describe('a recording takes the same screencast (RUN-18)', () => {
  test('a tap starts the screencast with nobody watching, in a box that fits it and the watchers, and gets every whole frame', async () => {
    const { view, source, framesTo, metrics } = setup()
    const tapped: Array<{ width: number; height: number; pageWidth: number }> = []
    await view.tap('b1', 'rec', frame => tapped.push({ width: frame.width, height: frame.height, pageWidth: frame.pageWidth }), { maxWidth: 800, maxHeight: 600 })
    expect(source.starts).toBe(1)
    expect(source.current()!.box).toEqual({ maxWidth: 800, maxHeight: 600, quality: BROWSER_LIVE_VIEW_LIMITS.quality })
    expect(view.isTapped('b1')).toBe(true)
    // A tap is no watcher: not counted, not listed
    expect(view.isWatched('b1')).toBe(false)
    expect(metrics.snapshot().watchers).toBe(0)
    source.paint(); source.paint(); source.paint()
    expect(tapped).toEqual([{ width: 800, height: 500, pageWidth: 1280 }, { width: 800, height: 500, pageWidth: 1280 }, { width: 800, height: 500, pageWidth: 1280 }])
    // A watcher asking for more starts it again in the larger box; the tap goes on getting frames
    await view.watch('c1', 'b1')
    expect(source.starts).toBe(2)
    expect(source.current()!.box).toEqual({ maxWidth: 1280, maxHeight: 800, quality: BROWSER_LIVE_VIEW_LIMITS.quality })
    source.paint()
    expect(tapped.at(-1)).toEqual({ width: 1280, height: 800, pageWidth: 1280 })
    expect(framesTo('c1').length).toBe(1)
  })

  test('a cut frame never reaches a tap', async () => {
    const { view, source } = setup()
    const tapped: number[] = []
    await view.tap('b1', 'rec', frame => tapped.push(frame.height), { maxWidth: 1280, maxHeight: 800 })
    source.paint('b1', { width: 1280, height: 700 })
    expect(tapped).toEqual([])
    source.paint()
    expect(tapped).toEqual([800])
  })

  test('with a tap the screencast never stops for stalled watchers', async () => {
    const { view, source, clock } = setup()
    let tapped = 0
    await view.tap('b1', 'rec', () => { tapped++ }, { maxWidth: 1280, maxHeight: 800 })
    await view.watch('c1', 'b1')
    for (let i = 0; i < 50; i++) {
      source.paint()
      clock.advance(100)
    }
    // c1 never acknowledged for 5 s: without the tap the screencast would have stopped after 2 s
    expect(source.current()).toBeDefined()
    expect(source.stops).toBe(0)
    expect(tapped).toBe(50)
  })

  test('untap lets the screencast go after the linger, unless a watcher is there; the browser closing drops the tap', async () => {
    const { view, source, clock } = setup({ ids: ['b1', 'b2'] })
    await view.tap('b1', 'rec', () => {}, { maxWidth: 1280, maxHeight: 800 })
    view.untap('b1', 'rec')
    expect(view.isTapped('b1')).toBe(false)
    clock.advance(BROWSER_LIVE_VIEW_LIMITS.lingerMs - 1)
    expect(source.current()).toBeDefined()
    clock.advance(1)
    await Bun.sleep(0)
    expect(source.current()).toBeUndefined()
    // Untapping one that was never tapped, or twice, does nothing
    view.untap('b1', 'rec')
    view.untap('nope', 'rec')

    await view.watch('c1', 'b2')
    await view.tap('b2', 'rec', () => {}, { maxWidth: 800, maxHeight: 600 })
    view.untap('b2', 'rec')
    clock.advance(BROWSER_LIVE_VIEW_LIMITS.lingerMs * 2)
    expect(source.current('b2')).toBeDefined()
    view.instanceGone('b2')
    await Bun.sleep(0)
    expect(view.isTapped('b2')).toBe(false)
    expect(source.current('b2')).toBeUndefined()
  })

  test('a tap on a closed browser, or a screencast that fails to start, is refused and leaves no tap', async () => {
    const { view, source } = setup()
    await expect(view.tap('gone', 'rec', () => {}, { maxWidth: 800, maxHeight: 600 })).rejects.toThrow(BROWSER_LIVE_VIEW_MESSAGES.closed)
    source.failNextStart = new Error('page crashed')
    await expect(view.tap('b1', 'rec', () => {}, { maxWidth: 800, maxHeight: 600 })).rejects.toThrow('page crashed')
    expect(view.isTapped('b1')).toBe(false)
  })

  test('a page resize starts the tapped screencast again even with nobody watching', async () => {
    const { view, source } = setup()
    const heights: number[] = []
    await view.tap('b1', 'rec', frame => heights.push(frame.height), { maxWidth: 1280, maxHeight: 800 })
    view.hold('b1')
    source.sizes.set('b1', { width: 1280, height: 640 })
    await view.restart('b1')
    expect(source.starts).toBe(2)
    source.paint()
    expect(heights).toEqual([640])
  })
})
