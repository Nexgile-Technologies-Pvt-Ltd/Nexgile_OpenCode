/**
 * The Browser panel's GIF recording control (BRW-08): the button, then the time, the pause while
 * the user drives, and Stop. Recording, saving and the link are checked in the running app
 * (e2e/browser-recording.e2e.ts). Without the app's i18n set up, t() gives the keys.
 */
import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BrowserRecordingInfo } from '@nexgile/shared/protocol'
import { BrowserRecordButton } from '../BrowserRecordButton'

const render = (recording: BrowserRecordingInfo | undefined) =>
  renderToStaticMarkup(createElement(BrowserRecordButton, { recording, onStart: () => {}, onStop: () => {} }))

describe('BrowserRecordButton', () => {
  it('offers to record a GIF', () => {
    const html = render(undefined)
    expect(html).toContain('data-browser-record="idle"')
    expect(html).toContain('aria-label="browser.toolbar.record"')
  })

  it('shows a running recording with its Stop, by who started it', () => {
    const html = render({ format: 'gif', by: 'user', startedAt: 1, paused: false, elapsedMs: 7_000 })
    expect(html).toContain('data-browser-record="recording"')
    expect(html).toContain('browser.toolbar.recording')
    expect(html).toContain('aria-label="browser.toolbar.stopRecording"')
    expect(html).toContain('browser.toolbar.recordingByYou')
  })

  it('says the agent’s video is paused while the user drives, and Stop saves the video', () => {
    const html = render({ format: 'webm', by: 'agent', startedAt: 1, paused: true, elapsedMs: 3_000 })
    expect(html).toContain('data-browser-record="paused"')
    expect(html).toContain('browser.toolbar.recordingPaused')
    expect(html).toContain('aria-label="browser.toolbar.stopVideo"')
    expect(html).toContain('browser.toolbar.recordingByAgent')
  })
})
