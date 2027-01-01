/**
 * Somebody writes a settings file by hand, or copies half of it, and makes the mistakes that everybody makes. What the program cannot read, it
 * says with the field that was meant. What it can read and is hardly meant, `check` and the log say (#2215).
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { jsonLog } from '../log.ts'
import { main } from '../main.ts'
import { parseSettings, readSettings, sayProblem, SettingsError } from '../settings.ts'
import { doubtsIn } from '../settings-doubts.ts'
import { settingsFilePart } from '../settings-file-part.ts'
import { nearest } from '../settings-names.ts'
import { ENV, SOUND } from './sound-settings.ts'

const CONNECTED = SOUND.replace('      finance-lead: { groups: [finance-leads] }\n', `$&    features: [connections]
    connections:
      ledger: { kind: http, settings: { url: https://ledger.example.com, sign_in: { oauth: { token_url: https://sign-in.example.com/token, client_id: agents } } }, secret: { env: LEDGER } }
`)
const WITH_KEY = { ...ENV, LEDGER: 'hidden-word' }
const change = (from: string, to: string, text = CONNECTED): string => {
  expect(text).toContain(from)
  return text.replace(from, () => to)
}
const problems = (text: string, env: Record<string, string> = WITH_KEY): string[] => {
  try {
    parseSettings(text, { folder: tmpdir(), env })
    return []
  } catch (err) {
    if (!(err instanceof SettingsError)) throw err
    return err.problems.map(sayProblem)
  }
}
const doubts = (text: string, env: Record<string, string> = WITH_KEY): string[] => {
  expect(problems(text, env)).toEqual([])
  return doubtsIn(text, { folder: tmpdir(), env }).map(sayProblem)
}

describe('what cannot be read', () => {
  test.each([
    ['a name in the other way of writing', 'timeZone: Europe/Berlin', 'timezone: Europe/Berlin', 'areas.finance.timezone (line 22): is not a setting. Do you mean "timeZone"?'],
    ['one with a line between its words', 'clientId: agents', 'client_id: agents', 'signIn.client_id (line 13): is not a setting. Do you mean "clientId"?'],
    ['one that stands alone at the left', 'studio:', 'studios:', 'studios (line 17): is not a setting. Do you mean "studio"?'],
    ['one below a way to sign in', 'token_url', 'tokenUrl', 'areas.finance.connections.ledger.settings.sign_in.oauth.tokenUrl (line 29): is not a setting. Do you mean "token_url"?'],
    ['one that is far from every other', 'clientId: agents', 'clientId: agents\n  colour: red', 'signIn.colour (line 14): is not a setting'],
  ])('%s is told with the name that was meant', (_, from, to, says) => expect(problems(change(from, to))).toContain(says))

  test('another kind of connection has names that would only mislead', () => {
    expect(problems(change('url: https://ledger.example.com', 'url: https://ledger.example.com, site: x'))).toEqual(['areas.finance.connections.ledger.settings.site (line 29): is not a setting'])
  })

  test('a field with nothing behind it, one of several ways with a hole, and words that are none of those possible', () => {
    expect(problems(change('clientId: agents', 'clientId:'))).toEqual(['signIn.clientId (line 13): has nothing behind it, and has to be a text'])
    expect(problems(change(', client_id: agents', ''))).toEqual(['areas.finance.connections.ledger.settings.sign_in.oauth.client_id (line 29): is missing'])
    expect(problems(change('sign_in: { oauth:', 'sign_in: { oath:'))[0]).toContain('sign_in (line 29): Say how the Runtime signs in')
    expect(problems(change('    name: Sales\n', '    name: Sales\n    content: { places: { to_model: { email: hidden-word } } }\n'))).toEqual(['areas.sales.content.places.to_model.email (line 32): has to be one of "let_through", "note", "hide", "ask", "refuse"'])
  })

  test('no mistake ends in an error of the program itself', () => {
    const testIs = (test: string) => change('secret: { env: LEDGER }', `secret: { env: LEDGER }, test: ${test}`)
    expect(problems(testIs('{ worlds: "not an address", system: ledgerly }')).join()).toContain('ledger.test.worlds (line 29): is not the address at which such systems are made')
    const app = change('{ kind: http,', '{ kind: app, events: { secret: { env: "A B" } },').replace(/settings: \{ url.*\}, secret/, 'settings: { app: notion, actions: all, sign_in: key }, secret')
    expect(problems(app).join()).toContain('ledger.events.secret')
    const sites = change('{ kind: http,', '{ kind: document_system,').replace(/settings: \{ url.*\}, secret/, 'settings: { system: sharepoint, tenant: a, client_id: b, sign_in: key, sites: [legal, "https://example.sharepoint.com/sites/legal", "https://example.sharepoint.com/sites/legal"] }, secret')
    expect(problems(sites).map((said) => said.replace(/ \(line.*/, ''))).toEqual(expect.arrayContaining(['areas.finance.connections.ledger.settings.sites.0', 'areas.finance.connections.ledger.settings.sites.2']))
  })

  test('a secret says what slipped into it, and never what it is', () => {
    const key = ENV.ENCRYPTION_KEY!
    for (const [value, says] of [[`"${key}"`, 'has quotation marks around it, and they are a part of it'], [`${key} `, 'begins or ends with a space'], [`\ufeff${key}`, 'has a sign in it that nobody sees (U+FEFF)'], ['<32 bytes as base64>', 'is still what stood in the example']]) {
      const [said, ...more] = problems(CONNECTED, { ...WITH_KEY, ENCRYPTION_KEY: value! })
      expect([said, more]).toEqual([`encryptionKeys.0.key (line 10): is not 32 random bytes as base64: make it with "openssl rand -base64 32". What is there ${says}`, []])
    }
  })

  test('a secret that was made with "echo" works in a variable as in a file', () => {
    const env = { ...WITH_KEY, ENCRYPTION_KEY: `${ENV.ENCRYPTION_KEY}\n`, CLIENT_SECRET: 'hidden-word\r\n' }
    expect(doubts(CONNECTED, env)).toEqual([])
    expect(parseSettings(CONNECTED, { folder: tmpdir(), env }).signIn!.clientSecret).toBe('hidden-word')
    expect(problems(CONNECTED, { ...WITH_KEY, CLIENT_SECRET: '\n' })).toEqual(['signIn.clientSecret (line 14): the variable "CLIENT_SECRET" is not set in the environment'])
  })
})

