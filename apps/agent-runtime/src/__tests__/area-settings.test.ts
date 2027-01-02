/** Which settings of an area a page may change, and how the settings file and the Console go together (docs/agents/area-settings.md). */
import { describe, expect, test } from 'bun:test'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { areaSettingKinds } from '../area-settings/kinds.ts'
import { hasName, isSettingName, SETTINGS_OF_PAGES, SETTINGS_OF_THE_FILE } from '../area-settings/names.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const MODELS = `models:
  connections:
    house: { kind: openai-compatible, address: https://models.example.com/v1, key: none }
    other: { kind: openai-compatible, address: https://other.example.com/v1, key: none }
    here: { kind: on-this-machine, folder: /app/models/granite }
  areas:
    finance:
      main: { connection: house, model: large }
      reserve: { connection: other, model: large }
`
const CHECKS = `checks:
  export-control: { kind: http, name: Export control, url: https://checks.example.com/nexgile, secret: { env: CHECK_SECRET } }
  prices: { kind: opa, url: https://opa.example.com, path: nexgile/prices/allow }
`
const withLines = (...lines: string[]) => SOUND.replace(/^( {4})timeZone: /m, `${lines.map((line) => `$1${line}\n`).join('')}$1timeZone: `) + MODELS + CHECKS
const read = (...lines: string[]) => parseSettings(withLines(...lines), { folder: '/tmp', env: { ...ENV, CHECK_SECRET: 'a'.repeat(40) } })
const problemsOf = (...lines: string[]): string[] => {
  try {
    read(...lines)
  } catch (err) {
    if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field}: ${message}`)
    throw err
  }
  return []
}
const kinds = (...lines: string[]) => areaSettingKinds(read('features: [mcp, sealed_box]', ...lines))

describe('the settings file', () => {
  test('every setting of an area is either for pages or for the file alone, and none is for both', () => {
    const { id, written, isSaidForTests, ...area } = read().areas[0]!
    const pages = Object.keys(SETTINGS_OF_PAGES)
    // the models of an area, and its own connections to them, stand beside `areas`; its parts stand there as "features"; what programs have looked at is
    // a policy with versions, which only pages have
    expect([...pages, ...SETTINGS_OF_THE_FILE].toSorted()).toEqual([...Object.keys(area), 'guards', 'memoryServices', 'models', 'modelConnections', 'outsidePlaces', 'pageServices', 'parts'].toSorted())
    expect(Object.keys(kinds())).toEqual(pages)
    expect([id, written]).toEqual(['finance', ['name', 'timeZone', 'roles', 'models.main', 'models.reserve']])
  })

  test('says what stands in it, and nothing of what the program takes by itself', () => {
    expect(read('observationDays: 90', 'content:', 'pageOwners: []').areas[0]!.written).toEqual(['name', 'observationDays', 'pageOwners', 'timeZone', 'roles', 'models.main', 'models.reserve'])
  })

  test('locks names and asks for two people, and refuses names that no page can change', () => {
    const [finance, sales] = read('locked: [content, models.main, content]', 'twoPeople: [models]').areas
    expect([finance!.locked, finance!.twoPeople]).toEqual([['content', 'models.main'], ['models']])
    expect([sales!.locked, sales!.twoPeople]).toEqual([[], []])
    for (const wrong of ['roles', 'contents', 'content.places', 'models.', 'models.a.b', 'constructor', '""']) {
      expect(problemsOf(`locked: [${wrong}]`)).toEqual([expect.stringMatching(/^areas\.finance\.locked\.0: is no setting that a page can change/)])
      expect(problemsOf(`twoPeople: [${wrong}]`)).toEqual([expect.stringMatching(/^areas\.finance\.twoPeople\.0: is no setting that a page can change/)])
    }
    expect(['models', 'models.main', 'content'].map(isSettingName)).toEqual([true, true, true])
    expect([hasName(['models'], 'models.main'), hasName(['models.main'], 'models.main'), hasName(['models.main'], 'models.judge'), hasName([], 'content')]).toEqual([true, true, false, false])
  })
})

/** One white point. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='

describe('the kinds', () => {
  const samples: Record<keyof typeof SETTINGS_OF_PAGES, Json[]> = {
    alerts: [
      { when: { kind: 'queue_long', runs: 100 }, tell: [{ by: 'email', roles: ['operator'] }] },
      { when: { kind: 'approval_waits' }, forMinutes: 1440, tell: [{ by: 'email', group: true }, { by: 'teams', name: 'Finance' }, { by: 'webhook', address: 'https://on-call.example.com/agents', onlyIfFailed: true }], againMinutes: null, quiet: { from: '22:00', to: '07:00', weekends: true }, on: false },
    ],
    secrets: [{}, { title: 'Shop key', about: 'Orders of the web shop', owner: 'administrator', renewBy: '2027-06-30' }],
    budgets: [{ for: 'area', per: 'day', money: '20.00', atEnd: 'wait' }, { for: 'agent', package: 'help-desk', agent: 'clerk', per: 'month', tokens: 1_000_000, atEnd: 'refuse' }, { for: 'person', per: 'week', runs: 1, atEnd: 'warn' }],
    channels: [
      { appId: '0f1e2d3c-4b5a-4968-8776-655443322110', tenant: 'acme.onmicrosoft.com', name: 'Finance agents', agents: ['help-desk.clerk'] },
      { appId: '0f1e2d3c-4b5a-4968-8776-655443322110', tenant: '99887766-5544-4332-8110-ffeeddccbbaa', name: 'Finanz-Agenten', agents: ['help-desk.clerk', 'refunds.helpdesk'], inChannels: true, company: 'Acme', colour: '#123abc', approvals: 'all', alsoForGood: true },
      // a bot that only asks people
      { appId: '0f1e2d3c-4b5a-4968-8776-655443322110', tenant: 'acme.onmicrosoft.com', name: 'Approvals', agents: [], approvals: { upTo: { value: '500.00', currency: 'EUR' } }, questions: true },
    ],
    guards: [
      { rules: { data: [{ kinds: ['card', 'secret'], places: ['input'], then: 'refuse' }], orders_wait: true } },
      { title: 'Shop chat', tools: [{ tool: 'pay-*', value: 'amount', moreThan: '1000', then: 'ask', reason: 'More than 1,000 EUR.' }], map: { kept: 'program', minutes: 60 }, says: 'Not here.', perMinute: 600, usdPerDay: '2.50' },
    ],
    checks: [{}, { 'export-control': null, prices: { away: 'ask' } }, { 'export-control': { places: ['to_system', 'input'], away: 'go_on' } }],
    confirmWithinDays: [1, 365],
    takeBackSeconds: [0, 600],
    connectionChoices: [
      { choices: { north: { connection: 'supplier-north' } } },
      { title: 'Supplier', usual: 'south', starts: { 'finance.order.new-letter': 'north' }, choices: { north: { title: 'North', connection: 'supplier-north', for: { roles: ['purchasing-head'], keys: ['key-1'] } }, south: { connection: 'supplier-south' } } },
    ],
    connections: [
      { kind: 'mcp', settings: { url: 'https://tools.example.com/mcp', sign_in: 'none' } },
      { kind: 'mcp', settings: { url: 'https://tools.example.com/mcp', sign_in: 'bearer', pass_on: ['x-acme-tenant'], allow: { tools: ['a'], texts: ['crm://a/{id}'], prompts: [] } }, secret: 'stored', test: true },
    ],
    content: [{}, { places: { to_model: { email: 'hide' } }, own: [{ name: 'Project', words: ['Bluebird'], then: 'refuse' }], topics: [{ name: 'Law', about: 'A question about the law' }] }],
    doorRequestsPerMinute: [1, 100_000],
    fileDays: [false, 1, 36_500],
    fileSizes: [{ file: 1, start: null }, { file: 50, start: 50 }, { file: 100, start: 500 }],
    improvesIn: [false],
    linkPlaces: [{ title: 'Store', connection: 'store' }, { title: 'SharePoint · Plans', connection: 'documents', below: 'https://contoso.sharepoint.com/sites/plans/Shared%20Documents', looksItself: true }],
    memoryServices: [{ address: 'https://api.mem0.ai', key: 'stored', textsLeaveTheNetwork: true }, { address: 'https://memory.acme.example', key: { vault: 'agents/memory#key' }, textsLeaveTheNetwork: true }],
    modelConnections: [
      { kind: 'anthropic', key: 'stored' },
      { kind: 'azure-openai', address: 'https://contoso-eu.openai.azure.com', access: { tenant: 'contoso', clientId: 'loan-agents', certificate: 'stored', password: 'stored' }, api: 'chat', firstAnswerWithin: 60, labels: ['eu'] },
      { kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: 'stored', secretAccessKey: 'stored' } },
    ],
    eventAddresses: [
      { title: 'Returned orders', sign: { form: 'hmac', header: 'x-shop-signature', hash: 'sha512', encoding: 'base64', before: 'v1=', signs: '{headers.x-time}.{body}', time: 'headers.x-time' }, event: 'body.type', id: 'headers.x-id', take: ['order.*'], input: { order: { from: 'body.id' }, note: { from: 'body.note', or: null }, pieces: { value: 3 } }, most: { kilobytes: 64, perMinute: 60 }, keepDays: 0, case: 'each_event' },
      { title: 'Issues', sign: { form: 'github' } },
    ],
    models: [{ connection: 'house', model: 'small' }, { connection: 'other', model: 'x', price: undefined }].map((one) => JSON.parse(JSON.stringify(one)) as Json),
    modelFacts: [{ connection: 'house', model: 'small', prices: { input: '2.40', output: '12.00' }, ends: '2027-06-30', instead: 'larger' }, { connection: 'house', model: 'own', contextTokens: 131_072, tools: true }],
    nightRest: [{}, { hours: '08:00-20:00' }, { hours: '07:30-21:00', freeDays: ['sun'], emails: true, always: ['sign-in-codes', 'on-call/warn'], counts: ['help-desk/remind'], numbers: ['+49 170 1234567'] }, { hours: '00:00-24:00', freeDays: [] }],
    telephones: [{}, { home: 'DE' }, { home: 'DE', countries: ['DE', 'AT', 'CH'], beyond: 'refuse', costly: 'refuse', numbers: ['+49 180 1234567'] }, { countries: ['US', 'CA'] }],
    testsReach: [{ people: [], connections: [] }, { people: ['agency.com', 'tester@gmail.com', '+49 170 1234567'], connections: ['crm-sandbox'] }],
    filePasswords: [{ hours: 24 }, { ask: 'finance-lead', hours: 24 }, { ask: 'accounts', hours: 1 }, { ask: 'accounts', hours: 720 }],
    observationDays: [1, 36_500],
    outsidePlaces: [{ key: { named: 'e2b-key' }, uses: 'first', atOnce: 8, leavesTheNetwork: true, template: 'nexgile-box' }, { address: 'https://api.e2b.example.com', key: { vault: 'agents/e2b#key' }, uses: 'steps_in', atOnce: 1, leavesTheNetwork: true, template: 'team/box:v2' }],
    callMakers: [[], ['administrator', 'finance-lead']],
    pageOwners: [[], ['finance-lead', 'it']],
    pageReading: [{}, { level: 'itself', by: 'main', moneyOfDay: '5.00', moneyOfFile: '1.00', pagesOfFile: 50, atOnce: 2, sends: 'checked' }],
    pageServices: [
      { address: 'https://pages.cognitiveservices.azure.com', key: { named: 'pages-key' }, extras: ['formulas'], priceOf1000: '16.00', pagesLeaveTheNetwork: true },
      { address: 'https://pages.internal.example', key: { vault: 'agents/pages#key' }, extras: [], priceOf1000: '10', pagesLeaveTheNetwork: true },
    ],
    parts: [true, false],
    reports: [{ what: { time: 'last_week', beside: 'before', by: 'cost_centre', then: 'agent' }, each: 'monday', at: '07:00', to: { by: 'email', roles: ['administrator'], as: 'xlsx', language: 'en' } }, { title: 'For finance', what: { time: 'last_month', by: 'cost_centre' }, each: 'month', at: '06:30', to: { by: 'webhook', address: 'https://erp.example.com/agents', secret: { named: 'erp' } }, on: false }],
    quality: [{ package: 'help-desk', agent: 'clerk', judges: [{ judge: 'polite' }, { ready: 'tone', version: 1 }], percent: 5, atLeast: 20, atMost: 200, money: '1.00', warnUnder: 4 }, { package: 'help-desk', agent: 'clerk', judges: [{ judge: 'polite' }], percent: 100, atMost: 1, money: '0.01' }],
    qualityRounds: [{}, { money: '0.50' }],
    runQuestions: [{}, { model: 'fast', money: '0.50' }],
    translations: [{}, { model: 'fast', money: '0.50' }],
    schedules: [
      { title: 'Letters to customers', at: ['0 7 * * 1-5', '30 12 L * *'], timeZone: 'Europe/Berlin', leaveOut: { holidays: 'de-be', days: ['2027-05-07'] }, catchUp: { all: 5 }, whileRunning: 'wait', input: { order: { time: 'day_before' }, pieces: { value: 3 } }, case: 'each_time' },
      { title: 'Each hour', at: ['0 * * * *'], timeZone: 'UTC', catchUp: 'none', whileRunning: 'leave_out', input: {} },
    ],
    tellsSources: [true, false],
    tellsUse: ['no', 'numbers', 'people'],
    tellsWhoChanged: [true, false],
    testsFromCases: [true, false],
    usage: [{}, { months: 1, byPerson: false }, { costCentres: [{ id: '4711', title: 'Service', groups: ['service-team'] }, { id: 'K 9' }], costCentre: '4711', costCentreFrom: 'order.cost_centre' }, { saves: [{ package: 'help-desk', workflow: 'refund', minutes: 12 }, { package: 'help-desk', agent: 'clerk', minutes: 0.5 }] }],
    work: [{}, { name: 'Acme agents', colour: '#123abc', sign: 'AG', about: { en: 'The IT team runs this.', any: 'Das macht die IT.' }, contact: 'it-help@acme.test' }, { sign: PNG }],
    workingTime: [{}, { week: { mon: '08:00-16:30', fri: '08:00-14:00', sun: '22:00-06:00' }, holidays: 'de-be', closed: ['2027-12-24', '2027-12-31'] }, { closed: [] }],
    writing: [{}, { days: 'day_first' }, { days: 'ask', numbers: 'comma' }, { numbers: 'point' }],
  }
  test('what is written is read again as the same, for each of them', () => {
    const all = kinds()
    const keyOf = (name: string) => ({ channels: 'teams', connectionChoices: 'finance_supplier', memoryServices: 'mem0', outsidePlaces: 'e2b', pageServices: 'azure-document-intelligence', schedules: 'orders_returns__k3f9a2xy', eventAddresses: 'orders_returns__k3f9a2xy', parts: 'chat' })[name] ?? 'main'
    for (const [name, values] of Object.entries(samples) as Array<[keyof typeof samples, Json[]]>) {
      const { read: take, write } = all[name] as { read(area: string, value: Json, key: string | null): { ok: true; value: any } | { ok: false }; write(value: any): Json }
      for (const value of values) {
        const first = take('finance', value, keyOf(name))
        if (!first.ok) throw new Error(`${name}: ${JSON.stringify(first)}`)
        const written = write(first.value)
        expect(take('finance', JSON.parse(JSON.stringify(written)) as Json, keyOf(name))).toEqual(first)
      }
      // and what the settings file says is a value of its kind, but where that stays with the file
      if (all[name].console.how === 'beside') continue
      const file = all[name].ofFile('finance') as object
      for (const one of SETTINGS_OF_PAGES[name] === 'many' ? Object.values(file) : [file]) expect(take('finance', write(one), keyOf(name))).toEqual({ ok: true, value: one })
    }
  })

  test('a mistake is said with its field, as for the settings file, and never with the value', () => {
    const { content, models, modelConnections, pageOwners, observationDays } = kinds()
    const gone = models.fits!('finance', { connection: 'geheim', model: 'x', thinking: 'off' }, () => modelConnections.ofFile('finance'), 'main')
    const wrong = [
      content.read('finance', { places: { to_model: { email: 'geheim' } }, colour: 1 }, null), { ok: false as const, problems: gone }, models.read('finance', { model: 'x', geheim: 1 }, 'main'),
      pageOwners.read('finance', ['Geheim!'], null), observationDays.read('finance', 0, null), observationDays.read('finance', '5', null), observationDays.read('finance', 1.5, null),
    ].map((reading) => (reading.ok ? 'taken' : reading.problems.map(({ path, message }) => `${path.join('.')}: ${message}`)))
    expect(wrong).toEqual([
      [expect.stringMatching(/^places\.to_model\.email: /), 'colour: is not a setting'], ['connection: is no connection to models of this area: neither in the settings file, nor saved on the page "Models"'], ['connection: is missing', 'geheim: is not a setting'],
      ['0: is not a role: small letters, digits and "-", at most 64'], [': has to be 1 or more'], [': has to be a number'], [': has to be a whole number'],
    ])
    expect(JSON.stringify(wrong)).not.toMatch(/geheim(?!: is not a setting)/i)
  })

  test('a model that makes vectors has the role "embedding" and no other one', () => {
    const { models, modelConnections } = kinds()
    const problemOf = (role: string, value: Json) => {
      const reading = models.read('finance', value, role)
      const problems = reading.ok ? models.fits!('finance', reading.value, () => modelConnections.ofFile('finance'), role) : reading.problems
      return problems.length === 0 ? 'taken' : problems.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; ')
    }
    const here = { connection: 'here', model: 'granite-embedding-311m-multilingual-r2' }
    expect(problemOf('embedding', here)).toBe('taken')
    expect(problemOf('main', here)).toBe('connection: the models on this machine write no texts: they are for the roles "embedding" and "search-sorting"')
    expect(problemOf('embedding', { ...here, model: 'another' })).toBe('model: the model that runs on this machine is "granite-embedding-311m-multilingual-r2"')
    expect(problemOf('embedding', { connection: 'house', model: 'x', dimensions: 1024 })).toBe('taken')
    expect(problemOf('main', { connection: 'house', model: 'x', dimensions: 1024 })).toBe('dimensions: is for the role "embedding" alone')
  })

  test('models: main and reserve are not the same, and subjects of texts need a judge', () => {
    const { models, content } = kinds()
    const now = (topics: number, roles: object) => (name: string) => (name === 'models' ? roles : { ...content.ofFile('finance'), topics: Array.from({ length: topics }) })
    const { main, reserve } = models.ofFile('finance')
    expect(models.needs!('finance', { main: main!, reserve: reserve! }, now(0, {}), 'main')).toEqual([])
    expect(models.needs!('finance', { main: main!, reserve: main! }, now(0, {}), 'main')).toHaveLength(1)
    expect(models.needs!('finance', { main: main! }, now(1, {}), 'judge')).toHaveLength(1)
    expect(models.needs!('finance', { main: main! }, now(0, {}), 'judge')).toEqual([])
    // another role than the judge is changed, and nothing is worse than before
    expect(models.needs!('finance', { main: main! }, now(1, {}), 'main')).toEqual([])
    const law = content.read('finance', samples.content[1]!, null)
    if (!law.ok) throw new Error('not read')
    expect(content.needs!('finance', law.value, now(0, { main }))).toEqual([{ path: ['topics'], message: expect.stringContaining('models.judge') }])
    expect(content.needs!('finance', law.value, now(0, { main, judge: main }))).toEqual([])
  })

  test('tests of real cases: a page says no where the file says yes, and never the other way round. Yes again needs a second person', () => {
    for (const [file, joined] of [[true, [true, false]], [false, [false, false]]] as const) {
      const { testsFromCases } = kinds(`testsFromCases: ${file}`)
      const { console: how, looser } = testsFromCases
      if (how.how !== 'stricter') throw new Error('a page could allow it')
      expect([testsFromCases.ofFile('finance'), testsFromCases.isInFile('finance'), [true, false].map((own) => how.join(file, own))]).toEqual([file, true, [...joined]])
      expect([looser!(false, true), looser!(true, false), looser!(true, true)]).toEqual([[{ path: [], message: 'lets tests of real cases go to Studio' }], [], []])
      expect([testsFromCases.read('finance', 'yes', null).ok, testsFromCases.read('finance', null, null).ok, testsFromCases.second]).toEqual([false, false, 'looser'])
    }
    expect([kinds().testsFromCases.ofFile('finance'), kinds().testsFromCases.isInFile('finance')]).toEqual([true, false])
  })

  test('the names of those who change settings: no page lets Studio know them where the file says no, and allowing it needs a second person', () => {
    for (const [file, joined] of [[true, [true, false]], [false, [false, false]]] as const) {
      const { tellsWhoChanged } = kinds(`tellsWhoChanged: ${file}`)
      const { console: how, looser } = tellsWhoChanged
      if (how.how !== 'stricter') throw new Error('a page could allow it')
      expect([tellsWhoChanged.ofFile('finance'), tellsWhoChanged.isInFile('finance'), [true, false].map((own) => how.join(file, own))]).toEqual([file, true, [...joined]])
      expect([looser!(false, true), looser!(true, false), looser!(true, true)]).toEqual([[{ path: [], message: 'lets Studio know the names of those who change settings' }], [], []])
      expect([tellsWhoChanged.read('finance', 'yes', null).ok, tellsWhoChanged.read('finance', null, null).ok, tellsWhoChanged.second]).toEqual([false, false, 'looser'])
    }
    expect([kinds().tellsWhoChanged.ofFile('finance'), kinds().tellsWhoChanged.isInFile('finance')]).toEqual([false, false])
  })

  test('the databases of an area: no page lets Studio know them where the file says no, and allowing it needs a second person', () => {
    for (const [file, joined] of [[true, [true, false]], [false, [false, false]]] as const) {
      const { tellsSources } = kinds(`tellsSources: ${file}`)
      const { console: how, looser } = tellsSources
      if (how.how !== 'stricter') throw new Error('a page could allow it')
      expect([tellsSources.ofFile('finance'), tellsSources.isInFile('finance'), [true, false].map((own) => how.join(file, own))]).toEqual([file, true, [...joined]])
      expect([looser!(false, true), looser!(true, false), looser!(true, true)]).toEqual([[{ path: [], message: 'lets Studio know the databases of the area, with the names of their tables and columns' }], [], []])
      expect([tellsSources.read('finance', 'yes', null).ok, tellsSources.read('finance', null, null).ok, tellsSources.second]).toEqual([false, false, 'looser'])
    }
    // nothing leaves the network without a word of an administrator
    expect([kinds().tellsSources.ofFile('finance'), kinds().tellsSources.isInFile('finance')]).toEqual([false, false])
  })

  test('the use of agents: no page lets Studio know more than the file says, and each step to more needs a second person', () => {
    const levels = ['no', 'numbers', 'people'] as const
    for (const [file, joined] of [['no', ['no', 'no', 'no']], ['numbers', ['no', 'numbers', 'numbers']], ['people', ['no', 'numbers', 'people']]] as const) {
      const { tellsUse } = kinds(`tellsUse: ${file}`)
      const { console: how, looser } = tellsUse
      if (how.how !== 'stricter') throw new Error('a page could allow it')
      expect([tellsUse.ofFile('finance'), tellsUse.isInFile('finance'), levels.map((own) => how.join(file, own))]).toEqual([file, true, [...joined]])
      expect(levels.map((from) => levels.map((to) => looser!(from, to).length))).toEqual([[0, 1, 1], [0, 0, 1], [0, 0, 0]])
      expect(looser!('numbers', 'people')).toEqual([{ path: [], message: 'lets Studio know what each person has used' }])
      expect([tellsUse.read('finance', true, null).ok, tellsUse.read('finance', 'all', null).ok, tellsUse.read('finance', null, null).ok, tellsUse.second]).toEqual([false, false, false, 'looser'])
    }
    // nothing leaves the network without a word of an administrator
    expect([kinds().tellsUse.ofFile('finance'), kinds().tellsUse.isInFile('finance')]).toEqual(['no', false])
  })

  test('improving with real cases: off without it, only in an area for tests, and a page that lets more out needs a second person', () => {
    const withTests = (yaml: string) => `${withLines(...yaml.split('\n'))}`.replace(/^ {2}sales:\n/m, '  sales:\n    forTests: true\n')
    const parse = (yaml: string, change = (text: string) => text) => {
      try {
        return parseSettings(change(withTests(yaml)), { folder: '/tmp', env: { ...ENV, CHECK_SECRET: 'a'.repeat(40) } })
      } catch (err) {
        if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field}: ${message}`)
        throw err
      }
    }
    const quality = 'features: [quality]'
    expect(kinds().improvesIn.ofFile('finance')).toBe(false)
    for (const [yaml, says] of [
      ['improvesIn: nowhere', 'there is no area "nowhere"'], ['improvesIn: finance', 'names this area itself'], ['improvesIn: sales', 'needs "quality"'], ['improvesIn: true', 'is not the id'], ['improvesIn: Sales', 'is not the id'],
    ] as const) expect(parse(yaml)).toEqual([expect.stringContaining(says)])
    expect(parse(`improvesIn: sales\n${quality}`, (text) => text.replace(/^studio:\n(?: .*\n)+/m, ''))).toEqual([expect.stringContaining('needs "studio"')])
    expect(problemsOf('improvesIn: sales')).toEqual([expect.stringContaining('is for real work')])

    const settings = parse(`improvesIn: sales\n${quality}`)
    if (Array.isArray(settings)) throw new Error(settings.join())
    const { improvesIn } = areaSettingKinds(settings)
    expect([improvesIn.isThere!('finance'), improvesIn.isThere!('sales'), improvesIn.second, improvesIn.console.how, improvesIn.ofFile('finance')]).toEqual([true, false, 'looser', 'free', 'sales'])
    expect([improvesIn.looser!(false, 'sales'), improvesIn.looser!('sales', false), improvesIn.looser!('sales', 'sales'), improvesIn.looser!('sales', 'other')].map((all) => all.length)).toEqual([1, 0, 0, 1])
    expect([improvesIn.read('finance', 'sales', null), improvesIn.read('finance', false, null)]).toEqual([{ ok: true, value: 'sales' }, { ok: true, value: false }])
    for (const wrong of ['finance', 'nowhere', true, null, '', ['sales']]) expect(improvesIn.read('finance', wrong as Json, null).ok).toBe(false)
    expect([improvesIn.needs!('finance', 'sales', () => ({})).length, improvesIn.needs!('finance', 'sales', () => ({ judge: {} })).length, improvesIn.needs!('finance', false, () => ({})).length]).toEqual([1, 0, 0])
  })

  test('servers of the company: a page asks one more, in more places, and is stricter while it is away. Less needs the file or a second person', () => {
    const { checks } = kinds('checks: { export-control: { places: [to_system], away: ask } }')
    const file = checks.ofFile('finance')
    expect(file).toEqual({ 'export-control': { places: ['to_system'], away: 'ask' } })
    const join = (own: Json) => {
      const reading = checks.read('finance', own, null)
      if (!reading.ok || checks.console.how !== 'stricter') throw new Error('not read')
      return checks.console.join(file, reading.value)
    }
    expect(join({})).toEqual(file)
    expect(join({ 'export-control': { places: ['input'], away: 'go_on' }, prices: null })).toEqual({ 'export-control': { places: ['input', 'to_system'], away: 'ask' }, prices: { places: ['to_system'], away: 'stop' } })
    const looser = (from: Json, to: Json) => {
      const [a, b] = [checks.read('finance', from, null), checks.read('finance', to, null)]
      if (!a.ok || !b.ok) throw new Error('not read')
      return checks.looser!(a.value, b.value).map(({ path }) => path.join('.'))
    }
    const all = { 'export-control': { places: ['input', 'to_system'], away: 'stop' }, prices: { away: 'ask' } }
    expect(looser(all, all)).toEqual([])
    expect(looser({}, all)).toEqual([])
    expect(looser(all, { 'export-control': { places: ['to_system'], away: 'ask' } })).toEqual(['export-control.places', 'export-control.away', 'prices'])
    const needs = (own: Json) => checks.needs!('finance', join(own), () => undefined)
    expect(needs({ prices: null })).toEqual([])
    expect(needs({ unknown: null })).toEqual([{ path: ['unknown'], message: expect.stringContaining('is no server of "checks"') }])
  })

  test('an area that the settings do not name any more has the values of the program', () => {
    const all = kinds()
    for (const name of Object.keys(all) as Array<keyof typeof all>) expect(() => all[name].ofFile('gone')).not.toThrow()
    expect([all.models.ofFile('gone'), all.pageOwners.ofFile('gone'), all.doorRequestsPerMinute.ofFile('gone')]).toEqual([{}, [], 300])
  })
})
