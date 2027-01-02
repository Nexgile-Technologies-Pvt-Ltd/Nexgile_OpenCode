/**
 * What a draft of the company map asks, and why it was guessed (docs/cloud/company-map-drafts.md): "declares no key. Is it …?", "It was worked out, and not compared: nobody counts it anywhere yet."
 * And why an entry was stopped, when its source or its document changed (docs/cloud/company-map-changes.md): "The column "LAND1" of the table "dbo.KNA1" is gone."
 * And what stands below "There is no number": a limit, a right or a sign-in that is missing (`noAnswerWords` of packages/app-ui).
 * The programs that draft an entry keep it with the entry, in English. Whoever decides reads it in the language of the app. What a person, a paper or a model wrote is left as it is.
 * Browser-safe: no Node imports.
 *
 * One point is one or more whole sentences, one behind the other. Each of them is here, with its key below `studio.map.says`. When one of them is not known, the whole point stays as it is: half of it
 * in another language is harder to read than all of it in English.
 */

import { marked } from './name-marks.ts';

type Values = Record<string, string | number>;
type Say = (key: string, values?: Values) => string;
type Shown = (found: string, language: string, say: Say) => string | null;

const NAMED = '"[^"]+"';
/** Names one after the other: `"a"`, `"a" and "b"`, `"a", "b", and 3 more`, and among them a few words that are no name. */
const ITEM = `(?:${NAMED}|the table|a document|[\\d,]+ more|[^\\s",][^",]*?)`;
const LIST = `${ITEM}(?:(?:, and |, | and | or )${ITEM})*?`;
const SHARE = '(?:[Mm]ore than |[Ll]ess than )?\\d+(?:\\.\\d+)?%';