describe('what can be read and is hardly meant', () => {
  test('a file without a mistake has nothing of it', () => expect(doubts(CONNECTED)).toEqual([]))

  const LEADS = 'groups: [finance-leads] }\n      finance-lead'
  test.each([
    ['a space at the end of a group', LEADS, LEADS.replace('finance-leads', '"finance-leads "'), 'areas.finance.roles.approver.groups.0 (line 25): begins or ends with a space'],
    ['a space of another width in it', LEADS, LEADS.replace('finance-leads', '"finance\u00a0leads"'), 'areas.finance.roles.approver.groups.0 (line 25): has a space in it that is not the one of the keyboard'],
    ['a sign that nobody sees', LEADS, LEADS.replace('finance-leads', '"finance-leads\u200b"'), 'areas.finance.roles.approver.groups.0 (line 25): has a sign in it that nobody sees (U+200B). Take it out: it came along when somebody copied this'],
    ['a line break at the end of a name', 'clientId: agents', 'clientId: |\n    agents', 'signIn.clientId (line 13): ends with a line break: write it on one line'],
    ['quotation marks that a template has put there', 'clientId: agents', `clientId: '"agents"'`, 'signIn.clientId (line 13): has quotation marks inside its quotation marks, and they are a part of it'],
    ['a role that is nearly one of the Runtime', 'approver:', 'aprover:', 'areas.finance.roles.aprover (line 25): is a role of its own, which only a package can ask for. If you mean the role of the Runtime, write "approver"'],
  ])('%s', (_, from, to, says) => expect(doubts(change(from, to))).toEqual([says]))

  test('a variable that is not set where a connection needs it, and a file that is not there', () => {
    expect(doubts(CONNECTED, ENV)).toEqual(['areas.finance.connections.ledger.secret (line 29): the variable "LEDGER" is not set in the environment'])
    expect(doubts(change('{ env: LEDGER }', '{ file: ./no-such-file }'))).toEqual(['areas.finance.connections.ledger.secret (line 29): the file "./no-such-file" is not there'])
  })

  test('what slipped into a secret that is a text of any kind, without a word of it', () => {
    for (const [value, says] of [['"hidden-word"', 'has quotation marks around it, and they are a part of it'], ["'hidden-word'", 'has quotation marks around it, and they are a part of it'], [' hidden-word', 'begins or ends with a space'], ['<client secret>', 'is still what stood in the example']]) {
      expect(doubts(CONNECTED, { ...WITH_KEY, CLIENT_SECRET: value! })).toEqual([`signIn.clientSecret (line 14): the variable "CLIENT_SECRET" ${says}`])
    }
    // the lines of a private key, and a quotation mark that belongs to a password
    for (const value of ['-----BEGIN PRIVATE KEY-----\nhidden-word\n-----END PRIVATE KEY-----\n', 'hidden"word"']) expect(doubts(CONNECTED, { ...WITH_KEY, LEDGER: value })).toEqual([])
  })

  test('what people or other programs read as it stands may end as it likes', () => {
    expect(doubts(change('    name: Sales\n', '    name: Sales\n    work: { about: { en: "Ask us. ", de: "Fragen Sie uns. " } }\n'))).toEqual([])
  })
})

