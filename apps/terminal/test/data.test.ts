/** `nexgile data` (src/data): what becomes of a question, and what the program ends with. The way to the platform is the real one, with a token; the platform is made up. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { MapAnswer } from '@nexgile/platform-client'
import { UsageError } from '../src/args'
import { dataHelp, parseDataArgs } from '../src/data/args'
import { openMap } from '../src/data/client'
import { answer } from '../src/data/data'
import { DATA_EXIT, endOf, type NoAnswer } from '../src/data/no-answer'
import type { Shown } from '../src/data/show'
import { startMadeUpCloud, type MadeUpCloud } from './support/cloud'
import { ACME, GLOBEX } from './support/cloud-threads'
import { ASKED_AT, MadeUpMap, madeUpAnswer, madeUpCard, madeUpNumber, PLACE, PLACE_2, refusedBy } from './support/company-map'

const TOKEN = 'ngp_made-up-token'
const NOW = new Date(2027, 0, 1, 12)
let cloud: MadeUpCloud
let map: MadeUpMap
beforeEach(() => { cloud = startMadeUpCloud(); map = cloud.map = new MadeUpMap() })
afterEach(async () => { await cloud.close() })

interface Person { choose?: number | null; confirm?: boolean; seen?: string[] }
const ask = (question: string, { org, person }: { org?: string; person?: Person } = {}): Promise<Shown> => {
  const seen = person?.seen ?? []
  return answer(openMap({} as never, { NEXGILE_TOKEN: TOKEN, NEXGILE_API: cloud.url }, { waits: [1, 1], looks: [1] }), question, {
    org, waiting: { on: () => {} }, say: () => {},
    asking: person ? { choose: async (title, options) => { seen.push([title, ...options].join(' | ')); return person.choose ?? null }, confirm: async (words) => { seen.push(words); return person.confirm ?? false } } : null,
  }, NOW)
}
const asNo = async (going: Promise<unknown>): Promise<NoAnswer> => going.then(() => { throw new Error('It was answered') }, (error: unknown) => { const end = endOf(error); if (!end) throw error; return end })
/** `3 missing`, and its sentence */
const ends = async (going: Promise<unknown>): Promise<[string, string]> => { const { end, why, message } = await asNo(going); return [`${DATA_EXIT[end]} ${why}`, message] }
const instead = (more: Partial<MapAnswer>) => { map.answers = () => [{ step: { do: 'read', source: 'ERP' } }, { answer: madeUpAnswer({ card: null, ...more }) }] }

describe('what is written after nexgile data', () => {
  const wrong = (...argv: string[]) => { try { parseDataArgs(argv) } catch (error) { if (error instanceof UsageError) return error.message; throw error } return null }
  it('is a question and the form of its answer, in any order', () => {
    expect(parseDataArgs(['turnover of', 'December'])).toEqual({ question: 'turnover of December', form: 'text', isSemicolon: false, hasStatement: false, isHelp: false })
    expect(parseDataArgs(['--csv', 'turnover', '--semicolon', '--org=acme-dev'])).toMatchObject({ question: 'turnover', form: 'csv', isSemicolon: true, org: 'acme-dev' })
    expect(parseDataArgs(['x', '--json', '--json', '--statement'])).toMatchObject({ form: 'json', hasStatement: true })
    // After two dashes everything is a word, also what looks like an option
    expect(parseDataArgs(['--', '--json', 'of December']).question).toBe('--json of December')
    expect(parseDataArgs(['--help', 'x']).isHelp).toBe(true)
    expect(parseDataArgs([]).question).toBe('')
  })
  it('refuses what does not go together, and no option holds a token', () => {
    expect(wrong('x', '--json', '--csv')).toContain('take one of them')
    expect(wrong('x', '--semicolon')).toBe('--semicolon goes with --csv.')
    expect(wrong('x', '--csv', '--statement')).toContain('take --json')
    expect(wrong('x', '--jsn')).toContain('Did you mean --json?')
    expect(wrong('x', '--token', 'abc')).toStartWith('nexgile data has no option --token.')
    expect(wrong('x', '--org')).toBe('--org needs a value: --org <name>.')
  })
  it('has every option in its help, in lines that a window holds', () => {
    for (const name of ['--json', '--csv', '--semicolon', '--statement', '--org', 'NEXGILE_TOKEN']) expect(dataHelp()).toContain(name)
    for (const line of dataHelp().split('\n')) expect([line, line.length <= 160]).toEqual([line, true])
  })
})

