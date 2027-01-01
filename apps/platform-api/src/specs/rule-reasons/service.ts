/**
 * SOU-5: starting and stopping a comparison, and what people say of the reasons (docs/specs/rule-evidence.md#why-the-rules-are-as-they-are).
 *
 * - `compare` reads what is new and has it compared, for at most this much money. While one is at work a second press changes nothing.
 * - `decide`: what a person says counts more than any number and is never asked again. **Keep as the reason** also writes the words that say
 *   why among the sources of the rule, where everything else that the rule rests on stands; taking it back, or saying that it does not fit,
 *   takes that source away again. Whoever says something else than somebody said meanwhile is told (409 `decided_meanwhile`).
 * - Audit entries and activity hold ids, codes and counts, never a title or a word.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompareRuleReasonsBody, DecideRuleReasonsBody, RuleReasonDecision, RuleReasons, RuleReasonsDecided } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { peopleOf } from '../parity/reads.ts'
import { attachSource, changeSource, checkSourceTarget, removeSource, SourceRefused, type CheckedSource } from '../requirement-sources.ts'
import { checkableRules } from '../rule-certainty.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { RuleReasonsEnv } from './env.ts'
import { said } from './events.ts'
import { queueGather } from './gather.ts'
import { reasonsOfRules, ruleReasons, shownWishes, type Viewer } from './read.ts'
import { askAgain, compareKey, insertCheck, readCheck, readRepositoriesAgain, writeCheck, type CheckRow } from './store.ts'
import { readAgain, worksByItself } from './work.ts'

export interface Who {
  principal: Principal
  actor: SpecsChangeActor
  orgId: string
  projectId: string
}
type ConflictReason = 'nothing_to_compare' | 'no_rules' | 'decided_meanwhile'
const conflict = (reason: ConflictReason, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** Compares what is new. */
export async function compare(tx: OrgTx, env: RuleReasonsEnv, who: Who, body: CompareRuleReasonsBody): Promise<void> {
  const { projectId, actor } = who
  const at = new Date(env.now())
  const known = await readCheck(tx, { projectId }, { lock: true })
  // a second press, or somebody else's: it happens once
  if (known && worksByItself(known)) return
  await syncProjectRules(tx, projectId, at)
  if ((await checkableRules(tx, projectId)).length === 0) throw conflict('no_rules', 'No feature of this project has a requirement yet.')
  const repositories = (await projectRepositories(tx, projectId)).filter((r) => !r.removed)
  const [there] = await tx.named('specs.rule_reasons.anything')<{ any: boolean }>`
    select exists (select 1 from tracker_projects where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'removing') or exists (select 1 from knowledge_files where org_id = ${tx.orgId} and (project_id = ${projectId} or project_id is null) and status = 'ready') as any`
  if (repositories.length === 0 && !there?.any) throw conflict('nothing_to_compare', 'Nothing is here to compare the requirements with: connect a ticket system or a repository, or add a file with change requests to Knowledge.')
  await refuseWhenNotReady(tx, projectId, env.hostedModel)
  await readRepositoriesAgain(tx, projectId, repositories.map((r) => r.id), at)
  const begin = { budgetUsd: body.budgetUsd, follows: body.follows, startedBy: actor.userId }
  if (!known) {
    const id = Bun.randomUUIDv7()
    // another press made it at the same moment
    if (!(await insertCheck(tx, { id, projectId, ...begin }, at))) return
    const made = (await readCheck(tx, { id }, { lock: true }))!
    await writeCheck(tx, { ...made, readKey: await compareKey(tx, projectId) }, at)
    await queueGather(tx, made, 'started')
    return said(tx, env.events, actor, made, 'started')
  }
  await askAgain(tx, projectId)
  await readAgain(env, tx, known, { ...begin, spentUsd: 0, startedAt: at, readKey: await compareKey(tx, projectId) }, 'again')
  await said(tx, env.events, actor, known, 'started')
}

/** Starts nothing more, and does not follow any more; an agent at work ends, and what it says counts. */
export async function stop(tx: OrgTx, env: RuleReasonsEnv, who: Who): Promise<void> {
  const check = await readCheck(tx, { projectId: who.projectId }, { lock: true })
  if (!check) throw new ApiError('not_found')
  if (!worksByItself(check) && !(check.state === 'paused') && !check.follows) return
  const next: CheckRow = { ...check, follows: false, ...(check.state === 'done' ? {} : { state: 'stopped' as const, pause: null, error: null }) }
  await writeCheck(tx, next, new Date(env.now()))
  if (next.state !== check.state) await said(tx, env.events, who.actor, check, 'stopped')
}

// ---- what people say ----

const DECIDED = { keep: 'kept', refuse: 'refused', take_back: null } as const satisfies Record<DecideRuleReasonsBody['decision'], RuleReasonDecision | null>
const CHANGE = { keep: 'kept', refuse: 'refused', take_back: 'taken_back' } as const

