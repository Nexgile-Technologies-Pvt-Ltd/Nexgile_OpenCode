/**
 * The look back at chats (WIS-6, docs/cloud/look-back.md): what the shared code asks this host (`lookBack` of the runtime hooks). It is there while the platform
 * says that `cloud.look_back` is on for the organisation and the organisation did not switch it off. What people decide about a proposal goes to the platform as
 * `look_back.changed`, for the audit log.
 */
import { createHash } from 'node:crypto'
import { RUNNER_EVENT_TYPES } from '@nexgile/platform-client/internal'
import { servicesOf } from '@nexgile/server-core/look-back/services'
import type { setSessionRuntimeHooks } from '@nexgile/server-core/sessions'
import { getLlmConnection } from '@nexgile/shared/config'
import { ENVIRONMENTS_FEATURE, isFeatureEnabled } from './disabled-features.ts'
import type { RunnerEventEntry } from './events-outbox.ts'
import { logEvent } from './log.ts'
import { priceOf } from './spending/prices.ts'

type Hook = NonNullable<Parameters<typeof setSessionRuntimeHooks>[0]['lookBack']>

export const LOOK_BACK_FEATURE = 'cloud.look_back'
export const LOOK_BACK_CHANGED_EVENT = 'look_back.changed'

/** An act that is told again after a restart is the same event: the platform keeps it once. */
function eventId(key: string): string {
  const hash = createHash('sha256').update(key).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export function lookBackHost({ workspaceId, emit, may, isAllowed, services, now = Date.now }: {
  workspaceId: string
  emit: (events: RunnerEventEntry[]) => void
  may: Hook['may']
  /** Whether the organisation lets chats be looked back at. */
  isAllowed: () => boolean
  services: () => Parameters<typeof servicesOf>[0] | null
  now?: () => number
}): Hook {
  return {
    isOn: () => isFeatureEnabled(LOOK_BACK_FEATURE) && isAllowed(),
    may,
    pricesOf: (connection, model) => priceOf(getLlmConnection(connection), model),
    hasEnvironments: () => isFeatureEnabled(ENVIRONMENTS_FEATURE),
    services: () => {
      const host = services()
      return host ? servicesOf(host) : undefined
    },
    acted: ({ key, change, target, sessionId, by }) => {
      const data = { change, ...(target ? { target } : {}), ...(sessionId ? { sessionId } : {}) }
      if (!RUNNER_EVENT_TYPES[LOOK_BACK_CHANGED_EVENT].safeParse(data).success) {
        logEvent('runner.events_outbox', { result: 'look_back_not_sent' }, 'warn')
        return
      }
      emit([{ id: eventId(`${workspaceId}:${key}`), type: LOOK_BACK_CHANGED_EVENT, at: new Date(now()).toISOString(), ...(by ? { userId: by } : {}), data }])
    },
  }
}
