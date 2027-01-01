/**
 * Suggestions while somebody types (SHW-7): the question of an editor, and the settings under Settings → AI. Each host registers these with a service of its own,
 * because it knows the language servers, the folders and whose use a question is.
 */
import { CODE_COMPLETION_LIMITS as LIMITS, RPC_CHANNELS, type CodeCompletionAnswer, type CodeCompletionRequest, type CodeCompletionSettings } from '@nexgile/shared/protocol'
import { getCodeCompletion, getLlmConnection, setCodeCompletion } from '@nexgile/shared/config'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CodeCompletion } from '../../services/code-completion'

export const HANDLED_CHANNELS = [RPC_CHANNELS.workbench.COMPLETE_CODE, RPC_CHANNELS.settings.GET_CODE_COMPLETION, RPC_CHANNELS.settings.SET_CODE_COMPLETION] as const

/** The editors cut the text themselves; this much more is a mistake, not a file. */
const MOST_TEXT = 100_000
const isPlace = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0
const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most

function asked(value: unknown): CodeCompletionRequest {
  const r = (value ?? {}) as CodeCompletionRequest
  const wrong = (field: string) => new Error(`Invalid question for a suggestion: ${field}`)
  if (!isText(r.path, 4_096) || !r.path) throw wrong('path')
  if (r.root !== undefined && !isText(r.root, 4_096)) throw wrong('root')
  if (!isText(r.languageId, 100)) throw wrong('languageId')
  if (!isText(r.before, MOST_TEXT)) throw wrong('before')
  if (!isText(r.after, MOST_TEXT)) throw wrong('after')
  if (!isPlace(r.line)) throw wrong('line')
  if (!isPlace(r.column)) throw wrong('column')
  if (!Array.isArray(r.open) || r.open.length > 100 || !r.open.every(one => isText(one, 4_096))) throw wrong('open')
  const { path, root, languageId, before, after, line, column, open } = r
  return { path, languageId, before, after, line, column, open: open.slice(0, LIMITS.openFiles * 3), ...(root ? { root } : {}) }
}

function changesOf(value: unknown): Partial<CodeCompletionSettings> {
  const changes = (value ?? {}) as Partial<CodeCompletionSettings>
  const next: Partial<CodeCompletionSettings> = {}
  const wrong = (field: string) => new Error(`Invalid setting for suggestions: ${field}`)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw wrong('nothing to change')
  for (const field of ['isOn', 'inComments'] as const) {
    if (changes[field] === undefined) continue
    if (typeof changes[field] !== 'boolean') throw wrong(field)
    next[field] = changes[field]
  }
  if (changes.dayUsd !== undefined) {
    if (typeof changes.dayUsd !== 'number' || !(changes.dayUsd >= 0.01 && changes.dayUsd <= LIMITS.mostDayUsd)) throw wrong(`dayUsd must be from 0.01 to ${LIMITS.mostDayUsd}`)
    next.dayUsd = Math.round(changes.dayUsd * 100) / 100
  }
  if (changes.chosen !== undefined) {
    const { chosen } = changes
    if (chosen !== null && (!isText(chosen.connection, 200) || !isText(chosen.model, 200) || !chosen.model)) throw wrong('chosen')
    if (chosen && !getLlmConnection(chosen.connection)) throw wrong('there is no such connection')
    next.chosen = chosen && { connection: chosen.connection, model: chosen.model }
  }
  return next
}

/** The person of a call; null on a computer, where there is one. */
const personOf = (ctx: { principal?: { sub: string; kind: string } }): string | null => (ctx.principal?.kind === 'person' ? ctx.principal.sub : null)

const services = new Set<CodeCompletion>()

/** A window that is gone waits for no answer any more. */
export function cleanupCodeCompletionForClient(clientId: string): void {
  for (const service of services) service.forget(clientId)
}

export function registerCodeCompletionHandlers(server: RpcServer, service: CodeCompletion): void {
  services.add(service)
  server.handle(RPC_CHANNELS.workbench.COMPLETE_CODE, async (ctx, request: unknown): Promise<CodeCompletionAnswer> => service.suggest(ctx.clientId, personOf(ctx), asked(request)))
  server.handle(RPC_CHANNELS.settings.GET_CODE_COMPLETION, ctx => service.state(personOf(ctx)))
  server.handle(RPC_CHANNELS.settings.SET_CODE_COMPLETION, (ctx, changes: unknown) => {
    setCodeCompletion(changesOf(changes))
    return service.state(personOf(ctx))
  })
}
