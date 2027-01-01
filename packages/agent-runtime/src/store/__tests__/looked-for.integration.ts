/** What people look for in the tables of the Runtime: PostgreSQL finds just what the pages of the Console find (`lookedFor`). */
import { lookedFor, lookedForIn, wordForm, wordsLookedForIn } from '@nexgile/agent-spec/signs'
import { SQL } from 'bun'
import { afterAll, describe, expect, test } from 'bun:test'

const KEPT = [
  'Müller GmbH', 'Mu\u0308ller GmbH', 'MÜLLER', 'Straße 5', 'STRASSE 5', 'İstanbul', 'ıstanbul', 'Ørsted', 'Łódź', 'ΟΔΟΣ', 'José', 'ガス', 'カ\u3099ス', 'Ёлка', '한국 서울', 'Mul\u00adler', 'oﬃce', 'of\u200bﬁce', 'ＡＢＣ 50%',
  'a_b [c] (d) \\ "e" ^$ | {1}', 'ĳsland', 'Trần Hưng Đạo', '½ liter', 'अनुमति', '👍 done', 'a\nb', '***:x', '(?i)x', 'O’Brien', "O'Brien", 'O´Brien', 'Jean‑Luc', 'Jean-Luc', '„large“ order',
]
const TYPED = [
  'muller', 'MÜLLER', 'Mu\u0308ller', 'strasse', 'straße', 'STRASSE 5', 'istanbul', 'İSTANBUL', 'orsted', 'lodz', 'οδος', 'jose', 'ガス', 'カス', 'ёлка', 'елка', '한국', '서울', 'office', 'OFFICE', 'abc 50%', '50%', '_b [c]',
  '\\ "e" ^$ |', 'ijsland', 'tran hung dao', 'हु', 'अनुमति', '👍', '.', '*', '***:', '(?i)', 'b', '½', 's'.repeat(500), "o'brien", 'O’BRIEN', 'jean-luc', 'Jean–Luc', '"large"',
]
const url = process.env.TEST_DATABASE_URL
describe.skipIf(!url)('what somebody looks for', () => {
  const sql = new SQL(url!, { max: 1 })
  afterAll(() => sql.close())

  test('a database finds the same as a page', async () => {
    for (const typed of TYPED) {
      const found = (await sql`select one.text from jsonb_array_elements_text(${JSON.stringify(KEPT)}::text::jsonb) with ordinality one (text, place) where one.text ~ ${lookedForIn(typed)} order by one.place`) as Array<{ text: string }>
      expect([typed, found.map(({ text }) => text)]).toEqual([typed, KEPT.filter((text) => lookedFor(text).includes(lookedFor(typed)))])
    }
  })

  test('the words of a search are found in any order, and without the signs that people leave out', async () => {
    const texts = [...KEPT, 'مُحَمَّد', 'محمد', 'שָׁלוֹם', 'Die Straße in Łódź']
    for (const typed of [...TYPED, 'obrien', '5 strasse', 'lodz STRASSE', 'GMBH müller', 'محمد', 'مُحَمَّد', 'שלום', '', ' ', "'", '’ 50%', 'a b']) {
      const found = (await sql`select one.text from jsonb_array_elements_text(${JSON.stringify(texts)}::text::jsonb) with ordinality one (text, place)
        where one.text ~ all(array(select jsonb_array_elements_text(${JSON.stringify(wordsLookedForIn(typed))}::text::jsonb))) order by one.place`) as Array<{ text: string }>
      expect([typed, found.map(({ text }) => text)]).toEqual([typed, texts.filter((text) => wordForm(typed).split(/\s+/).every((word) => wordForm(text).includes(word)))])
    }
  })

  test('a database with an older character set takes each text, and finds what it can hold', async () => {
    for (const [encoding, finds] of [['LATIN1', ['muller', 'MÜLLER', 'Müller', 'Mu\u0308ller']], ['SQL_ASCII', ['Müller']]] as const) {
      const name = `looked_for_${crypto.randomUUID().slice(0, 8)}`
      await sql.unsafe(`create database ${name} template template0 encoding '${encoding}' locale_provider libc locale 'C'`)
      const old = new SQL(Object.assign(new URL(url!), { pathname: `/${name}` }).href, { max: 1 })
      try {
        await old`create table kept as select 'Müller'::text as text union all select 'Zoll'`
        for (const typed of ['zoll', ...finds, 'ガス', '👍', 'Ṁ%'])
          expect([encoding, typed, await old`select text from kept where text ~ ${lookedForIn(typed)}`]).toEqual([encoding, typed, typed === 'zoll' ? [{ text: 'Zoll' }] : (finds as readonly string[]).includes(typed) ? [{ text: 'Müller' }] : []])
      } finally {
        await old.close()
        await sql.unsafe(`drop database ${name}`)
      }
    }
  })

  test('it takes no longer than `ilike`, in 100,000 names and in 10 MB of texts', async () => {
    await sql`create temp table looked_names as select 'Müller Straße ' || n as text from generate_series(1, 100000) n`
    await sql`create temp table looked_texts as select repeat('Müller und Söhne in der langen Straße 12, ', 250) as text from generate_series(1, 1000)`
    const took = async (ask: () => Promise<unknown>): Promise<number> => {
      const began = performance.now()
      await ask()
      return performance.now() - began
    }
    for (const table of ['looked_names', 'looked_texts']) {
      const usual = await took(() => sql`select count(*) from ${sql(table)} where text ilike '%größenwahn%'`)
      const looked = await took(() => sql`select count(*) from ${sql(table)} where text ~ ${lookedForIn('größenwahn')}`)
      expect(looked).toBeLessThan(Math.max(1_000, usual * 5))
    }
  })
})
