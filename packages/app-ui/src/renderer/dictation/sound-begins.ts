/** Whether the browser begins with the sound of a page at all (EVR-3). */
import { SoundAsleep } from './microphone'

/**
 * So long may the sound of the page take to begin. Firefox never begins it on a computer that has neither a loudspeaker nor headphones, and answers nothing:
 * whoever speaks would wait for ever.
 */
export const BEGINS_MS = 10_000

/** Resolves when the sound of the page goes, or the dictation was stopped meanwhile. */
export async function soundBegins(context: Pick<AudioContext, 'state' | 'resume'>, signal: AbortSignal, atMost = BEGINS_MS): Promise<void> {
  // A page that opened without a click may have its sound asleep
  if (context.state !== 'suspended') return
  let isLate = false
  let over = (): void => {}
  const waited = new Promise<void>((resolve) => { over = resolve })
  const timer = setTimeout(() => { isLate = true; over() }, atMost)
  signal.addEventListener('abort', over, { once: true })
  try {
    await Promise.race([context.resume(), waited])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', over)
  }
  if (isLate && context.state === 'suspended') throw new SoundAsleep()
}
