/** WIS-4: the form of a connection, for each kind of database and each way to sign in. */
import { describe, expect, test } from 'bun:test'
import { DATA_APPS, DATA_CHECKS, DATA_FORMS, DATA_QUESTION_STATES, DATA_REASONS, DATA_SHOWN, DATA_STATES, DATA_SYSTEMS, type DataConnection, type NetworkSystem } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { fieldKey, hintKey } from '../ConnectDialog'
import { countIn, gigabytesIn, priceIn } from '../LimitsCard'
import { changedBody, EMPTY_FORM, fieldsOf, formOf, keepsSecret, newBody, NONE_CHOSEN, wayOf, wrongIn, type PlaceForm } from '../place-form'
import { databasesOf } from '../RelayPlace'
import { endOf, stateOf, wordsOf, wrongKey } from '../words'

const words = en as Readonly<Record<string, string>>
const FORM: PlaceForm = { ...EMPTY_FORM, name: ' Sales ', system: 'postgresql', values: { host: 'db.acme.test', port: '', database: 'shop', user: 'reads' }, secrets: { password: ' a word ' } }
const CONNECTION = { name: 'Sales', about: '', system: 'postgresql', settings: { host: 'db.acme.test', database: 'shop', user: 'reads', sign_in: 'password' }, secretSetAt: '2026-12-31T10:00:00.000Z', version: 3, relay: null } as unknown as DataConnection
const edit = (change: Partial<PlaceForm>): PlaceForm => ({ ...formOf(CONNECTION), ...change })

describe('every field of every form', () => {
  const all = DATA_SYSTEMS.flatMap((system) => DATA_FORMS[system].ways.map(({ way }) => ({ system, way })))
  test.each(all)('$system with $way is asked for once, and has its words', ({ system, way }) => {
    const { place, signIn, secret, more } = fieldsOf({ system, ways: { [system]: way }, saysWho: true })
    const names = [...place, ...signIn, ...more, ...secret].map(({ name }) => name)
    expect(new Set(names).size).toBe(names.length)
    const form = DATA_FORMS[system]
    expect(names.sort()).toEqual([...form.fields, ...form.ways.find((one) => one.way === way)!.fields, ...secret].map(({ name }) => name).sort())
    for (const name of names) expect([name, words[fieldKey(name)] !== undefined, hintKey(system, name) === null || words[hintKey(system, name)!] !== undefined, words[wrongKey(name)] !== undefined]).toEqual([name, true, true, true])
    // what is needed is never hidden under "More settings"
    expect(more.filter(({ isRequired }) => isRequired)).toEqual([])
    expect(words[`web.data.ways.${way}`]).toBeString()
  })

  test('there are words for each end of a question, each check and each part of a column', () => {
    const keys = [...DATA_REASONS.map((one) => `web.data.reason.${one}`), ...DATA_CHECKS.map((one) => `web.data.check.step.${one}`), ...DATA_QUESTION_STATES.map((one) => `web.data.record.state.${one}`), ...DATA_SHOWN.map((one) => `web.data.shown.${one}`)]
    expect(keys.filter((key) => words[key] === undefined)).toEqual([])
  })
})

describe('a system that is no database (ACR-8)', () => {
  test('every field that could be misread has a hint, and what is needed is there before "More settings"', () => {
    for (const system of DATA_APPS) for (const { way } of DATA_FORMS[system].ways) {
      const { place, signIn, more } = fieldsOf({ system, ways: { [system]: way } })
      for (const { name } of [...place, ...signIn, ...more]) expect([system, name, hintKey(system, name) === null]).toEqual([system, name, false])
      expect(place[0]!.name).toBe('host')
    }
  })

  test('the services of SAP go as they were typed, one in each line, and another list is another place for no password', () => {
    const form: PlaceForm = { ...EMPTY_FORM, name: 'ERP', system: 'sap', values: { host: 'erp.acme.test', services: ' /sap/opu/odata/sap/A_SRV\n/sap/opu/odata/sap/B_SRV ', user: 'READS', client: ' ' }, secrets: { password: 'x' } }
    expect(newBody(form).settings).toEqual({ host: 'erp.acme.test', services: '/sap/opu/odata/sap/A_SRV\n/sap/opu/odata/sap/B_SRV', user: 'READS' })
    const before = { ...CONNECTION, system: 'sap', settings: { ...newBody(form).settings, sign_in: 'password' } } as unknown as DataConnection
    expect(keepsSecret({ ...formOf(before), values: { ...formOf(before).values, services: '/sap/opu/odata/sap/A_SRV' } }, before)).toBe(true)
  })

  test('its state, its end and its words', () => {
    const said = (state: DataConnection['state'], confirmed: DataConnection['confirmed'] = null) => stateOf({ state, isChecking: false, confirmed })
    expect(said('confirm')).toEqual({ key: 'web.data.state.confirm', tone: 'warn' })
    expect(said('ready', { by: { id: '0190a0a0-0000-7000-8000-000000000001', name: 'Olivia' }, at: '2027-01-01T10:00:00.000Z' }).key).toBe('web.data.state.confirmed')
    expect(said('ready').key).toBe('web.data.state.ready')
    expect(DATA_STATES.filter((state) => words[said(state).key] === undefined)).toEqual([])
    expect(endOf({ state: 'refused', reason: 'calls' })).toEqual({ key: 'web.data.reason.calls', tone: 'warn' })
    expect(words[wordsOf({ system: 'postgresql' }).seen]).toBe('May be seen')
    expect(Object.values(wordsOf({ system: 'sap' })).map((key) => words[key])).toEqual(['Objects that may be seen', 'Hidden fields', 'No field'])
  })
})

