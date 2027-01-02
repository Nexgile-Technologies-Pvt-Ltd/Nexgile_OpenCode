/**
 * What an answer over several sources says beside its rows (ACR-6 #2461, docs/cloud/data-questions.md): amounts were changed into euros, something is empty and why, a table stands there only in part. The
 * programs that work an answer out say it in English for an agent ("Say so."). Whoever reads the card gets the same in the language of the app. Browser-safe: no Node imports.
 */

import { lengthInWords, numberInWords } from './answer-words.ts';
import { marked, markedList, markedWithin, unbroken } from './name-marks.ts';
import { holidayPlaceInWords, workingDaysInWords } from './working-days.ts';

type Values = Record<string, string | number>;
type Translate = (key: string, values: Values) => string;
type Read = (found: readonly string[], language: string, t: Translate) => Values;
const number = (text: string, language: string): string => new Intl.NumberFormat(language).format(Number(text.replaceAll(',', '')));
/** `no working day` is 0 of them. */
const countIn = (text: string, language: string): string => number(text === 'no' ? '0' : text, language);
/** `USD, GBP and CHF` as the language writes it. */
const listed = (text: string, language: string): string => new Intl.ListFormat(language).format(text.split(/, | and /));
const namesIn = (text: string): string[] => text.slice(1, -1).split(/", "|" and "/);
/** `"ERP" and "CRM"`, without the quotation marks. */
const quotedList = (text: string, language: string): string => new Intl.ListFormat(language).format(namesIn(text));
/** The same in the marks of the language: a name can hold a comma or an "or" itself. `withinMarks` is for a sentence that has the marks already, for one name. */
const markedNames = (text: string, language: string): string => markedList(namesIn(text), language);
const withinMarks = (text: string, language: string): string => markedWithin(namesIn(text), language);
/** `"Left us on" or "Became part of"`, in the marks of the language. */
const anyOf = (text: string, language: string): string => markedList(text.slice(1, -1).split('" or "'), language, 'disjunction');
const dayOf = (day: string, language: string): string => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
/** `October`, as a program writes it. */
const monthOf = (month: string, language: string): string => new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' }).format(new Date(`1 ${month} 2026 00:00 UTC`));
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** `Monday to Thursday and Saturday`, as `mon`, `tue` and so on. */
const daysIn = (text: string): string[] => text.split(/, (?:and )?| and /).flatMap((run) => {
  const [first, last = first] = run.split(' to ').map((day) => WEEKDAYS.indexOf(day));
  return first === undefined || last === undefined || first < 0 ? [] : WEEKDAYS.slice(first, last + 1).map((day) => day.slice(0, 3).toLowerCase());
});
/** `Berlin` of `Germany, Berlin`. A German reads Bavaria by another name, and gets the code of it. */
const regionIn = (place: string, language: string): string | undefined => (language.startsWith('de') ? undefined : /, (.+)$/.exec(place)?.[1]);
/** `2026-12-31 06:40`, or only a day. It is the time of the company already. */
const timeOf = (time: string, language: string): string => (time.length > 10 ? new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`${time.slice(0, 10)}T${time.slice(11, 16)}:00Z`)) : dayOf(time, language));
/** `"Turnover" 1200.5 EUR and "Orders" 3`, each number as the language writes it. */
const numbersIn = (text: string, language: string): string => {
  const all = text.split(/, (?=")| and (?=")/).map((one) => /^"(.+)" (-?\d+(?:\.\d+)?)(?: (.+))?$/.exec(one));
  return all.some((one) => one === null) ? text : new Intl.ListFormat(language).format(all.map((one) => `${one![1]} ${numberInWords(one![2]!, one![3] ?? null, language)}`));
};
/** `"done" 4866 and "void" 177`: how many rows have each value, as it stands there. */
const countsIn = (text: string, language: string): string => new Intl.ListFormat(language).format([...text.matchAll(/"(.*?)" (\d+)(?=, "| and "|$)/g)].map(([, value, many]) => `${value} (${number(many!, language)})`));
/** What one source says of itself begins with its name. */
const whereOf = (source: string | undefined, table: string): string => (source === undefined ? table : `${source}, ${table}`);
/** A condition with the titles of the map, when its names do not say it: `field_6` is "状態" (`inOwnWords` of `@nexgile/agent-spec/asked`). */
const ownWords: Read = ([, of, where, ownOf, own]) => ({ of: ownOf ?? of!, where: own ?? where! });
/** The same for some of them: `deals, tickets and calls (CRM)`. */
const ofSource = (source: string | undefined, tables: string): string => (source === undefined ? tables : `${tables} (${source})`);
/** Why something has no number: what is said where it is the only line, and where it is some of many. */
const WHY: Readonly<Record<string, { one: string; some: string }>> = {
  'nothing is there that counts': { one: 'dataAnswer.says.noNumber.nothing', some: 'dataAnswer.says.noNumberIn.nothing' },
  'it is divided by something that is 0 there': { one: 'dataAnswer.says.noNumber.divided', some: 'dataAnswer.says.noNumberIn.divided' },
  'what it has changed from is 0 or less there, and from that nothing changes by a percentage': { one: 'dataAnswer.says.noNumber.fromNothing', some: 'dataAnswer.says.noNumberIn.fromNothing' },
  'one of its sources has nothing of that time yet, and that is not 0': { one: 'dataAnswer.says.noNumber.notBegun', some: 'dataAnswer.says.noNumberIn.notBegun' },
};

/** `"Claim" in "Support" have no "Company" in "CRM"` of the rows that nobody counted, as `missing.ts` writes them. */
const PAIR = /how many rows of "(.+?)" in "(.+?)" have no "(.+?)" in "(.+?)"(?=, | and how many |$)/g;
const NOT_COUNTED: ReadonlyArray<readonly [RegExp, string]> = [[/may see only some rows/, 'rights'], [/too much would be read/, 'too_large'], [/counts here only together/, 'not_possible'], [/./, 'failed']];

