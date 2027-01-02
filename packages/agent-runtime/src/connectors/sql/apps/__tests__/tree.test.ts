import { expect, test } from 'bun:test'
import { edited, Signs, treeOf, wordsIn } from '../tree.ts'

test('the words of a statement: a text, a name and a comment are one each, whatever stands in them', () => {
  const text = `select 'it''s \\', "a""b" /* x /* y */ 'z */, $t$a'b$t$, e'a\\'b' -- 'c\n from t where x>=1.5`
  const words = wordsIn(text)
  expect(words.map((word) => word.text)).toEqual(['select', "'it''s \\'", ',', '"a""b"', ',', "$t$a'b$t$", ',', "e'a\\'b'", 'from', 't', 'where', 'x', '>', '=', '1.5'])
  for (const { from, to, text: word } of words) expect(text.slice(from, to)).toBe(word)
})

test('a place in the text is found behind signs that the parser counts as one', () => {
  const text = "select '😀',\n  \"Kö\" from t"
  expect(text.slice(new Signs(text).at({ line: 2, column: 3 }))).toBe('"Kö" from t')
  expect(text.slice(new Signs("select '😀', a").at({ line: 1, column: 13 }))[0]).toBeDefined()
  expect("select '😀', a".slice(new Signs("select '😀', a").at({ line: 1, column: 13 }))).toBe('a')
})

test('of two changes at one place the longer one counts, and one inside of another is gone with it', () => {
  expect(edited('a b c d', [{ from: 2, to: 3, by: 'x' }, { from: 2, to: 5, by: 'y' }, { from: 4, to: 5, by: 'z' }])).toBe('a y d')
})

test('a backslash is a sign like every other one, and two statements are not read', async () => {
  const query = await treeOf("select 'a\\' as x, '\\'' or 1 = 1' as y")
  expect(JSON.stringify(query)).toContain(JSON.stringify("\\' or 1 = 1"))
  await expect(treeOf('select 1; select 2')).rejects.toThrow('A read is one statement')
  await expect(treeOf('delete from t')).rejects.toThrow('A read is one statement')
})

test('a text that begins or ends with an apostrophe or a backslash hides no long row, and makes none', async () => {
  // as the check of Cowork writes the rows that somebody may see: each column of another row is empty
  const listOf = (name: string, values: readonly string[]) => {
    const mine = `nx_rows."Region__c" IN (${values.map((value) => `'${value.replaceAll("'", "''")}'`).join(', ')})`
    return `(SELECT ${Array.from({ length: 30 }, (_, at) => `CASE WHEN ${mine} THEN nx_rows."Field_${at}__c" END AS "Field_${at}__c"`).join(', ')} FROM "data"."${name}" AS nx_rows WHERE (${mine}))`
  }
  for (const value of ["'t Hart", "Hart '", "'", '\\', "'\\'", "\\'; DROP TABLE x; --", '"""', "L'Aquila", '$$', '/*']) {
    const text = `select a."Field_1__c", sum(b."Field_2__c") as total from ${listOf('Order__c', [value, 'West'])} as a join ${listOf('Line__c', [value, 'Ost'])} as b on a."Field_0__c" = b."Field_0__c" where a."Field_3__c" = 'x' group by 1`
    expect(JSON.stringify(await treeOf(text)).includes(JSON.stringify(value))).toBe(true)
  }
  const begun = performance.now()
  for (const text of ["'''a'", "'\\'", "'a'", '"""a"', "e'\\'"]) {
    await expect(treeOf(`select ${text}${`||${text}`.repeat(5_000)}`)).rejects.toThrow('too many things into one row')
    await expect(treeOf(`select ''',', ${text}${`||${text}`.repeat(5_000)}, '''`)).rejects.toThrow('too many things into one row')
  }
  expect(performance.now() - begun).toBeLessThan(3_000)
})
