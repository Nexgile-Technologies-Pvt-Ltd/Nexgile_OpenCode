/**
 * PRV-2 (#2477): a new version of the company map, or a new model of the organisation, is measured before it counts (docs/cloud/company-map-quality.md, "Before something new counts").
 *
 * 1. Whoever approves makes a version. When a question with a known answer was right until then, answers go on coming out of the version before (`newVersion` in gate-store.ts, in the same transaction).
 *    Another model of the organisation waits in the same way: `usualModel` gives the one that was measured.
 * 2. When nobody approved anything for a minute, or after ten at most, `company_map.measure_due` has the questions asked in the name of whoever approved last, out of their budget (`lookAtGates`).
 * 3. What was right and is not any more is asked once more, and then once more with what counted before (`goOnAsking`, work.ts): a model does not say the same each time, and what it gets wrong with the
 *    old map as well is not the fault of the new one.
 * 4. Nothing came out worse: it counts. Something did: what counted before goes on counting until somebody who may approve says yes (`letCount`), or approves something else, which is measured in its
 *    turn. Whoever may approve and sees one of these questions is told.
 *
 * **Nobody is kept waiting for what cannot be.** Without a model, without money, or when whoever approved may not ask the sources, the new version counts, and the page says that it was not measured and
 * why. An entry that somebody approved must not stay away because a provider is.
 * **What is stopped is stopped.** An entry that was outdated or taken out gives no number from that moment on, whatever waits (`stillCounts` in the store of the map).
 */
import type { OrgTx } from '@nexgile/db'
import type { MapGate } from '@nexgile/platform-client'
import { memberNow, peopleWho } from '../../authz/own-roles.ts'
import { chatConnection } from '../../modules/ai-settings/cowork.ts'
import { mayApprove, openSources } from '../access.ts'
import type { SignedIn } from '../people.ts'
import { headThatCounts, readHead, seenVersion } from '../store.ts'
import type { QualityEnv } from './env.ts'
import * as gates from './gate-store.ts'
import * as store from './store.ts'
import type { Audit, Looking } from './view.ts'
import { enqueue, mayMeasure } from './order.ts'

/** So long nobody approves anything before it is measured, and so long it waits at most while somebody goes on approving. */
export const RESTS_MS = 60_000
export const WAITS_MS = 10 * 60_000
/** So often it is looked whether the organisation has another model. Until then the one that was measured goes on answering (`usualModel`). */
const LOOKS_MS = 60_000

const newestModel = async (tx: OrgTx, userId: string): Promise<string | null> => (await chatConnection(tx, undefined, { userId }))?.model ?? null

/** What counted before, for a measurement that decides: a question that came out worse is held against it. Null: nothing waits, so nothing can be worse. */
export interface Before { version: number | null; at: string | null; model: string | null }
export async function beforeOf(tx: OrgTx, { id, model }: Pick<store.MeasureRow, 'id' | 'model'>): Promise<Before | null> {
  const gate = await gates.readGate(tx)
  // the programs alone count the same whatever the map says
  if (gate?.measureId !== id || model === null) return null
  const other = gate.model !== null && gate.model !== model ? gate.model : null
  if (gate.countsVersion === null && other === null) return null
  const { versionAt } = await headThatCounts(tx)
  return { version: gate.countsVersion, at: gate.countsVersion === null ? null : (versionAt ?? new Date(0)).toISOString(), model: other }
}

/** Every question of this measurement has a result. Whether some of them are asked once more, because they were right before. */
export async function asksAgain(tx: OrgTx, measure: store.MeasureRow): Promise<boolean> {
  const before = await beforeOf(tx, measure)
  return before !== null && (await gates.askAgain(tx, measure.id, before)) > 0
}

// ── by the clock ─────────────────────────────────────────────────────────────

export async function lookAtGates(env: QualityEnv, most: number): Promise<number> {
  const now = env.now()
  const due = await env.db.system('company_map.measure_due', (tx) => gates.gatesDue(tx, { restsSince: new Date(now - RESTS_MS), waitsSince: new Date(now - WAITS_MS), lookedBefore: new Date(now - LOOKS_MS) }), { name: 'map_gate.clock' })
  let begun = 0
  // each organisation once, and first who has the map: one without it stays due, and would stand before the others for good
  for (const orgId of [...new Set(due)].filter(env.mapOn).slice(0, most)) if (await env.db.withOrg(orgId, (tx) => lookAtGate(env, tx), { name: 'map_gate.look' })) begun += 1
  return begun
}

