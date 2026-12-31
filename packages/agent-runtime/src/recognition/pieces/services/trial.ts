/** Whether a service lets the Runtime in: it gets a small empty page, and nothing of the area. It takes as much for it as for any page. */
import { showDots } from '@nexgile/text-recognition'
import { ServiceProblem } from '../../../agent-memory/service/service.ts'
import { askCloud } from '../../../agent-memory/service/http.ts'
import { pause } from '../../../clock/index.ts'
import type { ServiceReaderParts } from './by-service.ts'
import { PageNotRead } from './problems.ts'

const SIDE = 200

/** `isKey`: it does not take what the Runtime signs in with. No message holds the key. */
export async function tryPageService({ kind, settings, key, fetch, identities, clock }: Omit<ServiceReaderParts, 'send' | 'here'>, signal: AbortSignal): Promise<{ ok: true } | { ok: false; isKey: boolean; message: string }> {
  const { bytes: jpeg, width, height } = await showDots({ data: new Uint8Array(SIDE * SIDE * 3).fill(255), width: SIDE, height: SIDE, channels: 3 }, { mostSide: SIDE, as: 'jpeg' })
  const signIn = kind.signInWith({ settings, key, identities })
  try {
    await kind.read((request) => askCloud(fetch, signIn, request, signal), settings, { jpeg, width, height }, (ms) => pause(clock, ms, signal))
    return { ok: true }
  } catch (error) {
    if (error instanceof ServiceProblem) return { ok: false, isKey: error.code === 'key', message: error.message }
    if (error instanceof PageNotRead) return { ok: false, isKey: false, message: error.message }
    if (signal.aborted) return { ok: false, isKey: false, message: 'It did not answer in time.' }
    throw error
  }
}
