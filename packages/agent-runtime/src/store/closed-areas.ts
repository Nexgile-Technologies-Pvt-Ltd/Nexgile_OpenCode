/**
 * Areas that the settings do not name any more (docs/agents/close-an-area.md). Nothing new begins there and nobody reads in them, but their data is there until its time is over, or until
 * somebody deletes all of it (`delete-area.ts`).
 */
import { type AdminTx, all, one, sqlOf } from './internal.ts'

export interface DeletedArea {
  id: string
  at: Date
  by: string
}

/** Their names are not given again: a copy of the record and systems outside know the old one by it. */
export async function listDeletedAreas(tx: AdminTx): Promise<DeletedArea[]> {
  return all(await sqlOf(tx)<DeletedArea>`select id, deleted_at as "at", deleted_by as "by" from areas where deleted_at is not null order by id`)
}

/** Writes `word` beside a closed area, by which the login of the owner finds out that it has come to the same database (`delete-area.ts`). */
export async function noteDeletionOf(tx: AdminTx, area: string, word: string): Promise<boolean> {
  return (await sqlOf(tx)`update areas set settings = settings || jsonb_build_object('deletion', ${word}::text) where id = ${area} and closed_at is not null and deleted_at is null returning id`).length > 0
}

/** What lies at somebody else, where only a person with an account there can take it away when the area has no key any more. */
export const LEFT_OUTSIDE = ['index', 'graph', 'memory', 'bot'] as const
export interface LeftOutside {
  kind: (typeof LEFT_OUTSIDE)[number]
  /** As the service calls it, or its name in the settings that are gone. */
  name: string
  /** The service and its address, where that is known. */
  where: string | null
}

export interface HeldByArea {
  runs: number
  openRuns: number
  conversations: number
  files: number
  memories: number
  bases: number
  /** People with a role there. */
  people: number
  keys: number
  /** What has to stay for a legal case. */
  holds: number
  outside: LeftOutside[]
}

export async function heldByArea(tx: AdminTx, area: string): Promise<HeldByArea> {
  const sql = sqlOf(tx)
  const counts = one(await sql<Omit<HeldByArea, 'outside'>>`
    select (select count(*)::int from runs where area_id = ${area}) as runs,
      (select count(*)::int from runs where area_id = ${area} and ended_at is null) as "openRuns",
      (select count(*)::int from conversations where area_id = ${area}) as conversations,
      (select count(*)::int from files where area_id = ${area}) as files,
      (select count(*)::int from agent_memories where area_id = ${area}) as memories,
      (select count(*)::int from knowledge_bases where area_id = ${area}) as bases,
      (select count(distinct person_id)::int from area_roles where area_id = ${area}) as people,
      (select count(*)::int from secrets where area_id = ${area} and ciphertext is not null) + (select count(*)::int from channel_secrets where area_id = ${area}) as keys,
      (select count(*)::int from legal_holds where area_id = ${area} and ended_at is null) as holds`)!
  const outside = all(await sql<LeftOutside>`
    select 'index' as kind, name, whose as "where" from outside_indexes where area_id = ${area}
    union all select 'graph', key, whose from fact_graphs where area_id = ${area}
    union all select 'memory', space, kind from memory_services where area_id = ${area} and state <> 'over'
    union all select 'bot', coalesce(bot, kind), kind from channels where area_id = ${area} and gone_at is null
    order by 1, 3, 2`)
  return { ...counts, outside }
}

/**
 * The keys of the areas that were closed before `before`, and the accounts of people at other systems: nobody can use them any more. Not at once: whoever has taken an area out by mistake
 * puts it back, and finds all as it was. Gives how many went, by the area.
 */
export async function endKeysOfClosed(tx: AdminTx, { before, at }: { before: Date; at: Date }): Promise<Map<string, number>> {
  const sql = sqlOf(tx)
  const areas = all(await sql<{ id: string }>`select id from areas where closed_at < ${before} and deleted_at is null order by id for update`)
  const ended = new Map<string, number>()
  for (const { id } of areas) {
    const [row] = await sql<{ count: number }>`
      with a as (delete from secrets where area_id = ${id} and ciphertext is not null returning 1),
        b as (delete from channel_secrets where area_id = ${id} returning 1),
        c as (delete from webhook_secrets where area_id = ${id} and ciphertext is not null returning 1),
        d as (delete from alert_secrets where area_id = ${id} returning 1),
        e as (delete from event_secrets where area_id = ${id} returning 1),
        f as (update person_access set state = 'over', ciphertext = null, key_id = null, changed_at = ${at} where area_id = ${id} and state = 'ready' returning 1),
        g as (update area_access set state = 'over', ciphertext = null, key_id = null, changed_at = ${at} where area_id = ${id} and state = 'ready' returning 1)
      select ((select count(*) from a) + (select count(*) from b) + (select count(*) from c) + (select count(*) from d) + (select count(*) from e) + (select count(*) from f) + (select count(*) from g))::int as count`
    if (row!.count > 0) ended.set(id, row!.count)
  }
  return ended
}
