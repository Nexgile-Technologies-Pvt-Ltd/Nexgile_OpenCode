#!/usr/bin/env bun
/**
 * The co-editing load test (SPC-02, non-functional): `--editors` headless clients type `--cps` characters a second
 * each into their own paragraph of one document for `--minutes`; every other client records the time from the send
 * to the character appearing in its document (propagation, through the server and, with two instances, the
 * fan-out). `--watchers` more clients only receive and measure (`--editors 20 --watchers 80`: 100 connections on
 * one document). With `--doc-bytes`, the document they type into is one of that size less room for what they type (past
 * SPECS_MAX_DOCUMENT_BYTES the server refuses edits that add text), stored as a snapshot plus 500 updates, and after
 * the typing `--opens` documents of that size are opened cold (connect to `synced`). It prints p50, p95 and p99
 * of propagation, the open times, the server's memory and CPU (local stack), the commit and the machine, and exits 1
 * when a target is missed.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/scripts/collab-load.ts --editors 20 --minutes 10
 *   … --doc-bytes 524288 --opens 10          the large-document case
 *   … --instances 2                          half of the clients on each of two processes
 *   … --base http://localhost:5180 --as editor@acme.test,owner@acme.test --org acme-dev --project NEX --spec demo --doc requirements
 *
 * Targets: propagation p95 at most `--target-ms` (300; 500 on staging), open p95 at most `--open-target-ms` (1500),
 * server memory for the open document at most 10 times its CRDT state plus 1 MiB per connection, CPU under 1 core per
 * instance. The memory is what the server frees when the document closes: its JavaScript heap and native buffers
 * after a full garbage collection with the document open and the clients connected, less the same once they have gone
 * and the room has unloaded (a minute later); RSS is printed too. A warm-up on another document comes first, so that
 * the first samples are not code compiled on first use. See collab-harness.ts for the local and running stacks.
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { commit, connectClient, findText, localStack, machine, mb, ownText, paragraphText, parseArgs, percentile, processStats, remoteStack, until, type Client, type CollabStack, type ServerMemory } from './collab-harness.ts'

const USAGE = `Usage: bun apps/platform-api/scripts/collab-load.ts [--editors 20] [--watchers 0] [--minutes 10] [--cps 5] [--instances 1]
  [--doc-bytes 524288 --opens 10] [--target-ms 300] [--open-target-ms 1500]
  [--base <url> --as <email,email,…> --org <slug> --project <key> --spec <slug> --doc <kind>]`

const args = parseArgs(process.argv.slice(2), USAGE)
const EDITORS = Math.floor(args.num('editors', 20))
const WATCHERS = args.str('watchers') ? Math.floor(args.num('watchers', 1)) : 0
const CLIENTS = EDITORS + WATCHERS
const MINUTES = args.num('minutes', 10)
const CPS = args.num('cps', 5)
const INSTANCES = Math.floor(args.num('instances', 1))
const DOC_BYTES = args.str('doc-bytes') ? Math.floor(args.num('doc-bytes', 524_288)) : 0
const OPENS = DOC_BYTES ? Math.floor(args.num('opens', 10)) : 0
// what the editors add (a character each, their paragraphs) and a margin: the typed document is that much smaller
const TYPED_BYTES = Math.ceil(EDITORS * CPS * MINUTES * 60 * 1.1) + EDITORS * 32 + 8 * 1024
const TYPED_DOC_BYTES = DOC_BYTES ? Math.max(64 * 1024, DOC_BYTES - TYPED_BYTES) : 0
const TARGET_MS = args.num('target-ms', 300)
const OPEN_TARGET_MS = args.num('open-target-ms', 1500)
const BASE = args.str('base')

const prefixOf = (j: number) => `e${String(j).padStart(3, '0')} `
const kept = (m: ServerMemory) => m.heapUsedBytes + m.externalBytes

/** Each instance's memory after a full collection: the median of three readings (a collection is not exact). */
async function settledMemory(stack: CollabStack): Promise<ServerMemory[]> {
  if (!stack.memory) return []
  const readings: ServerMemory[][] = []
  for (let k = 0; k < 3; k++) {
    if (k > 0) await Bun.sleep(300)
    readings.push(await Promise.all(stack.pids.map((_, i) => stack.memory!(i))))
  }
  return stack.pids.map((_, i) => readings.map((r) => r[i]!).sort((a, b) => kept(a) - kept(b))[1]!)
}
const letters = 'abcdefghijklmnopqrstuvwxyz'

