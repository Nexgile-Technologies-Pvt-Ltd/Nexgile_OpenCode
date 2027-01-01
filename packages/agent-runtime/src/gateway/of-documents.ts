/**
 * The way to the records that documents name when no run asks (USE-11, #2475, docs/agents/knowledge-facts.md): the background work that compares a base with a list, and a person who says
 * which one of several is meant. Nobody stands behind it but that person, so before each question:
 *
 * - no stop holds for the area or the connection, and the area has the questions over several sources,
 * - the package is in use, its map has the thing still, and nothing of it is held back,
 * - the package may use the connection, and the person may see rows of its object by their roles. They see only their rows.
 */
import type { AskedOperation, AskedPart } from '../connectors/sql/operation.ts'
import { type AroundRecord, mapOf, RecordDoor, type RecordSource, spaceOf } from '../document-records/index.ts'
import type { ToolCall } from '../contracts/index.ts'
import { dayOf } from '../ledger/index.ts'
import { askableFor } from './asked.ts'
import type { GatewayParts } from './parts.ts'
import type { Entry, PreparedRelease } from './release.ts'
import type { Systems } from './systems.ts'

/** What goes to a source, for whoever puts such a question together. */
export type { AskedOperation, AskedPart }

export interface DocumentsWay {
  areaId: string
  /** The one that is in use in the area now. */
  package: { name: string; digest: string }
  thing: string
  /** In another part of the thing than the one that leads, or in a list whose rows name it (USE-7). */
  at?: AroundRecord
  /** With whose rights the source is asked. */
  person: string
  timeZone: string
}
/** `off`: the area has switched it off. `no_thing`: the map has it no more, or no document can name it. `no_rights`: this person sees no row of it. */
export type NoWay = 'off' | 'stopped' | 'no_person' | 'no_thing' | 'no_rights' | 'no_access' | 'no_connection' | 'not_connected'
export interface OpenWay {
  source: RecordSource
  space: string
  door: RecordDoor
}
/** Nobody's run reads a list as long as this one. */
const READ_WITHIN_MS = 120_000

type Parts = Pick<GatewayParts, 'stops' | 'facts' | 'connectors' | 'clock' | 'personAccess' | 'mayAskAcross' | 'whyNotApp'>

export async function wayToRecords(parts: Parts, systems: Systems, release: PreparedRelease | null, off: (entries: readonly Entry[], day: string) => Promise<Set<string>>, { areaId, package: { name: packageName }, thing, at, person: personId, timeZone }: DocumentsWay): Promise<OpenWay | { why: NoWay }> {
  const { stops, facts, connectors, clock } = parts
  if (!parts.mayAskAcross?.(areaId)) return { why: 'off' }
  const found = release?.thingToName(thing, at) ?? null
  if (found === null) return { why: 'no_thing' }
  const { source, entries, connection: { app, access, kind } } = found
  // no agent asks: the package as a whole may use it
  const { others } = await facts.accounts(areaId, packageName, { kind: 'agent', id: '' }, null)
  const account = others.get(source.connection)
  if (account === undefined || (app !== undefined && (parts.whyNotApp?.(packageName, app) ?? null) !== null)) return { why: 'no_access' }
  const today = (zone: string | null): string => dayOf(clock.now(), zone ?? timeZone)
  /** Everything that can change while a long list comes, looked at before each question. */
  const now = async (): Promise<{ why: NoWay } | { askable: ReturnType<typeof askableFor>; email: string | null }> => {
    const person = await facts.person(areaId, personId)
    if (!person?.isHere) return { why: 'no_person' }
    const isOff = await off(entries, today(null))
    const isHeld = isOff.has(`thing/${thing}`) || (at !== undefined && 'link' in at && isOff.has(`link/${at.link}`))
    const askable = isHeld ? null : askableFor(mapOf(source), isOff, person.roles, today(null))
    if (!askable?.tables.some(({ seen }) => seen)) return { why: 'no_rights' }
    // who sees nothing of it does not hear that it is stopped
    if (await stops.covering({ areaId, connection: account })) return { why: 'stopped' }
    if (access === 'person' && (await parts.personAccess?.look(areaId, account, personId)) !== 'ready') return { why: 'not_connected' }
    return { askable, email: person.email }
  }
  const first = await now()
  if ('why' in first) return first
  const door = new RecordDoor({
    asker: { id: personId, email: first.email }, today,
    askableOf: async () => { const next = await now(); return 'why' in next ? null : next.askable },
    async ask(_, operation, rowsInto, signal) {
      const connector = await connectors.of(areaId, account)
      if (!connector || connector.kind !== kind) return { kind: 'not_sent', code: 'no_connection', message: '' }
      const call: ToolCall = { areaId, connection: account, operation: operation as unknown as ToolCall['operation'], input: {}, outputSchema: null, forPerson: access === 'person' ? personId : null, attemptId: null, key: null, expectVersion: null, rowsInto, timeoutMs: READ_WITHIN_MS }
      const outcome = await systems.ofCheck('read', connector, call, signal)
      return outcome.kind === 'done' ? { kind: 'done' } : { kind: outcome.kind, code: outcome.code, message: outcome.message }
    },
  })
  return { source, space: spaceOf(source, account), door }
}
