/**
 * USE-1 (#2465): what a word with several meanings means for one person (docs/cloud/data-questions.md, "With the company map"). A chat asks back once, and what they choose is kept here for them
 * alone: for their next chat, and for Ask. It opens nothing. Which meanings there are is looked up in the map of today with their rights each time, so that an entry that is gone, or whose source
 * was closed for them, is no meaning any more, and they are asked again.
 *
 * It goes with the membership. Nobody else reads it, and no log line names a word.
 */
import { type ChosenWords, fold } from '@nexgile/agent-spec/asked'
import type { OrgTx } from '@nexgile/db'
import { uuidList } from '../../studio/lists.ts'

/** So many words of one person. With more of them the oldest one goes. */
export const MOST_CHOICES = 500

export interface WordChoice {
  id: string
  /** As it is looked up. */
  word: string
  /** As they wrote it. */
  said: string
  /** `meaningKey` of an entry. */
  means: string
  chosenAt: Date
}

/** The newest first. */
export async function choicesOf(tx: OrgTx, personId: string): Promise<WordChoice[]> {
  const rows = await tx.named('map_words.of')<WordChoice>`
    select id, word, said, means, chosen_at as "chosenAt" from company_map_word_choices where org_id = ${tx.orgId} and person_id = ${personId} order by chosen_at desc, id desc limit ${MOST_CHOICES}`
  return rows.map((row) => ({ ...row }))
}
export const chosenWords = async (tx: OrgTx, personId: string): Promise<ChosenWords> => new Map((await choicesOf(tx, personId)).map(({ word, means }) => [word, means]))

/** The last one holds. */
export async function keepChoice(tx: OrgTx, personId: string, { said, means }: Pick<WordChoice, 'said' | 'means'>, at: Date): Promise<void> {
  await tx.named('map_words.keep')`
    insert into company_map_word_choices as c (org_id, id, person_id, word, said, means, chosen_at) values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${personId}, ${fold(said).slice(0, 300)}, ${said}, ${means}, ${at})
    on conflict (org_id, person_id, word) do update set said = excluded.said, means = excluded.means, chosen_at = excluded.chosen_at`
  await tx.named('map_words.most')`
    delete from company_map_word_choices where org_id = ${tx.orgId} and id in (
      select id from company_map_word_choices where org_id = ${tx.orgId} and person_id = ${personId} order by chosen_at desc, id desc offset ${MOST_CHOICES})`
}

/** Without `ids`: all of them. */
export async function forgetChoices(tx: OrgTx, personId: string, ids?: readonly string[]): Promise<number> {
  const gone = await tx.named('map_words.forget')<{ id: string }>`
    delete from company_map_word_choices where org_id = ${tx.orgId} and person_id = ${personId} and (${ids === undefined} or id = any(${uuidList(tx, ids ?? [])})) returning id`
  return gone.length
}
