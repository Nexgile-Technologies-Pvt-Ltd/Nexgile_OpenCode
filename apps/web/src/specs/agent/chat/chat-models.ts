/**
 * AGT-7: the model of a chat, without React.
 *
 * A chat answers on the organisation's default shared AI connection unless its person chose a model in the question
 * box: one of the models the organisation's shared connections offer the project's agent, within its Allowed models
 * (`specs.agentModels.list`). The list is read once per project and page load, and again when the picker takes the
 * focus after a minute (a connection or the policy may have changed in another tab). The server checks the choice
 * when it is made and again at each question: a model no longer offered is refused when chosen, and an answer made
 * meanwhile with the default says so (`modelFallback`).
 *
 * A choice travels in the picker's `<select>` as `<connection>/<model>`: a connection's slug holds no "/", so the first
 * one parts the two (a model id may hold more, such as `openai/gpt-5`). The empty value is the default.
 */
import { useSyncExternalStore } from 'react'
import type { AgentChatModelChoice, AgentModels, PlatformClient } from '@nexgile/platform-client'

export type ModelsClient = Pick<PlatformClient, 'call'>

export interface ModelsState {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  /** The last list read (kept while it is read again, and after a later read failed). */
  list: AgentModels | null
}

export interface ModelsSource {
  snapshot(): ModelsState
  subscribe(listener: () => void): () => void
  /** Reads the list unless it is being read, or was read within the last minute (`force`: in any case). */
  load(opts?: { force?: boolean }): Promise<void>
}

/** How long a list read is used before the picker reads it again. */
export const MODELS_FRESH_MS = 60_000

export function createModelsSource(client: ModelsClient, orgId: string, projectId: string, now: () => number = Date.now): ModelsSource {
  let state: ModelsState = { status: 'idle', list: null }
  let readAt = -Infinity
  let reading: Promise<void> | null = null
  const listeners = new Set<() => void>()
  const set = (next: ModelsState) => {
    state = next
    for (const l of [...listeners]) l()
  }
  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    load(opts = {}) {
      if (reading) return reading
      if (!opts.force && state.status === 'ready' && now() - readAt < MODELS_FRESH_MS) return Promise.resolve()
      // a list already shown stays while it is read again
      if (state.status !== 'ready') set({ status: 'loading', list: state.list })
      reading = client
        .call('specs.agentModels.list', { params: { orgId, projectId } })
        .then(
          (list) => {
            readAt = now()
            set({ status: 'ready', list })
          },
          () => {
            if (state.status !== 'ready') set({ status: 'failed', list: state.list })
          },
        )
        .finally(() => {
          reading = null
        })
      return reading
    },
  }
}

const sources = new Map<string, ModelsSource>()

/** The project's one source (the drawer and the Agent page share it). */
export function modelsSourceFor(client: ModelsClient, orgId: string, projectId: string): ModelsSource {
  const key = `${orgId}:${projectId}`
  let s = sources.get(key)
  if (!s) {
    s = createModelsSource(client, orgId, projectId)
    sources.set(key, s)
  }
  return s
}

/** Forgets every source (tests). */
export function resetModelsSources(): void {
  sources.clear()
}

const IDLE: ModelsState = { status: 'idle', list: null }
const noop = () => () => {}

export function useModels(source: ModelsSource | null): ModelsState {
  return useSyncExternalStore(source?.subscribe ?? noop, source?.snapshot ?? (() => IDLE), source?.snapshot ?? (() => IDLE))
}

// ── the picker's values ─────────────────────────────────────────────────────

/** The `<select>` value of a choice: `<connection>/<model>`, or '' for the default. */
export function modelValue(choice: AgentChatModelChoice | null | undefined): string {
  return choice ? `${choice.connection}/${choice.model}` : ''
}

/** The choice of a `<select>` value (null: the default, and for a value that is not a choice). */
export function choiceOfValue(value: string): AgentChatModelChoice | null {
  const cut = value.indexOf('/')
  if (cut <= 0 || cut === value.length - 1) return null
  return { connection: value.slice(0, cut), model: value.slice(cut + 1) }
}

export function sameChoice(a: AgentChatModelChoice | null | undefined, b: AgentChatModelChoice | null | undefined): boolean {
  return (a ?? null) === (b ?? null) || (!!a && !!b && a.connection === b.connection && a.model === b.model)
}

/** Whether the list offers `choice` (the default is always offered). */
export function offersChoice(list: Pick<AgentModels, 'models'>, choice: AgentChatModelChoice | null): boolean {
  return choice === null || list.models.some((m) => m.connection === choice.connection && m.model === choice.model)
}

export interface ModelGroup {
  connection: string
  connectionName: string
  models: string[]
}

/** The list's models by connection, in the list's order (by connection name). */
export function modelGroups(list: Pick<AgentModels, 'models'>): ModelGroup[] {
  const groups: ModelGroup[] = []
  for (const m of list.models) {
    const last = groups.at(-1)
    if (last && last.connection === m.connection) last.models.push(m.model)
    else groups.push({ connection: m.connection, connectionName: m.connectionName, models: [m.model] })
  }
  return groups
}

/**
 * What the picker shows, from the list and the chat's choice: hidden while there is nothing to choose (no model is
 * offered and the chat names none), and the choice marked unavailable once the list no longer offers it.
 */
export function pickerShape(state: ModelsState, value: AgentChatModelChoice | null): { show: boolean; unavailable: boolean } {
  const list = state.list
  if (!list) return { show: value !== null || state.status === 'failed', unavailable: false }
  const unavailable = value !== null && !offersChoice(list, value)
  return { show: list.models.length > 0 || value !== null, unavailable: unavailable && state.status === 'ready' }
}
