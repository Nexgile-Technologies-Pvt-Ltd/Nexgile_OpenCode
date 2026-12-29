/**
 * The checks of reads and actions (ONT-5, docs/agents/map-checks.md): does the system answer a call in the shape that the entry describes?
 *
 * They read from a system with the code of the gateway, so an agent would get the same answer. **They never call an action.** Only the gateway
 * does that, with its ledger, its limits and the approvals of people. What can be seen without a call is looked at: can one be made of the
 * entry, and does its check say "done" although nobody has done anything?
 */
import type { MapEntry, BusinessMap, CheckResult } from '@nexgile/agent-ontology/entry'
import { entryDigest, keyOf } from '@nexgile/agent-ontology/entry'
import { failed, namesIn, notRun, passed, recordsIn, whatIsWrong, withoutPapers, type AnsweredRecords, type Checked, type Looks, type Values } from '@nexgile/agent-ontology/checks'
import { checkPlace, placesOfAction, placesOfRead, type Place } from '@nexgile/agent-spec/places'
import { ActionSchema, checkData, ReadSchema, type Action, type AgentPackage, type ConnectionKind, type ObjectData, type Read } from '@nexgile/agent-spec/schema'
import { systemClock } from '../clock/index.ts'
import type { ContentChecks, JsonObject, ToolConnector, ToolOutcome } from '../contracts/index.ts'
import { PreparedRelease, type PreparedAction, type PreparedRead } from '../gateway/release.ts'
import { Systems, type Asking } from '../gateway/systems.ts'

/** So many inputs are tried for a read, given or found. */
export const INPUTS = 20
/** The longest time for one entry. */
const ENTRY_MS = 60_000
/** After so many entries of one system in a row without an answer, nobody asks it for the rest. */
const GIVE_UP_AFTER = 3

export interface CallOptions {
  map: BusinessMap
  /** What connections.yaml says, by name. */
  connections: Readonly<Record<string, { kind: ConnectionKind; access: 'person' | 'itself' }>>
  /** The connections that can be called, by name. Entries of the others are not looked at. */
  systems: ReadonlyMap<string, ToolConnector>
  /** Inputs that a person wrote, by the key of the entry (`read/get-invoice`). */
  inputs?: ReadonlyMap<string, readonly JsonObject[]>
  /** Only these entries get a result. Other reads are still called, because their answers give inputs. */
  only?: (entry: MapEntry) => boolean
  report?: (done: number, all: number) => void
  signal?: AbortSignal
}

export interface Called {
  looks: Looks
  /** The records in the answers, by the id of their object. For `checkMap`. */
  records: Map<string, AnsweredRecords[]>
}

type Known = { kind: 'read'; entry: MapEntry; read: Read } | { kind: 'action'; entry: MapEntry; action: Action }

