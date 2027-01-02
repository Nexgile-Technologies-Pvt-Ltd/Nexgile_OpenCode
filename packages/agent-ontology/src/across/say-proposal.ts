/**
 * A proposal in sentences, for a person who decides: what the thing is, where it lies, how sure it is, what speaks for it and what speaks against it. Names of tables and columns,
 * counts and days stand in them, and nothing that a row holds.
 */
import { count, percent } from '../checks/say.ts'
import type { Against, For, Judged } from './judge.ts'
import type { LinkProposal } from './links-across.ts'
import type { LeadReason, Names, NotTheSame, Part, Proposals, SameField, ThingProposal } from './propose.ts'
import type { NotLooked } from './profile.ts'
import { sayRule } from './say.ts'
import type { ModelRun } from './with-model.ts'

const list = (texts: readonly string[], most = 4): string => {
  const shown = texts.slice(0, most)
  const more = texts.length - shown.length
  const all = more > 0 ? [...shown, `${more.toLocaleString('en-US')} more`] : shown
  return all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}

/** `97%`, and `More than 99%` at the beginning of a sentence. */
const shareOf = (share: number): string => { const text = percent(Math.round(share * 1_000), 1_000); return text[0]!.toUpperCase() + text.slice(1) }

export function sayFor(reason: For, { left, right }: Names): string {
  switch (reason.sign) {
    case 'names': return `${left} and ${right} are called the same thing.`
    case 'key_names': return 'Both are counted by a number of the same thing.'
    case 'columns': return 'Several columns are called the same thing on both sides.'
    case 'keys': return `${shareOf(reason.share)} of the keys have a partner on the other side.`
    case 'rows': return `Rows with the same key say the same in ${count(reason.fields, 'column')}.`
  }
}

export function sayAgainst(one: Against, names: Names): string {
  const side = 'side' in one ? names[one.side] : ''
  switch (one.sign) {
    case 'by_chance': return `Both sides count in the same range, so ${shareOf(one.share).toLowerCase()} of the keys would meet by accident.`
    case 'few_keys': return `Only ${count(one.keys, 'key')} met, which says little.`
    case 'many_alone': return `${shareOf(one.share)} of the keys have no partner.`
    case 'other_rows': return 'Rows with the same key say something else in each column that was compared.'
    case 'not_compared': return 'Nobody could compare what the rows say: no columns fit together, or too few rows have something in them.'
    case 'fields_differ': return `Columns that are called the same say something else: ${list(one.fields.map(({ left, right }) => `${left} and ${right}`))}.`
    case 'other_names': return 'The names of the tables say different things.'
    case 'name_warns': return `The name of ${side} says "${one.word}".`
    case 'not_looked_after': return `Nothing has changed in ${side} since ${one.since}, and the other side goes on.`
    case 'maybe_a_view_of_it': return `${side} is a view, and each of its rows says the same as the other side. It may show the other system and not a knowledge of its own.`
    case 'belongs_to': return `${side} holds more about the rows of ${one.table}, which is where the things are.`
    case 'names_another': return `${one.column} in ${side} is the number of another thing, so the two may only belong together and not be the same.`
    case 'model_says_no': return 'A model does not hold it for the same.'
    case 'model_not_sure': return 'A model could not say whether it is the same.'
    case 'model_prefers': return `A model takes ${one.table} for the table that people work with.`
    case 'only_a_part': return `${side} is very large, and only a part of it was looked at.`
  }
}

const SAYS_LEAD: { [Sign in LeadReason['sign']]: (reason: Extract<LeadReason, { sign: Sign }>) => string } = {
  named_by: ({ tables }) => `${count(tables, 'table')} of its system ${tables === 1 ? 'names' : 'name'} it`,
  most_keys: () => 'it has the most of them',
  most_fields: () => 'it says most about them',
  looked_after: () => 'it is looked after, and the other one is not any more',
  only_order: () => 'nothing else speaks for one of them, so it is the first one',
}

const sure = (number: number): string => `How sure: ${number.toFixed(2)}.`

const nameOf = ({ source, table }: Pick<Part, 'source' | 'table'>): string => `${table.name} of ${source}`

export interface SaidPart { name: string; key: string; reasons: string[]; against: string[]; /** The sentence of a model. Everything else here comes from programs. */ model?: string }
/** One thing: a line that says it, and what speaks for and against each part. */
export interface SaidThing { title: string; leads: string; parts: SaidPart[]; fields: string[]; beside: string[] }

export function sayThing({ name, title, parts, leads, fields, sure: number, beside }: ThingProposal): SaidThing {
  const [lead] = parts as [Part]
  return {
    title: `${list(parts.map(nameOf), 6)} are one thing: ${title ?? name}. ${sure(number)}`,
    leads: `${nameOf(lead)} leads: ${list(leads.map((reason) => (SAYS_LEAD[reason.sign] as (one: LeadReason) => string)(reason)))}.`,
    parts: parts.map((part) => ({
      name: nameOf(part), key: `${part.key.join(' and ')}, ${sayRule(part.rule, part.key)}`,
      reasons: (part.judged?.reasons ?? []).map((reason) => sayFor(reason, part.sides!)), against: (part.judged?.against ?? []).map((one) => sayAgainst(one, part.sides!)), ...(part.said?.why === undefined ? {} : { model: part.said.why }),
    })),
    fields: fields.map(sayField),
    beside: beside.map((one) => `${one.table.name} of ${one.source} looks the same and was left out, because ${one.instead} fits better.${saidAgainstTable(one.judged, `${one.table.name} of ${one.source}`)}`),
  }
}
/** Only what is against the table itself: what is against the pair was said for the one that was taken. */
const saidAgainstTable = ({ against }: Judged, name: string): string => against.flatMap((one) => ('side' in one && one.sign !== 'only_a_part' ? [` ${sayAgainst(one, { left: name, right: name })}`] : [])).join('')

