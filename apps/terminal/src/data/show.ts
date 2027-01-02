/** An answer as a person reads it in the terminal, as a program reads it (`--json`), and as a file for a spreadsheet (`--csv`). The values are those of the card in the app. */
import type { MapAnswer } from '@nexgile/platform-client'
import type { CompanyMapNumberOffer, CompanyMapNumberValue } from '@nexgile/platform-client/schemas/company-map-numbers'
import { CSV_BEGIN, csvLines, csvNumber } from '@nexgile/shared/audit/csv'
import { changeOf, checkOf, isSafe, lineName, numberInWords, otherOf, priceInWords, sizeInWords, unitBeside, withNames } from '@nexgile/shared/databases/answer-words'
import { type AnswerFrom, restsInWords, sourceInWords, sourcesIn } from '@nexgile/shared/databases/missing'
import type { Tone } from '../screen/colors'
import { clean, fit, lineWidth, pad, width, wrap, type Line, type Piece } from '../screen/text'
import { t } from '../words'

type Card = NonNullable<MapAnswer['card']>
/** An answer, by whichever way it came: the one number, or lines with one value or several. */
export interface Shown {
  id: string | null
  question: string
  organisation: string
  as: string
  value: string | null
  unit: string | null
  period: string | null
  /** What the lines are for, such as `country`, and the values in each. `name` empty: there is only one. */
  table: { heads: string[]; columns: string[]; rows: Array<{ of: Array<string | null>; values: Array<string | null> }>; isCut: boolean } | null
  /** The approved number that stands there as it is. */
  number: { id: string; title: string } | null
  counted: Array<{ kind: string; id: string; title: string }>
  check: Card['check']['state']
  /** The sources that only the second way asked. */
  checkedIn: string[]
  sources: string[]
  /** Those of them that are copies of a database, and how many seconds each is behind. Null: a little, and nobody can say how much. */
  copies: Array<{ source: string; behind: number | null }>
  askedAt: string | null
  /** When the version of the map was approved with which it was asked. */
  mapAt: string | null
  /** What belongs beside the number, in sentences. */
  says: string[]
  statements: Array<{ title: string; text: string }>
  /** Small things about how it was worked out. */
  facts: string[]
  usd: number | null
}

const list = (names: readonly string[]): string => new Intl.ListFormat('en', { type: 'conjunction' }).format(names)
const line = (text: string): string => clean(text).replace(/\s+/g, ' ').trim()

const copiesIn = (from: readonly AnswerFrom[]): Shown['copies'] => sourcesIn(from).flatMap(({ source, behind }) => (behind === undefined ? [] : [{ source, behind: behind === 'unknown' ? null : behind }]))

export function ofCard(answer: MapAnswer, at: { organisation: string; as: string }): Shown {
  const card = withNames(answer.card!, 'en')
  const { points, look, check, counted = [] } = card
  const change = changeOf(card, 'en')
  const other = otherOf(card, 'en')
  const rests = restsInWords(card, 'en', t)
  const number = counted.find(({ kind, id }) => kind === 'number' && id === card.checkedNumber)
  return {
    id: answer.id, question: answer.question, ...at, value: card.kind === 'number' ? card.value : null, unit: card.unit, period: card.period,
    table: points && { heads: [look?.labelColumn ?? '', ...(points.series.length > 1 ? [look?.seriesColumn ?? ''] : [])], columns: points.series.map(({ name }) => name), rows: points.labels.map((label, row) => ({ of: [label], values: points.series.map(({ values }) => values[row] ?? null) })), isCut: points.isCut },
    number: card.checkedNumber === undefined ? null : { id: card.checkedNumber, title: number?.title ?? card.checkedNumber },
    counted: counted.map(({ kind, id, title }) => ({ kind, id, title })), check: check.state, checkedIn: check.sources ?? [], sources: card.from?.length ? sourcesIn(card.from).map(({ source }) => source) : [card.connection], copies: copiesIn(card.from ?? []), askedAt: card.askedAt, mapAt: card.mapAt ?? null,
    says: [
      ...(card.dataUntil === null ? [] : [t('dataAnswer.asOf', { time: card.dataUntil })]),
      ...(change === null ? [] : [t(change.key, change.values)]),
      // rows that found no partner in another source: whoever reads the number has to know it first
      ...rests.beside,
      ...(card.outsideMap ? [t('dataAnswer.outsideMap')] : []),
      ...(card.notTaken ? [[t('dataAnswer.notTaken', { count: card.notTaken.numbers.length, titles: list(card.notTaken.numbers.map(({ title }) => title)) }), ...(card.notTaken.why === null ? [] : [t('dataAnswer.notTakenWhy', { why: card.notTaken.why })])].join(' ')] : []),
      ...(card.ownRows ? [t('dataAnswer.ownRows')] : []),
      ...(card.differs ?? []),
      ...(card.why === null ? [] : [card.why]),
      ...(other === null ? [] : [t(other.key, other.values)]),
      ...(check.state !== 'same' && check.because ? [check.because] : []),
      ...rests.below,
      ...card.notes.filter(({ entry }) => !counted.some(({ kind, id }) => entry === `${kind}/${id}`)).map(({ about, note, by, entry }) => t(entry !== undefined ? 'dataAnswer.noteOfMap' : by === null ? 'dataAnswer.noteOfNobody' : 'dataAnswer.note', { about, note, name: by ?? '' })),
    ],
    statements: [
      ...(card.statement === null ? [] : [{ title: t(card.across ? 'dataAnswer.question' : 'dataAnswer.statement'), text: card.statement }]),
      ...(check.statement === null ? [] : [{ title: check.how === null ? t('dataAnswer.secondWay') : t('dataAnswer.secondWayBy', { how: check.how }), text: check.statement }]),
    ],
    facts: [...rests.from.map(({ source, says }) => `${source}: ${says}`), ...(card.tables.length > 0 ? [card.tables.join(', ')] : []), ...(card.bytes === null ? [] : [t('dataAnswer.read', { size: sizeInWords(card.bytes, 'en') })]), ...(card.usd === null ? [] : [priceInWords(card.usd, 'en')])],
    usd: answer.usd,
  }
}

