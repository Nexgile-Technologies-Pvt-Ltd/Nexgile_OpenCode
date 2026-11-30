#!/usr/bin/env bun
/**
 * The co-editing soak (SPC-02): `--editors` headless clients, each with an offline copy in (fake) IndexedDB, type
 * `--cps` characters a second into their own paragraph of one document for `--minutes`, and every character is
 * logged as an intended insert.
 *
 * - Each client's socket is cut (no close frame) at a random moment every `--drop-min-s` to `--drop-max-s` seconds
 *   (5 to 30); the provider reconnects with its own backoff and sends what was typed meanwhile.
 * - Once in the run each client is killed while edits it made offline are pending: its network goes (ticket
 *   requests fail), it keeps typing for one to three seconds, and once its offline copy holds those edits (read back
 *   from IndexedDB by another reader, as a reload would) the provider is destroyed without having sent them. A new
 *   provider on the same offline copy takes over, the network comes back, and it sends them after it syncs. A
 *   keystroke in the last moment before a crash, before IndexedDB has it, is lost in any browser editor: the kill
 *   comes once IndexedDB has every intended character.
 * - After the run the clients stop typing; once each is synced with nothing pending, every client's document, the
 *   stored CRDT state (local stack) and the Markdown copy must hold each client's paragraph exactly as logged. It
 *   prints the characters lost at each place (0, or it exits 1), the drops, kills and closes, the commit and the
 *   machine.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/scripts/collab-soak.ts --editors 20 --minutes 30
 *   … --instances 2                          half of the clients on each of two processes
 *   … --base http://localhost:5180 --as editor@acme.test,owner@acme.test --org acme-dev --project NEX --spec demo --doc requirements
 *
 * With `--base`, the paragraphs are added to that document and stay in it; each person may ask for 60 tickets a
 * minute, so give at least one email per four editors.
 */
import { createCollabProvider, type SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { commit, connectClient, findText, localStack, machine, ownText, paragraphText, parseArgs, processStats, remoteStack, until, type Client, type CollabStack, type StackDocument, type StackPerson } from './collab-harness.ts'

const USAGE = `Usage: bun apps/platform-api/scripts/collab-soak.ts [--editors 20] [--minutes 30] [--cps 5] [--instances 1]
  [--drop-min-s 5] [--drop-max-s 30] [--seed <n>]
  [--base <url> --as <email,email,…> --org <slug> --project <key> --spec <slug> --doc <kind>]`

const args = parseArgs(process.argv.slice(2), USAGE)
const EDITORS = Math.floor(args.num('editors', 20))
const MINUTES = args.num('minutes', 30)
const CPS = args.num('cps', 5)
const INSTANCES = Math.floor(args.num('instances', 1))
const DROP_MIN_MS = args.num('drop-min-s', 5) * 1000
const DROP_MAX_MS = args.num('drop-max-s', 30) * 1000
const BASE = args.str('base')

// a seeded generator, so that a failing run can be repeated (`--seed`)
let seed = Math.floor(args.num('seed', Date.now() % 1_000_000))
const firstSeed = seed
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
  return seed / 2_147_483_648
}
const between = (lo: number, hi: number) => lo + random() * (hi - lo)

const letters = 'abcdefghijklmnopqrstuvwxyz'
const runId = Date.now().toString(36).slice(-4)
const prefixOf = (j: number) => `s${runId}${String(j).padStart(3, '0')} `

interface Editor {
  j: number
  prefix: string
  person: StackPerson
  client: Client
  /** Every character this editor typed, in order: what its paragraph must say at the end. */
  intended: string
  online: boolean
  typing: boolean
  text: Y.XmlText | null
  killAt: number
  killed: boolean
  drops: number
  /** Edits pending when it was killed, and whether the new provider's offline copy held every intended character. */
  killedWith: number
  restoredOk: boolean | null
  /** Clients of this editor (one more after the kill), for the closes. */
  past: Client[]
}

