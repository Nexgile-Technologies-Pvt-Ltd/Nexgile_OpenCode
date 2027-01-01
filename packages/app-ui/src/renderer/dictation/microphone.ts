/** What a microphone gives to a dictation, and why there may be none (EVR-3). */

export interface Capture {
  /** Lets the microphone go. */
  stop(): void
}

export interface CaptureEvents {
  onSamples: (samples: Float32Array) => void
  /** The microphone went away: it was pulled out, or the computer took it. */
  onGone: () => void
  /** The system keeps its sound back for a while, as a phone does during a call, or gives it again. */
  onMuted?: (isMuted: boolean) => void
}

/** Why there is no microphone. `denied`: somebody, or the browser's settings, said no. `asleep`: the browser does not begin with the sound of the page. */
export type MicrophoneProblem = 'denied' | 'missing' | 'busy' | 'asleep' | 'unavailable'

/** The sound of the page does not begin, so nothing of the microphone would be heard. */
export class SoundAsleep extends Error {
  override name = 'SoundAsleep'
}

export function microphoneProblem(error: unknown): MicrophoneProblem {
  if (error instanceof SoundAsleep) return 'asleep'
  const name = error instanceof DOMException || error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'missing'
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy'
  return 'unavailable'
}