export async function checkCalls(options: CallOptions): Promise<Called> {
  const { map, connections, systems, inputs = new Map<string, JsonObject[]>(), signal = new AbortController().signal } = options
  const isWanted = options.only ?? (() => true)
  const looks: Looks = new Map()
  const records = new Map<string, AnsweredRecords[]>()
  const keys = new Map(map.entries.flatMap(({ kind, content }) => (kind === 'object' ? [[content.id, namesIn(content.key)] as const] : [])))
  const known: Known[] = []
  const note = async (entry: MapEntry, results: Checked[]) => { if (isWanted(entry)) looks.set(keyOf(entry), { digest: await entryDigest(entry), results }) }

  for (const entry of map.entries) {
    if ((entry.kind !== 'read' && entry.kind !== 'action') || !systems.has(String(entry.content.connection))) continue
    const read = entry.kind === 'read' ? ReadSchema.safeParse(withoutPapers(entry.content)) : ActionSchema.safeParse(withoutPapers(entry.content))
    if (!read.success) await note(entry, [failed(entry.kind, [], whatIsWrong(read.error.issues))])
    else known.push(entry.kind === 'read' ? { kind: 'read', entry, read: read.data as Read } : { kind: 'action', entry, action: read.data as Action })
    // also without an answer: then nobody knows whether the object is right
    if (entry.kind === 'read' && typeof entry.content.object === 'string') records.set(entry.content.object, [])
  }
  const pkg = packageOf(map, known, connections)
  const release = new PreparedRelease(pkg)
  const asked = new Systems({
    clock: systemClock,
    connectors: { of: async (_area, name) => systems.get(name) ?? null },
    content: SHOWN_TO_NOBODY,
    facts: { isForTests: async () => true },
    log: { warn: () => {} },
  })
  const asking: Asking = { scope: { areaId: '', runId: 'check', caseId: 'check', releaseDigest: '' }, requestKey: 'check', accounts: new Map([...systems.keys()].map((name) => [name, name])), onlyForTests: false, signal, note: async () => {}, sends: async () => {}, tellsPlace: async () => {} }

  const silent = new Map<string, number>()
  const all = known.filter(({ entry }) => isWanted(entry)).length
  let done = 0
  /** Runs the work about one entry, unless its system has not answered for a while. The work calls `gone` when no answer came. */
  const about = async (one: Known, work: (gone: () => void) => Promise<Checked[]>): Promise<void> => {
    if (signal.aborted) return
    options.report?.(done, all)
    const name = String(one.entry.content.connection)
    const before = silent.get(name) ?? 0
    const isGone = before >= GIVE_UP_AFTER
    if (!isGone) silent.set(name, 0)
    const results = isGone ? [notRun(one.kind === 'read' ? 'answer' : 'call', `The system behind "${name}" did not answer ${GIVE_UP_AFTER} times in a row, so nobody asked again.`)] : await work(() => silent.set(name, before + 1))
    await note(one.entry, [...(isGone || results[0]?.name === one.kind ? [] : [passed(one.kind)]), ...results])
    if (isWanted(one.entry)) done++
  }

  // ── Reads: first those that need nothing or have an input, because their answers give inputs for the others ──
  const reads = known.filter((one) => one.kind === 'read')
  const waiting = new Set(reads)
  const ask = async (one: Extract<Known, { kind: 'read' }>, tries: readonly JsonObject[], from: string | null) => {
    waiting.delete(one)
    await about(one, async (gone) => {
      const problem = wrongIn(placesOfRead(one.read))
      if (problem) return [failed('read', [], problem)]
      if (isOfPeople(one.read, connections)) return [notRun('answer', PEOPLE)]
      return [await checkRead(asked, asking, release.tool({ kind: 'read', id: one.read.id }) as PreparedRead, tries.slice(0, INPUTS), from, gone, (answer) => {
        const { object } = one.read
        const found = object === undefined ? null : recordsIn(one.read.output, keys.get(object) ?? [])
        if (found) records.set(object!, [...(records.get(object!) ?? []), { read: one.read.id, fields: found.fields, records: found.of(answer) }])
      })]
    })
  }
  for (const one of reads) {
    const given = inputs.get(keyOf(one.entry))
    if (given?.length) await ask(one, given, null)
    else if ((one.read.input.required ?? []).length === 0) await ask(one, [{}], null)
  }
  for (let isNew = true; isNew;) {
    isNew = false
    for (const one of [...waiting]) {
      const found = inputsFrom(one.read, records, keys)
      if (!found) continue
      isNew = true
      await ask(one, found.inputs, found.object)
    }
  }
  for (const one of [...waiting]) await about(one, async () => [notRun('answer', `Nobody gave an input for it. It needs ${(one.read.input.required ?? []).map((name) => `"${name}"`).join(', ')}.`)])

  // ── Actions ──
  for (const one of known) {
    if (one.kind !== 'action' || !isWanted(one.entry)) continue
    await about(one, async () => {
      const { action } = one
      const elsewhere = map.entries.find(({ kind, content }) => kind === 'read' && content.id === action.check.read && typeof content.connection === 'string' && !systems.has(content.connection))
      if (elsewhere) return [notRun('check', `It reads from "${String(elsewhere.content.connection)}", and that connection was not given.`), notRun('call', BY_THE_GATEWAY)]
      const look = pkg.reads[action.check.read]
      if (!look) return [failed('action', [], `"check.read": There is no read "${action.check.read}" that can be used.`)]
      const problem = wrongIn(placesOfAction(action, pkg))
      if (problem) return [failed('action', [], problem)]
      if (isOfPeople(look, connections)) return [notRun('check', PEOPLE), notRun('call', BY_THE_GATEWAY)]
      const [input] = inputs.get(keyOf(one.entry)) ?? []
      return [input ? await checkAction(asked, asking, release.tool({ kind: 'action', id: action.id }) as PreparedAction, input) : notRun('check', 'Nobody gave an input for it.'), notRun('call', BY_THE_GATEWAY)]
    })
  }
  options.report?.(done, all)
  return { looks, records }
}

