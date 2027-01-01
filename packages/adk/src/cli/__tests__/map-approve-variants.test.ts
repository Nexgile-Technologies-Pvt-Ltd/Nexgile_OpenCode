/** Approvals of a table with variants without Studio: the basis and each variant have an approval of their own, all in one file (STP-2). */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateKeys } from '@nexgile/agent-spec/release'
import { buildCli, type TestCli } from './cli.ts'
import { edit } from './exit-codes.ts'
import { typeInto } from './terminal.ts'

setDefaultTimeout(60_000)

const RULE = 'shop/ontology/rules/refund-by-country.yaml'
const COUNTRIES = join(import.meta.dir, '../../../../agent-spec/fixtures/v1/countries')
let cli: TestCli
let cwd: string
let n = 0
beforeAll(async () => {
  cli = await buildCli()
  const first = join(cli.folder, 'first')
  mkdirSync(first)
  cpSync(COUNTRIES, join(first, 'shop'), { recursive: true })
  for (const name of ['mia', 'anna']) {
    const { private_key, public_key } = await generateKeys()
    writeFileSync(join(first, `${name}.pem`), private_key, { mode: 0o600 })
    writeFileSync(join(first, `${name}.pem.pub`), public_key)
  }
})
afterAll(() => cli.remove())
beforeEach(() => {
  cwd = join(cli.folder, `test ${++n}`)
  cpSync(join(cli.folder, 'first'), cwd, { recursive: true })
})
const as = (who: string) => ['--by', `person:${who}@acme.test`, '--key-file', `${who}.pem`]
const approve = (who: string, args: string[], answers: Parameters<typeof typeInto>[2]) => typeInto(cwd, ['map', 'approve', 'shop', ...as(who), ...args], answers)
const approvals = async (...keys: string[]) => {
  const { exit, out, error } = await cli.call(['map', 'approvals', 'shop', ...keys.flatMap((key) => ['--public-key', `${key}.pem.pub`])], { cwd })
  const of = (text: string) => text.split('\n').filter((line) => line.includes('refund-by-country'))
  return { exit, good: of(out).map((line) => line.split('  ')[0]), bad: of(error) }
}
const variant = (id: string) => `variant/refund-by-country.${id}`

test('each part is approved alone, by whoever answers for it, and the approval of one says nothing about the others', async () => {
  const basis = await approve('mia', ['--entry', 'rule/refund-by-country'], ['refund-by-country'])
  expect([basis.exit, basis.error]).toEqual([0, '1 approved.\n'])
  // the basis says which variants there are and who approves them, and nothing of what they say
  expect(basis.asked[0]).toMatch(/title: Austria\n\s+values: \[AT\]\n\s+owner: role:austria-head\n/)
  expect(basis.asked[0]).not.toContain('300.00')
  expect(await approvals('mia', 'anna')).toMatchObject({ exit: 1, good: ['rule/refund-by-country'] })

  const austria = await approve('anna', ['--entry', variant('austria')], ['refund-by-country.austria'])
  expect([austria.exit, austria.error]).toEqual([0, '1 approved.\n'])
  // whoever approves a variant sees for whom it holds, and nothing of the others
  expect(austria.asked[0]).toContain(`1 of 1: ${variant('austria')}, Austria\n`)
  for (const part of ['by: customer.region', 'values: [AT]', '300.00', 'and say that you have the role austria-head']) expect(austria.asked[0]).toContain(part)
  expect(austria.asked[0]).not.toContain('Switzerland')
  expect((await approvals('mia', 'anna')).good).toEqual(['rule/refund-by-country', variant('austria')])
  // the key of Anna says nothing about the basis
  expect((await approvals('anna')).good).toEqual([variant('austria')])

  // without a name, everything that still waits, the rules before their variants
  const { asked } = await approve('mia', [], ['', '', '', '', ''])
  expect(asked.map((text) => /: (\w+\/[\w.-]+), /.exec(text)?.[1])).toEqual(['rule/days-to-answer', 'variant/days-to-answer.basic', 'variant/days-to-answer.gold', variant('france'), variant('switzerland')])
})

test('a change by hand of one variant takes back its approval alone, and one of the basis that of the basis alone', async () => {
  await approve('mia', ['--entry', 'rule/refund-by-country'], ['refund-by-country'])
  await approve('anna', ['--entry', variant('austria')], ['refund-by-country.austria'])
  await approve('mia', ['--entry', variant('france')], ['refund-by-country.france'])
  const good = [RULE, 'shop/.nexgile-map.json'].map((path) => [path, readFileSync(join(cwd, path), 'utf8')] as const)
  const goBack = () => { for (const [path, text] of good) writeFileSync(join(cwd, path), text) }
  // what the file says is not enough, not even with the approval of before
  edit(join(cwd, RULE), 'when: { amount: { at_most: "300.00" } }', 'when: { amount: { at_most: "400.00" } }')
  expect((await approvals('mia', 'anna')).good).toEqual(['rule/refund-by-country', variant('france')])
  expect((await approvals('mia', 'anna')).bad[0]).toContain('not_approved the variant refund-by-country.austria, approved')
  const again = await approve('anna', ['--entry', variant('austria')], ['refund-by-country.austria'])
  expect(again.asked[0]).toMatch(/Changed since person:anna@acme\.test approved it on \d{4}-\d\d-\d\d: cells small when amount at_most "300\.00" -> "400\.00"\n/)
  expect((await approvals('mia', 'anna')).good).toHaveLength(3)

  goBack()
  edit(join(cwd, RULE), 'who: the board', 'who: the owner')
  expect((await approvals('mia', 'anna')).good).toEqual([variant('austria'), variant('france')])
  // another person for Austria is a change of the basis, and of Austria
  goBack()
  edit(join(cwd, RULE), 'owner: role:austria-head', 'owner: person:anna@acme.test')
  expect((await approvals('mia', 'anna')).good).toEqual([variant('france')])
})

test('only its owner approves a variant, and what is wrong in one is no reason against another', async () => {
  edit(join(cwd, RULE), 'owner: role:austria-head', 'owner: person:anna@acme.test')
  const other = await approve('mia', ['--entry', variant('austria')], [])
  expect([other.exit, other.error]).toEqual([1, `${variant('austria')} belongs to person:anna@acme.test, and only this person can approve it.\n`])
  // a cell of Austria names a row that the basis does not have
  edit(join(cwd, RULE), '          small:\n            when: { amount: { at_most: "300.00" } }', '          tiny:\n            when: { amount: { at_most: "300.00" } }')
  const broken = await approve('anna', ['--entry', variant('austria')], [])
  expect([broken.exit, broken.error]).toEqual([1, expect.stringContaining('An entry with an error cannot be approved.')])
  expect((await approve('mia', ['--entry', variant('france')], ['refund-by-country.france'])).exit).toBe(0)
  expect((await approve('mia', ['--entry', 'rule/refund-by-country'], ['refund-by-country'])).exit).toBe(0)
})

test('a name that is none is refused', async () => {
  for (const entry of ['variant/refund-by-country', 'rule/refund-by-country.austria', 'variant/.austria']) expect((await approve('mia', ['--entry', entry], [])).exit).toBe(2)
  const none = await approve('mia', ['--entry', variant('spain')], [])
  expect([none.exit, none.error]).toEqual([2, expect.stringContaining(`There is no ${variant('spain')} in the package.`)])
})
