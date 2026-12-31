/** WIS-4: the form of a connection, for each kind of database and each way to sign in. */
import { describe, expect, test } from 'bun:test'
import { DATA_FORMS, DATA_SHOWN, DATA_CHECKS, DATA_QUESTION_STATES, DATA_REASONS, DATA_SYSTEMS, type DataConnection } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { fieldKey, hintKey } from '../ConnectDialog'
import { countIn, gigabytesIn, priceIn } from '../LimitsCard'
import { changedBody, EMPTY_FORM, fieldsOf, formOf, keepsSecret, newBody, wayOf, wrongIn, type PlaceForm } from '../place-form'
import { wrongKey } from '../words'

const words = en as Readonly<Record<string, string>>
const FORM: PlaceForm = { ...EMPTY_FORM, name: ' Sales ', system: 'postgresql', values: { host: 'db.acme.test', port: '', database: 'shop', user: 'reads' }, secrets: { password: ' a word ' } }
const CONNECTION = { name: 'Sales', about: '', system: 'postgresql', settings: { host: 'db.acme.test', database: 'shop', user: 'reads', sign_in: 'password' }, secretSetAt: '2026-12-31T10:00:00.000Z', version: 3, relay: null } as unknown as DataConnection
const edit = (change: Partial<PlaceForm>): PlaceForm => ({ ...formOf(CONNECTION), ...change })

describe('every field of every form', () => {
  const all = DATA_SYSTEMS.flatMap((system) => DATA_FORMS[system].ways.map(({ way }) => ({ system, way })))
  test.each(all)('$system with $way is asked for once, and has its words', ({ system, way }) => {
    const { place, signIn, secret, more } = fieldsOf({ system, ways: { [system]: way } })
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

test('limits are read as people type them, and nothing outside of what the platform takes', () => {
  expect(['20', '0.001', '0,5', ' 100000 ', '٣'].map(gigabytesIn)).toEqual([20_000_000_000, 1_000_000, 500_000_000, 100_000_000_000_000, null])
  expect(['', '0', '0.0001', '100001', '-1', '1e3', 'x'].map(gigabytesIn)).toEqual([null, null, null, null, null, null, null])
  expect(['5', '60', '4', '61', '5.5', ''].map((typed) => countIn(typed, 5, 60))).toEqual([5, 60, null, null, null, null])
  expect(['', '6.25', '$5', '0', '10000', '10001', 'x', '-1'].map(priceIn)).toEqual([null, 6.25, 5, 0, 10_000, undefined, undefined, undefined])
})
