/**
 * Test sets (docs/agents/test-sets.md): settled cases of a company become tests, a person says who was right, and a part of the cases is
 * locked away from those who improve the agent.
 */
import type { StudioPastKept, StudioPastLooked, StudioTestCase, StudioTestCases, StudioTests, StudioTestSet } from '@nexgile/platform-client'
import { admin, API, editor, nobody, owner, refusal, stranger, viewer, type Answer, type Person } from '../people.ts'
import { must, same, short, type Kind, type Priority, type Scenario } from '../scenario.ts'
import { at, fixture, project } from '../studio.ts'
import { base64, change, newest } from '../releasing.ts'

const row = (id: string, kind: Kind, priority: Priority, title: string, steps: string, expected: string, run: () => Promise<string>): Scenario => ({ id, area: 'tests', kind, priority, title, steps, expected, run })

const RULE_FILE = 'ontology/rules/refund-allowed.yaml'
const HEAD = 'Amount;Status;Allowed;Day;Customer\n'
const FILE = `${HEAD}1200.00;paid;yes;2027-02-15;Maja Lindqvist\n6000.00;paid;yes;2027-02-16;Tomás Reyes\n10.00;open;no;2027-02-17;Maja Lindqvist\n`
const READING = {
  input: { amount: { column: 'Amount' }, status: { column: 'Status' } }, decision: { allowed: { column: 'Allowed' } }, day: 'Day',
  writing: { decimal: '.', days: 'ymd' }, personal: { Customer: 'name' },
}
type Bytes = string | Uint8Array
/** `count` cases that the rule decides in the same way. */
const agreed = (count: number): string => HEAD + Array.from({ length: count }, (_, n) => `${(n % 4_999) + 1}.${String(Math.floor(n / 4_999)).padStart(2, '0')};paid;yes;2027-02-15;X\n`).join('')

const ask = async (id: string, rest: string, body?: unknown, who: Promise<Person> = editor(), method = body === undefined ? 'GET' : 'POST'): Promise<Answer> => (await who).ask(await at(id, `/tests${rest}`), { method, ...(body !== undefined && { body }), timeoutMs: 180_000 })
const good = <T>(answer: Answer, what: string): T => {
  must(answer.status >= 200 && answer.status < 300, `${what} answered ${answer.status} ${short(answer.text)}`)
  return answer.body
}
const page = async (id: string, who?: Promise<Person>) => good<StudioTests>(await ask(id, '', undefined, who), 'the page')
const newSet = async (id: string, body: object = {}) => good<StudioTestSet>(await ask(id, '/sets', { title: 'Refunds of last year', tests: { kind: 'rule', id: 'refund-allowed' }, ...body }, admin()), 'a new set')
const made = async () => {
  const { id } = await project(fixture('refund'), undefined, editor())
  return { id, set: (await newSet(id)).id }
}
const look = async (id: string, set: string, file: Bytes = FILE, reading: object | null = READING, more: object = {}) =>
  good<StudioPastLooked>(await ask(id, `/sets/${set}/past/look`, { content: base64(file), ...(reading && { reading }), ...more }), 'looking at the file')
const keeping = (id: string, set: string, seen: string, file: Bytes = FILE, reading: object = READING, who?: Promise<Person>) => ask(id, `/sets/${set}/past`, { content: base64(file), reading, seen }, who)
const keep = async (id: string, set: string, file: Bytes = FILE, reading: object = READING, more: object = {}) => {
  const looked = await look(id, set, file, reading, more)
  must(looked.read, `the file gives nothing: ${short(looked.problems)}`)
  return good<StudioPastKept>(await ask(id, `/sets/${set}/past`, { content: base64(file), reading, seen: looked.read.seen, ...more }), 'keeping the cases')
}
const cases = async (id: string, set: string, query = '', who = admin()) => good<StudioTestCases>(await ask(id, `/sets/${set}/cases${query}`, undefined, who), 'the cases')
const caseOf = async (id: string, set: string, amount: string): Promise<StudioTestCase> => {
  const found = (await cases(id, set)).cases.find(({ input }) => input.amount === amount)
  must(found, `there is no case about ${amount}`)
  return found
}
const deciding = (id: string, set: string, one: Pick<StudioTestCase, 'id' | 'revision'>, body: object, who = admin()) => ask(id, `/sets/${set}/cases/${one.id}`, { revision: one.revision, ...body }, who)
const limitOf = (value: string, to: string) => (id: string) => change(id, (files) => files.map((file) => (file.path === RULE_FILE ? { ...file, content: file.content.replaceAll(value, to) } : file)), editor())
const reasonOf = (answer: Answer): string => String(answer.body?.error?.details?.reason)

