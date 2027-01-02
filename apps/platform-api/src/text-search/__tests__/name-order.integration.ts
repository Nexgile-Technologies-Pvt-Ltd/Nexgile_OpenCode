/** The order of names is the same in this process, in PostgreSQL and so on each page of a list (#2528). Run by `bun run test:platform text-search/__tests__/name-order`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { compareNames, nameOrder } from '../name-order.ts'

let [w, c] = [] as unknown as [OrgsWorld, TwoOrgContext]
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'named')
}, 120_000)
afterAll(() => w?.close(), 60_000)

const sorted = (names: readonly string[], isDown = false): Promise<string[]> => w.t.db.withOrg(c.orgA.id, async (tx) =>
  (await tx.named('test.sorted')<{ name: string }>`select x.name from jsonb_array_elements_text((${{ names }}::jsonb)->'names') x(name) order by ${nameOrder(tx, tx.fragment`x.name`)} ${isDown ? tx.fragment`desc` : tx.fragment``}`).map(({ name }) => name), { name: 'test.sorted' })

test('numbers as numbers, capitals and accents beside each other, in the database as in the code', async () => {
  const inOrder = ['', ' Step 0', '_draft', '(draft)', '[2026] Plan', '1.9 Basket', '1.10 Basket', '2 Payment', '10 Payment', 'arbeit', 'Ärger 2', 'Ärger 10', 'Basket', 'checkout', 'Éclair', 'eta', 'Step 1', 'step 2', 'Step 3a', 'Step 3b', 'Step 10', 'STEP 11', 'Strasse 1', 'Straße 2', 'Zoll', 'Ωmega', 'Я', '部品 2', '部品 10']
  const mixed = inOrder.toSorted((a, b) => Bun.hash.crc32(a) - Bun.hash.crc32(b))
  expect(mixed).not.toEqual(inOrder)
  expect(await sorted(mixed)).toEqual(inOrder)
  // in the code what has no name stands last: a list in the database says that with `nulls last`
  expect(mixed.filter(Boolean).toSorted(compareNames)).toEqual(inOrder.slice(1))
  expect(await sorted(mixed, true)).toEqual(inOrder.toReversed())
  // without a name last, as in the code
  expect([null, 'b 10', undefined, 'B 9', ''].toSorted(compareNames)).toEqual(['B 9', 'b 10', null, '', undefined])
})

test('page by page over 10,000 names nothing is lost and nothing comes twice, and no page is slow', async () => {
  const words = ['Step', 'step', 'STEP', 'Ärger', 'Arbeit', '', 'Straße', '部品', 'Rule 2.']
  const read = (after: { name: string; id: number } | null, limit: number) => w.t.db.withOrg(c.orgA.id, (tx) => {
    const name = nameOrder(tx, tx.fragment`x.name`)
    return tx.named('test.pages')<{ name: string; id: number }>`
      with x as materialized (select ((${{ words }}::jsonb) -> 'words' ->> (n % ${words.length}::int)) || ' ' || (n * 7919 % 1500) as name, n as id from generate_series(1, 10000) n)
      select x.name, x.id from x where ${after === null}::boolean or (${name}, x.id) > (${after?.name ?? ''}::text, ${after?.id ?? 0}::int) order by ${name}, x.id limit ${limit}::int`
  }, { name: 'test.pages' })
  const seen: { name: string; id: number }[] = []
  let slowest = 0
  for (let after: { name: string; id: number } | null = null; ; ) {
    const began = performance.now()
    const page = await read(after, 500)
    slowest = Math.max(slowest, performance.now() - began)
    seen.push(...page)
    if (page.length < 500) break
    after = page.at(-1)!
  }
  expect(seen).toHaveLength(10_000)
  expect(new Set(seen.map(({ id }) => id)).size).toBe(10_000)
  for (let at = 1; at < seen.length; at++) expect(compareNames(seen[at - 1]!.name, seen[at]!.name)).toBeLessThanOrEqual(0)
  expect(slowest).toBeLessThan(1_000)
}, 60_000)
