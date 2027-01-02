/** Why a match found nothing. Each reason has one sentence that says what to do, and holds names of the map and numbers, never a value of a source. */
import type { DataReason } from '@nexgile/platform-client'
import { bytesInWords } from '@nexgile/shared/databases'

export interface NoMatchDetails {
  /** The match, or an object that it names, has gaps or words that the format does not know: nobody can approve it, and it cannot be made. `entry`: its name. */
  not_complete: { entry: string }
  /** An object of the map is not there, or this person may not see it. */
  no_object: { object: string }
  no_field: { list: string; field: string }
  /** What the map says of a field lets no question touch it. */
  closed_field: { list: string; field: string }
  /** The source is gone, or this person may not ask it, which is the same for them. */
  no_source: { list: string }
  /** This person gets only some of its rows (ACR-5), and the numbers and pairs of a match are about all of them. */
  some_rows: { list: string }
  no_table: { list: string; table: string }
  no_column: { list: string; column: string }
  hidden_column: { list: string; column: string }
  no_key: { list: string }
  too_many: { list: string; rows: number; most: number }
  /** The same, for a match whose pairs are not kept: with kept ones it would work. */
  too_many_anew: { list: string; rows: number; most: number }
  no_room: { rows: number }
  /** The connection gives so few rows in one answer that reading the list would never end. */
  portions: { list: string; questions: number; most: number; rows: number }
  /** More than this person may still read in the database today. */
  day: { list: string; bytes: number; left: number; questions: number; rows: number }
  moves: { list: string }
  /** What the database or its limits said, in their words (data-connections/ask.ts). */
  not_asked: { list: string; source: string; said: string }
  /** The same, and a little later it can work. */
  away: { list: string; source: string; said: string }
  too_long: Record<string, never>
  broken: Record<string, never>
}
export type NoMatchReason = keyof NoMatchDetails

const many = (rows: number): string => rows.toLocaleString('en-US')
const SENTENCES: { [R in NoMatchReason]: (details: NoMatchDetails[R]) => string } = {
  not_complete: ({ entry }) => `Something is missing or wrong in “${entry}”, so the match cannot be made yet. The entry itself says what it is.`,
  no_object: ({ object }) => `The map has no object “${object}” any more, or you may not see it.`,
  no_field: ({ list, field }) => `“${list}” has no field “${field}” any more.`,
  closed_field: ({ list, field }) => `Two lists may not be joined by the field “${field}” of “${list}”, so it cannot be compared. Say in the map that it may, with “join”, or take it out of the match.`,
  no_source: ({ list }) => `The source of “${list}” is not there any more, or you may not ask it.`,
  some_rows: ({ list }) => `You may see only some of the rows of “${list}”, or nobody has said yet who sees which, and a match is about all of them. Somebody who sees every row can make it.`,
  no_table: ({ list, table }) => `The table ${table} of “${list}” cannot be asked: it is not in its source any more, or the connection does not show it.`,
  no_column: ({ list, column }) => `The table of “${list}” has no column “${column}” any more.`,
  hidden_column: ({ list, column }) => `The column “${column}” of “${list}” is hidden from everybody who asks, so it cannot be compared. Take it out of the match, or show it under Settings, Databases.`,
  no_key: ({ list }) => `“${list}” has no key, so nobody could say which record a pair means. Name the field that makes each record different.`,
  too_many: ({ list, rows, most }) => `“${list}” has ${many(rows)} records, and a match takes at most ${many(most)} of each list. Nothing was read.`,
  too_many_anew: ({ list, rows, most }) => `“${list}” has ${many(rows)} records. A match whose pairs are not kept is made for each question and takes at most ${many(most)} of each list. Keep the pairs of this match, then it can be larger. Nothing was read.`,
  no_room: ({ rows }) => `There is not enough memory at the moment for a match of ${many(rows)} records. Nothing was read. Try it again later.`,
  portions: ({ list, questions, most, rows }) => `Reading “${list}” would take ${many(questions)} questions, because this connection gives at most ${many(rows)} rows in one answer, and a match asks at most ${many(most)}. Whoever looks after the connection can allow more rows under Settings, Databases. Nothing was read.`,
  day: ({ list, bytes, left, questions, rows }) => `Reading “${list}” takes ${many(questions)} questions, because this connection gives at most ${many(rows)} rows in one answer. Together they would read about ${bytesInWords(bytes)}, and you may read ${bytesInWords(left)} more there today. Nothing was read.`,
  moves: ({ list }) => `“${list}” was changed again and again while it was read, so some records could be missing. Try it again at a quieter time.`,
  not_asked: ({ list, source, said }) => `“${list}” could not be read from ${source}. ${said}`,
  away: ({ list, source, said }) => `“${list}” could not be read from ${source} now. ${said}`,
  too_long: () => 'The match took longer than three minutes and was stopped. Compare fewer fields, or smaller lists.',
  broken: () => 'The match ended because of a mistake here. Nothing of it was kept.',
}

export class NoMatch<R extends NoMatchReason = NoMatchReason> extends Error {
  override readonly name = 'NoMatch'
  /** `at`: the connection whose database gave no answer, and its own reason. */
  constructor(readonly reason: R, readonly details: NoMatchDetails[R], readonly at: { connectionId: string; reason: DataReason | null } | null = null) {
    super(SENTENCES[reason](details))
  }
}
/** A little later the same can work. */
export const isForLater = (reason: NoMatchReason): boolean => reason === 'away' || reason === 'moves' || reason === 'no_room'
/** Only at this moment: a source broke, its list moved, or the machine had no room or lost the closed process. Nothing in the map or in a right says so, and the same match works a moment later. */
export const isOfThisMoment = (reason: NoMatchReason): boolean => isForLater(reason) || reason === 'broken'