/** Each sentence that a program says, with its key of `en.json` and what stands in it. The places that write them: `answer-notes.test.ts`. */
export const SAID: ReadonlyArray<{ key: string | ((found: readonly string[]) => string); is: RegExp; read: Read; /** It stands beside the number, and not below it: without it the number is taken for another one. */ isBeside?: true }> = [
  {
    key: 'dataAnswer.says.notTheSame', isBeside: true, is: /^(".+") counts? all rows, and (".+") only those that the person who asks may see\. So they are not about the same, and what is worked out of both can be wrong\.$/,
    read: ([, every, some], language) => ({ every: markedNames(every!, language), some: markedNames(some!, language) }),
  },
  {
    key: 'dataAnswer.says.halfSeen', isBeside: true, is: /^"(.+)" counts all rows of "(.+)", and the person who asks may see only some rows of (".+")\. What they may not see counts here as if it were not there, so this number can be wrong\.$/,
    read: ([, number, of, partner], language) => ({ number: marked(number!, language), of: of!, partner: markedNames(partner!, language) }),
  },
  {
    key: 'dataAnswer.says.countedAlways', isBeside: true, is: /^Counted over all days: the time in this query chooses only among the rows of (.+?), and (".+") ha(?:s|ve) none here\.$/,
    read: ([, of, numbers], language) => ({ of: listed(of!, language), numbers: markedNames(numbers!, language) }),
  },
  {
    key: ([, what]) => (what === 'the order of the lines' ? 'dataAnswer.says.orderedOnly' : 'dataAnswer.says.linesOnly'), isBeside: true,
    is: /^Counted over all days: the time in this query chooses only (the order of the lines|which lines there are|the order of the lines and which lines there are), and (".+") ha(?:s|ve) none here\.$/,
    read: ([, , numbers], language) => ({ numbers: markedNames(numbers!, language) }),
  },
  {
    key: ([, , what]) => (what === 'the order of the lines' ? 'dataAnswer.says.orderedByAllDays' : 'dataAnswer.says.linesByAllDays'), isBeside: true,
    is: /^Counted over all days: (".+") decides? (the order of the lines|which lines there are|the order of the lines and which lines there are) by all days, and what is shown has a time\.$/,
    read: ([, numbers], language) => ({ numbers: markedNames(numbers!, language) }),
  },
  {
    key: 'dataAnswer.says.shareOfAllDays', isBeside: true, is: /^Counted over all days: "(.+)" of one time is held here against "\1" of all days together\.$/,
    read: ([, number], language) => ({ numbers: markedNames(`"${number}"`, language) }),
  },
  { key: 'dataAnswer.says.chosenBy', is: /^What is found here is decided by "(.+?)", which counts only the rows with /, read: ([, number]) => ({ number: number! }) },
  { key: 'dataAnswer.says.moreRows', isBeside: true, is: /^There are more rows than the (\d+) of this answer\.$/, read: ([, rows], language) => ({ number: number(rows!, language) }) },
  // the year by which a company counts (`business-year.ts` of agent-spec and of Ask)
  { key: 'dataAnswer.says.byCalendar', isBeside: true, is: /^The question speaks of a business year, and this is counted by the calendar: the company map does not say when the business year begins\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.notTheYear', isBeside: true, is: /^The question speaks of a business year, and these are not the days of one\.$/, read: () => ({}) },
  // working days (`working-days` of agent-spec, `working-days.ts` of Ask)
  { key: 'dataAnswer.says.noHolidays', is: /^Working days are Monday to Friday here, and public holidays are counted like them: the company map does not say on which days nobody works\.$/, read: () => ({}) },
  // how many there are in the time of a line (`working-days-of-lines.ts`)
  {
    key: ([, , , today, , all]) => (today === undefined ? 'dataAnswer.says.daysOfTime' : all === undefined ? 'dataAnswer.says.daysToToday' : 'dataAnswer.says.daysToTodayOfAll'),
    is: /^There (?:is|are) (no|\d+) working days? from (\d{4}-\d\d-\d\d) to (today, )?(\d{4}-\d\d-\d\d)(?:, and (\d+) up to the end of this time, (\d{4}-\d\d-\d\d))?\.$/,
    read: ([, count, from, , to, all, end], language) => ({ number: countIn(count!, language), from: dayOf(from!, language), to: dayOf(to!, language), ...(all !== undefined && { all: number(all, language), end: dayOf(end!, language) }) }),
  },
  {
    key: 'dataAnswer.says.daysOfOpen', is: /^"(.+)" is not over yet: it has (no|\d+) working days? up to today, (\d{4}-\d\d-\d\d), and (\d+) in all\.$/,
    read: ([, name, count, day, all], language) => ({ name: marked(name!, language), number: countIn(count!, language), day: dayOf(day!, language), all: number(all!, language) }),
  },
  { key: 'dataAnswer.says.daysUntilToday', is: /^This time is not over yet, and its working days are counted up to today, (\d{4}-\d\d-\d\d)\.$/, read: ([, day], language) => ({ day: dayOf(day!, language) }) },
  { key: 'dataAnswer.says.noWorkingDay', is: /^In (\d+) of these (\d+) lines no working day lies in the time, and nothing is divided by 0 there\.$/, read: ([, count, all], language) => ({ number: number(count!, language), all: number(all!, language) }) },
  {
    key: 'dataAnswer.says.workingDays', is: /^Working days are counted as "(.+)" says: ((?:[A-Z][a-z]+day|, and | and |, | to )+?)(?:, without the public holidays of ([^()]+) \(([a-z]{2}(?:-[a-z]+)*)\))?((?:,| and) without (?:one day|\d+ days) on which the company is closed)?\.$/,
    read: ([, word, week, called, place, closed], language, t) => ({
      word: marked(word!, language),
      days: workingDaysInWords({ week: daysIn(week!), holidays: place === undefined ? null : holidayPlaceInWords(place, language, regionIn(called!, language)), closed: closed === undefined ? null : [] }, language, t),
    }),
  },
  {
    key: 'dataAnswer.says.calendarQuarter', isBeside: true, is: /^"[^"]*" is counted by the calendar here\. The business year of the company begins in (\w+), and by that it would be (\S+) to (\S+)\.$/,
    read: ([, month, from, to], language) => ({ month: monthOf(month!, language), from: dayOf(from!, language), to: dayOf(to!, language) }),
  },
  {
    key: ([, what]) => (what === 'years' ? 'dataAnswer.says.splitByYears' : 'dataAnswer.says.splitByQuarters'), isBeside: true,
    is: /^The lines are split by (years|quarters) of the calendar, and the business year of the company begins in (\w+), so these are not its \1\.$/, read: ([, , month], language) => ({ month: monthOf(month!, language) }),
  },
  {
    key: 'dataAnswer.says.quartersOf', is: /^The business year (\S+) begins in \w+: (\S+) is its quarter 1, (\S+) is its quarter 2, (\S+) is its quarter 3, (\S+) is its quarter 4\.$/,
    read: ([, year, first, second, third, fourth]) => ({ year: year!, first: first!, second: second!, third: third!, fourth: fourth! }),
  },
  { key: 'dataAnswer.says.leftOutWith', is: /^Not counted here: rows of "(.+?)" that have (".+")\.$/, read: ([, of, fields], language) => ({ of: of!, fields: anyOf(fields!, language) }) },
  { key: 'dataAnswer.says.byWayOf', isBeside: true, is: /^Not counted here: rows of "(.+?)" without an entry in "(.+?)", because they are looked for by way of it\.$/, read: ([, of, by]) => ({ of: of!, by: by! }) },
  { key: 'dataAnswer.says.sameNumber', isBeside: true, is: /^"(.+?)" and "(.+?)" are one and the same number here, so the second one says nothing of its own\.$/, read: ([, first, second]) => ({ first: first!, second: second! }) },
  { key: 'dataAnswer.says.leftOutYes', is: /^Not counted here: rows of "(.+?)" where (".+") is yes\.$/, read: ([, of, fields], language) => ({ of: of!, fields: anyOf(fields!, language) }) },
  { key: 'dataAnswer.says.countedMore', is: /^Counted without a number of the company: most of them take only the rows of (.+?) with (.+), and this question says nothing about that\.(?: In the words of the company: (.+?) with (.+)\.)?$/, read: ownWords },
  { key: 'dataAnswer.says.lookedInMore', is: /^Looked for among all rows of (.+?): most numbers of the company take only those with (.+), and this question says nothing about that\.(?: In the words of the company: (.+?) with (.+)\.)?$/, read: ownWords },
  {
    key: 'dataAnswer.says.countedNumbers', isBeside: true, is: /^Counted by "(.+?)" of (.+?): two of them can stand for one and the same of "(.+)", and then it counts twice\. To count each once, join \S+ and take \S+\.$/,
    read: ([, field, of, thing]) => ({ field: field!, of: of!, thing: thing! }),
  },
  {
    key: ([, , , , all]) => (all === undefined ? 'dataAnswer.says.oneCurrency' : 'dataAnswer.says.oneCurrencyOf'), isBeside: true,
    is: /^Only amounts in (\S{1,20}) count here, and what "(.+?)" has in another currency is left out\.(?: (\S{1,200}) \((.+)\) has all of them, changed into (\S{1,20})\.)?$/,
    read: ([, currency, of, , number, into]) => ({ currency: currency!, of: of!, ...(number !== undefined && { number, into: into! }) }),
  },
  {
    key: ([, , , day]) => (day === undefined ? 'dataAnswer.says.asOfToday' : 'dataAnswer.says.asOfDay'), isBeside: true, is: /^"(.+?)" goes by (".+") as it (?:is today|was on (\d{4}-\d\d-\d\d))\. The time here goes by "(.+?)"(?:, from there on)?\.$/,
    read: ([, of, by, day, time], language) => ({ of: of!, by: withinMarks(by!, language), time: time!, ...(day !== undefined && { day: dayOf(day, language) }) }),
  },
  {
    key: 'dataAnswer.says.cameThen', isBeside: true, is: /^Only what has a "(.+)" from (\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d) counts here\. What was there before is left out, also when it had not ended by then\.$/,
    read: ([, by, from, to], language) => ({ by: by!, time: from === to ? dayOf(from!, language) : `${dayOf(from!, language)} – ${dayOf(to!, language)}` }),
  },
  { key: 'dataAnswer.says.markOfToday', isBeside: true, is: /^"(.+)" is as it is today here, and no day says since when\.$/, read: ([, of]) => ({ of: of! }) },
  {
    key: 'dataAnswer.says.goneSince', isBeside: true, is: /^"(.+?)" counts only what has no (".+") until today\. What has one by now is left out, also of the time that this question names\.$/,
    read: ([, of, ends], language) => ({ of: of!, ends: withinMarks(ends!.replaceAll(' and no ', ' and '), language) }),
  },
  {
    key: 'dataAnswer.says.everyReading', isBeside: true, is: /^Every reading of "(.+?)" counts here, and "(.+?)" is added up over all of them\. That is right when .+$/,
    read: ([, of, field]) => ({ of: of!, field: field! }),
  },
  {
    key: 'dataAnswer.says.everyTime', isBeside: true, is: /^Every row of "(.+?)" counts here, also of a time that is over: each of them says what held from "(.+?)" until "(.+?)"\. How it is today: .+$/,
    read: ([, of, from, until]) => ({ of: of!, from: from!, until: until! }),
  },
  {
    key: ([, , each, day]) => (each !== undefined ? 'dataAnswer.says.lastDayOfEach' : day === undefined ? 'dataAnswer.says.lastDay' : 'dataAnswer.says.lastDayAt'), isBeside: true,
    is: /^Each row of "(.+?)" says how it stood on one day, so the days are not added up\. (?:(In each line its last day counts)|The last day that there is counts(?:: (\d{4}-\d\d-\d\d))?)\.$/,
    read: ([, of, , day], language) => ({ of: of!, ...(day !== undefined && { day: dayOf(day, language) }) }),
  },
  {
    key: ([, , each, period]) => (each !== undefined ? 'dataAnswer.says.lastPeriodOfEach' : period === undefined ? 'dataAnswer.says.lastPeriod' : 'dataAnswer.says.lastPeriodAt'), isBeside: true,
    is: /^Each row of "(.+?)" says how it stood in one period, so the periods are not added up\. (?:(In each line its last period counts)|The last period that there is counts(?:: (.+))?)\.$/,
    read: ([, of, , period]) => ({ of: of!, ...(period !== undefined && { period }) }),
  },
  {
    key: 'dataAnswer.says.ownNames', isBeside: true, is: /^"(.+?)" comes from "(.+?)"\. "(.+?)" of "(.+?)" has names of its own for the same ones, such as (".+")\.$/,
    read: ([, field, of, other, where, names], language) => ({ field: field!, of: of!, other: other!, where: where!, names: markedNames(names!, language) }),
  },
  {
    key: 'dataAnswer.says.unexplained', isBeside: true, is: /^Nobody has explained (".+") of "(.+?)", and every row counts here, whatever stands there\.$/,
    read: ([, columns, of], language) => ({ columns: markedNames(columns!, language), of: of! }),
  },
  {
    key: 'dataAnswer.says.sameName.lines', isBeside: true, is: /^"(.+)" of "(.+)" is the same for several of them, (".+" \d+), and each name stands here in one line\.$/,
    read: ([, field, of, values], language) => ({ field: field!, of: of!, values: countsIn(values!, language) }),
  },
  { key: 'dataAnswer.says.sameName.counted', isBeside: true, is: /^"(.+)" of "(.+)" is the same for several of them, and each name counts here once\.$/, read: ([, field, of]) => ({ field: field!, of: of! }) },
  {
    key: 'dataAnswer.says.totals', isBeside: true, is: /^"(.+)" of "(.+)" has lines that hold a total of the others, (".+" \d+), and they count here like any other line\.$/,
    read: ([, field, of, values], language) => ({ field: field!, of: of!, values: countsIn(values!, language) }),
  },
  {
    key: ([, , , , as]) => `dataAnswer.says.nothing.${as!.startsWith('these rows count') ? 'there' : as!.startsWith('these rows do not') ? 'missing' : as!.startsWith('each') ? 'different' : as!.startsWith('some') ? 'perhaps' : 'value'}`, isBeside: true,
    is: /^"(.+)" of "(.+)" has values that often only fill an empty field, (".+" \d+), and (these rows count here as filled in|these rows do not count here as empty|each of them counts here as a value of its own|they count here like any other value|some of these rows may count here)\.$/,
    read: ([, field, of, values], language) => ({ field: field!, of: of!, values: countsIn(values!, language) }),
  },
  {
    key: ([, , , , as]) => `dataAnswer.says.letters.${as!.startsWith('do') ? 'left' : 'counted'}`, isBeside: true,
    is: /^"(.+)" of "(.+)" also has the same in other letters, (".+" \d+), and these rows (do not count here|count here all the same)\.$/,
    read: ([, field, of, values], language, t) => ({ field: field!, of: of!, values: new Intl.ListFormat(language).format([...values!.matchAll(/"(.*?)" (\d+)(?=, "| and "|$)/g)].map(([, value, many]) => t('dataAnswer.says.letters.way', { value: value!, many: number(many!, language) }))) }),
  },
  {
    key: ([, , , , as, all]) => `dataAnswer.says.ways.${as!.startsWith('has') ? 'line' : as!.startsWith('is') ? 'together' : all ? 'differentOf' : 'different'}`, isBeside: true,
    is: /^"(.+)" of "(.+)" has the same in several ways of writing, such as (".+"), and each of them (has a line of its own here|is in one line with the others here|counts here as one more)\.(?: Written alike, there are (\d+)\.)?$/,
    read: ([, field, of, values, , all], language, t) => ({ field: field!, of: of!, values: new Intl.ListFormat(language).format(values!.slice(1, -1).split(/", "|" and "/).map((value) => t('dataAnswer.says.ways.way', { value }))), ...(all && { all: number(all, language) }) }),
  },
  {
    key: 'dataAnswer.says.sortedAsText', isBeside: true, is: /^"(.+)" of "(.+)" is sorted as a text here, and nobody could look whether it holds numbers\. As texts, "9" comes after "10", so other lines can be the first ones\.$/,
    read: ([, field, of]) => ({ field: field!, of: of! }),
  },
  {
    key: ([, , , , values]) => (values === undefined ? 'dataAnswer.says.looksPast' : 'dataAnswer.says.looksPastSome'), isBeside: true,
    is: /^The map says of "(.+?)" of "(.+?)": "(.+)" Nothing here looks at that, and every row counts(?:: (".*" \d+))?\.$/,
    read: ([, field, of, text, values], language) => ({ field: field!, of: of!, text: text!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: ([, , , , values]) => (values === undefined ? 'dataAnswer.says.forgotten' : 'dataAnswer.says.forgottenSome'), isBeside: true,
    is: /^The map says of "(.+?)" of "(.+?)": "(.+)" Such rows count here too(?:: (".*" \d+))?\.$/,
    read: ([, field, of, text, values], language) => ({ field: field!, of: of!, text: text!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: ([, , , , values]) => (values === undefined ? 'dataAnswer.says.notTakenOff' : 'dataAnswer.says.notTakenOffSome'), isBeside: true,
    is: /^The map says of "(.+?)" of "(.+?)": "(.+)" Such rows are left out here, and nothing is taken off for them(?:: (".*" \d+))?\.$/,
    read: ([, field, of, text, values], language) => ({ field: field!, of: of!, text: text!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: ([, , , is]) => (is === 'yes' ? 'dataAnswer.says.markedYes' : 'dataAnswer.says.markedNo'), isBeside: true,
    is: /^"(.+?)" of "(.+)" is (yes|no) for (\d+) of these rows, and they count here (?:too|like the others)\.$/, read: ([, field, of, , count], language) => ({ field: field!, of: of!, number: number(count!, language) }),
  },
  {
    key: ([, , , is]) => (is === 'yes' ? 'dataAnswer.says.thereYes' : 'dataAnswer.says.thereNo'), isBeside: true,
    is: /^"(.+?)" of "(.+)" is (yes|no) for (\d+) of all its rows, and nothing here (?:leaves them out|looks at that)\.$/, read: ([, field, of, , count], language) => ({ field: field!, of: of!, number: number(count!, language) }),
  },
  {
    key: ([, , , is]) => (is === 'yes' ? 'dataAnswer.says.maybeYes' : 'dataAnswer.says.maybeNo'), isBeside: true,
    is: /^Nothing here looks at whether "(.+?)" of "(.+)" is (yes|no), and (?:every row counts|all of them count)\.$/, read: ([, field, of]) => ({ field: field!, of: of! }),
  },
  {
    key: ([, , , , perhaps]) => (perhaps === undefined ? 'dataAnswer.says.noRate.left' : 'dataAnswer.says.noRate.perhaps'), isBeside: true,
    is: /^(\d+) rows? of "(.+)" in another currency (?:has|have) no exchange rate in "(.+?)", (?:so|and where (it counts|they count) here,) (?:its amount is|their amounts are) left out(?: here)?\.$/,
    read: ([, count, of, field], language) => ({ count: number(count!, language), of: of!, field: field! }),
  },
  {
    key: ([, , , , , , not]) => (not === 'does not count' ? 'dataAnswer.says.below.left' : 'dataAnswer.says.below.in'), isBeside: true,
    is: /^Below (".+") of "(.+?)" (?:lies 1 other|lie (more than )?(\d+) others), (?:(?:such as )?(".+"), )?and what belongs to (?:it|them) (does not count|counts) here(?: all the same)?\.$/,
    read: ([, names, of, more, count, some], language, t) => ({
      names: anyOf(names!.replaceAll('", "', '" or "').replaceAll('" and "', '" or "'), language), of: of!,
      count: more ? t('dataAnswer.says.below.more', { count: number(count!, language) }) : number(count ?? '1', language),
      some: some === undefined ? '' : t('dataAnswer.says.below.some', { names: markedNames(some, language) }),
    }),
  },
  { key: 'dataAnswer.says.eachAlone', isBeside: true, is: /^Each line is one "(.+)" alone, without what lies below it\.$/, read: ([, of]) => ({ of: of! }) },
  { key: 'dataAnswer.says.tooDeep', isBeside: true, is: /^(\d+) of "(.+)" lies? deeper than (\d+) levels, or in a circle, and nobody looked higher than that\.$/, read: ([, count, of, levels], language) => ({ count: number(count!, language), of: of!, levels: number(levels!, language) }) },
  { key: 'dataAnswer.says.overToo', isBeside: true, is: /^"(.+?)" of "(.+)" says which ones are gone or over, and they count here too\.$/, read: ([, field, of]) => ({ field: field!, of: of! }) },
  {
    key: 'dataAnswer.says.asItStands', isBeside: true, is: /^"(.+?)" of "(.+?)" is added up as it stands, whatever currency "(.+?)" of "(.+)" names\.$/,
    read: ([, amount, of, currency, where]) => ({ amount: amount!, of: of!, currency: currency!, where: where! }),
  },
  {
    key: ([, , , , values]) => (values === undefined ? 'dataAnswer.says.pricedPer' : 'dataAnswer.says.pricedPerSome'), isBeside: true,
    is: /^"(.+?)" of "(.+?)" is for as many as "(.+?)" says, and nothing here divides by that(?:: (".*" \d+))?\.$/,
    read: ([, amount, of, per, values], language) => ({ amount: amount!, of: of!, per: per!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: ([, , , , , values]) => (values === undefined ? 'dataAnswer.says.addedAlike' : 'dataAnswer.says.addedAlikeSome'), isBeside: true,
    is: /^"(.+?)" of "(.+?)" is added up without a minus, whatever "(.+?)" of "(.+?)" says(?:: (".*" \d+))?\.$/,
    read: ([, amount, of, by, place, values], language) => ({ amount: amount!, of: of!, by: by!, place: place!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: ([, , , , , values]) => (values === undefined ? 'dataAnswer.says.sameAgain' : 'dataAnswer.says.sameAgainSome'), isBeside: true,
    is: /^"(.+?)" of "(.+?)" is added up over every "(.+?)" of "(.+?)", and the same can be in it more than once(?:: (".*" \d+))?\.$/,
    read: ([, amount, of, by, place, values], language) => ({ amount: amount!, of: of!, by: by!, place: place!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: () => 'dataAnswer.says.takenOffTwice', isBeside: true,
    is: /^"(.+?)" of "(.+?)" is taken off here, although it is below zero already\.$/,
    read: ([, amount, of]) => ({ amount: amount!, of: of! }),
  },
  { key: 'dataAnswer.says.beginsLaterToo', isBeside: true, is: /^"(.+?)" of "(.+?)" is not looked at here, so what only begins later counts too\.$/, read: ([, field, of]) => ({ field: field!, of: of! }) },
  { key: 'dataAnswer.says.allOfTheirs', isBeside: true, is: /^Every row of "(.+?)" counts here whose "(.+?)" has one of "(.+)", also those that have nothing to do with it\.$/, read: ([, counted, of, looked]) => ({ counted: counted!, of: of!, looked: looked! }) },
  { key: 'dataAnswer.says.allOfTheirsSame', isBeside: true, is: /^Each "(.+?)" with one "(.+)" that matches counts here with all of them, also those that do not match\.$/, read: ([, of, counted]) => ({ of: of!, counted: counted! }) },
  { key: 'dataAnswer.says.ofItsKind', isBeside: true, is: /^"(.+?)" of "(.+?)" can be "(.+)", and all the others count here too\.$/, read: ([, field, of, text]) => ({ field: field!, of: of!, text: text! }) },
  {
    key: 'dataAnswer.says.codeChosen', isBeside: true, is: /^Only the rows of "(.+?)" count here in which "(.+?)" is (".+"), and nobody has explained what that means\.$/,
    read: ([, of, field, values], language) => ({ of: of!, field: field!, values: markedNames(values!, language) }),
  },
  { key: 'dataAnswer.says.countsOther', isBeside: true, is: /^This is how many (.{1,60}) there are, and the question asks for (.{1,60})\.$/, read: ([, counted, said]) => ({ counted: counted!, said: said! }) },
  {
    key: 'dataAnswer.says.everyLine', isBeside: true, is: /^"(.+?)" counts every row of "(.+?)" here, whatever stands in (".+")\. The question only chooses by them what has at least one such row\.$/,
    read: ([, of, table, fields], language) => ({ of: of!, table: table!, fields: withinMarks(fields!, language) }),
  },
  { key: 'dataAnswer.says.everyDay', isBeside: true, is: /^The question speaks of working days, and every day of the week counts here\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.mondayToFriday', is: /^Working days are Monday to Friday here, and holidays are among them\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.daysWithRows', isBeside: true, is: /^Only days with at least one row count here, and the others are left out\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.eachRow', isBeside: true, is: /^This is a mean of each row, and the question asks for how much there is per day\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.goesByTwoDays', isBeside: true, is: /^The time here goes by "(.+?)", and each line goes by "(.+)"\.$/, read: ([, by, line]) => ({ by: by!, line: line! }) },
  { key: 'dataAnswer.says.goesByDay', isBeside: true, is: /^The time here goes by "(.+?)", and the question says "(.+)"\.$/, read: ([, by, word]) => ({ by: by!, word: word! }) },
  { key: 'dataAnswer.says.onlyLate', isBeside: true, is: /^"(.+)" counts only what is late already, and the question asks for all that is not paid\.$/, read: ([, number]) => ({ number: number! }) },
  {
    key: 'dataAnswer.says.withoutValues', is: /^What has (".+") as "(.+?)" of "(.+?)" does not count here\.$/,
    read: ([, values, field, of], language) => ({ of: of!, field: field!, values: anyOf(values!, language) }),
  },
  {
    key: 'dataAnswer.says.wordLeftOut', isBeside: true, is: /^What has (".+") as "(.+?)" of "(.+?)" does not count here, and the question does not say so\.$/,
    read: ([, values, field, of], language) => ({ of: of!, field: field!, values: anyOf(values!, language) }),
  },
  {
    key: 'dataAnswer.says.closedInPlace', isBeside: true, is: /^(".+") (?:is|are) closed for every question, and so the lines here are by "(.+)"\.$/,
    read: ([, closed, by], language) => ({ closed: markedNames(closed!, language), by: by! }),
  },
  { key: 'dataAnswer.says.notOfTime', isBeside: true, is: /^The question names (.+), and nothing here is of that time: it counts what is there now\.$/, read: ([, time], language) => ({ time: time!.startsWith('"') ? time! : listed(time!, language) }) },
  {
    key: ([, , , seen]) => (seen === undefined ? 'dataAnswer.says.endsAt' : 'dataAnswer.says.endsAtSeen'), isBeside: true,
    is: /^The newest "(.+?)" of the rows of "(.+?)"( that this person may see)? is (\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d)?)\S*, so (?:there is none of|the \d+ (?:days|hours) after it are not in this answer\.).*$/,
    read: ([, field, of, , time], language) => ({ field: field!, of: of!, time: timeOf(time!, language) }),
  },
  {
    key: ([, , seen]) => (seen === undefined ? 'dataAnswer.says.noneInAYear' : 'dataAnswer.says.noneInAYearSeen'), isBeside: true, is: /^No row of "(.+?)"( that this person may see)? has a "(.+?)" in the last 12 months, so there is none of .*$/,
    read: ([, of, , field]) => ({ of: of!, field: field! }),
  },
  { key: 'dataAnswer.says.leadsElsewhere', isBeside: true, is: /^"(.+?)" is taken from "(.+?)" here, and the company takes it from "(.+?)"\.$/, read: ([, field, of, from]) => ({ field: field!, of: of!, from: from! }) },
  { key: 'dataAnswer.says.judged', isBeside: true, is: /^The question says "(.+)", and nothing that was counted says what it means\.$/, read: ([, said]) => ({ said: said! }) },
  { key: 'dataAnswer.says.onlyYes', isBeside: true, is: /^Only rows with yes at "(.+?)" of "(.+?)" are counted, and the question does not name it\.$/, read: ([, field, of]) => ({ field: field!, of: of! }) },
  { key: 'dataAnswer.says.notNamed', isBeside: true, is: /^The question says "(.+)", and what was counted never names it\.$/, read: ([, said]) => ({ said: said! }) },
  { key: ([, , seen]) => (seen === undefined ? 'dataAnswer.says.neverThere' : 'dataAnswer.says.neverThereSeen'), isBeside: true, is: /^No row of "(.+)"( that this person may see)? has "(.+)" as "(.+)", and so this counts to 0\.$/, read: ([, of, , text, field]) => ({ of: of!, text: text!, field: field! }) },
  { key: ([, , seen]) => (seen === undefined ? 'dataAnswer.says.neverThereAny' : 'dataAnswer.says.neverThereAnySeen'), isBeside: true, is: /^No row of "(.+)"( that this person may see)? has one of (".+") as "(.+)", and so this counts to 0\.$/, read: ([, of, , texts, field], language) => ({ of: of!, texts: markedNames(texts!, language), field: field! }) },
  { key: ([, , seen]) => (seen === undefined ? 'dataAnswer.says.neverLeftOut' : 'dataAnswer.says.neverLeftOutSeen'), isBeside: true, is: /^No row of "(.+)"( that this person may see)? has "(.+)" as "(.+)", so leaving it out changes nothing\.$/, read: ([, of, , text, field]) => ({ of: of!, text: text!, field: field! }) },
  { key: 'dataAnswer.says.noLineFor', isBeside: true, is: /^Nothing was found for (".+")\.$/, read: ([, names], language) => ({ names: markedNames(names!, language) }) },
  {
    key: 'dataAnswer.says.noLineMany', is: /^Nothing was found for (\d+) of (\d+) from "(.+)" to "(.+)", so they have no line\.$/,
    read: ([, count, all, from, to], language) => ({ number: number(count!, language), all: number(all!, language), from: from!, to: to! }),
  },
  {
    key: 'dataAnswer.says.noZone', is: /^(?:(.{1,200}?): )?Times without a zone: (".+") of "(.+)"\. The connection does not say which one is meant, so they are taken as UTC\.$/,
    read: ([, source, fields, of], language) => ({ field: withinMarks(fields!, language), of: whereOf(source, of!) }),
  },
  { key: 'dataAnswer.says.notSeen', is: /^Where a row of "(.+)" has no "(.+)" here, there can be one that the person who asks may not see: they see only some rows of ".+"\.$/, read: ([, of, partner]) => ({ of: of!, partner: partner! }) },
  { key: 'dataAnswer.says.limitInCents', isBeside: true, is: /^"(.+)" is held against ([\d,.]+) cents here, and that is ([\d,.]+) in the currency itself\.$/, read: ([, of, cents, money], language) => ({ of: of!, cents: number(cents!, language), money: number(money!, language) }) },
  { key: 'dataAnswer.says.asksMore', is: /^The question asks for more than this one number, and the rest is not here\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.otherRows', is: /^"(.+)" also counts rows that "(.+)" leaves out\.$/, read: ([, all, some]) => ({ all: all!, some: some! }) },
  { key: 'dataAnswer.says.inCents', isBeside: true, is: /^"(.+)" is an amount in cents\.$/, read: ([, of]) => ({ of: of! }) },
  {
    key: ([, , , , , values]) => (values === undefined ? 'dataAnswer.says.asItStandsUnit' : 'dataAnswer.says.asItStandsUnitSome'), isBeside: true,
    is: /^"(.+?)" of "(.+?)" is added up as it stands, whatever unit "(.+?)" of "(.+?)" names(?:: (".*" \d+))?\.$/,
    read: ([, amount, of, unit, where, values], language) => ({ amount: amount!, of: of!, unit: unit!, where: where!, ...(values !== undefined && { values: countsIn(values, language) }) }),
  },
  {
    key: 'dataAnswer.says.oneUnit', isBeside: true, is: /^Only what is counted in (.+) is in here, and what "(.+)" has in another unit is left out\.$/,
    read: ([, units, of], language) => ({ units: new Intl.ListFormat(language, { type: 'disjunction' }).format(units!.split(/, | or /)), of: of! }),
  },
  { key: 'dataAnswer.says.unitHidden', isBeside: true, is: /^Each line of "(.+)" has a unit of its own, and this answer does not show it: it stands in (.+)\.$/, read: ([, number, column]) => ({ number: number!, column: column! }) },
  { key: 'dataAnswer.says.unitOrder', isBeside: true, is: /^The lines are in the order of "(.+)", whatever unit each of them has\. So the first one need not be the most\.$/, read: ([, number]) => ({ number: number! }) },
  { key: 'dataAnswer.says.currencyHidden', isBeside: true, is: /^Each line of "(.+)" has a currency of its own, and this answer does not show it: it stands in (.+)\.$/, read: ([, number, column]) => ({ number: number!, column: column! }) },
  { key: 'dataAnswer.says.currencyOrder', isBeside: true, is: /^The lines are in the order of "(.+)", whatever currency each of them has\. So the first one need not be the most\.$/, read: ([, number]) => ({ number: number! }) },
  {
    key: ([, , unit]) => (unit === undefined ? 'dataAnswer.says.unitUnsaidEach' : 'dataAnswer.says.unitUnsaid'), isBeside: true,
    is: /^"(.+)" is counted in (?:the unit that "(?:.+)" names in each row|(.+)), and nobody has said in what "(.+)" is counted\. So what is worked out of both can be wrong\.$/, read: ([all, known, unit, other]) => ({ known: known!, other: other!, ...(unit === undefined ? { column: /in the unit that "(.+?)" names in each row/.exec(all!)![1]! } : { unit }) }),
  },
  { key: 'dataAnswer.says.taxWithout', is: /^Without the tax: (".+")\.$/, read: ([, names], language) => ({ names: markedNames(names!, language) }) },
  { key: 'dataAnswer.says.taxWith', is: /^With the tax in it: (".+")\.$/, read: ([, names], language) => ({ names: markedNames(names!, language) }) },
  {
    key: ([, , has]) => (has === 'has the tax in it' ? 'dataAnswer.says.taxUnsaidWith' : 'dataAnswer.says.taxUnsaidWithout'), isBeside: true,
    is: /^"(.+)" (has the tax in it|is without the tax), and nobody has said whether the tax is in "(.+)"\. So what is worked out of both can be wrong by the tax\.$/, read: ([, known, , other]) => ({ known: known!, other: other! }),
  },
  { key: 'dataAnswer.says.changed', is: /^Amounts in (.{1,200}) were changed into (\S{1,20}) with the rates of "(.+)"\.$/, read: ([, from, into, rates], language) => ({ from: listed(from!, language), into: into!, rates: rates! }) },
  { key: 'dataAnswer.says.begins', is: /^The first row of "(.+)" is of (\d{4}-\d\d-\d\d)\. Before that day nothing is known of it, so a part of the time that was asked about is missing in this number\.$/, read: ([, of, day], language) => ({ of: of!, day: dayOf(day!, language) }) },
  {
    key: 'dataAnswer.says.looksBack', is: /^"(.+)" looks back (\d+ [a-z]+)\. It counts (\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d) here\.$/,
    read: ([, of, length, from, to], language) => ({ of: of!, time: lengthInWords(length!, language), from: dayOf(from!, language), to: dayOf(to!, language) }),
  },
  { key: 'dataAnswer.says.looksBackLines', is: /^"(.+)" looks back (\d+ [a-z]+) from the last day of each line\.$/, read: ([, of, length], language) => ({ of: of!, time: lengthInWords(length!, language) }) },
  {
    key: ([, , some, , , why]) => WHY[why!]![some === undefined ? 'one' : 'some'], is: new RegExp(`^"(.+)" has no number( in ([\\d,]+) of these ([\\d,]+) lines)?, because (${Object.keys(WHY).join('|')})\\. Say so, and do not write 0\\.$`),
    read: ([, of, , count, lines], language) => ({ of: of!, ...(count !== undefined && { count: number(count, language), lines: number(lines!, language) }) }),
  },
  { key: 'dataAnswer.says.ofAllDaysAlone', isBeside: true, is: /^"(.+)" counts all days here: only another number of this answer has the time of the question\.$/, read: ([, of]) => ({ of: of! }) },
  { key: 'dataAnswer.says.ofLastLine', isBeside: true, is: /^The number here is of "(.+)" alone, the last of these lines, and the question asks for one number of all\.$/, read: ([, line]) => ({ line: line! }) },
  { key: 'dataAnswer.says.onlyOne', isBeside: true, is: /^Only "(.+)" stands here\. Ask for this by itself: (".+")\.$/, read: ([, shown, others], language) => ({ shown: shown!, others: markedNames(others!, language) }) },
  { key: 'dataAnswer.says.nobodys', is: /^What belongs to no (.+) is in none of these lines: (.+)\.$/, read: ([, of, values], language) => ({ of: markedNames(of!, language), values: numbersIn(values!, language) }) },
  { key: 'dataAnswer.says.onlyRowsOf', is: /^"(.+)" stands here only for the rows of "(.+)" that the person who asks may see\.$/, read: ([, table, of]) => ({ table: table!, of: of! }) },
  { key: 'dataAnswer.says.partOf', is: /^What "(.+)" says about (.+) stands here only for the rows that the person who asks may see there\. For the others it is empty\.$/, read: ([, part, of]) => ({ part: part!, of: of! }) },
  { key: 'dataAnswer.says.hidden', is: /^(?:(.{1,200}?): )?Hidden in (.+?): (.+)\.$/, read: ([, source, table, columns]) => ({ table: whereOf(source, table!), columns: columns! }) },
  { key: 'dataAnswer.says.inPart', is: /^(?:(.{1,200}?): )?Shown only in part in (.+?): (.+)\.$/, read: ([, source, table, columns]) => ({ table: whereOf(source, table!), columns: columns! }) },
  {
    key: 'dataAnswer.says.databaseShows', isBeside: true, is: /^(?:(.{1,200}?): )?The database shows this connection only some rows of (.+), by a rule of its own\. There can be others, and nothing here counts them\.$/,
    read: ([, source, tables], language) => ({ tables: ofSource(source, listed(tables!, language)) }),
  },
  {
    key: 'dataAnswer.says.databaseMayHide', isBeside: true, is: /^(?:(.{1,200}?): )?The database can give this connection something else than what stands in (.+), such as 0 or "xxxx", and does not say whether it did\.$/,
    read: ([, source, columns], language) => ({ columns: ofSource(source, listed(columns!, language)) }),
  },
  {
    key: 'dataAnswer.says.databaseHides', is: /^(?:(.{1,200}?): )?The database does not show this connection what stands in (.+), and gives something else in its place, such as "xxxx"\.$/,
    read: ([, source, columns], language) => ({ columns: ofSource(source, listed(columns!, language)) }),
  },
  { key: 'dataAnswer.says.matched', is: /^For ([\d,]+) records? without a number in common, or with a wrong one, the match "(.+)" says which one of the other source it is\.$/, read: ([, count, match], language) => ({ count: number(count!, language), match: match! }) },
  {
    key: ([, , keys]) => (keys === undefined ? 'dataAnswer.says.outOfLines' : 'dataAnswer.says.outOfLinesEach'), is: /^Worked out of (\d+) lines?(?:, one for each (".+"))?\.$/,
    read: ([, count, keys], language) => ({ number: number(count!, language), ...(keys !== undefined && { keys: markedNames(keys, language) }) }),
  },
  { key: 'dataAnswer.says.withoutNone', is: /^Those that have none at all are not in this answer, though they have the least\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.sharedPlace', is: /^Others have the same value as the last one here and are not in this answer\. So which of them stands here is by chance\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.sameWeight', is: /^Each line counts the same in this average, and each of them is a share or an average itself\. So the number of everything together can be another one\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.rowOfToday', is: /^"(.+)" has a row for each time in which something held, and of each one the row of today counts here\.$/, read: ([, of]) => ({ of: of! }) },
  { key: 'dataAnswer.says.twice', is: /^([\d,]+) rows? of "(.+)" ha(?:s|ve) a key that another row there has too, and only one row of each key counts here\.$/, read: ([, count, table], language) => ({ count: number(count!, language), table: table! }) },
  {
    key: ([, , , where]) => (where === undefined ? 'dataAnswer.says.hasNumber' : 'dataAnswer.says.hasNumberWhere'), is: /^The company has a number of its own for this: (\S{1,200}) \((.+?)\)\.(?: It counts only rows with (.+), and this query counts all\.(?: In the words of the company: (.+)\.)?)?$/,
    read: ([, , title, where, own]) => ({ title: title!, ...(where !== undefined && { where: own ?? where }) }),
  },
  { key: 'dataAnswer.says.otherWay', is: /^"(.+)" finds its "(.+)" over (".+"), as the map says, and not over (".+"), as the query is written\.$/, read: ([, number, of, taken], language) => ({ number: number!, of: of!, links: markedNames(taken!, language) }) },
  { key: 'dataAnswer.says.open', is: /^"(.+)" of (.+) stands in (".+"), and nobody has decided which of them counts\. This answer has the value of "(.+)"\.$/, read: ([, field, of, sources, taken], language) => ({ field: field!, of: of!, sources: quotedList(sources!, language), taken: taken! }) },
  { key: 'dataAnswer.says.elsewhere', is: /^"(.+)" of (.+) is the one of "(.+)" here\.$/, read: ([, field, of, source]) => ({ field: field!, of: of!, source: source! }) },
  { key: 'dataAnswer.says.ledElsewhere', is: /^Here "(.+)" says which ones of "(.+)" there are\. Whoever may ask more sources can get other ones\.$/, read: ([, source, of]) => ({ source: source!, of: of! }) },
  { key: 'dataAnswer.says.rowsWith', is: /^The person who asks may see only some rows of "(.+)": those with (.+)\. This answer is about those rows alone\. Say so in a few words, so that nobody takes it for all of ".+"\.$/, read: ([, of, rule]) => ({ of: of!, rule: rule! }) },
  // why a number has no months, as `agent-spec/src/meanings/across/{days,splits}.ts` and the page of a version say it: an agent writes files, and whoever reads a page has a form
  { key: 'dataAnswer.says.noDays.nobody', is: /^Nobody has said on which day a row of "(.+)" counts, so there are no months of it\. Write "day" into its file\.$/, read: ([, title]) => ({ title: title! }) },
  { key: 'dataAnswer.says.noDays.noClock', is: /^"(.+)" has times, and nobody has said by which clock a day begins there\. So its months are not the ones of the other sums in this number\. Write "time_zone" .+$/, read: ([, table]) => ({ table: table! }) },
  {
    key: 'dataAnswer.says.noDays.clocks', is: /^A day of "(.+)" begins by the clock of (\S+), and one of "(.+)" by the clock of (\S+)\. So their months are not the same time\. Write the same "time_zone" into both of their files\.$/,
    read: ([, first, zone, second, other]) => ({ first: first!, zone: zone!, second: second!, other: other! }),
  },
  { key: 'dataAnswer.says.noDays.nothingAdded', is: /^Nothing is added up in this number\.$/, read: () => ({}) },
  { key: 'dataAnswer.says.noDays.chooseDay', is: /^Name the field with the day, and there is a value for a month and for a year\.$/, read: () => ({}) },
  // a card says it once, for all of its sources (`ownRows` of `answer.ts`)
  { key: 'dataAnswer.ownRows', isBeside: true, is: /^(?:.{1,200}?: )?Only the rows that you may see: .+\. There can be others, and nothing here counts them\.$/, read: () => ({}) },
  {
    key: (found) => `dataAnswer.missing.${found[9] === undefined ? 'empty' : 'lost'}`,
    is: /^([\d,]+) of ([\d,]+) rows of "(.+?)" in "(.+?)" \(([<>] )?([\d.]+) %\) (?:has|have) no "(.+?)" in "(.+?)", so (?:(it is|they are) not in this answer|what comes from there is empty for (?:it|them))\.$/,
    read: ([, without, rows, of, where, sign, share, partner, partnerIn], language) => ({
      count: Number(without!.replaceAll(',', '')), without: number(without!, language), rows: number(rows!, language), of: of!, in: where!, partner: partner!, partnerIn: partnerIn!,
      share: `${sign ?? ''}${new Intl.NumberFormat(language, { style: 'unit', unit: 'percent', maximumFractionDigits: 3 }).format(Number(share))}`,
    }),
  },
  {
    key: (found) => `dataAnswer.notCounted.${NOT_COUNTED.find(([is]) => is.test(found[2]!))![1]}`, is: /^Nobody counted (how many rows of .+), because (.+)\. They would not be in this answer, or stand in it without what comes from there\.$/,
    read: ([, pairs], language, t) => ({ pairs: new Intl.ListFormat(language).format([...pairs!.matchAll(PAIR)].map(([, of, where, partner, partnerIn]) => t('dataAnswer.notCounted.pair', { of: of!, in: where!, partner: partner!, partnerIn: partnerIn! }))) }),
  },
  {
    // in the place of a number, and never beside one
    key: 'dataAnswer.says.notKnownBefore', is: /^The first row of what was counted is of (\d{4}-\d{2}-\d{2})\. Nothing is known here of the time before, so there is no number of it\. 0 would be a wrong one\.$/,
    read: ([, day], language) => ({ day: dayOf(day!, language) }),
  },
  { key: 'dataAnswer.says.noMatch', is: /^The match "(.+?)" finds records that have no number in common with the others, and it gives no pairs now\. .*So these records are not in this answer, or stand in it without a partner\.$/, read: ([, match]) => ({ match: match! }) },
];

/** One number of several in a query, and the time of the question stands at another one of them. */
export const ofAllDaysAlone = (of: string): string => `"${of}" counts all days here: only another number of this answer has the time of the question.`;
/** A line for each month where one number of the year was asked for, and the last line stands on the card. */
export const ofLastLine = (line: string): string => `The number here is of "${line}" alone, the last of these lines, and the question asks for one number of all.`;
/** A card has one number for each row. Whoever asked for two of them has to read that the other one was counted too, and is not here. */
export const onlyOne = (shown: string, others: readonly string[]): string => { const all = others.map((one) => `"${one}"`); return `Only "${shown}" stands here. Ask for this by itself: ${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]}.`; };

/** July 2025, where the first row of a table is of October 2026: this stands there in the place of a 0. */
export const notKnownBefore = (first: string): string => `The first row of what was counted is of ${first}. Nothing is known here of the time before, so there is no number of it. 0 would be a wrong one.`;
/** A number of today below a question for 2025. */
export const notOfTime = (years: string): string => `The question names ${years}, and nothing here is of that time: it counts what is there now.`;
/** `isPartly`: they get only some rows of this table, and the customer that they look for can be one of the others. */
const rowOf = (table: string, isPartly: boolean): string => `No row of "${table}"${isPartly ? ' that this person may see' : ''}`;
/** 0 for "L-20", where the source writes "Lamp L-20". */
export const neverThere = (table: string, text: string, field: string, isPartly = false): string => `${rowOf(table, isPartly)} has "${text.slice(0, 100)}" as "${field}", and so this counts to 0.`;
/** 0 for the North and the South, where the source writes "Nord" and "Süd". */
export const neverThereAny = (table: string, texts: readonly string[], field: string, isPartly = false): string => `${rowOf(table, isPartly)} has one of ${texts.slice(0, 10).map((text) => `"${text.slice(0, 100)}"`).join(', ')} as "${field}", and so this counts to 0.`;
/** Claims by the country that Support has typed in, where the one of the ERP counts. */
export const leadsElsewhere = (field: string, table: string, from: string): string => `"${field}" is taken from "${table}" here, and the company takes it from "${from}".`
/** "Who are our best customers?", counted by turnover: a small model reads such a word in its own way. */
export const judged = (said: string): string => `The question says "${said}", and nothing that was counted says what it means.`
/** "How many large customers?", counted as those who are a key account: whether the two are the same, the reader knows. */
export const onlyYes = (field: string, table: string): string => `Only rows with yes at "${field}" of "${table}" are counted, and the question does not name it.`
/** "How many pieces of L-20?", and no condition names L-20: the number can be the one of all lamps. */
export const notNamed = (said: string): string => `The question says "${said}", and what was counted never names it.`;
/** "More than 10,000 euros", held against an amount that is kept in cents. */
export const heldInCents = (title: string, cents: number): string => `"${title}" is held against ${cents.toLocaleString('en-US')} cents here, and that is ${(cents / 100).toLocaleString('en-US')} in the currency itself.`;
/** "How many jobs do we finish per working day?", and Saturdays and Sundays are among the days. */
export const MONDAY_TO_FRIDAY = 'Working days are Monday to Friday here, and holidays are among them.'
export const EVERY_DAY = 'The question speaks of working days, and every day of the week counts here.'
/** "How many invoices per day?", divided by the days that have one: on the others there were none, and per day it is less than that. */
export const DAYS_WITH_ROWS = 'Only days with at least one row count here, and the others are left out.'
/** "How much do we turn over per day?", divided by how many invoices there are. */
export const EACH_ROW = 'This is a mean of each row, and the question asks for how much there is per day.'
/** "How many credit notes, and over what amount?", and the card shows how many. */
export const ASKS_MORE = 'The question asks for more than this one number, and the rest is not here.'
/** "740 credit notes, over 114,142": the amount is of the credit notes, and 740 are all invoices. */
export const ofOtherRows = (all: string, some: string): string => `"${all}" also counts rows that "${some}" leaves out.`
/** "Turnover of the customers with a lift", where the question only speaks of lifts: each of them buys other things too. */
/** What was looked for can be one of the counted rows itself: "whose customer has an invoice" would say nothing then. */
export const allOfTheirRows = (counted: string, of: string, looked: string): string => (looked === counted
  ? `Each "${of}" with one "${counted}" that matches counts here with all of them, also those that do not match.`
  : `Every row of "${counted}" counts here whose "${of}" has one of "${looked}", also those that have nothing to do with it.`)
/** "How many repairs?", counted over all jobs, where the column "Kind" says which of them is a repair. */
export const ofItsKind = (field: string, table: string, text: string): string => `"${field}" of "${table}" can be "${text.slice(0, 100)}", and all the others count here too.`;
/** "Turnover with companies" asked as the customers of the kind "P", and nobody has written down what "P" is. */
export const codeChosen = (field: string, table: string, values: readonly string[]): string => `Only the rows of "${table}" count here in which "${field}" is ${values.slice(0, 20).map((value) => `"${value.slice(0, 100)}"`).join(', ')}, and nobody has explained what that means.`;
/** What runs until today counts, and the day on which it begins is not looked at (`company-map/ask/not-yet-begun.ts`). Both are titles of the map. */
export const beginsLaterToo = (field: string, of: string): string => `"${field}" of "${of}" is not looked at here, so what only begins later counts too.`
/** "How many active contracts do we have?", and the card shows how many customers have one. */
export const countsOther = (counted: string, said: string): string => `This is how many ${counted} there are, and the question asks for ${said}.`
/** The time was chosen by one day, and there is a line for each of another one: "jobs for each day on which one was finished", of those planned for December. */
export const goesByTwoDays = (by: string, line: string): string => `The time here goes by "${by}", and each line goes by "${line}".`
/** "Finished in December", counted by the day of the plan: the model heard it, and stays with its day. */
export const goesByDay = (by: string, word: string): string => `The time here goes by "${by}", and the question says "${word}".`
/** "How much is still not paid?", and the card shows what is overdue. */
export const onlyLate = (title: string): string => `"${title}" counts only what is late already, and the question asks for all that is not paid.`
/** "How many customers do we have?" as the number of the company without those who ever revoked a contract. */
export const wordLeftOut = (field: string, table: string, values: readonly string[]): string => `${withoutValues(field, table, values).slice(0, -1)}, and the question does not say so.`
/** What somebody left out who counted by hand: "pieces that were used", without the jobs that were cancelled. Whether the question says so nobody knows here: "open" says it of what is not closed. */
export const withoutValues = (field: string, table: string, values: readonly string[]): string => `What has ${values.slice(0, 20).map((value) => `"${value.slice(0, 100)}"`).join(' or ')} as "${field}" of "${table}" does not count here.`;
/** "In which city were the most jobs?", answered with the kinds of the customers, because nobody may see where they live. */
export const closedInPlace = (closed: readonly string[], by: string): string => `${closed.slice(0, 5).map((one) => `"${one}"`).join(', ')} ${closed.length === 1 ? 'is' : 'are'} closed for every question, and so the lines here are by "${by}".`;
/** "Without the cancelled ones", where the source writes another word for it. */
export const neverLeftOut = (table: string, text: string, field: string, isPartly = false): string => `${rowOf(table, isPartly)} has "${text.slice(0, 100)}" as "${field}", so leaving it out changes nothing.`;
/** Of five customers that were named, one has nothing, and so no line. */
export const noLineFor = (names: readonly string[]): string => `Nothing was found for ${names.slice(0, 20).map((name) => `"${name.slice(0, 80)}"`).join(', ')}.`;

const andOf = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** A rule of the database keeps rows from the account of the connection, and its answer does not say so: 10 deals, of 40 that there are. */
export const databaseShows = (tables: readonly string[]): string => `The database shows this connection only some rows of ${andOf(tables)}, by a rule of its own. There can be others, and nothing here counts them.`;
/** It puts something else in the place of a text that is shown. */
export const databaseHides = (columns: readonly string[]): string => `The database does not show this connection what stands in ${andOf(columns)}, and gives something else in its place, such as "xxxx".`;
/** It has such a rule, and does not say whether it holds for this account. */
export const databaseMayHide = (columns: readonly string[]): string => `The database can give this connection something else than what stands in ${andOf(columns)}, such as 0 or "xxxx", and does not say whether it did.`;

/** What only an agent has to hear. */
const FOR_AGENTS = /(?<=\.) Say (?:so|this right beside the number)\.$/;
/** Said on a card in a place of its own: rows without a partner, that somebody sees only some rows, and of each source how many rows it gave and how far behind it is. */
const ELSEWHERE = /^(?:[\d,]+ of [\d,]+ rows of "|Nobody counted how many rows of "|(?:.{1,200}?: )?(?:Only the rows that you may see|This database is a copy, which |.{1,200}? was asked (?:once|[\d,]+ times) and gave )|The person who asks may see only some rows of "[^"]*"\. )/;
const MOST = { notes: 20, chars: 600 } as const;
/** The notes of an answer for whoever reads it, without what stands elsewhere on the card. */
export function notesForReaders(notes: readonly string[] | undefined, elsewhere: readonly string[] | undefined = []): string[] {
  const all = (notes ?? []).map((note) => note.replace(/\s+/g, ' ').trim().replace(FOR_AGENTS, '')).filter((note) => note !== '' && !ELSEWHERE.test(note));
  const said = new Set(elsewhere.map((one) => one.replace(/\s+/g, ' ').trim().replace(FOR_AGENTS, '')));
  return [...new Set(all)].filter((note) => !said.has(note)).slice(0, MOST.notes).map((note) => (note.length > MOST.chars ? `${note.slice(0, MOST.chars - 1)}…` : note));
}
/** A program says it with a sentence that is known here, so it can be said in every language. */
export const isKnownNote = (note: string): boolean => ELSEWHERE.test(note) || SAID.some(({ is }) => is.test(note.replace(FOR_AGENTS, '')));
/** So important for what the number means that it stands beside it. */
export const isBesideNote = (note: string): boolean => SAID.some(({ is, isBeside }) => isBeside === true && is.test(note));
const ENDS = ['dataAnswer.says.endsAt', 'dataAnswer.says.noneInAYear'];
/** It says that a table ends before the days that were asked for. */
export const isOfEnd = (note: string): boolean => SAID.some(({ is, key }) => { const found = is.exec(note); return found !== null && ENDS.some((one) => (typeof key === 'string' ? key : key(found)).startsWith(one)); });
/** What is said where an answer goes on without its card, and its rows are not all of them: in a message, and in a file. */
export const moreRowsThan = (rows: number): string => `There are more rows than the ${rows} of this answer.`;

/** One of them in the language of whoever reads, or as it is where the program says something that has no key yet. */
export function noteInWords(note: string, language: string, t: (key: string, values: Values) => string): string {
  for (const { key, is, read } of SAID) {
    const found = is.exec(note);
    if (found) return unbroken(t(typeof key === 'string' ? key : key(found), read(found, language, t)), language);
  }
  return note;
}
/** All of them, for a place that has nothing else beside a number: the ones that change what it means go first. */
export function notesInWords(notes: readonly string[], language: string, t: Translate): string[] {
  const all = notes.map((note) => note.replace(/\s+/g, ' ').trim().replace(FOR_AGENTS, '')).filter((note) => note !== '');
  return [...new Set([...all.filter(isBesideNote), ...all.filter((note) => !isBesideNote(note))].map((note) => noteInWords(note, language, t)))];
}
