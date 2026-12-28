/**
 * RUN-18: the cloud browser's recordings without Chromium: a fake recorder page and a fake clock.
 *
 * - The file crosses from the recorder page in parts and is written whole; the sidecar holds no
 *   value typed by name.
 * - The limits: 10 minutes of recorded time (the fake clock) and 200 MB (the page's size), each saving
 *   the file and telling the agent why, in its next result and its next stop-video.
 * - The pause while a person has the browser: no frame from then is sent, the paused time is cut,
 *   and the recording goes on from a fresh picture; one started during a takeover waits.
 * - A recorder page that goes away ends the recording with an error, and the browser goes on.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserRecordingFormat, BrowserStepArtifact } from '@nexgile/shared/protocol'
import {
  BrowserRecordings,
  RECORDING_LIMITS,
  recordingFileName,
  recordingRunningError,
  stoppedOnItsOwn,
  type BrowserRecordingEvent,
  type RecorderPage,
} from '../recording'

const SECRET = 'Fixture-Stg-Pass-7731' // gitleaks:allow: a test value, not a secret (OPS-05)

class FakeTimers {
  at = 1_700_000_000_000
  private next = 1
  private readonly intervals = new Map<number, { every: number; due: number; run: () => void }>()

  now = () => this.at

  every = (ms: number, run: () => void): (() => void) => {
    const id = this.next++
    this.intervals.set(id, { every: ms, due: this.at + ms, run })
    return () => { this.intervals.delete(id) }
  }

  /** Moves time on, running each interval as it falls due. */
  async advance(ms: number): Promise<void> {
    const end = this.at + ms
    for (;;) {
      const next = [...this.intervals.entries()].filter(([, t]) => t.due <= end).sort((a, b) => a[1].due - b[1].due)[0]
      if (!next) break
      this.at = Math.max(this.at, next[1].due)
      next[1].due += next[1].every
      next[1].run()
      await flush()
    }
    this.at = end
    await flush()
  }

  get running(): number {
    return this.intervals.size
  }
}

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

/** A recorder page that keeps what it is sent; its file is `bytes` long. */
class FakeRecorder implements RecorderPage {
  calls: string[] = []
  frames: Array<{ data: string; at: number; caption: string }> = []
  chapters: Array<{ title: string; description: string; at: number }> = []
  sizeNow = 0
  bytes: Buffer = Buffer.from('GIF89a-file')
  closed = false
  reads: Array<[number, number]> = []
  finishedAt: number | null = null
  failFinish: Error | null = null
  private gone: Array<(detail: string) => void> = []

  async init(options: { format: BrowserRecordingFormat }): Promise<void> { this.calls.push(`init ${options.format}`) }
  async frame(data: string, at: number, caption: string): Promise<void> { this.frames.push({ data, at, caption }) }
  async chapter(title: string, description: string, at: number): Promise<void> { this.chapters.push({ title, description, at }) }
  async pause(): Promise<void> { this.calls.push('pause') }
  async resume(): Promise<void> { this.calls.push('resume') }
  async size(): Promise<number> { return this.sizeNow }
  async finish(at: number) {
    if (this.failFinish) throw this.failFinish
    this.finishedAt = at
    return { bytes: this.bytes.length, frames: this.frames.length, width: 800, height: 486 }
  }

  async read(offset: number, length: number): Promise<string> {
    this.reads.push([offset, length])
    return this.bytes.subarray(offset, offset + length).toString('base64')
  }

  async close(): Promise<void> { this.closed = true }
  onGone(listener: (detail: string) => void): void { this.gone.push(listener) }
  crash(detail: string): void { for (const listener of this.gone) listener(detail) }
}

interface Browser { id: string; takeover: boolean; caption: string; title: string; url: string }