/** `name: name in CRM, NAME1 in ERP (196 of 200 rows say the same)` */
export function sayField({ name, columns }: SameField): string {
  return `${name}: ${columns.map(({ source, column, rows, same, nearly, how }) => `${column} in ${source}${rows === undefined ? '' : ` (${same!.toLocaleString('en-US')} of ${count(rows, 'row')} ${how === 'words' ? 'have the word that stands for it' : !nearly ? 'say the same' : nearly === same ? 'say nearly the same' : 'say the same or nearly the same'})`}`).join(', ')}`
}

export function sayLink({ from, to, sure: number, share, against }: LinkProposal): string {
  const names: Names = { left: `${to.table.name} of ${to.source}`, right: `${from.table.name} of ${from.source}` }
  return [`${from.columns.join(' and ')} in ${names.right} holds the key of ${names.left}: ${shareOf(share).toLowerCase()} of its values are a key there.`, sure(number), ...against.map((one) => sayAgainst(one, names))].join(' ')
}

/** Two tables that were tried and are not proposed, with the reason that counts most. */
export function sayNot({ left, right, judged: { against } }: NotTheSame): string {
  const names: Names = { left: `${left.table} of ${left.source}`, right: `${right.table} of ${right.source}` }
  const first = ['other_rows', 'names_another', 'belongs_to', 'maybe_a_view_of_it', 'not_looked_after', 'name_warns', 'by_chance', 'other_names'].flatMap((sign) => against.filter((one) => one.sign === sign))[0] ?? against[0]
  return `${names.left} and ${names.right} were compared and are not proposed.${first ? ` ${sayAgainst(first, names)}` : ''}`
}

const WHY_NOT_LOOKED: Record<NotLooked['why'], string> = {
  unreadable: 'this account may not read it', technical: 'a program keeps it for itself', throwaway: 'its name says that nobody keeps it', copy: 'it is a copy of another table', no_columns: 'it has no column that can be read', odd_name: 'its name holds signs that no file may hold',
  list: 'it is a list inside of documents', empty: 'it has no rows', no_key: 'no column has a value of its own in each row', too_many: 'there was no time or room for all tables', no_right: 'this account may not read it', too_slow: 'the database took too long', gone: 'it is not there any more',
  failed: 'the database could not answer', too_much: 'the connection does not allow a question over so many rows', lost: 'the database does not answer any more', no_login: 'the account or the password does not count any more',
}
/** What was not looked at, the same reasons together, for each source. */
export function sayNotLooked(not: readonly NotLooked[]): string[] {
  return [...Map.groupBy(not, ({ source, why }) => `${source}\0${why}`).values()].map((some) => `${some[0]!.source}: ${list(some.map(({ table }) => table), 3)} ${some.length === 1 ? 'was' : 'were'} not looked at, because ${WHY_NOT_LOOKED[some[0]!.why]}.`)
}

const WHY_SILENT: Record<NonNullable<ModelRun['why']>, string> = {
  away: 'it did not answer', unreadable: 'its answer could not be read', limit: 'the limit for it was reached',
}
/** What a model had to do with it. Without one it says so. */
function sayModel({ things, links, model }: Pick<Proposals, 'things' | 'links' | 'model'>): string {
  const all = things.length + links.length
  if (!model) return 'Programs alone found them, without a model.'
  const { thrown: { invented, impossible, unusable }, silent, why } = model
  const gone = invented + impossible + unusable
  const because = why ? `, because ${WHY_SILENT[why]}` : ''
  if (model.model === null) return `Programs alone found them. A model was asked for their order and a reason, and said nothing${because}.`
  return [
    `Programs found them. The model ${model.model} put them in order and wrote why, in ${count(model.questions, 'question')}.`,
    ...(silent > 0 ? [`About ${silent.toLocaleString('en-US')} of ${count(all, 'proposal')} it said nothing${because}.`] : []),
    ...(gone > 0 ? [`${count(gone, 'thing')} that it said ${gone === 1 ? 'was' : 'were'} thrown away, because ${gone === 1 ? 'it names' : 'they name'} something that is not there or cannot be used.`] : []),
  ].join(' ')
}

/** A few sentences about the whole run, also whether a model had a part in it. */
export function sayRun({ things, links, tried, model }: Pick<Proposals, 'things' | 'links' | 'tried' | 'model'>): string {
  return `${count(things.length, 'thing')} in several systems and ${count(links.length, 'link')} between them. ${sayModel({ things, links, model })} ${tried.tables.toLocaleString('en-US')} tables were read by name, the keys of ${tried.looked.toLocaleString('en-US')} were looked at, and ${count(tried.pairs, 'pair')} compared.${tried.inTime ? '' : ' The time was over before everything was compared, so there may be more.'}`
}