/** No model and no record gets an answer from here: it is looked at, and forgotten. */
const SHOWN_TO_NOBODY: ContentChecks = {
  check: async ({ value }) => ({ verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] }),
  reveal: async ({ value }) => ({ value: value as never, revealed: [], unknown: [] }),
  knownIn: () => Promise.resolve([]),
}

const BY_THE_GATEWAY = 'It changes something, and only the gateway of a Runtime does that. Nobody has called it here.'
const PEOPLE = 'This connection is used with the access of a person, and nobody is signed in here.'

const isOfPeople = ({ connection }: Pick<Read, 'connection'>, connections: CallOptions['connections']): boolean => connections[connection]?.access === 'person'
const wrongIn = (places: readonly Place[]): string | null => { const errors = places.flatMap((place) => checkPlace(place).errors); return errors.length > 0 ? whatIsWrong(errors) : null }

/** What the gateway needs of a package. Everything that can be read is in it, as if it were approved. */
function packageOf(map: BusinessMap, known: readonly Known[], connections: CallOptions['connections']): AgentPackage {
  const objects = Object.fromEntries(map.entries.flatMap(({ kind, content }) => (kind === 'object' ? [[content.id, { ...content, state: 'draft' }]] : [])))
  const named = <T extends { object?: string }>(file: T): T => { const { object, ...rest } = file; return object === undefined || Object.hasOwn(objects, object) ? file : (rest as T) }
  return {
    manifest: { name: 'check' }, agents: {}, workflows: {}, rules: {}, objects, connections: { connections },
    reads: Object.fromEntries(known.flatMap((one) => (one.kind === 'read' ? [[one.read.id, named(one.read)]] : []))),
    actions: Object.fromEntries(known.flatMap((one) => (one.kind === 'action' ? [[one.action.id, one.action]] : []))),
  } as unknown as AgentPackage
}

// ── What a system said ──────────────────────────────────────────────────────

/** The system has answered, and what it says is about the connection: it speaks neither for the entry nor against it. */
const ABOUT_THE_CONNECTION = new Set(['too_many_calls', 'day_used_up', 'sign_in_needed', 'no_login', 'no_server', 'session_over', 'other_version', 'too_many_rights', 'redirected'])
/** The input fits what the entry says, and no call can be made of it, or none whose answer fits. */
const ABOUT_THE_ENTRY = new Set(['wrong_shape', 'bad_answer', 'bad_input', 'bad_operation'])

/** Only words of ours: what the system says about a refusal can name a person, and this text goes into a file that many can read. */
function whyNot({ kind, code, message }: Exclude<ToolOutcome, { kind: 'done' }>, gone: () => void): { outcome: CheckResult['outcome']; text: string } {
  if (ABOUT_THE_ENTRY.has(code)) return { outcome: 'failed', text: message }
  if (kind === 'refused' && !ABOUT_THE_CONNECTION.has(code)) return { outcome: 'failed', text: `The system refuses the call (${code}). "try-read" shows its words.` }
  gone()
  return { outcome: 'not_run', text: kind === 'refused' ? `The connection cannot be used (${code}). "try-read" shows why.` : `No answer came (${code}).` }
}

