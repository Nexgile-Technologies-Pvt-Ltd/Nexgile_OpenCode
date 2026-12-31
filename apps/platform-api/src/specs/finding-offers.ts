/**
 * RVW-4: one press takes the change that a finding offers (docs/specs/comments.md#take-the-offered-change).
 *
 * The change of a finding (`offer`, or that of the other place it contradicts) becomes a suggestion that answers it: by the person who
 * pressed, with who wrote the finding as its source. So everything a suggestion is holds for it, and deciding it settles the finding or
 * leaves it open (suggestions.ts, `tellAnswered`).
 *
 * - One finding, one suggestion that waits: its thread is held while the suggestion is made, so of two presses the second one finds
 *   what the first one made.
 * - The change is written only where the words it was offered for still stand (`unchangedPassages`), checked in the change of the live
 *   document itself. Text that somebody writes at the same moment cannot come between.
 * - RVW-5: the answer that a person gave to a question about the finding goes the same way (`PickChange`).
 * - What contradicts a file of the project, such as a meeting's decision (KNW-4), and is changed to what the finding offers, rests on the
 *   words of that file: they become the source of the place that is changed (`itsSource`). Whoever may not open the file, or an
 *   organisation without the switch for sources, gets the change without one.
 * - Accepting at once is a decision like any other: by the right on the document that changes, all of one document together, and never on
 *   an approved document, which it would open again.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import type { CommentOffer, CommentSource, FindingKind, OfferReason, OfferSide, SPECS_OFFER_ROUTES, SuggestionSourceRef, TakeBackReason, TakenBack, TakenOffer } from '@nexgile/platform-client'
import { withoutTheirHeading, type CollabDocAdapter, type SpecAnchor, type SpecDocumentKind } from '@nexgile/spec-editor'
import { exactAnchorId, sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { documentActions, type SpecsAction } from './authz.ts'
import { readLiveDocument } from './collab/index.ts'
import { changeOf, type FindingChanges } from './comment-kinds.ts'
import { actorOf, OWN_AUDIT, sharedDocumentResource, WRITES } from './http.ts'
import { checkSourceTarget, SourceRefused, type CheckedSource, type SuggestedSources } from './requirement-sources.ts'
import { textBlocks, type LiveDoc } from './rule-ids.ts'
import { createWrittenSuggestion, decideSuggestions, offerWriter, SUGGESTION_CREATES, suggestionsEnv, takeBackAccepted, withdrawSuggestion, type SuggestionActor, type SuggestionsEnv } from './suggestions.ts'

/** RVW-5: the question that a suggestion answers, and which of the agent's answers it is; both null for the change of the finding itself. */
interface Answered {
  answerTo: string | null
  answer: string | null
}

export interface TakeInput {
  side: OfferSide
  accept: boolean
  /** Whether a change of this side that is there already is this one: a press a second time, or of somebody else. */
  isThis: (there: Answered & { id: string }) => boolean
}

export interface FindingRow extends FindingChanges {
  projectId: string
  kind: FindingKind | null
  status: 'open' | 'resolved'
  /** Who wrote it: the source of its change. */
  source: CommentSource | null
  sourceRef: SuggestionSourceRef | null
}

interface WaitingRow extends Answered {
  id: string
  documentId: string
  side: OfferSide | null
}

/** The change that goes into the text for a finding. */
export interface PickedChange {
  offer: Pick<CommentOffer, 'change' | 'text'>
  /** The person's own words, not written for the place by an agent. */
  ownWords?: boolean
  documentId: string
  anchor: SpecAnchor
  /** Where it comes from, which the suggestion says. */
  by: Pick<SuggestionActor, 'source' | 'sourceDetails'>
  /** It says something else by now than the person saw. */
  isRewritten: boolean
  /** The other findings that it settles. */
  settles?: readonly string[] | undefined
}
/** `hasOther`: another change for the finding waits. */
export type PickChange = (tx: OrgTx, finding: FindingRow, hasOther: boolean) => PickedChange | OfferReason | Promise<PickedChange | OfferReason>

