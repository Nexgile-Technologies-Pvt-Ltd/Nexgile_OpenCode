/**
 * The page "Add a database" (DAT-2) in two places: the Runtime makes a form for each system from the schema that checks its settings, and the Console turns what a
 * person types into settings, and settings into the form again. The real forms are taken here, so a system or a field that comes into the schema without words on
 * the page is seen. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import { cardsOf } from '../../apps/agent-console/src/databases/cards.ts'
import { databasePath } from '../../apps/agent-console/src/databases/address.ts'
import { aboutTest, databaseField, databasePart, databaseWay, LIMITS, USUALLY_ASKED } from '../../apps/agent-console/src/databases/words.ts'
import { draftOf, emptyDraft, fieldsOfPlace, fieldsOfWay, type Form, formOf, leadsElsewhere, partsIn, placeOf, problemsOf, settingsOf, waysOf } from '../../apps/agent-console/src/http-services/form.ts'
import { choiceWords, fieldWords, partWords, wayWords } from '../../apps/agent-console/src/http-services/words.ts'
import { LOCALES } from '../../apps/agent-console/src/i18n/all.ts'
import { connectionForms } from '../../packages/agent-runtime/src/connectors/forms.ts'
import { settingsProblem } from '../../packages/agent-runtime/src/connectors/sql/settings.ts'

/** Over the line, as the page gets them. */
const known = JSON.parse(JSON.stringify(connectionForms())) as Parameters<typeof formOf>[0]
const forms: Array<[system: string, form: Form]> = known.forms.flatMap(({ kind, system }) => (kind === 'sql' && system ? [[system.id, formOf(known, 'sql', system.id)!] as [string, Form]] : []))
const of = (system: string): Form => formOf(known, 'sql', system)!
type Settings = ReturnType<typeof settingsOf>
/** They are no databases: each question costs calls. */
const APPS = ['salesforce', 'sap', 'servicenow', 'dynamics']

/** What a person types, for every field of every system. */
const TYPED: Record<string, string> = {
  host: 'db.acme.example', port: '5000', time_zone: 'Europe/Berlin', person_setting: 'app.person', most_seconds: '20', most_megabytes: '300', most_rows: '500', most_calls: '12', per_day: '5000', kept_for_others: '25', at_once: '3', services: '/sap/opu/odata/sap/API_SALES_ORDER_SRV\n/sap/opu/odata/sap/API_BUSINESS_PARTNER', client: '100', language: 'de', ca: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
  region: 'eu-central-1', cluster: 'asks', role: 'arn:aws:iam::123456789012:role/asks', token_url: 'https://id.acme.example/token', credentials_url: 'https://redshift.acme.example', sts_url: 'https://sts.acme.example', tenant: 'acme.example', sign_in_url: 'https://login.acme.example', service_name: 'MSSQLSvc/sql1.acme.example:1433',
}
const typed = (form: Form, way: string): Record<string, string> =>
  Object.fromEntries([...fieldsOfPlace(form), ...fieldsOfWay(form, way)].filter(({ name }) => name !== 'workgroup').map(({ name, type, choices }) => [name, type === 'choice' ? choices![0]! : (TYPED[name] ?? name.replaceAll('_', '-'))]))
const every = forms.flatMap(([system, form]) => waysOf(form).map((way) => ({ system, form, way, draft: { ...emptyDraft(form), way, values: typed(form, way) } })))

test('each system that the Runtime can read has a card, in the order of the picture, and one that is unknown here comes last', () => {
  const cards = cardsOf(forms.map(([system]) => system))
  expect(cards.map(({ systems }) => systems.join(' '))).toEqual(['postgresql', 'sqlserver', 'oracle', 'mysql mariadb', 'snowflake', 'databricks', 'bigquery', 'redshift', 'mongodb', 'dynamodb', 'salesforce', 'sap', 'servicenow', 'dynamics'])
  expect(cards.filter(({ ways }) => ways === null)).toEqual([])
  expect(cardsOf(['later', 'mariadb'])).toEqual([expect.objectContaining({ systems: ['mariadb'] }), { systems: ['later'], title: null, ways: null }])
  expect(cardsOf([])).toEqual([])
})

