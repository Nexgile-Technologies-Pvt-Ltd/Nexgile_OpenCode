/**
 * The watch over the tools of MCP servers (GTW-6).
 *
 * A package pins each tool by a digest. A server can change its tools tomorrow, so the watch looks at them when the program starts and once
 * an hour, and the connector tells it when a call meets another tool. An entry whose tool has changed is `outdated` at once: the gateway
 * refuses it in all runs, until the server gives the approved tool again or the owner of the entry confirms the new one.
 *
 * A server that cannot be asked is no change: the last state stays, and after three looks an operator is told.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { namesOf, whoOf } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addTrouble, type AreaTx, claimToolLook, confirmToolChange, endToolChange, endToolLook, getPersonInArea, listAccounts, listConfirmedTools, listEntryStates, namesOfAccount, listOpenToolChanges, putToolChange, putToolVersion, setEntryState, type Store,
  type ToolChangeKind, touchEntries,
} from '../store/index.ts'

/** One item of a server's list. `ReadTool` of `@nexgile/agent-spec/mcp` fits. */
export interface SeenTool {
  definition: { name: string; title: string | null; description: string | null; inputSchema: unknown; outputSchema: unknown; hints: unknown }
  digest: string | null
  problem: string | null
}
export type ToolLook = { ok: true; tools: SeenTool[] } | { ok: false; code: string; message: string }

export interface ToolWatchDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  /** The packages that runs of an area use now: the active ones first, then those of runs that are still open. */
  packagesOf(areaId: string): Promise<AgentPackage[]>
  /** All tools of a server as they are now: `McpConnector.look`. */
  look(areaId: string, connection: string, signal?: AbortSignal): Promise<ToolLook>
  /** Never gets a text of a server. */
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

/** An entry of a package that calls a tool. */
export interface ToolUse {
  package: string
  /** `read/<id>` or `action/<id>`. */
  entry: string
  owner: string
  connection: string
  tool: string
  digest: string
  /** Of the content of the entry that was approved; empty for one that nobody has approved. */
  entryDigest: string
  /** The server is used with the accounts of people. Nobody signs in to it by themselves, so only a call can see its tools. */
  needsPerson: boolean
}

export type ConfirmAnswer = 'confirmed' | 'not_there' | 'changed_again' | 'not_owner'

export const LOOK_EVERY_MS = 60 * 60_000
/** Several programs start at the same time, and one look is enough for all of them. */
const LOOK_AGAIN_MS = 60_000
/** Looks in a row without a list, until an operator is told. Later once a day. */
const TELL_AFTER = 3
const TELL_AGAIN_AFTER = 24
/** Who changed the state of an entry. Only such a state is taken back by the watch. */
const WATCH = 'watch:tools'

export function toolUsesOf(pkg: AgentPackage): ToolUse[] {
  const uses: ToolUse[] = []
  for (const [kind, entries] of [['read', pkg.reads], ['action', pkg.actions]] as const) {
    for (const [id, { call, connection, owner, approved }] of Object.entries(entries)) {
      const server = pkg.connections?.connections[connection]
      if ('tool' in call && server?.kind === 'mcp') uses.push({ package: pkg.manifest.name, entry: `${kind}/${id}`, owner: whoOf(owner), connection, tool: call.tool, digest: call.digest, entryDigest: approved?.digest ?? '', needsPerson: server.access === 'person' })
    }
  }
  return uses
}

type Finding = { kind: 'same' } | { kind: ToolChangeKind; digest: string | null }

/** Lets an entry be used again that the watch itself has stopped. */
async function useAgain(tx: AreaTx, packageName: string, entry: string, at: Date): Promise<void> {
  const [state] = await listEntryStates(tx, packageName, [entry])
  if (state?.state === 'outdated' && state.changedBy === WATCH) await setEntryState(tx, { package: packageName, entry, digest: state.digest, state: 'approved', by: WATCH, at, endsAt: state.endsAt })
}

/**
 * The owner of an entry takes the new tool. `digest` is of the text that they read: when the server has changed the tool again, nothing is
 * confirmed. Who the person is and which roles they have is read here, so a role that was taken this minute counts no more.
 */
export async function confirmTool({ store, clock }: Pick<ToolWatchDeps, 'store' | 'clock'>, areaId: string, about: { package: string; entry: string; digest: string; personId: string }): Promise<ConfirmAnswer> {
  return store.inArea(areaId, async (tx) => {
    const [open] = await listOpenToolChanges(tx, { package: about.package, entry: about.entry })
    if (!open) return 'not_there'
    const person = await getPersonInArea(tx, about.personId)
    if (!person?.active || !namesOf(person).includes(open.owner)) return 'not_owner'
    const at = clock.now()
    if (!(await confirmToolChange(tx, { package: about.package, entry: about.entry, seenDigest: about.digest, by: person.id, at }))) return 'changed_again'
    await useAgain(tx, about.package, about.entry, at)
    const { connection, tool, approvedDigest: before } = open
    await addAreaEvent(tx, clock, { type: 'tool.confirmed', v: 1, actor: { kind: 'person', id: person.id }, details: { package: about.package, entry: about.entry, connection, tool, before, after: about.digest } })
    return 'confirmed'
  }, 'tools.confirm')
}

