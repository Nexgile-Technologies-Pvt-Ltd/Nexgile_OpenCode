/** Letters that may say that somebody was hurt, or can be (#2215, docs/agents/danger-in-a-letter.md): only in an area that has the part `organization_rules`. */
import { DangerDesk, LetterDangers } from '@nexgile/agent-runtime/danger'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import type { Settings } from './settings.ts'

/** What reads each letter that comes in, and the desk for the page. */
export function createDangers({ settings, store, clock }: { settings: Settings; store: Store; clock: Clock }): { dangers: LetterDangers; desk: DangerDesk } {
  const keys = settings.encryptionKeys
  const isOn = (id: string): boolean => settings.areas.some((area) => area.id === id) && hasFeature(settings, id, 'organization_rules')
  return { dangers: new LetterDangers({ store, clock, keys, isOn, countsTests: settings.development !== null }), desk: new DangerDesk({ store, clock, keys }) }
}