describe('a question in words', () => {
  it('goes to the platform with the token and the time zone of this computer, and its card comes back', async () => {
    const shown = await ask('turnover of December by country')
    expect(shown).toMatchObject({ organisation: 'acme-dev', as: 'Mia Member', number: { id: 'revenue', title: 'Turnover' }, table: { rows: [{ of: ['DE'], values: ['168200.10'] }, { of: ['FR'] }, { of: ['NL'] }] } })
    const [asked] = map.of('ask')
    expect(asked).toMatchObject({ path: `/api/v1/orgs/${ACME.id}/company-map/ask`, authorization: `Bearer ${TOKEN}`, body: { question: 'turnover of December by country', follows: null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } })
    expect(asked!.body!.rules).toBeUndefined()
  })

  it('a line that broke is asked again with the same id, so it is counted once', async () => {
    map.answers = (_, time) => (time < 3 ? 'breaks' : [{ answer: madeUpAnswer() }])
    await ask('x')
    expect(new Set(map.of('ask').map(({ body }) => body!.id)).size).toBe(1)
    expect(map.of('ask')).toHaveLength(3)
    map.answers = () => 'breaks'
    expect(await ends(ask('x'))).toEqual(['5 away', `${new URL(cloud.url).host} does not answer.`])
  })

  it('a word with two meanings is asked back, and the answer goes on from there', async () => {
    map.answers = (question) => [{ answer: question === 'x' ? madeUpAnswer({ id: '0198a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a01', result: 'which', card: null, which: { question: 'Which turnover?', options: ['With tax', 'Without\ntax'] } }) : madeUpAnswer({ question }) }]
    const person: Person = { choose: 1, seen: [] }
    expect((await ask('x', { person })).question).toBe('Without\ntax')
    expect(person.seen).toEqual(['Which turnover? | With tax | Without tax'])
    const [first, second] = map.of('ask').map(({ body }) => body!)
    expect(second).toMatchObject({ question: 'Without\ntax', follows: first!.id })
    expect(second!.id).not.toBe(first!.id)
    // Nobody is there, or they chose nothing: no number is guessed
    for (const who of [undefined, { choose: null }]) expect(await asNo(ask('x', who ? { person: who } : {}))).toMatchObject({ end: 'refused', why: 'which', message: 'Which turnover?', instead: ['With tax', 'Without tax'] })
  })

  it('a rule for messages wants a word of the person first, and a script sends nothing', async () => {
    const asks = { ruled: 'asks', of: '0198a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a77', key: 'k'.repeat(43), rules: ['No customers'], hides: [], asked: ['r'.repeat(22)] }
    map.answers = (_, time) => (time === 1 ? [asks] : [{ answer: madeUpAnswer() }])
    const person: Person = { confirm: true, seen: [] }
    await ask('x', { person })
    expect(person.seen).toEqual(['A rule of your organisation looks at this question: “No customers”. Send it as it is?'])
    expect(map.of('ask').map(({ body }) => body!.rules)).toEqual([undefined, { key: asks.key, through: [], said: { of: asks.of, goesOn: true, asked: asks.asked } }])
    map.answers = () => [asks]
    expect(await ends(ask('x'))).toEqual(['3 rule', expect.stringContaining('nothing was sent')])
    expect(await ends(ask('x', { person: { confirm: false } }))).toEqual(['3 rule', expect.stringContaining('nothing was sent')])
    map.answers = () => [{ ruled: 'refused', rules: ['No customers'], contact: 'help@acme.test', isUnchecked: false }]
    expect(await ends(ask('x'))).toEqual(['3 rule', 'A rule of your organisation does not let this question through: “No customers”. Nothing was sent. Whom to ask: help@acme.test'])
    map.answers = () => [{ ruled: 'refused', rules: [], contact: null, isUnchecked: true }]
    expect((await ends(ask('x')))[0]).toBe('5 rule')
  })
})

