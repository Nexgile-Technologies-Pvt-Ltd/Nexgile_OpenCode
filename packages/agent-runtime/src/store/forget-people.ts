/** With an area that is deleted for good (`delete-area.ts`), and with what one company does not hand to another (`hand-over.ts`), the people go whom nothing needs any more. */
import type { SQL } from 'bun'

const FOREIGN_KEY = '23503'

/** One transaction of the owner of the tables, over the rows of `what`: an area, or `*` for all. */
export type Inside = <T>(work: (tx: SQL) => Promise<T>, what?: string) => Promise<T>

/**
 * Who has a role in no area, and is named by nothing that is left: also somebody who lost their role long before the area was deleted, never had one, or has left the company. Whoever has done
 * something in another area stays with their name, for the record there has only their number. So does somebody of whom an administrator said there that they have left: that stands in the
 * record alone, and without their number they could come in again. And somebody who was refused here; whose account the sign-in service has closed is not, for that service decides about them.
 */
export async function forgetPeople(inside: Inside): Promise<number> {
  const known = (await inside((tx) => tx`
    select id from people p where (deactivated_at is null or closed_by_service) and not exists (select 1 from area_roles r where r.person_id = p.id)`, '*')) as unknown as { id: string }[]
  const left = new Set(known.map(({ id }) => id))
  for (const look of left.size === 0 ? [] : await looksForPeople(inside)) {
    if (left.size === 0) return 0
    for (const { id } of (await inside((tx) => tx.unsafe(look, [JSON.stringify([...left])]), '*')) as unknown as { id: string }[]) left.delete(id)
  }
  let gone = 0
  for (const person of left) gone += await inside(async (tx) => ((await tx`
    delete from people p where id = ${person} and (deactivated_at is null or closed_by_service) and not exists (select 1 from area_roles r where r.person_id = p.id)`) as unknown as { count: number }).count, '*').catch((err: unknown) => {
    // somebody has done something since then
    if ((err as { errno?: string }).errno === FOREIGN_KEY) return 0
    throw err
  })
  return gone
}

/**
 * One question for each table: which of these people does it name? Anywhere, because only some columns point to the table of the people: others are named by a word, a list or a field inside of
 * JSON, as `<id>` or as `person:<id>`. What goes with a person, such as their sign-ins, does not count.
 */
async function looksForPeople(inside: Inside): Promise<string[]> {
  return ((await inside((tx) => tx`
    select format('select distinct v.id from %I t, lateral (%s) s(word), lateral (select replace(s.word, ''person:'', '''')) v(id) where v.id in (select jsonb_array_elements_text($1::text::jsonb))', c.relname,
      string_agg(format(case a.atttypid
        when 'text'::regtype then 'select case when length(t.%1$I) < 300 then t.%1$I end'
        when 'text[]'::regtype then 'select unnest(t.%1$I)'
        else 'select j #>> ''{}'' from jsonb_path_query(t.%1$I::jsonb, ''strict $.** ? (@.type() == "string")'') j' end, a.attname), ' union all ')) as look
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relkind in ('r', 'p') and not c.relispartition and c.relnamespace = 'public'::regnamespace and c.relname <> 'people' and a.atttypid in ('text'::regtype, 'text[]'::regtype, 'json'::regtype, 'jsonb'::regtype)
      and not exists (select 1 from pg_constraint f where f.conrelid = c.oid and f.contype = 'f' and f.confdeltype = 'c' and f.confrelid = 'people'::regclass and a.attnum = any (f.conkey))
    group by c.relname order by c.relname`)) as unknown as { look: string }[]).map(({ look }) => look)
}
