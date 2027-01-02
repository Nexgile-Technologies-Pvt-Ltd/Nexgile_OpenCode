/** The rows of `studio_answer_marks` (DAT-6; migration 0543 says what each column is), and how often an example of a right answer was used. */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_ANSWER_LIMITS as L, type StudioMapState, type StudioNotRight } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'

export const MARK_LABEL = 'studio-answer-mark'

export interface MarkRow {
  id: string
  tryId: string | null
  /** The conversation of the try, as long as it is there. */
  chatId: string | null
  by: string | null
  byName: string | null
  right: boolean
  what: StudioNotRight | null
  about: string[]
  example: string | null
  said: Uint8Array
  version: number
  at: Date
  doneAt: Date | null
  doneBy: string | null
  doneByName: string | null
}

const rows = (tx: OrgTx, where: ReturnType<OrgTx['fragment']>) => tx.fragment`
  select a.id, a.try_id as "tryId", t.chat_id as "chatId", a.person_id as by, u.display_name as "byName", a.is_right as right, a.what, a.about, a.example, a.said_encrypted as said, a.version, a.at,
    a.done_at as "doneAt", a.done_by as "doneBy", d.display_name as "doneByName"
  from studio_answer_marks a left join studio_tries t on t.org_id = a.org_id and t.id = a.try_id left join users u on u.id = a.person_id left join users d on d.id = a.done_by
  where a.org_id = ${tx.orgId} and ${where}`

export const marksOfChat = (tx: OrgTx, projectId: string, chatId: string): Promise<MarkRow[]> =>
  tx.named('studio.answers.of_chat')<MarkRow>`${rows(tx, tx.fragment`a.project_id = ${projectId} and t.chat_id = ${chatId}`)} order by a.at, a.id`

/** The word of this person about one answer. */
export async function markOf(tx: OrgTx, tryId: string, tool: string, userId: string): Promise<MarkRow | null> {
  const [row] = await tx.named('studio.answers.of_person')<MarkRow>`${rows(tx, tx.fragment`a.try_id = ${tryId} and a.tool_hash = decode(${tool}, 'hex') and a.person_id = ${userId}`)}`
  return row ?? null
}

const isOpen = (tx: OrgTx, projectId: string, about: string | null) =>
  tx.fragment`a.project_id = ${projectId} and not a.is_right and a.done_at is null and (${about}::text is null or ${about}::text = any(a.about))`

export const notRight = (tx: OrgTx, projectId: string, about: string | null): Promise<MarkRow[]> =>
  tx.named('studio.answers.not_right')<MarkRow>`${rows(tx, isOpen(tx, projectId, about))} order by a.id desc limit ${L.list}`

export async function countNotRight(tx: OrgTx, projectId: string, about: string | null): Promise<number> {
  const [row] = await tx.named('studio.answers.count_not_right')<{ n: number }>`select count(*)::int as n from studio_answer_marks a where a.org_id = ${tx.orgId} and ${isOpen(tx, projectId, about)}`
  return row!.n
}

export interface NewMark extends Pick<MarkRow, 'id' | 'right' | 'what' | 'about' | 'example' | 'version' | 'at'> {
  projectId: string
  tryId: string
  tool: string
  userId: string
  said: Uint8Array
}

/** Another word about the same answer takes the place of the one before, and is open again. */
export async function writeMark(tx: OrgTx, one: NewMark): Promise<void> {
  await tx.named('studio.answers.write')`
    insert into studio_answer_marks (org_id, id, project_id, try_id, tool_hash, person_id, is_right, what, about, example, said_encrypted, version, at)
    values (${tx.orgId}, ${one.id}, ${one.projectId}, ${one.tryId}, decode(${one.tool}, 'hex'), ${one.userId}, ${one.right}, ${one.what}, ${textArray(one.about)}::text[], ${one.example}, ${one.said}, ${one.version}, ${one.at})
    on conflict (org_id, id) do update set is_right = excluded.is_right, what = excluded.what, about = excluded.about, example = excluded.example, said_encrypted = excluded.said_encrypted,
      version = excluded.version, at = excluded.at, done_at = null, done_by = null`
}

export async function deleteMark(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.answers.delete')`delete from studio_answer_marks where org_id = ${tx.orgId} and id = ${id}`
}

/** False: there is no such answer. One that somebody has looked at already stays as it is. */
export async function endMark(tx: OrgTx, projectId: string, id: string, userId: string, at: Date): Promise<boolean> {
  const found = await tx.named('studio.answers.end')<{ id: string }>`
    update studio_answer_marks set done_at = coalesce(done_at, ${at}), done_by = case when done_at is null then ${userId}::uuid else done_by end
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} and not is_right returning id`
  return found.length > 0
}

/** Whether somebody else says that the answer behind this example was right. */
export async function isSaidBefore(tx: OrgTx, projectId: string, example: string, but: string): Promise<boolean> {
  const [row] = await tx.named('studio.answers.said_before')<{ is: boolean }>`
    select exists (select 1 from studio_answer_marks where org_id = ${tx.orgId} and project_id = ${projectId} and is_right and example = ${example} and id <> ${but}) as is`
  return row!.is
}

/** Takes a draft out of the map that came of a right answer, as long as nobody has done anything with it. */
export async function dropDraft(tx: OrgTx, projectId: string, id: string): Promise<void> {
  await tx.named('studio.answers.drop_draft')`
    delete from studio_map_entries where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'example' and entry_id = ${id} and state = 'draft' and not in_package and revision = 1`
}

export interface ExampleRow { id: string; title: string; content: string; state: StudioMapState; used: number }

/** Those that agents follow first, the most used one before the others. */
export function examplesOf(tx: OrgTx, projectId: string, { search, limit }: { search: string; limit: number }): Promise<ExampleRow[]> {
  return tx.named('studio.examples.list')<ExampleRow>`
    with used as (select one as id, count(*)::int as n from studio_tries t, unnest(t.examples) as one where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.examples <> '{}' group by one)
    select e.entry_id as id, e.title, e.content::text as content, e.state, coalesce(used.n, 0) as used
    from studio_map_entries e left join used on used.id = e.entry_id where ${isExample(tx, projectId, search)}
    order by e.state <> 'approved', coalesce(used.n, 0) desc, e.updated_at desc, e.entry_id limit ${limit}`
}

export async function countExamples(tx: OrgTx, projectId: string, search: string): Promise<{ total: number; waiting: number }> {
  const [row] = await tx.named('studio.examples.count')<{ total: number; waiting: number }>`
    select (select count(*)::int from studio_map_entries e where ${isExample(tx, projectId, search)}) as total,
      (select count(*)::int from studio_map_entries e where ${isExample(tx, projectId, '')} and e.state in ('draft', 'tested')) as waiting`
  return row!
}

const isExample = (tx: OrgTx, projectId: string, search: string) => tx.fragment`
  e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = 'example' and e.state <> 'removed'
  and (${search} = '' or e.title ~ ${lookedForIn(search)} or coalesce(e.content->>'question', '') ~ ${lookedForIn(search)})`
