/** The settings and connection files in docs/agents are copied by administrators: the program has to read each of them as it stands there. */
import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { httpSettingsProblem } from '@nexgile/agent-runtime/connectors/http'
import { settingsProblem as sqlSettingsProblem } from '@nexgile/agent-runtime/connectors/sql'
import { writeText } from '@nexgile/agent-spec/file-templates'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { parseBoxesSettings } from '../boxes-settings.ts'
import { openConnectionFile } from '../connection-file.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { DEVELOPMENT, ENV, SOUND } from './sound-settings.ts'

type Group = Record<string, unknown>
const isGroup = (value: unknown): value is Group => typeof value === 'object' && value !== null && !Array.isArray(value)
const PAGES = join(import.meta.dir, '../../../../docs/agents')
const SETTINGS = ['address', 'listen', 'database', 'objects', 'encryptionKeys', 'signIn', 'mail', 'studio', 'areas', 'network', 'models', 'releases', 'telemetry', 'record', 'secrets', 'checks', 'development']

/** Pages whose YAML is for something else: a package, and the build server of a company. */
const OTHERS = ['package-format.md', 'build-server.md']
/** Each YAML block of the pages with its place. "..." stands for what a page leaves out. */
const blocks = readdirSync(PAGES)
  .filter((name) => name.endsWith('.md') && !OTHERS.includes(name))
  .flatMap((name) => {
    const page = readFileSync(join(PAGES, name), 'utf8')
    return [...page.matchAll(/^( *)```yaml\n([\s\S]*?)^ *```/gm)].map((found) => ({ at: `${name}:${page.slice(0, found.index).split('\n').length}`, text: found[2]!.replace(/^ *\.\.\.$/m, '') }))
  })
const read = (text: string): unknown => {
  try {
    return parse(text)
  } catch {
    // a block that shows two files
    return null
  }
}
/** Objects of Kubernetes, and values of the chart whose first name is also one of a setting. */
const isForCluster = ({ apiVersion, network }: Group): boolean => apiVersion !== undefined || (isGroup(network) && ('dns' in network || 'targets' in network))
const groups = blocks.map(({ at, text }) => ({ at, value: read(text) })).filter((one): one is { at: string; value: Group } => isGroup(one.value) && !isForCluster(one.value))

let folder = ''
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'settings-in-pages-'))
  // the language of files.md that does not come with the program
  mkdirSync(join(folder, 'languages'))
  writeFileSync(join(folder, 'languages/fra.traineddata'), 'made up')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const merged = (whole: unknown, part: unknown): unknown =>
  isGroup(whole) && isGroup(part) ? { ...whole, ...Object.fromEntries(Object.entries(part).map(([name, value]) => [name, name in whole ? merged(whole[name], value) : value])) } : part

const releaseKey = (): string => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) as string
/** The letter head and the slides of a company. */
const LOOKS: Record<string, () => Uint8Array> = {
  word: () => wordFile({ body: p('Acme') + p('{{free text}}') }),
  powerPoint: () => {
    const slides = writeText('pptx', '# Example', { timeZone: 'UTC' })
    if (!slides.ok) throw new Error(slides.message)
    return slides.bytes
  },
}
let files = 0
/** The same with files that are there, and with a word where a page says what to put in. */
function filled(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(filled)
  if (typeof value === 'string') return value.replace(/<tenant id>|<id of the application>|^…$/, 'made-up').replace('<43 signs>', 'A'.repeat(43))
  if (!isGroup(value)) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => {
    // `fileSizes.file` is a number of MB
    const isFile = (name === 'file' || name === 'tokenFile') && typeof one !== 'number'
    if (!isFile && name !== 'certificates' && !(name in LOOKS)) return [name, filled(one)]
    const path = join(folder, String(++files))
    if (name in LOOKS) {
      writeFileSync(path, LOOKS[name]!())
      return [name, path]
    }
    writeFileSync(path, !isFile ? '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n' : String(one).endsWith('.pub') ? releaseKey() : 'hidden-word-of-the-made-up-company')
    return [name, isFile ? path : [path]]
  }))
}