/** The change that the finding itself offers for `side`. */
const itsOwn = (side: OfferSide, seen: string | undefined): PickChange => (_, finding) => {
  const change = changeOf(finding, side)
  if (!change) return 'no_offer'
  return { ...change, by: { source: finding.source ?? 'agent', sourceDetails: { ...(finding.sourceRef ?? {}) } }, isRewritten: seen !== undefined && seen !== change.offer.text }
}

/** To accept what waits, and nothing else: there is no change to write when it does not wait any more. */
const nothingNew: PickChange = (_tx, _finding, hasOther) => (hasOther ? 'other_waits' : 'not_waiting')

/** Holds the finding until the transaction ends. Not `for update`: the suggestion that is stored meanwhile names the thread, which only needs its key. */
async function holdFinding(tx: OrgTx, documentId: string, threadId: string, side: OfferSide): Promise<FindingRow | null> {
  // whose change it is: the first comment's, or that of the agent which was asked about it later (RVW-6)
  const offering = side === 'here' ? tx.fragment`id is distinct from t.offer_by, ` : tx.fragment``
  const rows = await tx.named('specs.offers.finding')<FindingRow>`
    select t.document_id as "documentId", d.project_id as "projectId", t.kind, t.anchor, t.status, t.offer, t.other, c.source, c.source_ref as "sourceRef"
    from spec_comment_threads t join spec_documents d on d.org_id = t.org_id and d.id = t.document_id
    left join lateral (select source, source_ref from spec_comments where org_id = t.org_id and thread_id = t.id order by ${offering}seq limit 1) c on true
    where t.org_id = ${tx.orgId} and t.id = ${threadId} and t.document_id = ${documentId}
    for no key update of t`
  return rows[0] ?? null
}

/** Also one in a document that is outside the person's part of the project: a finding has one change that waits, whoever asks. */
async function waitingFor(tx: OrgTx, threadId: string): Promise<WaitingRow | null> {
  const rows = await wholeProject(
    tx,
    () => tx.named('specs.offers.waiting')<WaitingRow>`
      select id, document_id as "documentId", source_ref->>'offer' as side, source_ref->>'answerTo' as "answerTo", source_ref->>'answer' as answer from spec_suggestions
      where org_id = ${tx.orgId} and answers_thread_id = ${threadId} and status = 'pending'
      order by created_at desc, id desc limit 1`,
  )
  return rows[0] ?? null
}

const refused = (threadId: string, reason: OfferReason, waiting?: WaitingRow): TakenOffer => ({ threadId, state: 'refused', reason, suggestionId: waiting?.id ?? null, documentId: waiting?.documentId ?? null })
const waits = (threadId: string, suggestionId: string, documentId: string): TakenOffer => ({ threadId, state: 'waits', reason: null, suggestionId, documentId })

/** The words of the file that the passage contradicts, as the source of what the finding offers instead; null for any other change. */
async function itsSource(env: SuggestionsEnv, tx: OrgTx, actor: SuggestionActor, orgId: string, finding: FindingRow, change: PickedChange): Promise<CheckedSource | null> {
  const { kind, projectId, documentId, offer, other } = finding
  if (kind !== 'contradicts' || other?.type !== 'file' || !other.quote || change.documentId !== documentId) return null
  // an answer in other words than the offered ones is somebody's own, and not what the file says
  if (change.offer.text !== offer?.text || change.offer.change !== offer.change) return null
  if (env.flagEnabled && !env.flagEnabled('specs.requirement_sources', { orgId, userId: actor.userId })) return null
  return checkSourceTarget(tx, { userId: actor.userId }, projectId, { kind: 'knowledge', fileId: other.fileId, quote: other.quote }).catch((err: unknown) => {
    // the file is gone, says it no more, or is not theirs to open: the change goes in as it is
    if (err instanceof SourceRefused) return null
    throw err
  })
}

