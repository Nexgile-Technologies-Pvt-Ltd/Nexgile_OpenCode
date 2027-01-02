/**
 * Where something went, for an approval that asks about another place than before (docs/agents/approvals.md#another-bank-account-than-before). Each line belongs to an attempt and
 * ends with it: what failed or was taken back never went there, so nothing has to be put right when the state of an attempt changes.
 */
import { type AreaTx, sqlOf } from './internal.ts'

export interface PlaceRow {
  attemptId: string
  belongs: string
  place: string
  at: Date
}

/** What went out before for the same one. */
export interface PlacesSeen {
  /** How many went to this place and arrived. */
  here: number
  /** How many went to other places, or are on their way there, since when, and which one was the last. */
  elsewhere: number
  since: Date | null
  last: Date | null
  lastAttempt: string | null
}

/** Until the transaction ends, nobody else looks where it went for the same one: of two at the same moment, the second one sees the first. */
export async function lockPlaces(tx: AreaTx, whose: string): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`known_places/${tx.area}/${whose}`}, 0))`
}

export async function addPlace(tx: AreaTx, { attemptId, belongs, place, at }: PlaceRow): Promise<void> {
  await sqlOf(tx)`insert into known_places (area_id, attempt_id, belongs, place, at) values (${tx.area}, ${attemptId}, ${belongs}, ${place}, ${at})`
}

/** `belongs` and `place`: the digest of each key of the Runtime, because a line of before has that of an older one. */
export async function placesSeen(tx: AreaTx, { belongs, place, since, own }: { belongs: readonly string[]; place: readonly string[]; since: Date; own: { runId: string; requestKey: string } | null }): Promise<PlacesSeen> {
  const [row] = await sqlOf(tx)<PlacesSeen>`
    with seen as (
      select p.attempt_id, p.at, a.state not in ('claimed', 'sent', 'unknown') as arrived,
        p.place = any (array(select jsonb_array_elements_text(${JSON.stringify(place)}::text::jsonb))) as here
      from known_places p join action_attempts a on a.area_id = p.area_id and a.id = p.attempt_id
      where p.area_id = ${tx.area} and p.belongs = any (array(select jsonb_array_elements_text(${JSON.stringify(belongs)}::text::jsonb))) and p.at > ${since}
        -- what failed went nowhere, unless the system shows it all the same, and what it shows not at all went nowhere either
        and coalesce((a.contradiction ->> 'times')::int, 1) > 0 and (a.state <> 'failed' or a.contradiction is not null)
        and (a.run_id, a.request_key) is distinct from (${own?.runId ?? null}::text, ${own?.requestKey ?? null}::text)
        and not exists (select 1 from action_attempts u where u.area_id = a.area_id and u.undoes = a.id and u.state = 'done')
    )
    select (count(*) filter (where here and arrived))::int as here, (count(*) filter (where not here))::int as elsewhere,
      min(at) filter (where not here) as since, max(at) filter (where not here) as last,
      (array_agg(attempt_id order by at desc, attempt_id desc) filter (where not here))[1] as "lastAttempt"
    from seen`
  return row!
}

export async function deleteOldPlaces(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from known_places where area_id = ${tx.area} and at < ${before}`
}