describe('what it ends with', () => {
  it('3: this question has no answer, and why', async () => {
    instead({ result: 'none', reasons: [{ why: 'meaning', of: 'happiness' }], closest: [{ kind: 'page', text: 'Turnover by month', connection: 'ERP' }, { kind: 'term', text: 'Order', connection: 'ERP' }] })
    const none = await asNo(ask('x'))
    expect(none).toMatchObject({ end: 'refused', why: 'meaning', message: expect.stringContaining('happiness'), instead: ['Turnover by month', expect.stringContaining('Order')] })
    instead({ result: 'card', card: madeUpCard({ kind: 'nothing', points: null, why: 'There are no visitors in it.' }) })
    expect(await ends(ask('x'))).toEqual(['3 nothing', expect.stringContaining('There are no visitors in it.')])
    for (const why of ['limit', 'changed', 'stopped', 'no_rows', 'no_value', 'other'] as const) {
      instead({ result: 'no', no: { why, message: 'The reason.' } })
      expect(await ends(ask('x'))).toEqual([`3 ${why}`, 'The reason.'])
    }
    for (const error of ['budget', 'no_model', 'credentials', 'balance', 'too_long', 'filtered', 'steps', 'gone']) { map.answers = () => [{ error }]; expect((await ends(ask('x')))[0]).toBe(`3 ${error}`) }
  })

  it('4: whoever asks may not', async () => {
    instead({ result: 'no', no: { why: 'closed', message: 'The column is hidden.' } })
    expect(await ends(ask('x'))).toEqual(['4 closed', 'The column is hidden.'])
    instead({ result: 'none', reasons: [{ why: 'hidden', of: 'salary' }] })
    expect(await ends(ask('x'))).toEqual(['4 hidden', expect.stringContaining('salary')])
    for (const error of ['access', 'off', 'source']) { map.answers = () => [{ error }]; expect((await ends(ask('x')))[0]).toBe(`4 ${error}`) }
    map.answers = () => refusedBy(403, 'feature_disabled', 'The company map is off')
    expect(await ends(ask('x'))).toEqual(['4 feature_disabled', expect.stringContaining('The company map is off.')])
    map.before = () => refusedBy(401, 'unauthenticated', 'no')
    expect(await ends(ask('x'))).toEqual(['4 signed_out', `${new URL(cloud.url).host} does not know the token in NEXGILE_TOKEN, or it is over.`])
  })

  it('5: a source, the model or the platform does not answer now', async () => {
    instead({ result: 'no', no: { why: 'away', message: 'ERP does not answer.' } })
    expect(await ends(ask('x'))).toEqual(['5 away', 'ERP does not answer.'])
    // what the other source holds has an answer now
    instead({ result: 'no', no: { why: 'away', message: '"ERP" gave no answer. Without it can be asked: "Complaint" in "Support".', source: 'ERP', instead: { alone: [{ of: 'Complaint', in: 'Support' }] } }, closest: [{ kind: 'page', text: 'Complaints by month', connection: 'Support' }] })
    expect(await asNo(ask('x'))).toMatchObject({ end: 'away', message: '"ERP" gave no answer. Without it can be asked: "Complaint" in "Support".', instead: ['Complaints by month'] })
    for (const error of ['limited', 'timeout', 'rules', 'unavailable', 'provider']) { map.answers = () => [{ error }]; expect((await ends(ask('x')))[0]).toBe(`5 ${error}`) }
    // A reason that this program does not know yet
    map.answers = () => [{ error: 'constructor' }]
    expect((await ends(ask('x')))[0]).toBe('5 provider')
    map.answers = () => new Response('bad gateway', { status: 502 })
    expect((await ends(ask('x')))[0]).toBe('5 away')
    await cloud.close()
    expect((await ends(ask('x')))[0]).toBe('5 away')
  })
})

describe('where it is asked', () => {
  it('says for each organisation why not', async () => {
    map.places.items = []
    expect(await ends(ask('x'))).toEqual(['4 nowhere', 'You belong to no organisation there yet.'])
    map.places.items = [{ ...PLACE, refused: 'off' }]
    expect(await ends(ask('x'))).toEqual(['4 off', 'In Acme (acme-dev) nothing can be asked from here: the company map, or questions to databases, are not switched on there.'])
    map.places.items = [{ ...PLACE, refused: 'closed' }, { ...PLACE_2, refused: 'sso_required' }]
    const [end, words] = await ends(ask('x'))
    expect([end, words.split('\n')]).toEqual(['4 rights', ['Nothing can be asked from here:', expect.stringContaining('Acme (acme-dev): an administrator keeps other programs out'), expect.stringContaining('Globex (globex-dev): it wants the sign-in of the company')]])
    expect(map.of('ask')).toHaveLength(0)
  })

  it('of two organisations a person says which, and a script names it', async () => {
    map.places.items = [PLACE, PLACE_2]
    await expect(ask('x')).rejects.toThrow('You can ask in several organisations. Say in which organisation: --org acme-dev or --org globex-dev')
    await ask('x', { org: 'globex-dev' })
    await ask('x', { person: { choose: 1 } })
    expect(map.of('ask').map(({ path }) => path.split('/')[4])).toEqual([GLOBEX.id, GLOBEX.id])
    // as after the day when somebody has left it
    expect(await ends(ask('x', { org: 'nowhere' }))).toEqual(['4 nowhere', 'You do not belong to an organisation nowhere. There are: acme-dev, globex-dev.'])
    // Where only one of them can be asked there is nothing to choose
    map.places.items = [{ ...PLACE, refused: 'rights' }, PLACE_2]
    expect((await ask('x')).organisation).toBe('globex-dev')
  })
})

