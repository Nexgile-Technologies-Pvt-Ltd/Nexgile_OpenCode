/**
 * A match of a package in a question over several sources (#2511): the support wrote down who calls without the number of the account, and the match finds it by name and town. The two sources are
 * rows of this test, asked by the trees that a database would be asked by. With real ones it is tested in `infra/dev/company/__tests__/both-worlds.integration.ts`.
 */
import { describe, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isAcross } from '@nexgile/data-across/numbers'
import { type ClosedProcess, MadePairs, type MatchedPair, MATCH_LIMITS, MATCH_PROCESS, memoryFor, RowsForMatch } from '@nexgile/data-across/match'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { type PackageModel, readPackage } from '@nexgile/agent-spec/files'
import type { PartsTaken, ToolOutcome } from '../../../contracts/index.ts'
import { answerOf, type AnswerTable } from '../../../own-tables/answer.ts'
import { type Answered, askAcross, type AskedAcross, askNumbers, planOf, type Sources } from '../index.ts'
import { ownProcess } from '../../../own-process/index.ts'
import { type Matching, pairsOf } from '../pairs.ts'

const TODAY = '2027-03-01'
const FIXTURE = join(import.meta.dirname, '../../../../../agent-spec/fixtures/v1/client-by-name')
const HEAD = 'state: approved\nsource: { kind: person, ref: The head of the support }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n'
const MORE: Record<string, string> = {
  // what the callers want money back for. It knows a caller by the number of the support alone
  'ontology/objects/claim.yaml': `id: claim
title: Claims
table: support.claims
key: [claim_no]
fields:
  claim_no: { type: integer, agents_may: [show, join] }
  caller_id: { type: integer, agents_may: [join] }
  amount: { type: integer, agents_may: [show, add_up] }
questions: { connection: support, rows: [{ who: role:sales-head, all: true }] }
${HEAD}`,
  'ontology/links/claim-caller.yaml': `id: claim-caller\ntitle: who claims\nfrom: { object: claim, fields: [caller_id] }\nto: { object: caller, fields: [id] }\nmany: from\n${HEAD}`,
  'ontology/numbers/claimed.yaml': `id: claimed\ntitle: Claimed\nobject: claim\nformula: sum(amount)\nunit: "EUR"\n${HEAD}`,
  'ontology/numbers/accounts.yaml': `id: accounts\ntitle: Accounts\nobject: account\nformula: count()\nunit: accounts\n${HEAD}`,
  'ontology/numbers/who-calls.yaml': `id: who-calls\ntitle: Who calls\nobject: caller\nformula: count()\nunit: callers\n${HEAD}`,
  'ontology/numbers/claimed-per-account.yaml': `id: claimed-per-account\ntitle: Claimed per account\nthing: customer\nformula: claimed / accounts\nunit: "EUR"\n${HEAD}`,
}
function packageWith(change: (files: Map<string, string>) => void = () => {}): PackageModel {
  const files = new Map(readdirSync(FIXTURE, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => { const path = join(one.parentPath, one.name); return [path.slice(FIXTURE.length + 1).replaceAll('\\', '/'), readFileSync(path, 'utf8')] }))
  for (const [path, text] of Object.entries(MORE)) files.set(path, text)
  change(files)
  const read = readPackage(new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

const TOWNS = ['Bergen', 'Ulm', 'Hull', 'Porto', 'Lyon', 'Graz']
const NAMES = ['Lamp House', 'Nordic Light', 'Bright Side', 'Candle and Son', 'Morning Glow', 'Silver Shade', 'The Old Lantern', 'Evening Star', 'Harbour Lamps', 'Golden Hour', 'Cellar Door', 'Window Seat']
type Row = Readonly<Record<string, string | number | null>>
type Rows = Record<string, Row[]>
/** Each account has one caller, whose name is written in another way. The last two callers are nobody's. */
const ROWS: Rows = {
  account: NAMES.map((name, at) => ({ account_no: `C-${4711 + at}`, company: `${name} Ltd`, town: TOWNS[at % 6]!, updated_on: '2027-01-05' })),
  caller: [...NAMES.map((name, at) => ({ id: at + 1, name: `${name.toUpperCase()} LIMITED`, town: TOWNS[at % 6]! })), { id: 13, name: 'Somebody Else', town: 'Kiel' }, { id: 14, name: 'Nobody Known', town: 'Bonn' }].map((one) => ({ ...one, changed_on: '2027-01-06' })),
  claim: [[1, 1, 100], [2, 1, 50], [3, 2, 30], [4, 3, 20], [5, 4, 10], [6, 5, 5], [7, 13, 7]].map(([claim_no, caller_id, amount]) => ({ claim_no: claim_no!, caller_id: caller_id!, amount: amount! })),
}
const TAKES: PartsTaken = { mostKeys: 1_000, readsWhole: false, anyCapitals: false, canChoose: true, rows: new Map() }

interface World {
  pkg?: PackageModel
  rows?: Rows
  roles?: string[]
  seesAll?: (connection: string) => boolean
  /** Instead of the rows of one part. */
  says?: (connection: string, part: string, until: AbortSignal) => Promise<ToolOutcome> | null
  takes?: (connection: string, tables: readonly string[]) => Awaited<ReturnType<Sources['about']>>
  matching?: Matching
  signal?: AbortSignal
}
async function ask(query: string, { pkg = packageWith(), rows = ROWS, roles = ['sales-head'], seesAll = () => true, says = () => null, takes, matching = {}, signal = new AbortController().signal }: World = {}) {
  const connections = ['crm', 'support']
  const askable = askableOf(pkg, Object.keys(pkg.objects), TODAY, roles, { things: Object.keys(pkg.things), connections })
  const found = checkQuestion(query, askable, { today: () => TODAY, limit: 100 })
  if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
  const { question } = found
  const all: AskedAcross = { question, tables: askable.tables, matches: pkg.matches, asker: { id: 'mia', email: 'mia@acme.test' }, limit: 100, others: () => ({}), seesAll, outputSchema: null }
  const heard: Array<{ connection: string; part: string; tables: string[] }> = []
  let open = 0
  const sources: Sources = {
    about: async (connection, tables) => takes?.(connection, tables.map(({ id }) => id)) ?? { ...TAKES, rows: new Map(tables.map(({ id }) => [id, rows[id]!.length])) },
    async ask(connection, part, operation, into, until) {
      heard.push({ connection, part, tables: operation.tables.map(({ id }) => id) })
      open++
      try {
        const said = says(connection, part, until)
        if (said) return await said
        const lines = answerOf(operation.asks, (id): AnswerTable => ({ fields: pkg.objects[id]!.fields, rows: rows[id]!, zone: 'UTC', seen: operation.tables.find((one) => one.id === id)!.seen.where }), { today: TODAY, person: operation.asker }, operation.part?.among ?? null)
        until.throwIfAborted()
        await into.take(lines)
        return { kind: 'done', at: `${TODAY}T09:00:00Z`, version: null, more: false, output: null, notes: [], used: { statedBytes: null, readBytes: 1, ms: 1 } }
      } finally {
        open--
      }
    },
  }
  // what another test has compared is no matter here
  const options = { signal, matching: { made: new MadePairs(), ...matching } }
  let answered: Answered
  if (isAcross(question)) answered = await askNumbers({ ...all, question, overThings: askable.overThings! }, sources, options)
  else {
    const planned = planOf(all)
    if (!planned.ok) throw new Error(planned.message)
    answered = await askAcross(all, planned.plan, sources, options)
  }
  const { outcome, told, failed } = answered
  const lines = outcome.kind === 'done' ? (outcome.output as { rows: Array<Array<string | null>> }).rows : null
  return { outcome, told, failed, lines, notes: outcome.kind === 'done' ? outcome.notes.join('\n') : '', heard, open: () => open, lists: heard.filter(({ part }) => part.startsWith('m')) }
}
const BY_TOWN = 'select c.town, sum(k.amount) as claimed from claim k join customer c on k.caller_id = c.id group by c.town order by c.town'
const TOWNS_OF_CLAIMS = [['Bergen', '150'], ['Hull', '20'], ['Lyon', '5'], ['Porto', '10'], ['Ulm', '30']]
/** Also those without a customer, so there is an answer without the pairs too. */
const EACH_CLAIM = 'select k.claim_no, c.town from claim k left join customer c on k.caller_id = c.id order by k.claim_no'
const TOWN_OF_EACH = [['1', 'Bergen'], ['2', 'Bergen'], ['3', 'Ulm'], ['4', 'Hull'], ['5', 'Porto'], ['6', 'Lyon'], ['7', null]]
const WITHOUT = TOWN_OF_EACH.map(([no]) => [no, null])
/** Compares nothing: whoever comes here is a mistake. */
const nobody: ClosedProcess = { run: async () => { throw new Error('Nothing was to be compared.') } }
const ACCOUNT = 'ontology/objects/account.yaml'
function changed(path: string, from: string, to: string, files: Map<string, string>): void {
  const text = files.get(path)!
  if (!text.includes(from)) throw new Error(`${path} has no "${from}".`)
  files.set(path, text.replaceAll(from, to))
}

describe('a question that needs the pairs of a match', () => {
  test('counts the claims of a caller for the account that the match finds by name and town, and says so', async () => {
    const { lines, notes, told, lists, failed } = await ask(BY_TOWN)
    expect(lines).toEqual(TOWNS_OF_CLAIMS)
    expect(notes).toContain('the match "Callers and accounts" says which one of the other source it is')
    expect([failed, told.code, told.matches]).toEqual([null, null, ['callers-and-accounts']])
    // each list is asked once, over the way of every other part, and the record has a line for it with its rows and without one of them
    expect(lists.map(({ connection, tables }) => [connection, ...tables])).toEqual([['support', 'caller'], ['crm', 'account']])
    expect(told.parts.filter(({ id }) => id.startsWith('m')).map(({ tables, rows, times, keys }) => [tables, rows, times, keys])).toEqual([[['caller'], 14, 1, null], [['account'], 12, 1, null]])
    expect(new Set(told.parts.map(({ id }) => id)).size).toBe(told.parts.length)
    expect(JSON.stringify([told, notes])).not.toMatch(/Lamp House|LAMP HOUSE|C-47/)
  }, 60_000)

  test('and a number of the map that goes over the match reads the two lists once, however many sums it has', async () => {
    const { lines, lists, told } = await ask('select c.town, claimed_per_account, who_calls from customer c group by c.town order by c.town')
    // two accounts are in each town, and both of them call. What nobody's caller wants stands in a line without a town, and has no account to be shared by
    expect(lines).toEqual([['Bergen', '75', '2'], ['Graz', '0', '2'], ['Hull', '10', '2'], ['Lyon', '2.5', '2'], ['Porto', '5', '2'], ['Ulm', '15', '2'], [null, null, '2']])
    expect(lists.length).toBe(2)
    expect(told.matches).toEqual(['callers-and-accounts'])
  }, 60_000)

  test('one that needs no pair reads no list, and no match stands beside its answer', async () => {
    const { lines, lists, told } = await ask('select c.town, count(*) as n from customer c group by c.town order by c.town', { matching: { own: nobody } })
    expect(lines![0]).toEqual(['Bergen', '2'])
    expect([lists, told.matches]).toEqual([[], []])
  })
})

describe('there are no pairs, the answer comes without them, and it says so', () => {
  const ALL = '{ who: role:sales-head, all: true }'
  const some = packageWith((files) => {
    changed(ACCOUNT, ALL, `${ALL}\n    - { who: role:of-ulm, where: 'town == "Ulm"' }`, files)
    changed('ontology/objects/caller.yaml', ALL, `${ALL}\n    - { who: role:of-ulm, all: true }`, files)
    changed('ontology/objects/claim.yaml', ALL, `${ALL}, { who: role:of-ulm, all: true }`, files)
  })
  const closed = packageWith((files) => changed(ACCOUNT, 'title: Town, agents_may: [show, group, join]', 'title: Town, agents_may: [show, group]', files))

  test.each([
    ['whoever asks sees only some of the accounts', { pkg: some, roles: ['of-ulm'] }, 'may not see all records'],
    ['each person has their own rows in one of the sources', { seesAll: (connection: string) => connection !== 'crm' }, 'may not see all records'],
    ['nobody may join by a field that is compared', { pkg: closed }, 'the field "town" of "Accounts of the CRM"'],
    ['a list has more records than are read for a question', { takes: (_: string, tables: readonly string[]) => ({ ...TAKES, rows: new Map(tables.map((id) => [id, id === 'caller' ? MATCH_LIMITS.rowsAnew + 1 : 5])) }) }, '"Callers of the support" has 50,001 records'],
  ] as const)('%s: and no list was read', async (_, world, why) => {
    const { lines, notes, lists, told } = await ask(EACH_CLAIM, { ...world, matching: { own: nobody } } as World)
    expect(lines).toEqual(WITHOUT)
    expect(notes).toContain('The match "Callers and accounts" finds records that have no number in common with the others, and it gives no pairs now.')
    expect(notes).toContain(why)
    expect([lists, told.matches]).toEqual([[], ['callers-and-accounts']])
  }, 30_000)

  test('two fields together name a record of one of them: no thing of a map has such a part, and here it is looked at once more', async () => {
    const { objects, things, matches } = packageWith()
    const { tables } = askableOf({ ...packageWith(), objects, things }, Object.keys(objects), TODAY, ['sales-head'], { things: [], connections: ['crm', 'support'] })
    const table = (id: string) => { const one = tables.find((known) => known.id === id)!; return id === 'account' ? { ...one, key: ['account_no', 'town'] } : one }
    const never = async (): Promise<never> => { throw new Error('No list was to be read.') }
    expect(await pairsOf(matches['callers-and-accounts']!, { table, seesAll: () => true, rowsOf: never, read: () => { throw new Error('No list was to be read.') }, whyNever: () => null }, new AbortController().signal)).toEqual({ why: '"Accounts of the CRM" has no single field that names a record.' })
  })

  test('with a right to all of it the same question has its pairs', async () => {
    expect((await ask(EACH_CLAIM, { pkg: some })).lines).toEqual(TOWN_OF_EACH)
  }, 60_000)

  test('and where too many of them have no partner without the pairs, there is no number, and the match is named', async () => {
    const { outcome } = await ask(BY_TOWN, { pkg: closed, matching: { own: nobody } })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'no_partner' })
    expect((outcome as { message: string }).message).toEndWith('The match "Callers and accounts" gives no pairs now, and that can be the reason. Nothing may be joined by the field "town" of "Accounts of the CRM", so nobody can compare it.')
  }, 30_000)

  test.each([['too_many_rows', 'it is more than its source or its connection gives for one question'], ['no_right', 'its source refused it']])('a source that refuses the list (%s) is named in words of ours', async (code, why) => {
    const { lines, notes, open } = await ask(EACH_CLAIM, { says: (_, part) => (part === 'm3' || part === 'm2' ? Promise.resolve({ kind: 'refused', code, message: 'Lamp House Ltd is a secret.' }) : null), matching: { own: nobody } })
    expect(lines).toEqual(WITHOUT)
    expect(notes).toContain(`"Callers of the support" could not be read as a whole, because ${why}.`)
    expect(notes).not.toContain('secret')
    expect(open()).toBe(0)
  }, 30_000)

  test('a source that does not say how large a list is gives no more of it than a question may read', async () => {
    const many = { ...ROWS, caller: Array.from({ length: MATCH_LIMITS.rowsAnew + 1 }, (_, at): Row => ({ id: at + 1, name: `Caller ${at}`, town: 'Ulm', changed_on: '2027-01-06' })) }
    const { lines, notes } = await ask(EACH_CLAIM, { rows: many, takes: (_, tables) => ({ ...TAKES, rows: new Map(tables.map((id) => [id, null])) }), matching: { own: nobody } })
    expect(lines).toEqual(WITHOUT)
    expect(notes).toContain('"Callers of the support" has too many records')
  }, 60_000)

  test('comparing them took too long', async () => {
    const { lines, notes } = await ask(EACH_CLAIM, { matching: { own: { run: async () => ({ ok: false, why: 'too_much' }) } } })
    expect(lines).toEqual(WITHOUT)
    expect(notes).toContain('Comparing the two lists took too long and was stopped.')
  }, 30_000)
})