describe('what is sent', () => {
  test('only the fields of this kind, without empty ones, and a password as it was typed', () => {
    const form = { ...FORM, values: { ...FORM.values, warehouse: 'of another kind', ca: '  ' }, secrets: { ...FORM.secrets, private_key: 'of another kind' } }
    expect(newBody(form)).toEqual({ name: 'Sales', about: '', system: 'postgresql', way: 'password', settings: { host: 'db.acme.test', database: 'shop', user: 'reads' }, secret: { password: ' a word ' } })
    expect(newBody({ ...form, values: { ...form.values, port: ' 5433 ' }, isPlain: true }).settings).toEqual({ host: 'db.acme.test', port: 5433, database: 'shop', user: 'reads', tls: 'off' })
  })

  test('nothing that is needed may be missing, and a port is a number', () => {
    expect(wrongIn(FORM, null)).toEqual({})
    expect(Object.keys(wrongIn({ ...EMPTY_FORM, values: { host: ' ' } }, null)).sort()).toEqual(['database', 'host', 'name', 'private_key', 'user', 'warehouse'])
    for (const port of ['0', '65536', 'abc', '-1', '54.3', '999999']) expect(wrongIn({ ...FORM, values: { ...FORM.values, port } }, null)).toEqual({ port: 'web.data.wrong.port' })
    expect(wrongIn({ ...FORM, secrets: { password: 'x'.repeat(20_001) } }, null)).toEqual({ password: 'web.data.wrong.other' })
  })

  test('each kind keeps the way that was chosen for it', () => {
    const form: PlaceForm = { ...EMPTY_FORM, ways: { redshift: 'access_key' } }
    expect([wayOf(form), wayOf({ ...form, system: 'redshift' }), wayOf({ ...form, system: 'postgresql' })]).toEqual(['key_pair', 'access_key', 'password'])
  })
})

describe('how the database hears who asks (ACR-5)', () => {
  const names = (form: PlaceForm) => Object.values(fieldsOf(form)).flat().map(({ name }) => name)
  test('is asked for only where the database has rules of its own about it, or where it was given', () => {
    for (const system of DATA_SYSTEMS) expect(names({ ...EMPTY_FORM, system })).not.toContain('person_setting')
    const ruled = { ...CONNECTION, rows: { by: 'database', tables: [] } } as unknown as DataConnection
    const given = { ...CONNECTION, settings: { ...CONNECTION.settings, person_setting: 'app.person' } } as DataConnection
    expect([names(formOf(CONNECTION)), names(formOf(ruled)), names(formOf(given))].map((all) => all.includes('person_setting'))).toEqual([false, true, true])
    // one that nobody sees is not lost by a change beside it
    expect(changedBody({ ...formOf(given), values: { ...formOf(given).values, user: 'other' } }, given)?.place?.settings).toEqual({ host: 'db.acme.test', database: 'shop', user: 'other', person_setting: 'app.person' })
    expect(changedBody(formOf(given), given)).toBeNull()
    expect(keepsSecret({ ...formOf(given), values: { ...formOf(given).values, person_setting: 'app.asks' } }, given)).toBe(true)
  })
})