/** A value that a token asked for by the name of a number. */
export function ofNumber(question: string, { number, from, to, by, value, lines, sources, notes, cameFrom, version, askedAt }: CompanyMapNumberValue, { splits }: Pick<CompanyMapNumberOffer, 'splits'>, at: { organisation: string; as: string }): Shown {
  const period = from === null || to === null ? null : from === to ? from : `${from} to ${to}`
  const { id, title, unit } = number
  return {
    id: null, question, ...at, value: lines === null ? value : null, unit, period,
    table: lines && { heads: by.map((one) => splits.find((split) => split.by === one)?.title ?? one), columns: [''], rows: lines.map((row) => ({ of: row.of, values: [row.value] })), isCut: false },
    number: { id, title }, counted: [{ kind: 'number', id, title }], check: 'none', checkedIn: [], sources, copies: copiesIn(cameFrom), askedAt, mapAt: version?.at ?? null, says: [...notes], statements: [], facts: [], usd: null,
  }
}

// ── for a person ──────────────────────────────────────────────────────────────

const piece = (text: string, tone?: Tone): Piece => (tone ? { text, style: { tone } } : { text })
const NOTHING = '–'
/** `168,200.10`: in a column the sign of the currency would stand before each. The unit is said once, below. */
export function amount(value: string | null, unit: string | null): string {
  if (value === null) return NOTHING
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return line(value)
  const isMoney = unit !== null && unitBeside(unit, 'en') === null && /^[A-Z]{3}$/.test(unit)
  if (!isMoney) return numberInWords(value, unit, 'en')
  const parts = new Intl.NumberFormat('en', { style: 'currency', currency: unit, currencyDisplay: 'code' }).formatToParts((isSafe(value) ? Number(value) : value) as Intl.StringNumericLiteral)
  return parts.filter(({ type }) => type !== 'currency' && type !== 'literal').map((part) => part.value).join('')
}

const BAR = 20
const GAP = '   '
/** More lines than that scroll away: the file has all. */
const MOST_LINES = 60

