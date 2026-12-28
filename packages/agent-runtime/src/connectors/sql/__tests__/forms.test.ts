import { expect, test } from 'bun:test'
import { databaseForms } from '../forms.ts'
import { secretOf } from '../secret.ts'
import { settingsProblem, SqlSettingsSchema } from '../settings.ts'
import { SYSTEMS } from '../systems.ts'

const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----'
const FILLED: Record<string, unknown> = { host: 'db.acme.test', port: 5000, database: 'orders', user: 'reads', tls: 'verify', ca: PEM, time_zone: 'Europe/Berlin', at_once: 3, person_setting: 'app.person' }

test('there is a form for every system, and one that is filled in is right', () => {
  const forms = databaseForms()
  expect(forms.map(({ system }) => system).sort()).toEqual(Object.keys(SYSTEMS).sort() as never)
  for (const { system, title, fields, signIn } of forms) {
    expect(title).toBe(SYSTEMS[system].title)
    for (const { way, secret } of signIn) {
      const settings = { system, ...(way !== 'password' && { sign_in: way }), ...Object.fromEntries(fields.map(({ name }) => [name, FILLED[name]])) }
      expect({ system, way, problem: settingsProblem(settings) }).toEqual({ system, way, problem: null })
      const given = secret.length === 1 ? 'a password' : JSON.stringify(Object.fromEntries(secret.map(({ name, isLong }) => [name, isLong ? PEM : 'x'])))
      expect(secretOf(SqlSettingsSchema.parse(settings), given).password).toBe(secret.length === 1 ? 'a password' : 'x')
      // the parts that are asked for are enough
      const least = Object.fromEntries(secret.filter(({ isRequired }) => isRequired).map(({ name, isLong }) => [name, isLong ? PEM : 'x']))
      if (secret.length > 1) expect(secretOf(SqlSettingsSchema.parse(settings), JSON.stringify(least)).password).toBe('')
    }
    const least = { system, ...Object.fromEntries(fields.filter(({ isRequired }) => isRequired).map(({ name }) => [name, FILLED[name]])) }
    expect(settingsProblem(least)).toBeNull()
  }
})

test('the form of Oracle', () => {
  const oracle = databaseForms().find(({ system }) => system === 'oracle')!
  expect(oracle).toMatchObject({ title: 'Oracle', port: 2484, signIn: [{ way: 'password', secret: [{ name: 'password', isRequired: true, isLong: false }] }, { way: 'wallet', secret: [{ name: 'wallet', isRequired: true, isLong: true }, { name: 'wallet_password' }, { name: 'password' }] }] })
  expect(oracle.fields.map(({ name, type, isRequired }) => `${name} ${type}${isRequired ? ' !' : ''}`)).toEqual(['host text !', 'port number', 'database text !', 'user text !', 'tls choice', 'ca long_text', 'time_zone text', 'at_once number'])
  expect(oracle.fields.find(({ name }) => name === 'at_once')).toMatchObject({ least: 1, most: 50 })
})