describe('a change of one that is there', () => {
  test('nothing changed is nothing to send, and only what changed goes', () => {
    expect(changedBody(edit({}), CONNECTION)).toBeNull()
    expect(changedBody(edit({ name: 'Shop', about: 'All sales' }), CONNECTION)).toEqual({ expectedVersion: 3, name: 'Shop', about: 'All sales' })
    expect(changedBody(edit({ values: { ...FORM.values, user: 'other' } }), CONNECTION)).toEqual({ expectedVersion: 3, place: { way: 'password', settings: { host: 'db.acme.test', database: 'shop', user: 'other' }, relaySystemId: null } })
    expect(changedBody(edit({ secrets: { password: 'new' } }), CONNECTION)?.place?.secret).toEqual({ password: 'new' })
  })

  test('the password that is there goes on only to the same server', () => {
    expect(wrongIn(edit({ values: { ...FORM.values, user: 'other' } }), CONNECTION)).toEqual({})
    for (const values of [{ host: 'db.evil.test' }, { port: '5433' }, { ca: 'another' }] as Array<Record<string, string>>) {
      const form = edit({ values: { ...FORM.values, ...values } })
      expect(keepsSecret(form, CONNECTION)).toBe(false)
      expect(wrongIn(form, CONNECTION)).toEqual({ password: 'web.data.wrong.secretAgain' })
      expect(wrongIn({ ...form, secrets: { password: 'typed again' } }, CONNECTION)).toEqual({})
    }
    expect(keepsSecret(edit({ isPlain: true }), CONNECTION)).toBe(false)
    expect(keepsSecret(edit({ ways: { postgresql: 'certificate' } }), CONNECTION)).toBe(false)
    expect(keepsSecret(edit({}), { ...CONNECTION, secretSetAt: null })).toBe(false)
  })
})