async function checkRead(systems: Systems, asking: Asking, tool: PreparedRead, tries: readonly JsonObject[], from: string | null, gone: () => void, take: (answer: JsonObject | null) => void): Promise<Checked> {
  let empty = 0
  const which = (index: number) => (tries.length > 1 ? `Input ${index + 1}: ` : '')
  const until = Date.now() + ENTRY_MS
  let looked = 0
  for (const [index, input] of tries.entries()) {
    if (asking.signal.aborted || Date.now() > until) break
    const [wrong] = checkData(tool.input, input)
    if (wrong) return notRun('answer', `${which(index)}${whatIsWrong([wrong])} The input does not fit.`)
    const seen = await systems.read(asking, tool, input, null)
    looked++
    if (seen.kind !== 'done') {
      const { outcome, text } = whyNot(seen, gone)
      return outcome === 'failed' ? failed('answer', [], which(index) + text) : notRun('answer', which(index) + text)
    }
    if (holdsNothing(seen.output)) empty++
    else take(seen.output as JsonObject | null)
  }
  if (looked === empty) return notRun('answer', 'The answer was empty, so nobody knows whether its shape is right.')
  return passed('answer', [], from === null ? undefined : `Called ${looked === 1 ? 'once' : `${looked} times`}, for what other reads say about "${from}".`)
}
/** An empty list, or an object with nothing in it but empty lists. */
const holdsNothing = (answer: unknown): boolean => answer === null || (Array.isArray(answer) ? answer.length === 0 : typeof answer === 'object' && Object.values(answer!).every((value) => Array.isArray(value) && value.length === 0))

/** Looks with the check of the action, for something that nobody has done yet. */
async function checkAction(systems: Systems, asking: Asking, tool: PreparedAction, input: JsonObject): Promise<Checked> {
  const [wrong] = checkData(tool.input, input)
  if (wrong) return notRun('check', `${whatIsWrong([wrong])} The input does not fit.`)
  const seen = await systems.look(asking, tool, input, null, { id: 'check', caseId: 'check', startedAt: new Date().toISOString(), timeZone: 'UTC' })
  // a check that is true before anything was done would call every lost answer a success
  if (seen.saw === 'happened') return failed('check', [], 'It says that the action has happened, and nobody has called it. Either somebody has done this before, or the check is always true.')
  if (seen.saw === 'not_happened') return passed('check')
  if (seen.saw === 'unclear' && seen.code === 'not_found') return notRun('check', 'There is nothing yet that it could look at.')
  if (seen.saw === 'unclear' && seen.code === 'check_failed') return notRun('check', 'Its expression cannot be decided for what is there now.')
  return notRun('check', `The read "${tool.check.read.id}" gives no clear answer${seen.saw === 'unclear' ? ` (${seen.code})` : ''}.`)
}

// ── Inputs out of answers ───────────────────────────────────────────────────

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/** `invoiceId` is the `id` of an invoice. Null when something that the read needs is in no answer so far. Nothing is guessed for an action. */
export function inputsFrom({ input, object }: { input: ObjectData; object?: string | undefined }, records: ReadonlyMap<string, readonly AnsweredRecords[]>, keys: ReadonlyMap<string, readonly string[]>): { inputs: JsonObject[]; object: string } | null {
  const needed = input.required ?? []
  // its own object first: "id" alone can only be that one
  for (const id of [...(object === undefined ? [] : [object]), ...[...records.keys()].filter((one) => one !== object)]) {
    const [key] = keys.get(id) ?? []
    if (key === undefined || keys.get(id)!.length !== 1) continue
    const names = new Set([plain(id + key), plain(id), ...(id === object ? [plain(key)] : [])])
    const [name] = needed
    if (name === undefined || !names.has(plain(name))) continue
    const values = new Set((records.get(id) ?? []).flatMap(({ records: some }) => some.map((record: Values) => record[key])).filter((value) => value !== undefined && value !== null))
    // a read that needs more than this one gets none
    const inputs = [...values].map((value) => ({ [name]: value! })).filter((one) => checkData(input, one).length === 0)
    if (inputs.length > 0) return { inputs: inputs.slice(0, INPUTS), object: id }
  }
  return null
}
