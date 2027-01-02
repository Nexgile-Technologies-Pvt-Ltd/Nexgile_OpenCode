/**
 * The made-up Android tools (`infra/dev/fake-android`) for development and tests where a machine has no virtualisation: programs with the names, words and
 * protocols of the real ones, so everything of a phone but Android itself is as it is for people. Only with `NEXGILE_RUNNER_PHONES_ON_TRIAL=made-up`, which the
 * runner refuses in production. They change with each edit, so their sums stand beside them at the mirror and not here.
 */
import type { AndroidTools } from './version.ts'

export const MADE_UP_ANDROID = 'made-up-android.json'
const LIMIT_MS = 60_000

export async function madeUpAndroid(mirror: string): Promise<AndroidTools> {
  const answer = await fetch(`${mirror.replace(/\/$/, '')}/${MADE_UP_ANDROID}`, { signal: AbortSignal.timeout(LIMIT_MS) })
  if (!answer.ok) throw new Error(`The made-up Android tools are not at the mirror: ${answer.status}`)
  return await answer.json() as AndroidTools
}
