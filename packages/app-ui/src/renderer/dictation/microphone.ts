/** What a microphone gives to a dictation, and why there may be none (EVR-3). */

export interface Capture {
  /** Lets the microphone go. */
  stop(): void
}

export interface CaptureEvents {
  onSamples: (samples: Float32Array) => void
  /** The microphone went away: it was pulled out, or the computer took it. */
  onGone: () => void
}

/** Why there is no microphone. `denied`: somebody, or the browser's settings, said no. */
export type MicrophoneProblem = 'denied' | 'missing' | 'busy' | 'unavailable'

export function microphoneProblem(error: unknown): MicrophoneProblem {
  const name = error instanceof DOMException || error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing'
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy'
  return 'unavailable'
}
