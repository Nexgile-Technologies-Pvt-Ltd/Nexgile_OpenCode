/**
 * SOU-5: the rules are put to what may be their reason, without a model (`@nexgile/spec-model/rule-reasons`): at most five wishes each,
 * and only what is new waits for an agent. Asked about is
 *
 * - a rule that was never compared, or that has other words since;
 * - a ticket or change request that is new or has other words, when it is among the five nearest of a rule.
 *
 * With them go the ones that fit the rule so far, so that a new ticket which took an older one back is seen beside it. What a person kept or
 * refused is never asked about again, and a rule whose reason a person kept is not compared any more.
 *
 * It is worked out outside of a transaction, a few rules at a time, so that a big project holds nobody up, and written in one.
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_FIT } from '@nexgile/spec-model/rule-reasons-prompt'
import { RULE_REASON_LIMITS, wishIndex, type RuleToExplain } from '@nexgile/spec-model/rule-reasons'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { trackersOf } from '../../trackers/store.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { checkableRules, type CheckableRule } from '../rule-certainty.ts'
import type { RuleReasonsEnv } from './env.ts'
import { deletePairs, pairsOf, putPairs, readCheck, ruleRows, wishesToRead, writeCheck, writeParts, writeRules, type CheckRow, type PairRow, type RuleRow } from './store.ts'
import { comparedWishes } from './wishes.ts'

/** Rules that are looked up before others get their turn. */
const AT_ONCE = 20