/** What stands in the variable of a page, by its name. */
function valueOf(name: string): string {
  if (ENV[name]) return ENV[name]
  if (name.includes('ENCRYPTION')) return new Bun.CryptoHasher('sha256').update(name).digest('base64')
  if (name.includes('DATABASE')) return ENV.DB_URL!.replace(/agents$/, name.includes('TEST') ? 'tests' : 'agents')
  if (name.includes('MAIL')) return 'smtps://user:hidden-word@mail.example.com'
  return name === 'WORKER_KEY' ? `nxr_${'a'.repeat(43)}` : 'hidden-word'
}
const env = Object.fromEntries([...new Set(blocks.flatMap(({ text }) => [...text.matchAll(/env: ([A-Z0-9_]+)/g)].map(([, name]) => name!))), ...Object.keys(ENV)].map((name) => [name, valueOf(name)]))

/** Only some areas have a name and an administrator in the pages. */
const areaOf = (area: unknown): unknown => merged({ name: 'An area', timeZone: 'Europe/Berlin', roles: { administrator: { people: ['owner@acme.test'] } } }, area)

/** A block as its files: two of them have their names above or `---` between them, and a line that shows another way has a word that was there already. */
function filesIn(text: string): string[] {
  const indent = /^ */.exec(text)![0].length
  const lines = text.split('\n').map((line) => line.slice(indent))
  const parts: string[][] = [[]]
  let keys = new Set<string>()
  for (const line of lines) {
    const key = /^[^\s#-][^:]*(?=:)/.exec(line)?.[0]
    if (line === '---' || /^# \S+\.ya?ml\b/.test(line) || (key !== undefined && keys.has(key))) {
      parts.push([])
      keys = new Set()
    }
    if (line === '---') continue
    if (key !== undefined) keys.add(key)
    parts.at(-1)!.push(line)
  }
  return parts.map((part) => part.join('\n'))
}
/** "{ de: Konto, das wir meinen }" is a text that ends at the comma, and a name without a value. */
const cutIn = (value: unknown): string[] => Array.isArray(value) ? value.flatMap(cutIn) : isGroup(value) ? Object.entries(value).flatMap(([name, one]) => [...(one === null && name.includes(' ') ? [name] : []), ...cutIn(one)]) : []

describe('docs/agents', () => {
  test.each(readdirSync(PAGES).filter((name) => name.endsWith('.md')))('%s: each example in YAML can be read, and no text in it is cut at a comma', (name) => {
    const wrong = [...readFileSync(join(PAGES, name), 'utf8').matchAll(/^( *)```ya?ml[^\n]*\n([\s\S]*?)^ *```/gm)].flatMap(([, , text]) => filesIn(text!.replace(/^ *\.\.\.$/m, '').replaceAll(', ... }', ' }'))).flatMap((file) => {
      try {
        return cutIn(parse(file))
      } catch (err) {
        return [`${(err as Error).message.split('\n')[0]} ${file.slice(0, 200)}`]
      }
    })
    expect(wrong).toEqual([])
  })

  /** Some pages show only the connections of an area. */
  const isConnections = (value: Group): boolean => Object.values(value).every((one) => isGroup(one) && 'kind' in one && 'settings' in one)
  const settings = groups.flatMap(({ at, value }) => (isConnections(value) ? [{ at, value: { areas: { example: { features: ['connections', 'files', 'knowledge', 'outside_index'], connections: value } } } as Group }] : Object.keys(value).every((name) => SETTINGS.includes(name)) ? [{ at, value }] : []))
  test('has the connection of a ready system on many pages', () => expect(groups.filter(({ value }) => isConnections(value) && Object.values(value).some((one) => (one as Group).kind === 'app')).length).toBeGreaterThan(10))
  /** An area names services that another block of the same page describes. */
  const servicesOf = (at: string): Group => settings.filter((one) => 'checks' in one.value && one.at.split(':')[0] === at.split(':')[0]).reduce((all, { value }) => merged(all, { checks: value.checks }) as Group, {})
  test('has settings on many pages', () => expect(settings.length).toBeGreaterThan(20))
  test.each(settings.map(({ at, value }) => [at, value] as const))('%s: the program takes these settings', (at, value) => {
    // one of several kinds takes the place of the one in the sound settings
    const sound = Object.entries(parse(value.development ? DEVELOPMENT : SOUND) as Group).filter(([name]) => !(name in value && ['objects', 'mail', 'development'].includes(name)))
    const whole = filled(merged(merged(Object.fromEntries(sound), servicesOf(at)), isGroup(value.areas) ? { ...value, areas: Object.fromEntries(Object.entries(value.areas).map(([id, area]) => [id, areaOf(area)])) } : value))
    let problems: unknown = []
    try {
      parseSettings(stringify(whole), { folder, env, file: join(folder, 'runtime.yaml') })
    } catch (err) {
      if (!(err instanceof SettingsError)) throw err
      problems = err.problems.map(({ field, message }) => `${field} ${message}`)
    }
    expect(problems).toEqual([])
  })

  const connections = groups.filter(({ value }) => 'settings' in value && ('secret' in value || 'password' in value))
  test('has the file of a connection for each kind of system', () => expect([...new Set(connections.map(({ value }) => value.kind ?? 'sql'))].sort()).toEqual(['app', 'git', 'http', 'mcp', 'servicenow', 'sharepoint', 'sql']))
  test.each(connections.map(({ at, value }) => [at, value] as const))('%s: "check-map" and "try-read" take this file', (_, value) => {
    const path = join(folder, 'connection.yaml')
    writeFileSync(path, stringify(filled(value)))
    expect(openConnectionFile(path, env).kind).toBe((value.kind ?? 'sql') as never)
  })

  const single = groups.filter(({ value }) => 'kind' in value)
  test('has one connection of an area alone on many pages', () => expect(single.length).toBeGreaterThan(8))
  test.each(single.map(({ at, value }) => [at, value] as const))('%s: an area takes this connection', (_, value) => {
    const whole = filled(merged(parse(SOUND), { areas: { finance: { features: ['computers', 'connections', 'files', 'web', 'workbench'], connections: { example: value } } } }))
    expect(() => parseSettings(stringify(whole), { folder, env })).not.toThrow()
  })

  const databases = groups.filter(({ value }) => 'system' in value)
  test('has the settings of each kind of database', () => expect(new Set(databases.map(({ value }) => value.system)).size).toBeGreaterThan(11))
  test.each(databases.map(({ at, value }) => [at, value] as const))('%s: the connection of a database takes these settings', (_, value) => {
    // a page can show one line of them, and it has "…" for the rest of a number
    const usual = Object.keys(value).length > 2 ? {} : { host: 'db.example.com', database: 'sales', user: 'agent_reader' }
    expect(sqlSettingsProblem({ ...usual, ...Object.fromEntries(Object.entries(value).map(([name, one]) => [name, typeof one === 'string' ? one.replace('…', 'x') : one])) })).toBeNull()
  })

  const boxes = groups.filter(({ value }) => 'image' in value && 'listen' in value)
  const onOneMachine = groups.filter(({ value }) => ['browser', 'workbenches'].some((name) => isGroup(value[name]) && ('image' in value[name] || 'images' in value[name])))
  test('has the file for the service of the sealed boxes, with a browser and with workbenches', () => expect([boxes.length, onOneMachine.length]).toEqual([1, 2]))
  test.each([...boxes, ...onOneMachine].map(({ at, value }) => [at, value] as const))('%s: the service of the sealed boxes takes this', (_, value) => {
    const text = stringify({ ...boxes[0]!.value, key: { env: 'BOXES_KEY' }, ...('listen' in value ? {} : value) }).replaceAll('sha256:…', `sha256:${'a'.repeat(64)}`)
    expect(() => parseBoxesSettings(text, { folder, env: { BOXES_KEY: 'a1'.repeat(32) } })).not.toThrow()
  })

  const signIns = groups.filter(({ at, value }) => at.startsWith('sign-ins.md') && 'sign_in' in value)
  test('shows each way to sign in over HTTP that needs more than a word', () => expect(signIns.map(({ value }) => Object.keys(value.sign_in as Group)[0]!)).toEqual(['signed_token', 'oauth', 'aws', 'signed_body', 'soap_header']))
  test.each(signIns.map(({ at, value }) => [at, value] as const))('%s: a connection takes this way to sign in', (_, value) => expect(httpSettingsProblem({ url: 'https://yardly.example.com', ...value })).toBeNull())
})
