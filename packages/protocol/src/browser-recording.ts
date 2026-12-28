/**
 * GIF, video and trace recording of a browser (BRW-08): what the agent's runtime asks the browser,
 * what it answers, and what the Browser panel shows. Renderer-safe.
 *
 * The agent records with `browser_tool` commands: `start-video [gif|webm]`, `video-chapter`,
 * `stop-video` (the Coding Agent's browser_start_video / browser_video_chapter /
 * browser_stop_video), and `start-tracing` / `stop-tracing`. The user records a GIF from the
 * Browser panel's toolbar.
 */

import type { BrowserStepArtifact } from './browser-steps'

export type BrowserRecordingFormat = 'gif' | 'webm'

/** A recording that runs, as the Browser panel shows it. */
export interface BrowserRecordingInfo {
  format: BrowserRecordingFormat
  by: 'agent' | 'user'
  startedAt: number
  /** The user has the browser: nothing is recorded until they give it back. */
  paused: boolean
  /** Recorded time so far (paused time left out), when the info was sent. */
  elapsedMs: number
}

/** A recording that ended. `error` when its file could not be written. */
export interface BrowserRecordingSummary {
  path: string
  /** Chapters, captions and the page, as JSON. */
  sidecarPath: string
  format: BrowserRecordingFormat
  bytes: number
  durationMs: number
  frames: number
  width: number
  height: number
  chapters: number
  error?: string
}

export type BrowserRecordingAction =
  /** `app`: the app records what the agent does, for at most `maxMs`; the agent's own commands do not end it. */
  | { op: 'start'; format?: BrowserRecordingFormat; name?: string; fps?: number; width?: number; height?: number; app?: { maxMs: number } }
  | { op: 'stop'; app?: true }
  | { op: 'chapter'; title: string; description?: string; durationMs?: number }
  | { op: 'start-trace' }
  | { op: 'stop-trace' }

/** What the browser answers the agent: the result's text, and the file its step links. */
export interface BrowserRecordingResult {
  text: string
  artifact?: BrowserStepArtifact
}

/** "0:07", "12:34", "1:02:03": a recording's time on the toolbar. */
export function recordingTimeLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/** A recording's time now, from the info the panel last got. */
export function recordingElapsedNow(info: BrowserRecordingInfo, receivedAt: number, now = Date.now()): number {
  return info.paused ? info.elapsedMs : info.elapsedMs + Math.max(0, now - receivedAt)
}
