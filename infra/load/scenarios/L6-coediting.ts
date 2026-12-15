/**
 * L6, co-editing (OPS-08 step 3, SPC-02): 200 documents with 10 editors each and 5 documents with 25, every editor
 * making one edit a second for 30 minutes. An edit reaches every other editor of its document within 500 ms (p95),
 * and at the end every client holds the same document as the server.
 *
 * Each editor is the web app's own provider on a WebSocket of its own (driver/coediting.ts), signed in as a load
 * person with editor rights on the `LOADC` project. Every editor owns one line of its document and rewrites it once
 * a second (open-loop: an editor whose last edit is still in its socket edits anyway, as a person keeps typing); the
 * editors' first edits are spread over the first second so they do not all land on the same millisecond.
 *
 * - **Propagation** is timed in the driver from the edit to the last other editor holding it. An edit that has not
 *   reached every editor 15 s after the load ends is lost, and the percentiles are then not measured. The server's
 *   own `specs_collab_propagation_seconds` p95 is read from OPS-04's store beside it, and the driver's event loop lag
 *   is recorded, so a slow driver shows as such.
 * - **Convergence**: each document gets a fresh client at the end (the server's copy); every editor's Markdown and
 *   state vector must hash like it (`coediting.diverged_clients`). The stored Markdown copy (SPC-02's materializer,
 *   2 s after the last update) is compared too.
 *
 * Local runs scale the documents (`--scale 0.05`: 10 documents of 10 editors and 1 of 25, 125 editors). Staging needs
 * the load people on the account server and the load generators (#580 A).
 */
import { cleanCoeditTarget, docHash, EditTracker, ensureCoeditTarget, linesIn, openEditor, peopleFor, personFor, rewriteLine, seedLines, untilSynced, type CoeditDocument, type CoeditTarget, type Editor } from '../driver/coediting.ts'
import { ensureLoadPeople, localOrgs, localStack, signInAll } from '../driver/local.ts'
import { paced, type PaceOutcome } from '../driver/pace.ts'
import { metric, Samples, Tally } from '../driver/stats.ts'
import { QUERIES, type Window } from '../driver/store.ts'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '@nexgile/spec-editor'
import { call } from '../../tests/isolation/helpers/http.ts'
import type { Scenario, ScenarioContext, ScenarioRun } from './types.ts'

/** The most collaboration sockets one load person holds (SPC-02 allows 20 per person and instance). */
export const SOCKETS_PER_PERSON = 10
/** Load people there are (load-0001 … load-0200, as on the account server's staging client). */
export const LOAD_PEOPLE = 200
export const EDITS_PER_EDITOR_PER_SECOND = 1

export function planL6(scale: number) {
  const documentsOf10 = Math.max(1, Math.round(200 * scale))
  const documentsOf25 = Math.max(1, Math.round(5 * scale))
  return {
    documentsOf10,
    documentsOf25,
    documents: documentsOf10 + documentsOf25,
    editors: documentsOf10 * 10 + documentsOf25 * 25,
    editsPerEditorPerSecond: EDITS_PER_EDITOR_PER_SECOND,
  }
}

/** The editors of each document, the large documents first. */
export function editorsPerDocument(plan: { documentsOf10: number; documentsOf25: number }): number[] {
  return [...Array.from({ length: plan.documentsOf25 }, () => 25), ...Array.from({ length: plan.documentsOf10 }, () => 10)]
}

/** Measures how late the driver's own timers run (every 50 ms), so a busy driver is visible in the result. */
export function loopLag(): { stop(): Samples } {
  const lag = new Samples()
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    lag.add(Math.max(0, now - last - 50))
    last = now
  }, 50)
  return {
    stop: () => {
      clearInterval(timer)
      return lag
    },
  }
}

export const L6: Scenario = {
  id: 'L6',
  title: 'Co-editing',
  defaultDurationSeconds: { local: 120, staging: 1800 },
  plan: planL6,
  async run(ctx: ScenarioContext): Promise<ScenarioRun> {
    const plan = planL6(ctx.scale)
    return coediting(ctx, editorsPerDocument(plan), plan)
  },
}

/**
 * Which share of a larger co-editing run this one is (GA runs its documents in several processes): its first
 * document's place among all of them and the editors before it, so documents keep their organisation and editors
 * their person, and how many people all of them share.
 */
export interface CoeditShare {
  firstDocument: number
  firstEditor: number
  people: number
}

/**
 * Editors on documents, `perDoc` editors on each, one edit a second each: L6's run, and GA's co-editing part (50
 * editors per document), whose processes each run a `share` of the documents. The run's propagation times are in
 * `samples`, so the shares' percentiles can be taken together.
 */
