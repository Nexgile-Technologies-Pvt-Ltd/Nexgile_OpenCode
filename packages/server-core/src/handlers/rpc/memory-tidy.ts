/** The look through the notes of a memory (WIS-7, docs/cloud/tidy-memory.md): of a workstream, or of the account memory. */
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { isTheirWorkspace } from '@nexgile/shared/protocol/cloud-rights'
import { TIDY_ANSWERS, TIDY_LIMITS, type MemoryPlace, type TidyAnswer, type TidyChoices, type TidyPerson, type TidyScope } from '@nexgile/shared/memory/tidy'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { startMemoryTidy, type MemoryTidyService } from '../../memory/service'
import { workstreamChat } from '@nexgile/shared/message-rules'
import { lookAtWords } from '../../message-rules/words'
import type { Principal } from '../../transport/types'
import type { HandlerDeps } from '../handler-deps'
import { authorOf } from '../message-author'

const C = RPC_CHANNELS.memory
export const HANDLED_CHANNELS = [C.GET_TIDY, C.LOOK_TIDY, C.ANSWER_TIDY, C.UNDO_TIDY, C.SET_TIDY] as const

const CHOICES = ['isWeekly', 'removesDeadLines', 'asksModel'] as const

function choicesOf(value: unknown): TidyChoices {
  const given = Object.entries((value ?? {}) as Record<string, unknown>)
  if (typeof value !== 'object' || given.length === 0 || !given.every(([key, one]) => (CHOICES as readonly string[]).includes(key) && typeof one === 'boolean')) throw new Error('Invalid setting for looking through the notes')
  return Object.fromEntries(given)
}

let running: MemoryTidyService | null = null
/** At the end of the program: no look and no question to a model goes on. */
export const stopMemoryTidy = async (): Promise<void> => running?.stop()

/** What a person does with the notes on the page of a memory itself (`settings.ts`), for what the look knows of them. The note is written: a mistake here says nothing. */
export function noteWritten(workspaceId: string, projectId: string, noteId: string, principal: Principal | undefined): void {
  const by = authorOf(principal)
  const place = by && running?.isOn() ? running.place(workspaceId, { projectId }) : null
  if (by && place) quietly(() => running!.tidy.wrote(place, noteId, { id: by.id, name: by.name }))
}
export function notesEmptied(workspaceId: string, projectId: string): void {
  const place = running?.place(workspaceId, { projectId })
  if (place) quietly(() => running!.tidy.emptied(place))
}
const quietly = (what: () => void): void => {
  try {
    what()
  } catch {
    // The file of the look cannot be read or written: its page says so
  }
}

export function registerMemoryTidyHandlers(server: RpcServer, deps: Pick<HandlerDeps, 'sessionManager' | 'platform'>, start: typeof startMemoryTidy = startMemoryTidy): MemoryTidyService {
  const service = start({
    sessions: deps.sessionManager,
    changed: ({ workspaceId, key }) => pushTyped(server, C.TIDY_CHANGED, workspaceId ? { to: 'workspace', workspaceId } : { to: 'all' }, workspaceId ?? '', key),
    log: fields => deps.platform.logger.info('memory tidy', fields),
  })
  running = service
  const { tidy } = service

  /** The memory that a call names. A mistake in what is kept about it is said in words, not lost as "something went wrong". */
  const placeOf = (workspaceId: unknown, scope: unknown): MemoryPlace => {
    const isScope = scope === 'account' || typeof (scope as { projectId?: unknown } | null)?.projectId === 'string'
    const place = isScope && (workspaceId === null || typeof workspaceId === 'string') ? service.place(workspaceId, scope as TidyScope) : null
    if (!place) throw new Error('There is no such memory.')
    return place
  }
  const by = (principal: Principal | undefined): TidyPerson | undefined => {
    const author = authorOf(principal)
    return author && { id: author.id, name: author.name }
  }
  const text = (value: unknown): string => {
    if (typeof value !== 'string' || value.length > TIDY_LIMITS.noteChars) throw new Error(`A note has at most ${TIDY_LIMITS.noteChars.toLocaleString('en')} characters.`)
    return value
  }

  server.handle(C.GET_TIDY, async (_ctx, workspaceId: string | null, scope: TidyScope) => (service.isOn() ? tidy.view(placeOf(workspaceId, scope)) : null))
  server.handle(C.LOOK_TIDY, async (ctx, workspaceId: string | null, scope: TidyScope) => tidy.look(placeOf(workspaceId, scope), by(ctx.principal)))
  server.handle(C.ANSWER_TIDY, async (ctx, workspaceId: string | null, scope: TidyScope, findingId: string, answer: TidyAnswer, typed?: string | null) => {
    // Over the line `undefined` arrives as null
    const words = typed ?? undefined
    if (typeof findingId !== 'string' || !TIDY_ANSWERS.includes(answer)) throw new Error('Invalid answer about a note')
    const place = placeOf(workspaceId, scope)
    const who = by(ctx.principal)
    // The account memory goes to every chat of the workspace: words for it, and an order that is let through, are its owner's, as the preferences are
    if (place.key === 'account' && ctx.principal?.kind === 'person' && !isTheirWorkspace(ctx.principal)) {
      const isOrder = answer === 'keep' && tidy.view(place).findings.some(({ id, kind }) => id === findingId && kind === 'order')
      if (answer === 'join' || words !== undefined || isOrder) throw new CodedError('FORBIDDEN_ROLE', 'Only the owner of the workspace can write into its account memory.')
    }
    // CTL-13: a model reads what a person writes into a note
    const kept = words === undefined ? undefined : (await lookAtWords([text(words)], { chat: workstreamChat(place.key), ...(who?.id ? { work: [`person:${who.id}`] } : {}) })).texts[0]
    return tidy.answer(place, findingId, answer, kept, who)
  })
  server.handle(C.UNDO_TIDY, async (ctx, workspaceId: string | null, scope: TidyScope, changeId: string) => {
    if (typeof changeId !== 'string') throw new Error('Invalid change of a note')
    return tidy.undo(placeOf(workspaceId, scope), changeId, by(ctx.principal))
  })
  server.handle(C.SET_TIDY, async (ctx, workspaceId: string | null, scope: TidyScope, settings: TidyChoices) => tidy.set(placeOf(workspaceId, scope), choicesOf(settings), by(ctx.principal)))
  return service
}
