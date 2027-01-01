/**
 * Whoever copies an example of the settings file out of a page of docs/agents gets settings that the program takes (FIN-4, #2090). Each example is
 * laid over settings without a mistake, because a page shows only the lines that it is about.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { parseSettings, SettingsError } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

type Fields = Record<string, unknown>
const DOCS = join(import.meta.dir, '../../../../docs/agents')
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const over = (below: unknown, above: unknown): unknown =>
  isFields(below) && isFields(above) ? { ...below, ...Object.fromEntries(Object.entries(above).map(([name, value]) => [name, name in below ? over(below[name], value) : value])) } : above

const SOUND_ONES = parse(SOUND) as Fields & { areas: { finance: Fields } }
/** The parts of the file that a page shows without an area. A package has `models` too, a job of GitLab can be called `studio`, and the Helm chart has `boxes`. */
const PARTS: Readonly<Record<string, (value: Fields) => boolean>> = {
  models: (value) => 'connections' in value || 'areas' in value, studio: (value) => 'address' in value || 'key' in value, boxes: (value) => 'address' in value, checks: () => true, telemetry: () => true, encryptionKeys: () => true,
}
/** Connections as they stand in an area, `desk: { kind: app, … }`. The same names in `.nexgile-dev.yaml` have a `program` too. */
const isConnection = (value: unknown): boolean => isFields(value) && typeof value.kind === 'string' && isFields(value.settings) && !('program' in value)
const connectionsIn = (value: Fields): Fields | null => {
  const named = isConnection(value) ? { example: value } : isFields(value.connections) ? value.connections : value
  return Object.keys(named).length > 0 && Object.values(named).every(isConnection) ? named : null
}
const isOfTheFile = (value: Fields) => 'areas' in value || (Object.keys(value).length > 0 && Object.entries(value).every(([name, part]) => name in PARTS && (Array.isArray(part) || (isFields(part) && PARTS[name]!(part)))))

/** Every variable that an example names is there, with a value that fits its name. */
const env = new Proxy(ENV, { get: (known, name: string) => known[name] ?? (/DATABASE|DB|POSTGRES/.test(name) ? `postgres://program@db.example.com/${name.toLowerCase()}` : /SMTP|MAIL/.test(name) ? 'smtps://mail.example.com' : ENV.ENCRYPTION_KEY) })

const examplesOf = (text: string) => [...text.matchAll(/^( *)```ya?ml[^\n]*\n([\s\S]*?)^ *```/gm)].flatMap(([, indent, body], at) => {
  const written = body!.split('\n').map((line) => line.slice(indent!.length)).join('\n')
  let value: unknown
  try {
    value = parse(written)
  } catch {
    return [] // two files in one example, or only a piece of one
  }
  if (!isFields(value)) return []
  const connections = connectionsIn(value)
  return connections ? [{ at, value: { areas: { example: { connections, features: ['a2a', 'computers', 'connections', 'files', 'knowledge', 'outside_index', 'sealed_box', 'web', 'workbench'] } } } as Fields }] : isOfTheFile(value) ? [{ at, value }] : []
})

const pages = readdirSync(DOCS).filter((name) => name.endsWith('.md')).map((name) => ({ name, examples: examplesOf(readFileSync(join(DOCS, name), 'utf8')) })).filter(({ examples }) => examples.length > 0)

test('the examples are found', () => {
  expect(pages.length).toBeGreaterThan(30)
  expect(pages.flatMap(({ examples }) => examples).length).toBeGreaterThan(100)
})

test.each(pages)('$name: the program takes every example of the settings file', ({ examples }) => {
  const problems = examples.flatMap(({ at, value }) => {
    // an area can name a server of `checks` that another example of the page has
    let whole = examples.reduce<unknown>((all, { value: { checks } }) => (checks === undefined ? all : over(all, { checks })), SOUND_ONES) as Fields
    for (const name of ['studio', 'encryptionKeys', 'objects', 'mail']) if (name in value) whole = Object.fromEntries(Object.entries(whole).filter(([part]) => part !== name))
    const areas = Object.fromEntries(Object.entries((value.areas ?? {}) as Fields).map(([area, says]) => [area, over({ ...SOUND_ONES.areas.finance, name: area }, says ?? {})]))
    try {
      parseSettings(stringify(over(whole, { ...value, areas })), { folder: '/tmp', env })
      return []
    } catch (err) {
      if (!(err instanceof SettingsError)) throw err
      // the secrets, templates and languages of an example lie in files of the company, and "SHA256:…" stands for the key of its server
      return err.problems.filter(({ field, message }) => !/ENOENT|has no file/.test(message) && !field.endsWith('.host_key')).map(({ field, message }) => `example ${at + 1}: ${field} ${message}`)
    }
  })
  expect(problems).toEqual([])
})