describe('behind a relay', () => {
  const [ID, OTHER] = ['0190a0a0-0000-7000-8000-000000000001', '0190a0a0-0000-7000-8000-000000000002']
  const TCP = { systemId: ID, kind: 'tcp', signsIn: false } as const
  const SIGNED = { systemId: ID, kind: 'postgres', signsIn: true } as const
  const relay = { ...TCP, name: 'Orders database', isChanged: false, isGone: false }
  const BEHIND = { ...CONNECTION, settings: { ...CONNECTION.settings, port: 6432 }, relay } as DataConnection
  const SIGNED_IN = { ...CONNECTION, settings: { host: 'db.acme.test', port: 5432, database: 'shop', sign_in: 'password' }, secretSetAt: null, relay: { ...relay, ...SIGNED } } as DataConnection
  const names = (form: PlaceForm) => Object.values(fieldsOf(form)).flat().map(({ name }) => name).sort()

  test('nobody is asked for what the relay says', () => {
    expect(names({ ...FORM, behind: TCP })).toEqual(['ca', 'database', 'password', 'time_zone', 'user'])
    expect(names({ ...FORM, behind: SIGNED })).toEqual(['database', 'time_zone'])
    expect(names({ ...FORM, behind: NONE_CHOSEN })).toEqual(names({ ...FORM, behind: TCP }))
    // the relay answers with a certificate of its own there
    expect(names({ ...FORM, system: 'databricks', behind: { systemId: ID, kind: 'https', signsIn: false } })).not.toContain('ca')
    expect(newBody({ ...FORM, behind: TCP, isPlain: true })).toEqual({ name: 'Sales', about: '', system: 'postgresql', way: 'password', settings: { database: 'shop', user: 'reads' }, secret: { password: ' a word ' }, relaySystemId: ID })
    expect(newBody({ ...FORM, ways: { postgresql: 'certificate' }, behind: SIGNED })).toEqual({ name: 'Sales', about: '', system: 'postgresql', way: 'password', settings: { database: 'shop' }, secret: {}, relaySystemId: ID })
    expect(newBody({ ...FORM, behind: TCP, certificateName: 'db.acme.test' }).settings).toEqual({ database: 'shop', user: 'reads', host: 'db.acme.test' })
  })

  test('one has to be chosen', () => {
    expect(wrongIn({ ...FORM, behind: NONE_CHOSEN }, null)).toEqual({ relaySystemId: 'web.data.wrong.relaySystemId' })
    expect(wrongIn({ ...FORM, behind: TCP }, null)).toEqual({})
    // one that the relay does not offer any more
    expect(wrongIn(formOf({ ...BEHIND, relay: { ...relay, isGone: true } }), { ...BEHIND, relay: { ...relay, isGone: true } })).toMatchObject({ relaySystemId: 'web.data.wrong.relaySystemId' })
  })

  test('nothing changed is nothing to send, though the platform wrote the address beside the rest', () => {
    expect([changedBody(formOf(BEHIND), BEHIND), changedBody(formOf(SIGNED_IN), SIGNED_IN)]).toEqual([null, null])
    expect(wrongIn(formOf(BEHIND), BEHIND)).toEqual({})
    expect(changedBody({ ...formOf(BEHIND), values: { ...FORM.values, user: 'other' } }, BEHIND)?.place).toMatchObject({ settings: { database: 'shop', user: 'other' }, relaySystemId: ID })
  })

  test('the password goes on only to the same machine of the same relay', () => {
    const moved = { ...BEHIND, relay: { ...relay, isChanged: true } }
    for (const [form, before] of [[{ ...formOf(BEHIND), behind: { ...TCP, systemId: OTHER } }, BEHIND], [formOf(moved), moved], [{ ...formOf(BEHIND), behind: null }, BEHIND], [{ ...formOf(CONNECTION), behind: TCP }, CONNECTION], [{ ...formOf(BEHIND), certificateName: 'other.acme.test' }, BEHIND]] as Array<[PlaceForm, DataConnection]>) {
      expect(keepsSecret(form, before)).toBe(false)
      expect(wrongIn(form, before)).toEqual({ password: 'web.data.wrong.secretAgain' })
      expect(changedBody({ ...form, secrets: { password: 'again' } }, before)?.place).toMatchObject({ secret: { password: 'again' }, relaySystemId: form.behind?.systemId ?? null })
    }
    expect(keepsSecret(formOf(BEHIND), BEHIND)).toBe(true)
    // where the relay signed in there never was one
    expect(wrongIn({ ...formOf(SIGNED_IN), behind: TCP, values: FORM.values }, SIGNED_IN)).toEqual({ password: 'web.data.wrong.missing' })
  })

  test('whose address changed is chosen again by saving it, and whoever may not change it sends its name alone', () => {
    const moved = { ...SIGNED_IN, relay: { ...SIGNED_IN.relay!, isChanged: true } }
    expect(changedBody(formOf(moved), moved)).toEqual({ expectedVersion: 3, place: { way: 'password', settings: { database: 'shop' }, relaySystemId: ID } })
    expect(changedBody({ ...formOf(moved), name: 'Shop' }, moved, true)).toEqual({ expectedVersion: 3, name: 'Shop' })
    expect(changedBody(formOf(moved), moved, true)).toBeNull()
  })

  test('what fits a kind can be chosen, unless the relay has it no more', () => {
    const one = (over: Partial<NetworkSystem>) => ({ id: ID, kind: 'tcp', signsIn: false, problem: null, ...over }) as NetworkSystem
    const systems = [one({}), one({ problem: 'gone' }), one({ problem: 'name_taken' }), one({ kind: 'postgres' }), one({ kind: 'postgres', signsIn: true }), one({ kind: 'https' }), one({ kind: 'https', signsIn: true }), one({ kind: 'http' })]
    const counted = Object.fromEntries(DATA_SYSTEMS.map((system) => [system, databasesOf({ systems }, system).length]))
    expect(counted).toEqual({ snowflake: 3, bigquery: 3, databricks: 3, redshift: 3, postgresql: 4, sqlserver: 2, salesforce: 3, sap: 3, servicenow: 3, dynamics: 3 })
  })
})

test('limits are read as people type them, and nothing outside of what the platform takes', () => {
  expect(['20', '0.001', '0,5', ' 100000 ', '٣'].map(gigabytesIn)).toEqual([20_000_000_000, 1_000_000, 500_000_000, 100_000_000_000_000, null])
  expect(['', '0', '0.0001', '100001', '-1', '1e3', 'x'].map(gigabytesIn)).toEqual([null, null, null, null, null, null, null])
  // a thousand and a half, or one and a half: nobody knows
  expect(['1,500', '1.500', '12,000', '1,5', '1500', '1.1250', '0.125'].map(gigabytesIn)).toEqual([null, null, null, 1_500_000_000, 1_500_000_000_000, 1_125_000_000, 125_000_000])
  expect(['1,500', '1.250', '1,5', '1500', '0,125'].map(priceIn)).toEqual([undefined, undefined, 1.5, 1500, 0.125])
  expect(['5', '60', '4', '61', '5.5', ''].map((typed) => countIn(typed, 5, 60))).toEqual([5, 60, null, null, null, null])
  expect(['1000000', '1000001', '20', '0'].map((typed) => countIn(typed, 1, 1_000_000))).toEqual([1_000_000, null, 20, null])
  expect(['', '6.25', '$5', '0', '10000', '10001', 'x', '-1'].map(priceIn)).toEqual([null, 6.25, 5, 0, 10_000, undefined, undefined, undefined])
})
