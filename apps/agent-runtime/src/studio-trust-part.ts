/** With whom in Studio this Runtime is connected, and the keys of releases that people trust on a page (FIN-6, #2101): one reader for the whole program. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import { StudioTrust } from '@nexgile/agent-runtime/studio-trust'
import { LOOK_EVERY_MS } from './area-settings-part.ts'
import type { Log } from './log.ts'
import { lookingPart, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** Whether pages connect this Runtime with Studio and trust its keys. Without a word in the settings file, only the server does. */
export const isStudioOnPages = ({ studio }: Pick<Settings, 'studio'>): boolean => studio?.onPages ?? false

/** Rejects when the database does not answer. Before anything works: a run that goes on right after the start needs the key of its release. */
export async function createStudioTrust({ settings, store, clock, log }: { settings: Settings; store: Pick<Store, 'inArea' | 'asAdministrator'>; clock: Pick<Clock, 'now'>; log: Pick<Log, 'info' | 'warn'> }, everyMs = LOOK_EVERY_MS): Promise<{ studioTrust: StudioTrust; part: Part }> {
  const studioTrust = new StudioTrust({ store, clock, keys: settings.encryptionKeys, inFile: settings.releases.keys, isOn: isStudioOnPages(settings), log })
  await studioTrust.look()
  return { studioTrust, part: lookingPart('studio-trust', () => studioTrust.look(), everyMs) }
}