/** What a source of the passage at `pos` is attached to: its criterion or rule, else the requirement or the heading above it. */
function sourcePlaceAt(live: LiveDoc, adapter: CollabDocAdapter, kind: SpecDocumentKind, pos: number): string | null {
  const { markdown, of } = textBlocks(live, adapter, kind)
  let line = 0
  let nearest = -1
  for (const [i] of markdown.split('\n').entries()) {
    const start = of(i)?.pos
    if (start === undefined || start > pos || start <= nearest) continue
    nearest = start
    line = i + 1
  }
  const above = sourceAnchorsOf(markdown, kind).filter((a) => a.line <= line)
  const holds = above.filter((a) => a.kind !== 'heading' && line <= a.endLine)
  // a feature's rule without an id is no place that a source can name, and its section is too much for one
  const place = holds.find((a) => a.kind === 'criterion') ?? holds.at(-1) ?? (kind === 'feature' ? undefined : above.findLast((a) => a.kind === 'heading'))
  return place ? exactAnchorId(place) : null
}

/** The suggestion of one finding: the one that waits for it already, or a new one. */
async function suggestOffer(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, threadId: string, { side, accept: quiet, isThis }: TakeInput, pick: PickChange): Promise<TakenOffer> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const finding = await holdFinding(tx, documentId, threadId, side)
      if (!finding) return refused(threadId, 'gone')
      if (finding.status === 'resolved') return refused(threadId, 'settled')
      const isTheirs = async (there: string, action: SpecsAction) => there === documentId || (await documentActions(tx, actor, there)).includes(action)
      const waiting = await waitingFor(tx, threadId)
      if (waiting && waiting.side === side && isThis(waiting) && (await isTheirs(waiting.documentId, 'document.suggest'))) return waits(threadId, waiting.id, waiting.documentId)
      const change = await pick(tx, finding, waiting !== null)
      // whoever may not open the document it waits in is not told which one that is
      const otherWaits = async () => refused(threadId, 'other_waits', waiting && (await isTheirs(waiting.documentId, 'document.read')) ? waiting : undefined)
      if (typeof change === 'string') return change === 'other_waits' ? otherWaits() : refused(threadId, change)
      const elsewhere = change.documentId !== documentId
      if (!(await isTheirs(change.documentId, 'document.suggest'))) return refused(threadId, 'may_not_suggest')
      if (waiting) return otherWaits()
      if (change.isRewritten) return refused(threadId, 'rewritten')
      const by: SuggestionActor = { ...actor, source: change.by.source, sourceDetails: { ...change.by.sourceDetails, offer: side } }
      const source = await itsSource(env, tx, actor, orgId, finding, change)
      const sources: { items: Array<SuggestedSources['items'][number]>; strict: boolean } = { items: [], strict: false }
      try {
        const made = await createWrittenSuggestion(env, by, orgId, change.documentId, {
          answersThreadId: threadId,
          settlesThreadIds: change.settles,
          quiet,
          write: (live, adapter, kind) => {
            const [at] = adapter.unchangedPassages(live, kind, [change.anchor])
            if (!at) return () => false
            const place = source && sourcePlaceAt(live, adapter, kind, at.from)
            if (place) sources.items = [{ anchor: place, checked: source }]
            return offerWriter(change.offer, at, change.ownWords)
          },
          sources,
        })
        return 'skipped' in made ? refused(threadId, 'changed') : waits(threadId, made.row.id, change.documentId)
      } catch (err) {
        if (err instanceof ApiError && err.code === 'limit_reached') return refused(threadId, 'full')
        // it was deleted in this moment
        if (err instanceof ApiError && err.code === 'not_found') return refused(threadId, elsewhere ? 'may_not_suggest' : 'gone')
        throw err
      }
    },
    { userId: actor.userId, name: 'specs.offers.take' },
  )
}

const NOT_ACCEPTED: ReadonlySet<string> = new Set(['document_locked', 'unavailable', 'conflict', 'suggestion_outdated'])