function rowsOf({ heads, columns, rows, isCut }: NonNullable<Shown['table']>, unit: string | null, cells: number, most: number): Line[] {
  const written = rows.slice(0, most).map(({ of, values }) => ({ of: of.map((one) => lineName(line(one ?? ''), t)), values: values.map((value) => amount(value, unit)), numbers: values.map((value) => (value === null ? null : Number(value))) }))
  const names = columns.map(line)
  const isWide = names.length > 1 || (heads.length > 1 && written[0]?.of.length === heads.length)
  // The head has a line of its own only where one value is not clear by itself
  const head = isWide ? { of: (written[0]?.of ?? []).map((_, at) => line(heads[at] ?? '')), values: names.some((name) => name !== '') ? names : [] } : null
  const all = [...(head ? [head] : []), ...written]
  const left = (written[0]?.of ?? []).map((_, at) => Math.max(...all.map(({ of }) => width(of[at]!))))
  const right = names.map((_, at) => Math.max(...all.map(({ values }) => width(values[at] ?? ''))))
  const taken = (sizes: readonly number[]) => sizes.reduce((sum, size) => sum + size + GAP.length, 2)
  const amounts = right.reduce((sum, size) => sum + size + GAP.length, 0)
  const more = [...(rows.length > most ? [`… and ${(rows.length - most).toLocaleString('en')} more lines. --csv has all of them.`] : []), ...(isCut ? [t('dataAnswer.moreRows')] : [])].flatMap((one) => wrap([piece(one, 'quiet')], cells, [piece('  ')]))
  // Too many values for one line: each gets its own
  if (names.length > 1 && taken(left.map((size) => Math.min(size, 12))) + amounts > cells) {
    const own = written.flatMap(({ of, values }) => values.map((value, at) => ({ of: [...of, names[at]!], value })))
    const size = Math.max(...own.map(({ value }) => width(value)))
    return [...own.map(({ of, value }): Line => { const room = Math.max(8, cells - size - 2 - GAP.length); return [piece('  '), ...pad([piece(fit(of.join(' · '), room))], Math.min(room, Math.max(...own.map((one) => width(one.of.join(' · ')))))), piece(`${GAP}${value.padStart(size)}`)] }), ...more]
  }
  // The names give way, the longest first, and never the values
  const room = cells - amounts
  while (taken(left) - GAP.length > room && Math.max(...left) > 8) left[left.indexOf(Math.max(...left))]! -= 1
  const highest = Math.max(0, ...written.flatMap(({ numbers }) => numbers.map((number) => Math.abs(number ?? 0))))
  const bar = Math.min(BAR, cells - taken(left) - amounts)
  const hasBars = names.length === 1 && written.length > 1 && highest > 0 && bar >= 5 && written.every(({ numbers: [number] }) => number === null || Number.isFinite(number))
  const row = ({ of, values }: { of: string[]; values: string[] }, tone?: Tone): Line => [
    piece('  '), ...of.flatMap((one, at) => { const name = [piece(fit(one, left[at]!), tone)]; const text = at === of.length - 1 && values.length === 0 ? name : pad(name, left[at]!); return at === 0 ? text : [piece(GAP), ...text] }),
    ...values.map((value, at) => piece(`${GAP}${' '.repeat(Math.max(0, right[at]! - width(value)))}${value}`, tone)),
  ]
  return [
    ...(head ? [row(head, 'quiet')] : []),
    ...written.map((one): Line => {
      const number = one.numbers[0] ?? null
      const long = number === null || !hasBars ? 0 : Math.max(number === 0 ? 0 : 1, Math.round((Math.abs(number) / highest) * bar))
      // below zero it is drawn in another way, and its sign stands at the number
      return long === 0 ? row(one) : [...row(one), piece(GAP), piece((number! < 0 ? '░' : '█').repeat(long), 'accent')]
    }),
    ...more,
  ]
}