test('"check" and the log at the start say it, and neither says what a secret is', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-doubts-'))
  try {
    const file = join(folder, 'runtime.yaml')
    writeFileSync(file, change('approver:', 'aprover:'))
    const env = { ...WITH_KEY, CLIENT_SECRET: '"hidden-word"' }
    const said: string[] = []
    expect(await main(['check', '--settings', file], { out: (text) => said.push(text), err: (text) => said.push(text) }, env)).toBe(0)
    expect(said).toEqual([`${file}: every setting can be read. 2 areas: finance, sales.`, expect.stringMatching(/^\nLook at these once more: the program starts with them, and it is hardly what you mean\.\nsignIn\.clientSecret \(line 14\): .*\nareas\.finance\.roles\.aprover \(line 25\): .*$/)])

    const lines: Array<Record<string, unknown>> = []
    // a secret of a connection that is missing has a line of its own in the log
    const { LEDGER: _, ...without } = env
    const part = settingsFilePart({ settings: readSettings(file, without), log: jsonLog((line) => lines.push(JSON.parse(line))), env: without })
    await part.start()
    await part.stop(new Date())
    expect(lines).toMatchObject([{ level: 'warn', event: 'setting_hardly_meant', file, field: 'signIn.clientSecret', line: 14 }, { event: 'setting_hardly_meant', field: 'areas.finance.roles.aprover', line: 25 }])
    expect(JSON.stringify([said, lines])).not.toContain('hidden-word')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a file in other letters: one in UTF-16 is refused with the word for it, one of an old Windows is a doubt, and the mark at the front is none', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-letters-'))
  try {
    const file = join(folder, 'runtime.yaml')
    const env = { ...WITH_KEY, CLIENT_SECRET: 'hidden-word' }
    const text = change('    name: Sales\n', '    name: Entwürfe\n')
    const check = async (bytes: Buffer) => {
      writeFileSync(file, bytes)
      const said: string[] = []
      return { code: await main(['check', '--settings', file], { out: (line) => said.push(line), err: (line) => said.push(line) }, env), said: said.join('\n') }
    }
    const marked = (mark: number[], bytes: Buffer) => Buffer.concat([Buffer.from(mark), bytes])
    const utf16 = Buffer.from(text, 'utf16le')
    for (const bytes of [utf16, marked([0xff, 0xfe], utf16), marked([0xfe, 0xff], Buffer.from(utf16).swap16())]) {
      expect(await check(bytes)).toEqual({ code: 2, said: expect.stringContaining('the file: is written in UTF-16: save it as UTF-8') })
    }
    expect(await check(Buffer.from(text, 'latin1'))).toEqual({ code: 0, said: expect.stringMatching(/\nareas\.sales\.name \(line \d+\): has a letter that cannot be read: save the file as UTF-8$/) })
    for (const bytes of [Buffer.from(text), marked([0xef, 0xbb, 0xbf], Buffer.from(text)), Buffer.from(text.replaceAll('\n', '\r\n'))]) expect(await check(bytes)).toEqual({ code: 0, said: expect.not.stringContaining('Look at these') })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('the nearest name is one alone, and a short name is near to none', () => {
  expect(nearest('timezone', ['name', 'timeZone', 'roles'])).toBe('timeZone')
  expect(nearest('recrodDays', ['recordDays', 'fileDays'])).toBe('recordDays')
  expect(nearest('catz', ['cats', 'cate'])).toBeNull()
  expect(nearest('cot', ['cat'])).toBeNull()
  expect(nearest('name', ['name'])).toBeNull()
})
