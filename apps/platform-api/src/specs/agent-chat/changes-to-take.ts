/**
 * BIG-3: the changes of pages that exist, which an agent proposed in a chat, beside the new pages of **Take over** (pages-to-take.ts). A card has its
 * places as text that stands there and text that it becomes; taking it over makes them suggestions of the page and accepts them.
 *
 * A change has a flag when somebody else wrote in the page in the last day: their words may say something else by now.
 */
import type { OrgTx } from '@nexgile/db'
import { TAKE_OVER_LIMITS as L, type AgentChatDocumentType, type AgentChatProposal, type PageFlag, type PageToTake, type PageToTakeState } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { flagsOfProposal } from '../flags/stored.ts'
import type { Sends } from '../page-sends/store.ts'

export type ChangeProposal = Extract<AgentChatProposal, { kind: 'suggestion' }>

export interface ProposedChange {
  /** Null: the chat was deleted. */
  chatId: string | null
  messageId: string
  isWriting: boolean
  userId: string | null
  proposal: ChangeProposal
}

export const isChange = (p: AgentChatProposal): p is ChangeProposal => p.kind === 'suggestion'

/** How long the words of somebody else on a page are new. */
export const EDITED_MS = 24 * 3_600_000

/** What a page is called on the list; a skill and a note of Knowledge are no page of it. */
const TYPES: Readonly<Record<string, AgentChatDocumentType>> = {
  requirements: 'spec', bugfix: 'spec', design: 'spec', tasks: 'spec', product: 'product', steering: 'steering', system_design: 'system_design', feature: 'feature',
}

export const pageTypeOf = (kind: string): AgentChatDocumentType | null => TYPES[kind] ?? null

interface TargetRow {
  id: string
  kind: string
  specId: string | null
  specSlug: string | null
  name: string | null
  title: string
}

async function targetsOf(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Map<string, TargetRow>> {
  const rows = await tx.named('specs.changes_to_take.targets')<TargetRow>`
    select d.id, d.kind, d.spec_id as "specId", s.slug as "specSlug", d.name, coalesce(s.title, d.title) as title from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Who else wrote in these pages in the last day, the last one of each page: typed since the last version, or in a version of that day. */
async function editorsOf(tx: OrgTx, userId: string, ids: readonly string[], now: Date): Promise<Map<string, string>> {
  const since = new Date(now.getTime() - EDITED_MS)
  const rows = await tx.named('specs.changes_to_take.editors')<{ id: string; name: string | null }>`
    select distinct on (w.document_id) w.document_id as id, u.display_name as name from (
      select x.document_id, x.actor_user_id as person, x.created_at as at from spec_document_updates x
        where x.org_id = ${tx.orgId} and x.document_id = any(${uuidArray(ids)}::uuid[]) and x.created_at > ${since} and x.source <> 'server' and x.actor_user_id is not null
      union all
      select d.id, a.person, d.text_changed_at from spec_documents d cross join lateral unnest(d.authors_since_version) a(person)
        where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.text_changed_at > ${since}
      union all
      select v.document_id, a.person, v.created_at from spec_document_versions v cross join lateral unnest(v.authors) a(person)
        where v.org_id = ${tx.orgId} and v.document_id = any(${uuidArray(ids)}::uuid[]) and v.created_at > ${since}
    ) w join users u on u.id = w.person
    where w.person <> ${userId} order by w.document_id, w.at desc`
  return new Map(rows.map((r) => [r.id, r.name ?? '']))
}

export async function peopleNamed(tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.pages_to_take.people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuidArray(wanted)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name ?? '']))
}

async function waitingOf(tx: OrgTx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('specs.changes_to_take.waiting')<{ id: string }>`
    select id from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status = 'pending'`
  return new Set(rows.map((r) => r.id))
}

const cut = (text: string, max: number): string => Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, max).join('')

/** The rows of the changes, in the order in which they were proposed, each with all its flags. */
export async function lookAtChanges(tx: OrgTx, userId: string, projectId: string, changes: readonly ProposedChange[], sends: Sends, now: Date): Promise<Array<{ page: PageToTake; flags: PageFlag[]; kind: string }>> {
  if (changes.length === 0) return []
  const ids = [...new Set(changes.map((c) => c.proposal.documentId))]
  const targets = await targetsOf(tx, projectId, ids)
  const [editors, waiting] = [await editorsOf(tx, userId, ids, now), await waitingOf(tx, changes.flatMap((c) => c.proposal.applied?.suggestionIds ?? []))]
  const names = await peopleNamed(tx, changes.map((c) => (c.userId === userId ? null : c.userId)))
  return changes.flatMap(({ chatId, messageId, isWriting, userId: owner, proposal }) => {
    const target = targets.get(proposal.documentId)
    const documentType = target ? pageTypeOf(target.kind) : 'feature'
    if (!documentType) return []
    const pending = (proposal.applied?.suggestionIds ?? []).filter((id) => waiting.has(id))
    const send = sends.of({ messageId, proposalId: proposal.id })
    const state: PageToTakeState = !target ? 'gone' : (owner !== userId && !send?.isToMe) || chatId === null ? 'not_yours' : pending.length > 0 ? 'text_waits' : proposal.applied ? 'taken' : isWriting ? 'writing' : 'waits'
    const isShown = state !== 'gone' && state !== 'not_yours'
    const editor = editors.get(proposal.documentId)
    const flags: PageFlag[] =
      state !== 'waits' && state !== 'text_waits' && state !== 'writing'
        ? []
        : [
            ...flagsOfProposal(proposal).map((f): PageFlag => ({ kind: f.kind, reason: 'said', anchor: f.anchor, text: cut(f.question, L.flagChars) })),
            ...(editor === undefined ? [] : [{ kind: 'unclear', reason: 'edited', anchor: null, text: cut(editor, L.flagChars) } satisfies PageFlag]),
          ]
    return [
      {
        kind: target?.kind ?? 'feature',
        flags,
        page: {
          chatId,
          messageId,
          proposalId: proposal.id,
          documentType,
          title: cut(target?.title ?? proposal.documentTitle ?? '', 200),
          summary: isShown ? proposal.summary : '',
          change: { documentId: proposal.documentId, places: proposal.changes.length },
          under: null,
          state,
          of: owner !== null && owner !== userId ? { id: owner, name: names.get(owner) ?? '' } : null,
          oneByOne: false,
          sent: send,
          created: target ? { type: documentType, id: target.id, specId: target.specId, specSlug: target.specSlug, name: target.name } : null,
          suggestionIds: pending,
          requirements: 0,
          criteria: 0,
          sources: 0,
          code: 0,
          checking: 0,
          isLookedAt: false,
          flag: flags[0] ?? null,
          flags: flags.length,
        },
      },
    ]
  })
}
