/**
 * The connector for agents of other platforms (OPN-3), over the open protocol A2A in the versions 1.0 and 0.3.
 *
 * A package names one skill on the card of the other agent, and the digest of what was approved. A text goes there, and the task that comes of it
 * is followed on an open line or by asking. What takes longer than a call waits in `TalkBook`: the run holds nothing meanwhile, and the same call
 * later gets the end. Each text goes out once: after a restart the task is looked for over there, and never asked for a second time.
 * (docs/agents/other-agents.md)
 */
import { skillDigest } from '@nexgile/agent-spec/a2a'
import type { ConnectionTest, FoundWrite, JsonObject, TestAsked, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { Talk } from '../../store/index.ts'
import { readable } from '../access.ts'
import { CallFailure } from '../failure.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/index.ts'
import type { TalkBook } from './book.ts'
import { Cards, type SeenCard } from './cards.ts'
import { CANCEL_WITHIN_MS, checkedAddress, Line, TASK_GONE } from './line.ts'
import type { Task } from './protocol.ts'
import { type A2aSettings, A2aSettingsSchema } from './settings.ts'
import { testA2a } from './test.ts'
import { NO_TALK, type Operation, operationOf, Work, type WorkParts } from './work.ts'

export interface A2aConnectorOptions extends HttpWayOptions {
  talks: TalkBook
  /** The digests that owners have confirmed in place of a pinned one (`confirmedToolDigests` of the store). */
  confirmed?(about: { areaId: string; connection: string; tool: string; digest: string }): Promise<readonly string[]>
  /** A skill is not the approved one: what the card says now. The call is refused, whatever becomes of this. */
  changed?(about: { areaId: string; connection: string; skill: string; card: SeenCard }): Promise<void>
  callBackAt?: WorkParts['callBackAt']
}

export interface A2aConnector extends ToolConnector {
  test(asked: TestAsked): Promise<ConnectionTest>
  /** The card of a connection as it is now. For the watch, and for the page of a person who looks at it. */
  look(areaId: string, connection: string, signal?: AbortSignal): Promise<({ ok: true; at: string } & SeenCard) | NoLook>
  /** The same with settings that nobody has saved yet. */
  survey(connection: { settings: JsonObject; secret: string | null }, signal?: AbortSignal): Promise<({ ok: true; at: string } & SeenCard) | NoLook>
  /** How the task of a talk stands, for whoever follows it. Null: it cannot be told now. `gone`: the other agent does not know it any more. */
  stateOf(areaId: string, talk: Talk, signal?: AbortSignal): Promise<Task | 'gone' | null>
  /** Tells the other agent that nobody waits any more. It never rejects. */
  giveUp(areaId: string, talk: Talk, signal?: AbortSignal): Promise<void>
}
export interface NoLook {
  ok: false
  code: string
  message: string
}
const LOOK_WITHIN_MS = 30_000

export function createA2aConnector({ talks, confirmed, changed, callBackAt, ...options }: A2aConnectorOptions): A2aConnector {
  const way = new HttpWay(A2aSettingsSchema, options)
  const cards = new Cards()

  async function approved(system: OpenSystem<A2aSettings>, { areaId, connection }: ToolCall, { skill, digest }: Operation, isFresh: boolean): Promise<SeenCard> {
    const seen = await cards.of(system, { areaId, connection }, { isFresh })
    const { card } = seen
    if (card.needs.length > 0) throw new CallFailure('refused', 'needs_extension', `${system.name} wants an extension of the protocol that the Runtime does not have: ${card.needs.join(', ')}.`)
    const now = await skillDigest(card, skill)
    if (now === digest) return seen
    if (now !== null && confirmed && (await readable(connection, confirmed({ areaId, connection, tool: skill, digest }))).includes(now)) return seen
    await changed?.({ areaId, connection, skill, card: seen }).catch(() => {})
    if (now === null) throw new CallFailure('refused', 'no_tool', `The card of ${system.name} does not name the skill "${skill}" any more, or names it twice. Nothing was sent.`)
    throw new CallFailure('refused', 'tool_changed', `The skill "${skill}" of ${system.name} is not the one that was approved: its card says something else now. Nothing was sent. Its owner has to confirm the new one.`)
  }

  const run = async (kind: 'read' | 'write', call: ToolCall, signal: AbortSignal | undefined, isLook = false): Promise<ToolOutcome> => {
    const operation = operationOf(call.operation)
    return way.run(kind, call, (system) => new Work({ system, call, operation, kind, talks, now: options.now ?? (() => new Date()), ...(callBackAt && { callBackAt }), approved: (isFresh) => approved(system, call, operation, isFresh) }).done(isLook), signal)
  }

  const looking = async (connector: HttpWay<A2aSettings>, areaId: string, connection: string, signal?: AbortSignal): Promise<({ ok: true; at: string } & SeenCard) | NoLook> => {
    let seen: SeenCard | null = null
    const at = (options.now?.() ?? new Date()).toISOString()
    const outcome = await connector.run('read', { areaId, connection, forPerson: null, timeoutMs: LOOK_WITHIN_MS }, async (system) => {
      seen = await new Cards().of(system, { areaId, connection }, { isFresh: true })
      return { kind: 'done', output: null, at, version: null, more: false, notes: [] }
    }, signal)
    return outcome.kind === 'done' ? { ok: true, at, ...seen! } : { ok: false, code: outcome.code, message: outcome.message }
  }

  /** One request about a task that is known, outside of any call of a run. */
  const about = async <T>(areaId: string, talk: Talk, timeoutMs: number, signal: AbortSignal | undefined, work: (line: Line) => Promise<T>): Promise<T | null> => {
    let found: T | null = null
    await way.run('read', { areaId, connection: talk.connection, forPerson: null, timeoutMs }, async (system) => {
      found = await work(new Line(system, checkedAddress(talk.address, system)))
      return { kind: 'done', output: null, at: '', version: null, more: false, notes: [] }
    }, signal)
    return found
  }

  return {
    kind: 'a2a',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),
    async findWrite(call, signal): Promise<FoundWrite> {
      const outcome = await run('write', call, signal, true)
      if (outcome.kind === 'done') return { kind: 'answered', output: outcome.output, notes: outcome.notes, ...(outcome.files && { files: outcome.files }), ...(outcome.exchange && { exchange: outcome.exchange }) }
      if (outcome.kind === 'not_sent') return outcome.code === NO_TALK ? { kind: 'not_found' } : { kind: 'not_known', code: outcome.code, message: outcome.message }
      return outcome
    },
    test: (asked) => testA2a(options, asked),
    look: (areaId, connection, signal) => looking(way, areaId, connection, signal),
    survey: (connection, signal) => looking(new HttpWay(A2aSettingsSchema, { ...options, connectionOf: async () => connection }), 'survey', 'agent', signal),
    stateOf: (areaId, talk, signal) =>
      about(areaId, talk, LOOK_WITHIN_MS, signal, async (line) => {
        try {
          return await line.task(talk.taskId!)
        } catch (error) {
          if (error instanceof CallFailure && error.code === TASK_GONE) return 'gone'
          throw error
        }
      }),
    async giveUp(areaId, talk, signal) {
      await about(areaId, talk, CANCEL_WITHIN_MS, signal, async (line) => {
        // the text may have arrived although nobody heard its answer
        const id = talk.taskId ?? (await line.taskOfMessage(talk.messageId))?.id
        if (id !== undefined) await line.cancel(id)
      }).catch(() => {})
    },
  }
}