/** What has become of a tool. `accepted` are the pinned digest and those that the owner has confirmed. */
function findingOf(tool: string, accepted: ReadonlySet<string>, seen: readonly SeenTool[]): Finding {
  const found = seen.filter(({ definition }) => definition.name === tool)
  const [first] = found
  if (!first) return { kind: 'gone', digest: null }
  if (found.some(({ digest }) => digest !== first.digest)) return { kind: 'twice', digest: null }
  if (first.digest === null || first.problem !== null) return { kind: 'unusable', digest: null }
  return accepted.has(first.digest) ? { kind: 'same' } : { kind: 'changed', digest: first.digest }
}

const REASONS: Record<ToolChangeKind, (tool: string, connection: string) => string> = {
  changed: (tool, connection) => `The server "${connection}" has changed the tool "${tool}". The owner has to confirm the new one.`,
  gone: (tool, connection) => `The server "${connection}" does not offer the tool "${tool}" any more.`,
  twice: (tool, connection) => `The server "${connection}" offers two different tools with the name "${tool}".`,
  unusable: (tool, connection) => `The server "${connection}" has changed the tool "${tool}", and the new one cannot be used here.`,
}

export class ToolWatch {
  constructor(private readonly deps: ToolWatchDeps) {}

  /**
   * Looks at the tools of every connection that the packages of the area use, with the accounts of their agents. A connection that another program has looked at in this hour,
   * or in the last minute with `isStart`, is left out. A failure of one connection does not hold up the others.
   */
  async round(areaId: string, { isStart = false, signal }: { isStart?: boolean; signal?: AbortSignal } = {}): Promise<{ looked: number; changed: number; failed: number }> {
    const { store, clock, log } = this.deps
    const uses = (await this.deps.packagesOf(areaId)).flatMap(toolUsesOf).filter(({ needsPerson }) => !needsPerson)
    const result = { looked: 0, changed: 0, failed: 0 }
    for (const connection of new Set(uses.map((use) => use.connection))) {
      if (signal?.aborted) break
      const at = clock.now()
      // a little less than an hour, so that a round that begins a moment earlier than the last one is not left out
      const notSince = new Date(at.getTime() - (isStart ? LOOK_AGAIN_MS : LOOK_EVERY_MS - LOOK_AGAIN_MS))
      if (!(await store.inArea(areaId, (tx) => claimToolLook(tx, connection, at, notSince), 'tools.claim'))) continue
      result.looked++
      const seen = await this.lookWithAll(areaId, uses.filter((use) => use.connection === connection), signal)
      if (signal?.aborted) break
      if (seen.ok) result.changed += await this.note(areaId, uses.filter((use) => use.connection === connection), seen.tools, true)
      else {
        result.failed++
        const failures = await store.inArea(areaId, async (tx) => {
          const count = await endToolLook(tx, connection, { ok: false, at: clock.now() })
          if (count === TELL_AFTER || (count > TELL_AFTER && (count - TELL_AFTER) % TELL_AGAIN_AFTER === 0)) {
            await addTrouble(tx, { code: 'tools.no_look', about: { connection }, message: `The tools of the server "${connection}" could not be looked at ${count} times in a row, so nobody notices when one of them changes. The last reason: ${seen.message}`, at: clock.now() })
          }
          return count
        }, 'tools.no_look')
        log.warn('tools_not_looked_at', { area: areaId, connection, code: seen.code, times: failures })
      }
    }
    return result
  }

  /**
   * All tools that the server shows to the accounts with which these uses call it. An account with fewer rights may see fewer of them, so a
   * tool is there when one account sees it. When one account cannot look, that is no look: its tools may be the changed ones.
   */
  private async lookWithAll(areaId: string, uses: readonly ToolUse[], signal: AbortSignal | undefined): Promise<ToolLook> {
    const { connection } = uses[0]!
    const accounts = await this.deps.store.inArea(areaId, async (tx) => {
      const known = await Promise.all([...new Set(uses.map((use) => use.package))].map((name) => listAccounts(tx, name)))
      return new Set(known.flat().filter((one) => one.connection === connection).map(({ account }) => account))
    }, 'tools.accounts')
    const tools: SeenTool[] = []
    for (const account of accounts.size > 0 ? accounts : [connection]) {
      const seen = await this.deps.look(areaId, account, signal).catch((error: unknown): ToolLook => ({ ok: false, code: 'failed', message: error instanceof Error ? error.name : 'unknown error' }))
      if (!seen.ok) return seen
      const isNew = (tool: SeenTool) => !tools.some((one) => one.definition.name === tool.definition.name && one.digest === tool.digest)
      // a server that shows one tool twice to the same account stays such a server
      tools.push(...(tools.length === 0 ? seen.tools : seen.tools.filter(isNew)))
    }
    return { ok: true, tools }
  }

