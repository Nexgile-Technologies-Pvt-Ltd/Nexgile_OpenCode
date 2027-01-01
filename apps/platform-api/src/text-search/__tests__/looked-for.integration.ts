/** What a search compares is the same in this process and in PostgreSQL, for each sign that a name can have (#2215). Run by `bun run test:platform text-search/__tests__/looked-for`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { folded, foldedIn } from '../looked-for.ts'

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
