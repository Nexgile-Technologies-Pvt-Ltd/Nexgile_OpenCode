/**
 * The watch over the tools and prompts of MCP servers (GTW-6). A prompt stands beside the tools under a name of its own (`promptKey`), and
 * everything that is said here of a tool holds for it too. So does a skill on the card of an agent of another platform (`skillKey`). A text is no
 * part of it: what stands in it may change each day.
 *
 * A package pins each tool by a digest. A server can change its tools tomorrow, so the watch looks at them when the program starts and once
 * an hour, and the connector tells it when a call meets another tool. An entry whose tool has changed is `outdated` at once: the gateway
 * refuses it in all runs, until the server gives the approved tool again or the owner of the entry confirms the new one.
 *
 * A server that cannot be asked is no change: the last state stays, and after three looks an operator is told.
 */
import { skillKey } from '@nexgile/agent-spec/a2a'
import { type PromptAsk, promptAskOf, promptKey } from '@nexgile/agent-spec/mcp'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { choicesOf, type ConnectionChoices } from '../connection-choices/index.ts'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { namesOf, whoOf } from '../people/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addTrouble, claimToolLook, confirmToolChange, endToolChange, endToolChangesBehind, endToolChangesUnused, endToolLook, endToolTroubles, getPersonInArea, listAccounts, listConfirmedTools, listOpenToolChanges, namesOfAccount, putToolChange, putToolVersion, type Store,
  type ToolChangeKind, touchEntries,
} from '../store/index.ts'
import { settleEntry } from './states.ts'
import { reasonOfTool } from './words.ts'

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
  look(areaId: string, connection: string, signal?: AbortSignal, prompts?: readonly PromptAsk[]): Promise<ToolLook>
  /** Under which names the packages of an area have several connections to choose from (TOL-2). Left out: under none. */
  choices?(areaId: string): ConnectionChoices
  /** Never gets a text of a server. */
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