  /**
   * A call has met another tool than the pinned one: what the connector saw is noted at once, and not up to an hour later. The connection is
   * the one of the area that was called. The package may know it by another name.
   */
  async sawAtCall(areaId: string, connection: string, tool: string, seen: readonly SeenTool[]): Promise<void> {
    const names = new Set([connection, ...(await this.deps.store.inArea(areaId, (tx) => namesOfAccount(tx, connection), 'tools.names'))])
    const uses = (await this.deps.packagesOf(areaId)).flatMap(toolUsesOf).filter((use) => names.has(use.connection) && use.tool === tool)
    for (const same of Map.groupBy(uses, (use) => use.connection).values()) await this.note(areaId, same, seen, false)
  }

  /** Brings what was seen together with the entries that use it. The answer is how many of them have changed since the last time. */
  private async note(areaId: string, uses: readonly ToolUse[], seen: readonly SeenTool[], isWhole: boolean): Promise<number> {
    const { store, clock, log } = this.deps
    const connection = uses[0]!.connection
    const changed = await store.inArea(areaId, async (tx) => {
      const at = clock.now()
      // holds the row of this connection, so two programs that saw different lists write one after the other
      if (isWhole) await endToolLook(tx, connection, { ok: true, at })
      const names = new Set(uses.map(({ tool }) => tool))
      for (const { definition, digest } of seen) if (digest !== null && names.has(definition.name)) await putToolVersion(tx, { connection, tool: definition.name, digest, definition: definition as unknown as JsonObject, at })

      const confirmed = await listConfirmedTools(tx, connection)
      const found: Array<{ use: ToolUse; kind: ToolChangeKind }> = []
      const right = new Map<string, string[]>()
      // Runs of an older release use the same entries with other pins. When one release is right, the entry is: the connector refuses the
      // others at each call, and an entry that is outdated would stop them all.
      for (const same of Map.groupBy(uses, (use) => JSON.stringify([use.package, use.entry])).values()) {
        const findings = same.map((use) => {
          const accepted = new Set([use.digest, ...confirmed.filter((row) => row.package === use.package && row.entry === use.entry && row.pinnedDigest === use.digest).map(({ digest }) => digest)])
          return findingOf(use.tool, accepted, seen)
        })
        const [use] = same as [ToolUse]
        const [finding] = findings as [Finding]
        if (finding.kind === 'same' || findings.some(({ kind }) => kind === 'same')) {
          right.set(use.package, [...(right.get(use.package) ?? []), use.entry])
          if (await endToolChange(tx, use)) await useAgain(tx, use.package, use.entry, at)
          continue
        }
        const isNew = await putToolChange(tx, { package: use.package, entry: use.entry, pinnedDigest: use.digest, seenDigest: finding.digest, kind: finding.kind, connection, tool: use.tool, owner: use.owner, seenAt: at })
        if (!isNew) continue
        found.push({ use, kind: finding.kind })
        const [state] = await listEntryStates(tx, use.package, [use.entry])
        // somebody else's reason stays: the watch would take it back too early
        if (state?.state !== 'outdated' || state.changedBy === WATCH) await setEntryState(tx, { package: use.package, entry: use.entry, digest: use.entryDigest, state: 'outdated', reason: REASONS[finding.kind](use.tool, connection), by: WATCH, at, endsAt: state?.endsAt })
      }
      for (const [name, entries] of right) await touchEntries(tx, name, entries, at)
      for (const [tool, all] of Map.groupBy(found, ({ use }) => use.tool)) {
        const [{ kind }] = all as [(typeof all)[0]]
        const who = all.map(({ use }) => `"${use.entry}" of the package "${use.package}" (owner: ${use.owner})`).join(', ')
        await addTrouble(tx, { code: 'tools.changed', about: { connection, tool }, message: `${REASONS[kind](tool, connection)} Not used until then: ${who}.`, at })
      }
      return found
    }, 'tools.note')
    for (const { use, kind } of changed) log.warn('tool_changed', { area: areaId, connection, tool: use.tool, kind, package: use.package, entry: use.entry })
    return changed.length
  }
}