/** The files that the lines of each rule are in (`<connection>:<path>`), by the rule's document and place, and the titles of the features. */
export async function placesOfRules(tx: OrgTx, documentIds: readonly string[]): Promise<{ files: Map<string, string[]>; titles: Map<string, string> }> {
  const ids = uuidArray([...documentIds])
  const rows = await tx.named('specs.rule_reasons.files_of_rules')<{ at: string; files: string[] }>`
    select s.document_id || ' ' || s.anchor as at, array_agg(distinct x.repository_id || ':' || coalesce(case when x.state = 'changed' then x.now_path end, x.path)) as files
    from requirement_sources s join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id
    where s.org_id = ${tx.orgId} and s.document_id = any(${ids}::uuid[]) and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
      and x.repository_id is not null and x.state <> 'wrong' group by s.document_id, s.anchor`
  const titles = await tx.named('specs.rule_reasons.titles')<{ id: string; title: string }>`select id, title from spec_documents where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
  return { files: new Map(rows.map((r) => [r.at, r.files])), titles: new Map(titles.map((t) => [t.id, t.title])) }
}

export function ruleToExplain(rule: Pick<CheckableRule, 'id' | 'documentId' | 'anchor' | 'text' | 'heading'>, places: Awaited<ReturnType<typeof placesOfRules>>, row: Pick<RuleRow, 'commits' | 'since'> | undefined): RuleToExplain {
  return {
    id: rule.id,
    text: rule.text,
    feature: [places.titles.get(rule.documentId) ?? '', rule.heading ?? ''].filter(Boolean).join(', '),
    files: rule.anchor === null ? [] : (places.files.get(`${rule.documentId} ${rule.anchor}`) ?? []),
    commits: row?.commits ?? null,
    since: row?.since ?? null,
  }
}

export interface Ranked {
  pairs: Array<Pick<PairRow, 'ruleId' | 'wishId' | 'score' | 'words' | 'files' | 'lines' | 'days' | 'ruleKey' | 'wishDigest'>>
  /** Pairs of before that say nothing about the rule of today. */
  old: string[]
  rules: RuleRow[]
}

/** What an agent has to be asked about, from everything that is there and what was said of it before. */
export async function rank(
  rules: ReadonlyArray<Pick<CheckableRule, 'id' | 'documentId' | 'anchor' | 'text' | 'textKey' | 'evidenceKey' | 'heading'>>,
  places: Awaited<ReturnType<typeof placesOfRules>>,
  compared: ReturnType<typeof comparedWishes>,
  digests: ReadonlyMap<string, string>,
  known: { rules: ReadonlyMap<string, RuleRow>; pairs: readonly PairRow[] },
  at: Date,
): Promise<Ranked> {
  const index = wishIndex(compared.wishes)
  const there = new Set(compared.wishes.map((w) => w.id))
  const pairsOfRule = Map.groupBy(known.pairs, (p) => p.ruleId)
  const out: Ranked = { pairs: [], old: [], rules: [] }
  for (const [i, rule] of rules.entries()) {
    if (i % AT_ONCE === AT_ONCE - 1) await new Promise((resolve) => setImmediate(resolve))
    const row = known.rules.get(rule.id)
    const mine = pairsOfRule.get(rule.id) ?? []
    const base: RuleRow = { ruleId: rule.id, documentId: rule.documentId, textKey: rule.textKey, evidenceKey: row?.evidenceKey ?? null, commits: row?.commits ?? null, since: row?.since ?? null, tries: 0, rankedAt: at, lookedAt: row?.lookedAt ?? null }
    if (mine.some((p) => p.decision === 'kept')) {
      out.rules.push({ ...base, lookedAt: base.lookedAt ?? at })
      out.old.push(...mine.filter((p) => p.waits && p.fit === null && p.decision === null).map((p) => p.id))
      continue
    }
    const decided = new Set(mine.filter((p) => p.decision !== null).map((p) => p.wishId))
    const near = index
      .candidatesOf(ruleToExplain(rule, places, row), { most: RULE_REASON_LIMITS.candidates + decided.size })
      .filter((c) => !decided.has(c.wish))
      .slice(0, RULE_REASON_LIMITS.candidates)
    const before = new Map(mine.map((p) => [p.wishId, p]))
    const isSame = (p: PairRow | undefined, wish: string) => p !== undefined && p.fit !== null && p.ruleKey === rule.textKey && p.wishDigest === digests.get(wish)
    const isNew = near.filter((c) => !isSame(before.get(c.wish), c.wish))
    // of the words that the rule had before nothing is left to say, but what was the reason stays to be seen until an agent said more
    const undecided = mine.filter((p) => p.decision === null)
    const candidates = new Set(near.map((c) => c.wish))
    out.old.push(...undecided.filter((p) => (p.fit === null || p.ruleKey !== rule.textKey) && !candidates.has(p.wishId) && !(p.fit !== null && p.fit >= RULE_FIT.maybe && isNew.length > 0)).map((p) => p.id))
    const isOther = undecided.some((p) => p.fit !== null && p.fit >= RULE_FIT.maybe && there.has(p.wishId) && digests.get(p.wishId) !== p.wishDigest)
    if (isNew.length === 0 && !isOther) {
      out.rules.push({ ...base, lookedAt: base.lookedAt ?? at })
      continue
    }
    const pair = (c: (typeof near)[number]) => ({ ruleId: rule.id, wishId: c.wish, score: c.score, words: c.words, files: c.files, lines: c.lines, days: c.days, ruleKey: rule.textKey, wishDigest: digests.get(c.wish)! })
    out.pairs.push(...isNew.map(pair))
    // those that fit so far are read beside the new ones, also when others are nearer by now
    for (const p of undecided) {
      if (p.fit === null || p.fit < RULE_FIT.maybe || !there.has(p.wishId) || isNew.some((c) => c.wish === p.wishId)) continue
      const c = near.find((n) => n.wish === p.wishId) ?? index.candidatesOf(ruleToExplain(rule, places, row), { among: new Set([p.wishId]) })[0]
      out.pairs.push(c ? pair(c) : { ...p, ruleKey: rule.textKey, wishDigest: digests.get(p.wishId) ?? p.wishDigest })
    }
    out.rules.push(base)
  }
  return out
}

/** Works out what waits for an agent, and has the comparison go on with it. */
export async function rankRules(env: RuleReasonsEnv, orgId: string, check: CheckRow, who: { userId: string }): Promise<void> {
  const { projectId } = check
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId: who.userId, name: `specs.rule_reasons.${name}` })
  const read = await inOrg('rank_read', async (tx) => {
    const rules = await checkableRules(tx, projectId)
    const repositories = new Map((await projectRepositories(tx, projectId)).map((r) => [r.id, r.fullName]))
    return {
      rules,
      places: await placesOfRules(tx, [...new Set(rules.map((r) => r.documentId))]),
      wishes: await wishesToRead(tx, projectId),
      trackers: await trackersOf(tx, projectId),
      repositories,
      known: { rules: await ruleRows(tx, projectId), pairs: await pairsOf(tx, projectId) },
    }
  })
  const compared = comparedWishes(read.wishes, read.trackers, read.repositories)
  const at = new Date(env.now())
  const ranked = await rank(read.rules, read.places, compared, new Map(read.wishes.map((w) => [w.id, w.digest])), read.known, at)
  await inOrg('rank_write', async (tx) => {
    const now = await readCheck(tx, { id: check.id }, { lock: true })
    if (now?.state !== 'reading' || now.reading !== check.reading) return
    await writeParts(tx, projectId, compared.parts)
    await deletePairs(tx, ranked.old)
    await writeRules(tx, projectId, ranked.rules)
    await putPairs(tx, projectId, ranked.pairs, at)
    await writeCheck(tx, { ...now, state: 'running' }, at)
  })
  env.logger.info('Reasons of rules: what is new waits for an agent', { event: 'specs.rule_reasons.ranked', check_id: check.id, rules: read.rules.length, wishes: compared.wishes.length, pairs: ranked.pairs.length })
}