interface Said {
  id: string
  ruleId: string
  wishId: string
  documentId: string
  decision: RuleReasonDecision | null
  decidedBy: string | null
  sourceId: string | null
  quote: string | null
  trackerItemId: string | null
}

export async function decideReasons(env: RuleReasonsEnv, who: Who, viewer: Viewer, body: DecideRuleReasonsBody): Promise<RuleReasonsDecided> {
  const { projectId, orgId, actor } = who
  const to = DECIDED[body.decision]
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId: actor.userId, name: `specs.rule_reasons.${name}` })
  const wanted = new Map(body.pairs.map((p) => [`${p.ruleId.toLowerCase()} ${p.wishId.toLowerCase()}`, p]))
  const { pairs, changed } = await inOrg('decide', async (tx) => {
    // the rules that the person may read, with what is there for them
    const seen = await reasonsOfRules(tx, projectId, viewer, [...wanted.values()].map((p) => p.ruleId.toLowerCase()))
    const visible = new Set(seen.flatMap((r) => r.pairs.map((p) => `${r.ruleId} ${p.wish.id}`)))
    const rows = await tx.named('specs.rule_reasons.decide_lock')<Said>`
      select p.id, p.rule_id as "ruleId", p.wish_id as "wishId", p.document_id as "documentId", p.decision, p.decided_by as "decidedBy", p.source_id as "sourceId", p.quote, w.tracker_item_id as "trackerItemId"
      from rule_reason_pairs p join rule_wishes w on w.org_id = p.org_id and w.id = p.wish_id
      join jsonb_to_recordset(${[...wanted.values()].map((p) => ({ rule: p.ruleId, wish: p.wishId }))}::jsonb) as n(rule uuid, wish uuid) on n.rule = p.rule_id and n.wish = p.wish_id
      where p.org_id = ${tx.orgId} and p.project_id = ${projectId} order by p.id for update of p`
    const mine = rows.filter((r) => visible.has(`${r.ruleId} ${r.wishId}`))
    if (mine.length === 0) throw new ApiError('not_found', 'These reasons are not there any more: read the list again.')
    const other = mine.find((r) => {
      const saw = wanted.get(`${r.ruleId} ${r.wishId}`)!.seen
      return saw !== undefined && saw !== r.decision && r.decision !== to
    })
    if (other) {
      const by = (await peopleOf(tx, [other.decidedBy]))(other.decidedBy)
      throw conflict('decided_meanwhile', 'Somebody said something else about this reason meanwhile.', { ruleId: other.ruleId, wishId: other.wishId, decision: other.decision, by: by?.name ?? null })
    }
    const news = mine.filter((r) => r.decision !== to)
    if (news.length > 0) {
      const at = new Date(env.now())
      await tx.named('specs.rule_reasons.decide')`
        update rule_reason_pairs set decision = ${to}, decided_by = ${to === null ? null : actor.userId}::uuid, decided_at = ${to === null ? null : at}, updated_at = ${at}
        where org_id = ${tx.orgId} and id = any(${`{${news.map((n) => n.id).join()}}`}::uuid[])`
      const check = await readCheck(tx, { projectId })
      if (check) await said(tx, env.events, actor, check, CHANGE[body.decision], { rules: new Set(news.map((n) => n.ruleId)).size })
    }
    return { pairs: mine, changed: news.length }
  })

  const withoutSource: RuleReasonsDecided['withoutSource'] = []
  let sources = 0
  for (const pair of pairs) {
    const reason = await asDecided(env, who, inOrg, pair)
    if (reason === null) sources++
    else if (reason !== 'nothing') withoutSource.push({ ruleId: pair.ruleId, reason })
  }
  return { rules: await inOrg('decided', (tx) => reasonsOfRules(tx, projectId, viewer, pairs.map((p) => p.ruleId))), decided: changed, sources: to === 'kept' ? sources : 0, withoutSource }
}

type InOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => Promise<T>
type NoSource = RuleReasonsDecided['withoutSource'][number]['reason']

/** Why the source of a rule could not be written or taken away, for what a person can do something about. */
function whyNot(err: unknown): NoSource {
  if (err instanceof SourceRefused) return err.problem === 'anchor_not_found' || err.problem === 'anchor_repeated' ? 'no_place' : 'no_words'
  if (err instanceof ApiError) {
    if (err.code === 'document_locked' || err.code === 'forbidden') return 'document_locked'
    if (err.code === 'limit_reached') return 'full'
    if (err.code === 'feature_disabled') return 'off'
    if (err.code === 'not_found') return 'no_place'
  }
  throw err
}

/** How often somebody may say something else about a reason while its source is written. */
const TURNS = 5

/**
 * The source of the rule is there when the reason is kept, and only then. The words of a source are looked up and written after the decision is
 * stored, so somebody can have said something else meanwhile: what is decided is read again until the source is as it says. Null: it stands there.
 */
