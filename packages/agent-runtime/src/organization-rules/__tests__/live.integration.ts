/** The rules of the whole organisation in a Runtime with several copies of its program (SAF-1, #2033). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { OrganizationRules as Rules, RulesVersion } from '@nexgile/agent-spec/content-rules'
import type { Signer, TrustedKey } from '@nexgile/agent-spec/release'
import { type ContentPolicy, parseContentPolicy } from '../../content-checks/index.ts'
import { keysInUse, type NotOpened, renewOnce } from '../../keys/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { listAreaEvents, listTroubles, putPerson } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { OrganizationRules, type OrganizationRulesOptions, type RulesActor } from '../index.ts'
import { HIDES_BIRTH_DATES as HIDES, newRulesKey, rulesFile } from '../testing/index.ts'

let t: TestStore
let sql: SQL
let signer: Signer
let trusted: TrustedKey
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 1 })
  await t.store.asAdministrator((tx) => putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: null, name: 'Ada', at: new Date() }))
  ;({ signer, trusted } = await newRulesKey('Acme'))
})
beforeEach(async () => {
  await sql`truncate organization_rules`
  await sql`update areas set organization_rules = 0`
  await sql`delete from troubles`
  await sql`delete from area_events where type like 'organization_rules.%'`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})

const fileOf = (number: number, rules?: Rules, { by = signer, ...more }: Partial<RulesVersion> & { by?: Signer } = {}) => rulesFile(by, number, rules, more)
const keysOf = (...names: string[]): RuntimeKeys => ({ current: names[0]!, keys: new Map(names.map((name, at) => [name, new Uint8Array(32).fill(name.length + at + 1)])) })
const STUDIO: RulesActor = { kind: 'studio' }
const ADA: RulesActor = { kind: 'person', id: 'ada' }

async function copy(more: Partial<OrganizationRulesOptions> = {}) {
  const warned: Array<Record<string, unknown>> = []
  const rules = new OrganizationRules({ store: t.store, clock: { now: () => new Date() }, keys: keysOf('one'), trusted: [trusted], servers: [{ id: 'house', kind: 'http' }], fileTakes: null, hasJudge: () => true, sortsTopics: () => true, holdsSentences: () => true, holdsTopics: () => true, log: { info: () => {}, warn: (event, details) => void warned.push({ event, ...details }) }, ...more })
  await rules.look()
  return { rules, warned }
}
const holds = ({ held }: OrganizationRules) => held && [held.version.number, held.content?.places.input.birth_date]
const events = async (area: string) => (await t.store.inArea(area, (tx) => listAreaEvents(tx, { limit: 200 }))).filter(({ type }) => type.startsWith('organization_rules.')).map(({ type, details, actor }) => [type, details, actor]).toReversed()
const troubles = async (area: string) => (await t.store.inArea(area, (tx) => listTroubles(tx, {}))).map(({ code, about, message }) => ({ code, about, message }))

describe('a version', () => {
  test('it holds here at once, in another copy with its next look, and after a new start', async () => {
    const [one, two] = [await copy(), await copy()]
    let heard = 0
    two.rules.onChange(() => heard++)
    expect(holds(one.rules)).toBeNull()
    expect(await one.rules.take(await fileOf(8), STUDIO)).toEqual({ kind: 'taken', number: 8 })
    expect(holds(one.rules)).toEqual([8, 'hide'])
    expect(holds(two.rules)).toBeNull()
    await two.rules.look()
    expect([holds(two.rules), heard]).toEqual([[8, 'hide'], 1])
    await two.rules.look()
    expect(heard).toBe(1)
    expect(holds((await copy()).rules)).toEqual([8, 'hide'])
  })

  test('it stands in the record of every area once, whichever copy writes it', async () => {
    const copies = await Promise.all([copy(), copy(), copy()])
    await copies[0]!.rules.take(await fileOf(3), ADA)
    await Promise.all(copies.map(({ rules }) => rules.look()))
    const version = expect.objectContaining({ number: 3, organization: 'org-acme', digest: expect.stringMatching(/^[0-9a-f]{64}$/), by: 'ada', reason: 'why 3' })
    for (const area of ['finance', 'sales']) expect(await events(area)).toEqual([['organization_rules.taken', version, { kind: 'person', id: 'ada' }]])
    await copies[1]!.rules.take(await fileOf(4), STUDIO)
    expect((await events('sales')).map(([type, details, actor]) => [type, (details as { number: number }).number, actor])).toEqual([['organization_rules.taken', 3, { kind: 'person', id: 'ada' }], ['organization_rules.taken', 4, { kind: 'system' }]])
  })

  test('with hundreds of areas, whoever brings it does not wait for one area after the other, and it stands once in each record', async () => {
    await sql`insert into areas (id, name, time_zone, created_at) select 'many-' || n, 'Many ' || n, 'Europe/Berlin', now() from generate_series(1, 300) n`
    try {
      const copies = await Promise.all([copy(), copy()])
      let [open, most] = [0, 0]
      const inArea = t.store.inArea.bind(t.store)
      const counted = Object.assign(Object.create(t.store) as typeof t.store, {
        inArea: async (...given: Parameters<typeof inArea>) => {
          most = Math.max(most, ++open)
          return inArea(...given).finally(() => open--)
        },
      })
      const { rules } = await copy({ store: counted })
      await Promise.all([rules.take(await fileOf(5), ADA), ...copies.map(({ rules: other }) => other.look())])
      await Promise.all(copies.map(({ rules: other }) => other.look()))
      // the others who ask the database meanwhile have connections left
      expect(most).toBe(4)
      const written = await sql`select area_id as area, count(*)::int as lines from area_events where type = 'organization_rules.taken' group by area_id`
      expect([written.length, written.every(({ lines }: { lines: number }) => lines === 1)]).toEqual([302, true])
    } finally {
      await sql`delete from area_events where area_id like 'many-%'`
      await sql`delete from areas where id like 'many-%'`
    }
  })

  test('a copy that was killed before it wrote the record: the next one writes it', async () => {
    const { rules } = await copy()
    await rules.take(await fileOf(3), STUDIO)
    await sql`update areas set organization_rules = 0 where id = 'sales'`
    await sql`delete from area_events where area_id = 'sales' and type like 'organization_rules.%'`
    expect(await events('sales')).toEqual([])
    await copy()
    expect(await events('sales')).toHaveLength(1)
    expect(await events('finance')).toHaveLength(1)
  })

  test('two within a minute: the newer one holds, whichever comes first', async () => {
    const [one, two] = [await copy(), await copy()]
    const [eight, nine] = [await fileOf(8), await fileOf(9, { content: { places: { input: { birth_date: 'refuse' } } } })]
    const answers = await Promise.all([one.rules.take(eight, STUDIO), two.rules.take(nine, STUDIO)])
    await Promise.all([one.rules.look(), two.rules.look()])
    expect([holds(one.rules), holds(two.rules)]).toEqual([[9, 'refuse'], [9, 'refuse']])
    expect(answers[1]).toEqual({ kind: 'taken', number: 9 })
    expect(await one.rules.take(eight, STUDIO)).toMatchObject({ kind: 'refused', reason: 'older_number' })
  })

  test('the same file ten times at once from three copies: one change', async () => {
    const copies = await Promise.all([copy(), copy(), copy()])
    const file = await fileOf(8)
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => copies[i % 3]!.rules.take(file, STUDIO)))
    expect(answers.filter(({ kind }) => kind === 'taken')).toHaveLength(1)
    expect(answers.filter(({ kind }) => kind === 'there_already')).toHaveLength(9)
    expect(await events('finance')).toHaveLength(1)
  })

  test('refused: another key, an older number, another organisation, damaged; and what held still holds', async () => {
    const { rules } = await copy()
    const other = await newRulesKey('Other')
    await rules.take(await fileOf(8), STUDIO)
    const reason = async (file: Uint8Array) => {
      const answer = await rules.take(file, ADA)
      return answer.kind === 'refused' ? answer.reason : answer.kind
    }
    expect(await reason(await fileOf(9, {}, { by: other.signer }))).toBe('unknown_key')
    expect(await reason(await fileOf(7, {}))).toBe('older_number')
    expect(await reason(await fileOf(8, {}))).toBe('older_number')
    expect(await reason(await fileOf(9, {}, { organization: { id: 'org-globex', name: 'Globex' } }))).toBe('other_organization')
    expect(await reason((await fileOf(9, {})).slice(0, -30))).toBe('not_rules')
    expect(await reason(await fileOf(8))).toBe('there_already')
    expect([holds(rules), (await events('finance')).length]).toEqual([[8, 'hide'], 1])
  })
})

describe('what was taken holds', () => {
  test('when its key is revoked, too old or taken out of the settings, and when the key of the Runtime is a new one', async () => {
    await (await copy()).rules.take(await fileOf(8), STUDIO)
    for (const now of [[{ ...trusted, state: 'revoked' as const }], [{ ...trusted, valid_until: '2020-01-01T00:00:00Z' }], []]) expect(holds((await copy({ trusted: now })).rules)).toEqual([8, 'hide'])
    expect(holds((await copy({ keys: keysOf('two', 'other', 'one') })).rules)).toBeNull()
    // the old key stands behind the new one, as after a change of keys
    const old = keysOf('one').keys.get('one')!
    expect(holds((await copy({ keys: { current: 'two', keys: new Map([['two', new Uint8Array(32).fill(9)], ['one', old]]) }, trusted: [] })).rules)).toEqual([8, 'hide'])
    // the key of the Runtime is gone: the signature still says whose words these are
    expect(holds((await copy({ keys: keysOf('two') })).rules)).toEqual([8, 'hide'])
    expect(holds((await copy({ keys: keysOf('two'), trusted: [] })).rules)).toBeNull()
  })

  test('nobody brings a rule in or takes one away through the database: a row that this Runtime has not sealed counts for nothing', async () => {
    const { rules } = await copy()
    await rules.take(await fileOf(8), STUDIO)
    const other = await newRulesKey('Other')
    const forged = await fileOf(9, {}, { by: other.signer })
    await sql`insert into organization_rules (change, kind, number, organization, digest, file, by_id, at, key_id, seal) values (2, 'version', 9, 'org-acme', ${'0'.repeat(64)}, ${forged}, 'studio', now(), 'one', ${Buffer.alloc(32)})`
    await sql`insert into organization_rules (change, kind, by_id, at, key_id, seal) values (3, 'end', 'server:me', now(), 'one', ${Buffer.alloc(32)})`
    await sql`insert into organization_rules (change, kind, takes, by_id, at, key_id, seal) values (4, 'choice', true, 'ada', now(), 'one', ${Buffer.alloc(32)})`
    const { rules: next, warned } = await copy()
    expect([holds(next), next.now.takes]).toEqual([[8, 'hide'], null])
    expect(warned.map(({ event, change }) => [event, change]).toSorted()).toEqual([['organization_rules_not_ours', 2], ['organization_rules_not_ours', 3], ['organization_rules_not_ours', 4]])
    // said once, not every two seconds
    await sql`update areas set organization_rules = 0`
    await next.look()
    expect(warned).toHaveLength(3)
    // and the next true version comes behind them
    expect(await next.take(await fileOf(9), STUDIO)).toEqual({ kind: 'taken', number: 9 })
  })

  test('while the database is away', async () => {
    let isAway = false
    const store = { ...t.store, inArea: t.store.inArea.bind(t.store), asAdministrator: ((...args: Parameters<typeof t.store.asAdministrator>) => (isAway ? Promise.reject(new Error('away')) : t.store.asAdministrator(...args))) as typeof t.store.asAdministrator }
    const { rules } = await copy({ store })
    await rules.take(await fileOf(8), STUDIO)
    isAway = true
    await expect(rules.look()).rejects.toThrow('away')
    expect(holds(rules)).toEqual([8, 'hide'])
    isAway = false
    await rules.look()
    expect(holds(rules)).toEqual([8, 'hide'])
  })
})

test('what was decided still holds after "keys renew", when the key that sealed it is gone', async () => {
  const one = keysOf('one').keys.get('one')!
  const two = new Uint8Array(32).fill(9)
  const [BOTH, NEW]: RuntimeKeys[] = [{ current: 'two', keys: new Map([['two', two], ['one', one]]) }, { current: 'two', keys: new Map([['two', two]]) }]
  const { rules } = await copy()
  await rules.choose(false, ADA, 'the rules come by file')
  // more than one page of the renewal
  const last = 43
  for (let number = 1; number <= last; number++) await rules.take(await fileOf(number), ADA)
  await rules.end({ kind: 'server', name: 'root' }, 'the company was sold')
  const change = last + 2
  const statesOf = async ({ rules: { held, now } }: Awaited<ReturnType<typeof copy>>) => [held?.version.number ?? null, now.takes, now.choice?.reason]
  expect(await statesOf(await copy())).toEqual([null, false, 'the rules come by file'])

  // somebody wrote this into the database: it gets no seal of ours now
  await sql`insert into organization_rules (change, kind, takes, by_id, at, key_id, seal) values (${change + 1}, 'choice', true, 'ada', now(), 'one', ${Buffer.alloc(32)})`
  const needsOf = async () => Object.fromEntries((await keysInUse({ store: t.store, keys: BOTH! })).map(({ name, needs }) => [name, needs]))
  expect(await needsOf()).toEqual({ two: {}, one: { organization_rules: change + 1 } })
  // whoever takes the old key away too early: nobody believes the end, and the signature of the last version is still right
  expect(await statesOf(await copy({ keys: NEW! }))).toEqual([last, null, undefined])
  const notOpened: NotOpened[] = []
  const renew = () => renewOnce({ store: t.store, keys: BOTH!, renewSession: () => null }, { notOpened: (row) => void notOpened.push(row) })
  // two of the command at once share the work
  const done = await Promise.all([renew(), renew()])
  expect(done[0] + done[1]).toBe(change)
  expect(new Set(notOpened.map(({ use, id }) => `${use} ${id}`))).toEqual(new Set([`organization_rules change ${change + 1}`]))
  expect(await needsOf()).toEqual({ two: { organization_rules: change }, one: { organization_rules: 1 } })

  const after = await copy({ keys: NEW! })
  expect(await statesOf(after)).toEqual([null, false, 'the rules come by file'])
  expect(after.warned.map(({ change: which }) => which)).toEqual([change + 1])
  // and nothing of a change itself can be another one
  const may = (await sql`select attname as name from pg_attribute where attrelid = 'organization_rules'::regclass and attnum > 0 and has_column_privilege('nexgile_agents', attrelid, attnum, 'update') order by 1`) as Array<{ name: string }>
  expect(may.map(({ name }) => name)).toEqual(['key_id', 'seal'])
})

describe('the administrator', () => {
  test('decides whether versions come in by themselves, and the settings file wins', async () => {
    const { rules } = await copy()
    expect(rules.now).toMatchObject({ takes: null, isLocked: false, choice: null })
    expect(await rules.choose(true, ADA, 'we use Studio')).toBe(true)
    expect(rules.now).toMatchObject({ takes: true, isLocked: false, choice: { by: 'ada', reason: 'we use Studio' } })
    expect((await copy({ fileTakes: false })).rules.now).toMatchObject({ takes: false, isLocked: true })
    expect(await (await copy({ fileTakes: true })).rules.choose(false, ADA, 'no')).toBe(false)
    await rules.choose(false, ADA, 'not any more')
    expect(rules.now.takes).toBe(false)
    expect((await events('finance')).map(([type, details]) => [type, details])).toEqual([['organization_rules.choice', { takes: true, by: 'ada', reason: 'we use Studio' }], ['organization_rules.choice', { takes: false, by: 'ada', reason: 'not any more' }]])
  })

  test('at the server, ends it: then the rules of another organisation can come, and any number', async () => {
    const { rules } = await copy()
    expect(await rules.end({ kind: 'server', name: 'root' }, 'nothing there')).toBe(false)
    await rules.choose(true, ADA, 'we use Studio')
    await rules.take(await fileOf(8), STUDIO)
    expect(await rules.end({ kind: 'server', name: 'root' }, 'the company was sold')).toBe(true)
    expect([holds(rules), rules.now.takes]).toEqual([null, true])
    expect((await events('sales')).at(-1)).toEqual(['organization_rules.ended', { by: 'server:root', reason: 'the company was sold' }, { kind: 'system' }])
    expect(await rules.take(await fileOf(1, HIDES, { organization: { id: 'org-globex', name: 'Globex' } }), ADA)).toEqual({ kind: 'taken', number: 1 })
    expect(holds(rules)).toEqual([1, 'hide'])
  })
})

test('for a text the two are joined in far less than a millisecond, also the longest rules with the longest ones of an area', async () => {
  const own = (of: string) => Array.from({ length: 50 }, (_, i) => ({ name: `${of} ${i}`, words: Array.from({ length: 100 }, (_, k) => `${of}-${i}-${k}`), then: 'hide' as const }))
  const readable = Array.from({ length: 1_000 }, (_, i) => `Person No. ${i}`)
  const content = { places: { input: { name: 'hide' as const } }, own: own('ours'), readable }
  const { rules } = await copy()
  expect(await rules.take(await fileOf(8, { content }), ADA)).toMatchObject({ kind: 'taken' })
  const area = parseContentPolicy({ ...content, own: own('theirs') })
  const first = rules.above('content', area) as ContentPolicy
  expect(first.own).toHaveLength(100)
  const took = Array.from({ length: 1_000 }, () => {
    const begin = performance.now()
    expect(rules.above('content', area)).toBe(first)
    return performance.now() - begin
  }).toSorted((a, b) => a - b)
  console.log(`the rules for a text: ${took[500]!.toFixed(4)} ms, 95 of 100 under ${took[950]!.toFixed(4)} ms`)
  expect(took[950]!).toBeLessThan(1)
})

test('the operators of an area hear what does not hold there, and nothing any more when it does', async () => {
  const more: Rules = { checks: { 'azure-content-safety': { places: ['to_system'] }, house: {} }, content: { topics: [{ name: 'Law', about: 'What somebody should do in a lawsuit.' }], sources: {}, whatWasDone: {}, everyQuestion: {}, messagesToOne: {}, belowEmails: { text: 'Example GmbH, Musterstadt' } } }
  const { rules } = await copy({ hasJudge: (area) => area === 'finance', holdsSentences: (area) => area === 'finance', holdsTopics: (area) => area === 'finance' })
  await rules.take(await fileOf(8, more), STUDIO)
  await Promise.all([rules.tell('finance'), rules.tell('sales')])
  const cloud = { code: 'rules.not_held', about: { rule: 'checks.azure-content-safety' }, message: expect.stringContaining('version 8') }
  expect(await troubles('finance')).toEqual([cloud])
  expect((await troubles('sales')).map(({ about }) => about)).toEqual(expect.arrayContaining([{ rule: 'checks.azure-content-safety' }, { rule: 'content.topics' }, { rule: 'content.sources' }, { rule: 'content.whatWasDone' }, { rule: 'content.everyQuestion' }, { rule: 'content.messagesToOne' }, { rule: 'content.belowEmails' }]))
  for (const what of ['content.sources', 'content.whatWasDone', 'content.everyQuestion', 'content.messagesToOne', 'content.belowEmails']) expect(rules.notHeldIn('sales')).toContainEqual({ what, why: 'no_part', area: 'sales' })
  expect(rules.notHeldIn('finance')).toEqual([{ what: 'checks.azure-content-safety', why: 'no_server' }])
  await rules.take(await fileOf(9), STUDIO)
  await rules.tell('sales')
  expect(await troubles('sales')).toEqual([])
})

test('the topics that agents may speak about need a part and one of two models, and the look for sense the part', async () => {
  const fits: Rules = { content: { onlyTopics: { topics: [{ name: 'Parcels', about: 'Where a parcel is.' }] }, sense: {} } }
  const { rules } = await copy({ sortsTopics: (area) => area === 'finance', holdsTopics: (area) => area !== 'sales' })
  await rules.take(await fileOf(8, fits), STUDIO)
  expect(rules.notHeldIn('finance')).toEqual([])
  expect(rules.notHeldIn('sales')).toEqual([{ what: 'content.onlyTopics', why: 'no_part', area: 'sales' }, { what: 'content.sense', why: 'no_part', area: 'sales' }])
  expect(rules.notHeldIn('support')).toEqual([{ what: 'content.onlyTopics', why: 'no_judge', area: 'support' }])
  await rules.tell('sales')
  expect((await troubles('sales')).map(({ about, message }) => [about, message])).toEqual(expect.arrayContaining([[{ rule: 'content.sense' }, expect.stringContaining('The part "organization_rules" is off in this area.')]]))
})