describe('only at this moment there are none, and so there is no answer: a moment later it would be another number', () => {
  test('a source breaks while its list is read: it is named, and the other list is not read to its end', async () => {
    let wasStopped = false
    const { outcome, failed, told, open } = await ask(EACH_CLAIM, {
      says: (connection, part, until) => {
        if (!part.startsWith('m')) return null
        return connection === 'support' ? Promise.resolve({ kind: 'not_known', code: 'not_reachable', message: 'The line broke.' }) : new Promise((done) => until.addEventListener('abort', () => { wasStopped = true; done({ kind: 'not_known', code: 'canceled', message: 'Stopped.' }) }, { once: true }))
      },
      matching: { own: nobody },
    })
    expect([outcome.kind, (outcome as { code: string }).code, failed, told.code, told.rows]).toEqual(['not_known', 'not_reachable', 'support', 'not_reachable', null])
    expect((outcome as { message: string }).message).toContain('"Callers of the support" in the connection "support": The line broke.')
    expect([wasStopped, open()]).toEqual([true, 0])
  }, 30_000)

  test.each<[string, Matching, string, number]>([
    ['the machine has no room for them', { room: async () => memoryFor(26) - 1, own: nobody }, 'no memory left', 0],
    ['the closed process had none', { own: { run: async () => ({ ok: false, why: 'no_room' }) } }, 'no memory left', 2],
    ['the closed process ended by itself', { own: { run: async () => ({ ok: false, why: 'broken' }) } }, 'could not be compared', 2],
  ])('%s', async (_, matching, why, read) => {
    const { outcome, lists, failed } = await ask(EACH_CLAIM, { matching })
    expect([outcome.kind, (outcome as { code: string }).code, failed]).toEqual(['not_known', 'no_room', null])
    expect((outcome as { message: string }).message).toContain(why)
    expect(lists.length).toBe(read)
  }, 30_000)

  test('a part of the answer is refused while the lists are read: nobody reads them to their end', async () => {
    // which accounts got a new number is asked at the same time as the two lists
    const pkg = packageWith((files) => {
      changed(ACCOUNT, 'fields:\n', 'fields:\n  new_no: { type: string, agents_may: [join] }\n', files)
      changed('ontology/things/customer.yaml', 'key: account_no,', 'key: account_no, moved_to: new_no,', files)
    })
    const stopped: string[] = []
    const { outcome, lists, open } = await ask(EACH_CLAIM, {
      pkg,
      says: (_, part, until) => (part.startsWith('m')
        ? new Promise((done) => until.addEventListener('abort', () => { stopped.push(part); done({ kind: 'not_known', code: 'canceled', message: 'Stopped.' }) }, { once: true }))
        : Bun.sleep(50).then(() => ({ kind: 'refused', code: 'no_right', message: 'Not for you.' }))),
      matching: { own: nobody },
    })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'no_right' })
    await Bun.sleep(1)
    expect([lists.length, stopped.length, open()]).toEqual([2, 2, 0])
  }, 5_000)

  test('whoever asked stops it while the lists are read', async () => {
    const stop = new AbortController()
    const { outcome, open, lists } = await ask(EACH_CLAIM, {
      signal: stop.signal, matching: { own: nobody },
      says: (connection, part, until) => (part.startsWith('m') ? new Promise((done) => {
        until.addEventListener('abort', () => done({ kind: 'not_known', code: 'canceled', message: 'Stopped.' }), { once: true })
        if (connection === 'crm') setTimeout(() => stop.abort(), 20)
      }) : null),
    })
    expect(outcome).toMatchObject({ kind: 'not_known', code: 'canceled' })
    expect([lists.length, open()]).toEqual([2, 0])
  }, 5_000)

  test('whoever asked stops it while the lists are compared', async () => {
    const stop = new AbortController()
    const { outcome } = await ask(EACH_CLAIM, {
      signal: stop.signal, matching: { own: { run: (_, options) => new Promise((_done, no) => { options!.signal!.addEventListener('abort', () => no(options!.signal!.reason), { once: true }); stop.abort() }) } },
    })
    expect(outcome).toMatchObject({ kind: 'not_known', code: 'canceled' })
  }, 30_000)
})