const whole: Scenario[] = [
  row('TST-001', 'Function', 'P0', 'Settled cases become tests', 'Send a file with three refunds that people decided, look at what it gives, and keep it. The Admin says for the open one that the rule is right.', 'The look stores nothing. Three cases are kept, one of them with a question. After the answer all three pass.', async () => {
    const { id, set } = await made()
    const { read, problems } = await look(id, set)
    same([problems.length, read!.cases, read!.differ, read!.unusable], [0, 3, 1, 0], 'what the file gives')
    same((await cases(id, set)).cases.length, 0, 'cases after the look')
    const kept = good<StudioPastKept>(await keeping(id, set, read!.seen), 'keeping')
    same([kept.added, kept.open], [3, 1], 'what is kept')
    const one = await caseOf(id, set, '6000.00')
    same([one.state, one.because, one.now!.row], ['open', 'rule_differs', 'too-much'], 'the question')
    const decided = good<StudioTestCase>(await deciding(id, set, one, { who: 'rule', right: one.now!.decision!, note: 'Finance decides.' }), 'the answer')
    same([decided.state, decided.now!.result, decided.whoWasRight], ['ready', 'passed', 'rule'], 'after the answer')
    const { sets } = await page(id)
    same(sets[0]!.results!.open, { passed: 3, failed: 0, couldNotRun: 0 }, 'the results')
    return '3 cases, 1 question, 3 passed'
  }),
  row('TST-002', 'Function', 'P1', 'The person was right, another answer, or nobody', 'Give each of the three answers to the same open case, one after the other, and one that is no answer.', 'With the person the rule fails the test. With another answer that one is expected. With nobody the case is left out. A field that nobody decides is refused.', async () => {
    const { id, set } = await made()
    await keep(id, set)
    const step = async (body: object) => good<StudioTestCase>(await deciding(id, set, await caseOf(id, set, '6000.00'), body), short(body))
    const person = await step({ who: 'person' })
    same([person.right, person.now!.result], [{ allowed: true }, 'failed'], 'the person')
    same((await page(id)).sets[0]!.results!.open.failed, 1, 'failed tests')
    same((await step({ who: 'other', right: { allowed: false, reason: 'Ask the board.' } })).now!.result, 'failed', 'another answer')
    same((await step({ who: 'nobody', note: 'Nobody knows.' })).state, 'left_out', 'nobody')
    const now = await caseOf(id, set, '6000.00')
    for (const wrong of [{ who: 'other' }, { who: 'other', right: { colour: 'red' } }, { who: 'other', right: { allowed: 'maybe' } }, { who: 'person', said: 7 }, { who: 'chance' }, { who: 'nobody', note: 'x'.repeat(1_001) }]) refusal(await deciding(id, set, now, wrong), 400, short(wrong, 60))
    return '3 answers, 6 wrong ones refused'
  }),
  row('TST-003', 'Data integrity', 'P0', 'What is kept is what was seen', 'Look at the file. Then send another file with the old "seen", another reading, and the right file after the rule changed. Say "the rule is right" after the rule changed.', 'Each is refused, and nothing is stored.', async () => {
    const { id, set } = await made()
    const { read } = await look(id, set), { seen } = read!
    refusal(await keeping(id, set, seen, FILE.replace(';no;', ';yes;')), 409, 'another file')
    refusal(await keeping(id, set, seen, FILE, { ...READING, day: undefined }), 409, 'another reading')
    refusal(await keeping(id, set, 'made-up'), 409, 'a made-up "seen"')
    await limitOf('5000.00', '7000.00')(id)
    refusal(await keeping(id, set, seen), 409, 'another rule')
    same((await cases(id, set)).cases.length, 0, 'the cases')
    await limitOf('7000.00', '5000.00')(id)
    await keep(id, set)
    const one = await caseOf(id, set, '6000.00')
    await limitOf('5000.00', '7000.00')(id)
    const late = await deciding(id, set, one, { who: 'rule', right: one.now!.decision! })
    refusal(late, 409, 'the rule of before')
    same(reasonOf(late), 'rule_changed', 'the reason')
    return '5 refusals, nothing stored'
  }),
  row('TST-004', 'Function', 'P1', 'Two people decided the same case in two ways', 'Send a file with the same refund twice, once allowed and once not. Then a second file that says it a third time.', 'It is one case with a question. The second file finds it again and notes the decision, and asks nobody again after the answer.', async () => {
    const { id, set } = await made(), line = (said: string, day: string) => `${HEAD}10.00;paid;${said};${day};X\n`
    same(await keep(id, set, `${line('yes', '2027-02-15')}10.00;paid;no;2027-02-16;Y\n`), { added: 1, known: 0, open: 1, unusable: 0, leftOut: 0 }, 'the first file')
    const one = await caseOf(id, set, '10.00')
    same([one.because, one.said.length], ['two_decisions', 2], 'the question')
    refusal(await deciding(id, set, one, { who: 'person' }), 400, 'without saying which person')
    good(await deciding(id, set, one, { who: 'person', said: one.said.findIndex(({ decision }) => decision.allowed === true) }), 'the answer')
    const again = await keep(id, set, line('no', '2027-03-01'))
    same([again.added, again.known, again.open], [0, 1, 0], 'the second file')
    same((await caseOf(id, set, '10.00')).state, 'ready', 'the state')
    return 'one case, asked once'
  }),
  row('TST-005', 'Function', 'P1', 'The program makes the tests of the rules', 'Let the program make the tests of a package whose files say "approved" for one rule and one action. Do it a second time. Then change the rule, make them again, and try it once more from the first version.', 'The tests stand in one new version, the second time changes nothing, and the page names the old ones after the change until they are made again. From the old version it is refused. A made test approves nothing in the map.', async () => {
    const { id } = await made()
    const make = async () => good<{ saved: boolean; added: number; version: number }>(await ask(id, '/made', { base: (await newest(id)).version }), 'making the tests')
    const first = await make()
    must(first.saved && first.added > 5, `only ${first.added} tests were made`)
    const second = await make()
    same([second.saved, second.added, second.version], [false, 0, first.version], 'the second time')
    same((await page(id)).package.made, first.added, 'made tests on the page')
    same((await (await viewer()).take<{ entry: string; state: string }>(await at(id, '/map/entries/rule/refund-allowed'))).state, 'draft', 'the rule in the map')
    await limitOf('5000.00', '4000.00')(id)
    must((await page(id)).package.old.length > 0, 'the page does not say that the tests are old')
    must((await make()).saved, 'the tests of the changed rule are not made again')
    same((await page(id)).package.old, [], 'old tests')
    const { version } = await newest(id)
    refusal(await ask(id, '/made', { base: 1 }), 409, 'from the version before the change')
    same((await newest(id)).version, version, 'the version after it')
    return `${first.added} tests for one rule and one action`
  }),
]