/** An entry of a package that calls a tool or takes a prompt. */
export interface ToolUse {
  package: string
  /** `read/<id>` or `action/<id>`. */
  entry: string
  owner: string
  connection: string
  tool: string
  /** For a prompt: with what its server is asked. `tool` is its `promptKey`. */
  prompt?: PromptAsk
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

export function toolUsesOf(pkg: AgentPackage): ToolUse[] {
  const uses: ToolUse[] = []
  for (const [kind, entries] of [['read', pkg.reads], ['action', pkg.actions]] as const) {
    for (const [id, { call, connection, owner, approved, input }] of Object.entries(entries)) {
      const server = pkg.connections?.connections[connection]
      if (server?.kind === 'a2a' && 'skill' in call) {
        uses.push({ package: pkg.manifest.name, entry: `${kind}/${id}`, owner: whoOf(owner), connection, tool: skillKey(call.skill), digest: call.digest, entryDigest: approved?.digest ?? '', needsPerson: false })
        continue
      }
      if (server?.kind !== 'mcp' || !('tool' in call || 'prompt' in call)) continue
      const prompt = 'prompt' in call ? promptAskOf(call, Object.keys(input.properties)) : null
      uses.push({
        package: pkg.manifest.name, entry: `${kind}/${id}`, owner: whoOf(owner), connection, ...(prompt ? { tool: promptKey(prompt), prompt } : { tool: (call as { tool: string }).tool }),
        digest: call.digest, entryDigest: approved?.digest ?? '', needsPerson: server.access === 'person',
      })
    }
  }
  return uses
}

type Finding = { kind: 'same' } | { kind: ToolChangeKind; digest: string | null }

/**
 * The owner of an entry takes the new tool. `digest` is of the text that they read: when the server has changed the tool again, nothing is
 * confirmed. Who the person is and which roles they have is read here, so a role that was taken this minute counts no more.
 */
export async function confirmTool({ store, clock }: Pick<ToolWatchDeps, 'store' | 'clock'>, areaId: string, about: { package: string; entry: string; /** The connection of the area behind one of several choices (TOL-2). Left out: the package reaches the server without one. */ account?: string | null; digest: string; personId: string }): Promise<ConfirmAnswer> {
  return store.inArea(areaId, async (tx) => {
    const [open] = await listOpenToolChanges(tx, { package: about.package, entry: about.entry, account: about.account ?? null })
    if (!open) return 'not_there'
    const person = await getPersonInArea(tx, about.personId)
    if (!person?.active || !namesOf(person).includes(open.owner)) return 'not_owner'
    const at = clock.now()
    if (!(await confirmToolChange(tx, { package: about.package, entry: about.entry, account: about.account, seenDigest: about.digest, by: person.id, at }))) return 'changed_again'
    if (open.account === null) await settleEntry(tx, about, at)
    await endToolTroubles(tx)
    const { tool, approvedDigest: before } = open
    const connection = open.account ?? open.connection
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

/** The look at a connection behind a choice has a row of its own: no name of a connection has a "/". */
const lookOf = (account: string): string => `choice/${account}`

export class ToolWatch {
  constructor(private readonly deps: ToolWatchDeps) {}

  /**
   * Looks at the tools of every connection that the packages of the area use, with the accounts of their agents. A connection that another program has looked at in this hour,
   * or in the last minute with `isStart`, is left out. A failure of one connection does not hold up the others.
   */
  async round(areaId: string, { isStart = false, signal }: { isStart?: boolean; signal?: AbortSignal } = {}): Promise<{ looked: number; changed: number; failed: number }> {
    const { store, clock, log } = this.deps
    const all = (await this.deps.packagesOf(areaId)).flatMap(toolUsesOf)
    const uses = all.filter(({ needsPerson }) => !needsPerson)
    const result = { looked: 0, changed: 0, failed: 0 }
    const choices = this.deps.choices?.(areaId) ?? {}
    const behind = (use: ToolUse): string[] => Object.values(choicesOf(choices, use.package).get(use.connection)?.choices ?? {}).map(({ connection }) => connection)
    const looks = [
      ...[...Map.groupBy(uses.filter((use) => behind(use).length === 0), (use) => use.connection)].map(([connection, those]) => ({ connection, account: null as string | null, those, asks: those })),
      // each choice is looked at for itself: when the server behind one of them has another tool, the runs with the others go on
      ...[...Map.groupBy(uses.flatMap((use) => [...new Set(behind(use))].map((account) => ({ use, account }))), ({ account }) => account)].flatMap(([account, all]) =>
        [...Map.groupBy(all, ({ use }) => use.connection).values()].map((same) => ({ connection: account, account: account as string | null, those: same.map(({ use }) => use), asks: all.map(({ use }) => use) }))),
    ]
    const seenOf = new Map<string, ToolLook>()
    await this.settleMoved(areaId, all, uses, behind)
    for (const { connection, account, those, asks } of looks) {
      if (signal?.aborted) break
      const at = clock.now()
      // a little less than an hour, so that a round that begins a moment earlier than the last one is not left out
      const notSince = new Date(at.getTime() - (isStart ? LOOK_AGAIN_MS : LOOK_EVERY_MS - LOOK_AGAIN_MS))
      // two packages can have the same connection of the area behind a choice of another name
      const again = account === null ? undefined : seenOf.get(account)
      if (!again && !(await store.inArea(areaId, (tx) => claimToolLook(tx, account === null ? connection : lookOf(account), at, notSince), 'tools.claim'))) continue
      result.looked++
      const seen = again ?? (await this.lookWithAll(areaId, asks, account, signal))
      if (account !== null) seenOf.set(account, seen)
      if (signal?.aborted) break
      if (seen.ok) result.changed += await this.note(areaId, those, seen.tools, { isWhole: true, account })
      else {
        result.failed++
        const failures = await store.inArea(areaId, async (tx) => {
          const count = await endToolLook(tx, account === null ? connection : lookOf(account), { ok: false, at: clock.now() })
          if (count === TELL_AFTER || (count > TELL_AFTER && (count - TELL_AFTER) % TELL_AGAIN_AFTER === 0)) {
            await addTrouble(tx, { code: 'tools.no_look', about: { connection }, message: `The tools of the server "${connection}" could not be looked at ${count} times in a row, so nobody notices when one of them changes. The last reason: ${seen.message}`, at: clock.now() })
          }
          return count
        }, 'tools.no_look')
        log.warn('tools_not_looked_at', { area: areaId, connection, code: seen.code, times: failures })
      }
    }
    await store.inArea(areaId, (tx) => endToolTroubles(tx, { looks: looks.map(({ connection, account }) => (account === null ? connection : lookOf(account))) }), 'tools.over')
    return result
  }

  /**
   * An administrator has made choices of a connection, or taken one away: what was found out in the other way says nothing any more. Nor does
   * what was found for an entry that no version in use has (`all`: also those with which each person signs in).
   */
  private async settleMoved(areaId: string, all: readonly ToolUse[], uses: readonly ToolUse[], behind: (use: ToolUse) => readonly string[]): Promise<void> {
    const { store, clock } = this.deps
    const withChoices = uses.filter((use) => behind(use).length > 0)
    await store.inArea(areaId, async (tx) => {
      for (const use of withChoices) if (await endToolChange(tx, { ...use, account: null })) await settleEntry(tx, use, clock.now())
      await endToolChangesBehind(tx, { but: withChoices.flatMap((use) => behind(use).map((account) => ({ package: use.package, entry: use.entry, account }))) })
      for (const gone of await endToolChangesUnused(tx, { but: all })) await settleEntry(tx, gone, clock.now())
    }, 'tools.moved')
  }

  /**
   * All tools that the server shows to the accounts with which these uses call it. An account with fewer rights may see fewer of them, so a
   * tool is there when one account sees it. When one account cannot look, that is no look: its tools may be the changed ones.
   */
  private async lookWithAll(areaId: string, uses: readonly ToolUse[], account: string | null, signal: AbortSignal | undefined): Promise<ToolLook> {
    const { connection } = uses[0]!
    const accounts = account !== null ? new Set([account]) : await this.deps.store.inArea(areaId, async (tx) => {
      const known = await Promise.all([...new Set(uses.map((use) => use.package))].map((name) => listAccounts(tx, name)))
      return new Set(known.flat().filter((one) => one.connection === connection).map(({ account }) => account))
    }, 'tools.accounts')
    const prompts = [...new Map(uses.flatMap(({ tool, prompt }) => (prompt ? [[tool, prompt] as const] : []))).values()]
    const tools: SeenTool[] = []
    for (const account of accounts.size > 0 ? accounts : [connection]) {
      const seen = await this.deps.look(areaId, account, signal, prompts).catch((error: unknown): ToolLook => ({ ok: false, code: 'failed', message: error instanceof Error ? error.name : 'unknown error' }))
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
    const choices = this.deps.choices?.(areaId) ?? {}
    const isBehind = (use: ToolUse): boolean => Object.values(choicesOf(choices, use.package).get(use.connection)?.choices ?? {}).some((one) => one.connection === connection)
    const all = (await this.deps.packagesOf(areaId)).flatMap(toolUsesOf).filter((use) => use.tool === tool)
    for (const same of Map.groupBy(all.filter((use) => names.has(use.connection) && !choicesOf(choices, use.package).has(use.connection)), (use) => use.connection).values()) await this.note(areaId, same, seen, { isWhole: false, account: null })
    for (const same of Map.groupBy(all.filter(isBehind), (use) => use.connection).values()) await this.note(areaId, same, seen, { isWhole: false, account: connection })
  }

  /** Brings what was seen together with the entries that use it. The answer is how many of them have changed since the last time. */
  private async note(areaId: string, uses: readonly ToolUse[], seen: readonly SeenTool[], { isWhole, account }: { isWhole: boolean; account: string | null }): Promise<number> {
    const { store, clock, log } = this.deps
    const connection = uses[0]!.connection
    // what people read, and under which the texts are kept: the name of the package, or the connection of the area behind the choice
    const server = account ?? connection
    const changed = await store.inArea(areaId, async (tx) => {
      const at = clock.now()
      // holds the row of this connection, so two programs that saw different lists write one after the other
      if (isWhole) await endToolLook(tx, account === null ? connection : lookOf(account), { ok: true, at })
      const names = new Set(uses.map(({ tool }) => tool))
      for (const { definition, digest } of seen) if (digest !== null && names.has(definition.name)) await putToolVersion(tx, { connection: server, tool: definition.name, digest, definition: definition as unknown as JsonObject, at })

      const confirmed = await listConfirmedTools(tx, connection, account)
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
          if ((await endToolChange(tx, { ...use, account })) && account === null) await settleEntry(tx, use, at)
          continue
        }
        const isNew = await putToolChange(tx, { package: use.package, entry: use.entry, pinnedDigest: use.digest, seenDigest: finding.digest, kind: finding.kind, connection, account, tool: use.tool, owner: use.owner, seenAt: at })
        if (!isNew) continue
        found.push({ use, kind: finding.kind })
        // behind a choice the entry itself stays in use: the gateway holds up the runs with this one
        if (account === null) await settleEntry(tx, { package: use.package, entry: use.entry, digest: use.entryDigest }, at)
      }
      for (const [name, entries] of right) await touchEntries(tx, name, entries, at)
      for (const [tool, all] of Map.groupBy(found, ({ use }) => use.tool)) {
        const [{ kind }] = all as [(typeof all)[0]]
        const who = all.map(({ use }) => `"${use.entry}" of the package "${use.package}" (owner: ${use.owner})`).join(', ')
        await addTrouble(tx, { code: 'tools.changed', about: { connection: server, tool }, message: `${reasonOfTool({ kind, tool, connection: server })} Not used ${account === null ? '' : 'by the runs with this choice '}until then: ${who}.`, at })
      }
      return found
    }, 'tools.note')
    for (const { use, kind } of changed) log.warn('tool_changed', { area: areaId, connection: server, tool: use.tool, kind, package: use.package, entry: use.entry })
    return changed.length
  }
}