describe('two lists that are not as they should be', () => {
  const CALLER = 'ontology/objects/caller.yaml'
  test('one of them, or both, have no record: nobody has a pair, and nothing is wrong', async () => {
    for (const rows of [{ ...ROWS, account: [] }, { ...ROWS, account: [], caller: [] }]) {
      const { lines, notes, outcome } = await ask(EACH_CLAIM, { rows })
      expect([outcome.kind, lines]).toEqual(['done', WITHOUT])
      expect(notes).not.toContain('gives no pairs now')
    }
  }, 60_000)
  test('two records of one list have the same key: nobody knows which of them it is, so neither has a pair, and the others keep theirs', async () => {
    for (const twice of ['caller', 'account'] as const) {
      const { lines } = await ask(EACH_CLAIM, { rows: { ...ROWS, [twice]: [...ROWS[twice]!, ROWS[twice]![0]!] } })
      expect([twice, lines]).toEqual([twice, TOWN_OF_EACH.map(([no, town]) => [no, town === 'Bergen' ? null : town])])
    }
  }, 60_000)
  test('a field that the agent may join by and not read is compared, and one that it may never use is not', async () => {
    const rights = (may: string) => packageWith((files) => changed(CALLER, 'title: Name, agents_may: [show, join]', `title: Name, agents_may: ${may}`, files))
    const { lines, notes, told } = await ask(EACH_CLAIM, { pkg: rights('[join]') })
    expect(lines).toEqual(TOWN_OF_EACH)
    expect(JSON.stringify([told, notes])).not.toMatch(/Lamp House|LAMP HOUSE/)
    const never = await ask(EACH_CLAIM, { pkg: rights('never'), matching: { own: nobody } })
    expect([never.lines, never.lists]).toEqual([WITHOUT, []])
  }, 60_000)
})

