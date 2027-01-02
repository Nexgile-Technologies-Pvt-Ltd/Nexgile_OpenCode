/**
 * Why a part of a model stays out, as a code with its words. The page has a sentence for each code in the language of the person; the one here is for
 * the command line, for a log and for whoever reads the answer of the API.
 */

/** What a person can do instead: write it here, ask it as a question, bring in another file, connect the source, look at it in its own program, or nothing. */
import { startOf } from '@nexgile/agent-spec/cut'

export const INSTEAD = ['write', 'ask', 'other_file', 'connect', 'view', 'nothing'] as const
export type Instead = (typeof INSTEAD)[number]

interface Reason {
  text: string
  instead: Instead
}

/** `{name}` stands for what the file calls it. */
export const REASONS = {
  // numbers
  over_time: { text: 'Counts up to the day of the question, or compares with an earlier time', instead: 'write' },
  list: { text: 'A list, not a number', instead: 'ask' },
  chosen_filter: { text: 'Depends on a filter that somebody chooses on a page', instead: 'write' },
  share_of_all: { text: 'Takes a filter away again, such as the share of a whole', instead: 'ask' },
  several_tables: { text: 'Made of fields of several tables: {name}', instead: 'write' },
  function: { text: 'Uses "{name}", and the formulas of the map have sum, average, smallest, largest and count', instead: 'ask' },
  macro: { text: 'Uses a macro or a variable that stands outside of this file: {name}', instead: 'other_file' },
  not_over_days: { text: 'May not be added up over days, such as the balance of an account', instead: 'ask' },
  conversion: { text: 'Counts who did one thing after another one', instead: 'ask' },
  changed_table: { text: 'Its table is changed by steps before it is counted: {name}', instead: 'view' },
  made_table: { text: 'Its table is made by a formula or a query, and no source has it', instead: 'view' },
  query_inside: { text: 'Has a query of its own inside', instead: 'ask' },
  counts_twice: { text: 'Counts a row of "{name}" once for each row of the tables below it', instead: 'write' },
  by_group: { text: 'Adds up by groups first, such as per customer', instead: 'ask' },
  over_rows: { text: 'Looks at the rows before or after, such as a rank or a running total', instead: 'ask' },
  no_number: { text: 'Gives a text or a day, not a number', instead: 'ask' },
  own_result: { text: 'Decides by its own result what it shows', instead: 'write' },
  changes_values: { text: 'Changes each value before it is counted: {name}', instead: 'view' },
  any_case: { text: 'Takes big and small letters for the same', instead: 'write' },
  empty_text: { text: 'Tells an empty text from a missing one, and the map takes both for missing', instead: 'write' },
  time_of_day: { text: 'Compares with a time of the day, and the map counts whole days', instead: 'write' },
  other_link: { text: 'Goes over another link than usual', instead: 'ask' },
  not_in_file: { text: 'Names something that is not in this file: {name}', instead: 'other_file' },
  twice: { text: 'Names something that is there twice: {name}', instead: 'write' },
  circle: { text: 'Is made of itself: {name}', instead: 'nothing' },
  not_readable: { text: 'This formula cannot be read: {name}', instead: 'write' },
  does_not_fit: { text: 'Does not fit the table as it is here: {name}', instead: 'write' },
  own_words: { text: 'The map has words of its own for this already', instead: 'nothing' },
  closed_column: { text: 'Needs a column that is closed here: {name}', instead: 'nothing' },
  not_in_map: { text: 'Uses a table that is not in the map: {name}', instead: 'connect' },
  no_thing: { text: 'Needs several tables, and no thing of the map joins them: {name}', instead: 'write' },
  currency_elsewhere: { text: 'The currency of this amount stands in another table: {name}', instead: 'write' },
  rates_into: { text: 'Changes amounts with the rates of "{name}", and nothing says into which currency', instead: 'write' },
  too_large: { text: 'Is longer than a formula of the map can be', instead: 'view' },
  text_closed: { text: 'The source does not say to this account how it is made', instead: 'connect' },
  parameter: { text: 'Depends on a value that is given with each question: {name}', instead: 'write' },
  switched_off: { text: 'Is switched off in the file', instead: 'nothing' },
  // what is no number
  made_field: { text: 'A field that is made by a formula. Numbers that use it have the formula in them', instead: 'view' },
  unreadable_field: { text: 'A field whose formula the map cannot say', instead: 'view' },
  too_many_fields: { text: 'An object has at most 200 fields', instead: 'nothing' },
  link_by_formula: { text: 'This link holds by a condition, and a link of the map joins equal keys', instead: 'write' },
  link_without_end: { text: 'No table of this file has the other end of this link', instead: 'other_file' },
  link_to_itself: { text: 'Both ends are the same column of one table', instead: 'nothing' },
  link_not_used: { text: 'This link is switched off in the model', instead: 'write' },
  question: { text: 'A question with its query. Ask it here, and keep the answer that is right', instead: 'ask' },
  rights: { text: 'Who sees what is decided here, and not by a file', instead: 'nothing' },
  orders: { text: 'Instructions for another program are not taken over', instead: 'nothing' },
  display: { text: 'How something is shown, sorted or folded', instead: 'nothing' },
  speed: { text: 'How the other program makes it fast', instead: 'nothing' },
  other_language: { text: 'Is written in the language of another program: {name}', instead: 'write' },
  another_file: { text: 'Stands in another file: {name}', instead: 'other_file' },
  filter_alone: { text: 'A filter with a name. A number of the map has its filter in it', instead: 'write' },
  test: { text: 'Checks the data, and says nothing about its meaning', instead: 'nothing' },
  in_manifest: { text: 'Is read from {name}, where dbt itself has put in what its macros and variables say', instead: 'nothing' },
  only_described: { text: 'Is described in the file, and no number, field or link of the semantic layer stands on it', instead: 'nothing' },
  date_table: { text: 'A calendar of the other program. The map knows days, months and years by itself', instead: 'nothing' },
  calculation_group: { text: 'Changes other numbers when somebody chooses it, such as "last year"', instead: 'write' },
  settings: { text: 'Settings of the other program', instead: 'nothing' },
  about_all: { text: 'Says something about the whole model, and the map has no place for it', instead: 'nothing' },
  sample_values: { text: 'Single values of the source are not kept here', instead: 'nothing' },
  all_columns: { text: 'Every column of "{name}", and the map has the columns from the source itself', instead: 'connect' },
  no_part: { text: 'Holds no part of the model', instead: 'nothing' },
  unknown: { text: 'This part of the format is not known here: {name}', instead: 'nothing' },
} as const satisfies Record<string, Reason>
export type WhyCode = keyof typeof REASONS

