/** What a search compares is the same in this process and in PostgreSQL, for each sign that a name can have (#2215). Run by `bun run test:platform text-search/__tests__/looked-for`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { beginsWith, folded, foldedIn, holdsWords, wordsIn, wordsStandIn } from '../looked-for.ts'

let [w, c] = [] as unknown as [OrgsWorld, TwoOrgContext]
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'looked')
}, 120_000)
afterAll(() => w?.close(), 60_000)

const inDatabase = (texts: readonly string[], quote?: '\\"'): Promise<string[]> => w.t.db.withOrg(c.orgA.id, async (tx) =>
  (await tx.named('test.folded')<{ text: string }>`select ${foldedIn(tx, tx.fragment`x.text`, quote)} as text from jsonb_array_elements_text((${{ texts }}::jsonb)->'texts') with ordinality x(text, n) order by x.n`).map(({ text }) => text), { name: 'test.folded' })

test('each letter, mark and sign of punctuation', async () => {
  const signs = Array.from({ length: 0xfffd - 0x20 }, (_, n) => 0x20 + n).filter((code) => code < 0xd800 || code > 0xf8ff).map((code) => String.fromCharCode(code))
    // letters of the last years, of which the system below the database does not know the small one yet
    .filter((sign) => !/[\p{Cn}\u1c89\ua7c0-\ua7ff]/u.test(sign))
  const came = await inDatabase(signs)
  const other = signs.flatMap((sign, at) => (came[at] === folded(sign) ? [] : [`${sign} U+${sign.charCodeAt(0).toString(16)}: ${JSON.stringify(came[at])}, and not ${JSON.stringify(folded(sign))}`]))
  expect(other).toEqual([])
}, 60_000)

test('names as people write them, and texts inside of JSON', async () => {
  const names = ['Groß', 'GROẞ', 'Søren Łukasz', 'O’Connor', 'd´Arc', 'Zu\u0308rich', 'ﬁnal', 'Müller–Lüdenscheidt', 'A\u00adB\u200bC', 'Ὀδυσσεύς ΟΔΥΣΣΕΎΣ', 'İstanbul ısı', '„so“ “so” "so"', '％ _ \\']
  expect(await inDatabase(names)).toEqual(names.map(folded))
  expect(folded('Groß Søren O’Connor')).toBe('gross soren oconnor')
  // there each text has its own quotation marks and backslashes written in another way, and the curly ones not
  const inJson = names.map((name) => JSON.stringify(name).slice(1, -1))
  expect(await inDatabase(inJson, '\\"')).toEqual(names.map((name) => JSON.stringify(folded(name)).slice(1, -1)))
})

/** What of `texts` a search finds, in the database; in this process it has to be the same. */
async function foundBy(q: string | null | undefined, texts: readonly string[]): Promise<string[]> {
  const rows = await w.t.db.withOrg(c.orgA.id, async (tx) =>
    tx.named('test.holds')<{ text: string }>`select x.text from jsonb_array_elements_text((${{ texts }}::jsonb)->'texts') with ordinality x(text, n) where ${holdsWords(tx, tx.fragment`x.text`, q)} order by x.n`, { name: 'test.holds' })
  expect(texts.filter((text) => wordsStandIn(q, text))).toEqual(rows.map(({ text }) => text))
  return rows.map(({ text }) => text)
}