/** Accepts the suggestions that wait in one document, where the person may; the others stay as they are, with the reason. */
async function acceptThere(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, all: readonly TakenOffer[]): Promise<TakenOffer[]> {
  const place = await env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('specs.offers.document')<{ lock: string }>`select lock from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
      return { mayDecide: (await documentActions(tx, actor, documentId)).includes('suggestion.decide'), isApproved: rows[0]?.lock === 'approved' }
    },
    { userId: actor.userId, name: 'specs.offers.may_accept' },
  )
  const stays = (reason: OfferReason) => all.map((item) => ({ ...item, reason }))
  if (!place.mayDecide) return stays('may_not_accept')
  if (place.isApproved) return stays('approved')
  // what belongs to a section that is only suggested yet would stand alone in the document
  const early = new Set((await (env.readLiveDocument ?? readLiveDocument)(orgId, documentId, ({ doc, adapter, kind }) => withoutTheirHeading(adapter.read(doc, kind), new Set(all.map((item) => item.suggestionId!))))) ?? [])
  const waiting = all.flatMap((item) => (early.has(item.suggestionId!) ? [{ ...item, reason: 'text_waits' as const }] : []))
  const items = all.filter((item) => !early.has(item.suggestionId!))
  if (items.length === 0) return waiting
  try {
    const { decided } = await decideSuggestions(env, actor, orgId, documentId, { decision: 'accept', ids: items.map((item) => item.suggestionId!) })
    const accepted = new Set(decided.map((r) => r.id))
    return [...waiting, ...items.map((item) => (accepted.has(item.suggestionId!) ? { ...item, state: 'accepted' as const, reason: null } : { ...item, reason: 'not_accepted' as const }))]
  } catch (err) {
    // the suggestions are made, and wait
    if (err instanceof ApiError && NOT_ACCEPTED.has(err.code)) return stays(err.code === 'document_locked' ? 'approved' : 'not_accepted')
    throw err
  }
}

/** A finding that is settled already by the change of this side: the same press a second time, or of somebody else at this moment. */
async function settledAlready(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, item: TakenOffer, { side, isThis }: TakeInput): Promise<TakenOffer> {
  const rows = await env.db.withOrg(
    orgId,
    async (tx) => {
      const found = await tx.named('specs.offers.settled')<Answered & { id: string; documentId: string }>`
        select s.id, s.document_id as "documentId", s.source_ref->>'answerTo' as "answerTo", s.source_ref->>'answer' as answer from spec_comment_threads t join spec_suggestions s on s.org_id = t.org_id and s.id = t.settled_by
        where t.org_id = ${tx.orgId} and t.id = ${item.threadId} and t.document_id = ${documentId} and t.status = 'resolved' and s.status = 'accepted' and s.source_ref->>'offer' = ${side}`
      const isTheirs = found[0] !== undefined && isThis(found[0]) && (found[0].documentId === documentId || (await documentActions(tx, actor, found[0].documentId)).includes('document.read'))
      return isTheirs ? found : []
    },
    { userId: actor.userId, name: 'specs.offers.settled' },
  )
  return rows[0] ? { threadId: item.threadId, state: 'accepted', reason: null, suggestionId: rows[0].id, documentId: rows[0].documentId } : item
}

export function takeOffers(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, input: { threadIds: readonly string[]; texts?: readonly string[] | undefined; waiting?: readonly string[] | undefined; side: OfferSide; accept: boolean }): Promise<TakenOffer[]> {
  const { waiting } = input
  if (waiting) return takeChanges(env, actor, orgId, documentId, new Map(input.threadIds.map((id) => [id, nothingNew])), { side: input.side, accept: input.accept, isThis: (there) => waiting.includes(there.id) })
  const picks = new Map(input.threadIds.map((id, i) => [id, itsOwn(input.side, input.texts?.[i])]))
  return takeChanges(env, actor, orgId, documentId, picks, { side: input.side, accept: input.accept, isThis: (there) => there.answerTo === null })
}

/** Puts the change that is picked for each finding into the text, as one press does. */
export async function takeChanges(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, picks: ReadonlyMap<string, PickChange>, input: TakeInput): Promise<TakenOffer[]> {
  const items = new Map<string, TakenOffer>()
  for (const [threadId, pick] of picks) items.set(threadId, await suggestOffer(env, actor, orgId, documentId, threadId, input, pick))
  if (input.accept) {
    const waiting = [...items.values()].filter((item) => item.state === 'waits')
    for (const there of new Set(waiting.map((item) => item.documentId!))) {
      for (const item of await acceptThere(env, actor, orgId, there, waiting.filter((one) => one.documentId === there))) items.set(item.threadId, item)
    }
  }
  for (const item of items.values()) if (item.reason === 'settled' || item.reason === 'not_accepted') items.set(item.threadId, await settledAlready(env, actor, orgId, documentId, item, input))
  return [...items.values()]
}

/** Withdraws the suggestions that wait and undoes the accepted ones; their findings are as before the press. */
export async function takeBackOffers(env: SuggestionsEnv, actor: SuggestionActor, orgId: string, documentId: string, suggestionIds: readonly string[]): Promise<TakenBack['items']> {
  const ids = [...new Set(suggestionIds)]
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const rows = await tx.named('specs.offers.taken')<{ id: string; documentId: string; status: string; authorUserId: string | null }>`
        select s.id, s.document_id as "documentId", s.status, s.author_user_id as "authorUserId"
        from spec_suggestions s join spec_comment_threads t on t.org_id = s.org_id and t.id = s.answers_thread_id
        where s.org_id = ${tx.orgId} and s.id = any(${`{${ids.join(',')}}`}::uuid[]) and t.document_id = ${documentId}`
      const actions = new Map<string, readonly string[]>()
      for (const { documentId: there } of rows) if (!actions.has(there)) actions.set(there, await documentActions(tx, actor, there))
      return { rows: new Map(rows.map((r) => [r.id, r])), actions }
    },
    { userId: actor.userId, name: 'specs.offers.taken' },
  )
  const out = new Map<string, TakeBackReason | null>()
  const accepted = new Map<string, string[]>()
  for (const id of ids) {
    const row = found.rows.get(id)
    const actions = row ? found.actions.get(row.documentId)! : []
    if (!row || !actions.includes('document.read')) out.set(id, 'gone')
    else if (row.status === 'accepted') {
      if (actions.includes('suggestion.decide')) accepted.set(row.documentId, [...(accepted.get(row.documentId) ?? []), id])
      else out.set(id, 'not_yours')
    } else if (row.status !== 'pending') out.set(id, 'decided')
    else if (row.authorUserId !== actor.userId) out.set(id, 'not_yours')
    else {
      try {
        await withdrawSuggestion(env, actor, orgId, id)
        out.set(id, null)
      } catch (err) {
        // somebody decided it in this moment
        if (!(err instanceof ApiError && (err.code === 'already_decided' || err.code === 'suggestion_outdated'))) throw err
        out.set(id, 'decided')
      }
    }
  }
  for (const [there, theirs] of accepted) {
    try {
      const { undone, refused: left } = await takeBackAccepted(env, actor, orgId, there, theirs)
      for (const id of undone) out.set(id, null)
      for (const { id, reason } of left) out.set(id, reason)
    } catch (err) {
      if (!(err instanceof ApiError && err.code === 'document_locked')) throw err
      for (const id of theirs) out.set(id, 'approved')
    }
  }
  return ids.map((suggestionId) => {
    const reason = out.get(suggestionId) ?? null
    return { suggestionId, state: reason === null ? ('taken_back' as const) : ('refused' as const), reason }
  })
}

export function offerHandlers(deps: AppDeps): Handlers<typeof SPECS_OFFER_ROUTES> {
  const env = () => suggestionsEnv(deps)
  return {
    'specs.offers.take': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: SUGGESTION_CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { threadIds, texts, waiting, side = 'here', accept = false } = body
        return { items: await takeOffers(env(), actorOf(ctx), params.orgId, params.documentId, { threadIds, texts, waiting, side, accept }) }
      },
    },

    'specs.offers.takeBack': {
      authz: { action: 'specs.document.suggest', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return { items: await takeBackOffers(env(), actorOf(ctx), params.orgId, params.documentId, body.suggestionIds) }
      },
    },
  }
}