function setup(options: { limits?: Partial<typeof RECORDING_LIMITS>; picture?: string | null } = {}) {
  const timers = new FakeTimers()
  const recorders: FakeRecorder[] = []
  const dir = mkdtempSync(join(tmpdir(), 'recording-test-'))
  const tapped = new Map<string, (frame: { data: string }) => void>()
  const boxes: Array<{ maxWidth: number; maxHeight: number }> = []
  const told: string[] = []
  const steps: Array<{ text: string; artifact?: BrowserStepArtifact }> = []
  const events: BrowserRecordingEvent[] = []
  const logs: string[] = []
  const changed: string[] = []
  const pictures: string[] = []
  const recordings = new BrowserRecordings<Browser>({
    now: timers.now,
    every: timers.every,
    openRecorder: async () => {
      const recorder = new FakeRecorder()
      recorders.push(recorder)
      return recorder
    },
    tap: async (browser, onFrame, box) => {
      tapped.set(browser.id, onFrame)
      boxes.push(box)
    },
    untap: (browser) => { tapped.delete(browser.id) },
    picture: async () => {
      const picture = options.picture === undefined ? `picture-${pictures.length + 1}` : options.picture
      if (picture) pictures.push(picture)
      return picture
    },
    caption: browser => browser.caption,
    page: browser => ({ url: browser.url, title: browser.title, name: 'main' }),
    dir: () => dir,
    personHasIt: browser => browser.takeover,
    redact: text => text.split(SECRET).join('[STAGING_ADMIN_PASSWORD]'),
    changed: browser => changed.push(browser.id),
    noteStep: (_browser, text, artifact) => steps.push({ text, ...(artifact ? { artifact } : {}) }),
    tellAgent: (_browser, text) => told.push(text),
    ended: event => events.push(event),
    log: { info: (m: string) => logs.push(m), warn: (m: string) => logs.push(m), error: (m: string) => logs.push(m) },
    ...(options.limits ? { limits: options.limits } : {}),
  })
  const browser: Browser = { id: 'b1', takeover: false, caption: 'Open the sign-in page', title: 'Sign in', url: 'http://127.0.0.1:1/login' }
  const frame = (data: string) => tapped.get(browser.id)?.({ data })
  return { timers, recorders, dir, tapped, boxes, told, steps, events, logs, changed, pictures, recordings, browser, frame }
}