/** Begins to measure what is new and has rested, or lets it count when nobody can measure it. True: a measurement began. */
async function lookAtGate(env: QualityEnv, tx: OrgTx): Promise<boolean> {
  const gate = await gates.readGate(tx, { lock: true })
  if (!gate) return false
  const at = new Date(env.now())
  await gates.lookedAt(tx, at)
  const decides = gate.measureId === null ? null : await store.measureById(tx, gate.measureId)
  // work.ts goes on with it, and decides in the transaction in which it ends
  if (decides?.state === 'waiting') return false
  const standing = gate.personId === null ? null : await memberNow(tx, gate.personId)
  const model = gate.personId === null ? null : await newestModel(tx, gate.personId)
  if (gate.state !== 'waits') {
    const last = gate.state === 'worse' && decides ? decides.model : gate.model
    if (model === null || model === last) return false
    // somebody chose the model of before again, and nothing else is new
    if (model === gate.model && gate.countsVersion === null) await gates.letAllCount(tx, { model, at })
    else await gates.waitsAgain(tx, at)
    return false
  }
  if (gate.touchedAt!.getTime() > at.getTime() - RESTS_MS && gate.since!.getTime() > at.getTime() - WAITS_MS) return false

  const unmeasured = async (why: gates.NotMeasured) => { await gates.letAllCount(tx, { model, why, at }); return false }
  if (!env.isOn(tx.orgId)) return unmeasured('off')
  if (!mayMeasure(standing)) return unmeasured('right')
  const personId = gate.personId!
  const open = await openSources(tx, { userId: personId, standing })
  const counts = await store.countQuestions(tx, open)
  if (counts.questions === 0) return unmeasured('question')
  if (model === null && counts.withPlan === 0) return unmeasured('model')
  const head = await readHead(tx)
  const id = Bun.randomUUIDv7()
  const isNew = await store.insertMeasure(tx, {
    id, why: gate.countsVersion === null && gate.model !== null && model !== null && model !== gate.model ? 'model' : 'version', personId, version: head.versionAt === null ? null : { number: head.version, at: head.versionAt }, model,
    timeZone: await gates.lastTimeZone(tx), at,
  })
  if (!isNew) {
    // this person measures already: that one decides when it asks the same, and else this waits for its end
    const other = await store.waitingOf(tx, personId)
    if (other && (other.version ?? 0) === head.version && other.model === model) await gates.measuredBy(tx, other.id)
    return false
  }
  const questions = await store.insertMeasured(tx, id, open, { onlyCounted: model === null })
  await gates.measuredBy(tx, id)
  await enqueue(env, tx, id, at)
  await env.audit.record({ orgId: tx.orgId, actor: { type: 'system', id: null }, action: 'company_map.measure_started', target: { type: 'company_map_measure', id }, outcome: 'success', details: { model: model?.slice(0, 200) ?? null, questions } }, tx)
  return true
}

// ── a measurement ends ───────────────────────────────────────────────────────

/** Somebody pressed Measure now while something waits. Theirs decides when it asks every question that the other one would. */
export async function joins(env: QualityEnv, tx: OrgTx, { viewer, open }: Looking, measure: { id: string; model: string | null }): Promise<void> {
  const gate = await gates.readGate(tx, { lock: true })
  if (!gate) return
  const isOther = gate.model !== null && measure.model !== null && measure.model !== gate.model
  if (gate.state === 'rest' && !isOther) return
  const decides = gate.measureId === null ? null : await store.measureById(tx, gate.measureId)
  if (decides?.state === 'waiting') return
  // what came out worse is not measured until it passes: only who may say yes has it decided once more
  if (gate.state === 'worse' && !mayApprove(viewer)) return
  if (gate.state === 'rest') await gates.waitsAgain(tx, new Date(env.now()))
  const isAll = (await store.countQuestions(tx, open)).questions === (await store.countAll(tx))
  if (!isAll && (gate.state === 'worse' || viewer.userId !== gate.personId)) return
  if (gate.state === 'worse') await gates.waitsAgain(tx, new Date(env.now()))
  await gates.measuredBy(tx, measure.id)
}

