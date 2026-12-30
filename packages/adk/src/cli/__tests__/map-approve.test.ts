import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateKeys } from '@nexgile/agent-spec/release'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { atTerminal, CTRL_C, CTRL_D } from '../../../../../infra/dev/terminal.ts'
import { buildCli, type TestCli } from './cli.ts'
import { edit } from './exit-codes.ts'
import { typeInto } from './terminal.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

const MIA = 'person:mia@acme.test'
const AS_MIA = ['--by', MIA, '--key-file', 'mia.pem']
const INVOICE = 'shop/ontology/objects/invoice.yaml'
let cli: TestCli
let cwd: string
let n = 0
beforeAll(async () => {
  cli = await buildCli()
  const first = join(cli.folder, 'first')
  mkdirSync(first)
  for (const name of ['mia', 'tom']) {
    const { private_key, public_key } = await generateKeys()
    writeFileSync(join(first, `${name}.pem`), private_key, { mode: 0o600 })
    writeFileSync(join(first, `${name}.pem.pub`), public_key)
  }
  writeFileSync(join(first, 'ledgerly.json'), JSON.stringify(createLedgerly().openApi('http://ledgerly.test')))
  await cli.call(['init', 'shop'], { cwd: first })
  writeFileSync(join(first, 'shop/connections.yaml'), readFileSync(join(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund/connections.yaml')))
  expect((await cli.call(['map', 'draft', 'shop', '--from-openapi', 'ledgerly.json', '--choose', 'GET /invoices*', '--choose', 'POST /refunds', '--connection', 'ledgerly', '--owner', 'role:finance-head', '--from-day', '2026-01-01'], { cwd: first })).exit).toBe(0)
})
afterAll(() => cli.remove())
beforeEach(() => {
  cwd = join(cli.folder, `test ${++n}`)
  cpSync(join(cli.folder, 'first'), cwd, { recursive: true })
})
const read = (path: string) => readFileSync(join(cwd, path), 'utf8')
const approve = (args: string[], answers: Parameters<typeof typeInto>[2]) => typeInto(cwd, ['map', 'approve', 'shop', ...args], answers)
const approvals = (...keys: string[]) => cli.call(['map', 'approvals', 'shop', ...keys.flatMap((key) => ['--public-key', `${key}.pem.pub`])], { cwd })

test('without a terminal it is refused, and --yes and --json are no way around', async () => {
  const before = read(INVOICE)
  for (const more of [[], ['--yes'], ['--json'], ['--entry', 'object/invoice', '--yes']]) {
    // the id waits on the input, as a script would send it
    const { exit, out, error } = await cli.call(['map', 'approve', 'shop', ...AS_MIA, ...more], { cwd, input: 'invoice\ninvoice\n' })
    expect([exit, out + error]).toEqual([2, expect.stringContaining('Only a person approves, so this command needs a terminal where it can ask one.')])
  }
  for (const switched of ['--yes', '--json']) expect((await approve([...AS_MIA, switched], [])).exit).toBe(2)
  expect(read(INVOICE)).toBe(before)
})

test('one entry at a time, with its source and its content before the question. What was not typed is not approved', async () => {
  const { exit, out, error, asked } = await approve([], [MIA, 'mia.pem', 'invoice', 'no', 'yes', '', '', '', 'list-invoices', ''])
  expect({ exit, out }).toEqual({ exit: 0, out: 'shop/ontology/objects/invoice.yaml\nshop/ontology/reads/list-invoices.yaml\n' })
  expect(error).toBe('2 approved, 4 left as they were.\n1 more cannot be approved yet, because something is missing in them: "nexgile-agents check" says what.\n')
  expect(asked[0]).toBe('Who are you, such as person:mia@acme.test? ')
  expect(asked[1]).toBe('Where is the file of your private key? ')
  for (const part of ['1 of 6: object/invoice, Invoice\n', '  Source: service ledgerly, GET /invoices/{invoiceId}, read 20', 'found by description\n', '  Open, middle risk: ', '  key: [id]\n', '    status:\n', '\nYou approve it as person:mia@acme.test, and say that you have the role finance-head, to which it belongs.\n']) expect(asked[2]).toContain(part)
  expect(asked[2]).not.toContain('Drafted by a machine')
  expect(asked[2]).toEndWith('\nType "invoice" to approve exactly this. Enter leaves it as it is: ')
  expect(asked[3]).toContain('2 of 6: object/refund')
  expect(asked[4]).toBe('That is not "refund". Type it, or press Enter: ')
  // the file has no comment of the machine any more, and says who and when
  expect(read(INVOICE)).toMatch(/^id: invoice\n[\s\S]*\nstate: approved\n[\s\S]*\napproved:\n {2}by: person:mia@acme\.test\n {2}at: \d{4}-\d\d-\d\dT[\d:.]+Z\n {2}digest: sha256:[0-9a-f]{64}\n {2}tested: false\n$/)
  expect(read('shop/ontology/objects/refund.yaml')).toStartWith('# Drafted by a machine.')
  const list = await approvals('mia')
  expect([list.exit, list.out]).toEqual([0, expect.stringMatching(/^object\/invoice {2}approved by person:mia@acme\.test as role:finance-head at .*, signed with mia\.pem\.pub\nread\/list-invoices {2}/)])
  // and the check of the package finds nothing wrong with it
  const { json } = await cli.call(['check', 'shop', '--json'], { cwd })
  expect(json.findings.filter(({ file, severity }: { file: string; severity: string }) => file === INVOICE && severity === 'error')).toEqual([])
})

test('a new draft leaves an approved entry alone. A change by hand makes a draft of it, and the next question shows the change', async () => {
  await approve([...AS_MIA, '--entry', 'object/invoice', '--note', 'As agreed'], ['invoice'])
  const file = read(INVOICE)
  expect(file).toContain('  note: As agreed\n')
  const again = await cli.call(['map', 'draft', 'shop', '--from-openapi', 'ledgerly.json', '--choose', 'GET /invoices*', '--connection', 'ledgerly', '--json'], { cwd })
  expect([again.json.written, read(INVOICE)]).toEqual([[], file])
  edit(join(cwd, INVOICE), 'title: Invoice', 'title: Bill # Mia')
  const changed = await approvals('mia')
  expect([changed.exit, changed.error]).toEqual([1, expect.stringContaining(`${INVOICE} not_approved approved: The file says that it is approved, but nobody has approved this content.`)])
  const { asked, exit } = await approve([...AS_MIA, '--entry', INVOICE], ['invoice'])
  expect(exit).toBe(0)
  // the file still has the old approval, and the person must not read it as if it was one for this
  expect(asked[0]).toContain('\n  title: Bill # Mia\n')
  expect(asked[0]).not.toMatch(/state: |approved:|digest: sha256:.*\n.*tested/)
  expect(asked[0]).toMatch(/ {2}Changed since person:mia@acme\.test approved it on \d{4}-\d\d-\d\d: title "Invoice" -> "Bill"\n/)
  expect(read(INVOICE)).toContain('title: Bill # Mia\n')
  expect((await approvals('mia')).exit).toBe(0)
})

describe('an approval that is refused', () => {
  test('the file was changed while the person was reading it', async () => {
    const { exit, error } = await approve([...AS_MIA, '--entry', 'object/invoice'], [() => (edit(join(cwd, INVOICE), 'key: [id]', 'key: [number]'), 'invoice')])
    expect([exit, error]).toEqual([1, 'object/invoice was not approved. The entry was changed after you opened it. Look at the change first.\n'])
    expect(read(INVOICE)).toContain('state: draft')
    const gone = await approve([...AS_MIA, '--entry', 'object/invoice'], [() => (rmSync(join(cwd, INVOICE)), 'invoice')])
    expect([gone.exit, gone.error]).toEqual([1, 'object/invoice was not approved. Its file is gone.\n'])
  })

  test('an entry with an error, and one of somebody else', async () => {
    const action = await approve([...AS_MIA, '--entry', 'action/create-refund'], [])
    expect([action.exit, action.error]).toEqual([1, expect.stringMatching(/create-refund\.yaml:\d+:\d+ missing approval\.by: [\s\S]*An entry with an error cannot be approved\.\n$/)])
    edit(join(cwd, INVOICE), 'owner: role:finance-head', 'owner: person:tom@acme.test')
    const other = await approve([...AS_MIA, '--entry', 'object/invoice'], [])
    expect([other.exit, other.error]).toEqual([1, 'object/invoice belongs to person:tom@acme.test, and only this person can approve it.\n'])
    const all = await approve(AS_MIA, ['', '', '', '', ''])
    expect([all.exit, all.error]).toEqual([0, expect.stringContaining('1 belongs to somebody else: object/invoice.\n')])
  })

  test('no person, no key, no such entry', async () => {
    for (const [args, answers, exit, says] of [
      [['--by', 'role:finance-head'], [], 2, 'You are a person, written as person:mia@acme.test.'],
      [['--by', MIA, '--key-file', 'mia.pem.pub'], [], 1, 'mia.pem.pub: This is no private Ed25519 key.'],
      [['--by', MIA], ['nowhere.pem'], 2, 'nowhere.pem'],
      [['--entry', 'object/nobody'], [], 2, 'There is no object/nobody in the package.'],
      [['--entry', 'invoice'], [], 2, '--entry is one entry, such as object/invoice'],
      [['--note', 'x'.repeat(1_001)], [], 2, '--note has at most 1000 characters.'],
    ] as const) {
      const ended = await approve([...args], answers)
      expect([ended.exit, ended.error]).toEqual([exit, expect.stringContaining(says)])
    }
  })

  test('Ctrl+C in the middle: what was approved before stays, and the rest is as it was', async () => {
    const refund = read('shop/ontology/objects/refund.yaml')
    const { exit, error } = await approve(AS_MIA, ['invoice', null])
    expect([exit, error]).toEqual([130, 'Stopped.\n'])
    expect(read(INVOICE)).toContain('state: approved')
    expect(read('shop/ontology/objects/refund.yaml')).toBe(refund)
    expect((await approvals('mia')).exit).toBe(0)
  })
})

test('an approval that somebody typed into a file, or that another key signed, does not pass "map approvals"', async () => {
  await approve([...AS_MIA, '--entry', 'object/invoice', '--entry', 'object/refund'], ['invoice', 'refund'])
  const other = await approvals('tom')
  expect([other.exit, other.error.match(/ unknown_key /g)?.length]).toEqual([1, 2])
  expect((await approvals('tom', 'mia')).exit).toBe(0)
  edit(join(cwd, INVOICE), 'by: person:mia@acme.test', 'by: person:tom@acme.test')
  const map = JSON.parse(read('shop/.nexgile-map.json')) as { approvals: Record<string, unknown> }
  delete map.approvals['object/refund']
  writeFileSync(join(cwd, 'shop/.nexgile-map.json'), JSON.stringify(map))
  const { exit, out, error } = await approvals('mia')
  expect([exit, out]).toEqual([1, ''])
  expect(error).toContain('objects/invoice.yaml wrong_signature approved: ')
  expect(error).toContain('objects/refund.yaml not_signed approved: Nobody has signed this approval: somebody wrote it into the file.')
})

test('nothing in a file can hide from the person what they approve', async () => {
  // what a language needs is right, and written out all the same
  const comment = '# การ\u200bคืน 葛\u{e0100} שלום\u200f, ❤️‍🔥 می‌خواهم'
  edit(join(cwd, INVOICE), 'title: Invoice', `title: Invoice ${comment}`)
  const { asked } = await approve([...AS_MIA, '--entry', 'object/invoice'], [''])
  expect(asked[0]).toContain('\n  title: Invoice # การ\\u200bคืน 葛\\u{e0100} שלום\\u200f, ❤️‍🔥 می‌خواهم\n')
  // every other one is an error, also in a comment
  edit(join(cwd, INVOICE), comment, '# not \u202e this \u200b \u{e0041}\u{e0100} \u200d\u200c\u200d')
  const hidden = await approve([...AS_MIA, '--entry', 'object/invoice'], [])
  expect([hidden.exit, hidden.error]).toEqual([1, expect.stringContaining('invoice.yaml:7:22 UNSEEN_SIGN This line holds 7 signs that nobody sees, or that turn the text around: U+202E, U+200B, ')])
  expect(hidden.error).not.toMatch(/[\u202e\u200b-\u200d\u{e0041}\u{e0100}]/u)
  // and so is one that the file writes out
  edit(join(cwd, INVOICE), '# not \u202e this \u200b \u{e0041}\u{e0100} \u200d\u200c\u200d', '')
  edit(join(cwd, INVOICE), 'title: Invoice ', 'title: "Invoice\\e[2K"')
  const wrong = await approve([...AS_MIA, '--entry', 'object/invoice'], [])
  expect([wrong.exit, wrong.error]).toEqual([1, expect.stringContaining('invoice.yaml')])
  expect(wrong.error).toContain('U+001B')
})

const inTerminal = (...answers: string[]) => atTerminal(['node', cli.program, 'map', 'approve', 'shop', '--key-file', 'mia.pem'], { cwd, asks: /(\?|as it is:)$/, answers })
test.skipIf(process.platform === 'win32')('in a real terminal: answers, Ctrl+C and Ctrl+D', async () => {
  const stopped = await inTerminal(MIA, 'invoice', CTRL_C)
  expect(stopped).toEqual({ exit: 130, said: expect.stringMatching(/2 of 6: [\s\S]*\nStopped\.\n$/) })
  expect(read(INVOICE)).toContain('state: approved')
  expect(await inTerminal(CTRL_D)).toEqual({ exit: 130, said: expect.stringMatching(/\nStopped\.\n$/) })
  expect(await inTerminal(MIA, '', '', '', '', '')).toEqual({ exit: 0, said: expect.stringContaining('\n0 approved, 5 left as they were.\n') })
}, 30_000)