describe('a token that asks numbers', () => {
  beforeEach(() => {
    map.places = { as: { kind: 'token', name: 'Build' }, onlyNumbers: true, items: [PLACE] }
    map.numbers = [madeUpNumber(), ...['a', 'b', 'c'].map((id) => madeUpNumber({ id, title: `Number ${id}`, also: [], splits: [] }))]
  })

  it('asks the number that the words name, and no model', async () => {
    const shown = await ask('Umsatz im Dezember nach Region und Monat')
    expect(map.of('value').map(({ path, query }) => [path.split('/').slice(6), query])).toEqual([[['numbers', 'revenue', 'value'], { from: '2026-12-01', to: '2026-12-31', by: 'customer.region,month' }]])
    expect(shown).toMatchObject({ as: 'Build', period: '2026-12-01 to 2026-12-31', table: { heads: ['Region (Customer)', 'month'] }, askedAt: ASKED_AT })
    expect(await ask('number c')).toMatchObject({ value: '354500.1', number: { id: 'c' }, table: null })
    expect(map.of('value')[1]!.query).toEqual({})
    expect(map.of('ask')).toHaveLength(0)
  })

  it('says what it does not understand, with what there is, and asks nothing then', async () => {
    const said = async (question: string) => { const { end, why, message, instead } = await asNo(ask(question)); return [`${DATA_EXIT[end]} ${why}`, message, instead] }
    expect(await said('profit of December')).toEqual(['3 number', expect.stringContaining('asks no number that is called “profit”'), ['Turnover', 'Number a', 'Number b', 'Number c']])
    expect(await said('turnover of France')).toEqual(['3 rest', expect.stringContaining('“france” is neither a time nor something to split by'), ['day, week, month, quarter, year', 'Country (Customer)', 'Region (Customer) over Order and Shop']])
    expect(await said('turnover by colour')).toEqual(['3 split', 'Turnover cannot be split by “colour”, or not with this token.', expect.any(Array)])
    expect(await said('turnover by number')).toEqual(['4 private', expect.stringContaining('No token gets that.'), []])
    expect(await said('turnover 2026 2025')).toEqual(['3 times', expect.stringContaining('Say one time'), []])
    map.numbers = [madeUpNumber({ noDays: 'It has no day.' })]
    expect(await said('turnover of May')).toEqual(['3 no_days', 'It has no day.', []])
    map.numbers = [madeUpNumber({ noToken: 'Each person sees their own rows there.' })]
    expect(await said('turnover')).toEqual(['4 closed', 'Each person sees their own rows there.', []])
    map.numbers = []
    expect((await said('turnover'))[0]).toBe('4 no_numbers')
    expect(map.of('value')).toHaveLength(0)
  })

  it('ends with the reason of the platform', async () => {
    for (const [status, reason, end] of [[403, 'not_chosen', 4], [403, 'nobody', 4], [404, 'not_there', 4], [409, 'grew', 4], [409, 'closed', 4], [409, 'changed', 5], [422, 'too_many_lines', 3], [422, 'limit', 3], [409, 'other', 3], [503, 'away', 5]] as const) {
      map.value = () => refusedBy(status, 'x', `Because of ${reason}.`, { reason })
      const before = map.of('value').length
      expect(await ends(ask('turnover'))).toEqual([`${end} ${reason}`, `Because of ${reason}.`])
      // The sources were asked: it does not ask them again by itself
      expect(map.of('value')).toHaveLength(before + 1)
    }
  })
})