/** What comes of a measurement, in the transaction in which it ends. */
export async function decides(env: QualityEnv, tx: OrgTx, { id, person, model, version }: store.MeasureRow, { state, ended, at }: { state: Exclude<store.MeasureState, 'waiting'>; ended: store.MeasureRow['ended']; at: Date }): Promise<void> {
  const gate = await gates.readGate(tx, { lock: true })
  if (gate?.measureId !== id) {
    if (state === 'done' && person) await gates.keepModel(tx, { model, personId: person.id, at })
    return
  }
  const { all: worse } = await gates.worseOf(tx, id, tx.fragment`true`)
  const head = await readHead(tx)
  if (head.version > (version ?? 0)) {
    // something else came meanwhile, and is measured next: against this one, when it is not worse
    if (worse === 0 && state === 'done') await gates.letMeasuredCount(tx, { version: version ?? 0, model })
    else await gates.waitsAgain(tx, gate.touchedAt!)
    return
  }
  if (worse === 0) return gates.letAllCount(tx, { model, why: state !== 'done' ? ended : (await gates.someAway(tx, id)) ? 'broken' : null, at })
  await gates.saysWorse(tx)
  await env.audit.record({ orgId: tx.orgId, actor: { type: 'system', id: null }, action: 'company_map.version_waits', target: { type: 'company_map_measure', id }, outcome: 'success', details: { version: head.version, model: model?.slice(0, 200) ?? null, worse } }, tx)
  await tell(env, tx, id)
}

/** Whoever may approve, and sees one of the questions that came out worse, hears of it once. */
async function tell(env: QualityEnv, tx: OrgTx, measureId: string): Promise<void> {
  const gate = (await gates.readGate(tx))!
  for (const userId of await peopleWho(tx, 'company_map.approve')) {
    const standing = await memberNow(tx, userId)
    if (!standing) continue
    const open = await openSources(tx, { userId, standing })
    const shown = await gateView(tx, { viewer: { userId, standing, isPerson: true }, open }, gate)
    if (!shown || shown.worse === 0) continue
    await env.deps.notifier.notify(tx, {
      type: 'company_map.worse', orgId: tx.orgId, recipients: [userId], dedupeKey: `company_map.worse:${measureId}`, payload: { what: shown.version === null ? 'model' : 'version', worse: shown.worse },
    })
  }
}

// ── for people ───────────────────────────────────────────────────────────────

/** What waits, as somebody sees it. Null: nothing that they may know of. */
export async function gateView(tx: OrgTx, { viewer, open }: Looking, gate: gates.GateRow | null): Promise<MapGate | null> {
  if (!gate || gate.state === 'rest') return null
  const [head, counts] = [await readHead(tx), await headThatCounts(tx)]
  const [newest, before] = [await seenVersion(tx, open, head), await seenVersion(tx, open, counts)]
  // what changed is not for them: for them it is the same version
  const version = counts.waits && newest !== null && newest.at !== before?.at ? newest : null
  const usual = gate.model === null ? null : await newestModel(tx, viewer.userId)
  const model = usual !== null && usual !== gate.model ? usual : null
  if (version === null && model === null) return null
  const worse = gate.state === 'worse' && gate.measureId !== null ? await gates.worseOf(tx, gate.measureId, store.isSeen(tx, open)) : { seen: 0, all: 0 }
  return {
    state: gate.state, version, model, counts: { version: before, model: gate.model }, since: gate.since!.toISOString(), worse: worse.seen, hidesWorse: worse.all > worse.seen,
    mayLetCount: viewer.isPerson && mayApprove(viewer),
  }
}

/** Somebody who may approve says yes to what waits, although it was not measured to its end or came out worse. Takes the person who is signed in, as everything that lets an entry count does. */
export async function letCount(person: SignedIn, env: QualityEnv, tx: OrgTx, looking: Looking, seen: { version: string | null; model: string | null }, audit: Audit): Promise<'counts' | 'nothing_waits' | 'changed'> {
  if (person.userId !== looking.viewer.userId || !mayApprove(looking.viewer)) throw new Error('somebody else decides than the one who was asked')
  const gate = await gates.readGate(tx, { lock: true })
  const shown = await gateView(tx, looking, gate)
  if (!gate || !shown) return 'nothing_waits'
  if ((shown.version?.at ?? null) !== seen.version || shown.model !== seen.model) return 'changed'
  const at = new Date(env.now())
  const { all: worse } = gate.measureId === null ? { all: 0 } : await gates.worseOf(tx, gate.measureId, tx.fragment`true`)
  if (gate.measureId !== null) await store.endMeasure(tx, gate.measureId, null, { state: 'stopped', ended: 'person', at })
  await gates.letAllCount(tx, { model: shown.model ?? gate.model, why: gate.state === 'worse' ? null : 'person', at })
  const { version } = await readHead(tx)
  await env.audit.record({ orgId: tx.orgId, actor: { type: 'user', id: person.userId }, action: 'company_map.version_let_count', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...audit, details: { version, model: shown.model?.slice(0, 200) ?? null, worse } }, tx)
  return 'counts'
}
