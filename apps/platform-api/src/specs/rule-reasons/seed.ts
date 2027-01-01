/**
 * A made-up comparison for the browser tests of SOU-5 and for pictures: wishes, how well they fit the rules of a project, and what people
 * said of them, as the service leaves them, without an agent. Development and test only (`scripts/seed-rule-reasons.ts` refuses any other
 * `NEXGILE_ENV`). A second run replaces the numbers of the same pairs.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { checkableRules } from '../rule-certainty.ts'
import type { SeedRuleReasons, SeedWish } from './seed-form.ts'
import { answerPairs, compareKey, insertCheck, pairsOf, putChanges, putPairs, putRequests, putTickets, readCheck, writeCheck, writeRules, type WishRow } from './store.ts'

const digestOf = (text: string) => new Bun.CryptoHasher('md5').update(text).digest('hex')

export async function seedRuleReasons(tx: OrgTx, { projectId, startedBy, at, ...given }: SeedRuleReasons & { projectId: string; startedBy: string; at: Date }): Promise<{ rules: number; wishes: number; reasons: number }> {
  await syncProjectRules(tx, projectId, at)
  const rules = await checkableRules(tx, projectId)
  const wishes = await wishRows(tx, projectId, given.wishes)
  for (const [kind, put] of [['ticket', putTickets], ['request', putRequests], ['change', putChanges]] as const) await put(tx, projectId, wishes.filter((w) => w.kind === kind), at)
  const ids = await tx.named('specs.rule_reasons.seed_wishes')<{ id: string; digest: string }>`select id, digest from rule_wishes where org_id = ${tx.orgId} and project_id = ${projectId}`
  const idOf = new Map(ids.map((w) => [w.digest, w.id]))

  const waiting = new Set(given.waiting)
  /** The lines of a rule were changed last when the work of its first reason with files was done, and so many days later. */
  const sinceOf = (ref: string | null): string | null => {
    const work = given.reasons.find((p) => p.rule === ref && p.days !== undefined)
    const done = work && given.wishes[work.wish]?.done
    return done ? new Date(Date.parse(done) + work.days! * 86_400_000).toISOString().slice(0, 10) : null
  }
  await writeRules(tx, projectId, rules.filter((r) => r.ref === null || !waiting.has(r.ref)).map((r) => ({ ruleId: r.id, documentId: r.documentId, textKey: r.textKey, evidenceKey: r.evidenceKey, commits: null, since: sinceOf(r.ref), tries: 0, rankedAt: at, lookedAt: at })))
  const byRef = new Map(rules.map((r) => [r.ref, r]))
  const pairs = given.reasons.map((p) => {
    const [rule, wish] = [byRef.get(p.rule), wishes[p.wish]]
    if (!rule || !wish) throw new ApiError('not_found', `There is no rule ${p.rule} or no wish ${p.wish}.`)
    return { ...p, ruleId: rule.id, wishId: idOf.get(wish.digest)!, ruleKey: rule.textKey, wishDigest: wish.digest, repository: wish.repositoryId ?? projectId }
  })
  await putPairs(tx, projectId, pairs.map((p) => ({ ruleId: p.ruleId, wishId: p.wishId, score: p.fit / 100, words: p.words ?? [], files: (p.files ?? []).map((f) => `${p.repository}:${f}`), lines: p.lines ?? false, days: p.days ?? null, ruleKey: p.ruleKey, wishDigest: p.wishDigest })), at)
  const rowOf = new Map((await pairsOf(tx, projectId)).map((r) => [`${r.ruleId} ${r.wishId}`, r.id]))
  await answerPairs(tx, pairs.map((p) => ({ id: rowOf.get(`${p.ruleId} ${p.wishId}`)!, fit: p.fit, words: p.words ?? [], quote: p.quote ?? null, ruleKey: p.ruleKey, wishDigest: p.wishDigest })), at)
  const decided = pairs.flatMap((p) => (p.decision ? [{ id: rowOf.get(`${p.ruleId} ${p.wishId}`)!, decision: p.decision }] : []))
  if (decided.length > 0) {
    await tx.named('specs.rule_reasons.seed_decided')`
      update rule_reason_pairs p set decision = n.decision, decided_by = ${startedBy}::uuid, decided_at = ${at} from jsonb_to_recordset(${decided}::jsonb) as n(id uuid, decision text) where p.org_id = ${tx.orgId} and p.id = n.id`
  }

  await insertCheck(tx, { id: Bun.randomUUIDv7(), projectId, budgetUsd: given.budgetUsd ?? 2, follows: false, startedBy }, at)
  const check = (await readCheck(tx, { projectId }, { lock: true }))!
  const pause = given.pause ?? null
  await writeCheck(tx, { ...check, state: pause ? 'paused' : 'done', pause, budgetUsd: given.budgetUsd ?? check.budgetUsd, spentUsd: given.spentUsd ?? 0.01, turn: 'over', readKey: await compareKey(tx, projectId), readAt: at, endedAt: pause ? null : at }, at)
  return { rules: rules.length, wishes: wishes.length, reasons: pairs.length }
}

/** The wishes as rows: each leads to a ticket, a file or a repository that the project has. */
async function wishRows(tx: OrgTx, projectId: string, wishes: readonly SeedWish[]): Promise<WishRow[]> {
  const tickets = await tx.named('specs.rule_reasons.seed_tickets')<{ id: string; key: string; title: string }>`
    select i.id, i.key, i.title from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id where i.org_id = ${tx.orgId} and t.project_id = ${projectId} order by i.key`
  const files = await tx.named('specs.rule_reasons.seed_files')<{ id: string; name: string }>`select id, name from knowledge_files where org_id = ${tx.orgId} and project_id = ${projectId} order by name, id`
  const repositories = await tx.named('specs.rule_reasons.seed_repositories')<{ id: string }>`select id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId} order by id`
  return wishes.map((w, n) => {
    const ticket = w.ticket === undefined ? undefined : tickets.find((t) => t.key === w.ticket)
    const file = w.file === undefined ? undefined : files.find((f) => f.name === w.file)
    const repository = w.repository === undefined ? undefined : repositories[w.repository]
    if (!ticket && !file && !repository) throw new ApiError('not_found', `The project has no ticket, file or repository for wish ${n}.`)
    const name = w.name ?? ticket?.key ?? `CR-${n + 1}`
    const title = w.title ?? ticket?.title ?? ''
    return {
      id: Bun.randomUUIDv7(),
      kind: ticket ? 'ticket' : file ? 'request' : 'change',
      trackerItemId: ticket?.id ?? null,
      fileId: file?.id ?? null,
      repositoryId: repository?.id ?? null,
      key: repository ? new Bun.CryptoHasher('sha1').update(`${projectId} ${name} ${title}`).digest('hex') : (ticket?.key ?? name),
      name,
      title,
      body: ticket ? '' : title,
      section: null,
      outcome: w.outcome ?? 'done',
      askedOn: w.on ?? null,
      doneOn: w.done ?? null,
      digest: digestOf(`${projectId} ${name} ${title}`),
      requestNumber: null,
      url: w.url ?? null,
      named: [],
      files: [],
    }
  })
}
