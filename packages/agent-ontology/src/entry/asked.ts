/**
 * What only people can say about the questions that a table answers (docs/agents/questions.md): which rows each role sees, what may be done
 * with a column, by which clock a day begins, and the words of the company. A program that reads the database again knows none of it, so
 * what it finds then must neither take it away nor open a column again that somebody has closed.
 */
import type { EntryContent, EntryFields } from './entry.ts'
import type { OpenPoint } from './open.ts'

type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The clock by which a day of this table begins, or `undefined`. */
export const clockOf = ({ questions }: EntryFields): unknown => (isGroup(questions) ? questions.time_zone : undefined)

/** Questions go to this table, a column of it holds a time, and nobody has said by which clock its days begin. */
export const lacksClock = (content: EntryFields): boolean =>
  isGroup(content.questions) && clockOf(content) === undefined && isGroup(content.fields) && Object.values(content.fields).some((field) => isGroup(field) && field.format === 'date-time')

export const withClock = <Of extends EntryFields>(content: Of, clock: unknown): Of => (clock !== undefined && lacksClock(content) ? { ...content, questions: { ...(content.questions as Group), time_zone: clock } } : content)

/** What was found, with everything that people have said about its questions in the entry that is there. */
export function withPeoplesWords(found: EntryContent, known: EntryFields): EntryContent {
  // that its rows lie in each other, somebody has said of a link whose column does not show it
  if (known.inside === true && found.inside === undefined && isGroup(found.from) && isGroup(found.to) && found.from.object === found.to.object && found.many === 'from') return { ...found, inside: true }
  if (!isGroup(known.questions) || !isGroup(found.fields) || !isGroup(known.fields)) return found
  const byColumn = new Map(Object.entries(known.fields).flatMap(([name, field]) => (isGroup(field) ? [[field.column ?? name, field] as const] : [])))
  const [all, there] = [known.fields, found.fields]
  // a field that somebody has called something else holds the same column
  const now = (holder: unknown): string | undefined => {
    if (typeof holder !== 'string' || holder.includes('.')) return holder as string | undefined
    const column = isGroup(all[holder]) ? (all[holder].column ?? holder) : holder
    return Object.entries(there).find(([name, field]) => isGroup(field) && (field.column ?? name) === column)?.[0]
  }
  const fields = Object.entries(found.fields).map(([name, field]) => {
    const before = isGroup(field) ? byColumn.get(field.column ?? name) : undefined
    return [name, isGroup(field) && before ? withSaid(field, { ...before, ...(before.unit_field !== undefined && { unit_field: now(before.unit_field) }), ...(isGroup(before.rate) && { rate: { from: now(before.rate.from) ?? before.rate.from, to: now(before.rate.to) ?? before.rate.to } }) }) : field]
  })
  const { also, rows, time_zone: clock } = known.questions
  const questions = isGroup(found.questions) ? { ...found.questions, ...given({ rows, time_zone: clock, also: found.questions.also ?? also }) } : known.questions
  return { ...found, fields: Object.fromEntries(fields), questions }
}

/** A column with what people have said about it. What they allowed says nothing any more when it holds something else now, but a closed column stays closed. */
function withSaid(now: Group, before: Group): Group {
  if (before.agents_may === 'never' || before.personal === true) {
    // nobody needs the values of a column that no question touches, and those of a person stand in no package
    const { value_words: _words, examples: _examples, ...rest } = now
    return { ...rest, ...given({ personal: before.personal, agents_may: before.agents_may, also: now.also ?? before.also }) }
  }
  const found = withSaidRate(withSaidKept(withSaidDays(now, before), before), before)
  if (before.type !== found.type || before.format !== found.format) return now
  const { unit: _unit, unit_field: _holder, ...rest } = found
  // Either the unit of all rows or the field with the one of each, never both. Numbers of the company can add up a column that is there already, and whoever reads the source again must not make
  // them wrong: then people say it themselves, and until they do, an answer says that it adds up whatever unit stands there
  const isSaid = before.unit !== undefined || before.unit_field !== undefined || (Array.isArray(before.agents_may) && before.agents_may.includes('add_up'))
  const unit = isSaid ? { unit: before.unit, unit_field: before.unit_field } : { unit: found.unit, unit_field: found.unit_field }
  return { ...rest, ...given({ ...unit, agents_may: before.agents_may, tax: before.tax ?? now.tax, also: now.also ?? before.also, value_words: now.value_words ?? before.value_words }) }
}

/** Somebody has said that digits are days, and whoever reads the database again found only digits, as in a table with a few rows. */
function withSaidDays(now: Group, before: Group): Group {
  const isDigits = now.type === 'integer' || (now.type === 'string' && (now.format === undefined || now.format === 'decimal'))
  if (before.written === undefined || !isDigits) return now
  const { type: _type, format: _format, enum: _enum, minimum: _minimum, maximum: _maximum, currency: _currency, currency_field: _field, unit: _unit, unit_field: _holder, examples: _examples, value_words: _words, ...rest } = now
  return { ...rest, ...given({ type: before.type, format: before.format, nullable: before.nullable, written: before.written }) }
}

/**
 * In what a source keeps an amount, somebody has said, and whoever reads it again found only whole numbers. Or the other way around: the map has had the cents until now, and its numbers divide them
 * by a hundred themselves. Then it stays so until a person says it, because each of those numbers would be another one the next day.
 */
function withSaidKept(now: Group, before: Group): Group {
  const isAmount = ({ type, format }: Group): boolean => type === 'integer' || (type === 'string' && format === 'decimal')
  if (now.kept_in === before.kept_in || !isAmount(now) || !isAmount(before)) return now
  if (before.kept_in === undefined) { const { kept_in: _kept, format: _format, ...rest } = now; return { ...rest, ...given({ type: before.type, format: before.format, enum: before.enum, minimum: before.minimum, maximum: before.maximum }) } }
  const { enum: _enum, minimum: _minimum, maximum: _maximum, examples: _examples, value_words: _words, ...rest } = now
  return { ...rest, type: 'string', format: 'decimal', kept_in: before.kept_in }
}

/** Which way round a rate is, somebody has said. Or nobody has, and the numbers of the map work with what stands in the column: then it stays so until a person says it. */
function withSaidRate(now: Group, before: Group): Group {
  if (now.type !== 'string' || now.format !== 'decimal' || (now.rate === undefined && before.rate === undefined)) return now
  const { rate: _rate, ...rest } = now
  if (before.rate === undefined) return rest
  const { currency: _currency, currency_field: _field, tax: _tax, unit: _unit, unit_field: _holder, ...own } = rest
  return { ...own, rate: before.rate }
}

const given = (fields: Group): Group => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))

/** The points that this content has not answered already. */
export function unanswered(open: readonly OpenPoint[], content: EntryFields): OpenPoint[] {
  const { questions, fields } = content
  return open.filter(({ code, kind }) => {
    if (code === 'time_zone') return clockOf(content) === undefined
    if (code === 'rows_of_roles') return !(isGroup(questions) && Array.isArray(questions.rows) && questions.rows.length > 0)
    // (nobody has to say again what a column holds that stays as the map has it)
    if (code === 'kept_in') return isGroup(fields) && Object.values(fields).some((field) => isGroup(field) && field.kept_in !== undefined)
    if (code === 'rate') return isGroup(fields) && (kind === 'guess') === Object.values(fields).some((field) => isGroup(field) && field.rate !== undefined)
    if (code === 'inside') return content.inside === true
    if (code === 'agents_may') return !isGroup(fields) || Object.values(fields).some((field) => isGroup(field) && field.agents_may === undefined)
    return true
  })
}