const rights: Scenario[] = [
  row('TST-011', 'Security', 'P0', 'Who may do what with a test set', 'The viewer tries to make a set, look at a file and lock. The editor tries to decide, lock, rename and delete. Globex and somebody without a session try everything.', '403 inside the organisation, 404 for Globex, 401 or 403 without a session. Nothing changes.', async () => {
    const { id, set } = await made()
    await keep(id, set)
    const one = await caseOf(id, set, '6000.00')
    const asks: Array<[string, string, unknown?]> = [
      ['GET', ''], ['GET', `/sets/${set}/cases`], ['GET', '/files'], ['POST', '/sets', { title: 'Mine', tests: { kind: 'rule', id: 'refund-allowed' } }], ['POST', '/made', { base: 1 }],
      ['POST', `/sets/${set}/past/look`, { content: base64(FILE) }], ['POST', `/sets/${set}/past`, { content: base64(FILE), reading: READING, seen: 'x' }],
      ['POST', `/sets/${set}/cases/${one.id}`, { revision: one.revision, who: 'nobody' }], ['POST', `/sets/${set}/locks`, { share: 50 }], ['PATCH', `/sets/${set}`, { title: 'Mine' }], ['DELETE', `/sets/${set}`], ['GET', '/files?part=locked'],
    ]
    for (const [method, rest, body] of asks) {
      refusal(await ask(id, rest, body, stranger(), method), 404, `Globex ${method} ${rest}`)
      refusal(await ask(id, rest, body, Promise.resolve(nobody()), method), method === 'GET' ? 401 : [401, 403], `nobody ${method} ${rest}`)
    }
    for (const [method, rest, body] of asks.slice(3)) refusal(await ask(id, rest, body, viewer(), method), 403, `a viewer ${method} ${rest}`)
    for (const [method, rest, body] of asks.slice(7)) refusal(await ask(id, rest, body, editor(), method), 403, `an editor ${method} ${rest}`)
    same([(await caseOf(id, set, '6000.00')).revision, (await page(id)).sets.length], [one.revision, 1], 'afterwards')
    return `${asks.length * 2 + 9 + 5} requests refused`
  }),
  row('TST-012', 'Security', 'P0', 'Locked cases are a number and nothing else', 'Lock 30 of 100 cases. As editor and viewer read the page, all pages of the list, each filter, the test files, and search for a locked amount.', 'They read that 30 are locked and how many pass. No locked amount and no id of one is in any answer. The Admin reads them.', async () => {
    const { id, set } = await made()
    await keep(id, set, agreed(100))
    same(good<{ locked: number }>(await ask(id, `/sets/${set}/locks`, { share: 30 }, admin()), 'locking').locked, 30, 'locked')
    const hidden = (await cases(id, set, '?locked=true')).cases
    same(hidden.length, 30, 'what the Admin reads')
    for (const who of [editor(), viewer()]) {
      const texts: string[] = []
      for (const rest of ['', '/files', `/sets/${set}/cases`, `/sets/${set}/cases?locked=true`, `/sets/${set}/cases?state=ready&limit=50`, `/sets/${set}/cases?after=${'0'.repeat(16)}`, `/sets/${set}/cases?after=${hidden[0]!.id}`]) {
        const answer = await ask(id, rest, undefined, who)
        good(answer, rest)
        texts.push(answer.text)
      }
      const text = texts.join('\n')
      for (const { id: name, input } of hidden) must(!text.includes(name) && !text.includes(`"${String(input.amount)}"`), 'a locked case is in an answer')
      const search = await cases(id, set, `?search=${encodeURIComponent(String(hidden[0]!.input.amount))}`, who)
      must(search.found?.locked === null && search.cases.every(({ id: name }) => name !== hidden[0]!.id), 'the search tells what is in a locked case')
      refusal(await ask(id, '/files?part=locked', undefined, who), 403, 'the locked files')
      const { sets } = await page(id, who)
      same([sets[0]!.locked, sets[0]!.results!.locked.passed, sets[0]!.cases.ready], [30, 30, 70], 'the numbers')
    }
    return '30 locked, in none of 14 answers'
  }),
  row('TST-013', 'Function', 'P1', 'The owner of a set answers for it', 'Make a set as editor, without an owner and with the Admin. Name the viewer, somebody of Globex and nobody known as its owner, then the Owner. Ask for a set of a rule that there is not.', 'Only somebody who may decide can own it.', async () => {
    const { id, set } = await made()
    const tests = { kind: 'rule', id: 'refund-allowed' }
    refusal(await ask(id, '/sets', { title: 'By the editor', tests }), 400, 'a set of the editor without an owner')
    same(good<StudioTestSet>(await ask(id, '/sets', { title: 'By the editor', tests, ownerId: (await admin()).id }), 'a set of the editor').owner?.id, (await admin()).id, 'who answers for it')
    for (const who of [viewer(), stranger()]) refusal(await ask(id, `/sets/${set}`, { ownerId: (await who).id }, admin(), 'PATCH'), [400, 404, 409], 'a wrong owner')
    refusal(await ask(id, `/sets/${set}`, { ownerId: crypto.randomUUID() }, admin(), 'PATCH'), [400, 404, 409], 'nobody known')
    const { owner: now } = good<StudioTestSet>(await ask(id, `/sets/${set}`, { ownerId: (await owner()).id }, admin(), 'PATCH'), 'the Owner')
    same(now?.id, (await owner()).id, 'the owner')
    for (const wrong of [{ kind: 'rule', id: 'nothing' }, { kind: 'action', id: 'book-refund' }, { kind: 'rule', id: '__proto__' }]) refusal(await ask(id, '/sets', { title: 'Wrong', tests: wrong }, admin()), 400, short(wrong))
    return 'an editor has to name an Owner or Admin'
  }),
  row('TST-014', 'Concurrency', 'P1', 'Two people at the same case, and the same file twice', 'The Admin and the Owner answer one question at once. Three people send the same file at once.', 'One answer counts, the other person hears it. Every case is there once.', async () => {
    const { id, set } = await made()
    const { read } = await look(id, set)
    const kept = await Promise.all([editor(), admin(), owner()].map((who) => keeping(id, set, read!.seen, FILE, READING, who)))
    same(kept.map((answer) => good<StudioPastKept>(answer, 'keeping').added).sort(), [0, 0, 3], 'how many each of them added')
    const one = await caseOf(id, set, '6000.00')
    const both = await Promise.all([deciding(id, set, one, { who: 'person' }), deciding(id, set, one, { who: 'nobody' }, owner())])
    same(both.map(({ status }) => status).sort(), [200, 409], 'the answers')
    same(reasonOf(both.find(({ status }) => status === 409)!), 'changed', 'the reason')
    return 'three cases, one answer'
  }),
]