test('every way to sign in that a card names is one of the form, and the usual one stands first', () => {
  const words = LOCALES.en as Record<string, string>
  const named = (key: string | null): string[] => (words[key!] ?? '').toLowerCase().split(', ')
  for (const { systems, ways } of cardsOf(forms.map(([system]) => system))) {
    const form = of(systems[0])
    const labels = waysOf(form).map((way) => words[databaseWay(systems[0], way)!.label]!.toLowerCase())
    for (const name of named(ways).filter((one) => one !== 'no key')) expect([systems[0], name, labels.some((label) => label.includes(name))]).toEqual([systems[0], name, true])
    expect(labels.find((label) => label.startsWith(named(ways)[0]!))).toBe(labels[waysOf(form).indexOf(emptyDraft(form).way)])
  }
})

test('each field, choice, way and part of a secret has words in both languages', () => {
  const missing: string[] = []
  const has = (what: string, key: string | null | undefined): void => {
    if (!key || !Object.values(LOCALES).every((texts) => (texts as Record<string, string>)[key])) missing.push(what)
  }
  const both = (what: string, words: { label: string | null; hint: string | null }): void => {
    has(what, words.label)
    if (words.hint !== null) has(`${what}, hint`, words.hint)
  }
  for (const { system, form, way, draft } of every) {
    both(`${system} ${way}`, databaseWay(system, way) ?? wayWords(way))
    for (const { name, choices = [] } of [...fieldsOfPlace(form), ...fieldsOfWay(form, way)]) {
      both(`${system}.${name}`, databaseField(system, name) ?? fieldWords(name))
      for (const choice of choices) if (choiceWords(name, choice) !== null) has(`${system}.${name}: ${choice}`, choiceWords(name, choice))
    }
    for (const part of partsIn(form, draft)) both(`${system} ${way}, ${part.name}`, databasePart(system, part.name) ?? partWords(part))
  }
  expect(missing).toEqual([])
  expect([databaseField('oracle', 'constructor'), databaseWay('constructor', 'later'), databasePart('oracle', '__proto__')]).toEqual([null, null, null])
})

describe('what a person types becomes settings that the Runtime takes, and these become the same form', () => {
  for (const { system, form, way, draft } of every) {
    test(`${system}, ${way}`, () => {
      expect([...problemsOf(form, draft)]).toEqual([])
      const settings = settingsOf(form, draft)
      expect([settings.system, settingsProblem(settings)]).toEqual([system, null])
      const again = draftOf(form, settings, true)
      expect([again.way, again.test]).toEqual([way, true])
      expect(settingsOf(form, again)).toEqual(settings)
      const isUsual = emptyDraft(form).way === way
      expect(settings.sign_in).toBe(isUsual ? undefined : way)
    })
  }
})

test('with only what is needed, the Runtime takes it too, and what is missing is said at its field', () => {
  for (const { system, form, way, draft } of every) {
    const needed = [...fieldsOfPlace(form), ...fieldsOfWay(form, way)].filter(({ isRequired }) => isRequired).map(({ name }) => name)
    const least = { ...draft, values: Object.fromEntries(Object.entries(draft.values).filter(([name]) => needed.includes(name))) }
    // of a private address nothing can be read about where a cluster is
    if (system !== 'redshift') expect([system, way, settingsProblem(settingsOf(form, least))]).toEqual([system, way, null])
    expect([system, way, [...problemsOf(form, { ...draft, values: {} })]]).toEqual([system, way, needed.filter((name) => form.fields.concat(form.account, fieldsOfWay(form, way) as never).some((one) => one.name === name && one.type !== 'choice')).map((name) => [name, { kind: 'missing' }])])
  }
})

test('what the Runtime says about a setting stands at the field that the person sees', () => {
  for (const { system, form, way, draft } of every) {
    for (const name of Object.keys(settingsOf(form, draft))) {
      if (name !== 'system') expect([system, way, name, placeOf(form, way, `settings.${name}`)]).toEqual([system, way, name, name === 'sign_in' ? 'way' : name])
    }
    for (const { name } of partsIn(form, draft)) expect(placeOf(form, way, `secret.${name}`)).toBe(`secret.${name}`)
    expect(placeOf(form, way, 'settings')).toBeNull()
  }
})