describe('recordings of the cloud browser (RUN-18)', () => {
  let t: ReturnType<typeof setup>
  beforeEach(() => { t = setup() })
  afterEach(() => { rmSync(t.dir, { recursive: true, force: true }) })

  test('CWK-4: the app records what the agent does for as long as it says, and the agent is told nothing of its end', async () => {
    const { recordings, browser, timers, told } = t
    await recordings.start(browser, { format: 'webm', by: 'agent', app: { maxMs: 15 * 60_000 } })
    expect(recordings.isTheApps(browser.id)).toBe(true)
    await timers.advance(RECORDING_LIMITS.maxMs + 1_000)
    expect(recordings.isRecording(browser.id)).toBe(true)
    await timers.advance(5 * 60_000)
    await flush()
    expect(recordings.isTheApps(browser.id)).toBe(false)
    const ended = recordings.takeEndedForAgent(browser.id)
    expect(ended).toMatchObject({ reason: 'time', summary: { durationMs: 15 * 60_000 } })
    expect(told).toEqual([])
  })

  test('a GIF: frames with the clock and the caption, then the file in parts and its sidecar, with no typed value', async () => {
    const { recordings, browser, timers, frame } = t
    browser.title = `Home (${SECRET})`
    const info = await recordings.start(browser, { format: 'gif', by: 'agent', name: `run ${SECRET}` })
    expect(info).toEqual({ format: 'gif', by: 'agent', startedAt: timers.at, paused: false, elapsedMs: 0 })
    const recorder = t.recorders[0]!
    expect(recorder.calls).toEqual(['init gif'])
    // A GIF frame fits 800 x 600; the screencast is tapped with that box
    expect(t.boxes).toEqual([{ maxWidth: 800, maxHeight: 600 }])
    // The first picture is taken at once, before the screencast's first frame
    await flush()
    expect(recorder.frames).toEqual([{ data: 'picture-1', at: 0, caption: 'Open the sign-in page' }])
    frame('f1')
    await timers.advance(250)
    browser.caption = `Type ${SECRET}`
    frame('f2')
    await timers.advance(250)
    // The same frame and caption are not sent again
    await timers.advance(250)
    expect(recorder.frames.map(f => [f.data, f.at, f.caption])).toEqual([
      ['picture-1', 0, 'Open the sign-in page'],
      ['f1', 250, 'Open the sign-in page'],
      ['f2', 500, 'Type [STAGING_ADMIN_PASSWORD]'],
    ])
    await recordings.chapter(browser, `Signed in with ${SECRET}`, 'the admin account', 1500)
    expect(recorder.chapters).toEqual([{ title: 'Signed in with [STAGING_ADMIN_PASSWORD]', description: 'the admin account', at: 750 }])

    // A file larger than one part crosses in parts and is written whole
    recorder.bytes = Buffer.alloc(9 * 1024 * 1024 + 17, 7)
    recorder.bytes.write('GIF89a', 0)
    await timers.advance(1_000)
    const summary = await recordings.stop(browser, 'agent')!
    expect(summary.error).toBeUndefined()
    expect(summary).toMatchObject({ format: 'gif', bytes: recorder.bytes.length, durationMs: 1_750, width: 800, height: 486, chapters: 1 })
    expect(recorder.finishedAt).toBe(1_750)
    expect(recorder.reads).toEqual([[0, 4 * 1024 * 1024], [4 * 1024 * 1024, 4 * 1024 * 1024], [8 * 1024 * 1024, 1024 * 1024 + 17]])
    expect(readFileSync(summary.path).equals(recorder.bytes)).toBe(true)
    expect(summary.path.startsWith(t.dir)).toBe(true)
    expect(summary.path).not.toContain(SECRET)
    expect(summary.path).toContain('-run-STAGING_ADMIN_PASSWORD.gif')
    const sidecar = readFileSync(summary.sidecarPath, 'utf8')
    expect(sidecar).not.toContain(SECRET)
    expect(JSON.parse(sidecar)).toMatchObject({ format: 'gif', durationMs: 1_750, page: { title: 'Home ([STAGING_ADMIN_PASSWORD])' } })
    expect(JSON.parse(sidecar).captions.map((c: { text: string }) => c.text)).toEqual(['Open the sign-in page', 'Type [STAGING_ADMIN_PASSWORD]'])
    // Everything let go: the recorder, the tap and the timers
    expect(recorder.closed).toBe(true)
    expect(t.tapped.size).toBe(0)
    expect(timers.running).toBe(0)
    expect(recordings.isRecording(browser.id)).toBe(false)
    expect(t.events).toEqual([{ format: 'gif', by: 'agent', result: 'saved', seconds: 1.8, bytes: recorder.bytes.length }])
    expect(t.logs.join('\n')).not.toContain(SECRET)
    // The agent's own stop says it all: nothing is told in the next result, nothing kept for later
    expect(t.told).toEqual([])
    expect(recordings.takeEndedForAgent(browser.id)).toBeNull()
  })

  test('a second recording in one browser is refused; a stop with none answers null; a chapter needs one', async () => {
    const { recordings, browser } = t
    expect(recordings.stop(browser, 'agent')).toBeNull()
    await expect(recordings.chapter(browser, 'x')).rejects.toThrow('No recording is running in this browser session.')
    await recordings.start(browser, { format: 'webm', by: 'agent' })
    await expect(recordings.start(browser, { format: 'gif', by: 'user' })).rejects.toThrow(recordingRunningError('webm'))
    expect(recordingRunningError('webm')).toBe('A video recording is already running in this browser session. Stop it first.')
    // A video fits 1280 x 800, or the size asked for within 1920 x 1080
    expect(t.boxes).toEqual([{ maxWidth: 1280, maxHeight: 800 }])
    await recordings.stop(browser, 'agent')
    await recordings.start(browser, { format: 'webm', by: 'agent', width: 5000, height: 50 })
    expect(t.boxes[1]).toEqual({ maxWidth: 1920, maxHeight: 120 })
    expect(t.recorders).toHaveLength(2)
  })

  test('it stops at 10 minutes of recorded time (the paused time not counted), saves the file and tells the agent why', async () => {
    const { recordings, browser, timers, frame } = t
    await recordings.start(browser, { format: 'gif', by: 'agent' })
    frame('f1')
    await timers.advance(4 * 60_000)
    // Five minutes with a person: not recorded, not counted
    browser.takeover = true
    recordings.setPaused(browser, true)
    await timers.advance(5 * 60_000)
    expect(recordings.isRecording(browser.id)).toBe(true)
    browser.takeover = false
    recordings.setPaused(browser, false)
    await timers.advance(6 * 60_000 - 1_000)
    expect(recordings.isRecording(browser.id)).toBe(true)
    expect(recordings.info(browser.id)!.elapsedMs).toBe(10 * 60_000 - 1_000)
    await timers.advance(1_000)
    await flush()
    await waitUntil(() => !recordings.isRecording(browser.id))
    await flush()
    const recorder = t.recorders[0]!
    expect(recorder.finishedAt).toBe(10 * 60_000)
    expect(t.events).toEqual([{ format: 'gif', by: 'agent', result: 'time_limit', seconds: 600, bytes: recorder.bytes.length }])
    const ended = recordings.takeEndedForAgent(browser.id)!
    expect(ended.reason).toBe('time')
    expect(ended.summary.durationMs).toBe(10 * 60_000)
    expect(t.told).toEqual([`The GIF recording stopped at 10 minutes, the longest a recording runs in the cloud. It was saved to ${ended.summary.path} (animated GIF, 600.0 s, 800×486).`])
    expect(t.steps.at(-1)).toEqual({ text: t.told[0]!, artifact: { kind: 'recording', path: ended.summary.path } })
    expect(existsSync(ended.summary.path)).toBe(true)
    expect(timers.running).toBe(0)
  })

  test('it stops at 200 MB, saves the file and tells the agent why', async () => {
    const { recordings, browser, timers, frame } = t
    await recordings.start(browser, { format: 'webm', by: 'agent' })
    frame('f1')
    const recorder = t.recorders[0]!
    recorder.sizeNow = RECORDING_LIMITS.maxBytes - 1
    await timers.advance(2_000)
    expect(recordings.isRecording(browser.id)).toBe(true)
    recorder.sizeNow = RECORDING_LIMITS.maxBytes
    await timers.advance(1_000)
    await waitUntil(() => !recordings.isRecording(browser.id))
    await flush()
    expect(t.events.map(e => e.result)).toEqual(['size_limit'])
    const ended = recordings.takeEndedForAgent(browser.id)!
    expect(ended.reason).toBe('size')
    expect(t.told[0]).toStartWith('The video recording stopped at 200 MB, the largest a recording grows in the cloud. It was saved to ')
    // Asked once: the next stop-video has nothing more to say
    expect(recordings.takeEndedForAgent(browser.id)).toBeNull()
  })

  test('while a person has the browser nothing is recorded; it goes on from a fresh picture, the paused time cut', async () => {
    const { recordings, browser, timers, frame } = t
    await recordings.start(browser, { format: 'webm', by: 'agent' })
    const recorder = t.recorders[0]!
    frame('before')
    await timers.advance(100)
    browser.takeover = true
    recordings.setPaused(browser, true)
    expect(recordings.info(browser.id)!.paused).toBe(true)
    expect(recorder.calls).toEqual(['init webm', 'pause'])
    // What the person sees and does: frames come, none is sent
    frame('person-1')
    await timers.advance(30_000)
    frame('person-2')
    await timers.advance(30_000)
    expect(recorder.frames.map(f => f.data)).not.toContain('person-1')
    expect(recorder.frames.map(f => f.data)).not.toContain('person-2')
    browser.takeover = false
    recordings.setPaused(browser, false)
    expect(recorder.calls).toEqual(['init webm', 'pause', 'resume'])
    await flush()
    // The picture of now, at the clock from before the pause
    expect(recorder.frames.at(-1)).toEqual({ data: 'picture-2', at: 100, caption: '' })
    frame('after')
    await timers.advance(100)
    expect(recorder.frames.map(f => [f.data, f.at])).toEqual([['picture-1', 0], ['before', 100], ['picture-2', 100], ['after', 200]])
    // Pausing twice (or resuming twice) changes nothing
    recordings.setPaused(browser, false)
    expect(recorder.calls.filter(c => c === 'resume')).toHaveLength(1)
  })

  test('one started while a person has the browser waits until they give it back', async () => {
    const { recordings, browser, timers, frame } = t
    browser.takeover = true
    const info = await recordings.start(browser, { format: 'gif', by: 'agent' })
    expect(info.paused).toBe(true)
    frame('person')
    await timers.advance(10_000)
    const recorder = t.recorders[0]!
    expect(recorder.frames).toEqual([])
    expect(t.pictures).toEqual([])
    browser.takeover = false
    recordings.setPaused(browser, false)
    await flush()
    expect(recorder.frames).toEqual([{ data: 'picture-1', at: 0, caption: 'Open the sign-in page' }])
  })

  test('a recorder page that goes away ends the recording with an error; the browser goes on and the agent is told', async () => {
    const { recordings, browser, timers, frame } = t
    await recordings.start(browser, { format: 'gif', by: 'agent' })
    frame('f1')
    await timers.advance(500)
    t.recorders[0]!.crash('the recorder page crashed')
    await waitUntil(() => !recordings.isRecording(browser.id))
    await flush()
    expect(t.tapped.size).toBe(0)
    expect(t.events.map(e => e.result)).toEqual(['failed'])
    const ended = recordings.takeEndedForAgent(browser.id)!
    expect(ended.reason).toBe('gone')
    expect(ended.summary.error).toBe('the recorder page crashed')
    expect(t.told).toEqual(['The GIF recording stopped because the recorder closed unexpectedly (the recorder page crashed), so nothing was saved. The browser goes on.'])
    expect(readdirSync(t.dir)).toEqual([])
    // A new recording starts as before
    await recordings.start(browser, { format: 'gif', by: 'agent' })
    expect(recordings.isRecording(browser.id)).toBe(true)
  })

  test('a recording that waited for the browser all the time says so', async () => {
    const empty = setup({ picture: null })
    try {
      empty.browser.takeover = true
      await empty.recordings.start(empty.browser, { format: 'gif', by: 'user' })
      empty.recorders[0]!.bytes = Buffer.alloc(0)
      const summary = await empty.recordings.stop(empty.browser, 'user')!
      expect(summary.error).toContain('a recording pauses while a person has the browser')
      expect(readdirSync(empty.dir)).toEqual([])
    } finally {
      rmSync(empty.dir, { recursive: true, force: true })
    }
  })

  test('nothing to record, or a recorder that fails to end the file: an error and no file', async () => {
    const empty = setup({ picture: null })
    try {
      await empty.recordings.start(empty.browser, { format: 'gif', by: 'agent' })
      empty.recorders[0]!.bytes = Buffer.alloc(0)
      const summary = await empty.recordings.stop(empty.browser, 'agent')!
      expect(summary.error).toBe('Nothing was recorded: the page showed no picture.')
      expect(readdirSync(empty.dir)).toEqual([])
    } finally {
      rmSync(empty.dir, { recursive: true, force: true })
    }
    const { recordings, browser } = t
    await recordings.start(browser, { format: 'webm', by: 'user' })
    t.recorders[0]!.failFinish = new Error(`MediaRecorder failed near ${SECRET}`)
    const summary = await recordings.stop(browser, 'user')!
    expect(summary.error).toBe('MediaRecorder failed near [STAGING_ADMIN_PASSWORD]')
    expect(t.steps.map(s => s.text)).toEqual(['You started a video recording', 'The recording could not be saved: MediaRecorder failed near [STAGING_ADMIN_PASSWORD]'])
    expect(t.events.map(e => e.result)).toEqual(['failed'])
    expect(readdirSync(t.dir)).toEqual([])
  })

  test('a person stops the agent\'s recording in the panel: saved, and its next stop-video is told', async () => {
    const { recordings, browser } = t
    await recordings.start(browser, { format: 'gif', by: 'agent' })
    const summary = await recordings.stop(browser, 'user')!
    expect(t.steps.at(-1)).toEqual({ text: 'Recording saved', artifact: { kind: 'recording', path: summary.path } })
    expect(recordings.takeEndedForAgent(browser.id)).toEqual({ summary, reason: 'user' })
  })

  test('a closed browser keeps its recording; a deleted chat discards it with no file', async () => {
    const { recordings, browser } = t
    await recordings.start(browser, { format: 'gif', by: 'agent' })
    recordings.instanceGone(browser)
    await waitUntil(() => !recordings.isRecording(browser.id))
    await flush()
    expect(t.events.map(e => e.result)).toEqual(['saved'])
    expect(readdirSync(t.dir).sort()).toHaveLength(2)

    const other: Browser = { ...browser, id: 'b2' }
    await recordings.start(other, { format: 'webm', by: 'agent' })
    await recordings.discard(other)
    expect(recordings.isRecording('b2')).toBe(false)
    expect(t.recorders[1]!.closed).toBe(true)
    expect(t.recorders[1]!.finishedAt).toBeNull()
    expect(t.events.map(e => e.result)).toEqual(['saved', 'discarded'])
    expect(readdirSync(t.dir).sort()).toHaveLength(2)
  })

  test('the recorder that cannot start, and a screencast that cannot: refused, nothing left running', async () => {
    const failing = new BrowserRecordings<Browser>({
      now: () => 0,
      every: () => () => {},
      openRecorder: async () => { throw new Error('no Chromium') },
      tap: async () => {},
      untap: () => {},
      picture: async () => null,
      caption: () => '',
      page: () => ({ url: '', title: '', name: 'main' }),
      dir: () => t.dir,
      personHasIt: () => false,
      redact: text => text,
      changed: () => {},
      noteStep: () => {},
      tellAgent: () => {},
      log: { info: () => {}, warn: () => {}, error: () => {} },
    })
    await expect(failing.start(t.browser, { format: 'gif', by: 'agent' })).rejects.toThrow('The recorder could not start: no Chromium')
    expect(failing.isRecording('b1')).toBe(false)
    const recorder = new FakeRecorder()
    const noScreencast = new BrowserRecordings<Browser>({
      now: () => 0,
      every: () => () => {},
      openRecorder: async () => recorder,
      tap: async () => { throw new Error('This browser is no longer open.') },
      untap: () => {},
      picture: async () => null,
      caption: () => '',
      page: () => ({ url: '', title: '', name: 'main' }),
      dir: () => t.dir,
      personHasIt: () => false,
      redact: text => text,
      changed: () => {},
      noteStep: () => {},
      tellAgent: () => {},
      log: { info: () => {}, warn: () => {}, error: () => {} },
    })
    await expect(noScreencast.start(t.browser, { format: 'gif', by: 'agent' })).rejects.toThrow('The recording could not start: This browser is no longer open.')
    expect(noScreencast.isRecording('b1')).toBe(false)
    expect(recorder.closed).toBe(true)
  })

  test('file names and the words for a stop on its own', () => {
    expect(recordingFileName(Date.UTC(2026, 10, 30, 12, 0, 0), 'Sign in / Staging: “admin”', 'gif')).toBe('2026-11-30T12-00-00-000Z-Sign-in-Staging-admin.gif')
    expect(recordingFileName(0, 'demo.webm', 'webm')).toBe('1970-01-01T00-00-00-000Z-demo.webm')
    expect(recordingFileName(0, 'Über die Bücher', 'gif')).toBe('1970-01-01T00-00-00-000Z-Uber-die-Bucher.gif')
    expect(recordingFileName(0, undefined, 'gif')).toBe('1970-01-01T00-00-00-000Z.gif')
    const summary = { path: '/x.gif', sidecarPath: '/x.gif.json', format: 'gif' as const, bytes: 0, durationMs: 600_000, frames: 0, width: 0, height: 0, chapters: 0, error: 'disk full' }
    expect(stoppedOnItsOwn(summary, 'time')).toBe('The GIF recording stopped at 10 minutes, the longest a recording runs in the cloud, and it could not be saved: disk full')
  })
})

async function waitUntil(check: () => boolean, ms = 2_000): Promise<void> {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error('waited too long')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}
