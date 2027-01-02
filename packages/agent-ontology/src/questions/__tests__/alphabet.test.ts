/** A PostgreSQL that is not kept in UTF-8: a query is written in the signs that it has. Against real ones: `in-alphabet.integration.ts` in agent-runtime. */
import { describe, expect, test } from 'bun:test'
import { SIGN_LISTS } from '../key-sql.ts'
import { alphabetOf, lostInOracle, signsOf } from '../alphabet.ts'

/** A value that is compared, beside the query. */
const beside = (encoding: string, value: string): string => alphabetOf(encoding)!('select 1 from t where name = $1', [value]).values[0]!

test('a database in UTF-8 gets every query as it is', () => {
  expect([alphabetOf('UTF8'), alphabetOf('UNICODE'), alphabetOf(undefined)]).toEqual([null, null, null])
})

test('a letter that the alphabet does not have is another sign, and all others stay', () => {
  expect(['Łódź', 'Köln', '10 €', '{"C-1","Ł-2"}', '🚚 4711'].map((value) => beside('LATIN1', value))).toEqual(['\u001aód\u001a', 'Köln', '10 \u001a', '{"C-1","\u001a-2"}', '\u001a 4711'])
  expect(['10 €', '„Köln“', 'Łódź'].map((value) => beside('WIN1252', value))).toEqual(['10 €', '„Köln“', '\u001aód\u001a'])
  expect([beside('LATIN2', 'Łódź'), beside('LATIN2', 'Ñ'), beside('WIN1251', 'Київ')]).toEqual(['Łódź', '\u001a', 'Київ'])
  expect(alphabetOf('LATIN1')!('select $1, $2, $3', [1, null, 'Köln'])).toEqual({ text: 'select $1, $2, $3', values: [1, null, 'Köln'] })
})

test.each(['LATIN1', 'LATIN2', 'LATIN5', 'LATIN9', 'WIN1250', 'WIN1252', 'WIN1256', 'KOI8U', 'EUC_JP', 'SQL_ASCII'])('%s: the lists of a key rule lose whole pairs', (name) => {
  const signs = signsOf(name)
  const has = (sign: string) => sign <= '\u007f' || signs?.has(sign) === true
  const inDigits = (value: string, type: string) => `convert_from(decode('${Buffer.from(value).toString('hex')}', 'hex'), 'UTF8'::${type})`
  for (const { from, to } of SIGN_LISTS) {
    const [now, then] = alphabetOf(name)!('select translate(name, $1, $2) from t', [from, to]).values as [string, string]
    expect([...now, ...then].filter((sign) => !has(sign))).toEqual([])
    // each sign that stays still becomes the same one, and those that go still go
    for (const [at, sign] of [...now].entries()) expect([sign, then[at]]).toEqual([sign, to[from.indexOf(sign)]])
    // the signs of a keyboard are all there
    expect([...from].filter((sign) => sign <= '\u007f' && !now.includes(sign))).toEqual([])
    // the same where Cowork has written them into the query
    for (const type of ['text', 'TEXT']) expect(alphabetOf(name)!(`select translate(name, ${inDigits(from, type)}, '') from t`, []).text).toBe(`select translate(name, ${inDigits(now, type)}, '') from t`)
  }
})

test('where an alphabet is not known to the last sign, a value stays as it is, and the database says what it does not take', () => {
  for (const name of ['EUC_JP', 'EUC_TW', 'SQL_ASCII', 'MULE_INTERNAL', 'SOMETHING_NEW']) expect([name, signsOf(name), beside(name, '東京 Köln')]).toEqual([name, null, '東京 Köln'])
})