test('every word that somebody types stands somewhere, in any order, with or without what a keyboard may not have', async () => {
  const names = ['Checkout requirements for Groß & Söhne', 'O’Connor’s returns (feature)', 'Zahlung – Straße 12', 'DATE and %_\\ signs', "the clerk's `order`", 'Łódź re\u0301sume\u0301', 'Plain letters only']
  const first = (q: string) => foundBy(q, names).then((found) => found.map((name) => names.indexOf(name)))
  expect(await first('gross')).toEqual([0])
  expect(await first('GROSS soehne')).toEqual([])
  expect(await first('sohne checkout')).toEqual([0])
  expect(await first('check req')).toEqual([0])
  expect(await first("oconnor's")).toEqual([1])
  expect(await first('O’CONNOR return')).toEqual([1])
  expect(await first('strasse zahlung -')).toEqual([2])
  expect(await first('STRAẞE')).toEqual([2])
  expect(await first('clerks order')).toEqual([4])
  expect(await first('lodz resume')).toEqual([5])
  expect(await first('Łódź')).toEqual([5])
  // a name as a page shows it
  for (const shown of ['Returns (feature): O’Connor', '(returns),', 'feature :returns:']) expect(await first(shown)).toEqual([1])
  // the signs of a pattern are letters like others
  for (const sign of ['%', '_', '\\', '%_', '_\\']) expect(await first(sign)).toEqual([3])
  expect(await first('p%n')).toEqual([])
  expect(await first('p_ain')).toEqual([])
  // nothing typed finds everything; so does a word of every text
  for (const none of ['', '  ', '\n\t']) expect(await first(none)).toEqual(names.map((_, n) => n))
  for (const none of [null, undefined]) expect(await foundBy(none, names)).toEqual(names)
  expect(await first('plain letter onlyy')).toEqual([])
})

test('names with and without the signs that people leave out, in other scripts too', async () => {
  const texts = ["O'Brien's", 'OʼCONNOR', 'O Connor', 'Die Straße in Łódź', 'Do\u00adn’t', 'مُحَمَّد', 'محمد', 'שָׁלוֹם', '서울, 한국', 'कि', 'का', 'L’été à Dété', '50 %, 50%', 'Große Ämter', 'HOUSE\nof the rules']
  const found = async (q: string) => (await foundBy(q, texts)).map((text) => texts.indexOf(text))
  for (const [q, finds] of [['obrien', [0]], ['5 strasse', []], ['lodz STRASSE', [3]], ['o’connor', [1]], ['dont', [4]], ['محمد', [5, 6]], ['مُحَمَّد', [5, 6]], ['שלום', [7]], ['한국 서울', [8]], ['कि', [9]], ['d’ete', [11]], ['’ 50%', [12]], ['  gross   ä ', [13]], ['gros', [13]], ['rules house', [14]]] as const) expect([q, await found(q)]).toEqual([q, [...finds]])
})

test('the marks around a word do not count, a NUL is left out, and apostrophes alone find everything, as in a page', async () => {
  const holds = (q: string, text: string) => w.t.db.withOrg(c.orgA.id, async (tx) => (await tx.named('test.holds_one')<{ is: boolean }>`select ${holdsWords(tx, tx.fragment`${text}::text`, q)} as is`)[0]!.is, { name: 'test.holds_one' })
  expect(await holds('Checkout: Tasks', 'Tasks of Checkout')).toBe(true)
  expect(await holds('Returns (feature)', 'the feature Returns')).toBe(true)
  expect(await holds('ret\0urns', 'Returns')).toBe(true)
  expect(await holds("'", "the clerk's")).toBe(true)
  expect(await holds("'", 'the clerk')).toBe(true)
  // an empty text has no word, and a text that is not there is not found
  expect(await holds('a', '')).toBe(false)
  const [row] = await w.t.db.withOrg(c.orgA.id, async (tx) => tx.named('test.holds_none')<{ n: number }>`select count(*)::int as n from (values (null::text), ('Groß')) v (t) where ${holdsWords(tx, tx.fragment`v.t`, 'gross')}`, { name: 'test.holds_none' })
  expect(row!.n).toBe(1)
})

test('what begins with the words, and what has the most of them, stands first', async () => {
  const names = ['A Groß', 'Größe', 'gros', 'Other']
  const rows = await w.t.db.withOrg(c.orgA.id, async (tx) => tx.named('test.order')<{ text: string; begins: boolean; none: boolean; words: number }>`
    select x.text, ${beginsWith(tx, tx.fragment`x.text`, 'GROS')} as begins, ${beginsWith(tx, tx.fragment`x.text`, ' ')} as none, ${wordsIn(tx, tx.fragment`x.text`, ['a', 'groß', '’'])}::int as words
    from jsonb_array_elements_text((${{ names }}::jsonb)->'names') with ordinality x(text, n) order by x.n`, { name: 'test.order' })
  expect(rows.map((r) => r.begins)).toEqual([false, true, true, false])
  expect(rows.some((r) => r.none)).toBe(false)
  expect(rows.map((r) => r.words)).toEqual([2, 1, 0, 0])
  const first = async (q: string) => (await w.t.db.withOrg(c.orgA.id, async (tx) => tx.named('test.first')<{ text: string }>`select x.text from jsonb_array_elements_text((${{ names }}::jsonb)->'names') x(text) order by ${beginsWith(tx, tx.fragment`x.text`, q)} desc, x.text collate "C"`, { name: 'test.first' })).map(({ text }) => text)
  expect([await first('gros'), await first('')]).toEqual([['Größe', 'gros', 'A Groß', 'Other'], ['A Groß', 'Größe', 'Other', 'gros']])
})

