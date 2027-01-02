/**
 * Expressions of a package (docs/agents/expressions.md), written through small typed objects.
 *
 *   approval: { when: ({ input }) => input.amount.above('500'), … }   // gives "${input.amount} > 500"
 *
 * The function does not run when the agent runs. It is called once, when the package is built, with objects that stand for the values and
 * write down what is done with them. So only the methods of these objects mean something. A sign of JavaScript (`>`, `+`, `==`) fails with
 * a sentence that says so, and `if`, `&&`, `||` and `!` are found afterwards: what they looked at is not part of the result.
 */
import { CHECKED_NUMBERS, type CheckedNumber, isCheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import { dataOfType, functionOf, isKeptWord, parseExpression, typeOfData, type CheckedArg } from '@nexgile/agent-spec/expr'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { placeIn, type CodePlace } from './place.ts'
import { dataOf, objectOf, text, type Day, type DecimalText, type Field, type Fields, type FieldSpec, type Holds, type HoldsOf, type Shape } from './data.ts'
import type { FieldAt, FieldPath, FieldsOf, Grouped, Inside, Merged, Row, Summed, With } from './list-types.ts'

// --- What the types say -------------------------------------------------------------------------------------------------------------------

declare const HOLDS: unique symbol

interface Any<Kind extends string> {
  readonly [HOLDS]: Kind
  /**
   * True when there is no value: the field is not there or is null, or its step was skipped.
   * @example input.letter.isMissing() // is_missing(${input.letter})
   */
  isMissing(): BooleanExpr
}

/** The languages whose numbers, months and days are known. */
export type Language = 'en' | 'de' | 'de-AT' | 'de-CH' | 'fr' | 'es' | 'it' | 'nl' | 'pl' | 'pt' | 'cs' | 'hu' | 'ro' | 'da' | 'sv' | 'nb' | 'fi' | 'tr'
/** What can be added to a day. To a moment, hours and minutes too. */
export type DayUnit = 'years' | 'months' | 'weeks' | 'days' | 'working_days'
export type TimeUnit = DayUnit | 'hours' | 'minutes'

/** How many digits stand after the point. */
export type Digits = 0 | 1 | 2 | 3 | 4 | 5 | 6
/** What one part of an amount is: with no digits after the point a whole number. */
export type PartOf<Places extends Digits | undefined> = Places extends 0 ? 'integer' : 'decimal'

/** How a day or a moment is written: the time zone is the one of the workflow when none is named, and the names of months and days are English. */
export interface DateWriting {
  /** The place whose clock is meant: `'Europe/Berlin'`. */
  zone?: string | TextExpr
  language?: Language | TextExpr
}
/** How a table is written: a comma between the cells and numbers such as 1234.50, when nothing else is said. */
export interface TableWriting {
  separator?: ',' | ';' | '|' | '\t'
  language?: Language | TextExpr
}

/** A text of the case. */
export interface TextExpr<Of extends string = string> extends Any<'text'> {
  /**
   * The same text. Capital letters count.
   * @example input.status.is('paid') // ${input.status} == "paid"
   */
  is(value: Of | TextExpr): BooleanExpr
  /**
   * Another text. Capital letters count.
   * @example input.status.isNot('open') // ${input.status} != "open"
   */
  isNot(value: Of | TextExpr): BooleanExpr
  /**
   * True when it is one of these.
   * @example input.status.oneOf('open', 'paid') // one_of(${input.status}, "open", "paid")
   */
  oneOf(...values: (Of | TextExpr)[]): BooleanExpr
  /**
   * True when the part stands somewhere in the text.
   * @example input.letter.contains('refund') // contains(${input.letter}, "refund")
   */
  contains(part: string | TextExpr): BooleanExpr
  /**
   * True when the text begins with the part.
   * @example input.invoiceId.startsWith('INV-') // starts_with(${input.invoiceId}, "INV-")
   */
  startsWith(part: string | TextExpr): BooleanExpr
  /**
   * True when the text ends with the part.
   * @example input.invoiceId.endsWith('-7') // ends_with(${input.invoiceId}, "-7")
   */
  endsWith(part: string | TextExpr): BooleanExpr
  /**
   * True when it is such a number and its check digits fit, such as an IBAN. Spaces, dots and small letters do not matter. Whose number it is, nobody can see in it.
   * @example input.account.isRightNumber('iban') // is_right_number(${input.account}, "iban")
   */
  isRightNumber(kind: CheckedNumber): BooleanExpr
  /**
   * True when the pattern is found in the text. The pattern is written here and never taken from a value.
   * @example input.invoiceId.matches('^INV-[0-9]+$') // matches(${input.invoiceId}, "^INV-[0-9]+$")
   */
  matches(pattern: string): BooleanExpr
  /**
   * In small letters.
   * @example input.letter.lower().contains('refund') // contains(lower(${input.letter}), "refund")
   */
  lower(): TextExpr
  /**
   * Without spaces at its start and its end.
   * @example input.invoiceId.trimmed().is('INV-7') // trim(${input.invoiceId}) == "INV-7"
   */
  trimmed(): TextExpr
  /**
   * The number of its characters.
   * @example input.letter.length().atMost(2000) // len(${input.letter}) <= 2000
   */
  length(): IntegerExpr
  /**
   * The whole number that the text holds. Everything else is an error in the run, never 0.
   * @example input.pieces.asInteger().above(10) // number(${input.pieces}) > 10
   */
  asInteger(): IntegerExpr
  /**
   * The exact number that the text holds. Everything else is an error in the run, never 0.
   * @example input.quoted.asDecimal().above('9.99') // decimal(${input.quoted}) > 9.99
   */
  asDecimal(): DecimalExpr
  /**
   * The day that the text holds, written with this pattern: dd, MM, yyyy, and MMMM for the name of a month. Everything else is an error in the run.
   * @example input.writtenDay.asDate('dd.MM.yyyy').below(input.due) // parse_date(${input.writtenDay}, "dd.MM.yyyy") < ${input.due}
   */
  asDate(pattern: string, writing?: Pick<DateWriting, 'language'>): DateExpr
  /**
   * The moment that the text holds, by the clock of a place: HH, mm and ss are its time.
   * @example input.writtenTime.asMoment('dd.MM.yyyy HH:mm', { zone: 'Europe/Berlin' }).below(input.sentAt) // parse_date(${input.writtenTime}, "dd.MM.yyyy HH:mm", "Europe/Berlin") < ${input.sentAt}
   */
  asMoment(pattern: string, writing?: DateWriting): TimeExpr
  /**
   * The exact number that people wrote in a language. Everything else is an error in the run, and never another number.
   * @example input.writtenAmount.asNumberIn('de').above('500') // parse_number(${input.writtenAmount}, "de") > 500
   */
  asNumberIn(language: Language | TextExpr): DecimalExpr
  /**
   * The number of a customer or an order as a system writes it: each 0 of the pattern is the place of a digit. Other letters or too many digits are an error in the run, and never another number.
   * @example input.invoiceId.writtenAs('INV-0000').is('INV-0007') // write_as(${input.invoiceId}, "INV-0000") == "INV-0007"
   */
  writtenAs(pattern: string): TextExpr
  /**
   * The value that stands in a text of JSON. Say its shape in a step `data`, so that later steps can use its fields.
   * @example input.answer.asJson() // parse_json(${input.answer})
   */
  asJson(): UnknownExpr
  /**
   * The rows of a table that is written as CSV: each column with its name, its heading when that is another one, and its type.
   * @example input.table.asRows('part, price = Unit price: decimal', { separator: ';' }).length().above(0) // len(parse_csv(${input.table}, "part, price = Unit price: decimal", ";")) > 0
   */
  asRows<const Columns extends string>(columns: Columns, writing?: TableWriting): ListExpr<Row<Columns>>
  /**
   * The value that stands in a text of the short form that `.asShortTable()` writes. Say its shape in a step `data`, so that later steps can use its fields.
   * @example input.answer.asShortRows() // parse_short_table(${input.answer})
   */
  asShortRows(): UnknownExpr
  /**
   * The text in base64.
   * @example input.letter.base64Encoded() // base64_encode(${input.letter})
   */
  base64Encoded(): TextExpr
  /**
   * The text that stands in base64. Everything else is an error in the run.
   * @example input.encoded.base64Decoded().contains('refund') // contains(base64_decode(${input.encoded}), "refund")
   */
  base64Decoded(): TextExpr
  /**
   * The text as it can stand in an address.
   * @example input.letter.urlEncoded() // url_encode(${input.letter})
   */
  urlEncoded(): TextExpr
  /**
   * The text that stands in a part of an address.
   * @example input.invoiceId.urlDecoded().is('INV-7') // url_decode(${input.invoiceId}) == "INV-7"
   */
  urlDecoded(): TextExpr
  /**
   * The SHA-256 of the text. With the name of a hash key of the area it is the HMAC, for a signature: only a step `data` can use one.
   * @example input.letter.hashed() // hash(${input.letter})
   */
  hashed(key?: string, as?: 'hex' | 'base64'): TextExpr
}

type NumberLike = IntegerExpr | DecimalExpr

/** A whole number of the case. */
export interface IntegerExpr extends Any<'integer'> {
  /**
   * The same number.
   * @example input.count.is(3) // ${input.count} == 3
   */
  is(value: number | NumberLike): BooleanExpr
  /**
   * Another number.
   * @example input.count.isNot(0) // ${input.count} != 0
   */
  isNot(value: number | NumberLike): BooleanExpr
  /**
   * True when it is one of these numbers.
   * @example input.count.oneOf(1, 2, 3) // one_of(${input.count}, 1, 2, 3)
   */
  oneOf(...values: (number | NumberLike)[]): BooleanExpr
  /**
   * More than this.
   * @example input.count.above(10) // ${input.count} > 10
   */
  above(value: number | DecimalText | NumberLike): BooleanExpr
  /**
   * Less than this.
   * @example input.count.below(10) // ${input.count} < 10
   */
  below(value: number | DecimalText | NumberLike): BooleanExpr
  /**
   * This or more.
   * @example input.count.atLeast(1) // ${input.count} >= 1
   */
  atLeast(value: number | DecimalText | NumberLike): BooleanExpr
  /**
   * This or less.
   * @example input.count.atMost(100) // ${input.count} <= 100
   */
  atMost(value: number | DecimalText | NumberLike): BooleanExpr
  /**
   * The sum with a whole number.
   * @example input.count.plus(1).atMost(10) // ${input.count} + 1 <= 10
   */
  plus(value: number | IntegerExpr): IntegerExpr
  /**
   * The sum with an exact number, which is an exact number too.
   * @example input.count.plus('0.5').above(input.amount) // ${input.count} + 0.5 > ${input.amount}
   */
  plus(value: DecimalText | DecimalExpr): DecimalExpr
  /**
   * What is left without a whole number.
   * @example input.count.minus(1).atLeast(0) // ${input.count} - 1 >= 0
   */
  minus(value: number | IntegerExpr): IntegerExpr
  /**
   * What is left without an exact number, which is an exact number too.
   * @example input.count.minus(input.fee).above('0') // ${input.count} - ${input.fee} > 0
   */
  minus(value: DecimalText | DecimalExpr): DecimalExpr
  /**
   * So many times.
   * @example input.count.times(2).below(100) // ${input.count} * 2 < 100
   */
  times(value: number | IntegerExpr): IntegerExpr
  /**
   * Times an exact number, which is an exact number too.
   * @example input.count.times(input.fee).atMost('50.00') // ${input.count} * ${input.fee} <= 50.00
   */
  times(value: DecimalText | DecimalExpr): DecimalExpr
  /**
   * Divided by a number. The result is an exact number: 3 by 4 is 0.75.
   * @example input.count.dividedBy(4).above('0.5') // ${input.count} / 4 > 0.5
   */
  dividedBy(value: number | DecimalText | NumberLike): DecimalExpr
  /**
   * The number as people write it in a language, rounded to so many digits when they are named.
   * @example input.count.writtenIn('de', 2) // format_number(${input.count}, "de", 2)
   */
  writtenIn(language: Language | TextExpr, digits?: Digits): TextExpr
  /**
   * In so many equal parts, as a list. All parts together are exactly the number, and the first ones get what is left. `digits`: how many a part has
   * after the point, 0 for pieces. Without it, those of the currency, or 2.
   * @example input.count.inParts(2, 0).contains(1) // contains(in_parts(${input.count}, 2, 0), 1)
   */
  inParts<const Places extends Digits | undefined = undefined>(count: number | IntegerExpr, digits?: Places): ListExpr<PartOf<Places>>
}

/** An exact number of the case, such as an amount of money. A fixed amount beside it is a text in quotes: `'500.00'`. */
export interface DecimalExpr extends Any<'decimal'> {
  /**
   * The same number.
   * @example input.fee.is('0.00') // ${input.fee} == 0.00
   */
  is(value: DecimalText | NumberLike): BooleanExpr
  /**
   * Another number.
   * @example input.fee.isNot('0.00') // ${input.fee} != 0.00
   */
  isNot(value: DecimalText | NumberLike): BooleanExpr
  /**
   * True when it is one of these numbers.
   * @example input.fee.oneOf('4.90', '9.90') // one_of(${input.fee}, 4.90, 9.90)
   */
  oneOf(...values: (DecimalText | NumberLike)[]): BooleanExpr
  /**
   * More than this.
   * @example input.amount.above('500') // ${input.amount} > 500
   */
  above(value: DecimalText | NumberLike): BooleanExpr
  /**
   * Less than this.
   * @example input.amount.below('10.00') // ${input.amount} < 10.00
   */
  below(value: DecimalText | NumberLike): BooleanExpr
  /**
   * This or more.
   * @example input.amount.atLeast('0.01') // ${input.amount} >= 0.01
   */
  atLeast(value: DecimalText | NumberLike): BooleanExpr
  /**
   * This or less.
   * @example input.amount.atMost('5000.00') // ${input.amount} <= 5000.00
   */
  atMost(value: DecimalText | NumberLike): BooleanExpr
  /**
   * The sum.
   * @example input.amount.plus(input.fee).atMost('5000.00') // ${input.amount} + ${input.fee} <= 5000.00
   */
  plus(value: DecimalText | NumberLike): DecimalExpr
  /**
   * What is left without the other number.
   * @example input.amount.minus(input.fee).above('0') // ${input.amount} - ${input.fee} > 0
   */
  minus(value: DecimalText | NumberLike): DecimalExpr
  /**
   * Times the other number.
   * @example input.fee.times(input.count).below(input.amount) // ${input.fee} * ${input.count} < ${input.amount}
   */
  times(value: DecimalText | NumberLike): DecimalExpr
  /**
   * Divided by the other number.
   * @example input.amount.dividedBy(input.count).atMost('250.00') // ${input.amount} / ${input.count} <= 250.00
   */
  dividedBy(value: DecimalText | NumberLike): DecimalExpr
  /**
   * Rounded as on an invoice: a half goes away from zero. Without digits, to a whole number.
   * @example input.amount.dividedBy('3').rounded(2).above('200.00') // round(${input.amount} / 3, 2) > 200.00
   */
  rounded(digits?: Digits): DecimalExpr
  /**
   * The number alone, without its currency.
   * @example input.amount.asDecimal().above('500') // decimal(${input.amount}) > 500
   */
  asDecimal(): DecimalExpr
  /**
   * The number as people write it in a language, rounded to so many digits when they are named.
   * @example input.amount.writtenIn('de', 2) // format_number(${input.amount}, "de", 2)
   */
  writtenIn(language: Language | TextExpr, digits?: Digits): TextExpr
  /**
   * In so many equal parts, as a list. All parts together are exactly the amount, and the first ones get what is left. `digits`: how many a part has
   * after the point, 0 for pieces. Without it, those of the currency, or 2.
   * @example input.amount.inParts(3).largest().atMost('500.00') // max(in_parts(${input.amount}, 3)) <= 500.00
   */
  inParts<const Places extends Digits | undefined = undefined>(count: number | IntegerExpr, digits?: Places): ListExpr<PartOf<Places>>
}

/** True or false, from a field or from a comparison. */
export interface BooleanExpr extends Any<'boolean'> {
  /**
   * The same: true with true, false with false.
   * @example input.paid.is(true) // ${input.paid} == true
   */
  is(value: boolean | BooleanExpr): BooleanExpr
  /**
   * True when this and all the others are true.
   * @example input.paid.and(input.amount.above('500')) // ${input.paid} and ${input.amount} > 500
   */
  and(...others: BooleanExpr[]): BooleanExpr
  /**
   * True when this or one of the others is true.
   * @example input.urgent.or(input.amount.above('500')) // ${input.urgent} or ${input.amount} > 500
   */
  or(...others: BooleanExpr[]): BooleanExpr
  /**
   * The opposite.
   * @example input.paid.not() // not ${input.paid}
   */
  not(): BooleanExpr
}

/** A day of the case. A fixed day beside it is written as `'2027-01-31'`. */
export interface DateExpr extends Any<'date'> {
  /**
   * The same day.
   * @example input.due.is('2027-03-31') // ${input.due} == 2027-03-31
   */
  is(value: Day | DateExpr): BooleanExpr
  /**
   * Another day.
   * @example input.due.isNot(input.bought) // ${input.due} != ${input.bought}
   */
  isNot(value: Day | DateExpr): BooleanExpr
  /**
   * Later than this day.
   * @example input.due.above(input.bought) // ${input.due} > ${input.bought}
   */
  above(value: Day | DateExpr): BooleanExpr
  /**
   * Earlier than this day.
   * @example input.bought.below('2027-02-01') // ${input.bought} < 2027-02-01
   */
  below(value: Day | DateExpr): BooleanExpr
  /**
   * This day or later.
   * @example input.due.atLeast('2027-01-01') // ${input.due} >= 2027-01-01
   */
  atLeast(value: Day | DateExpr): BooleanExpr
  /**
   * This day or earlier.
   * @example input.due.atMost('2027-12-31') // ${input.due} <= 2027-12-31
   */
  atMost(value: Day | DateExpr): BooleanExpr
  /**
   * So much later, or earlier with a number below zero. Where a month is shorter, it is its last day. Working days are Monday to Friday, without the holidays.
   * @example input.due.plus(1, 'months').above(input.bought) // date_add(${input.due}, 1, "months") > ${input.bought}
   */
  plus(count: number | IntegerExpr, unit: DayUnit, holidays?: ListExpr<any>): DateExpr
  /**
   * The first day of its month.
   * @example input.due.monthStart().is('2027-03-01') // month_start(${input.due}) == 2027-03-01
   */
  monthStart(): DateExpr
  /**
   * The last day of its month.
   * @example input.due.monthEnd().is('2027-03-31') // month_end(${input.due}) == 2027-03-31
   */
  monthEnd(): DateExpr
  /**
   * The day as a text: dd, MM and yyyy, and MMMM and EEEE for the names of months and days.
   * @example input.due.written('d. MMMM yyyy', { language: 'de' }) // format_date(${input.due}, "d. MMMM yyyy", "de")
   */
  written(pattern: string, writing?: Pick<DateWriting, 'language'>): TextExpr
}

/** A moment of the case. A fixed moment beside it is written with its zone: `'2027-01-31T14:30:00Z'`. */
export interface TimeExpr extends Any<'time'> {
  /**
   * The same moment.
   * @example input.paidAt.is('2027-03-01T09:30:00Z') // ${input.paidAt} == 2027-03-01T09:30:00Z
   */
  is(value: string | TimeExpr): BooleanExpr
  /**
   * Another moment.
   * @example input.paidAt.isNot(input.sentAt) // ${input.paidAt} != ${input.sentAt}
   */
  isNot(value: string | TimeExpr): BooleanExpr
  /**
   * Later than this moment.
   * @example input.sentAt.above(input.paidAt) // ${input.sentAt} > ${input.paidAt}
   */
  above(value: string | TimeExpr): BooleanExpr
  /**
   * Earlier than this moment.
   * @example input.paidAt.below('2027-04-01T00:00:00Z') // ${input.paidAt} < 2027-04-01T00:00:00Z
   */
  below(value: string | TimeExpr): BooleanExpr
  /**
   * This moment or later.
   * @example input.paidAt.atLeast('2027-03-01T00:00:00Z') // ${input.paidAt} >= 2027-03-01T00:00:00Z
   */
  atLeast(value: string | TimeExpr): BooleanExpr
  /**
   * This moment or earlier.
   * @example input.paidAt.atMost(input.sentAt) // ${input.paidAt} <= ${input.sentAt}
   */
  atMost(value: string | TimeExpr): BooleanExpr
  /**
   * So much later, or earlier with a number below zero. Where a month is shorter, it is its last day. Working days are Monday to Friday, without the holidays.
   * @example input.paidAt.plus(1, 'months').above(input.sentAt) // date_add(${input.paidAt}, 1, "months") > ${input.sentAt}
   */
  plus(count: number | IntegerExpr, unit: TimeUnit, holidays?: ListExpr<any>): TimeExpr
  /**
   * The first day of its month.
   * @example input.paidAt.monthStart().is('2027-03-01') // month_start(${input.paidAt}) == 2027-03-01
   */
  monthStart(): DateExpr
  /**
   * The last day of its month.
   * @example input.paidAt.monthEnd().is('2027-03-31') // month_end(${input.paidAt}) == 2027-03-31
   */
  monthEnd(): DateExpr
  /**
   * The moment as a text, by the clock of a place.
   * @example input.paidAt.written('dd.MM.yyyy HH:mm', { zone: 'Europe/Berlin' }) // format_date(${input.paidAt}, "dd.MM.yyyy HH:mm", "Europe/Berlin")
   */
  written(pattern: string, writing?: DateWriting): TextExpr
}

/** How a value is compared, in quotes. */
export type Sign = '==' | '!=' | '<' | '<=' | '>' | '>='

/** A list of the case. Look at its items with the step `each`. */
export interface ListExpr<Item extends FieldSpec = FieldSpec> extends Any<'list'> {
  /**
   * True when one of its items is this value.
   * @example input.tags.contains('urgent') // contains(${input.tags}, "urgent")
   */
  contains(value: FixedOf<HoldsOf<Item>> | ExprOf<Item>): BooleanExpr
  /**
   * The number of its items.
   * @example input.tags.length().above(0) // len(${input.tags}) > 0
   */
  length(): IntegerExpr
  /**
   * The smallest of its items.
   * @example input.prices.smallest().atLeast('1.00') // min(${input.prices}) >= 1.00
   */
  smallest(): ExprOf<Item>
  /**
   * The largest of its items.
   * @example input.prices.largest().atMost('100.00') // max(${input.prices}) <= 100.00
   */
  largest(): ExprOf<Item>
  /**
   * The items whose field has a value.
   * @example input.lines.where('note').length().is(0) // len(where(${input.lines}, "note")) == 0
   */
  where(field: FieldPath<Item>): ListExpr<Item>
  /**
   * The items whose field fits. An item without the field never fits.
   * @example input.lines.where('price', '>', '100').length().above(0) // len(where(${input.lines}, "price", ">", 100)) > 0
   */
  where<const Path extends FieldPath<Item>>(field: Path, sign: Sign, value: FixedOf<HoldsOf<FieldAt<FieldsOf<Item>, Path>>> | AnyExpr): ListExpr<Item>
  /**
   * The items that fit, in a list of simple values.
   * @example input.tags.where('!=', 'new').length().above(0) // len(where(${input.tags}, "!=", "new")) > 0
   */
  where(sign: Sign, value: FixedOf<HoldsOf<Item>> | AnyExpr): ListExpr<Item>
  /**
   * In the order of their values, the smallest first. With `'down'` the largest comes first.
   * @example input.prices.sorted('down').first(3) // first(sort(${input.prices}, "down"), 3)
   */
  sorted(way?: 'up' | 'down'): ListExpr<Item>
  /**
   * In the order of a field, the smallest first. With `'down'` the largest comes first.
   * @example input.lines.sortedBy('price', 'down').first(10) // first(sort(${input.lines}, "price", "down"), 10)
   */
  sortedBy(field: FieldPath<Item>, way?: 'up' | 'down'): ListExpr<Item>
  /**
   * The first items, at most so many.
   * @example input.tags.first(2).contains('urgent') // contains(first(${input.tags}, 2), "urgent")
   */
  first(count: number | IntegerExpr): ListExpr<Item>
  /**
   * Each value only once, or of the items with the same value in a field only the first one.
   * @example input.lines.unique('part').length().above(1) // len(unique(${input.lines}, "part")) > 1
   */
  unique(field?: FieldPath<Item>): ListExpr<Item>
  /**
   * What stands in this field of each item, as a list.
   * @example input.lines.pick('price').largest().above('100') // max(pick(${input.lines}, "price")) > 100
   */
  pick<const Path extends FieldPath<Item>>(field: Path): ListExpr<FieldAt<FieldsOf<Item>, Path>>
  /**
   * All its numbers or amounts together, exactly.
   * @example input.lines.sum('price').above('500') // sum(${input.lines}, "price") > 500
   */
  sum(field?: FieldPath<Item>): DecimalExpr
  /**
   * Its texts as one text, with this between them.
   * @example input.tags.joined(', ') // join(${input.tags}, ", ")
   */
  joined(between: string): TextExpr
  /**
   * With another list as one: items with the same key become one item with the fields of both. `'all'` keeps every item and holds when nothing is
   * said, `'both'` only pairs, `'left'` every item of this list. A name that both have gets `_2` behind it in the other one.
   * @example input.lines.mergedWith(input.stock, 'part = number', 'left') // merge(${input.lines}, ${input.stock}, "part = number", "left")
   */
  mergedWith<Other extends FieldSpec, const Key extends string>(other: ListExpr<Other>, key: Key, keep?: 'all' | 'both' | 'left'): ListExpr<Merged<Item, Other, Key>>
  /**
   * The items with the same value in a field together: one item for each value, with this field and the list `items`.
   * @example input.lines.groupedBy('plant').length().atMost(5) // len(group(${input.lines}, "plant")) <= 5
   */
  groupedBy<const Key extends string>(key: Key): ListExpr<Grouped<Item, Key>>
  /**
   * The sum of a field for each value of another one, exactly.
   * @example input.lines.sumsBy('plant', 'price').pick('price').largest().above('500') // max(pick(group_sum(${input.lines}, "plant", "price"), "price")) > 500
   */
  sumsBy<const Key extends string, const What extends string>(key: Key, field: What): ListExpr<Summed<Item, Key, What>>
  /**
   * Each item with its part of an amount in a new field. All parts together are exactly the amount, to the last cent. `by`: the field that says how
   * large each part is beside the others. `digits`: how many it has after the point, 0 for pieces. Without it, those of the currency, or 2.
   * @example input.lines.sharing(input.amount, 'discount', { by: 'price' }).sum('discount').is(input.amount) // sum(share_out(${input.lines}, ${input.amount}, "discount", "price"), "discount") == ${input.amount}
   */
  sharing<const Name extends string, const Places extends Digits | undefined = undefined>(amount: DecimalText | NumberLike, name: Name, how?: { by?: FieldPath<Item>; digits?: Places }): ListExpr<With<Item, { [One in Name]: PartOf<Places> }>>
  /**
   * Cut into lists with at most so many items, for a system that takes only so many at a time.
   * @example input.lines.inChunks(100).length().atMost(50) // len(chunk(${input.lines}, 100)) <= 50
   */
  inChunks(count: number | IntegerExpr): ListExpr<Field<{ kind: 'list'; of: Item }, false>>
  /**
   * A list of lists as one list, or all items of the lists that stand in a field.
   * @example input.lines.groupedBy('plant').flattened('items') // flatten(group(${input.lines}, "plant"), "items")
   */
  flattened<const Path extends string = ''>(field?: Path): ListExpr<Inside<Item, Path>>
  /**
   * A table in CSV with these fields as columns, and a first line with their headings.
   * @example input.lines.asCsv('part = Part number, price', { separator: ';', language: 'de' }) // to_csv(${input.lines}, "part = Part number, price", ";", "de")
   */
  asCsv(columns: string, writing?: TableWriting): TextExpr
  /**
   * The list in a short form for a model: the names of the fields stand there once, and each entry is one line. An agent gets it without this, with `lists`.
   * @example input.lines.asShortTable() // to_short_table(${input.lines})
   */
  asShortTable(): TextExpr
}

/** An object of the case: each field by its name. Ask with `isMissing(value)` whether it is there. */
export type ObjectExpr<S extends Shape> = { readonly [Name in keyof S]: ExprOf<S[Name]> } & { readonly [HOLDS]: 'object' }

/** Values that have a name each, as one object. */
export type NamedExpr<Values> = { readonly [Name in keyof Values]: Values[Name] } & { readonly [HOLDS]: 'object' }

/** A value that no schema describes. It can be passed on, compared and asked about. */
export interface UnknownExpr extends Any<'unknown'> {
  readonly [field: string]: any
}

type ExprOfHolds<What> = What extends { kind: 'text'; of: infer Of extends string }
  ? TextExpr<Of>
  : What extends { kind: 'integer' }
    ? IntegerExpr
    : What extends { kind: 'decimal' }
      ? DecimalExpr
      : What extends { kind: 'boolean' }
        ? BooleanExpr
        : What extends { kind: 'date' }
          ? DateExpr
          : What extends { kind: 'time' }
            ? TimeExpr
            : What extends { kind: 'list'; of: infer Item extends FieldSpec }
              ? ListExpr<Item>
              : What extends { kind: 'object'; of: infer Inside extends Shape }
                ? ObjectExpr<Inside>
                : never

/**
 * The object that stands for a field of this kind in an expression.
 *
 * Where the kind is not known, it is a value without a schema, which lets everything through. This is on purpose: when a description has
 * a mistake at another place, such as a field that is missing, TypeScript checks the functions in it without the kinds of the fields.
 * With a strict type they would all be marked, and the real mistake would stand at the end of a long message or not at all.
 */
export type ExprOf<Spec> = [FieldSpec] extends [Spec] ? UnknownExpr : ExprOfHolds<HoldsOf<Spec>>

/** The field that holds what an expression gives: the other way round of `ExprOf`. */
export type SpecOf<Value> = 0 extends 1 & Value
  ? FieldSpec
  : Value extends TextExpr<infer Of>
    ? Field<{ kind: 'text'; of: Of }, false>
    : Value extends ListExpr<infer Item>
      ? Field<{ kind: 'list'; of: Item }, false>
      : Value extends IntegerExpr
        ? 'integer'
        : Value extends DecimalExpr
          ? 'decimal'
          : Value extends BooleanExpr
            ? 'boolean'
            : Value extends DateExpr
              ? 'date'
              : Value extends TimeExpr
                ? 'date-time'
                : FieldSpec

/** A fixed value that fits a field of this kind. */
export type FixedOf<What> = What extends { kind: 'text'; of: infer Of extends string }
  ? Of
  : What extends { kind: 'integer' }
    ? number
    : What extends { kind: 'decimal' }
      ? DecimalText
      : What extends { kind: 'boolean' }
        ? boolean
        : What extends { kind: 'date' }
          ? Day
          : What extends { kind: 'time' }
            ? string
            : What extends { kind: 'list'; of: infer Item extends FieldSpec }
              ? readonly ValueFor<Item>[]
              : What extends { kind: 'object'; of: infer Inside extends Shape }
                ? { readonly [Name in keyof Inside]?: ValueFor<Inside[Name]> }
                : never

/** A reference as it stands in a file: `'${input.amount}'`. For who knows the format and wants to write it directly. */
export type ReferenceText = `\${${string}}`

/** What can be given to a field of this kind: the value of the case, a fixed value, or a reference as text. */
export type ValueFor<Spec> =
  | ExprOf<Spec>
  | FixedOf<HoldsOf<Spec>>
  | ReferenceText
  | (HoldsOf<Spec> extends { kind: 'decimal' } ? IntegerExpr : never)
  // a text with values of the case in it, for a field that takes any text. A field with fixed values takes one of them, or a value of the case.
  | (HoldsOf<Spec> extends { kind: 'text'; of: infer Of } ? (string extends Of ? string : never) : never)

/** Every object that stands for a value of the case. */
export interface AnyExpr {
  readonly [HOLDS]: string
}

/** For whom a run works: whoever talks with the agent, or started the run in their own name. Null in a run for nobody, such as one that a schedule starts. */
type PersonText = Field<{ kind: 'text'; of: string; orNull: true }, false>
/** The run in which an expression is looked at. */
export type RunExpr = ObjectExpr<{ id: 'text'; caseId: 'text'; startedAt: 'date-time'; person: { id: PersonText; name: PersonText; email: PersonText } }>

/** An expression that is true or false: built with the objects, or written as the text of the format. */
export type Condition = BooleanExpr | string

// --- What happens when the package is built -----------------------------------------------------------------------------------------------

type Kind = 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | 'time' | 'list' | 'object' | 'unknown'

type Node =
  /** `bare`: a column of a row, which stands in a condition or a formula with its name alone. */
  | { kind: 'ref'; path: string; bare?: true }
  | { kind: 'lit'; text: string }
  | { kind: 'op'; level: number; op: string; left: Node; right: Node }
  | { kind: 'not'; of: Node }
  | { kind: 'call'; name: string; args: Node[] }

interface Inner {
  node: Node
  kind: Kind
  schema?: DataSchema
  /** For a sentence: "the input of the action "book-refund"". */
  of: string
  used: boolean
  /** Made only to remember where the code of the project looked at this value last. */
  seen?: Error
}

const TERM = Symbol('nexgile.adk.term')

/**
 * What went wrong in a function that describes an expression, or in a value that is passed on.
 *
 * @example
 * try {
 *   not(true as never)
 * } catch (error) {
 *   // true of JavaScript is no condition of the case: "!", "&&" or a comparison sign gave it
 *   if (error instanceof ExpressionError) console.error(error.message)
 * }
 */
export class ExpressionError extends Error {
  /** The line of the project that it is about, when that is known better than by the place where it was thrown. */
  place?: CodePlace | null
}

/** Where the code of the project looked at a value last. */
const seenAt = (inner: Inner): CodePlace | null => placeIn(inner.seen?.stack)

/**
 * The line of a sign of JavaScript on a value of the case. V8 names the line of the sign itself. JavaScriptCore names the last call before
 * it, which can stand some lines higher, and then the line where the value was read is nearer: it is the later one of the two.
 */
function signPlace(thrown: CodePlace | null, read: CodePlace | null): CodePlace | null {
  if (!thrown || !read) return thrown ?? read
  if (thrown.file !== read.file) return thrown
  return read.line > thrown.line || (read.line === thrown.line && read.column > thrown.column) ? read : thrown
}

const LEVEL = { or: 1, and: 2, not: 3, compare: 4, add: 5, multiply: 6, atom: 7 } as const

function levelOf(node: Node): number {
  return node.kind === 'op' ? node.level : node.kind === 'not' ? LEVEL.not : LEVEL.atom
}

function write(node: Node): string {
  switch (node.kind) {
    case 'ref':
      // a column with the name of a word of the language needs the sign that it is a column
      return !node.bare ? `\${${node.path}}` : isKeptWord(node.path) ? `\${row.${node.path}}` : node.path
    case 'lit':
      return node.text
    case 'call':
      return `${node.name}(${node.args.map(write).join(', ')})`
    case 'not':
      // brackets only where the meaning needs them, as the kit for Python writes it
      return `not ${levelOf(node.of) < LEVEL.not ? `(${write(node.of)})` : write(node.of)}`
    case 'op': {
      const logic = node.level <= LEVEL.and
      // "and" beside "or" always gets brackets, and so does everything that binds weaker than this sign
      const side = (child: Node, right: boolean) => {
        const level = levelOf(child)
        const sameLogic = logic && child.kind === 'op' && child.op === node.op
        const brackets = logic ? !sameLogic && level <= LEVEL.and : level < node.level || (level === node.level && (right || node.level === LEVEL.compare))
        return brackets ? `(${write(child)})` : write(child)
      }
      return `${side(node.left, false)} ${node.op} ${side(node.right, true)}`
    }
  }
}

let scope: Set<Inner> | null = null

function made(inner: Omit<Inner, 'used'>): Inner {
  const whole: Inner = { ...inner, used: false }
  if (scope) {
    scope.add(whole)
    whole.seen = new Error()
  }
  return whole
}

const innerOf = (value: unknown): Inner | null => ((typeof value === 'object' || typeof value === 'function') && value !== null ? ((value as { [TERM]?: Inner })[TERM] ?? null) : null)

/** True for an object that stands for a value of the case. */
export const isExpr = (value: unknown): boolean => innerOf(value) !== null

function kindOf(schema: DataSchema | undefined): Kind {
  if (!schema) return 'unknown'
  if (schema.type === 'integer' || schema.type === 'boolean') return schema.type
  if (schema.type === 'array') return 'list'
  if (schema.type === 'object') return 'object'
  return schema.format === 'decimal' ? 'decimal' : schema.format === 'date' ? 'date' : schema.format === 'date-time' ? 'time' : 'text'
}

const JS_SIGN =
  'A sign of JavaScript (such as >, <, +, - or ==) does not work on a value of the case. This function is called once, when the package is built, and the value is not known then. ' +
  "Write it with the methods: input.amount.above('500'), input.country.is('DE'), a.plus(b). Join conditions with .and(...) and .or(...), and turn one around with .not()."

function asText(inner: Inner): string {
  if (inner.node.kind !== 'ref') throw new ExpressionError(`Nothing is calculated inside a text: only a value of the case can stand there, and this is "${write(inner.node)}". Put the calculation into a rule, and use its result.`)
  inner.used = true
  return write(inner.node)
}

function toPrimitive(inner: Inner): (hint: string) => string {
  return (hint) => {
    if (hint === 'string') return asText(inner)
    const error = new ExpressionError(JS_SIGN)
    error.place = signPlace(placeIn(error.stack), seenAt(inner))
    throw error
  }
}

const QUIET = new Set(['then', 'toJSON', 'constructor', 'inspect', 'nodeType', 'asymmetricMatch', '$$typeof', 'length'])

/**
 * The methods that reshape a list, a day or a text. A value without a schema can also have a field of that name, and a project may use it
 * since before the method was there: `look.output.first.is('x')` stays the field, and `look.output.first(…)` is the method.
 */
const OR_A_FIELD = new Set([
  'asCsv', 'asDate', 'asJson', 'asMoment', 'asNumberIn', 'asRows', 'asShortRows', 'asShortTable', 'base64Decoded', 'base64Encoded', 'first', 'flattened', 'groupedBy', 'hashed', 'inChunks', 'joined', 'mergedWith',
  'monthEnd', 'monthStart', 'pick', 'sharing', 'sorted', 'sortedBy', 'sum', 'sumsBy', 'unique', 'urlDecoded', 'urlEncoded', 'where', 'written', 'writtenAs', 'writtenIn',
])

/** `method`: what happens when the value is called, for a field that has the name of a method. */
function term(inner: Inner, method?: (...args: unknown[]) => unknown): unknown {
  if (inner.kind !== 'object' && inner.kind !== 'unknown') return new Value(inner)
  const known = inner.schema?.type === 'object' ? inner.schema : undefined
  const children = new Map<string, unknown>()
  const methods = new Value(inner) as unknown as Record<string, unknown>
  return new Proxy(method ? () => undefined : (Object.create(null) as object), {
    apply(_, __, args: unknown[]) {
      inner.used = true
      return method!(...args)
    },
    get(_, name) {
      if (name === TERM) return inner
      if (name === Symbol.toPrimitive) return toPrimitive(inner)
      if (name === 'toString') return () => asText(inner)
      if (typeof name === 'symbol') return undefined
      if (known ? !Object.hasOwn(known.properties, name) : QUIET.has(name) || (typeof methods[name] === 'function' && !OR_A_FIELD.has(name))) {
        if (!known && typeof methods[name] === 'function') return (methods[name] as (...args: unknown[]) => unknown).bind(methods)
        if (QUIET.has(name)) return undefined
        const names = Object.keys(known!.properties)
        throw new ExpressionError(`There is no field "${name}" in ${inner.of}. ${names.length === 0 ? 'It has no fields.' : `Its fields are: ${names.slice(0, 30).join(', ')}.`}`)
      }
      inner.used = true
      if (!children.has(name)) {
        const from = inner.node.kind === 'ref' ? inner.node : null
        const node: Node = { kind: 'ref', path: from?.path ? `${from.path}.${name}` : name, ...(from?.bare ? { bare: true } : {}) }
        children.set(name, term(made({ node, kind: kindOf(known?.properties[name]), schema: known?.properties[name], of: `"${name}" of ${inner.of}` }), !known && OR_A_FIELD.has(name) ? (methods[name] as () => unknown).bind(methods) : undefined))
      } else {
        const child = innerOf(children.get(name))!
        child.used = false
        if (scope) child.seen = new Error()
      }
      return children.get(name)
    },
    has: (_, name) => name === TERM || (typeof name === 'string' && (known ? Object.hasOwn(known.properties, name) : true)),
    ownKeys: () => (known ? Object.keys(known.properties) : []),
    getOwnPropertyDescriptor: (_, name) => (typeof name === 'string' && known && Object.hasOwn(known.properties, name) ? { enumerable: true, configurable: true } : undefined),
    set() {
      throw new ExpressionError('A value of the case cannot be changed here. A workflow changes something only through an action.')
    },
  })
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MOMENT = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/
const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/

const ESCAPES: Readonly<Record<string, string>> = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\t': '\\t', '\r': '\\r' }

/** A text between double quotes, as the kit for Python writes it too: the same package has the same bytes in both languages. */
function quoted(value: string): string {
  if (value.includes('${')) throw new ExpressionError('A fixed text in an expression cannot hold "${": it would be read as a reference. Compare with the value itself, not with its name.')
  return `"${value.replace(/[\\"\n\t\r]/g, (char) => ESCAPES[char]!)}"`
}

/** A sign that can be seen: no control character and no separator but the space. */
const SEEN = /^[^\p{C}\p{Z}]$/u

/** A pattern between quotes. `\d` and `\.` stay as a person knows them, although a text of the language begins a sign of its own there. */
function quotedPattern(pattern: string): string {
  quoted(pattern)
  let written = ''
  const signs = [...pattern]
  for (let at = 0; at < signs.length; at++) {
    const sign = signs[at]!
    if (sign !== '\\') {
      written += quoted(sign).slice(1, -1)
      continue
    }
    const after = signs[++at] ?? ''
    const plain = after !== '' && (after === ' ' || SEEN.test(after)) && !'ntr\\"\''.includes(after)
    written += (plain ? '\\' : '\\\\') + (after === '' ? '' : quoted(after).slice(1, -1))
  }
  return `"${written}"`
}

/** A fixed value as it is written in an expression, by what stands beside it. */
function fixed(value: unknown, beside: Kind): Node {
  const wrong = (wanted: string): never => {
    throw new ExpressionError(`${wanted} This is ${value === null ? 'null' : typeof value === 'string' ? `the text "${value.slice(0, 40)}"` : typeof value === 'object' ? 'an object' : `the ${typeof value} ${String(value)}`}.`)
  }
  if (typeof value === 'boolean') return beside === 'boolean' || beside === 'unknown' ? { kind: 'lit', text: String(value) } : wrong('true and false can only be compared with a field that is true or false.')
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return wrong("A number with a point is written as a text in quotes, so that no digit is lost: '499.90'.")
    if (beside === 'text' || beside === 'boolean' || beside === 'date' || beside === 'time') return wrong(`A number cannot stand beside ${beside === 'text' ? 'a text' : beside === 'boolean' ? 'true or false' : 'a day or a moment'}.`)
    return { kind: 'lit', text: String(value) }
  }
  if (typeof value !== 'string') return wrong('A fixed value in an expression is a text, a number, true or false.')
  if (beside === 'decimal' || beside === 'integer') return DECIMAL.test(value) ? { kind: 'lit', text: value } : wrong("A number is written with digits and a point: '5000.00'.")
  if (beside === 'date') return DAY.test(value) ? { kind: 'lit', text: value } : wrong("A day is written as year, month and day: '2027-01-31'.")
  if (beside === 'time') return MOMENT.test(value) ? { kind: 'lit', text: value } : wrong("A moment is written as day, time and time zone: '2027-01-31T14:30:00Z'.")
  if (beside === 'boolean') return wrong('A field that is true or false is compared with true or false, not with a text.')
  return { kind: 'lit', text: quoted(value) }
}

function nodeOf(value: unknown, beside: Kind): Node {
  const inner = innerOf(value)
  if (!inner) return fixed(value, beside)
  inner.used = true
  return inner.node
}

const result = (node: Node, kind: Kind, of = 'an expression', schema?: DataSchema): never => term(made({ node, kind, of, schema })) as never

const SIGNS: readonly string[] = ['==', '!=', '<', '<=', '>', '>='] satisfies readonly Sign[]
const isDigits = (digits: unknown): boolean => typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 6

/** What stands in quotes because it belongs to the package and not to the case: a field, a pattern, a key. */
function named(method: string, value: unknown): Node {
  if (typeof value !== 'string') throw new ExpressionError(`.${method}() takes a text that is written here, such as the name of a field. It is never taken from a value of the case.`)
  return { kind: 'lit', text: quoted(value) }
}
const digitsNode = (digits: unknown): Node[] => (digits === undefined ? [] : [{ kind: 'lit', text: String(digits) }])
const names = (method: string, value: unknown): Node[] => (value === undefined ? [] : [named(method, value)])
const texts = (...values: unknown[]): Node[] => values.filter((value) => value !== undefined).map((value) => nodeOf(value, 'text'))
const table = ({ separator, language }: TableWriting = {}): Node[] => (separator === undefined && language === undefined ? [] : texts(separator ?? ',', language))

/** The schema of a field of an item, by its path. */
const fieldIn = (item: DataSchema | undefined, path: unknown): DataSchema | undefined =>
  String(path).split('.').reduce<DataSchema | undefined>((schema, name) => (schema?.type === 'object' && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined), item)

/** The shape of the list that a function gives, as the check of the format sees it. `lists`: the shapes of its first arguments. */
function schemaOfCall(name: string, node: Node, lists: readonly (DataSchema | undefined)[]): DataSchema | undefined {
  const parsed = parseExpression(write(node))
  if (!parsed.ok || parsed.expr.kind !== 'call' || lists.includes(undefined)) return undefined
  const args = parsed.expr.args.map((expr, place): CheckedArg => ({ expr, type: place < lists.length ? typeOfData(lists[place]!) : expr.kind === 'literal' ? { kind: expr.type } : null }))
  let isRight = true
  const type = functionOf(name)!.check(args, () => (isRight = false))
  return isRight ? (dataOfType(type) ?? undefined) : undefined
}

/** A value beside a field. Its schema says whether a text such as `'100'` is a number or a text. */
const fixedIn = (value: unknown, schema: DataSchema | undefined): Node => nodeOf(value, kindOf(schema))

/** Every method of every kind. The types show for each kind only those that mean something. */
class Value {
  readonly [TERM]: Inner
  constructor(inner: Inner) {
    this[TERM] = inner
  }

  private need(method: string, ...kinds: Kind[]): Inner {
    const inner = this[TERM]
    if (inner.kind !== 'unknown' && !kinds.includes(inner.kind)) {
      const say: Record<Kind, string> = { text: 'a text', integer: 'a whole number', decimal: 'a number', boolean: 'true or false', date: 'a day', time: 'a moment', list: 'a list', object: 'an object', unknown: 'a value' }
      throw new ExpressionError(`.${method}() is for ${kinds.map((kind) => say[kind]).join(', ')}, and ${inner.of} is ${say[inner.kind]}.`)
    }
    inner.used = true
    return inner
  }

  private compare(method: string, op: string, value: unknown, kinds: Kind[]) {
    const inner = this.need(method, ...kinds)
    return result({ kind: 'op', level: LEVEL.compare, op, left: inner.node, right: nodeOf(value, inner.kind) }, 'boolean')
  }

  private math(method: string, op: string, level: number, value: unknown) {
    const inner = this.need(method, 'integer', 'decimal')
    const other = innerOf(value)
    const whole = inner.kind === 'integer' && op !== '/' && (other ? other.kind === 'integer' : typeof value === 'number')
    return result({ kind: 'op', level, op, left: inner.node, right: nodeOf(value, inner.kind) }, whole ? 'integer' : 'decimal')
  }

  private call(method: string, name: string, kinds: Kind[], gives: Kind, ...more: Node[]) {
    const inner = this.need(method, ...kinds)
    const node: Node = { kind: 'call', name, args: [inner.node, ...more] }
    return result(node, gives, 'an expression', gives === 'list' ? schemaOfCall(name, node, [inner.schema]) : undefined)
  }

  is(value: unknown) { return this.compare('is', '==', value, ['text', 'integer', 'decimal', 'boolean', 'date', 'time']) }
  isNot(value: unknown) { return this.compare('isNot', '!=', value, ['text', 'integer', 'decimal', 'boolean', 'date', 'time']) }
  above(value: unknown) { return this.compare('above', '>', value, ['integer', 'decimal', 'date', 'time']) }
  below(value: unknown) { return this.compare('below', '<', value, ['integer', 'decimal', 'date', 'time']) }
  atLeast(value: unknown) { return this.compare('atLeast', '>=', value, ['integer', 'decimal', 'date', 'time']) }
  atMost(value: unknown) { return this.compare('atMost', '<=', value, ['integer', 'decimal', 'date', 'time']) }
  plus(value: unknown, unit?: unknown, holidays?: unknown) {
    const { kind } = this[TERM]
    if (unit === undefined && kind !== 'date' && kind !== 'time') return this.math('plus', '+', LEVEL.add, value)
    if (typeof unit !== 'string') throw new ExpressionError(".plus() of a day needs a number and a unit: .plus(2, 'weeks').")
    return this.call('plus', 'date_add', ['date', 'time'], kind, nodeOf(value, 'integer'), named('plus', unit), ...(holidays === undefined ? [] : [nodeOf(holidays, 'list')]))
  }
  minus(value: unknown) { return this.math('minus', '-', LEVEL.add, value) }
  times(value: unknown) { return this.math('times', '*', LEVEL.multiply, value) }
  dividedBy(value: unknown) { return this.math('dividedBy', '/', LEVEL.multiply, value) }

  oneOf(...values: unknown[]) {
    const inner = this.need('oneOf', 'text', 'integer', 'decimal')
    if (values.length === 0) throw new ExpressionError('.oneOf() needs at least one value to compare with.')
    return result({ kind: 'call', name: 'one_of', args: [inner.node, ...values.map((value) => nodeOf(value, inner.kind))] }, 'boolean')
  }

  isMissing() {
    const inner = this[TERM]
    if (inner.node.kind !== 'ref') throw new ExpressionError(`Only a value of the case can be missing, and this is "${write(inner.node)}".`)
    inner.used = true
    return result({ kind: 'call', name: 'is_missing', args: [inner.node] }, 'boolean')
  }

  contains(value: unknown) {
    const inner = this.need('contains', 'text', 'list')
    const item = inner.kind === 'list' && inner.schema?.type === 'array' ? kindOf(inner.schema.items) : inner.kind === 'list' ? 'unknown' : 'text'
    return result({ kind: 'call', name: 'contains', args: [inner.node, nodeOf(value, item)] }, 'boolean')
  }
  startsWith(part: unknown) { return this.call('startsWith', 'starts_with', ['text'], 'boolean', nodeOf(part, 'text')) }
  endsWith(part: unknown) { return this.call('endsWith', 'ends_with', ['text'], 'boolean', nodeOf(part, 'text')) }
  isRightNumber(kind: unknown) {
    if (!isCheckedNumber(kind as string)) throw new ExpressionError(`.isRightNumber() takes which number it is: ${CHECKED_NUMBERS.map((one) => `'${one}'`).join(', ')}.`)
    return this.call('isRightNumber', 'is_right_number', ['text'], 'boolean', nodeOf(kind, 'text'))
  }
  matches(pattern: unknown) {
    if (typeof pattern !== 'string') throw new ExpressionError('The pattern of .matches() is a fixed text that is written here. It is never taken from a value of the case.')
    return this.call('matches', 'matches', ['text'], 'boolean', { kind: 'lit', text: quotedPattern(pattern) })
  }
  lower() { return this.call('lower', 'lower', ['text'], 'text') }
  trimmed() { return this.call('trimmed', 'trim', ['text'], 'text') }
  length() { return this.call('length', 'len', ['text', 'list'], 'integer') }
  asInteger() { return this.call('asInteger', 'number', ['text'], 'integer') }
  asDecimal() { return this.call('asDecimal', 'decimal', ['text', 'decimal', 'integer'], 'decimal') }
  rounded(digits?: unknown) {
    if (digits !== undefined && !isDigits(digits)) throw new ExpressionError('.rounded() takes the digits after the point, from 0 to 6.')
    return this.call('rounded', 'round', ['decimal', 'integer'], 'decimal', ...(digits === undefined ? [] : [{ kind: 'lit' as const, text: String(digits) }]))
  }
  smallest() { return this.call('smallest', 'min', ['list'], this.itemKind()) }
  largest() { return this.call('largest', 'max', ['list'], this.itemKind()) }

  where(first: unknown, second?: unknown, third?: unknown) {
    const inner = this.need('where', 'list')
    const given = [first, second, third].filter((one) => one !== undefined)
    const isSign = typeof first === 'string' && SIGNS.includes(first)
    const [sign, value] = isSign ? [first, second] : [second, third]
    if (given.length !== (isSign ? 2 : sign === undefined ? 1 : 3) || (sign !== undefined && !(typeof sign === 'string' && SIGNS.includes(sign)))) throw new ExpressionError(".where() takes a field, a sign and a value: .where('price', '>', '100'). In a list of simple values it takes the sign and the value, and with a field alone it gives the items that have it.")
    const item = inner.schema?.type === 'array' ? inner.schema.items : undefined
    const beside = isSign ? item : fieldIn(item, first)
    return this.call('where', 'where', ['list'], 'list', ...(isSign ? [] : [named('where', first)]), ...(sign === undefined ? [] : [named('where', sign), fixedIn(value, beside)]))
  }
  sorted(way?: unknown) { return this.call('sorted', 'sort', ['list'], 'list', ...names('sorted', way)) }
  sortedBy(field: unknown, way?: unknown) { return this.call('sortedBy', 'sort', ['list'], 'list', named('sortedBy', field), ...names('sortedBy', way)) }
  first(count: unknown) { return this.call('first', 'first', ['list'], 'list', nodeOf(count, 'integer')) }
  unique(field?: unknown) { return this.call('unique', 'unique', ['list'], 'list', ...names('unique', field)) }
  pick(field: unknown) { return this.call('pick', 'pick', ['list'], 'list', named('pick', field)) }
  sum(field?: unknown) { return this.call('sum', 'sum', ['list'], 'decimal', ...names('sum', field)) }
  joined(between: unknown) { return this.call('joined', 'join', ['list'], 'text', named('joined', between)) }
  mergedWith(other: unknown, key: unknown, keep?: unknown) {
    const list = innerOf(other)
    if (!list || (list.kind !== 'list' && list.kind !== 'unknown')) throw new ExpressionError(".mergedWith() takes another list of the case: input.lines.mergedWith(input.prices, 'part').")
    list.used = true
    const inner = this.need('mergedWith', 'list')
    const node: Node = { kind: 'call', name: 'merge', args: [inner.node, list.node, named('mergedWith', key), ...names('mergedWith', keep)] }
    return result(node, 'list', 'an expression', schemaOfCall('merge', node, [inner.schema, list.schema]))
  }
  groupedBy(key: unknown) { return this.call('groupedBy', 'group', ['list'], 'list', named('groupedBy', key)) }
  sumsBy(key: unknown, field: unknown) { return this.call('sumsBy', 'group_sum', ['list'], 'list', named('sumsBy', key), named('sumsBy', field)) }
  sharing(amount: unknown, name: unknown, { by, digits }: { by?: unknown; digits?: unknown } = {}) {
    if (digits !== undefined && !isDigits(digits)) throw new ExpressionError('.sharing() takes the digits after the point, from 0 to 6.')
    const inner = this.need('sharing', 'list')
    const whole = nodeOf(amount, 'decimal')
    const node: Node = { kind: 'call', name: 'share_out', args: [inner.node, whole, named('sharing', name), ...names('sharing', by), ...digitsNode(digits)] }
    return result(node, 'list', 'an expression', schemaOfCall('share_out', node, [inner.schema, innerOf(amount)?.schema ?? { type: 'string', format: 'decimal' }]))
  }
  inParts(count: unknown, digits?: unknown) {
    if (digits !== undefined && !isDigits(digits)) throw new ExpressionError('.inParts() takes the digits after the point, from 0 to 6.')
    return this.call('inParts', 'in_parts', ['decimal', 'integer'], 'list', nodeOf(count, 'integer'), ...digitsNode(digits))
  }
  inChunks(count: unknown) { return this.call('inChunks', 'chunk', ['list'], 'list', nodeOf(count, 'integer')) }
  flattened(field?: unknown) { return this.call('flattened', 'flatten', ['list'], 'list', ...names('flattened', field)) }
  asCsv(columns: unknown, writing?: TableWriting) { return this.call('asCsv', 'to_csv', ['list'], 'text', named('asCsv', columns), ...table(writing)) }
  asShortTable() { return this.call('asShortTable', 'to_short_table', ['list'], 'text') }
  asShortRows() { return this.call('asShortRows', 'parse_short_table', ['text'], 'unknown') }
  asRows(columns: unknown, writing?: TableWriting) { return this.call('asRows', 'parse_csv', ['text'], 'list', named('asRows', columns), ...table(writing)) }

  asDate(pattern: unknown, writing: DateWriting = {}) { return this.day('asDate', pattern, writing, 'date') }
  asMoment(pattern: unknown, writing: DateWriting = {}) { return this.day('asMoment', pattern, writing, 'time') }
  private day(method: string, pattern: unknown, { zone, language }: DateWriting, gives: 'date' | 'time') {
    if (typeof pattern === 'string' && /H/.test(pattern.replace(/'[^']*'/g, '')) !== (gives === 'time')) throw new ExpressionError(gives === 'date' ? '.asDate() reads a day, and this pattern has hours. Write .asMoment(…) for a day with its time.' : '.asMoment() reads a day with its time, and this pattern has no hour (HH). Write .asDate(…) for a day.')
    return this.call(method, 'parse_date', ['text'], gives, named(method, pattern), ...texts(zone, language))
  }
  written(pattern: unknown, { zone, language }: DateWriting = {}) { return this.call('written', 'format_date', ['date', 'time'], 'text', named('written', pattern), ...texts(zone, language)) }
  monthStart() { return this.call('monthStart', 'month_start', ['date', 'time'], 'date') }
  monthEnd() { return this.call('monthEnd', 'month_end', ['date', 'time'], 'date') }

  asNumberIn(language: unknown) { return this.call('asNumberIn', 'parse_number', ['text'], 'decimal', nodeOf(language, 'text')) }
  writtenAs(pattern: unknown) { return this.call('writtenAs', 'write_as', ['text'], 'text', named('writtenAs', pattern)) }
  writtenIn(language: unknown, digits?: unknown) {
    if (digits !== undefined && !isDigits(digits)) throw new ExpressionError('.writtenIn() takes the digits after the point, from 0 to 6.')
    return this.call('writtenIn', 'format_number', ['decimal', 'integer'], 'text', nodeOf(language, 'text'), ...(digits === undefined ? [] : [{ kind: 'lit' as const, text: String(digits) }]))
  }
  asJson() { return this.call('asJson', 'parse_json', ['text'], 'unknown') }
  base64Encoded() { return this.call('base64Encoded', 'base64_encode', ['text'], 'text') }
  base64Decoded() { return this.call('base64Decoded', 'base64_decode', ['text'], 'text') }
  urlEncoded() { return this.call('urlEncoded', 'url_encode', ['text'], 'text') }
  urlDecoded() { return this.call('urlDecoded', 'url_decode', ['text'], 'text') }
  hashed(key?: unknown, as?: unknown) { return this.call('hashed', 'hash', ['text'], 'text', ...names('hashed', key), ...names('hashed', as)) }

  private itemKind(): Kind {
    const { schema } = this[TERM]
    return schema?.type === 'array' ? kindOf(schema.items) : 'unknown'
  }

  and(...others: unknown[]) { return this.logic('and', LEVEL.and, others) }
  or(...others: unknown[]) { return this.logic('or', LEVEL.or, others) }
  private logic(op: 'and' | 'or', level: number, others: unknown[]) {
    let node = this.need(op, 'boolean').node
    if (others.length === 0) throw new ExpressionError(`.${op}() needs at least one other condition.`)
    for (const other of others) node = { kind: 'op', level, op, left: node, right: conditionNode(other, `.${op}()`) }
    return result(node, 'boolean')
  }
  not() { return result({ kind: 'not', of: this.need('not', 'boolean').node }, 'boolean') }

  [Symbol.toPrimitive](hint: string): string { return toPrimitive(this[TERM])(hint) }
  toString(): string { return asText(this[TERM]) }
  toJSON(): string { return asText(this[TERM]) }
}

function conditionNode(value: unknown, where: string): Node {
  const inner = innerOf(value)
  if (!inner) {
    throw new ExpressionError(
      typeof value === 'boolean'
        ? `${where} got ${value} of JavaScript and not a condition of the case. This happens when "!", "&&", "||" or a comparison sign of JavaScript stands there: they decide at once, before a value is known. ${JS_SIGN}`
        : `${where} needs a condition of the case, such as input.amount.above('500').`,
    )
  }
  if (inner.kind !== 'boolean' && inner.kind !== 'unknown') throw new ExpressionError(`${where} needs something that is true or false, and ${inner.of} is not. Compare it first: .is(...), .above(...).`)
  inner.used = true
  return inner.node
}

// --- Functions of the language that belong to no value ------------------------------------------------------------------------------------

/**
 * True when the condition is false.
 *
 * @example
 * when: ({ input }) => not(input.country.is('DE'))
 */
export function not(condition: BooleanExpr): BooleanExpr {
  return result({ kind: 'not', of: conditionNode(condition, 'not()') }, 'boolean')
}

function joined(op: 'and' | 'or', level: number, conditions: unknown[]): BooleanExpr {
  if (conditions.length === 0) throw new ExpressionError(`${op === 'and' ? 'all' : 'any'}() needs at least one condition.`)
  const nodes = conditions.map((condition) => conditionNode(condition, `${op === 'and' ? 'all' : 'any'}()`))
  return result(nodes.reduce((left, right) => ({ kind: 'op', level, op, left, right })), 'boolean')
}

/**
 * True when every condition is true.
 *
 * @example
 * when: ({ input }) => all(input.amount.above('500'), input.country.is('DE'))
 */
export function all(...conditions: BooleanExpr[]): BooleanExpr {
  return joined('and', LEVEL.and, conditions)
}

/**
 * True when at least one condition is true.
 *
 * @example
 * when: ({ input }) => any(input.country.is('DE'), input.country.is('AT'))
 */
export function any(...conditions: BooleanExpr[]): BooleanExpr {
  return joined('or', LEVEL.or, conditions)
}

/**
 * True when there is no value: the field is not there or is null, or its step was skipped. An empty text is a value.
 *
 * @example
 * when: ({ input }) => not(isMissing(input.customer)).and(input.customer.country.is('DE'))
 */
export function isMissing(value: Any<string> | { readonly [HOLDS]: 'object' }): BooleanExpr {
  const inner = innerOf(value)
  if (!inner || inner.node.kind !== 'ref') throw new ExpressionError('isMissing() asks about a value of the case, such as input.note.')
  inner.used = true
  return result({ kind: 'call', name: 'is_missing', args: [inner.node] }, 'boolean')
}

/**
 * The day on which the run started, in the time zone of the workflow. It stays the same when a run is continued on another day.
 *
 * @example
 * when: ({ input }) => input.due.below(today())
 */
export function today(): DateExpr {
  return result({ kind: 'call', name: 'today', args: [] }, 'date')
}

/**
 * How many days the end is after the start, by the calendar. Below zero when it is before.
 *
 * @example
 * when: ({ input }) => daysBetween(input.invoiceDate, today()).atMost(30)
 */
export function daysBetween(start: Day | DateExpr | TimeExpr, end: Day | DateExpr | TimeExpr): IntegerExpr {
  const side = (value: unknown) => nodeOf(value, innerOf(value)?.kind === 'time' ? 'time' : 'date')
  return result({ kind: 'call', name: 'days_between', args: [side(start), side(end)] }, 'integer')
}

/**
 * How many minutes the end is after the start, each of them without its seconds. Below zero when it is before. Hours are `dividedBy(60)` of it.
 *
 * @example
 * when: ({ input }) => minutesBetween(input.askedAt, input.answeredAt).atMost(90)
 */
export function minutesBetween(start: string | TimeExpr, end: string | TimeExpr): IntegerExpr {
  return result({ kind: 'call', name: 'minutes_between', args: [nodeOf(start, 'time'), nodeOf(end, 'time')] }, 'integer')
}

/**
 * How many working days the end is after the start: Monday to Friday, without the holidays. Below zero when it is before.
 *
 * In a number of the company the words of its map say which days count, and no list of holidays stands there. Where the map has more than one kind, name the title of the word:
 * `workingDaysBetween(row.ordered_on, row.shipped_on, 'Working day')`.
 *
 * @example
 * when: ({ input }) => workingDaysBetween(input.invoiceDate, input.due).atLeast(5)
 */
export function workingDaysBetween(start: Day | DateExpr | TimeExpr, end: Day | DateExpr | TimeExpr, holidays?: ListExpr<any> | string): IntegerExpr {
  const side = (value: unknown) => nodeOf(value, innerOf(value)?.kind === 'time' ? 'time' : 'date')
  return result({ kind: 'call', name: 'working_days_between', args: [side(start), side(end), ...(holidays === undefined ? [] : [nodeOf(holidays, typeof holidays === 'string' ? 'text' : 'list')])] }, 'integer')
}

function ofObject(name: 'keys' | 'values', method: string, value: unknown): never {
  const inner = innerOf(value)
  if (!inner || (inner.kind !== 'object' && inner.kind !== 'unknown')) throw new ExpressionError(`${method}() takes an object of the case, such as input.customer.`)
  inner.used = true
  return result({ kind: 'call', name, args: [inner.node] }, 'list')
}

/**
 * The names of the fields of an object that have a value, in the order of the alphabet.
 *
 * @example
 * when: ({ input }) => fieldNames(input.customer).contains('country')
 */
export function fieldNames(value: { readonly [HOLDS]: 'object' } | UnknownExpr): ListExpr<'text'> {
  return ofObject('keys', 'fieldNames', value)
}

/**
 * What stands in the fields of an object, in the same order as `fieldNames` has their names.
 *
 * @example
 * when: ({ input }) => fieldValues(input.customer).length().above(1)
 */
export function fieldValues(value: { readonly [HOLDS]: 'object' } | UnknownExpr): ListExpr {
  return ofObject('values', 'fieldValues', value)
}

function extreme(name: 'min' | 'max', values: unknown[]): never {
  const first = values.map(innerOf).find((inner) => inner !== null)
  if (values.length < 2 || !first) throw new ExpressionError(`${name === 'min' ? 'smallest' : 'largest'}() compares at least two values, and one of them is a value of the case.`)
  return result({ kind: 'call', name, args: values.map((value) => nodeOf(value, first.kind)) }, first.kind)
}

/**
 * The smallest of several numbers, amounts, days or moments.
 *
 * @example
 * sumOf: ({ input }) => smallest(input.amount, input.open)
 */
export function smallest<T extends NumberLike | DateExpr | TimeExpr>(first: T, ...others: (T | DecimalText | number)[]): T {
  return extreme('min', [first, ...others])
}

/**
 * The largest of several numbers, amounts, days or moments.
 *
 * @example
 * until: ({ input }) => largest(input.due, input.promised)
 */
export function largest<T extends NumberLike | DateExpr | TimeExpr>(first: T, ...others: (T | DecimalText | number)[]): T {
  return extreme('max', [first, ...others])
}

// --- For the functions that build a package ------------------------------------------------------------------------------------------------

/** The object that stands for a value of the case: `root('input', { amount: 'decimal' }, 'the input of the action "book-refund"')`. */
export function root(path: string, shape: Fields | DataSchema | undefined, of: string): never {
  const schema = shape === undefined ? undefined : typeof (shape as DataSchema).type === 'string' && ['string', 'integer', 'boolean', 'array', 'object'].includes((shape as DataSchema).type) && isSchema(shape) ? (shape as DataSchema) : objectOf(shape as Fields)
  const inner: Inner = { node: { kind: 'ref', path }, kind: kindOf(schema), schema, of, used: true }
  return term(inner) as never
}

const SCHEMAS: Partial<Record<Kind, DataSchema>> = {
  text: { type: 'string' }, integer: { type: 'integer' }, decimal: { type: 'string', format: 'decimal' }, boolean: { type: 'boolean' }, date: { type: 'string', format: 'date' }, time: { type: 'string', format: 'date-time' },
}

/** The schema of what an expression gives, when it is known. */
export function schemaOfValue(value: unknown): DataSchema | undefined {
  const inner = innerOf(value)
  return inner?.schema ?? (inner ? SCHEMAS[inner.kind] : undefined)
}

/** The path of a reference, `steps.look.output.status`. Null: it is no reference. */
export const pathOf = (value: unknown): string | null => {
  const inner = innerOf(value)
  return inner?.node.kind === 'ref' ? inner.node.path : null
}

/** The object for something that is calculated and has a name from then on. It keeps its kind, also when no schema is known. */
export function namedValue(path: string, value: unknown, schema: DataSchema | undefined, of: string): never {
  return term({ node: { kind: 'ref', path }, kind: schema ? kindOf(schema) : (innerOf(value)?.kind ?? 'unknown'), schema, of, used: true }) as never
}

/** One row of the table of an object. Its columns are written with their names alone: `region == "DE"`. */
export function rowOf<F extends Shape>(fields: F, of: string): ObjectExpr<F> {
  const schema = objectOf(fields)
  return term({ node: { kind: 'ref', path: '', bare: true }, kind: 'object', schema, of, used: true }) as ObjectExpr<F>
}

/** A row of another table, in a number over a thing. Its columns stand behind the name of the table: `order_line.pieces`. */
export const rowOfTable = (id: string, fields: Shape, of: string): ObjectExpr<Shape> =>
  term({ node: { kind: 'ref', path: id.replaceAll('-', '_'), bare: true }, kind: 'object', schema: objectOf(fields), of, used: true }) as ObjectExpr<Shape>

/** What a formula says about all rows: `sum(net_amount, region == "DE")`. `share`: that of a percentile, which stands between the two. */
export const ofRows = (name: string, kind: 'integer' | 'decimal', value: unknown, only: unknown, share?: string): never => {
  const inner = value === undefined ? null : innerOf(value)
  if (value !== undefined && !inner) throw new ExpressionError(`${name}() needs a column of the row or something that is calculated from one, such as row.net_amount.`)
  if (share !== undefined && !/^0\.\d*[1-9]\d*$/.test(String(share))) throw new ExpressionError(`${name}() needs a share between 0 and 1 as a text: '0.9' is the value that 90 of a hundred stay below.`)
  if (inner) inner.used = true
  return result({ kind: 'call', name, args: [...(inner ? [inner.node] : []), ...(share === undefined ? [] : [{ kind: 'lit' as const, text: share }]), ...(only === undefined ? [] : [conditionNode(only, `${name}()`)])] }, kind)
}

/** Another number of the map in a formula, by its name: `1000 * claims / orders`. */
export const numberNamed = (id: string): DecimalExpr => term({ node: { kind: 'ref', path: id.replaceAll('-', '_'), bare: true }, kind: 'decimal', schema: undefined, of: `the number "${id}"`, used: true }) as never

/** A schema of the format, and not a shape of the kit with a field that is called "type". */
function isSchema(value: unknown): boolean {
  const type = (value as { type?: unknown }).type
  if (type === 'object') return typeof (value as { properties?: unknown }).properties === 'object'
  if (type === 'array') return typeof (value as { items?: unknown }).items === 'object'
  return typeof type === 'string'
}

const OF_PERSON = text({ nullable: true })
/** The object for the run. */
export const runRoot = (): RunExpr => root('run', { id: 'text', caseId: 'text', startedAt: 'date-time', person: { id: OF_PERSON, name: OF_PERSON, email: OF_PERSON } }, 'the run')

/** The schema of one item of a list of the case, when a schema says what the list holds. */
export function itemsOf(list: unknown): DataSchema | undefined {
  const schema = innerOf(list)?.schema
  return schema?.type === 'array' ? schema.items : undefined
}

/** The schema of one field, for who needs the type of an output. */
export const schemaOf = (spec: FieldSpec): DataSchema => dataOf(spec)

const DANGLING =
  'JavaScript decides "if", "&&", "||", "!" and "? :" at once, when the package is built, and a value of the case is not known then: such a condition would always count as true. ' +
  'Write .and(...), .or(...) and .not() in an expression, and the step "choose" in a workflow. If the value is only not needed, take it out.'

/**
 * Calls a function of the project that describes something, and sees to it that everything it looked at is part of what it gave back.
 * `keep` marks what the result holds.
 */
export function describing<T>(run: () => T, keep: (value: T) => void): T {
  const outer = scope
  const mine = new Set<Inner>()
  scope = mine
  try {
    const value = run()
    keep(value)
    const lost = [...mine].find((inner) => !inner.used)
    if (lost) {
      const error = new ExpressionError(`"${write(lost.node)}" was looked at here and is not part of the result. ${DANGLING}`)
      error.place = seenAt(lost)
      throw error
    }
    return value
  } finally {
    scope = outer
    if (outer) for (const inner of mine) outer.add(inner)
  }
}

/** Marks every value of the case in what a function gave back as a part of the result, however deep it stands. */
export function touch(value: unknown): void {
  const inner = innerOf(value)
  if (inner) inner.used = true
  else if (Array.isArray(value)) value.forEach(touch)
  else if (typeof value === 'object' && value !== null) Object.values(value).forEach(touch)
}

/** The text of an expression that is true or false. */
export function conditionText(value: unknown, where: string): string {
  if (typeof value === 'string') return value
  return write(conditionNode(value, where))
}

/** The text of an expression that gives a value. */
export function expressionText(value: unknown, where: string): string {
  if (typeof value === 'string') return value
  const inner = innerOf(value)
  if (!inner) throw new ExpressionError(`${where} needs a value of the case or something that was calculated from one. This is ${value === null ? 'null' : typeof value === 'object' ? 'an object' : `${typeof value} ${String(value)}`}.`)
  inner.used = true
  return write(inner.node)
}

/** A text in which values of the case stand: the text itself, or one value. */
export function templateText(value: unknown, where: string): string {
  if (typeof value === 'string') return value
  const inner = innerOf(value)
  if (!inner) throw new ExpressionError(`${where} is a text. Values of the case stand in it like this: \`Refund for \${input.invoiceId}\`.`)
  return asText(inner)
}

/** A value that is passed on (`with`, `output`, the body of a call): fixed values, values of the case, and lists and objects of them. */
export function passedOn(value: unknown, where: string): unknown {
  const inner = innerOf(value)
  if (inner) return asText(inner)
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) return value
    throw new ExpressionError(`${where}: a number with a point is written as a text in quotes, so that no digit is lost: '${Number.isFinite(value) ? value : '0.10'}'.`)
  }
  if (Array.isArray(value)) return value.map((item, index) => passedOn(item, `${where}[${index}]`))
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([name, item]) => [name, passedOn(item, `${where}.${name}`)]))
  throw new ExpressionError(`${where}: ${typeof value === 'function' ? 'a function' : `a value of the kind ${typeof value}`} cannot be written into a package.`)
}
