/** The numbers of the settings that a rule of a set for a standard asks for (GRD-1): each counted from settings as somebody writes them. */
import { expect, test } from 'bun:test'
import { AREA_FACT_IDS } from '@nexgile/agent-spec/content-rules'
import { factsOfSettings, plainLines } from '../area-proofs.ts'
import type { AreaFeature } from '../features.ts'
import { parseSettings } from '../settings.ts'
import { DEVELOPMENT, ENV, SOUND } from './sound-settings.ts'

const read = (text: string, env: Record<string, string> = {}) => parseSettings(text, { folder: '/tmp', env: { ...ENV, ...env } })
const add = (text: string, sound = SOUND) => sound.replace('areas:\n', `${text}\nareas:\n`)
const finance = (text: string, features: AreaFeature[] = []) => SOUND.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n${features.length > 0 ? `    features: [${features.join(', ')}]\n` : ''}${text}`)
/** The database of the example goes over a network without a certificate that is checked. */
const SAFE = { DB_URL: 'postgres://program:hidden-word@db.example.com/agents?sslmode=verify-full' }

test('lines that are not encrypted: each kind counts once, and this machine is no network', () => {
  const lines = (text = SOUND, env: Record<string, string> = SAFE) => plainLines(read(text, env))
  expect(lines()).toBe(0)
  for (const [address, plain] of [
    ['postgres://p:x@db.example.com/a', 1], ['postgres://p:x@db.example.com/a?sslmode=disable', 1], ['postgres://p:x@10.0.0.7:5432/a?sslmode=prefer', 0], ['postgres://p:x@db.example.com/a?sslmode=require', 0],
    ['postgres://p:x@localhost/a', 0], ['postgres://p:x@127.0.0.1:5432/a', 0], ['postgres://p:x@[::1]/a', 0],
  ] as const) expect([address, lines(SOUND, { DB_URL: address })]).toEqual([address, plain])
  // where people open it
  expect(lines(SOUND.replace('https://tools.example.com', 'http://localhost:4150'))).toBe(0)
  // mail: "smtps:" begins with it, "smtp:" only when somebody insists
  const mail = (url: string, more = '') => lines(SOUND.replace('  folder: ./mail\n', `  smtp: { url: { env: SMTP }, from: agents@acme.test${more} }\n`), { ...SAFE, SMTP: url })
  expect([mail('smtp://mail.example.com'), mail('smtps://mail.example.com'), mail('smtp://localhost:1025', ', requireTls: false'), mail('smtps://mail.example.com', ', requireTls: false')]).toEqual([0, 0, 0, 0])
  expect(mail('smtp://mail.example.com', ', requireTls: false')).toBe(1)
  // the record and the telemetry, in the same closed network
  expect(lines(add('telemetry:\n  record: { url: http://collector:4318/in, requireTls: false }\n  openTelemetry: { url: http://collector:4318, requireTls: false }'))).toBe(2)
  expect(lines(add('telemetry:\n  record: { url: http://127.0.0.1:4318/in, requireTls: false }\n  openTelemetry: { url: https://otel.example.com }'))).toBe(0)
})

test('what the settings say is told as numbers', () => {
  const facts = (text: string, id = 'finance') => factsOfSettings(read(text, SAFE), id)
  expect(facts(SOUND)).toEqual({ session_hours: 12, idle_minutes: null, plain_lines: 0, record_copies: 0, record_stream: 0, alerts_on: 0, budgets_on: 0, files_unscanned: 0, network_limited: 0, class_rules: 0 })
  for (const fact of Object.keys(facts(SOUND))) expect(AREA_FACT_IDS as readonly string[]).toContain(fact)
  expect(facts(SOUND.replace('  clientId: agents\n', '  clientId: agents\n  sessionHours: 8\n  idleMinutes: 15\n'))).toMatchObject({ session_hours: 8, idle_minutes: 15 })
  expect(facts(add('record:\n  copies: { folder: ./copies }\ntelemetry:\n  record: { file: ./record.jsonl }'))).toMatchObject({ record_copies: 1, record_stream: 1 })
  // nobody signs in while a developer tries it
  expect(factsOfSettings(read(DEVELOPMENT, { DB_URL: 'postgres://p:x@localhost/a' }), 'development')).toMatchObject({ session_hours: null, idle_minutes: null, plain_lines: 0 })
  expect(facts(SOUND, 'an-area-that-is-gone')).toMatchObject({ alerts_on: 0, budgets_on: 0, files_unscanned: 0 })
})

test('files that nobody looks at for viruses count only where people can hand in files', () => {
  const facts = (features: AreaFeature[]) => factsOfSettings(read(finance('', features), SAFE), 'finance').files_unscanned
  expect([facts([]), facts(['files']), facts(['knowledge'])]).toEqual([0, 1, 1])
})

test('rules for classes: those that hold in the area now, and none without the part', () => {
  const settings = read(finance("    content: { classes: [{ scheme: pspf, rules: [{ from: protected, systems: [] }, { from: secret, systems: [] }] }] }\n", ['organization_rules']), SAFE)
  expect([factsOfSettings(settings, 'finance').class_rules, factsOfSettings(settings, 'sales').class_rules, factsOfSettings(settings, 'finance', { alerts: {}, limits: 0, classes: 5 }).class_rules]).toEqual([2, 0, 5])
})

test('alerts and limits: what holds in the area now, and what the file says while nobody asks for now', () => {
  const settings = read(finance('', ['alerts', 'budgets']), SAFE)
  const now = { alerts: { failed: { on: true }, slow: { on: false }, cost: { on: true } }, limits: 2, classes: 3 }
  expect(factsOfSettings(settings, 'finance', now)).toMatchObject({ alerts_on: 2, budgets_on: 2 })
  expect(factsOfSettings(settings, 'finance', { alerts: {}, limits: 0, classes: 0 })).toMatchObject({ alerts_on: 0, budgets_on: 0 })
  // a unit in Studio limits an area that has none of its own, also without the part
  expect(factsOfSettings(settings, 'sales', now)).toMatchObject({ alerts_on: 0, budgets_on: 2 })
  expect(factsOfSettings(settings, 'sales')).toMatchObject({ alerts_on: 0, budgets_on: 0 })
})
