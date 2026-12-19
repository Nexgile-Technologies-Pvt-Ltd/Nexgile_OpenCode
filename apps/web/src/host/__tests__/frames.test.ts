/**
 * The web app's frames (WEB-13, host/frames.ts): the frames origin for IsolatedFrame and the kit,
 * and problem reports to the crash reporter once per session and kind, without content.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import {
  artifactDocumentKitUrl,
  artifactFrameKitOrigin,
  setArtifactDocumentKitOrigin,
  setArtifactFrameKitOrigin,
  withArtifactFramePolicy,
} from '@nexgile/shared/artifacts/frame-policy'
import { isolatedFrameHost, setIsolatedFrameHost } from '@nexgile/ui/frames'
import { FRAME_REPORTS_GLOBAL_TEXT } from '../../../build/guards'
import { DEV_FRAMES_ORIGIN, ensureWebFrames, FRAME_REPORTS_GLOBAL, FrameProblemError, installWebFrames, webFramesOrigin } from '../frames'

afterEach(() => {
  setIsolatedFrameHost(null)
  setArtifactFrameKitOrigin(null)
  setArtifactDocumentKitOrigin(null)
})

function crash() {
  const events: Array<{ error: unknown; hint: unknown }> = []
  return { events, captureException: (error: unknown, hint?: unknown) => { events.push({ error, hint }) } }
}

describe('ensureWebFrames (EDT-3: a spec page draws prototypes without the shared app)', () => {
  test('installs the frames origin when nothing did, and keeps one that is set', () => {
    expect(isolatedFrameHost()).toBeNull()
    expect(ensureWebFrames({ crash: crash() })).toBe(true)
    expect(isolatedFrameHost()?.framesOrigin).toBe(webFramesOrigin())
    installWebFrames({ framesOrigin: 'https://frames.example.test', crash: crash(), keepReports: false })
    expect(ensureWebFrames({ crash: crash() })).toBe(true)
    expect(isolatedFrameHost()?.framesOrigin).toBe('https://frames.example.test')
  })
})

describe('installWebFrames', () => {
  test('sets the frames origin for frames and the kit', () => {
    installWebFrames({ framesOrigin: 'https://frames.example.test', crash: crash(), keepReports: false })
    expect(isolatedFrameHost()?.framesOrigin).toBe('https://frames.example.test')
    expect(artifactFrameKitOrigin()).toBe('https://frames.example.test')
    expect(withArtifactFramePolicy('<script src="kit:chart.js"></script>')).toContain('src="https://frames.example.test/kit/chart.js"')
    // The app's own document reads the kit's faces from there too
    expect(artifactDocumentKitUrl('fonts/fraunces.css')).toBe('https://frames.example.test/kit/fonts/fraunces.css')
  })

  test('gives the frames the app\'s origin: the one given, else the page\'s, else none', () => {
    installWebFrames({ framesOrigin: DEV_FRAMES_ORIGIN, appOrigin: 'https://app.example.test', crash: crash(), keepReports: false })
    expect(isolatedFrameHost()?.appOrigin).toBe('https://app.example.test')
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { origin: 'http://localhost:5180' }, configurable: true })
    try {
      installWebFrames({ framesOrigin: DEV_FRAMES_ORIGIN, crash: crash(), keepReports: false })
      expect(isolatedFrameHost()?.appOrigin).toBe('http://localhost:5180')
    } finally {
      if (had) Object.defineProperty(globalThis, 'location', had)
      else delete (globalThis as { location?: unknown }).location
    }
    if (!had) {
      installWebFrames({ framesOrigin: DEV_FRAMES_ORIGIN, crash: crash(), keepReports: false })
      expect(isolatedFrameHost()?.appOrigin).toBeUndefined()
    }
  })

  test('reports each kind of problem once per session, with the component and the size, never the content', () => {
    const reporter = crash()
    const target: Record<string, unknown> = {}
    installWebFrames({ framesOrigin: DEV_FRAMES_ORIGIN, crash: reporter, keepReports: true, target })
    const host = isolatedFrameHost()!
    host.onProblem!({ problem: 'unavailable', component: 'HtmlArtifactRenderer', size: 1234 })
    host.onProblem!({ problem: 'unavailable', component: 'PageFrame', size: 99 })
    host.onProblem!({ problem: 'too_large', component: 'HtmlArtifactRenderer', size: 20 * 1024 * 1024 + 1 })
    host.onProblem!({ problem: 'too_large', size: 30 })
    expect(reporter.events).toHaveLength(2)
    expect(reporter.events[0]!.error).toBeInstanceOf(FrameProblemError)
    expect(reporter.events[0]!.hint).toEqual({ tags: { area: 'frames', problem: 'unavailable' }, extra: { size: 1234, component: 'HtmlArtifactRenderer' } })
    expect(reporter.events[1]!.hint).toEqual({ tags: { area: 'frames', problem: 'too_large' }, extra: { size: 20 * 1024 * 1024 + 1, component: 'HtmlArtifactRenderer' } })
    expect(target[FRAME_REPORTS_GLOBAL]).toEqual([
      { problem: 'unavailable', component: 'HtmlArtifactRenderer', size: 1234 },
      { problem: 'too_large', component: 'HtmlArtifactRenderer', size: 20 * 1024 * 1024 + 1 },
    ])
  })

  test('keeps no reports on the window unless asked', () => {
    const target: Record<string, unknown> = {}
    installWebFrames({ framesOrigin: DEV_FRAMES_ORIGIN, crash: crash(), keepReports: false, target })
    isolatedFrameHost()!.onProblem!({ problem: 'unavailable', size: 1 })
    expect(target[FRAME_REPORTS_GLOBAL]).toBeUndefined()
  })

  test('the build guard names the same global', () => {
    expect(FRAME_REPORTS_GLOBAL_TEXT).toBe(FRAME_REPORTS_GLOBAL)
  })
})

describe('webFramesOrigin', () => {
  test('the build\'s value without a trailing slash, else the development origin', () => {
    expect(webFramesOrigin('https://frames.example.test')).toBe('https://frames.example.test')
    expect(webFramesOrigin(undefined)).toBe(DEV_FRAMES_ORIGIN)
    expect(webFramesOrigin('')).toBe(DEV_FRAMES_ORIGIN)
    expect(webFramesOrigin('frames.example.test')).toBe(DEV_FRAMES_ORIGIN)
    expect(webFramesOrigin('https://frames.example.test/path')).toBe(DEV_FRAMES_ORIGIN)
  })
})