describe('of what was compared', () => {
  /** As if the closed process had said this. */
  const says = (...pairs: Array<[left: string, right: string, sure: number, result: 'same' | 'look']>): Matching => ({
    own: nobody, made: { compare: async () => ({ ok: true, pairs: pairs.map(([left, right, sure, result]) => ({ left, right, sure, result }) as MatchedPair), numbers: {}, learned: {}, answered: [] }) } as unknown as MadePairs,
  })
  test('a pair that somebody should look at counts for nobody', async () => {
    const { lines } = await ask(EACH_CLAIM, { matching: says(['1', 'C-4712', 0.99, 'look'], ['2', 'C-4712', 0.95, 'same']) })
    expect(lines).toEqual(TOWN_OF_EACH.map(([no]) => [no, no === '3' ? 'Ulm' : null]))
  }, 30_000)
  test('a record with two partners counts for the surer one, in whatever order they come', async () => {
    const two = [['1', 'C-4712', 0.91, 'same'], ['1', 'C-4713', 0.97, 'same']] as const
    for (const pairs of [two, two.toReversed()]) expect((await ask(EACH_CLAIM, { matching: says(...pairs.map((one): [string, string, number, 'same'] => [...one])) })).lines!.slice(0, 2)).toEqual([['1', 'Hull'], ['2', 'Hull']])
  }, 30_000)
})

