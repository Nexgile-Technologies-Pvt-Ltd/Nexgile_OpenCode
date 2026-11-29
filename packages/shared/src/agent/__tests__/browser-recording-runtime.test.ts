/**
 * BRW-08: the agent's recording commands (`start-video`, `video-chapter`, `stop-video`,
 * `start-tracing`, `stop-tracing`) reach the browser as recording actions, and each is a step of
 * the step rail with its own caption.
 */
import { describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { executeBrowserToolCommand, getBrowserToolHelp, parseRecordingCommand } from '../browser-tool-runtime'
import type { BrowserRecordingAction } from '@nexgile/protocol/browser-recording'
import { captionForBrowserCommand, NO_THUMBNAIL_COMMANDS, type BrowserStepAction } from '@nexgile/protocol/browser-steps'

function browser(options: { recording?: boolean } = {}) {
  const actions: BrowserRecordingAction[] = []
  const steps: BrowserStepAction[] = []
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    recordStep: async (action) => { steps.push(action); return { id: 's1' } },
    ...(options.recording === false ? {} : {
      recording: async (action: BrowserRecordingAction) => {
        actions.push(action)
        return action.op === 'stop'
          ? { text: 'Recording saved: /tmp/a.gif', artifact: { kind: 'recording' as const, path: '/tmp/a.gif' } }
          : { text: `ok ${action.op}` }
      },
    }),
    openPanel: fail, navigate: fail, snapshot: fail, click: fail, clickAt: fail, drag: fail, fill: fail,
    type: fail, select: fail, setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: fail, focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
  }
  return { fns, actions, steps }
}

describe('recording commands (BRW-08)', () => {
  it('parses start-video with its format, name, frame rate and size', () => {
    expect(parseRecordingCommand(['start-video'])).toEqual({ op: 'start' })
    expect(parseRecordingCommand(['start-video', 'webm', '--name', 'checkout', 'demo', '--fps', '15', '--size', '800x600'])).toEqual({
      op: 'start', format: 'webm', name: 'checkout demo', fps: 15, width: 800, height: 600,
    })
    expect(parseRecordingCommand(['start-video', '--fps', '3'])).toEqual({ op: 'start', fps: 3 })
    expect(() => parseRecordingCommand(['start-video', 'mp4'])).toThrow('"gif" or "webm"')
    expect(() => parseRecordingCommand(['start-video', '--size', 'big'])).toThrow('<width>x<height>')
    expect(() => parseRecordingCommand(['start-video', '--fps', '0'])).toThrow('positive number')
  })

  it('parses a chapter with its description and duration, and refuses one without a title', () => {
    expect(parseRecordingCommand(['video-chapter', 'Checkout', 'page', '--description', 'Pays', 'with', 'a', 'card', '--duration', '3000'])).toEqual({
      op: 'chapter', title: 'Checkout page', description: 'Pays with a card', durationMs: 3000,
    })
    expect(() => parseRecordingCommand(['video-chapter', '--duration', '200'])).toThrow('needs a title')
    expect(parseRecordingCommand(['stop-video'])).toEqual({ op: 'stop' })
    expect(parseRecordingCommand(['start-tracing'])).toEqual({ op: 'start-trace' })
    expect(parseRecordingCommand(['stop-tracing'])).toEqual({ op: 'stop-trace' })
  })

  it('sends the commands to the browser, quoted titles included, each as a step', async () => {
    const { fns, actions, steps } = browser()
    await executeBrowserToolCommand({ command: 'start-video webm', fns, sessionId: 's1' })
    await executeBrowserToolCommand({ command: 'video-chapter "Sign in" --description "With the test account"', fns, sessionId: 's1' })
    const saved = await executeBrowserToolCommand({ command: 'stop-video', fns, sessionId: 's1' })
    expect(actions).toEqual([
      { op: 'start', format: 'webm' },
      { op: 'chapter', title: 'Sign in', description: 'With the test account' },
      { op: 'stop' },
    ])
    expect(JSON.stringify(saved)).toContain('Recording saved: /tmp/a.gif')
    expect(steps.filter(step => step.op === 'start').length).toBe(3)
    expect(steps.filter(step => step.op === 'finish').every(step => step.op === 'finish' && step.ok)).toBe(true)
  })

  it('says so where the browser cannot record', async () => {
    const { fns } = browser({ recording: false })
    await expect(executeBrowserToolCommand({ command: 'start-tracing', fns, sessionId: 's1' })).rejects.toThrow('cannot record')
  })

  it('captions the steps and takes no thumbnail for them', () => {
    expect(captionForBrowserCommand(['start-video'])).toBe('Start a GIF recording')
    expect(captionForBrowserCommand(['start-video', 'webm'])).toBe('Start a video recording')
    expect(captionForBrowserCommand(['video-chapter', 'Sign', 'in', '--duration', '2000'])).toBe('Chapter “Sign in”')
    expect(captionForBrowserCommand(['stop-video'])).toBe('Save the recording')
    expect(captionForBrowserCommand(['start-tracing'])).toBe('Start tracing')
    expect(captionForBrowserCommand(['stop-tracing'])).toBe('Save the trace')
    for (const cmd of ['start-video', 'video-chapter', 'stop-video', 'start-tracing', 'stop-tracing']) {
      expect(NO_THUMBNAIL_COMMANDS.has(cmd)).toBe(true)
      expect(getBrowserToolHelp()).toContain(cmd)
    }
  })
})
