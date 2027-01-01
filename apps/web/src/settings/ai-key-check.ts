/**
 * Whether a provider takes the key that somebody has just entered (`ai.connections.check`), and what is said of it. The dialogs
 * ask it after they stored a connection or a new key (`AiConnectionDialog.tsx`); the page that opened them says the answer.
 */
import type { TFunction } from 'i18next'
import { AI_KEY_CHECK_SECONDS, type AiKeyCheck, type PlatformClient } from '@nexgile/platform-client'
import { platform } from '../shell/platform'

/** Longer than the server waits for the provider; then nobody waits any more. */
const GIVE_UP_MS = (AI_KEY_CHECK_SECONDS + 5) * 1000

/** Null: there is no answer to speak of (a server without the check, a connection that broke). The key is stored all the same. */
export async function checkKey(orgId: string, connectionId: string, client: Pick<PlatformClient, 'call'> = platform): Promise<AiKeyCheck | null> {
  try {
    return await client.call('ai.connections.check', { params: { orgId, connectionId } }, { signal: AbortSignal.timeout(GIVE_UP_MS) })
  } catch {
    return null
  }
}

const WORDS: Readonly<Record<AiKeyCheck['result'], string>> = {
  works: 'web.settings.ai.check.works',
  credentials: 'web.settings.ai.check.refused',
  balance: 'web.settings.ai.check.balance',
  limited: 'web.settings.ai.check.limited',
  model: 'web.settings.ai.check.model',
  no_answer: 'web.settings.ai.check.noAnswer',
  not_tried: 'web.settings.ai.check.notTried',
}

/** What the check says, as one sentence; empty without a check. */
export function checkWords(t: TFunction, name: string, check: AiKeyCheck | null): string {
  return check ? t(WORDS[check.result], { name, model: check.model ?? '' }) : ''
}

/** What was saved, after what the provider said of the key. `isNewPlace`: in an installation of one organisation, whose open workspaces do not reach the address yet. */
export function savedWords(t: TFunction, name: string, check: AiKeyCheck | null, saved: string, isNewPlace = false): string {
  return [checkWords(t, name, check), saved, isNewPlace ? t('web.settings.ai.newPlace') : ''].filter(Boolean).join(' ')
}