describe('whoever reads the very same lists as somebody before them', () => {
  /** Compares as always, and counts how often. */
  const counted = () => {
    const [own, made] = [ownProcess(MATCH_PROCESS), new MadePairs()]
    const world = { times: 0, matching: { made, own: { run: (bytes, options) => { world.times++; return own.run(bytes, options) } } as ClosedProcess } }
    return world
  }

  test('does not wait until they are compared once more, at the same time and a moment later', async () => {
    const world = counted()
    const all = await Promise.all(Array.from({ length: 6 }, () => ask(EACH_CLAIM, world)))
    expect(all.map(({ lines }) => lines)).toEqual(Array(6).fill(TOWN_OF_EACH))
    const later = await ask(BY_TOWN, world)
    expect([later.lines, world.times]).toEqual([TOWNS_OF_CLAIMS, 1])
    // each of them has read both lists, with the own rights, and the record says so
    expect([...all, later].map(({ lists }) => lists.length)).toEqual(Array(7).fill(2))
  }, 60_000)

  test('has them compared again when one letter in a list is another one, and the answer is that of the new lists', async () => {
    const world = counted()
    expect((await ask(EACH_CLAIM, world)).lines).toEqual(TOWN_OF_EACH)
    // the third caller is another company now
    const rows = { ...ROWS, caller: ROWS['caller']!.map((one) => (one['id'] === 3 ? { ...one, name: 'Quite Another One' } : one)) }
    expect((await ask(EACH_CLAIM, { ...world, rows })).lines).toEqual(TOWN_OF_EACH.map(([no, town]) => [no, no === '4' ? null : town]))
    expect(world.times).toBe(2)
  }, 60_000)

  test('gets none of their pairs without the right to both lists', async () => {
    const world = counted()
    expect((await ask(EACH_CLAIM, world)).lines).toEqual(TOWN_OF_EACH)
    const { lines, lists, notes } = await ask(EACH_CLAIM, { ...world, seesAll: (connection) => connection !== 'crm' })
    expect([lines, lists, world.times]).toEqual([WITHOUT, [], 1])
    expect(notes).toContain('may not see all records')
  }, 60_000)

  test('is asked to come again when the process of somebody else broke, and not told that there are none', async () => {
    const made = new MadePairs()
    const { outcome } = await ask(EACH_CLAIM, { matching: { made, own: { run: async () => ({ ok: false, why: 'broken' }) } } })
    expect(outcome.kind).toBe('not_known')
    expect((await ask(EACH_CLAIM, { matching: { made } })).lines).toEqual(TOWN_OF_EACH)
  }, 60_000)
})