test('a text is found as it was written where it is found in the form that is compared: signs for several letters, words that begin or end inside of them, and everything else', async () => {
  const pieces = ['ß', 'ẞ', 'ss', 's', 'ﬁ', 'ﬃ', 'ﬂ', 'f', 'i', 'fi', 'ü', 'u\u0308', 'ø', 'O', '’', "'", '´', '\u00ad', '\u200b', '½', '⑩', '1', '0', '…', '.', '–', '-', '“', '"', '한', '글', 'ㄱ', 'İ', 'ı', 'ς', 'σ', 'ŉ', 'n', 'ⅷ', 'v', 'ﷺ', '㍿', '株', '𝐀', 'a', '😀', 'é', 'e', 'ч', 'й', 'ا', 'أ', 'م\u064f', 'م', 'ש\u05c1', 'ש', ' ', '%', '_', '\\', '[', ']', '^', '(', '*', '+', '€', 'ǆ', 'd', 'ž', '²']
  // the same numbers each time, so that what fails once fails again
  let seed = 20_270_101
  const next = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
  const some = (most: number) => Array.from({ length: 1 + next(most) }, () => pieces[next(pieces.length)]!).join('')
  const texts = [...pieces, ...Array.from({ length: 1_500 }, () => some(9))]
  const typed = [...pieces, ...Array.from({ length: 250 }, () => some(4)), ...Array.from({ length: 150 }, () => { const text = [...folded(texts[next(texts.length)]!)]; const from = next(text.length); return text.slice(from, from + 1 + next(6)).join('') })]
  const rows = await w.t.db.withOrg(c.orgA.id, async (tx) => {
    const out: string[] = []
    for (const q of new Set(typed)) {
      const found = (await tx.named('test.as_written')<{ n: number }>`select x.n::int as n from jsonb_array_elements_text((${{ texts }}::jsonb)->'texts') with ordinality x(text, n) where ${holdsWords(tx, tx.fragment`x.text`, q)} order by x.n`).map(({ n }) => n - 1)
      const want = texts.flatMap((text, at) => (wordsStandIn(q, text) ? [at] : []))
      const other = [...want.filter((at) => !found.includes(at)).map((at) => `does not find ${JSON.stringify(texts[at])}`), ...found.filter((at) => !want.includes(at)).map((at) => `finds ${JSON.stringify(texts[at])}`)]
      if (other.length > 0) out.push(`${JSON.stringify(q)} ${other.slice(0, 3).join(', ')}`)
      // and what begins with it, which is asked of a text as it was written too
      const begin = folded(q).trim()
      const first = (await tx.named('test.begins')<{ n: number }>`select x.n::int as n from jsonb_array_elements_text((${{ texts }}::jsonb)->'texts') with ordinality x(text, n) where ${beginsWith(tx, tx.fragment`x.text`, q)} order by x.n`).map(({ n }) => n - 1)
      const wantFirst = begin === '' ? [] : texts.flatMap((text, at) => (folded(text).startsWith(begin) ? [at] : []))
      const wrong = [...wantFirst.filter((at) => !first.includes(at)), ...first.filter((at) => !wantFirst.includes(at))]
      if (wrong.length > 0) out.push(`${JSON.stringify(q)} begins ${wrong.slice(0, 3).map((at) => JSON.stringify(texts[at])).join(', ')}`)
    }
    return out
  }, { name: 'test.as_written' })
  expect(rows).toEqual([])
}, 60_000)