describe('another sign stands only where a query asks whether a row has the value: no row has the one and none the other', () => {
  const latin = alphabetOf('LATIN1')!
  const GONE = '\u001a'
  const digits = (value: string) => `convert_from(decode('${Buffer.from(value).toString('hex')}', 'hex'), 'UTF8'::TEXT)`
  test.each([
    `name = 'Ł'`, `name <> 'Ł'`, `name != 'Ł' and no < 5`, `name is distinct from 'Ł' order by no`, `name is not distinct from 'Ł'`, `name like 'Ł%'`, `name not ilike '%' || 'ł' || '%' escape '!'`, `name in ('Köln', 'it''s', 'Ł')`,
    `name not in ('Ł') or no > 3`, `(name, no) in (('Ł', 1), ('Köln', 2))`, `"na""me'" = 'Ł'::text limit 5`, `lower(name) = lower('Ł') and no >= 2`, `name = any(array['Ł', 'x'])`, `name = any ('{"Ł","x"}'::text[])`, `name = ('Ł')`, `name = 'Ł' collate "C"`,
    `exists (select 1 from u where u.name = 'Ł' and u.no <= 3)`, `name = /* 'Ł' stays here */ 'Ł'`, `no < 3 and name = 'Ł' -- 'x`, `name = 'Ł' and other = 'Ś'`, `'a' < name and name = 'Ł'`, `f(name = 'Ł', no < 3)`, `name = "x" || 'Ł'`,
    `replace(name, 'Ł', 'x') = 'x'`, `replace(chr(1) || name, chr(1) || 'Ł', '') > 'x'`, `replace(name || chr(1), 'Ł' || chr(1), '') > 'x'`, `strpos(name, 'Ł') > 0`, `substring(name, strpos(name, 'Ł') + 1, 9) < 'x'`, `split_part(name, 'Ł', 1) = 'x'`, `case name when 'Ł' then 1 when 'Ś' then 2 else 3 end < 3`,
  ])('%s', (condition) => {
    const { text } = latin(`select no from t where ${condition}`, [])
    const comment = text.match(/\/\*.*?\*\//)?.[0] ?? ''
    expect(text.replace(comment, '')).toBe(`select no from t where ${condition.replace(/\/\*.*?\*\//, '').replace(/[ŁłŚ]/g, GONE)}`)
  })
  test.each([
    `name < 'Ł'`, `name <= 'Ł'`, `name > 'Ł'`, `name >= lower('Ł')`, `name between 'Ł' and 'Z'`, `name between 'A' and 'Ł'`, `coalesce(name, 'Ł') = 'x'`, `name = coalesce(other, 'Ł')`, `md5('Ł' || name) = 'x'`, `name = md5('Ł')`, `name ~ '[a-Ł]'`,
    `(name = 'x') = ('Ł' < other)`, `name = ('Ł' || 'x' > other)`, `name = ('Ł' || 5 > other)`, `strpos('Łódź', 'x') = 0`, `replace(name, 'x', 'Ł') = 'x'`, `case when 'Ł' > name then 1 end = 1`, `name = e'Ł'`, `name = U&'Ł'`, `name = $$Ł$$`, `name = $x$'Ł$x$`, `"Ł" = 'x'`, `'Ł' > name`, `no < 3 order by coalesce(name, 'Ł')`, `length(name) < length('Ł')`, `name in (select 'Ł')`,
    `case when no = 1 then 'Ł' else name end = 'x'`, `case name when 'x' then 'Ł' else name end = 'x'`, `name = case when no = 1 then 'Ł' end`, `(name, no) < ('Ł', 1)`,
  ])('not in: %s', (condition) => {
    const asked = `select no from t where ${condition}`
    expect(latin(asked, [])).toEqual({ text: asked, values: [] })
  })
  test('one that stays is enough for the database to refuse the query', () => {
    expect(latin(`select no from t where strpos('Łódź', 'Ś') = 0`, []).text).toContain('Łódź')
  })
  test('a label, and a value that comes out', () => {
    for (const asked of [`select no as "10 €" from t`, `select 'Ł' as town from t`, `select string_agg(name, ' • ') from t`]) expect(latin(asked, []).text).toBe(asked)
  })
  test('the same for values beside the query, and one that stands in two places has to fit both', () => {
    expect(latin('select no from t where name = $1 and no < $2', ['Ł', 3]).values).toEqual([GONE, 3])
    expect(latin(`select no from t where name like '%' || $2 || '%' and no = any($1::int[])`, ['{1}', 'Ł']).values).toEqual(['{1}', GONE])
    expect(latin('select no from t where name < $1', ['Ł']).values).toEqual(['Ł'])
    expect(latin('select no from t where name = $1 or name < $1', ['Ł']).values).toEqual(['Ł'])
    expect(latin(`select set_config('app.person', $1, true)`, ['Łucja']).values).toEqual(['Łucja'])
    expect(latin('select no from t where name = $2 and name <> $1 and name > $3', ['Ł', 'Ś', 'Ź']).values).toEqual([GONE, GONE, 'Ź'])
  })
  test('and for those that Cowork has written in digits', () => {
    expect(latin(`select no from t where name in (${digits(`O'Łój`)}, 'Köln')`, []).text).toBe(`select no from t where name in (${digits(`O'${GONE}ój`)}, 'Köln')`)
    expect(latin(`select no from t where name < ${digits(`O'Łój`)}`, []).text).toBe(`select no from t where name < ${digits(`O'Łój`)}`)
  })
  test('a list of 20,000 keys is written in less than a second', () => {
    const keys = Array.from({ length: 20_000 }, (_, at) => `'Ł-${at}'`).join(', ')
    const began = performance.now()
    expect(latin(`select no from t where name in (${keys})`, []).text).toBe(`select no from t where name in (${keys.replaceAll('Ł', GONE)})`)
    expect(performance.now() - began).toBeLessThan(1000)
  })
})

describe('an Oracle that is not kept in Unicode', () => {
  /** What one in Latin-1 makes of the signs, as a real one does. */
  const latin = () => {
    const asked: string[] = []
    const own = signsOf('LATIN1')!
    return { asked, lost: lostInOracle(async (signs) => { asked.push(signs); return signs.replace(/[^\0-\u007f]/gu, (sign) => (own.has(sign) ? sign : '¿')) }) }
  }
  test('a text with a letter that it would lose is one of them, whatever else stands in it', async () => {
    const { lost } = latin()
    const values = ['Łódź', 'Köln', '10 €', 'plain', '', '王伟 GmbH', '👩‍🔬', '¿', 17, null]
    const isLost = await lost(values)
    expect(values.filter(isLost)).toEqual(['Łódź', '10 €', '王伟 GmbH', '👩‍🔬'])
  })
  test('each sign is asked for once, and a text from the keyboard never', async () => {
    const { asked, lost } = latin()
    await lost(['plain', "it's | [1]", 4711])
    await lost(['Köln', 'Köln', 'Łódź', 'a|ö'])
    await lost(['Ödön', 'Łuków', 'Köln'])
    expect(asked).toEqual(['ö|Ł|ó|ź', 'Ö'])
  })
  test('many signs go in several questions, each of them no longer than a text may be', async () => {
    const { asked, lost } = latin()
    const text = Array.from({ length: 2_000 }, (_, at) => String.fromCodePoint(0x1f300 + at)).join('')
    expect((await lost([text, 'ü']))(text)).toBe(true)
    expect([asked.length, asked.every((signs) => Buffer.byteLength(signs) <= 4_000), new Set(asked.join('|').split('|')).size]).toEqual([3, true, 2_001])
  })
})