test('nothing of the two lists is left in this program when it is over', async () => {
  const given: Uint8Array[] = []
  const names = (): boolean => given.some((bytes) => new TextDecoder().decode(bytes).includes('Lamp House'))
  let wasThere = false
  await ask(EACH_CLAIM, { matching: { own: { run: async (bytes) => { given.push(bytes); wasThere = names(); return { ok: false, why: 'too_much' } } } } })
  expect([given.length, wasThere, names(), given[0]!.every((byte) => byte === 0)]).toEqual([1, true, false, true])
}, 30_000)

test('nor when one of them breaks after the other one was read', async () => {
  const pieces: Uint8Array[] = []
  const add = RowsForMatch.prototype.add
  const heard = spyOn(RowsForMatch.prototype, 'add').mockImplementation(function (this: RowsForMatch, rows) { add.call(this, rows); pieces.push(...this.pieces) })
  try {
    const { outcome } = await ask(EACH_CLAIM, {
      says: (connection, part) => (connection === 'crm' && part.startsWith('m') ? Bun.sleep(50).then(() => ({ kind: 'not_known', code: 'not_reachable', message: 'The line broke.' })) : null), matching: { own: nobody },
    })
    expect(outcome.kind).toBe('not_known')
    expect([pieces.length > 0, pieces.every((bytes) => bytes.length > 0 && bytes.every((byte) => byte === 0))]).toEqual([true, true])
  } finally {
    heard.mockRestore()
  }
}, 30_000)