async function main(): Promise<number> {
  const started = Date.now()
  let stack: CollabStack
  if (BASE) {
    const emails = (args.str('as') ?? '').split(',').filter(Boolean)
    if (emails.length === 0) throw new Error(`--as is needed with --base\n${USAGE}`)
    stack = await remoteStack({
      base: BASE,
      // a person may have several clients: each gets its own paragraph
      emails,
      org: args.str('org') ?? 'acme-dev',
      project: args.str('project') ?? 'NEX',
      spec: args.str('spec') ?? 'demo',
      doc: (args.str('doc') ?? 'requirements') as SpecDocumentKind,
    })
  } else {
    // [warm-up, the typed document, the cold opens]: with --doc-bytes the typed document is a large one too
    const docBytes = [TYPED_DOC_BYTES, ...Array.from({ length: OPENS }, () => DOC_BYTES)]
    stack = await localStack({ people: CLIENTS, instances: INSTANCES, documents: DOC_BYTES ? 1 : 2, bigDocuments: DOC_BYTES ? OPENS + 1 : 0, docBytes, updatesAfterSnapshot: 500, tag: 'load' })
  }
  const failures: string[] = []
  try {
    const local = stack.kind === 'local'
    const doc = stack.documents[local ? 1 : 0]!
    const coldDocs = local ? stack.documents.slice(2) : []

    // ── warm-up (local stack): clients on another document type for a few seconds on every instance ──
    if (local) {
      const warm = stack.documents[0]!
      const ws = Array.from({ length: Math.min(EDITORS, 4 * stack.instances) }, (_, j) => connectClient(stack, stack.people[j % stack.people.length]!, warm, { instance: j }))
      await until(() => ws.every((c) => c.provider.status() === 'synced'), 'warm-up clients synced', 60_000)
      const wt = ws.map((c, j) => ownText(c.provider.doc(), `w${j} `))
      for (let n = 0; n < 50; n++) {
        wt.forEach((t) => t.insert(t.length, 'x'))
        await Bun.sleep(40)
      }
      await until(() => ws.every((c) => c.provider.pendingUpdates() === 0), 'warm-up edits sent', 30_000)
      for (const c of ws) c.provider.destroy()
      await Bun.sleep(500)
    }
    const statsBefore = stack.pids.map((pid) => processStats(pid))

    // ── connect and make each editor's paragraph ──
    // the editors first, then the watchers
    const clients: Client[] = []
    for (let j = 0; j < CLIENTS; j++) clients.push(connectClient(stack, stack.people[j % stack.people.length]!, doc, { instance: j }))
    await until(() => clients.every((c) => c.provider.status() === 'synced'), 'every client synced', 120_000)
    const editors = clients.slice(0, EDITORS)
    const texts = editors.map((c, j) => ownText(c.provider.doc(), prefixOf(j)))
    await until(() => clients.every((c) => editors.every((_, j) => paragraphText(c.provider.doc(), prefixOf(j)) !== null)), 'every paragraph on every client', 60_000)

    // ── typing and propagation ──
    const sentAt: number[][] = editors.map(() => [])
    const samples: number[] = []
    for (let i = 0; i < CLIENTS; i++) {
      const c = clients[i]!
      const seen = new Array<number>(EDITORS).fill(0)
      const remoteTexts = new Array<Y.XmlText | null>(EDITORS).fill(null)
      c.provider.doc().on('update', () => {
        const now = performance.now()
        for (let j = 0; j < EDITORS; j++) {
          if (j === i) continue
          let t = remoteTexts[j]
          if (!t) {
            t = findText(c.provider.doc(), prefixOf(j))
            remoteTexts[j] = t
            if (!t) continue
          }
          const typed = t.length - prefixOf(j).length
          for (let k = seen[j] as number; k < typed; k++) {
            const at = sentAt[j]?.[k]
            if (at !== undefined) samples.push(now - at)
          }
          if (typed > (seen[j] as number)) seen[j] = typed
        }
      })
    }
    const typedCount = new Array<number>(EDITORS).fill(0)
    const intervalMs = 1000 / CPS
    const timers: Array<ReturnType<typeof setInterval>> = []
    for (let j = 0; j < EDITORS; j++) {
      // spread the editors over one interval
      await Bun.sleep(intervalMs / EDITORS)
      timers.push(
        setInterval(() => {
          const n = typedCount[j] as number
          sentAt[j]!.push(performance.now())
          texts[j]!.insert(texts[j]!.length, letters[n % letters.length] as string)
          typedCount[j] = n + 1
        }, intervalMs),
      )
    }
    const baseline = stack.pids.map((pid) => processStats(pid))
    const runMs = MINUTES * 60_000
    const runStarted = performance.now()
    let peakRss = baseline.map((s) => s?.rssBytes ?? 0)
    while (performance.now() - runStarted < runMs) {
      await Bun.sleep(Math.min(10_000, runMs - (performance.now() - runStarted)))
      const now = stack.pids.map((pid) => processStats(pid))
      peakRss = peakRss.map((p, i) => Math.max(p, now[i]?.rssBytes ?? 0))
      const sorted = Float64Array.from(samples).sort()
      console.log(
        `[collab-load] ${Math.round((performance.now() - runStarted) / 1000)} s: ${samples.length} samples, p95 ${percentile(sorted, 0.95).toFixed(0)} ms` +
          (now.length ? `, server RSS ${now.map((s) => (s ? mb(s.rssBytes) : '?')).join(' / ')}` : ''),
      )
    }
    for (const t of timers) clearInterval(t)
    const runSeconds = (performance.now() - runStarted) / 1000
    const after = stack.pids.map((pid) => processStats(pid))

    // ── every character everywhere ──
    const expected = editors.map((_, j) => prefixOf(j) + Array.from({ length: typedCount[j] as number }, (_, n) => letters[n % letters.length]).join(''))
    let converged = true
    try {
      await until(() => clients.every((c) => expected.every((e, j) => paragraphText(c.provider.doc(), prefixOf(j)) === e)), 'every character on every client', 60_000)
    } catch {
      converged = false
      failures.push('not every character reached every client')
    }
    let storedOk: boolean | null = null
    if (stack.stored) {
      try {
        await until(
          async () => {
            const d = await stack.stored!(doc.id)
            return expected.every((e, j) => paragraphText(d, prefixOf(j)) === e)
          },
          'every character stored',
          30_000,
        )
        storedOk = true
      } catch {
        storedOk = false
        failures.push('not every character was stored')
      }
    }
    const stateBytes = Y.encodeStateAsUpdate(clients[0]!.provider.doc()).byteLength
    // with the document open and every client still connected, then once they have gone and every room has unloaded
    const memAfter = await settledMemory(stack)
    const closes = new Map<number, number>()
    for (const c of clients) for (const code of c.closes) closes.set(code, (closes.get(code) ?? 0) + 1)
    const statusesNow = new Map<string, number>()
    for (const c of clients) statusesNow.set(c.provider.status(), (statusesNow.get(c.provider.status()) ?? 0) + 1)
    for (const c of clients) c.provider.destroy()
    let memClosed: ServerMemory[] = []
    if (stack.memory) {
      const deadline = performance.now() + 120_000
      for (;;) {
        const now = await Promise.all(stack.pids.map((_, i) => stack.memory!(i)))
        if (now.every((m) => m.roomsOpen === 0 && m.connections === 0)) break
        if (performance.now() > deadline) {
          failures.push('the rooms did not unload within 120 s of the last client leaving')
          break
        }
        await Bun.sleep(2000)
      }
      memClosed = await settledMemory(stack)
    }

    // ── cold opens of large documents ──
    const opens: number[] = []
    for (let i = 0; i < Math.min(OPENS, coldDocs.length); i++) {
      const big = coldDocs[i]!
      const t0 = performance.now()
      const c = connectClient(stack, stack.people[i % stack.people.length]!, big, { instance: i })
      await until(() => c.provider.status() === 'synced', `cold open ${i}`, 30_000)
      opens.push(performance.now() - t0)
      c.provider.destroy()
    }

    // ── report ──
    const sorted = Float64Array.from(samples).sort()
    const p = (q: number) => percentile(sorted, q).toFixed(0)
    const where = stack.kind === 'local' ? `local stack (${stack.instances} instance${stack.instances === 1 ? '' : 's'}, a new database on TEST_DATABASE_URL)` : `the stack at ${BASE}`
    console.log('')
    console.log(`collab-load: commit ${commit()}, ${machine()}`)
    const onDoc = DOC_BYTES && local ? `one document of ${(TYPED_DOC_BYTES / 1024).toFixed(0)} KB stored as a snapshot plus 500 updates (${(DOC_BYTES / 1024).toFixed(0)} KB less room for what is typed)` : 'one document'
    console.log(`  ${where}: ${EDITORS} editors × ${CPS} characters/s${WATCHERS ? ` and ${WATCHERS} watchers (${CLIENTS} connections)` : ''} for ${runSeconds.toFixed(0)} s on ${onDoc} (${sentAt.reduce((n, s) => n + s.length, 0)} characters typed)`)
    console.log(`  propagation (send → applied on each other client): n=${samples.length}, p50 ${p(0.5)} ms, p95 ${p(0.95)} ms, p99 ${p(0.99)} ms, max ${p(1)} ms (target p95 ≤ ${TARGET_MS} ms)`)
    if (percentile(sorted, 0.95) > TARGET_MS) failures.push(`propagation p95 ${p(0.95)} ms > ${TARGET_MS} ms`)
    console.log(`  every character on every client: ${converged ? 'yes' : 'NO'}${storedOk === null ? '' : `; in the database: ${storedOk ? 'yes' : 'NO'}`}`)
    const list = <K>(m: Map<K, number>) => [...m].map(([k, n]) => `${k} × ${n}`).join(', ')
    console.log(`  closes seen by the clients: ${closes.size ? list(closes) : 'none'}${converged ? '' : `; statuses at the end: ${list(statusesNow)}`}`)
    if (OPENS > 0) {
      const os = Float64Array.from(opens).sort()
      console.log(`  cold open of a ${(DOC_BYTES / 1024).toFixed(0)} KB document (snapshot + 500 updates) to synced: n=${OPENS}, p50 ${percentile(os, 0.5).toFixed(0)} ms, p95 ${percentile(os, 0.95).toFixed(0)} ms, max ${percentile(os, 1).toFixed(0)} ms (target p95 ≤ ${OPEN_TARGET_MS} ms)`)
      if (percentile(os, 0.95) > OPEN_TARGET_MS) failures.push(`open p95 ${percentile(os, 0.95).toFixed(0)} ms > ${OPEN_TARGET_MS} ms`)
    }
    stack.pids.forEach((_, i) => {
      const b = baseline[i]
      const a = after[i]
      const before = statsBefore[i]
      if (!a || !b || !before) return
      const perInstance = Math.ceil(CLIENTS / stack.instances)
      const budget = 10 * stateBytes + perInstance * 2 ** 20
      const cores = (a.cpuSeconds - b.cpuSeconds) / runSeconds
      const m1 = memAfter[i]
      const m0 = memClosed[i]
      const used = m0 && m1 ? kept(m1) - kept(m0) : null
      console.log(
        `  instance ${i + 1}: memory for the open document and ${perInstance} connections ${used === null ? '?' : `${mb(used)}${stateBytes >= 64 * 1024 && used > 0 ? ` (${(used / stateBytes).toFixed(1)} × its CRDT state)` : ''}`} (heap and buffers after a full GC, open less closed; budget 10 × CRDT state ${mb(stateBytes)} + 1 MiB × ${perInstance} = ${mb(budget)}); ` +
          `RSS ${mb(before.rssBytes)} after the warm-up, peak ${mb(peakRss[i] ?? 0)}${m1 && m0 ? `, ${mb(m1.rssBytes)} open and ${mb(m0.rssBytes)} closed after a GC` : ''}; CPU ${cores.toFixed(2)} cores (target < 1)`,
      )
      if (used !== null && used > budget) failures.push(`instance ${i + 1}: memory ${mb(used)} > ${mb(budget)}`)
      if (cores >= 1) failures.push(`instance ${i + 1}: ${cores.toFixed(2)} cores`)
    })
    console.log(`  ${failures.length === 0 ? 'every target met' : `MISSED: ${failures.join('; ')}`} (${Math.round((Date.now() - started) / 1000)} s in all)`)
  } finally {
    await stack.close()
  }
  return failures.length === 0 ? 0 : 1
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(`collab-load failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