describe('the secret', () => {
  const parts = (system: string, way: string): string[] => partsIn(of(system), every.find((one) => one.system === system && one.way === way)!.draft).map(({ name, isRequired }) => `${name}${isRequired ? '' : '?'}`)
  test('has the parts of the way, and none where the machine of the Runtime is known', () => {
    expect(parts('snowflake', 'key_pair')).toEqual(['private_key', 'private_key_password?'])
    expect(parts('snowflake', 'oauth')).toEqual(['client_secret'])
    expect(parts('databricks', 'oauth')).toEqual(['client_secret'])
    expect(parts('bigquery', 'machine')).toEqual([])
    expect(parts('bigquery', 'key')).toEqual(['key'])
    expect(parts('redshift', 'password')).toEqual(['password'])
    expect(['password', 'machine', 'oauth', 'certificate', 'kerberos'].map((way) => parts('sqlserver', way))).toEqual([['password'], [], ['client_secret'], ['certificate', 'certificate_password?'], []])
    expect(parts('redshift', 'machine')).toEqual([])
    expect(parts('salesforce', 'oauth')).toEqual(['client_secret'])
    expect(['password', 'oauth'].flatMap((way) => [parts('sap', way), parts('servicenow', way)])).toEqual([['password'], ['password'], ['client_secret'], ['client_secret']])
    expect(['oauth', 'certificate'].map((way) => parts('dynamics', way))).toEqual([['client_secret'], ['certificate', 'certificate_password?']])
    expect(parts('redshift', 'access_key')).toEqual(['access_key_id', 'secret_access_key', 'session_token?'])
  })
  test('is needed again when the database, the account or the way is another one, and not for a limit', () => {
    for (const { system, way, form, draft } of every) {
      const before = settingsOf(form, draft)
      const other = (change: Settings) => leadsElsewhere(before, { ...before, ...change })
      expect([system, way, other({ most_rows: 7, most_seconds: 9, at_once: 1, schema: 'other' })]).toEqual([system, way, false])
      expect([system, way, other({ host: 'other.acme.example' })]).toEqual([system, way, true])
      for (const name of ['user', 'role', 'client_id', 'tenant', 'sign_in_url', 'service_name', 'token_url', 'credentials_url', 'sts_url', 'account'].filter((one) => before[one] !== undefined)) expect([system, way, name, other({ [name]: 'https://other.acme.example' })]).toEqual([system, way, name, true])
    }
  })
})

test('the limits stand together, and nothing that has to be filled in is hidden', () => {
  for (const [system, form] of forms) {
    const names = fieldsOfPlace(form).map(({ name }) => name)
    const isApp = APPS.includes(system)
    const costsByTime = ['snowflake', 'databricks', 'bigquery', 'redshift'].includes(system) || isApp
    expect([system, names.includes('most_calls')]).toEqual([system, isApp])
    expect([system, names.includes('most_rows'), names.includes('most_seconds')]).toEqual([system, true, costsByTime])
    expect([system, fieldsOfPlace(form).filter(({ name, isRequired }) => isRequired && Object.hasOwn(LIMITS, name))]).toEqual([system, []])
    for (const name of USUALLY_ASKED[system] ?? []) expect(names).toContain(name)
  }
  expect(forms.filter(([, form]) => fieldsOfPlace(form).some(({ name }) => name === 'most_megabytes')).map(([system]) => system)).toEqual(['postgresql', 'mysql', 'mariadb', 'snowflake', 'bigquery', 'mongodb', 'dynamodb'])
})

test('the page says of a system that is no database that nothing is written there, also not for the test', () => {
  const say = (system: string) => [false, true].map((isSaved) => (LOCALES.en as Record<string, string>)[aboutTest(system, isSaved)]!)
  for (const [system] of forms) for (const text of say(system)) expect([system, text.includes('tries to write')]).toEqual([system, !APPS.includes(system)])
  for (const system of APPS) expect(say(system).map((text) => /writes nothing|Nothing is written/.test(text))).toEqual([true, true])
})

test('whoever leaves the encryption as it is reads that it is on, for each system', () => {
  for (const [system, form] of forms) {
    expect([system, form.fields.filter(({ type }) => type === 'choice').map(({ name, usual }) => [name, usual])]).toEqual([system, [['tls', 'verify']]])
  }
})

test('a database has an address, with a name of any signs', () => {
  expect(databasePath('finance', null)).toBe('areas/finance/connections/new-database')
  expect(databasePath('finance', null, 'a&b')).toBe('areas/finance/connections/new-database?system=a%26b')
  expect(databasePath('finance', 'sales')).toBe('areas/finance/connections/all/sales')
})
