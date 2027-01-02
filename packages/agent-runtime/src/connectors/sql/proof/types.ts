/**
 * Every type of each database that a read gives to an agent, with its smallest, its largest and its empty value, and with what the agent gets of each of
 * them (RDY-4). What stands here comes from the documents of the makers, and `reads` was written down by hand: it is no word of the program that reads.
 */
import type { Json } from '../../../contracts/index.ts'
import type { AppSystem, SystemName } from '../settings.ts'

/** A time of a clock without a zone. What the agent gets of it depends on the zone of the connection. */
export interface OnTheClock { clock: string }
/** The value itself, or why nobody gets it: a file, or a day that JSON cannot hold. `ofDay`: zeros at the end of its fraction say nothing, and may be there.
 * `nine`: nine digits of a second, or the six of a copy that keeps no more; the report says how many came. */
export type Reads = { is: Json } | OnTheClock | { ofDay: string } | { nine: string; six: string } | { isLeftOut: true }

export interface TypeValue {
  /** Which one it is, such as `smallest`. */
  at: string
  /** As it stands in a statement. */
  written: string
  reads: Reads
}
export interface TypeOf {
  /** As somebody writes it behind the name of a column. */
  type: string
  values: readonly TypeValue[]
  /** Only a column of a table can have it, and no value in a question. */
  isOnlyInTables?: true
}

const is = (value: Json): Reads => ({ is: value })
export const LEFT_OUT: Reads = { isLeftOut: true }
const OUT = LEFT_OUT
const time = (text: string): Reads => ({ ofDay: text })
const clock = (text: string): Reads => ({ clock: text })
/** `3.4028235e38` with all its digits. */
const digits = (text: string, zeros: number): string => text + '0'.repeat(zeros)
const nines = (whole: number, fraction = 0): string => '9'.repeat(whole) + (fraction > 0 ? `.${'9'.repeat(fraction)}` : '')

type Pair = [written: string, reads: Reads]
/** The smallest, the largest, and nothing at all. `more`: values that are special in this system. */
const of = (type: string, smallest: Pair, largest: Pair, more: Record<string, Pair> = {}, empty = `cast(null as ${type})`): TypeOf => ({
  type,
  values: Object.entries({ smallest, largest, empty: [empty, is(null)] as Pair, ...more }).map(([at, [written, reads]]) => ({ at, written, reads })),
})

/** Letters that get lost where a line, a driver or a database takes another set of signs. */
export const SIGNS = `Größe 你好 🧾 "q" 'a' %_ \\ <b>`