async function asDecided(env: RuleReasonsEnv, who: Who, inOrg: InOrg, pair: Said): Promise<NoSource | 'nothing' | null> {
  for (let turn = 0; turn < TURNS; turn++) {
    const [now] = await inOrg('decided_now', (tx) => tx.named('specs.rule_reasons.decided_now')<Pick<Said, 'decision' | 'sourceId'> & { isThere: boolean }>`
      select p.decision, p.source_id as "sourceId", s.id is not null as "isThere" from rule_reason_pairs p left join requirement_sources s on s.org_id = p.org_id and s.id = p.source_id and s.removed_at is null
      where p.org_id = ${tx.orgId} and p.id = ${pair.id}`)
    if (!now) return 'nothing'
    const isKept = now.decision === 'kept'
    if (isKept ? now.isThere : now.sourceId === null) return isKept ? null : 'nothing'
    const done = isKept ? await addSource(env, who, inOrg, pair) : await dropSource(env, who, inOrg, pair, now.sourceId!)
    if (done !== 'again') return done
  }
  return 'nothing'
}

/** Writes the words of a kept reason among the sources of its rule; null when they stand there already, because somebody named them by hand or presses at the same time. */
async function addSource(env: RuleReasonsEnv, who: Who, inOrg: InOrg, pair: Said): Promise<NoSource | 'again' | null> {
  const { projectId, orgId, actor, principal } = who
  const { anchor, wish } = await inOrg('source_read', async (tx) => {
    const rule = (await checkableRules(tx, projectId, [pair.documentId])).find((r) => r.id === pair.ruleId)
    return { anchor: rule?.anchor ?? null, wish: (await shownWishes(tx, [pair.wishId])).get(pair.wishId) }
  })
  if (!anchor || !wish) return 'no_place'
  const quote = pair.quote ?? wish.wish.title
  const date = wish.wish.done ?? wish.wish.on ?? new Date(env.now()).toISOString().slice(0, 10)
  /** What was written about it, where its words cannot be looked up again: a commit, or a sentence without a name that stood in it. */
  const told = (): CheckedSource => changeSource({ connectionId: wish.repositoryId, name: [wish.wish.name, wish.wish.title].filter(Boolean).join(' '), date, url: wish.wish.url, quote })
  try {
    const { source } = await attachSource(env.sources, principal, actor, orgId, pair.documentId, { anchor, suggestionId: null }, () =>
      Promise.resolve(async (tx, reader) => {
        if (wish.wish.kind === 'change') return told()
        try {
          if (wish.wish.kind === 'request') return await checkSourceTarget(tx, reader, projectId, { kind: 'knowledge', fileId: wish.wish.file!.id, quote })
          const [comment] = await tx.named('specs.rule_reasons.comment_of_quote')<{ number: number }>`
            select c.number from tracker_comments c join tracker_items i on i.org_id = c.org_id and i.id = c.item_id
            where c.org_id = ${tx.orgId} and c.item_id = ${pair.trackerItemId} and position(${quote} in c.body) > 0 and position(${quote} in i.title || E'\\n' || i.body) = 0 order by c.number limit 1`
          return await checkSourceTarget(tx, reader, projectId, { kind: 'ticket', ticket: wish.key, quote, ...(comment ? { comment: comment.number } : {}) })
        } catch (err) {
          // the words of a file that somebody may not open are nobody's to show
          if (err instanceof SourceRefused && wish.wish.kind === 'ticket') return told()
          throw err
        }
      }),
    )
    // written down whatever was decided meanwhile, so that it can go again with the decision
    await inOrg('source_keep', (tx) => tx.named('specs.rule_reasons.source_keep')`update rule_reason_pairs set source_id = ${source.id} where org_id = ${tx.orgId} and id = ${pair.id}`)
    return 'again'
  } catch (err) {
    // a second press at the same time, or somebody named it by hand
    if (err instanceof SourceRefused && err.problem === 'already_there') return null
    return whyNot(err)
  }
}

/** Takes the source away that keeping it wrote. */
async function dropSource(env: RuleReasonsEnv, who: Who, inOrg: InOrg, pair: Said, sourceId: string): Promise<NoSource | 'again'> {
  try {
    await removeSource(env.sources, who.principal, who.actor, who.orgId, pair.documentId, sourceId)
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'not_found')) return whyNot(err)
  }
  await inOrg('source_drop', (tx) => tx.named('specs.rule_reasons.source_drop')`update rule_reason_pairs set source_id = null where org_id = ${tx.orgId} and id = ${pair.id} and source_id = ${sourceId}`)
  return 'again'
}

export async function readReasons(tx: OrgTx, env: Pick<RuleReasonsEnv, 'now'>, projectId: string, viewer: Viewer): Promise<RuleReasons> {
  await syncProjectRules(tx, projectId, new Date(env.now()))
  return ruleReasons(tx, projectId, viewer)
}
