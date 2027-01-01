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