/** `just now`, or when it was: an answer that somebody asked before is counted again, so it is hardly ever old. */
const since = (at: string, now: number): string => {
  const ms = now - Date.parse(at)
  return ms >= 0 && ms < 60_000 ? 'just now' : new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at))
}
const upper = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`

export function textOf(shown: Shown, { cells, now, hasStatement = false, hasHint = false, mostLines = MOST_LINES }: { cells: number; now: number; hasStatement?: boolean; hasHint?: boolean; mostLines?: number }): Line[] {
  const { value, unit, period, table, number, counted, check, checkedIn, sources, copies, askedAt, as, says, statements, facts } = shown
  const ways = checkOf({ state: check, sources: checkedIn.map(line) }, 'en')
  const words = (text: string, tone?: Tone): Line[] => wrap([piece(line(text), tone)], cells, [piece('  ')])
  const beside = unit === null ? null : unitBeside(unit, 'en')
  const what = number ? `${line(number.title)}${table && unit !== null && !/^(?:%|percent)$/i.test(unit) ? ` in ${line(unit)}` : ''} (${t('dataAnswer.checkedNumber').toLowerCase()})` : table && unit !== null ? `In ${line(unit)}` : null
  // how old a copy is stands at its name, as on the card in the app
  const source = sources.filter((name) => line(name) !== '').map((name) => {
    const copy = copies.find((one) => one.source === name)
    return sourceInWords({ source: line(name), ...(copy && { behind: copy.behind ?? 'unknown' }) }, 'en', t)
  }).join(', ')
  const foot = [
    what, table ? period && line(period) : null, number && check === 'none' ? null : t(ways.key, ways.values),
    [source, askedAt && since(askedAt, now)].filter(Boolean).join(', '), as === '' ? null : `as ${line(as)}`,
  ].filter((one): one is string => one !== null && one !== '')
  return [
    [],
    ...(value !== null ? [[piece('  '), { text: `${numberInWords(value, unit, 'en')}${beside === null ? '' : ` ${line(beside)}`}`, style: { bold: true } } as Piece], ...(period === null ? [] : words(period, 'quiet'))] : []),
    ...(value !== null && table && table.rows.length > 1 ? [[] as Line] : []),
    ...(table && (value === null || table.rows.length > 1) ? rowsOf(table, unit, cells, mostLines) : []),
    [],
    ...says.flatMap((one) => words(upper(one))),
    ...(number === null && counted.length > 0 ? words(`${t('dataAnswer.counted')} ${counted.map(({ title }) => title).join(', ')}`) : []),
    ...wrap([piece(foot.join(' · '), 'quiet')], cells, [piece('  ')]),
    ...(hasStatement ? [
      ...statements.flatMap(({ title, text }) => [[] as Line, ...words(title, 'quiet'), ...clean(text).split('\n').map((one): Line => [piece(`  ${one.trimEnd()}`)])]),
      ...(statements.length === 0 ? [[] as Line, ...words('There is no statement of its own: the number of the company map was asked as it stands there.', 'quiet')] : []),
      ...(facts.length > 0 ? [[] as Line, ...words(facts.join(', '), 'quiet')] : []),
    ] : []),
    ...(hasHint ? [[piece('  --json, --csv, --statement', 'quiet')] as Line] : []),
    [],
  ].filter((one, at, all) => lineWidth(one) > 0 || at === 0 || lineWidth(all[at - 1]!) > 0)
}

// ── for a program ─────────────────────────────────────────────────────────────

/** Signs that a terminal obeys, or that turn a line around, are written out: the value is the same for whoever reads the JSON. */
export const json = (value: unknown): string => JSON.stringify(value).replace(/[\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)

export const jsonOf = ({ id, question, organisation, as, value, unit, period, table, number, counted, check, checkedIn, sources, copies, askedAt, mapAt, says, statements, usd }: Shown) => ({
  answered: true, question, organisation, as, value, unit, period,
  /** Also of several values in one line: each gets a line of its own, and its name stands behind the others. */
  lines: table && table.rows.flatMap(({ of, values }) => values.map((one, at) => ({ of: table.columns.length > 1 ? [...of, table.columns[at]!] : of, value: one }))),
  is_cut: table?.isCut ?? false, number, counted, counted_in: { same: 'two ways', differs: 'two ways that differ', none: 'one way' }[check], counted_also_in: checkedIn, sources, copies: copies.map(({ source, behind }) => ({ source, behind_seconds: behind })), notes: says,
  statements: statements.map(({ text }) => text), asked_at: askedAt, map_at: mapAt, model_cost_usd: usd, id,
})

export function csvText({ value, unit, table, number }: Shown, isSemicolon: boolean): string {
  const separator = isSemicolon ? 'semicolon' : 'comma'
  const named = (name: string): string => clean(unit === null ? name : name === '' ? unit : `${name} (${unit})`)
  const text = (cell: string | null): string => (cell === null ? '' : clean(cell))
  const own = number?.title ?? ''
  const rows: string[][] = table
    ? [[...(table.rows[0]?.of ?? ['']).map((_, at) => clean(table.heads[at] ?? '')), ...table.columns.map((name) => named((table.columns.length === 1 && own) || name) || 'Value')], ...table.rows.map(({ of, values }) => [...of.map(text), ...values.map((one) => csvNumber(text(one), separator))])]
    : [[named(own) || 'Value'], [csvNumber(text(value), separator)]]
  // The mark is for Excel, which reads the one with semicolons by a double click. A program that reads the other one would take it for a part of the first name
  return `${isSemicolon ? CSV_BEGIN : ''}${csvLines(rows, separator, { keepsNumbers: true })}`
}
