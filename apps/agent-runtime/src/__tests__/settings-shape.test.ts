/** The settings file in the report for whoever helps: our words stay, and nothing that the customer wrote comes through, whatever field it is in. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { shapeOf } from '../settings-shape.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

type Fields = Record<string, unknown>
const SOURCE = { folder: '/tmp', env: {} }
const DOCS = join(import.meta.dir, '../../../../docs/agents')
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every example of a settings file in the guides, which together have nearly every setting. */
const examples = readdirSync(DOCS).filter((name) => name.endsWith('.md')).flatMap((name) =>
  [...readFileSync(join(DOCS, name), 'utf8').matchAll(/^( *)```ya?ml[^\n]*\n([\s\S]*?)^ *```/gm)].flatMap(([, indent, body]) => {
    try {
      const value: unknown = parse(body!.split('\n').map((line) => line.slice(indent!.length)).join('\n'))
      return isFields(value) && ('areas' in value || 'models' in value) ? [{ name, value }] : []
    } catch {
      return [] // two files in one example, or only a piece of one
    }
  }),
)

test('our words, small numbers and times stay. Everything that somebody wrote is only what kind of thing it is', () => {
  const { written, areas } = shapeOf(parse(SOUND) as Fields, SOURCE)
  expect(areas).toEqual(['finance', 'sales'])
  expect(written).toEqual({
    address: '(an address with https)',
    listen: '127.0.0.1:0',
    database: { url: '(from a variable)', ownerUrl: '(from a variable)' },
    objects: { folder: '(a text)' },
    encryptionKeys: [{ id: '(a text)', key: '(from a variable)' }],
    signIn: { issuer: '(an address with https)', clientId: '(a text)', clientSecret: '(from a variable)' },
    mail: { folder: '(a text)' },
    studio: { address: '(an address with https)' },
    areas: {
      1: { name: '(a text)', timeZone: 'Europe/Berlin', roles: { administrator: { people: ['(a text)'] }, approver: { groups: ['(a text)'] }, 3: { groups: ['(a text)'] } } },
      2: { name: '(a text)', timeZone: 'America/New_York', roles: { administrator: { groups: ['(a text)'] } } },
    },
  })
})

test('a long list of names is one line with their number, and a list of something else is not', () => {
  const given = (people: string[], listen: string[]): Fields => ({ network: { noProxy: people, certificates: listen } })
  const names = Array.from({ length: 30 }, (_, at) => `acme-${at}.example`)
  expect(shapeOf(given(names, names.slice(0, 3)), SOURCE).written).toEqual({ network: { noProxy: '(30 texts)', certificates: ['(a text)', '(a text)', '(a text)'] } })
  const mixed = shapeOf(given([...names.slice(0, 4), '10m'], []), SOURCE).written
  expect(mixed).toEqual({ network: { noProxy: ['(a text)', '(a text)', '(a text)', '(a text)', '10m'], certificates: [] } })
})

test('the examples are found', () => expect(examples.length).toBeGreaterThan(100))

test('whatever stands in a field of any example, it does not come through', () => {
  // each text, each number and each name that is no setting is another one that nobody else has
  const marked: string[] = []
  const mark = (value: unknown): unknown => {
    if (typeof value === 'string') return marked[marked.push(`acme ${marked.length} canary`) - 1]
    if (typeof value === 'number') return 4_915_112_345_678
    if (Array.isArray(value)) return value.map(mark)
    return isFields(value) ? Object.fromEntries(Object.entries(value).map(([key, below]) => [key, mark(below)])) : value
  }
  for (const { name, value } of examples) {
    const text = JSON.stringify(shapeOf(mark(value) as Fields, SOURCE).written)
    expect([name, /acme|canary|49151/.exec(text)?.[0]]).toEqual([name, undefined])
  }
  expect(marked.length).toBeGreaterThan(900)
})

test('a name of an area, a connection, a group or a key is a number. An area has the same one everywhere', () => {
  const { written } = shapeOf(
    {
      areas: { acme: { connections: { 'acme-desk': { kind: 'http' } }, budgets: { 'acme-month': { per: 'month' } } }, other: {} },
      models: { connections: { 'acme-models': { kind: 'anthropic', model: 'acme-large' } }, areas: { other: { main: 'acme-models' }, acme: { main: 'acme-models' } } },
    },
    SOURCE,
  )
  expect(JSON.stringify(written)).not.toContain('acme')
  expect(written).toMatchObject({ areas: { 1: { connections: { 1: { kind: 'http' } }, budgets: { 1: { per: 'month' } } }, 2: {} }, models: { connections: { 1: { kind: 'anthropic' } } } })
  expect(Object.keys((written as { models: { areas: Fields } }).models.areas).sort()).toEqual(['1', '2'])
})

describe('what is wrong in the file', () => {
  const problemsOf = (text: string) => {
    const source = { ...SOURCE, env: ENV }
    const { say } = shapeOf(parse(text) as Fields, source)
    try {
      parseSettings(text, source)
    } catch (err) {
      if (err instanceof SettingsError) return err.problems.map(say)
      throw err
    }
    return []
  }

  test('keeps its field and its line, and the setting that was meant', () => {
    expect(problemsOf(SOUND.replace('  ownerUrl:', '  conections: 20\n  ownerUrl:'))).toEqual([{ field: 'database.(no setting 2)', line: 6, message: 'is not a setting. Do you mean "connections"?' }])
    expect(problemsOf(SOUND.replace('timeZone: America/New_York', 'timeZone: Mars/Base'))).toEqual([{ field: 'areas.2.timeZone', line: 29, message: 'is not a time zone such as Europe/Berlin or UTC' }])
  })

  test('has no name of theirs, not in the field and not in the message', () => {
    const wrong = SOUND.replace('{ env: DB_URL }', '{ env: ACME_DATABASE }').replace('  finance:', '  acme-finance:').replace('    roles:\n', '    features: [acme-part]\n    connections:\n      acme-desk: { kind: acme-kind, settings: { acme: 1 } }\n    roles:\n').replace('mail:\n  folder: ./mail', 'mail:\n  smtp: { url: smtps://acme:acme@mail.acme.example, from: Acme }')
    const problems = problemsOf(`${wrong}acme-secret: 1\n`)
    expect(problems.length).toBeGreaterThan(4)
    expect(JSON.stringify(problems)).not.toMatch(/acme/i)
    expect(problems.map(({ field }) => field)).toContain('areas.1.connections.1.kind')
  })
})

test('a file with very much in it, or with a thing inside itself, does not stop the report', () => {
  const many = Object.fromEntries(Array.from({ length: 400 }, (_, at) => [`area-${at}`, { name: 'x', timeZone: 'UTC' }]))
  const { written, areas } = shapeOf({ areas: many }, SOURCE)
  expect(areas).toHaveLength(400)
  expect(Object.keys((written as { areas: Fields }).areas)).toHaveLength(26)
  let deep: unknown = 'end'
  for (let depth = 0; depth < 5_000; depth++) deep = { models: deep }
  expect(JSON.stringify(shapeOf({ models: deep }, SOURCE).written).length).toBeLessThan(2_000)
})