interface Way {
  /** `'…'` as this system writes it. */
  text(text: string): string
  cast(text: string, type: string): string
}
const plain: Way = { text: (text) => `'${text.replaceAll("'", "''")}'`, cast: (text, type) => `cast(${text} as ${type})` }
const slashed: Way = { ...plain, text: (text) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "''")}'` }
const escaped: Way = { ...plain, text: (text) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'` }

const sorts = ({ text, cast }: Way) => {
  const as = (type: string) => (value: string, reads: Reads): Pair => [cast(text(value), type), reads]
  return {
    text,
    as,
    whole: (type: string, smallest: string, largest: string): TypeOf => of(type, as(type)(smallest, whole(smallest)), as(type)(largest, whole(largest))),
    exact: (type: string, whole: number, fraction: number): TypeOf => of(type, as(type)(`-${nines(whole, fraction)}`, is(`-${nines(whole, fraction)}`)), as(type)(nines(whole, fraction), is(nines(whole, fraction)))),
    pair: (type: string, smallest: [string, Reads], largest: [string, Reads], more: Record<string, [string, Reads]> = {}): TypeOf =>
      of(type, as(type)(...smallest), as(type)(...largest), Object.fromEntries(Object.entries(more).map(([at, one]) => [at, as(type)(...one)]))),
  }
}
/** JSON holds a whole number up to 2^53 - 1 exactly. A larger one comes as a text, with every digit. */
const whole = (text: string): Reads => is(Math.abs(Number(text)) <= Number.MAX_SAFE_INTEGER ? Number(text) : text)

const [SMALL, INT, BIG] = [['-32768', '32767'], ['-2147483648', '2147483647'], ['-9223372036854775808', '9223372036854775807']] as const
const REAL = digits('34028235', 31)
/** JSON with a number that has more digits than JSON holds. */
const IN_JSON = { written: '{"n": 9007199254740993, "t": "ä", "l": [1, null]}', reads: { n: '9007199254740993', t: 'ä', l: [1, null] } }

function postgresql(): TypeOf[] {
  const { as, whole, exact, pair, text } = sorts(plain)
  const long = (type: string): TypeOf => of(type, [`cast('' as ${type})`, is('')], [`cast(repeat('ä', 100000) as ${type})`, is('ä'.repeat(100_000))], { signs: as(type)(SIGNS, is(SIGNS)) })
  return [
    whole('smallint', ...SMALL), whole('integer', ...INT), whole('bigint', ...BIG),
    exact('numeric(38,10)', 28, 10),
    pair('numeric', [`-${nines(60, 20)}`, is(`-${nines(60, 20)}`)], [nines(60, 20), is(nines(60, 20))], { no_number: ['NaN', OUT] }),
    pair('money', ['-92233720368547758.08', is('-92233720368547758.08')], ['92233720368547758.07', is('92233720368547758.07')]),
    pair('real', ['-3.4028235e38', is(`-${REAL}`)], ['3.4028235e38', is(REAL)], { no_number: ['NaN', OUT] }),
    pair('double precision', ['-1.7976931348623157e308', is('-1.7976931348623157e+308')], ['1.7976931348623157e308', is('1.7976931348623157e+308')], { no_number: ['Infinity', OUT] }),
    pair('boolean', ['false', is(false)], ['true', is(true)]),
    long('text'), long('varchar'),
    pair('char(5)', ['', is('')], ['ZZZZZ', is('ZZZZZ')], { shorter: ['DE', is('DE')] }),
    pair('date', ['0001-01-01', is('0001-01-01')], ['9999-12-31', is('9999-12-31')], { beyond: ['infinity', OUT] }),
    pair('time', ['00:00:00', time('00:00:00')], ['23:59:59.999999', time('23:59:59.999999')]),
    pair('timestamp', ['0002-01-01 00:00:00', clock('0002-01-01T00:00:00')], ['9998-12-31 23:59:59.999999', clock('9998-12-31T23:59:59.999999')], { beyond: ['-infinity', OUT] }),
    pair('timestamptz', ['0001-01-01 00:00:00+00', is('0001-01-01T00:00:00Z')], ['9999-12-31 23:59:59.999999+00', is('9999-12-31T23:59:59.999999Z')], { beyond: ['infinity', OUT] }),
    pair('interval', ['-178000000 years', is('P-178000000Y')], ['178000000 years', is('P178000000Y')]),
    pair('uuid', ['00000000-0000-0000-0000-000000000000', is('00000000-0000-0000-0000-000000000000')], ['ffffffff-ffff-ffff-ffff-ffffffffffff', is('ffffffff-ffff-ffff-ffff-ffffffffffff')]),
    pair('json', ['{}', is({})], [IN_JSON.written, is(IN_JSON.reads)]), pair('jsonb', ['[]', is([])], [IN_JSON.written, is(IN_JSON.reads)]),
    pair('inet', ['0.0.0.0', is('0.0.0.0')], ['ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', is('ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')]),
    pair('integer[]', ['{}', is([])], ['{-2147483648,NULL,2147483647}', is([-2147483648, null, 2147483647])]),
    of('text[]', as('text[]')('{}', is([])), [`array[${text(SIGNS)}, '']::text[]`, is([SIGNS, ''])]),
    pair('bytea', ['', OUT], ['\\x00ff', OUT]),
  ]
}

function mysql(isMariaDb: boolean): TypeOf[] {
  const { text } = sorts(slashed)
  // it casts to few types only, so a value has the type that its text gives it
  const to = (type: string, cast: string, smallest: [string, Reads], largest: [string, Reads], more: Record<string, [string, Reads]> = {}): TypeOf => {
    const as = ([value, reads]: [string, Reads]): Pair => [`cast(${text(value)} as ${cast})`, reads]
    return of(type, as(smallest), as(largest), Object.fromEntries(Object.entries(more).map(([at, one]) => [at, as(one)])), `cast(null as ${cast})`)
  }
  const number = (type: string, [smallest, largest]: readonly [string, string], cast = 'signed') => to(type, cast, [smallest, whole(smallest)], [largest, whole(largest)])
  return [
    number('smallint', SMALL), number('int', INT), number('bigint', BIG), number('bigint unsigned', ['0', '18446744073709551615'], 'unsigned'),
    to('decimal(38,10)', 'decimal(38, 10)', [`-${nines(28, 10)}`, is(`-${nines(28, 10)}`)], [nines(28, 10), is(nines(28, 10))]),
    to('decimal(65,30)', 'decimal(65, 30)', [`-${nines(35, 30)}`, is(`-${nines(35, 30)}`)], [nines(35, 30), is(nines(35, 30))]),
    to('double', 'double', ['-1.7976931348623157e308', is('-1.7976931348623157e+308')], ['1.7976931348623157e308', is('1.7976931348623157e+308')]),
    of('longtext', ["''", is('')], ["repeat('ä', 100000)", is('ä'.repeat(100_000))], { signs: [text(SIGNS), is(SIGNS)] }, 'cast(null as char)'),
    to('date', 'date', ['1000-01-01', is('1000-01-01')], ['9999-12-31', is('9999-12-31')]),
    to('time(6)', 'time(6)', ['00:00:00', time('00:00:00')], ['23:59:59.999999', time('23:59:59.999999')]),
    to('datetime(6)', 'datetime(6)', ['1000-01-01 00:00:00', clock('1000-01-01T00:00:00')], ['9998-12-31 23:59:59.999999', clock('9998-12-31T23:59:59.999999')]),
    ...(isMariaDb ? [] : [to('json', 'json', ['{}', is({})], [IN_JSON.written, is(IN_JSON.reads)])]),
    of('blob', ["x''", OUT], ["x'00ff'", OUT], {}, 'cast(null as binary)'),
    { ...of('timestamp(6) null', ['from_unixtime(1)', is('1970-01-01T00:00:01Z')], ['from_unixtime(2147483647)', is('2038-01-19T03:14:07Z')], {}, 'null'), isOnlyInTables: true },
  ]
}

function sqlserver(): TypeOf[] {
  const text = (value: string): string => `N'${value.replaceAll("'", "''")}'`
  const { whole, exact, pair } = sorts({ ...plain, text })
  const long = (type: string, sign: string): TypeOf => of(type, [`cast(N'' as ${type})`, is('')], [`replicate(cast(${text(sign)} as ${type}), 100000)`, is(sign.repeat(100_000))], type === 'nvarchar(max)' ? { signs: [text(SIGNS), is(SIGNS)] } : {})
  return [
    whole('tinyint', '0', '255'), whole('smallint', ...SMALL), whole('int', ...INT), whole('bigint', ...BIG),
    exact('decimal(38,10)', 28, 10),
    pair('money', ['-922337203685477.5808', is('-922337203685477.5808')], ['922337203685477.5807', is('922337203685477.5807')]),
    of('real', ['cast(-3.4028235e38 as real)', is(`-${REAL}`)], ['cast(3.4028235e38 as real)', is(REAL)]),
    of('float', ['cast(-1.7976931348623157e308 as float)', is('-1.7976931348623157e+308')], ['cast(1.7976931348623157e308 as float)', is('1.7976931348623157e+308')]),
    pair('bit', ['0', is(false)], ['1', is(true)]),
    long('nvarchar(max)', 'ä'), long('varchar(max)', 'z'),
    pair('nchar(5)', ['', is('')], ['ZZZZZ', is('ZZZZZ')], { shorter: ['DE', is('DE')] }),
    pair('date', ['0001-01-01', is('0001-01-01')], ['9999-12-31', is('9999-12-31')]),
    pair('time(7)', ['00:00:00', time('00:00:00')], ['23:59:59.9999999', time('23:59:59.9999999')]),
    pair('datetime2(7)', ['0002-01-01T00:00:00', clock('0002-01-01T00:00:00')], ['9998-12-31T23:59:59.9999999', clock('9998-12-31T23:59:59.9999999')]),
    pair('datetime', ['1753-01-01T00:00:00', clock('1753-01-01T00:00:00')], ['9998-12-31T23:59:59.997', clock('9998-12-31T23:59:59.997')]),
    pair('datetimeoffset(7)', ['0001-01-01T00:00:00+00:00', is('0001-01-01T00:00:00Z')], ['9999-12-31T23:59:59.9999999+00:00', is('9999-12-31T23:59:59.9999999Z')]),
    pair('uniqueidentifier', ['00000000-0000-0000-0000-000000000000', is('00000000-0000-0000-0000-000000000000')], ['FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', is('FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF')]),
    of('varbinary(max)', ['cast(0x as varbinary(max))', OUT], ['cast(0x00ff as varbinary(max))', OUT]),
  ]
}

function oracle(): TypeOf[] {
  const { exact, text } = sorts(plain)
  const number = (type: string, value: string): TypeOf => of(type, [`cast(-${value} as ${type})`, whole(`-${value}`)], [`cast(${value} as ${type})`, whole(value)])
  const at = (kind: string, value: string): string => `${kind} ${text(value)}`
  return [
    number('number(10)', nines(10)), number('number(38)', nines(38)),
    { ...exact('number(38,10)', 28, 10), values: of('number(38,10)', [`cast(-${nines(28, 10)} as number(38,10))`, is(`-${nines(28, 10)}`)], [`cast(${nines(28, 10)} as number(38,10))`, is(nines(28, 10))]).values },
    of('binary_float', ['cast(-3.4028235e38 as binary_float)', is(`-${REAL}`)], ['cast(3.4028235e38 as binary_float)', is(REAL)], { no_number: ['binary_float_nan', OUT] }),
    of('binary_double', ['-1.7976931348623157e308d', is('-1.7976931348623157e+308')], ['1.7976931348623157e308d', is('1.7976931348623157e+308')], { no_number: ['binary_double_infinity', OUT] }),
    // a text without a letter is no value there
    of('varchar2(4000)', ["cast('' as varchar2(4000))", is(null)], ["cast(rpad('z', 4000, 'z') as varchar2(4000))", is('z'.repeat(4_000))], { signs: [`cast(${text(SIGNS)} as varchar2(4000))`, is(SIGNS)] }),
    of('clob', ["to_clob(' ')", is(' ')], ["to_clob(rpad('z', 4000, 'z')) || to_clob(rpad('y', 4000, 'y'))", is('z'.repeat(4_000) + 'y'.repeat(4_000))], {}, 'to_clob(null)'),
    of('char(5)', ["cast(' ' as char(5))", is('')], ["cast('ZZZZZ' as char(5))", is('ZZZZZ')], { shorter: ["cast('DE' as char(5))", is('DE')] }),
    of('date', [at('date', '0002-01-01'), clock('0002-01-01T00:00:00')], ["to_date('9998-12-31 23:59:59', 'YYYY-MM-DD HH24:MI:SS')", clock('9998-12-31T23:59:59')], { beyond: [at('date', '-4712-01-01'), OUT] }),
    of('timestamp(9)', [at('timestamp', '0002-01-01 00:00:00'), clock('0002-01-01T00:00:00')], [at('timestamp', '9998-12-31 23:59:59.999999999'), clock('9998-12-31T23:59:59.999999999')]),
    of('timestamp(9) with time zone', [at('timestamp', '0001-01-01 00:00:00 +00:00'), is('0001-01-01T00:00:00Z')], [at('timestamp', '9999-12-31 23:59:59.999999999 +00:00'), is('9999-12-31T23:59:59.999999999Z')]),
    of('raw(10)', ["hextoraw('00')", OUT], ["hextoraw('00ff')", OUT]),
  ]
}

function snowflake(): TypeOf[] {
  const { as, exact, pair } = sorts(slashed)
  return [
    pair('number(38,0)', [`-${nines(38)}`, is(`-${nines(38)}`)], [nines(38), is(nines(38))]), exact('number(38,10)', 28, 10),
    pair('float', ['-1.7976931348623157e308', is('-1.7976931348623157e+308')], ['1.7976931348623157e308', is('1.7976931348623157e+308')], { no_number: ['NaN', OUT] }),
    pair('boolean', ['false', is(false)], ['true', is(true)]),
    of('varchar', ["''", is('')], ["repeat('ä', 100000)", is('ä'.repeat(100_000))], { signs: as('varchar')(SIGNS, is(SIGNS)) }),
    pair('date', ['0001-01-01', is('0001-01-01')], ['9999-12-31', is('9999-12-31')]),
    pair('time(9)', ['00:00:00', time('00:00:00')], ['23:59:59.999999', time('23:59:59.999999')]),
    pair('timestamp_ntz(9)', ['0002-01-01 00:00:00', clock('0002-01-01T00:00:00')], ['9998-12-31 23:59:59.999999', clock('9998-12-31T23:59:59.999999')]),
    pair('timestamp_tz(9)', ['0001-01-01 00:00:00 +00:00', is('0001-01-01T00:00:00Z')], ['9999-12-31 23:59:59.999999 +00:00', is('9999-12-31T23:59:59.999999Z')], {
      nine_digits: ['2026-06-15 12:34:56.123456789 +00:00', { nine: '2026-06-15T12:34:56.123456789Z', six: '2026-06-15T12:34:56.123457Z' }],
    }),
    of('variant', ["parse_json('{}')", is({})], [`parse_json(${slashed.text(IN_JSON.written)})`, is(IN_JSON.reads)]),
    of('binary', ["to_binary('', 'HEX')", OUT], ["to_binary('00ff', 'HEX')", OUT]),
  ]
}

function databricks(): TypeOf[] {
  const { as, whole, exact, pair } = sorts(escaped)
  return [
    whole('tinyint', '-128', '127'), whole('smallint', ...SMALL), whole('int', ...INT), whole('bigint', ...BIG), exact('decimal(38,10)', 28, 10),
    pair('float', ['-3.4028235e38', is(`-${REAL}`)], ['3.4028235e38', is(REAL)]),
    pair('double', ['-1.7976931348623157e308', is('-1.7976931348623157e+308')], ['1.7976931348623157e308', is('1.7976931348623157e+308')], { no_number: ['NaN', OUT] }),
    pair('boolean', ['false', is(false)], ['true', is(true)]),
    of('string', ["''", is('')], ["repeat('ä', 100000)", is('ä'.repeat(100_000))], { signs: as('string')(SIGNS, is(SIGNS)) }),
    pair('date', ['0001-01-01', is('0001-01-01')], ['9999-12-31', is('9999-12-31')]),
    pair('timestamp_ntz', ['0002-01-01 00:00:00', clock('0002-01-01T00:00:00')], ['9998-12-31 23:59:59.999999', clock('9998-12-31T23:59:59.999999')]),
    pair('timestamp', ['0001-01-01T00:00:00Z', is('0001-01-01T00:00:00Z')], ['9999-12-31T23:59:59.999999Z', is('9999-12-31T23:59:59.999999Z')]),
    of('array<int>', ["from_json('[]', 'array<int>')", is([])], ["from_json('[-2147483648,null,2147483647]', 'array<int>')", is([-2147483648, null, 2147483647])]),
    of('binary', ["x''", OUT], ["x'00ff'", OUT]),
  ]
}

function bigquery(): TypeOf[] {
  const { as, whole, pair } = sorts(escaped)
  return [
    whole('int64', ...BIG),
    pair('numeric', [`-${nines(29, 9)}`, is(`-${nines(29, 9)}`)], [nines(29, 9), is(nines(29, 9))]),
    pair('bignumeric', [`-${nines(38, 38)}`, is(`-${nines(38, 38)}`)], [nines(38, 38), is(nines(38, 38))]),
    pair('float64', ['-1.7976931348623157e308', is('-1.7976931348623157e+308')], ['1.7976931348623157e308', is('1.7976931348623157e+308')], { no_number: ['NaN', OUT] }),
    pair('bool', ['false', is(false)], ['true', is(true)]),
    of('string', ["''", is('')], ["repeat('ä', 100000)", is('ä'.repeat(100_000))], { signs: as('string')(SIGNS, is(SIGNS)) }),
    pair('date', ['0001-01-01', is('0001-01-01')], ['9999-12-31', is('9999-12-31')]),
    pair('time', ['00:00:00', time('00:00:00')], ['23:59:59.999999', time('23:59:59.999999')]),
    pair('datetime', ['0002-01-01 00:00:00', clock('0002-01-01T00:00:00')], ['9998-12-31 23:59:59.999999', clock('9998-12-31T23:59:59.999999')]),
    pair('timestamp', ['0001-01-01 00:00:00+00', is('0001-01-01T00:00:00Z')], ['9999-12-31 23:59:59.999999+00', is('9999-12-31T23:59:59.999999Z')]),
    of('json', ["parse_json('{}')", is({})], [`parse_json(${escaped.text('{"n": 9007199254740993, "t": "ä", "l": [1, null]}')})`, is(IN_JSON.reads)]),
    of('bytes', ["b''", OUT], ["from_hex('00ff')", OUT]),
  ]
}

function redshift(): TypeOf[] {
  const { as, whole, exact, pair } = sorts(slashed)
  return [
    whole('smallint', ...SMALL), whole('integer', ...INT), whole('bigint', ...BIG), exact('decimal(38,10)', 28, 10),
    pair('real', ['-3.4028235e38', is(`-${REAL}`)], ['3.4028235e38', is(REAL)]),
    pair('double precision', ['-1.7976931348623157e308', is('-1.7976931348623157e+308')], ['1.7976931348623157e308', is('1.7976931348623157e+308')]),
    pair('boolean', ['false', is(false)], ['true', is(true)]),
    // the longest text that it has
    of('varchar(65535)', ["cast('' as varchar(65535))", is('')], ["cast(repeat('z', 65535) as varchar(65535))", is('z'.repeat(65_535))], { signs: as('varchar(65535)')(SIGNS, is(SIGNS)) }),
    pair('char(5)', ['', is('')], ['ZZZZZ', is('ZZZZZ')], { shorter: ['DE', is('DE')] }),
    pair('date', ['0001-01-01', is('0001-01-01')], ['9999-12-31', is('9999-12-31')]),
    pair('time', ['00:00:00', time('00:00:00')], ['23:59:59.999999', time('23:59:59.999999')]),
    pair('timestamp', ['0002-01-01 00:00:00', clock('0002-01-01T00:00:00')], ['9998-12-31 23:59:59.999999', clock('9998-12-31T23:59:59.999999')]),
    pair('timestamptz', ['0001-01-01 00:00:00+00', is('0001-01-01T00:00:00Z')], ['9999-12-31 23:59:59.999999+00', is('9999-12-31T23:59:59.999999Z')]),
  ]
}

/** Those in which a check can make tables with SQL. */
export type SqlName = Exclude<SystemName, 'mongodb' | 'dynamodb' | AppSystem>
export const TYPES: Readonly<Record<SqlName, () => TypeOf[]>> = {
  postgresql, sqlserver, oracle, mysql: () => mysql(false), mariadb: () => mysql(true), snowflake, databricks, bigquery, redshift,
}

/**
 * Times with a zone beside them, and what each one is in UTC; and times of a clock without one: in winter, in summer, in the hour that comes twice, and in
 * the hour that never comes, by the clocks of Hamburg. In another zone they are usual hours.
 */
interface Times { moments: ReadonlyArray<readonly [written: string, utc: string]>; clocks: ReadonlyArray<readonly [written: string, clock: string]> }
const MOMENTS = [['2027-01-15 12:00:00', '+05:30', '2027-01-15T06:30:00Z'], ['2027-07-01 23:30:00', '-03:30', '2027-07-02T03:00:00Z'], ['2027-10-31 02:30:00', '+01:00', '2027-10-31T01:30:00Z']] as const
const CLOCKS = ['2027-01-15 12:00:00', '2027-07-01 12:00:00', '2027-10-31 02:30:00', '2027-03-28 02:30:00']
const times = (moment: ((text: string, zone: string) => string) | null, clock: (text: string) => string): Times => ({
  moments: moment ? MOMENTS.map(([text, zone, utc]) => [moment(text, zone), utc]) : [],
  clocks: CLOCKS.map((text) => [clock(text), text.replace(' ', 'T')]),
})
const castTo = (type: string) => (text: string, zone = ''): string => `cast('${text}${zone}' as ${type})`

export const ZONES: Readonly<Record<SqlName, Times>> = {
  postgresql: times(castTo('timestamptz'), castTo('timestamp')),
  redshift: times(castTo('timestamptz'), castTo('timestamp')),
  // only a column has a time with its zone there: `timestamp` above
  mysql: times(null, castTo('datetime')), mariadb: times(null, castTo('datetime')),
  sqlserver: times((text, zone) => `cast('${text.replace(' ', 'T')}${zone}' as datetimeoffset)`, (text) => `cast('${text.replace(' ', 'T')}' as datetime2)`),
  oracle: times((text, zone) => `timestamp '${text} ${zone}'`, (text) => `timestamp '${text}'`),
  snowflake: times((text, zone) => `cast('${text} ${zone}' as timestamp_tz(9))`, castTo('timestamp_ntz(9)')),
  databricks: times((text, zone) => `cast('${text.replace(' ', 'T')}${zone}' as timestamp)`, castTo('timestamp_ntz')),
  bigquery: times(castTo('timestamp'), castTo('datetime')),
}