export async function coediting(ctx: ScenarioContext, perDoc: readonly number[], plan: Record<string, number>, share?: CoeditShare): Promise<ScenarioRun> {
  if (ctx.env !== 'local') throw new Error('co-editing in staging needs the load people on the account server and the load generators (#580 A)')
  const stack = localStack()
  const orgs = await localOrgs(stack.target)
  const peopleCount = share?.people ?? peopleFor(perDoc, SOCKETS_PER_PERSON, LOAD_PEOPLE)
  const emails = await ensureLoadPeople(stack, peopleCount, ctx.log)
  const people = await signInAll(stack.target, emails)
  const problems = new Tally()
  const runLabel = `${new Date().toISOString().slice(0, 19)}${share ? ` from ${share.firstDocument + 1}` : ''}`

  // Documents round robin over the organisations
  const orgOf = (d: number) => ((share?.firstDocument ?? 0) + d) % orgs.length
  const counts = orgs.map((_, i) => perDoc.filter((_, d) => orgOf(d) === i).length)
  const targets: CoeditTarget[] = []
  const editors: Editor[][] = []
  const readers: Editor[] = []
  try {
    for (const [i, org] of orgs.entries()) targets.push(await ensureCoeditTarget(stack.target, org, people, counts[i]!, runLabel))
    const taken = orgs.map(() => 0)
    const docs: CoeditDocument[] = perDoc.map((_, d) => targets[orgOf(d)]!.documents[taken[orgOf(d)]!++]!)

    const propagation = new Samples()
    const tracker = new EditTracker((ms) => propagation.add(ms))
    // Open every editor; each update from the server is read for the lines it changed
    let start = share?.firstEditor ?? 0
    for (const [d, doc] of docs.entries()) {
      const list: Editor[] = []
      for (let i = 0; i < perDoc[d]!; i++) {
        const n = i + 1
        const person = people[personFor(start, i, people.length)]!
        list.push(
          openEditor(stack.target, doc, n, person, (changed) => {
            const at = performance.now()
            for (const text of changed) for (const [editor, seq] of linesIn(text)) if (editor !== n && seq > 0) tracker.seen(d, n, editor, seq, at)
          }),
        )
      }
      start += perDoc[d]!
      editors.push(list)
    }
    const all = editors.flat()
    const opened = performance.now()
    await untilSynced(all, 120_000)
    const syncedMs = performance.now() - opened
    // The first editor of each document writes every editor's line; everyone waits until they hold them all
    for (const [d, list] of editors.entries()) seedLines(list[0]!.provider.doc(), docs[d]!.kind, perDoc[d]!)
    const seededBy = Date.now() + 60_000
    for (;;) {
      const missing = editors.flatMap((list, d) => list.filter((e) => linesIn(e.provider.doc().getXmlFragment(SPEC_COLLAB_FIELD).toString()).size < perDoc[d]!))
      if (missing.length === 0) break
      if (Date.now() > seededBy) throw new Error(`${missing.length} editors never received their document's lines`)
      await Bun.sleep(100)
    }
    ctx.log(`co-editing: ${all.length} editors on ${docs.length} documents (${[...new Set(perDoc)].map((n) => `${perDoc.filter((x) => x === n).length} of ${n}`).join(', ')}) as ${people.length} people, 1 edit/s each for ${Math.round(ctx.durationMs / 1000)} s; all synced in ${Math.round(syncedMs)} ms`)

    const closesBefore = all.reduce((sum, e) => sum + e.closes.length, 0)
    const lag = loopLag()
    let sent = 0
    let notFound = 0
    const startAt = new Date()
    const loads: Array<Promise<PaceOutcome>> = []
    let k = 0
    for (const [d, list] of editors.entries()) {
      for (const e of list) {
        // spread the first edits over the first second
        const offset = Math.floor((k++ / all.length) * 1000)
        loads.push(
          Bun.sleep(offset).then(() =>
            paced({ ratePerSecond: EDITS_PER_EDITOR_PER_SECOND, durationMs: Math.max(1, ctx.durationMs - offset), maxInFlight: 1 }, async (i) => {
              const seq = i + 1
              const receivers = list.filter((r) => r !== e && r.status() === 'synced').map((r) => r.n)
              tracker.sent(d, e.n, seq, performance.now(), receivers)
              sent++
              if (!rewriteLine(e.provider.doc(), docs[d]!.kind, e.n, seq)) {
                notFound++
                problems.add('edit line missing', `document ${d + 1} editor ${e.n}`)
              }
            }),
          ),
        )
      }
    }
    const paces = await Promise.all(loads)
    const endAt = new Date()
    for (let waited = 0; tracker.outstanding > 0 && waited < 15_000; waited += 100) await Bun.sleep(100)
    const lost = tracker.outstanding
    if (lost > 0) problems.add('edits lost', `${lost} edits had not reached every editor of their document 15 s after the load ended`)
    const lagSummary = lag.stop().summary()
    const closes = all.flatMap((e) => e.closes).slice(closesBefore)
    for (const code of closes) problems.add('socket closed during the run', `close ${code}`)

    // Convergence: a fresh client per document holds the server's copy
    for (const [d, doc] of docs.entries()) readers.push(openEditor(stack.target, doc, 0, editors[d]![0]!.person, () => {}))
    await untilSynced(readers, 60_000)
    let diverged = 0
    const settleBy = Date.now() + 30_000
    for (;;) {
      diverged = 0
      for (const [d, list] of editors.entries()) {
        const reference = docHash(readers[d]!.provider.doc(), docs[d]!.kind)
        diverged += list.filter((e) => docHash(e.provider.doc(), docs[d]!.kind) !== reference).length
      }
      if (diverged === 0 || Date.now() > settleBy) break
      await Bun.sleep(500)
    }
    if (diverged > 0) problems.add('diverged clients', `${diverged} editors hold a document unlike the server's 30 s after the load ended`)
    // The stored Markdown copy, written 2 s after the last update
    let storedDiffers = docs.length
    const storedBy = Date.now() + 30_000
    while (storedDiffers > 0 && Date.now() < storedBy) {
      await Bun.sleep(1_000)
      storedDiffers = 0
      for (const [d, doc] of docs.entries()) {
        const res = await call(stack.target, doc.org.owner, 'GET', `/api/v1/orgs/${doc.org.id}/documents/${doc.id}/markdown`)
        if (res.status !== 200 || res.text.trim() !== yjsAdapter.toMarkdown(readers[d]!.provider.doc(), doc.kind).trim()) storedDiffers++
      }
    }
    if (storedDiffers > 0) problems.add('stored Markdown differs', `${storedDiffers} documents' stored Markdown is not the edited document 30 s after the load`)

    await ctx.settle()
    const w: Window = { start: startAt, end: new Date(endAt.getTime() + 15_000) }
    await ctx.server.read('coediting.propagation_server.p95_ms', QUERIES.collabPropagation(w, 0.95), w.end, (v) => v * 1000)
    await ctx.server.read('coediting.apply_server.p95_ms', QUERIES.collabApply(w, 0.95), w.end, (v) => v * 1000)
    await ctx.server.read('coediting.persist_server.p95_ms', QUERIES.collabPersist(w, 0.95), w.end, (v) => v * 1000)
    await ctx.server.read('coediting.rejected_server', QUERIES.collabRejected(w), w.end)
    await ctx.server.read('coediting.persist_failures_server', QUERIES.collabPersistFailures(w), w.end)
    await ctx.server.read('coediting.connections_server_max', QUERIES.collabConnectionsMax(w), w.end)
    await ctx.server.read('api.cpu_cores_max', QUERIES.apiCpuCores(w), w.end)
    await ctx.server.read('api.memory_max_bytes', QUERIES.apiMemoryMax(w), w.end)

    const p = propagation.summary()
    const achieved = paces.reduce((sum, x) => sum + x.achievedPerSecond, 0)
    return {
      load: plan,
      limits: { socketsPerPerson: SOCKETS_PER_PERSON, people: people.length, maxConnectionsPerDocument: Number(stack.env.SPECS_COLLAB_MAX_CONNECTIONS_PER_DOCUMENT || 100), maxConnectionsPerPerson: Number(stack.env.SPECS_COLLAB_MAX_CONNECTIONS_PER_PERSON || 20), messagesPerSecond: Number(stack.env.SPECS_COLLAB_MESSAGES_PER_SECOND || 60) },
      environment: { web: stack.target.web, project: 'LOADC', organisations: orgs.map((o) => o.slug).join(', ') },
      metrics: {
        'coediting.documents': docs.length,
        'coediting.editors': all.length,
        'coediting.synced_ms': Math.round(syncedMs),
        'coediting.edits_sent': sent,
        'coediting.edits_propagated': propagation.count,
        'coediting.edits_lost': lost,
        'coediting.edit_line_missing': notFound,
        'coediting.achieved_edits_per_second': Math.round(achieved * 100) / 100,
        'coediting.skipped_starts': paces.reduce((sum, x) => sum + x.skipped, 0),
        'coediting.propagation.p50_ms': lost === 0 ? metric(p.p50) : null,
        'coediting.propagation.p95_ms': lost === 0 ? metric(p.p95) : null,
        'coediting.propagation.p99_ms': lost === 0 ? metric(p.p99) : null,
        'coediting.propagation.max_ms': metric(p.max),
        'coediting.socket_closes': closes.length,
        'coediting.diverged_clients': diverged,
        'coediting.stored_differs': storedDiffers,
        'driver.loop_lag.p95_ms': metric(lagSummary.p95),
        'driver.loop_lag.max_ms': metric(lagSummary.max),
      },
      samples: { 'coediting.propagation': propagation.values },
      notes: problems.notes(),
    }
  } finally {
    for (const e of [...editors.flat(), ...readers]) e.provider.destroy()
    for (const t of targets) for (const p of await cleanCoeditTarget(stack.target, t).catch((error) => [String(error)])) ctx.log(`clean-up: ${p}`)
  }
}
