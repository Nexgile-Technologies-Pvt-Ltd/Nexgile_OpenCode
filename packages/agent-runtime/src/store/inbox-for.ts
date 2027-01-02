/** For whom an open entry of the inbox is: one condition for the list of an area, its number, and the numbers of all areas of a person. */
import type { FragmentTag, SqlFragment } from '@nexgile/db/src/sql-tag.ts'

/** A list from the program, as an array: the driver has none. */
export const arrayOf = (part: FragmentTag, list: readonly string[]): SqlFragment => part`array(select jsonb_array_elements_text(${JSON.stringify(list)}::text::jsonb))`

/**
 * Whether the package keeps this person out of it (`never_by`). They are told nothing of it: it can be their own pay rise. An address is compared as `keyOfAddress` does
 * (people/never.ts), and nobody is looked up where nobody is kept out.
 */
export const isKeptOut = (part: FragmentTag, { personId, neverBy }: { personId: string; neverBy: SqlFragment }): SqlFragment => part`
  (${neverBy} is not null and (${personId} = any(${neverBy}) or exists (select 1 from people k where k.id = ${personId} and encode(sha256(convert_to(lower(k.email), 'UTF8')), 'hex') = any(${neverBy}))))`

/** Of the word `d` of `decisions`: this person has said no other one after it, and has not taken it back. Everybody outside is one person here, and told apart by `outside_id`. */
export const isLastWord = (part: FragmentTag): SqlFragment => part`
  not exists (select 1 from decisions later where later.area_id = d.area_id and later.approval_id = d.approval_id and later.person_id = d.person_id and later.outside_id is not distinct from d.outside_id
    and later.turn > d.turn and later.answer in ('yes', 'no', 'taken_back'))`

/** Of the approval `a`. `who`: an array of every name under which the person can be asked. `forThem`: not what somebody else has to say, such as their own wish and what they have said yes to already. */
export const isApprovalFor = (part: FragmentTag, { personId, who, forThem }: { personId: string; who: SqlFragment; forThem: boolean }): SqlFragment => part`
  (a.role = any(${who}) or (a.stand_in_asked_at is not null and a.stand_in_role = any(${who}))) and not ${isKeptOut(part, { personId, neverBy: part`a.never_by` })}
  and (${!forThem} or not (coalesce(${personId} = any(a.wanted_by), false) or (a.own_allowed is null and coalesce(${personId} = any(a.not_by), false))
    or exists (select 1 from decisions d where d.area_id = a.area_id and d.approval_id = a.id and d.person_id = ${personId} and d.answer = 'yes' and ${isLastWord(part)})))`

/** Of the question `q`. */
export const isQuestionFor = (part: FragmentTag, { personId, who }: { personId: string; who: SqlFragment }): SqlFragment => part`
  (q.role = any(${who}) or ${personId} = any(q.to_people) or (q.stand_in_asked_at is not null and q.stand_in_role = any(${who}))) and not ${isKeptOut(part, { personId, neverBy: part`q.never_by` })}`
