/**
 * Somebody else has answered the customer already (#2215). An answer waits a day for a yes, or a mailbox was away over the weekend, and meanwhile a
 * colleague has written by hand. Then the customer would get two answers, and perhaps two that say something else.
 *
 * So right before an answer goes out its system is asked who has written there since the work began. What this piece of work has written itself does not
 * count, and neither does what whoever decides here has read or a person has seen. For the rest the run looks at the conversation again and decides
 * again, as with every other data that has changed. Where nobody can look, a person decides. (docs/agents/observations.md)
 */
import type { AnsweredMeanwhile, AnsweredSince, Json, JsonObject, RunScope, SentBefore, Time } from '../contracts/index.ts'
import type { Asking, NotSeen, Systems } from './systems.ts'
import type { GatewayParts } from './parts.ts'
import type { Holder, PreparedAction, PreparedRead, PreparedRelease } from './release.ts'

/** The clock of a system is not ours. Within this time nobody can tell what was first. */
const CLOCKS_MS = 60_000

export interface Meanwhile {
  /** With signs in place of what the area hides, the newest first. */
  answers: AnsweredMeanwhile[]
  /** What was read of this conversation before that. */
  receipts: string[]
  /** With these reads the conversation can be looked at again. */
  reads: string[]
  /** As people call the system. */
  system: string
}

export interface AskedMeanwhile {
  scope: RunScope
  release: PreparedRelease
  asking: Asking
  tool: PreparedAction
  /** With the true values. */
  input: JsonObject
  forPerson: string | null
  observationIds: readonly string[]
  /** Somebody talks with an agent here, and it can rest on what it has read in an answer before. */
  isTalk: boolean
  /** What the one who asks may use. */
  holder: Pick<Holder, 'tools'> | null
  /** The answer of these reads stands fixed, because somebody tries a draft with it. */
  pinned?: Readonly<Record<string, unknown>> | undefined
  /** What a person has seen already before they said yes, or what stands on their page. */
  known: readonly AnsweredMeanwhile[]
}

type Parts = Pick<GatewayParts, 'facts' | 'ledger' | 'observations'>
type Kept = { observationId: string; input: JsonObject; output: Json; at: Time; tool: PreparedRead }

export class AnsweredByOthers {
  constructor(private readonly parts: Parts, private readonly systems: Pick<Systems, 'answered'>) {}

  /** Only for an action that answers a customer (`Systems.answers`). Null: nobody has. `NotSeen`: nobody could look, and why. */
  async look(asked: AskedMeanwhile): Promise<Meanwhile | NotSeen | null> {
    const { scope, release, asking, tool, input, forPerson, isTalk } = asked
    const began = (await this.parts.facts.beginningOf(scope.areaId, scope.runId))?.since ?? null
    if (began === null) return null
    let reads: Kept[] | null = null
    const kept = async () => (reads ??= await this.reads(asked))
    // what an answer before this one has read is older than the message that asks for this
    const since = isTalk ? (await kept()).reduce((first, { at }) => (at < first ? at : first), began) : began
    const ours = async (): Promise<SentBefore[]> =>
      (await this.parts.ledger.writtenSince(scope, release.actionsOf(tool.connection.name), new Date(Date.parse(since) - CLOCKS_MS))).map(({ attemptId, actionId, sentKey, claimedAt, input: wrote, output }) => {
        // each action has names of its own for the fields, so the connector needs the operation to read what it has sent
        const { operation } = release.tool({ kind: 'action', id: actionId })!
        return { attemptId, key: sentKey, at: claimedAt, operation, input: wrote, output }
      })
    const seen = await this.systems.answered(asking, tool, input, forPerson, { since, ours })
    if (seen === null || seen.kind !== 'done') return seen
    const there = seen.output
    if (there.answers.length === 0) return null
    // what stands in the mailbox of a person is theirs: everybody else hears that there is something, and when
    const isTheirs = forPerson !== null

    const names = [there.conversation, seen.shown.conversation]
    const showing = (await kept()).filter((one) => this.shows(one.tool, tool, there) && holdsOne(one.input, names))
    const unread = there.answers.flatMap((answer, index) => {
      const shown = seen.shown.answers[index]!
      const isRead = showing.some(({ at, output }) => Date.parse(at) >= Date.parse(answer.at) + CLOCKS_MS || holdsOne(output, [answer.message, shown.message]))
      return isRead || asked.known.some(({ message }) => message === shown.message) ? [] : [{ answer, shown }]
    })
    if (unread.length === 0) return null
    const again = [...(asked.holder?.tools ?? [])].flatMap((name) => {
      const read = name.startsWith('read:') ? release.tool({ kind: 'read', id: name.slice('read:'.length) }) : null
      return read?.kind === 'read' && !isFixed(asked, read) && this.shows(read, tool, there) ? [read.id] : []
    })
    const reading = showing.filter(({ tool: read }) => !isFixed(asked, read))
    const receipts = reading.map(({ observationId }) => observationId)
    // whoever can read it again has to. Everybody else has known what was there when this work wrote there last: a person has seen it, or it was so
    const isOpen = receipts.length > 0 || again.length > 0
    const left = isOpen || there.oursAt === undefined ? unread : unread.filter(({ answer }) => Date.parse(answer.at) > Date.parse(there.oursAt!))
    return left.length === 0 ? null : { answers: left.map(({ shown }) => (isTheirs ? { ...shown, by: null, text: '' } : shown)), receipts, reads: [...new Set([...reading.map(({ tool: read }) => read.id), ...again])], system: tool.connection.name }
  }

  /** What this rests on, as far as it came over the same connection and is still kept. */
  private async reads({ scope, release, tool, observationIds }: AskedMeanwhile): Promise<Kept[]> {
    if (observationIds.length === 0) return []
    const answers = await this.parts.observations.answers(scope, observationIds)
    return answers.flatMap((one, index) => {
      const read = one && one.tool.kind !== 'code' ? release.tool(one.tool) : null
      return one && read?.kind === 'read' && read.connection.name === tool.connection.name ? [{ observationId: observationIds[index]!, input: one.input, output: one.output, at: one.at, tool: read }] : []
    })
  }

  private shows(read: PreparedRead, { connection }: PreparedAction, { shownBy }: AnsweredSince): boolean {
    return read.connection.name === connection.name && shownBy.includes(String(read.operation.action))
  }
}

const isFixed = ({ pinned }: AskedMeanwhile, { id }: PreparedRead): boolean => pinned !== undefined && Object.hasOwn(pinned, id)

/** Whether one of these numbers stands somewhere in it, as a value of its own. */
function holdsOne(value: Json, numbers: readonly string[]): boolean {
  if (typeof value === 'string' || typeof value === 'number') return numbers.includes(String(value))
  if (value === null || typeof value !== 'object') return false
  return Object.values(value).some((one) => holdsOne(one as Json, numbers))
}