const formats: Scenario[] = [
  row('TST-021', 'Compatibility', 'P1', 'Files as programs of all countries write them', 'Send the same cases with semicolons, commas, tabs and bars, with a mark at the start, as UTF-16, Windows-1252, with old line ends, as a JSON list and with one JSON object in each line, and one whose amounts are written 1.200,00 and days 15.02.2027.', 'Every file gives the same three cases.', async () => {
    const { id, set } = await made()
    const objects = FILE.trim().split('\n').slice(1).map((line) => Object.fromEntries(line.split(';').map((cell, n) => [HEAD.trim().split(';')[n]!, cell])))
    const utf16 = (mark: number[], swap: boolean) => {
      const bytes = Buffer.from(FILE, 'utf16le')
      return Buffer.concat([Buffer.from(mark), swap ? bytes.swap16() : bytes])
    }
    const files: Array<[string, Bytes, object?]> = [
      ['semicolons', FILE], ['commas', FILE.replaceAll(';', ',')], ['tabs', FILE.replaceAll(';', '\t')], ['bars', FILE.replaceAll(';', '|')], ['a line sep=;', `sep=;\n${FILE}`],
      ['a mark at the start', `\uFEFF${FILE}`], ['UTF-16 LE', utf16([0xff, 0xfe], false)], ['UTF-16 BE', utf16([0xfe, 0xff], true)], ['Windows-1252', Buffer.from(FILE, 'latin1')],
      ['Windows line ends', FILE.replaceAll('\n', '\r\n')], ['old Mac line ends', FILE.replaceAll('\n', '\r')], ['a JSON list', JSON.stringify(objects)], ['a JSON object with a list', JSON.stringify({ rows: objects })], ['JSON lines', objects.map((one) => JSON.stringify(one)).join('\n')],
      ['another country', FILE.replace('1200.00', '1.200,00').replace('6000.00', '6.000,00').replace('10.00', '10,00').replace(/(\d{4})-(\d\d)-(\d\d)/g, '$3.$2.$1'), { ...READING, writing: { decimal: ',', days: 'dmy' } }],
    ]
    for (const [what, file, reading] of files) {
      const { read, problems } = await look(id, set, file, reading ?? READING)
      must(read, `${what}: ${short(problems)}`)
      same([read.cases, read.unusable, read.sample.map(({ input }) => input.amount).sort()], [3, 0, ['10.00', '1200.00', '6000.00']], what)
    }
    return `${files.length} ways to write one table`
  }),
  row('TST-022', 'Negative', 'P0', 'Files that are no cases', 'Send nothing, text that is no base64, a picture, a program, an Excel file, a broken JSON, only a header, only line breaks, 201 columns, and a file with columns called __proto__ and constructor.', 'Each is refused with a sentence or gives no case. The service stays well.', async () => {
    const { id, set } = await made(), said: string[] = []
    const path = `/sets/${set}/past/look`
    for (const content of ['', 'not base64!', '====']) refusal(await ask(id, path, { content }), 400, short(content))
    const bytes: Array<[string, Bytes]> = [
      ['a picture', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')], ['an Excel file', Buffer.from('PK\u0003\u0004 xl/workbook.xml')], ['a program', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2, 0, 255, 254])],
      ['broken JSON', '{"a": ['], ['line breaks', '\n\n\n'], ['201 columns', `${Array.from({ length: 201 }, (_, n) => `c${n}`).join(';')}\n${'1;'.repeat(200)}1\n`], ['deep JSON', '['.repeat(100_000)],
    ]
    for (const [what, file] of bytes) {
      const answer = await ask(id, path, { content: base64(file), reading: READING })
      refusal(answer, 400, what)
      must(answer.body.error.message.length > 20, `${what} has no sentence`)
      said.push(what)
    }
    const header = await ask(id, path, { content: base64(HEAD), reading: READING })
    must(header.status === 400 || (header.status === 200 && (header.body.read?.cases ?? 0) === 0), `only a header answered ${header.status}`)
    const strange = await look(id, set, '[{"__proto__":"1","constructor":"x","Amount":"10.00","Status":"paid","Allowed":true,"toString":1}]', { ...READING, day: undefined, personal: {} })
    same(strange.read?.cases, 1, 'names that every object has')
    return `refused: ${said.join(', ')}`
  }),
  row('TST-023', 'Data integrity', 'P0', 'Rows that cannot be used say why', 'Send a file with a formula, the error of a spreadsheet, an unknown status, an amount that is none, another currency, an empty amount, too many cells, a day that does not exist and one before the rule began, next to one good row.', 'One case. Every other row stands in the list with its line and its reason, and no formula is ever worked out.', async () => {
    const { id, set } = await made()
    const bad: Array<[string, string]> = [
      ['=1+1;paid;yes;2027-02-15;X', 'formula'], ['#REF!;paid;yes;2027-02-15;X', 'formula'], ['5.00;sent;yes;2027-02-15;X', 'does_not_fit not_readable'], ['five;paid;yes;2027-02-15;X', 'not_readable'], ['5.00 USD;paid;yes;2027-02-15;X', 'not_readable does_not_fit'],
      [';paid;yes;2027-02-15;X', 'empty does_not_fit'], ['5.00;paid;yes;2027-02-15;X;more;cells', 'broken'], ['5.00;paid;yes;2027-02-30;X', 'not_readable'], ['5.00;paid;yes;2019-02-15;X', 'older_rule'], ['5.00;paid;perhaps;2027-02-15;X', 'not_readable does_not_fit'],
    ]
    const { read } = await look(id, set, `${HEAD}7.00;paid;yes;2027-02-15;X\n${bad.map(([line]) => line).join('\n')}\n`)
    same([read!.cases, read!.unusable], [1, bad.length], 'cases and rows without one')
    bad.forEach(([line, codes], n) => {
      const found = read!.firstUnusable.find(({ place }) => place === n + 3)
      must(found && codes.split(' ').includes(found.code), `"${line}" says ${found?.code ?? 'nothing'}: ${found?.message}`)
    })
    return `${bad.length} rows with ${new Set(read!.firstUnusable.map(({ code }) => code)).size} different reasons`
  }),
  row('TST-024', 'Security', 'P0', 'Personal data is stored nowhere', 'Add a free text to the rule and send cases with names, an email address, an account number and a telephone number in it. Name the column with the customer. Read everything that Studio answers about the set.', 'None of them is in an answer. The same person has the same made-up name.', async () => {
    const files = fixture('refund').map((file) => (file.path === RULE_FILE ? { ...file, content: file.content.replace('  required: [amount, status]', '    letter: { type: string }\n    customer: { type: string }\n  required: [amount, status]') } : file))
    const { id } = await project(files, undefined, editor()), { id: set } = await newSet(id)
    const secrets = ['Henrietta', 'Oakhollow', 'henrietta.oakhollow@mail.test', 'GB82 WEST 1234 5698 7654 32', '+49 171 5551234']
    const file = `Amount;Status;Allowed;Customer;Letter\n10.00;paid;yes;Henrietta Oakhollow;Dear team, I am Mrs. Oakhollow. Write to ${secrets[2]} or call ${secrets[4]}.\n20.00;paid;yes;Henrietta Oakhollow;Please pay to ${secrets[3]}. Oakhollow, Henrietta\n`
    const reading = { ...READING, input: { ...READING.input, letter: { column: 'Letter' }, customer: { column: 'Customer' } }, day: undefined }
    const { read } = await look(id, set, file, reading)
    await keep(id, set, file, reading)
    const texts = [short(read!.sample, 100_000)]
    for (const rest of ['', '/files', `/sets/${set}/cases`]) texts.push((await ask(id, rest, undefined, admin())).text)
    const all = texts.join('\n')
    for (const secret of secrets) must(!all.includes(secret), `"${secret}" is in an answer`)
    const names = (await cases(id, set)).cases.map(({ input }) => input.customer)
    must(names.length === 2 && names[0] === names[1], `one person has the names ${names.join(' and ')}`)
    return `the customer is now ${String(names[0])}`
  }),
  row('TST-025', 'Performance', 'P0', 'Ten thousand cases, and one more', 'Send a file with 10,000 rows, look, keep and read the page and the last cases. Then try 10,001 rows, another case in the full set, and a file above 10 MB.', 'All 10,000 are tests, the page answers within ten seconds, and what is too much is refused with the limit.', async () => {
    const { id, set } = await made(), file = agreed(10_000)
    const started = performance.now()
    same((await keep(id, set, file)).added, 10_000, 'the cases')
    const kept = performance.now() - started
    const read = await ask(id, '')
    same(good<StudioTests>(read, 'the page').sets[0]!.results!.open.passed, 10_000, 'passed')
    must(read.ms < 10_000, `the page took ${Math.round(read.ms)} ms`)
    const found = await ask(id, `/sets/${set}/cases?search=4999.00`)
    same(good<StudioTestCases>(found, 'the search').found!.ready, 1, 'found')
    const { read: more } = await look(id, set, `${HEAD}1.99;paid;yes;2027-02-15;X\n`)
    refusal(await keeping(id, set, more!.seen, `${HEAD}1.99;paid;yes;2027-02-15;X\n`), 422, 'one more case')
    refusal(await ask(id, `/sets/${set}/past/look`, { content: base64(agreed(10_001)), reading: READING }), 400, '10,001 rows')
    const large = await (await editor()).ask(`${API}${await at(id, `/tests/sets/${set}/past/look`)}`, { method: 'POST', body: { content: Buffer.alloc(10 * 1024 * 1024 + 100, 'a').toString('base64') }, timeoutMs: 60_000 })
    refusal(large, [400, 413], 'more than 10 MB')
    return `kept in ${(kept / 1000).toFixed(1)} s, the page in ${Math.round(read.ms)} ms, the search in ${Math.round(found.ms)} ms`
  }),
]

const sets: Scenario[] = [
  row('TST-031', 'Boundary', 'P1', 'Twenty sets and no more, also at once', 'Make 19 more sets in a project with one, five of them at the same moment as five others too many.', 'Exactly twenty are there. The others are refused with the limit.', async () => {
    const { id } = await made()
    for (let n = 2; n <= 15; n++) await newSet(id, { title: `Set ${n}` })
    const at_once = await Promise.all(Array.from({ length: 10 }, (_, n) => ask(id, '/sets', { title: `At once ${n}`, tests: { kind: 'rule', id: 'refund-allowed' } }, admin())))
    same(at_once.filter(({ status }) => status === 201).length, 5, 'made at once')
    for (const answer of at_once.filter(({ status }) => status !== 201)) refusal(answer, 422, 'too many')
    same((await page(id)).sets.length, 20, 'the sets')
    return '20 sets'
  }),
  row('TST-032', 'Data integrity', 'P1', 'A rule goes, a set goes', 'Delete the file of the rule and look at the page and the cases. Bring it back. Delete the set, and ask for its cases.', 'Without the rule the page says so and the cases stay. After deleting the set nothing of it is left, and the other set is untouched.', async () => {
    const { id, set } = await made(), other = await newSet(id, { title: 'Another' })
    for (const one of [set, other.id]) await keep(id, one)
    const { version } = await newest(id)
    await change(id, (files) => files.filter(({ path }) => path !== RULE_FILE), editor())
    const without = (await page(id)).sets.find((one) => one.id === set)!
    same([without.isThere, without.cases.ready + without.cases.open], [false, 3], 'without the rule')
    refusal(await ask(id, `/sets/${set}/past/look`, { content: base64(FILE) }), 400, 'a file for a rule that is gone')
    must((await ask(id, `/sets/${set}/cases`)).status === 200, 'the cases cannot be read')
    await (await editor()).take(await at(id, `/versions/${version}/restore`), { method: 'POST', body: { base: (await newest(id)).version } })
    same((await page(id)).sets.find((one) => one.id === set)!.results!.open.passed, 2, 'after it is back')
    same((await ask(id, `/sets/${set}`, undefined, admin(), 'DELETE')).status, 204, 'deleting')
    refusal(await ask(id, `/sets/${set}/cases`), 404, 'the deleted set')
    refusal(await ask(id, `/sets/${set}`, undefined, admin(), 'DELETE'), 404, 'deleting it again')
    same((await cases(id, other.id)).cases.length, 3, 'the other set')
    return 'the cases stay without their rule and go with their set'
  }),
  row('TST-033', 'Function', 'P2', 'Finding a case', 'Search 60 cases for an amount, a day, a status, a note with an accent, words that stand in no case, and with signs that a database knows. Page through the list.', 'Each search finds its cases and says how many there are. 60 cases stand on two pages, each once.', async () => {
    const { id, set } = await made()
    await keep(id, set, agreed(60))
    good(await deciding(id, set, await caseOf(id, set, '7.00').catch(async () => (await cases(id, set)).cases[0]!), { who: 'nobody', note: 'Café Zürich' }), 'a note')
    const found = async (words: string) => {
      const { found: all } = await cases(id, set, `?search=${encodeURIComponent(words)}`)
      return all!.ready + all!.open + all!.leftOut + (all!.locked ?? 0)
    }
    same([await found('59.00'), await found('2027-02-15'), await found('paid'), await found('cafe zurich'), await found('nothing-like-this')], [1, 60, 60, 1, 0], 'how many are found')
    for (const sign of ['%', '_', "'; drop table x; --", '\\', '(', '"']) same(await found(`${sign}zzz`), 0, sign)
    const first = await cases(id, set), second = await cases(id, set, `?after=${first.cases.at(-1)!.id}`)
    same([first.cases.length, first.more, second.cases.length, second.more, new Set([...first.cases, ...second.cases].map((one) => one.id)).size], [50, true, 10, false, 60], 'the two pages')
    return '11 searches, 2 pages'
  }),
]

export default [...whole, ...rights, ...formats, ...sets]
