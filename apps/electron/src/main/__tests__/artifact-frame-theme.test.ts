/**
 * setArtifactFrameTheme (ART-12, #245): every child frame of the window answers prefers-color-scheme with
 * the theme, frames that attach later too, the app's own document is never emulated, and null lets go.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import { setArtifactFrameTheme } from '../artifact-frame-theme'

class FakeDebugger extends EventEmitter {
  attached = false
  sent: Array<{ method: string; params: any; sessionId?: string }> = []
  constructor(private readonly frames: string[]) {
    super()
  }
  isAttached() {
    return this.attached
  }
  attach() {
    if (this.attached) throw new Error('already attached')
    this.attached = true
  }
  detach() {
    this.attached = false
    this.emit('detach')
  }
  async sendCommand(method: string, params: any, sessionId?: string) {
    this.sent.push({ method, params, sessionId })
    if (method === 'Target.setAutoAttach') {
      for (const id of this.frames) this.emit('message', {}, 'Target.attachedToTarget', { sessionId: id, targetInfo: { type: 'iframe' } })
      this.emit('message', {}, 'Target.attachedToTarget', { sessionId: 'worker', targetInfo: { type: 'worker' } })
    }
    return {}
  }
}

function fakeContents(frames: string[]) {
  const debuggerApi = new FakeDebugger(frames)
  return { contents: { isDestroyed: () => false, debugger: debuggerApi } as any, debuggerApi }
}

const emulations = (d: FakeDebugger) =>
  d.sent.filter(s => s.method === 'Emulation.setEmulatedMedia').map(s => `${s.sessionId}:${s.params.features[0].value}`)

describe('setArtifactFrameTheme', () => {
  it('emulates the scheme on every child frame, never the window itself', async () => {
    const { contents, debuggerApi } = fakeContents(['a', 'b'])
    expect(await setArtifactFrameTheme(contents, 'dark')).toBe(true)
    await Promise.resolve()
    expect(debuggerApi.attached).toBe(true)
    expect(emulations(debuggerApi)).toEqual(['a:dark', 'b:dark'])
    expect(debuggerApi.sent.find(s => s.method === 'Target.setAutoAttach')?.params).toEqual({ autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    // No emulation without a session: the app's own document is left alone
    expect(debuggerApi.sent.filter(s => s.method === 'Emulation.setEmulatedMedia' && !s.sessionId)).toEqual([])
  })

  it('switches the frames it has, and gives a frame that attaches later the current theme', async () => {
    const { contents, debuggerApi } = fakeContents(['a'])
    await setArtifactFrameTheme(contents, 'light')
    await setArtifactFrameTheme(contents, 'dark')
    debuggerApi.emit('message', {}, 'Target.attachedToTarget', { sessionId: 'c', targetInfo: { type: 'iframe' } })
    debuggerApi.emit('message', {}, 'Target.detachedFromTarget', { sessionId: 'a' })
    await setArtifactFrameTheme(contents, 'light')
    expect(emulations(debuggerApi)).toEqual(['a:light', 'a:dark', 'c:dark', 'c:light'])
    // The same theme again sends nothing
    const before = debuggerApi.sent.length
    await setArtifactFrameTheme(contents, 'light')
    expect(debuggerApi.sent.length).toBe(before)
  })

  it('lets go with null: the debugger is detached, which drops every override', async () => {
    const { contents, debuggerApi } = fakeContents(['a'])
    await setArtifactFrameTheme(contents, 'dark')
    expect(await setArtifactFrameTheme(contents, null)).toBe(true)
    expect(debuggerApi.attached).toBe(false)
    expect(debuggerApi.listenerCount('message')).toBe(0)
    // And can take over again
    await setArtifactFrameTheme(contents, 'light')
    expect(debuggerApi.attached).toBe(true)
  })

  it('leaves a debugger someone else attached alone', async () => {
    const { contents, debuggerApi } = fakeContents(['a'])
    debuggerApi.attached = true
    expect(await setArtifactFrameTheme(contents, 'dark')).toBe(false)
    expect(debuggerApi.sent).toEqual([])
    expect(await setArtifactFrameTheme(contents, null)).toBe(true)
    expect(debuggerApi.attached).toBe(true)
  })
})