export interface Why {
  code: WhyCode
  /** What the file calls it, or what the check says. */
  name?: string
}

export const sayWhy = ({ code, name }: Why): string => `${REASONS[code].text.replace('{name}', () => name ?? '')}.`

/** What a translation says that is true and that nobody sees in the formula. It comes with the number as a point that is open. */
export const NOTES = {
  zero_instead: 'The model shows 0 when nothing can be divided. Here there is no number then.',
  rounded: 'The model rounds this number to {name}. Here it has all its digits.',
  blank_counts: 'The model counts "nothing filled in" as one more different value of {name}. Here it does not count.',
  blank_text: 'A text without a letter in {name} counts as missing here. In the model it may count as a text.',
  big_and_small: 'The model takes big and small letters of {name} for the same. Here only the text as it is written counts.',
  replaces_filter: 'When somebody asks for single values of {name}, the model shows the same number for each of them. Here each one has its own.',
  several_days: 'The parts of this number count by different days ({name}), so it cannot be asked for a time. Say which day counts.',
  whole_division: 'Some databases leave out what is behind the point when two whole numbers are divided. Here nothing is left out.',
  estimated: 'The source estimates this value, because that is faster. Here it is worked out of all rows.',
  from_midnight: '{name} holds a time. The model compares it with the first moment of a day, and so does this formula: a whole day is in it or not.',
  loads_part: 'The model loads only some years of its table by {name}, and here all of them count.',
  by_calendar: 'The model asks a calendar of its own. Here {name} counts, also for a day that its calendar does not have.',
  day_missing: 'Where {name} is missing, the model counts from the year 1899. Here such a row does not count.',
  percent: 'The model shows this as percent: 0.12 is 12 %.',
  which_day: 'Its table has several days: {name}. Say by which of them it counts over time.',
  day_unknown: 'Nobody knows here whether {name} holds a day or a time. With a time, the last day may count differently.',
  empty_is: 'The model shows {name} where there are no rows. Here it shows that there is nothing.',
  empty_is_zero: 'The model shows 0 where there are no rows. Here it shows that there is nothing.',
  only_joined: 'The model leaves a row out when it has no partner in the other table: {name}. Here it counts when its key is filled.',
  hidden: 'The model hides this number from people. It may be only a step of another one.',
  same_name: 'This file has another number with the same name: {name}.',
} as const
export type NoteCode = keyof typeof NOTES

export interface Note {
  code: NoteCode
  name?: string
}
/** Those that hardly ever change a value. */
export const NOTES_OF_LOW_RISK: ReadonlySet<string> = new Set(['zero_instead', 'rounded', 'blank_text', 'empty_is_zero', 'same_name', 'replaces_filter', 'estimated', 'percent', 'by_calendar', 'hidden'])
export const sayNote = ({ code, name }: Note): string => NOTES[code].replace('{name}', () => name ?? '')

/** Something that the map cannot say. It ends the translation of one number, and never the reading of the file. */
export class Untold extends Error {
  override name = 'Untold'
  readonly why: Why

  constructor(code: WhyCode, name?: string) {
    super(name === undefined ? code : `${code}: ${name}`)
    this.why = name === undefined ? { code } : { code, name: name.length > 200 ? `${startOf(name, 199)}…` : name }
  }
}