const number = (text: string, language: string): string => new Intl.NumberFormat(language).format(Number(text.replaceAll(',', '')));
const day = (text: string, language: string): string => (/^\d{4}-\d\d-\d\d$/.test(text) ? new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${text}T00:00:00Z`)) : text);
const WORDS: Readonly<Record<string, string>> = { 'the table': 'theTable', 'a document': 'aDocument' };
/** A place that has no name: a kept answer, or a question, by the end of its id. */
const KEPT = /^a (kept answer|question that is asked often) \(([^)]+)\): (.+)$/;
function names(text: string, language: string, say: Say, type: 'conjunction' | 'disjunction'): string {
  const items = [...text.matchAll(new RegExp(`(?:^|, and |, | and | or )(${ITEM})(?=$|, | and | or )`, 'gu'))].map(([, one]) => one!);
  return new Intl.ListFormat(language, { type }).format(items.map((one) => {
    const more = /^([\d,]+) more$/.exec(one);
    if (more) return say('more', { number: number(more[1]!, language) });
    const [, kept, id, column] = KEPT.exec(one) ?? [];
    if (kept !== undefined) return say(kept === 'kept answer' ? 'keptAnswer' : 'askedOften', { id: id!, column: column! });
    return one.startsWith('"') ? marked(one.slice(1, -1), language) : Object.hasOwn(WORDS, one) ? say(WORDS[one]!) : one;
  }));
}
function share(text: string, language: string, say: Say): string {
  const [, word, digits] = /^([Mm]ore than |[Ll]ess than )?([\d.]+)%$/.exec(text)!;
  const shown = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(Number(digits) / 100);
  return word === undefined ? shown : say(/more/i.test(word) ? 'moreThan' : 'lessThan', { share: shown });
}
/** Parts of a sentence that are said one by one. One that is not known, and the sentence is not known. */
const each = (text: string, between: RegExp, one: (part: string) => string | null, language: string): string | null => {
  const parts = text.split(between).map(one);
  return parts.includes(null) ? null : new Intl.ListFormat(language).format(parts as string[]);
};
const LEADS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^([\d,]+) tables? of its system names? it$/, 'leads.named'], [/^it has the most of them$/, 'leads.most'], [/^it says most about them$/, 'leads.fullest'],
  [/^it is looked after, and the other one is not any more$/, 'leads.lookedAfter'], [/^nothing else speaks for one of them, so it is the first one$/, 'leads.first'],
];
const KINDS: Readonly<Record<string, string>> = { 'a text': 'text', 'a number': 'number', 'true or false': 'boolean', 'a day': 'day', 'a time': 'time', 'a document of its own': 'document', 'a list': 'list', 'something else': 'other' };
const SAME: Readonly<Record<string, string>> = { 'have the word that stands for it': 'sameWord', 'say the same': 'same', 'say nearly the same': 'nearly', 'say the same or nearly the same': 'sameOrNearly' };

/** What a column holds, as `evidence/database.ts` of agent-ontology calls it. Another word is the type as the database writes it. */
const TYPES: Readonly<Record<string, string>> = { text: 'text', 'whole number': 'whole', decimal: 'decimal', 'true or false': 'boolean', date: 'day', 'date-time': 'moment', time: 'time', binary: 'file' };
function typeOf(text: string, language: string, say: Say): string {
  const [, ofList] = /^list of (.+)$/.exec(text) ?? [];
  if (ofList !== undefined) return say('type.list', { type: typeOf(ofList, language, say) });
  return Object.hasOwn(TYPES, text) ? say(`type.${TYPES[text]!}`) : text;
}

/** `1.2 GB`, as `bytesInWords` writes it. */
const sizeOf = (text: string, language: string): string => { const at = text.lastIndexOf(' '); return `${number(text.slice(0, at), language)} ${text.slice(at + 1)}`; };

const ANSWERS: Readonly<Record<string, string>> = { 'Yes, it counts': 'answer.counts', 'No, leave it out': 'answer.leaveOut' };

/** How each `{name:kind}` of a sentence is found and shown. */
const KIND: Readonly<Record<string, { is: string; shown: Shown }>> = {
  name: { is: '[^"]+', shown: (found) => found },
  words: { is: '.+?', shown: (found) => found },
  /** `KNA1 of ERP` */
  table: { is: '.+?', shown: (found, _, say) => { const at = found.lastIndexOf(' of '); return at < 1 ? found : say('tableOf', { table: found.slice(0, at), source: found.slice(at + 4) }); } },
  rest: { is: '[\\s\\S]+', shown: (found) => found },
  /** What a person was asked, and what they chose: a program has written both, or one of them. */
  said: { is: '[\\s\\S]+', shown: (found, language, say) => (Object.hasOwn(ANSWERS, found) ? say(ANSWERS[found]!) : read(found, 0, language, say)?.join(between(language)) ?? found) },
  number: { is: '\\d[\\d,]*', shown: number },
  /** An amount, also with something behind its point: `47.11` */
  amount: { is: '\\d[\\d,]*(?:\\.\\d+)?', shown: (found, language) => new Intl.NumberFormat(language, { maximumFractionDigits: 20 }).format(Number(found.replaceAll(',', ''))) },
  sure: { is: '\\d(?:\\.\\d+)?', shown: (found, language) => new Intl.NumberFormat(language, { minimumFractionDigits: 2 }).format(Number(found)) },
  day: { is: '[\\d-]+', shown: day },
  share: { is: SHARE, shown: share },
  and: { is: LIST, shown: (found, language, say) => names(found, language, say, 'conjunction') },
  or: { is: LIST, shown: (found, language, say) => names(found, language, say, 'disjunction') },
  /** `"decimal"`, `a whole number` or `a list of text` */
  type: { is: '".+?"|a [a-z][a-z -]*?', shown: (found, language, say) => marked(typeOf(found.startsWith('"') ? found.slice(1, -1) : found.slice(2), language, say), language) },
  size: { is: '\\d[\\d,.]* (?:bytes|[KMGTP]B)', shown: sizeOf },
  /** By what the rows of a person are found: `a value for "Region"` */
  by: {
    is: 'a confirmed address|a group|a value for ".+?"',
    shown: (found, language, say) => (found === 'a confirmed address' ? say('by.address') : found === 'a group' ? say('by.group') : say('by.field', { field: marked(found.slice('a value for "'.length, -1), language) })),
  },
  kind: { is: 'word|number|thing', shown: (found, _, say) => say(`kind.${found}`) },
  leads: {
    is: '.+?', shown: (found, language, say) => each(found, /, (?!and the other one|so it is)| and (?!the other one)/, (part) => {
      const known = LEADS.find(([is]) => is.test(part));
      return known ? say(known[1], { number: number(known[0].exec(part)![1] ?? '0', language) }) : null;
    }, language),
  },
  /** `"ERP" counts for "city", "street", and "Shop" counts for "email"` */
  counts: {
    is: `${NAMED} counts for .+?`, shown: (found, language, say) => each(found, /, and (?="[^"]+" counts for )/, (part) => {
      const one = /^"([^"]+)" counts for (.+)$/.exec(part);
      return one && say('countsFor', { system: one[1]!, fields: names(one[2]!, language, say, 'conjunction') });
    }, language),
  },
  /** `"size" is a text in 3 and a list in 4, "city" is missing in 12, and 2 more like that` */
  seen: {
    is: '.+?', shown: (found, language, say) => each(found, /, (?:and )?(?="[^"]+" is |[\d,]+ more like that$)/, (part) => {
      const [more, missing, others] = [/^([\d,]+) more like that$/.exec(part), /^"([^"]+)" is missing in ([\d,]+)$/.exec(part), /^"([^"]+)" is (.+ in [\d,]+)$/.exec(part)];
      if (more) return say('seen.more', { number: number(more[1]!, language) });
      if (missing) return say('seen.missing', { name: missing[1]!, number: number(missing[2]!, language) });
      const kinds = others && each(others[2]!, /(?<=\d), (?:and )?| and (?=[a-z])/, (one) => { const is = /^(.+) in ([\d,]+)$/.exec(one); return is && Object.hasOwn(KINDS, is[1]!) ? say(`seen.${KINDS[is[1]!]!}`, { number: number(is[2]!, language) }) : null; }, language);
      return others && kinds ? say('seen.is', { name: others[1]!, kinds }) : null;
    }, language),
  },
  /** `name: name in CRM, NAME1 in ERP (196 of 200 rows say the same); city: …`, as it is, and what the values said in words. */
  fields: {
    is: '[^\\s:]+: .+', shown: (found, language, say) => found.replace(/\(([\d,]+) of ([\d,]+) rows? ([a-z ]+)\)/g, (all, part: string, of: string, how: string) => (Object.hasOwn(SAME, how) ? `(${say(`fields.${SAME[how]!}`, { part: number(part, language), of: number(of, language) })})` : all)),
  },
};

/**
 * Each sentence, as the program writes it. `{name}` between quotation marks is a name, `{name}` without them some words, and `{name:number}` is found and shown as `KIND` says. `[a|b]`: one of them stands
 * there. The places that write them: `__tests__/point-words.test.ts`.
 */
export const SAYS: Readonly<Record<string, string>> = {
  // what the database says, and what it does not (agent-ontology, `from-sql/objects.ts`)
  noKey: '"{place}" has no key. Which fields together make one row different from all others?',
  countedKey: '"{place}" declares no key. Is it {fields:and}?',
  countedKeyWhy: 'It is different in each of the {rows:number} rows that were counted, and never empty.',
  taxWithout: 'Is the tax left out of {fields:and}?',
  taxWith: 'Is the tax in {fields:and}?',
  taxBeside: 'The tax stands beside it by itself, in {fields:and}.',
  kept: 'Does {digits:amount} in {fields:and} mean {full:amount}?',
  keptCoin: 'Does {digits:amount} in {fields:and} mean {full:amount} euros, and {yen:amount} yen?',
  keptWhy: 'The name or the comment says so. Every answer and every limit then has the amounts in full, and nobody divides or multiplies them any more.',
  rateIs: 'Are {amount:amount} {from:words} with the rate {rate:amount} in "{field}" worth {full:amount} {to:words}?',
  rateSeen: 'In {number:number} of {all:number} rows that were looked at, "{own}" is what comes out.',
  rateWhy: 'The rates in the rows say so. Every question can then add up amounts in several currencies, each with the rate of its row.',
  rateOpen: '{fields:and} [looks like the exchange rate|look like exchange rates] of each row, and nothing says which way round. Is an amount taken times it or divided by it, and in which currency is it then? Say it at this column. Then amounts in several currencies can be added up.',
  unitSame: 'Is everything in {fields:and} counted in {unit}?',
  unitOnly: 'Nothing else is in {fields:and} today. If that can change, name the field with the unit of each row instead: then nobody adds up several units.',
  fieldsLeftOut: '"{place}" has {columns:number} columns, and an object has at most {most:number} fields. {left:number} were left out, such as {fields:and}. Is one of them needed?',
  noShape: 'One column holds something that an agent cannot read, such as a picture, or a name that no file may hold: {fields:and}.',
  noShapes: '{number:number} columns hold something that an agent cannot read, such as a picture, or a name that no file may hold: {fields:and}.',
  noName: 'Nobody can ask for {fields:and}: a name with a point in it, or with a dollar sign at its beginning, means something else in a query.',
  orders: 'A comment in the database speaks to a program and not to people, so it was left out: {where:and}. Say yourself what is meant, and ask who wrote it.',
  itemsSeen: '{number:number} items were looked at: {seen:seen}. A value that cannot be read as the others counts as nothing.',
  documentsSeen: '{number:number} documents were looked at: {seen:seen}. A value that cannot be read as the others counts as nothing.',
  dayAsText: '{fields:and} [keeps|keep] each day as a text such as {example}.',
  dayAsNumber: '{fields:and} [keeps|keep] each day as a number such as {example}.',
  noDay: 'In {part:number} of {of:number} rows "{field}" holds something that is no day, and it counts as nothing.',
  rowsOfRoles: 'Which rows may each role see? Until you say it, nobody gets an answer out of this table.',
  agentsMay: 'What may agents do with {fields:and}? People may write anything there, also about others, so no question touches [it|them] until you say so.',
  timeZone: 'By which clock does a day begin, for {fields:and}? Until you say it, it is UTC, and what happens in the first hours of a month can count for the month before.',
  // questions about a table as a whole (`from-sql/draft.ts`, `from-sql/links.ts`)
  someRowsOnly: '"{place}" has rules for its rows, and the database shows this account only those that they let through. What was found here is about those. Does an agent need the others?',
  maybeCopy: '"{place}" is named like a copy, and no table was found that it is a copy of. Is it still in use?',
  notLookedAt: 'Nobody has looked at a row of "{place}", because the account may not read it. This draft says only what the database says about the table. Is it needed for this process? Then somebody has to give the account the right to read it.',
  notReadable: 'The account may not read "{place}". Is it needed for this process? Then somebody has to give the account the right to read it.',
  masked: 'The database does not show this account what stands in {fields:and} of "{place}": it gives something else in its place, such as 0 or "xxxx" (a mask). Does an agent need it? Then somebody has to give the account the right to see it.',
  maybeMasked: 'The database has a mask for {fields:and} of "{place}", and does not say whether this account gets the real value. Look at a few rows with this account: is it the real one?',
  twoMeanings: 'What "{field}" is the number of seems to depend on "{by}". Which value of "{again}" means which table?',
  twoTargets: '"{field}" could belong to {tables:or}. The names and the values fit all of them. Which one is it?',
  numberOrOrder: 'Is "{field}" the number of a "{table}", or does it only count? Its values are there, but small whole numbers are in every table.',
  notUnique: '"{field}" fits "{table}", but {rows:number} rows there have only {values:number} different values of "{column}". Which row counts when there are two?',
  // a link that the database does not declare
  notDeclared: 'The database does not declare this link.',
  linkOf: 'Does "{field}" hold the number of "{table}"?',
  linkOfWhen: 'Does "{field}" hold the number of "{table}" when "{by}" is {value}?',
  linkOfSeveral: 'Do {fields:and} together name one "{table}"?',
  byAModel: 'A model proposed it.',
  insideIs: 'Does each "{title}" lie in the one that "{field}" names, as a product group in a larger one?',
  insideRows: '{lower:number} rows name {uppers:number} others, and {deeper:number} of them lie still deeper.',
  insideThen: 'A question can then take one of them with everything below it.',
  linkSays: '"{by}" says what "{field}" is the number of.',
  linkName: 'The name "{field}" says it.',
  linkPart: '"{field}" is a part of the name of the other table.',
  linkShort: '"{field}" looks like a short form of the name of the other table.',
  linkMeaning: '"{field}" and the name of the other table mean the same.',
  linkKeyName: '"{field}" ends with the name of a key of the other table.',
  linkPerson: '"{field}" says that a person stands here, and the other table holds people.',
  linkSelf: 'The name "{field}" points to another row of the same table.',
  linkColumns: 'All columns of the key of the other table are here.',
  linkComment: 'The comment of "{field}" names the other table.',
  linkTogether: 'They belong to the same tables as the key of the other table.',
  linkKeyPart: '"{field}" is a part of the key of its table, and only one other table has a column of this name.',
  linkSameNumber: '"{field}" has the name of a number of the other table to which one more table points.',
  linkTexts: 'The other table has one row for each language, and "{field}" is the other part of its key.',
  linkValues: 'No name speaks for it, only the values.',
  noValues: 'There were no values to compare.',
  allValues: 'All {number:number} different values that were looked at are there.',
  someValues: '{found:number} of {of:number} different values are there, and {missing:number} are not.',
  // a number (`from-sql/numbers.ts`, `drafting/numbers/find.ts`, `sayings/model.ts`, and how it was tried: platform-api, `company-map/drafting/numbers/numbers.ts`)
  meansThis: 'Is this what your company means by "{title}"?',
  fromColumns: 'A model proposed it from the names of the columns.',
  countedIn: 'It is counted like this in {places:and}.',
  fromPaper: 'A model read it in a document of your company, and no view or answer counts it today.',
  fromTables: 'A model read it out of the tables.',
  writtenNowhere: 'Nobody has written down how your company counts it.',
  workedOutThis: 'Is this how "{title}" is worked out?',
  fromSentence: 'A model wrote it from the sentence and the names of the columns.',
  sameOverAll: 'Over all rows it gives the same as there.',
  sameInTime: 'From {from:day} to {to:day} it gives the same as there.',
  notCompared: 'It was worked out, and not compared: nobody counts it anywhere yet.',
  notComparedGroups: 'It was worked out, and not compared: that place only says it for each of several groups.',
  notComparedTime: 'It was worked out, and not compared: that place counts by no time that could be read.',
  notComparedOpen: 'It was worked out, and not compared: every time that it shows is still going on.',
  notComparedRows: 'It was worked out, and not compared: there was nothing to count.',
  notComparedAnswer: 'It was worked out, and not compared: that place gave no answer.',
  notComparedLimit: 'It was worked out, and not compared: the limits of this source did not allow the question.',
  notComparedChanges: 'It was worked out, and not compared: that place gives something else each time.',
  notComparedNever: 'It was worked out, and not compared: a procedure is read here and never run.',
  notComparedOwn: 'It was worked out, and not compared: whoever started the draft sees only some rows of its tables.',
  knownAnswer: 'What was "{title}" in a time that is over, such as last year?',
  knownAnswerOnce: 'What was "{title}" in a time that is over?',
  knownAnswerWhy: 'With an answer that somebody knows to be right, each check works the number out and compares.',
  leavesOutMarked: '"{number}" leaves out what is marked as "{field}" in "{table}". Does it count in {numbers:and}?',
  leavesOutWords: '"{number}" leaves out what has {words:or} as "{field}" in "{table}". Does it count in {numbers:and}?',
  personSaid: '"{question:said}" A person answered: "{answer:said}".',
  leftCondition: '"{condition:words}" is left out, because its table leads to nothing that says it. So rows of it are counted here.',
  noSuchState: 'No row has "{value}" as "{field}" today, so this number leaves nothing out for it. Look at how the source writes it.',
  otherColumn: 'There {from} is added up, and here {to}: the map changes an amount only with the currency that stands beside it. In the try both gave the same.',
  waitsForTable: 'It can be worked out when the change that waits at {tables:and} is taken: an amount may be added up, or has a currency, only when its table says so.',
  // what is one of a thing (`drafting/numbers/rows.ts`)
  eachRowIs: 'Is each row of "{table}" one of what your company calls "{thing}"? Give it the name that people use.',
  eachRowIsWhy: '{numbers:and} [needs|need] more than this table, and so a thing to which the other tables lead.',
  movedRow: 'When "{field}" of "{table}" is filled, is this row the same {thing} as the one that it names? Then it counts once. A column that names a parent or a manager is something else.',
  sameRows: 'Are all rows of "{table}" with the same "{field}" one {thing}? Then the first one by "{by}" counts, with everything that it says.',
  fromWords: 'A model read it in the words of the column or in a document of your company.',
  // papers (`papers/evidence.ts`, `papers/leads.ts`)
  papersDisagree: 'Two papers say something else about this. The newer one stands first. Look at both sentences, and decide which one holds.',
  paperNamesOwner: 'The paper says who is in charge of its words. Look at that sentence, and choose this person as the one who is responsible.',
  paperLeads: '{counts:counts}. Is that so?',
  paperLeadsTwo: 'Documents of your company say so, and one of them names another system. The newer one was taken.',
  paperLeadsWhy: 'A document of your company says so.',
  // several systems (`across/drafts.ts`, `across/say-proposal.ts`)
  thingOfOne: 'Is "{title}" a thing that other systems name too?',
  thingOfOneWhy: 'Only {table:table} has a table of them, and columns of other systems lead to it.',
  sameThing: 'Are the rows of {one:table} the same things as those of {other:table}?',
  sure: 'How sure: {sure:sure}.',
  modelWrites: 'The model {model:words} writes: {why:rest}',
  forNames: '{one:table} and {other:table} are called the same thing.',
  forKeyNames: 'Both are counted by a number of the same thing.',
  forColumns: 'Several columns are called the same thing on both sides.',
  forKeys: '{share:share} of the keys have a partner on the other side.',
  forRows: 'Rows with the same key say the same in {number:number} [columns|column].',
  byChance: 'Both sides count in the same range, so {share:share} of the keys would meet by accident.',
  fewKeys: 'Only {number:number} [keys|key] met, which says little.',
  manyAlone: '{share:share} of the keys have no partner.',
  otherRows: 'Rows with the same key say something else in each column that was compared.',
  rowsNotCompared: 'Nobody could compare what the rows say: no columns fit together, or too few rows have something in them.',
  fieldsDiffer: 'Columns that are called the same say something else: {fields}.',
  otherNames: 'The names of the tables say different things.',
  nameWarns: 'The name of {table:table} says "{word}".',
  notLookedAfter: 'Nothing has changed in {table:table} since {since:day}, and the other side goes on.',
  maybeAView: '{table:table} is a view, and each of its rows says the same as the other side. It may show the other system and not a knowledge of its own.',
  belongsTo: '{table:table} holds more about the rows of {other:table}, which is where the things are.',
  namesAnother: '{field} in {table:table} is the number of another thing, so the two may only belong together and not be the same.',
  modelSaysNo: 'A model does not hold it for the same.',
  modelNotSure: 'A model could not say whether it is the same.',
  modelPrefers: 'A model takes {table:table} for the table that people work with.',
  onlyAPart: '{table:table} is very large, and only a part of it was looked at.',
  leadsRight: 'Is {table:table} right about which ones there are?',
  leadsWhy: '{table:table} leads: {reasons:leads}.',
  openHere: 'Agents may show {fields:and}, and the same is kept back from them as personal in another system: {others:and}.',
  closedInOne: 'Close it in both, or open it in both when it is not about people.',
  whoCounts: 'Which system is right when they say different things about {fields:and}? Until you say it, an answer shows both. {lines:fields}.',
  looksTheSame: '{table:table} looks the same and was left out, because {other:table} fits better.',
  linkToThing: 'Does {fields} in {table:table} hold the number of "{thing}"?',
  linkToSame: 'Does {fields} in {table:table} hold the same as {others} in {other:table}?',
  linkToKey: '{fields} in {table:table} holds the key of {other:table}: {share:share} of its values are a key there.',
  // beside the other entries (platform-api, `company-map/warnings.ts`, `new-words.ts` and `unsaid-clocks.ts`)
  alsoThere: 'The map also has the {kind:kind} "{title}".',
  alsoCalled: 'The {kind:kind} "{title}" is called "{name}" too.',
  saysNothing: 'It does not say what it means.',
  saysThis: 'It says: "{text:words}"',
  sameTakeOut: 'When both mean the same, take one of them out.',
  sameWord: 'When both mean the same, let the word stand for the {kind:kind}.',
  otherName: 'When they do not, give one of them another name: whoever asks for "{name}" now gets two meanings.',
  notJoined: 'The rows of "{table}" are found by {fields:and}, and "{again}" does not say that tables may be brought together by [this field|these fields]. So every question that goes this way is refused. Open "{open}" and allow it there.',
  leadsKept: 'For "{field}" the value of "{system}" counts, and "{table}" keeps "{own}" out of every answer. So nobody gets an answer about "{again}" any more. Open "{open}" and say what may be done with this field, or let another system lead.',
  thingLikeTable: 'The table "{title}" has the id "{id}" too. A question with this name means the table, so nobody gets an answer out of this thing. Write the thing again under another name, and take this one out.',
  tableLikeThing: 'The thing "{title}" has the id "{id}" too. A question with this name then means the table, so nobody gets an answer out of the thing any more. Write the thing again under another name first.',
  newWords: '"{field}" can also hold {words:and} in the source now. Questions can use [it|them] already. Name [it|them] here too, and say what [it means|they mean] when people call it otherwise.',
  clockUnsaid: '{fields:and} [has|have] no time zone, and nobody has said by which clock the source writes [it|them]. So [it counts|they count] as UTC. When the source writes the local time of its country, what happens in the last hours of a month counts for the next one. Whoever looks after the databases can say it: Settings, Databases, this source, Change, More settings, Time zone.',
  looksPast: 'The map says of "{field}" of "{table}": "{text:words}" This number does not look at that, and counts every row. When some of them do not count, leave them out in its condition. When all of them are meant, say so in its description, and name "{again}" there.',
  inCents: '"{field}" of "{table}" is kept in cents, and the unit of this number is "{unit}". So it reads a hundred times too large. Say of "{field}" in the table that it is kept in cents: then every answer has it in full. Or divide the formula by 100, or write "cents" as the unit.',
  looksPastHere: 'Every row counts in {numbers:and}, whatever stands in "{field}", and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name "{again}" there.',
  // a model of another program (`from-models/draft.ts` and `NOTES` of `from-models/why.ts`), and a query of the database that counts like one
  modelLinks: 'The model of {format} says that these belong together. Nobody has looked yet whether the values of both sides fit.',
  notConnected: 'No connected source has the table "{table}". Connect the source, or say which table it is. Until then, nobody gets an answer out of it, and its numbers are not tried.',
  otherKey: 'The model of {format} takes {fields:and} as the key. The database declares {others:and}.',
  modelOrders: 'A name or a description in the model speaks to a program and not to people. Such a text was left out where the entry can do without it. Say yourself what is meant, and ask who wrote it.',
  notTried: 'This number was translated from {format}, and nobody has compared it yet. Write down one answer that you know from there, and the check compares it.',
  notTriedHere: 'This number was translated from {format}. Its table is not connected here, so it was not tried.',
  zeroInstead: '[The model|The query there] shows 0 when nothing can be divided. Here there is no number then.',
  estimated: 'The source estimates this value, because that is faster. Here it is worked out of all rows.',
  rounded: '[The model|The query there] rounds this number to {digits}. Here it has all its digits.',
  blankCounts: '[The model|The query there] counts "nothing filled in" as one more different value of {field}. Here it does not count.',
  blankText: 'A text without a letter in {field} counts as missing here. In [the model|the query there] it may count as a text.',
  bigAndSmall: '[The model|The query there] takes big and small letters of {field} for the same. Here only the text as it is written counts.',
  replacesFilter: 'When somebody asks for single values of {field}, [the model|the query there] shows the same number for each of them. Here each one has its own.',
  severalDays: 'The parts of this number count by different days ({fields}), so it cannot be asked for a time. Say which day counts.',
  wholeDivision: 'Some databases leave out what is behind the point when two whole numbers are divided. Here nothing is left out.',
  fromMidnight: '{field} holds a time. [The model|The query there] compares it with the first moment of a day, and so does this formula: a whole day is in it or not.',
  loadsPart: '[The model|The query there] loads only some years of its table by {field}, and here all of them count.',
  byCalendar: '[The model|The query there] asks a calendar of its own. Here {field} counts, also for a day that its calendar does not have.',
  dayMissing: 'Where {field} is missing, [the model|the query there] counts from the year 1899. Here such a row does not count.',
  percent: '[The model|The query there] shows this as percent: 0.12 is 12 %.',
  whichDay: 'Its table has several days: {fields}. Say by which of them it counts over time.',
  dayUnknown: 'Nobody knows here whether {field} holds a day or a time. With a time, the last day may count differently.',
  emptyIsZero: '[The model|The query there] shows 0 where there are no rows. Here it shows that there is nothing.',
  emptyIs: '[The model|The query there] shows {value} where there are no rows. Here it shows that there is nothing.',
  onlyJoined: '[The model|The query there] leaves a row out when it has no partner in the other table: {table}. Here it counts when its key is filled.',
  hidden: '[The model|The query there] hides this number from people. It may be only a step of another one.',
  sameName: 'This file has another number with the same name: {title}.',
  // why an entry that counts was stopped (agent-ontology `evidence/source.ts` and `evidence/change.ts`, `PARTNERS_GONE` and `reasonOf` of the daily look, `FACTS` of the look at the documents). A name can have a quotation mark in it
  /** What an answer says of a number that gives none now: `noAnswerNow` of platform-api, `answers.ts` */
  about: '“{title:words}”: {why:said}',
  columnGone: 'The column "{column:words}" of the [table|view] "{table:words}" is gone.',
  columnCannotHold: 'The column "{column:words}" of the [table|view] "{table:words}" cannot hold {words:and} any more.',
  columnClock: 'The column "{column:words}" of the [table|view] "{table:words}" was {was} and is {is} now, so each day begins at another hour.',
  columnType: 'The [column|field] "{column:words}" of the [table|view] "{table:words}" was {was:type} and is {is:type} now.',
  columnTypeKnown: 'The [column|field] "{column:words}" of the [table|view] "{table:words}" is described as {is:type} now. Before, nothing said what it is.',
  columnTypeUnknown: 'The [column|field] "{column:words}" of the [table|view] "{table:words}" was {was:type}, and nothing says any more what it is.',
  columnForbidden: 'The account of the connection may not read the column "{column:words}" of the [table|view] "{table:words}" any more.',
  tableGone: 'The [table|view] "{table:words}" is gone, or the account of the connection may not see it any more.',
  fewerPartners: 'Many of its keys find no partner in another source any more.',
  paperWords: 'A sentence on which this entry rests says something else in its document now.',
  paperAround: 'The words around a sentence on which this entry rests are others in its document now.',
  paperGone: 'A sentence on which this entry rests is not in its document any more.',
  paperDeleted: 'The document on which this entry rests was deleted.',
  paperReplaced: 'Another document counts instead of the one on which this entry rests.',
  paperEnded: 'The document on which this entry rests does not count any more.',
  moreChanges: 'And {number:number} more like that.',
  // why a question has no answer: limits, rights and sign-ins (platform-api, `data-connections/{ask,rows-of-person}.ts` and `company-map/across/ask.ts`)
  sourceSilent: '"{source:words}" gave no answer, so there is none to the whole question. {why:said}',
  questionSize: 'This question would read {size:size}, and the limit of the connection for one question is {limit:size}. It was not asked. Ask for fewer days or fewer columns.',
  questionTooBig: 'This question would read more than {limit:size}, which is the limit of the connection for one question. It was not asked.',
  dayOver: 'This question does not fit into what one person may read here in a day: {limit:size}, of which {used:size} are used. It was not asked. The next day begins at midnight UTC.',
  daySize: 'This question would read {size:size}. It does not fit into what one person may read here in a day: {limit:size}, of which {used:size} are used. It was not asked. The next day begins at midnight UTC.',
  callsOver: 'This question does not fit into what this connection may call in a day: {limit:number} [calls|call], of which {used:number} are used by all who ask it. It was not asked. The next day begins at midnight (UTC). Whoever looks after the connection can raise the limit under Settings, Databases.',
  callsNeeded: 'This question needs {calls:number} [calls|call]. It does not fit into what this connection may call in a day: {limit:number} [calls|call], of which {used:number} are used by all who ask it. It was not asked. The next day begins at midnight (UTC). Whoever looks after the connection can raise the limit under Settings, Databases.',
  callsGone: 'This connection has no calls left today. It was not asked.',
  sizeUnknown: 'The database does not say how much this question would read, and this connection asks only questions of which it is known. It was not asked. Whoever looks after it can allow it under Settings, Databases.',
  partsOver: 'This question needs {parts:number} parts, and one question may have {most:number}. Ask for less at once.',
  rowsUnsaid: 'Nobody has said yet who sees which rows of "{table:words}", so it is closed. Whoever looks after the connection can say it under Settings, Databases.',
  rowsColumnGone: 'The column "{column:words}", which says whose the rows of "{table:words}" are, is not there any more, so the table is closed. Whoever looks after the connection can choose another one under Settings, Databases.',
  rowsNone: 'Each person sees only their own rows of "{table:words}", by {by:by}, and you have none. So there is no answer, and not a 0. Ask whoever looks after the connection.',
  rowsNobody: 'Each person sees only their own rows of "{table:words}", and what is answered here goes to others, such as a channel, or nobody in particular asks.',
  rowsNotAll: 'Each person sees only their own rows of "{table:words}", and there is no row that everybody who reads this answer may see.',
  rowsOthersRead: 'Each person sees only their own rows of "{table:words}", and others who may see fewer of them read this chat too. Ask it in a workspace where you are alone.',
  signInMissing: 'Each person asks this system with their own sign-in, and you have not signed in there yet. You can do it under Settings, Databases.',
  accountMissing: 'Each person asks this database with an account of their own, and you have not entered yours yet. You can do it under Settings, Databases.',
  signInOver: 'Your sign-in to this system is over, so nothing was asked. Sign in again under Settings, Databases.',
  viewUnseen: 'The view "{view:words}" can show columns that are hidden. Whoever looks after the connection has to look at it first, under Settings, Databases.',
  hiddenLost: 'In the table "{table:words}" a column that was hidden is not there any more, so it can have another name now. Whoever looks after the connection has to say which, under Settings, Databases.',
  tableUnseen: '"{source:words}" shows no table "{table:words}", in which the rows of "{title:words}" lie. It was renamed or taken out, or it is not open. Whoever looks after the source can say it.',
  rightLost: 'You may not ask one of the sources of this question any more, so there is no answer.',
  mapChanged: 'The company map, or what may be seen of a source, was changed while the question ran, so its answer is not given. Ask again.',
};

interface Sentence { key: string; is: RegExp; values: ReadonlyArray<{ name: string; shown: Shown }> }
/** A sentence as `SAYS` has it, in the form that finds it. It ends where the text ends, or before a blank. */
function found(key: string, says: string): Sentence {
  const values: { name: string; shown: Shown }[] = [];
  const is = says.split(/(\{[a-z]+(?::[a-z]+)?\}|\[[^\]]+\])/gi).map((part, at, all) => {
    if (part.startsWith('[')) return `(?:${part.slice(1, -1)})`;
    const [, name, kind] = /^\{([a-z]+)(?::([a-z]+))?\}$/i.exec(part) ?? [];
    if (name === undefined) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const one = KIND[kind ?? (all[at - 1]?.endsWith('"') ? 'name' : 'words')]!;
    values.push({ name, shown: one.shown });
    return `(${one.is})`;
  }).join('');
  return { key, is: new RegExp(`${is}(?=\\s|$)`, 'uy'), values };
}
/** Japanese and Chinese put nothing between two sentences. */
const between = (language: string): string => (/^(?:ja|zh)/.test(language) ? '' : ' ');
let sentences: readonly Sentence[] | null = null;
const LONGEST = 6_000;

/** The sentences from `at` on, or null when one of them is not known. */
function read(text: string, at: number, language: string, say: Say): string[] | null {
  while (/\s/.test(text[at] ?? '')) at++;
  if (at >= text.length) return [];
  for (const { key, is, values } of (sentences ??= Object.entries(SAYS).map(([one, says]) => found(one, says)))) {
    is.lastIndex = at;
    const own = is.exec(text);
    if (!own) continue;
    const shown = values.map(({ name, shown: show }, index) => [name, show(own[index + 1]!, language, say)] as const);
    const rest = shown.some(([, value]) => value === null) ? null : read(text, at + own[0].length, language, say);
    if (rest) return [say(key, Object.fromEntries(shown) as Values), ...rest];
  }
  return null;
}

/** What a program wrote beside an entry, in the language of whoever reads, or null: it is the sentence of a person or a model, or one without a key. */
export function pointSaid(text: string, language: string, t: (key: string, values: Values) => string): string | null {
  if (text.length > LONGEST) return null;
  const all = read(text, 0, language, (key, values = {}) => t(`studio.map.says.${key}`, values));
  return all === null || all.length === 0 ? null : all.join(between(language));
}
/** The same, and the text itself where nothing is known. In English it stands there already. */
export const pointInWords = (text: string, language: string, t: (key: string, values: Values) => string): string => (/^en\b/.test(language) ? text : pointSaid(text, language, t) ?? text);