/** Reads the offline copy as a reload would (a provider that never connects): true when it holds the paragraph as intended. */
async function offlineCopyHolds(person: StackPerson, doc: StackDocument, prefix: string, expected: string): Promise<boolean> {
  const probe = new Y.Doc()
  const reader = createCollabProvider({ documentId: doc.id, doc: probe, kind: doc.kind, offline: { storage: 'indexeddb', userId: person.userId }, getTicket: () => new Promise(() => undefined) })
  try {
    await reader.whenLoaded()
    return paragraphText(probe, prefix) === expected
  } finally {
    reader.destroy()
    probe.destroy()
  }
}

async function main(): Promise<number> {
  const started = Date.now()
  let stack: CollabStack
  if (BASE) {
    const emails = (args.str('as') ?? '').split(',').filter(Boolean)
    if (emails.length === 0) throw new Error(`--as is needed with --base\n${USAGE}`)
    stack = await remoteStack({
      base: BASE,
      emails,
      org: args.str('org') ?? 'acme-dev',
      project: args.str('project') ?? 'NEX',
      spec: args.str('spec') ?? 'demo',
      doc: (args.str('doc') ?? 'requirements') as SpecDocumentKind,
    })
  } else {
    stack = await localStack({ people: EDITORS, instances: INSTANCES, documents: 1, tag: 'soak' })
  }
  const runMs = MINUTES * 60_000
  const failures: string[] = []
  const timers: Array<ReturnType<typeof setTimeout>> = []
  let stopping = false
  let lastKeyAt = 0
  try {
    const doc = stack.documents[0]!
    const editors: Editor[] = []
    const connect = (e: Pick<Editor, 'j' | 'person'> & { online: boolean }) => connectClient(stack, e.person, doc, { instance: e.j, offline: true, online: () => e.online })
    for (let j = 0; j < EDITORS; j++) {
      const person = stack.people[j % stack.people.length]!
      const e: Editor = { j, prefix: prefixOf(j), person, client: null as unknown as Client, intended: '', online: true, typing: false, text: null, killAt: between(0.15, 0.85) * runMs, killed: false, drops: 0, killedWith: 0, restoredOk: null, past: [] }
      e.client = connect(e)
      e.past.push(e.client)
      editors.push(e)
    }
    await until(() => editors.every((e) => e.client.provider.status() === 'synced'), 'every client synced', 60_000)
    for (const e of editors) {
      e.text = ownText(e.client.provider.doc(), e.prefix)
      e.typing = true
    }

    const runStarted = performance.now()
    const elapsed = () => performance.now() - runStarted

    // ── typing ──
    const intervalMs = 1000 / CPS
    for (const e of editors) {
      await Bun.sleep(intervalMs / EDITORS)
      timers.push(
        setInterval(() => {
          if (!e.typing || !e.text || stopping) return
          const ch = letters[e.intended.length % letters.length] as string
          e.text.insert(e.text.length, ch)
          e.intended += ch
          lastKeyAt = performance.now()
        }, intervalMs),
      )
    }

    // ── drops: the socket is cut without a close frame ──
    const scheduleDrop = (e: Editor) => {
      timers.push(
        setTimeout(() => {
          if (stopping) return
          const ws = e.client.socket() as (WebSocket & { terminate?: () => void }) | null
          if (e.online && ws) {
            e.drops++
            if (typeof ws.terminate === 'function') ws.terminate()
            else ws.close()
          }
          scheduleDrop(e)
        }, between(DROP_MIN_MS, DROP_MAX_MS)),
      )
    }
    for (const e of editors) scheduleDrop(e)

    // ── one kill per editor, with offline edits pending ──
    const kill = async (e: Editor) => {
      e.online = false
      const ws = e.client.socket() as (WebSocket & { terminate?: () => void }) | null
      if (ws) {
        if (typeof ws.terminate === 'function') ws.terminate()
        else ws.close()
      }
      const typedBefore = e.intended.length
      await Bun.sleep(between(1000, 3000))
      await until(() => e.intended.length > typedBefore && e.client.provider.pendingUpdates() > 0, `editor ${e.j} has offline edits`, 10_000)
      // the tab is about to go: nothing more is typed in it
      e.typing = false
      const expected = e.prefix + e.intended
      // each look opens the offline copy as a reload would: not too often
      await until(() => offlineCopyHolds(e.person, doc, e.prefix, expected), `editor ${e.j}'s offline copy holds its edits`, 10_000, 250)
      e.killedWith = e.client.provider.pendingUpdates()
      e.client.provider.destroy()
      // a new tab on the same offline copy, still without network
      e.client = connect(e)
      e.past.push(e.client)
      await e.client.provider.whenLoaded()
      e.restoredOk = paragraphText(e.client.provider.doc(), e.prefix) === expected
      if (!e.restoredOk) failures.push(`editor ${e.j}: the offline copy did not hold its edits after the kill`)
      e.text = findText(e.client.provider.doc(), e.prefix) ?? ownText(e.client.provider.doc(), e.prefix)
      e.killed = true
      e.online = true
      e.typing = true
    }
    const kills: Array<Promise<void>> = []
    for (const e of editors) {
      timers.push(
        setTimeout(() => {
          if (!stopping) kills.push(kill(e).catch((err: unknown) => void failures.push(`editor ${e.j}: kill failed: ${err instanceof Error ? err.message : String(err)}`)))
        }, e.killAt),
      )
    }

    // ── progress, with the CPU of this process (every client's work) and of the servers since the last line ──
    const cpuNow = () => ({ at: performance.now(), self: process.cpuUsage(), servers: stack.pids.map((pid) => processStats(pid)?.cpuSeconds ?? 0) })
    let last = cpuNow()
    while (elapsed() < runMs) {
      await Bun.sleep(Math.min(30_000, runMs - elapsed()))
      const typed = editors.reduce((n, e) => n + e.intended.length, 0)
      const synced = editors.filter((e) => e.client.provider.status() === 'synced').length
      const now = cpuNow()
      const wall = (now.at - last.at) / 1000
      const self = (now.self.user + now.self.system - last.self.user - last.self.system) / 1e6 / wall
      const servers = now.servers.map((c, i) => ((c - (last.servers[i] ?? 0)) / wall).toFixed(2)).join(' / ')
      last = now
      console.log(`[collab-soak] ${Math.round(elapsed() / 1000)} s: ${typed} characters typed, ${editors.reduce((n, e) => n + e.drops, 0)} drops, ${editors.filter((e) => e.killed).length} killed, ${synced}/${EDITORS} synced now; CPU: clients ${self.toFixed(2)} cores${servers ? `, server ${servers}` : ''}`)
    }
    stopping = true
    for (const t of timers) clearTimeout(t)
    await Promise.all(kills)
    for (const e of editors) {
      e.typing = false
      e.online = true
    }
    const runSeconds = elapsed() / 1000

    // ── quiescence and the checks ──
    const quiet = performance.now()
    try {
      await until(() => editors.every((e) => e.client.provider.status() === 'synced' && e.client.provider.pendingUpdates() === 0), 'every client synced with nothing pending', 180_000)
    } catch (err) {
      failures.push(err instanceof Error ? err.message : String(err))
    }
    const sentAll = performance.now()
    const missing = (have: (prefix: string) => string | null) => editors.reduce((n, e) => n + lost(e.prefix + e.intended, have(e.prefix)), 0)
    let clientsLost = Number.NaN
    try {
      await until(() => editors.every((e) => editors.every((o) => paragraphText(e.client.provider.doc(), o.prefix) === o.prefix + o.intended)), 'every paragraph on every client', 60_000)
      clientsLost = 0
    } catch {
      clientsLost = Math.max(...editors.map((e) => missing((p) => paragraphText(e.client.provider.doc(), p))))
      failures.push(`characters lost on a client: ${clientsLost}`)
    }
    let storedLost: number | null = null
    if (stack.stored) {
      try {
        await until(
          async () => {
            const d = await stack.stored!(doc.id)
            return editors.every((e) => paragraphText(d, e.prefix) === e.prefix + e.intended)
          },
          'every character stored',
          60_000,
        )
        storedLost = 0
      } catch {
        const d = await stack.stored(doc.id)
        storedLost = missing((p) => paragraphText(d, p))
        failures.push(`characters lost in the stored state: ${storedLost}`)
      }
    }
    let markdownLost = Number.NaN
    let markdownAfter = Number.NaN
    const lineOf = (markdown: string, prefix: string) => markdown.split('\n').find((l) => l.startsWith(prefix)) ?? null
    try {
      await until(
        async () => {
          const md = await stack.markdown(doc.id)
          return editors.every((e) => lineOf(md, e.prefix) === e.prefix + e.intended)
        },
        'the Markdown copy holds every character',
        60_000,
      )
      markdownLost = 0
      markdownAfter = (performance.now() - Math.max(lastKeyAt, sentAll)) / 1000
    } catch {
      const md = await stack.markdown(doc.id).catch(() => '')
      markdownLost = missing((p) => lineOf(md, p))
      failures.push(`characters lost in the Markdown copy: ${markdownLost}`)
    }
    const quietSeconds = (performance.now() - quiet) / 1000

    // ── report ──
    const closes = new Map<number, number>()
    for (const e of editors) for (const c of e.past) for (const code of c.closes) closes.set(code, (closes.get(code) ?? 0) + 1)
    const typed = editors.reduce((n, e) => n + e.intended.length, 0)
    const where = stack.kind === 'local' ? `local stack (${stack.instances} instance${stack.instances === 1 ? '' : 's'}, a new database on TEST_DATABASE_URL)` : `the stack at ${BASE}`
    console.log('')
    console.log(`collab-soak: commit ${commit()}, ${machine()}, seed ${firstSeed}`)
    console.log(`  ${where}: ${EDITORS} editors × ${CPS} characters/s for ${runSeconds.toFixed(0)} s, each with an offline copy in fake IndexedDB; ${typed} characters typed (the intended inserts)`)
    console.log(`  drops (socket cut every ${DROP_MIN_MS / 1000} to ${DROP_MAX_MS / 1000} s): ${editors.reduce((n, e) => n + e.drops, 0)}; closes seen by the clients: ${[...closes].sort((a, b) => a[0] - b[0]).map(([c, n]) => `${c} × ${n}`).join(', ') || 'none'}`)
    const killed = editors.filter((e) => e.killed)
    console.log(`  kills with offline edits pending: ${killed.length} of ${EDITORS} (pending edits at the kill: ${killed.map((e) => e.killedWith).join(', ')}); offline copy held every intended character after the kill: ${killed.filter((e) => e.restoredOk).length} of ${killed.length}`)
    console.log(`  characters lost after quiescence (${quietSeconds.toFixed(1)} s): on the clients ${clientsLost}${storedLost === null ? '' : `, in the stored state ${storedLost}`}, in the Markdown copy ${markdownLost}${Number.isNaN(markdownAfter) ? '' : ` (it held every character ${markdownAfter.toFixed(1)} s after the clients had sent everything)`}`)
    console.log(`  ${failures.length === 0 ? '0 lost: every target met' : `MISSED: ${failures.join('; ')}`} (${Math.round((Date.now() - started) / 1000)} s in all)`)
    for (const e of editors) e.client.provider.destroy()
  } finally {
    stopping = true
    for (const t of timers) clearTimeout(t)
    await stack.close()
  }
  return failures.length === 0 ? 0 : 1
}

/** Characters of `expected` missing from `have` (its prefix kept in order: the editor only appends). */
function lost(expected: string, have: string | null): number {
  if (have === null) return expected.length
  let i = 0
  while (i < expected.length && i < have.length && expected[i] === have[i]) i++
  return expected.length - i
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(`collab-soak failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
