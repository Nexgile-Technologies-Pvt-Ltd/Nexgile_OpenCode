import { DEFAULT_CONTENT_POLICY, DEFAULT_HARM_POLICY } from '@nexgile/agent-runtime/content-checks'
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSettings, SettingsError, type SettingsProblem } from '../settings.ts'
import { DEVELOPMENT, ENV, SOUND } from './sound-settings.ts'

const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-settings-'))
const read = (text: string, env: Record<string, string | undefined> = ENV) => parseSettings(text, { folder, env })

function problems(text: string, env?: Record<string, string | undefined>): SettingsProblem[] {
  try {
    read(text, env)
  } catch (err) {
    if (err instanceof SettingsError) {
      expect(err.message).not.toContain('hidden-word')
      return err.problems
    }
    throw err
  }
  return []
}
const ONE_PLACE = 'needs one of "folder", "s3" and "azure"'
/** The settings with one line in place of another. */
const but = (from: string, to: string): string => {
  expect(SOUND).toContain(from)
  return SOUND.replace(from, to)
}

describe('settings without a mistake', () => {
  test('the place where it listens: the file first, then the variable that an image sets, then this machine only', () => {
    const without = but('listen: 127.0.0.1:0\n', '')
    const env = (NEXGILE_AGENTS_LISTEN: string) => ({ ...ENV, NEXGILE_AGENTS_LISTEN })
    expect(read(without, env('0.0.0.0:4150')).listen).toEqual({ host: '0.0.0.0', port: 4150 })
    expect(read(SOUND, env('0.0.0.0:4150')).listen).toEqual({ host: '127.0.0.1', port: 0 })
    expect(read(without, env('')).listen).toEqual({ host: '127.0.0.1', port: 4150 })
    expect(() => read(without, env('4150'))).toThrow('listen: is not an address with a port')
  })

  test('the encryption of the database means the same for both drivers: a certificate that is checked', () => {
    const url = (mode: string) => read(SOUND, { ...ENV, DB_URL: `postgres://program@db.example.com/agents${mode}` }).database.url.split('/agents')[1]
    for (const mode of ['require', 'prefer', 'verify-ca', 'verify-full']) expect(url(`?sslmode=${mode}`)).toBe('?sslmode=verify-full')
    expect(url('?application_name=a&sslmode=require&sslrootcert=/ca.pem')).toBe('?application_name=a&sslmode=verify-full&sslrootcert=/ca.pem')
    expect([url('?sslmode=disable'), url('')]).toEqual(['?sslmode=disable', ''])
    // a password is not a parameter
    expect(read(SOUND, { ...ENV, DB_URL: 'postgres://program:a%3Fsslmode=require@db.example.com/agents' }).database.url).toBe('postgres://program:a%3Fsslmode=require@db.example.com/agents')
  })

  test('an address of the database that is none says what to change, and nothing of itself', () => {
    const says = (DB_URL: string) => {
      try {
        return read(SOUND, { ...ENV, DB_URL }) && null
      } catch (err) {
        return (err as Error).message
      }
    }
    for (const [address, words] of [
      ['jdbc:postgresql://db.example.com/agents', 'is not an address that begins with postgres://'],
      ['db.example.com:5432/agents', 'is not an address that begins with postgres://'],
      ['postgres://program:hidden#word@db.example.com/agents', 'in the password as "%23", "%2F" or "%3F"'],
      ['postgres://program:hidden/word@db.example.com/agents', 'in the password as "%23", "%2F" or "%3F"'],
      ['postgres://program:hidden%word@db.example.com/agents', 'as "%25"'],
      ['postgres://program:hidden-word@one.example.com:5432,two.example.com:5432/agents', 'names more than one machine'],
      ['postgres://program:hidden-word@one.example.com,two.example.com/agents', 'names more than one machine'],
      ['postgres://program:hidden-word@db.example.com/agents?sslmode=hidden', 'Write sslmode=verify-full'],
    ] as const) {
      expect([address, says(address)]).toEqual([address, expect.stringContaining(words)])
      expect(says(address)).toContain('database.url (line 5)')
      expect(says(address)).not.toMatch(/hidden|example/)
    }
    for (const sound of ['postgres://program:hidden,word@db.example.com/agents', 'postgresql://program:hidden%2Cword%25@[::1]:5432/agents?sslmode=disable', 'postgres:///agents']) expect(says(sound)).toBeNull()
  })

  test("the owner's login of the database: the file first, then the variable, read as any other address", () => {
    const without = SOUND.replace(/ {2}ownerUrl.*\n/, '')
    const env = (NEXGILE_AGENTS_DATABASE_OWNER_URL: string) => ({ ...ENV, NEXGILE_AGENTS_DATABASE_OWNER_URL })
    expect(read(without, env('postgres://owner@db.example.com/agents?sslmode=require')).database.ownerUrl).toBe('postgres://owner@db.example.com/agents?sslmode=verify-full')
    expect(read(SOUND, env('postgres://other@db.example.com/agents')).database.ownerUrl).toBe(ENV.DB_OWNER_URL!)
    expect(read(without, env('')).database.ownerUrl).toBeNull()
    expect(() => read(without, env('hidden-word'))).toThrow('database.ownerUrl (line 4): is not an address that begins with postgres://')
  })

  test('are read, with their defaults', () => {
    const settings = read(SOUND)
    expect(settings).toMatchObject({
      address: { origin: 'https://tools.example.com', path: '/agents', secure: true },
      listen: { host: '127.0.0.1', port: 0 },
      database: { url: ENV.DB_URL, ownerUrl: ENV.DB_OWNER_URL, connections: 10 },
      objects: { kind: 'folder', folder: join(folder, 'objects') },
      signIn: { issuer: 'https://sign-in.example.com', clientId: 'agents', clientSecret: 'hidden-word', scopes: ['openid', 'profile', 'email', 'offline_access'], groupsClaim: 'groups', trustAddresses: false, sessionHours: 12, programs: null, formerly: null },
      mail: { kind: 'folder', folder: join(folder, 'mail') },
      studio: { address: 'https://studio.example.com', orders: ['releases'] },
    })
    expect(settings.encryptionKeys).toEqual({ current: 'key-1', keys: new Map([['key-1', Buffer.alloc(32, 7)]]), lost: [] })
    expect(settings.areas.map(({ id, roles }) => [id, Object.keys(roles)])).toEqual([['finance', ['administrator', 'approver', 'finance-lead']], ['sales', ['administrator']]])
    expect(settings.areas[0]!.roles.approver).toEqual({ groups: ['finance-leads'], people: [] })
  })

  test('programs can come with a token of the sign-in service when the settings say for whom it is made', () => {
    const withPrograms = (text: string) => read(SOUND.replace('signIn:\n', `signIn:\n  programs: ${text}\n`)).signIn!.programs
    expect(withPrograms('{ audience: "api://nexgile-agents" }')).toEqual({ audience: 'api://nexgile-agents', scopes: [] })
    expect(withPrograms('{ audience: agents, scopes: ["api://nexgile-agents/.default"] }')).toEqual({ audience: 'agents', scopes: ['api://nexgile-agents/.default'] })
    expect(withPrograms('null')).toBeNull()
    expect(() => withPrograms('{ scopes: [ask] }')).toThrow('signIn.programs.audience')
    expect(() => withPrograms('{ audience: agents, scopes: ["two words"] }')).toThrow('signIn.programs.scopes.0')
    expect(() => withPrograms('{ audience: agents, secret: x }')).toThrow('signIn.programs')
  })

  test('the sign-in services of before stand there with the way in which their people are found again', () => {
    const former = (text: string) => read(SOUND.replace('signIn:\n', `signIn:\n  formerly: ${text}\n`)).signIn!.formerly
    expect(read(SOUND).signIn!.formerly).toBeNull()
    expect(former('[]')).toEqual([])
    // the last day counts to its end
    expect(former('[{ issuer: "https://login.before.example.com/", people: address, until: 2027-05-31 }, { issuer: "https://first.example.com", people: number }]')).toEqual([
      { issuer: 'https://login.before.example.com', people: 'address', until: new Date('2027-06-01T00:00:00Z') }, { issuer: 'https://first.example.com', people: 'number' },
    ])
    for (const [text, says] of [
      ['[{ issuer: "https://sign-in.example.com/", people: number }]', 'signIn.formerly.0.issuer: is the sign-in service of today. Name the one of before'],
      ['[{ issuer: "https://a.example.com", people: number }, { issuer: "https://a.example.com", people: number }]', 'signIn.formerly.1.issuer: stands here twice'],
      ['[{ issuer: "https://a.example.com", people: address }]', 'signIn.formerly.0.until'],
      ['[{ issuer: "https://a.example.com", people: address, until: 2027-02-30 }]', 'signIn.formerly.0.until: is no day, such as "2027-06-30"'],
      ['[{ issuer: "https://a.example.com", people: number, until: 2027-02-03 }]', 'signIn.formerly.0'],
      ['[{ issuer: "https://a.example.com" }]', 'signIn.formerly.0.people: says how somebody is found again: "number"'],
      ['[{ issuer: "https://a.example.com", people: name }]', 'signIn.formerly.0.people: says how somebody is found again: "number"'],
      ['[{ issuer: "a.example.com", people: number }]', 'signIn.formerly.0.issuer'],
      ['"https://a.example.com"', 'signIn.formerly'],
    ] as const) {
      const said = () => {
        try {
          return JSON.stringify(former(text))
        } catch (error) {
          return (error as Error).message.replace(/ \(line \d+\)/g, '')
        }
      }
      expect(said()).toContain(says)
    }
  })

  test('a key that nobody has any more is named without its value', () => {
    const { encryptionKeys } = read(SOUND.replace('  - { id: key-1, key: { env: ENCRYPTION_KEY } }', '  - { id: key-1, key: { env: ENCRYPTION_KEY } }\n  - { id: key-0, lost: true }'))
    expect([encryptionKeys.current, [...encryptionKeys.keys.keys()], encryptionKeys.lost]).toEqual(['key-1', ['key-1'], ['key-0']])
  })

  test('the port, Studio, the emails, the owner and the client secret may be left out', () => {
    const settings = read(SOUND.replace(/mail:\n.*\n/, '').replace('listen: 127.0.0.1:0\n', '').replace(/studio:\n.*\n/, '').replace(/ {2}ownerUrl.*\n/, '').replace(/ {2}clientSecret.*\n/, ''))
    expect(settings.listen).toEqual({ host: '127.0.0.1', port: 4150 })
    expect(settings.studio).toBeNull()
    expect(settings.mail).toBeNull()
    expect(settings.database.ownerUrl).toBeNull()
    expect(settings.signIn!.clientSecret).toBeNull()
  })

  test('an address of this machine may be http, and has no path with a slash at its end', () => {
    expect(read(but('https://tools.example.com/agents', 'http://127.0.0.1:4150/')).address).toEqual({ origin: 'http://127.0.0.1:4150', path: '', secure: false })
    expect(read(but('https://tools.example.com/agents', 'https://tools.example.com/a/b//')).address.path).toBe('/a/b')
    expect(read(but('listen: 127.0.0.1:0', "listen: '[::1]:4150'")).listen).toEqual({ host: '::1', port: 4150 })
  })

  test('a secret can be in a file, beside the settings or elsewhere, and its last line break is no part of it', () => {
    writeFileSync(join(folder, 'client-secret'), 'from a file\n')
    expect(read(but('{ env: CLIENT_SECRET }', '{ file: client-secret }')).signIn!.clientSecret).toBe('from a file')
    expect(read(but('{ env: CLIENT_SECRET }', `{ file: ${JSON.stringify(join(folder, 'client-secret'))} }`)).signIn!.clientSecret).toBe('from a file')
  })

  test('a bucket with the role of the machine, and a container of Azure with each identity', () => {
    const objects = (text: string) => read(but('  folder: ./objects', `  ${text}`)).objects
    expect(objects('s3: { bucket: acme.agents, region: eu-central-1, access: machine }')).toEqual({ kind: 's3', bucket: 'acme.agents', region: 'eu-central-1', access: 'machine' })
    const azure = { kind: 'azure', address: 'https://acme.blob.core.windows.net', container: 'agents', signInAddress: 'https://login.microsoftonline.com', audience: 'https://storage.azure.com' }
    expect(objects('azure: { address: https://acme.blob.core.windows.net, container: agents, access: machine }')).toEqual({ ...azure, access: 'machine' } as never)
    const pod = { tenant: 't', clientId: 'c', tokenFile: '/var/run/secrets/azure/tokens/azure-identity-token' }
    expect(objects(`azure: { address: https://acme.blob.core.windows.net, container: agents, prefix: runtime, access: ${JSON.stringify(pod)} }`)).toEqual({ ...azure, prefix: 'runtime', access: pod } as never)
  })

  test('a bucket in place of a folder', () => {
    const s3 = '  s3: { bucket: agents, endpoint: https://s3.example.com, region: eu-1, prefix: nexgile/, accessKeyId: { env: DB_URL }, secretAccessKey: { env: CLIENT_SECRET } }'
    expect(read(but('  folder: ./objects', s3)).objects).toEqual({ kind: 's3', bucket: 'agents', endpoint: 'https://s3.example.com', region: 'eu-1', prefix: 'nexgile/', access: { accessKeyId: ENV.DB_URL!, secretAccessKey: 'hidden-word' } })
  })
})

describe('what goes to other systems', () => {
  const stream = (text: string) => but('areas:\n', `telemetry:\n  record: ${text}\nareas:\n`)
  test('is nothing, or the record as a stream to an address or into a file', () => {
    const nothing = { record: null, openTelemetry: null }
    expect(read(SOUND).telemetry).toEqual(nothing)
    expect(read(but('areas:\n', 'telemetry:\nareas:\n')).telemetry).toEqual(nothing)
    expect(read(stream('{ url: https://logs.example.com/in, headers: { Authorization: { env: CLIENT_SECRET } } }')).telemetry.record).toEqual({
      to: { kind: 'https', target: { url: 'https://logs.example.com/in', headers: { Authorization: 'hidden-word' }, tls: {} } },
      personalData: false,
    })
    expect(read(stream('{ file: ./record.jsonl, personalData: true }')).telemetry.record).toEqual({ to: { kind: 'file', path: join(folder, 'record.jsonl') }, personalData: true })
    expect(read(stream('{ url: http://collector:4318/in, requireTls: false }')).telemetry.record).toMatchObject({ to: { target: { url: 'http://collector:4318/in' } } })
  })

  test('is OpenTelemetry for a collector, all of it or a part', () => {
    const collector = (text: string) => but('areas:\n', `telemetry:\n  openTelemetry: ${text}\nareas:\n`)
    expect(read(collector('{ url: https://otel.example.com }')).telemetry).toEqual({ record: null, openTelemetry: { target: { url: 'https://otel.example.com', headers: {}, tls: {} }, traces: true, metrics: true, logs: true } })
    expect(read(collector('{ url: http://collector:4318, requireTls: false, traces: false }')).telemetry.openTelemetry).toMatchObject({ target: { url: 'http://collector:4318' }, traces: false })
    expect(problems(collector('{ traces: true }'))).toMatchObject([{ field: 'telemetry.openTelemetry.url', message: 'is missing' }])
    expect(problems(collector('{ url: http://collector:4318 }'))).toMatchObject([{ field: 'telemetry.openTelemetry.url', message: expect.stringContaining('has to begin with https://') }])
  })

  test('takes certificates from files', () => {
    writeFileSync(join(folder, 'ca.pem'), '-----BEGIN CERTIFICATE-----\nMII\n-----END CERTIFICATE-----\n')
    writeFileSync(join(folder, 'key.pem'), '-----BEGIN PRIVATE KEY-----\nhidden-word\n-----END PRIVATE KEY-----\n')
    const { to } = read(stream('{ url: https://logs.example.com, ca: { file: ca.pem }, certificate: { file: ca.pem }, key: { file: key.pem } }')).telemetry.record!
    expect(to).toMatchObject({ target: { tls: { ca: expect.stringContaining('BEGIN CERTIFICATE'), cert: expect.stringContaining('BEGIN CERTIFICATE'), key: expect.stringContaining('PRIVATE KEY') } } })
    expect(problems(stream('{ url: https://logs.example.com, ca: { file: key.pem } }'))).toMatchObject([{ field: 'telemetry.record.ca', message: expect.stringContaining('is not a certificate in the form PEM') }])
  })

  test.each([
    ['nowhere', '{ personalData: true }', 'telemetry.record', 'needs "url" or "file", and not both'],
    ['two places', '{ url: https://logs.example.com, file: x }', 'telemetry.record', 'needs "url" or "file", and not both'],
    ['no encryption', '{ url: http://logs.example.com/in }', 'telemetry.record.url', 'has to begin with https://'],
    ['a password in the address', '{ url: https://me:hidden-word@logs.example.com, requireTls: false }', 'telemetry.record.url', 'has no name, password'],
    ['a key in the file', '{ url: https://logs.example.com, headers: { Authorization: hidden-word } }', 'telemetry.record.headers.Authorization', 'is a secret, so it does not stand in this file'],
    ['half a pair', '{ url: https://logs.example.com, certificate: { file: ca.pem } }', 'telemetry.record', 'needs "certificate" and "key" together'],
  ])('refuses %s', (_, text, field, message) => {
    expect(problems(stream(text))).toMatchObject([{ field, message: expect.stringContaining(message) }])
  })
})

test('a name below localhost is this machine too, and one that only looks like it is not', () => {
  const at = (address: string) => but('address: https://tools.example.com/agents', `address: ${address}`)
  expect(read(at('http://one.trials.localhost:4100')).address).toMatchObject({ origin: 'http://one.trials.localhost:4100', secure: false })
  for (const address of ['http://notlocalhost', 'http://localhost.example.com']) expect(problems(at(address))).toMatchObject([{ field: 'address' }])
})

describe('Studio', () => {
  const orders = (text: string) => but('  address: https://studio.example.com\n', `  address: https://studio.example.com/\n  orders: ${text}\n`)
  test('may tell of releases, and drafts only when the settings say so; or nothing', () => {
    expect(read(orders('[try, releases, try]')).studio).toEqual({ address: 'https://studio.example.com', orders: ['try', 'releases'], testDatabase: null, contentRules: null, keepsBack: [], tellsConsole: false, onPages: false })
    expect(read(orders('[]')).studio).toEqual({ address: 'https://studio.example.com', orders: [], testDatabase: null, contentRules: null, keepsBack: [], tellsConsole: false, onPages: false })
  })
  test('may say whether versions of the rules of the organisation come in by themselves', () => {
    const rules = (written: string) => read(orders(`[]\n  contentRules: ${written}`)).studio!.contentRules
    expect([rules('true'), rules('false'), rules('null')]).toEqual([true, false, null])
    expect(problems(orders('[]\n  contentRules: sometimes'))).toMatchObject([{ field: 'studio.contentRules' }])
  })
  test('may keep numbers from Studio, each by its name', () => {
    const kept = (written: string) => read(orders(`[]\n  keepsBack: ${written}`)).studio!.keepsBack
    expect([kept('[cost, waiting, cost]'), kept('[]')]).toEqual([['cost', 'waiting'], []])
    expect(problems(orders('[]\n  keepsBack: [costs]'))).toMatchObject([{ field: 'studio.keepsBack.0', message: expect.stringContaining('runs, failed, cost') }])
    expect(problems(orders('[]\n  keepsBack: cost'))).toMatchObject([{ field: 'studio.keepsBack' }])
  })
  test('may let Studio know where the Console is, which it does not without a word', () => {
    const tells = (written: string) => read(orders(`[]\n  tellsConsole: ${written}`)).studio!.tellsConsole
    expect([tells('true'), tells('false')]).toEqual([true, false])
    expect(problems(orders('[]\n  tellsConsole: https://agents.example.com'))).toMatchObject([{ field: 'studio.tellsConsole' }])
  })
  test('may have a page to connect with Studio and to trust its keys, which it does not without a word', () => {
    const onPages = (written: string) => read(orders(`[]\n  onPages: ${written}`)).studio!.onPages
    expect([onPages('true'), onPages('false')]).toEqual([true, false])
    expect(problems(orders('[]\n  onPages: maybe'))).toMatchObject([{ field: 'studio.onPages' }])
  })
  const testsAt = (url: string, more = ', ownerUrl: { env: DB_OWNER_URL }') => read(orders(`[tests]\n  testDatabase: { url: { env: TESTS_URL }${more} }`), { ...ENV, TESTS_URL: url })
  test('may order tests when they have a server for their databases, which is not the database of the Runtime', () => {
    expect(testsAt('postgres://program:hidden-word@tests.example.com/postgres').studio).toEqual({ address: 'https://studio.example.com', orders: ['tests'], testDatabase: { url: 'postgres://program:hidden-word@tests.example.com/postgres', ownerUrl: ENV.DB_OWNER_URL! }, contentRules: null, keepsBack: [], tellsConsole: false, onPages: false })
    expect(problems(orders('[releases, tests]'))).toMatchObject([{ field: 'studio.testDatabase', message: expect.stringContaining('is missing: for the order "tests"') }])
    // the same one, however somebody writes it
    for (const same of ['postgres://program:hidden-word@db.example.com/agents', 'postgresql://other:word@db.example.com:5432/agents']) expect(() => testsAt(same)).toThrow(/studio\.testDatabase\.url.*is the database of this Runtime/)
    expect(() => testsAt('postgres://program:hidden-word@tests.example.com/postgres', '')).toThrow(/studio\.testDatabase\.ownerUrl.*is missing/)
  })

  test.each([
    ['an order that there is none of', orders('[releases, activate]'), 'studio.orders.1', 'is no order of Studio. Possible are releases, try, tests'],
    ['one without a list', orders('try'), 'studio.orders', 'has to be a list'],
    ['no address', but('  address: https://studio.example.com\n', '  orders: [try]\n'), 'studio.address', 'is missing'],
    ['no encryption', but('https://studio.example.com', 'http://studio.example.com'), 'studio.address', 'has to begin with https://'],
  ])('refuses %s', (_, text, field, message) => {
    expect(problems(text)).toMatchObject([{ field, message: expect.stringContaining(message) }])
  })
})

describe('the record', () => {
  test('stays for ever and has no copies, unless the settings say something else', () => {
    const plain = read(SOUND)
    expect([plain.record, plain.areas.map((area) => area.recordDays), plain.areas.map((area) => area.observationDays)]).toEqual([{ copies: null }, [null, null], [90, 90]])
    expect(plain.areas.map((area) => area.conversations)).toEqual([{ textsFor: [], releaseDays: 30, messageDays: null, summaryDays: null }, { textsFor: [], releaseDays: 30, messageDays: null, summaryDays: null }])
    expect(read(but('areas:\n  finance:\n', 'areas:\n  finance:\n    conversations: { textsFor: [auditor, operator, auditor] }\n')).areas.map((area) => area.conversations)).toEqual([{ textsFor: ['operator', 'auditor'], releaseDays: 30, messageDays: null, summaryDays: null }, { textsFor: [], releaseDays: 30, messageDays: null, summaryDays: null }])
    const daysWith = (more: string) => { const { messageDays, summaryDays } = read(but('    name: Sales', `    name: Sales\n    conversations: { ${more} }`)).areas.find(({ id }) => id === 'sales')!.conversations; return [messageDays, summaryDays] }
    expect([daysWith('messageDays: 30'), daysWith('messageDays: 30, summaryDays: 90'), daysWith('messageDays: 30, summaryDays: 30'), daysWith('releaseDays: 7')]).toEqual([[30, 30], [30, 90], [30, 30], [null, null]])
    const set = read(but('areas:\n  finance:\n', 'record:\n  copies: { folder: ./lists }\nareas:\n  finance:\n    recordDays: 3650\n    observationDays: 7\n'))
    expect(set.record).toEqual({ copies: { kind: 'folder', folder: join(folder, 'lists') } })
    expect(set.areas.map((area) => [area.recordDays, area.observationDays])).toEqual([[3650, 7], [null, 90]])
  })

  test('has its copies in another place than the values', () => {
    const says = 'is the same place as "objects"'
    expect(problems(but('areas:\n', 'record:\n  copies: { folder: ./x/../objects/ }\nareas:\n'))).toMatchObject([{ field: 'record.copies', message: expect.stringContaining(says) }])
    const bucket = (prefix: string) => `{ bucket: b, region: eu-central-1, prefix: ${prefix}, accessKeyId: { env: DB_URL }, secretAccessKey: { env: DB_URL } }`
    const both = (one: string, other: string) => but('  folder: ./objects', `  s3: ${bucket(one)}\nrecord:\n  copies:\n    s3: ${bucket(other)}`)
    expect(problems(both('a', 'a/'))).toMatchObject([{ field: 'record.copies' }])
    expect(problems(both('a', 'b'))).toEqual([])
  })
})

describe('the releases', () => {
  const PUBLIC = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----\n'
  const releases = (yaml: string) => but('areas:\n', `releases:\n${yaml}\nareas:\n`)

  test('nobody is trusted and no folder is watched, unless the settings say so', () => {
    const plain = read(SOUND)
    expect([plain.releases, plain.areas.map(({ releasesFolder, forTests }) => [releasesFolder, forTests])]).toEqual([{ keys: [] }, [[null, false], [null, false]]])
    writeFileSync(join(folder, 'finance.pub'), PUBLIC)
    const keys = "  keys:\n    - { name: Finance, publicKey: { file: finance.pub }, validUntil: '2027-06-30T00:00:00+02:00' }\n    - { name: Old, publicKey: MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=, state: revoked }"
    const set = read(releases(keys).replace('  finance:\n', '  finance:\n    releasesFolder: ./drop\n    forTests: true\n'))
    expect(set.releases.keys).toEqual([
      { name: 'Finance', public_key: PUBLIC, state: 'active', valid_until: '2027-06-30T00:00:00+02:00' },
      { name: 'Old', public_key: expect.stringMatching(/^MCow/), state: 'revoked' },
    ])
    expect(set.areas.map(({ releasesFolder, forTests }) => [releasesFolder, forTests])).toEqual([[join(folder, 'drop'), true], [null, false]])
  })

  test('the documents that rules quote, and how long an owner has to say that an entry is still right', () => {
    const of = (text: string) => read(text).areas.map(({ documentsFolder, confirmWithinDays }) => [documentsFolder, confirmWithinDays])
    expect(of(SOUND)).toEqual([[null, 14], [null, 14]])
    expect(of(but('  finance:\n', '  finance:\n    documentsFolder: ./documents\n    confirmWithinDays: 3\n'))).toEqual([[join(folder, 'documents'), 3], [null, 14]])
    for (const days of ['0', '366', '1.5', 'soon']) expect(problems(but('  finance:\n', `  finance:\n    confirmWithinDays: ${days}\n`)).map(({ field }) => field)).toEqual(['areas.finance.confirmWithinDays'])
  })

  test('how many requests one key of an agent of another kit may send through the open door in a minute', () => {
    const of = (text: string) => read(text).areas.map(({ doorRequestsPerMinute }) => doorRequestsPerMinute)
    expect(of(SOUND)).toEqual([300, 300])
    expect(of(but('  finance:\n', '  finance:\n    doorRequestsPerMinute: 20\n'))).toEqual([20, 300])
    expect(of(but('  finance:\n', '  finance:\n    doorRequestsPerMinute: 1\n'))).toEqual([1, 300])
    expect(of(but('  finance:\n', '  finance:\n    doorRequestsPerMinute: 100000\n'))).toEqual([100_000, 300])
    // none at all would close the door without a word in the settings that says so: a key is taken back for that
    for (const most of ['0', '-5', '100001', '2.5', 'many']) expect(problems(but('  finance:\n', `  finance:\n    doorRequestsPerMinute: ${most}\n`)).map(({ field }) => field)).toEqual(['areas.finance.doorRequestsPerMinute'])
  })

  test('the roles that may own pages: nobody without them', () => {
    const of = (text: string) => read(text).areas.map(({ pageOwners }) => pageOwners)
    expect(of(SOUND)).toEqual([[], []])
    expect(of(but('  finance:\n', '  finance:\n    pageOwners: [finance-lead, legal, legal]\n'))).toEqual([['finance-lead', 'legal'], []])
    expect(problems(but('  finance:\n', '  finance:\n    pageOwners: ["role:finance-lead"]\n')).map(({ field }) => field)).toEqual(['areas.finance.pageOwners.0'])
  })

  test.each([
    ['a key that is none', '  keys: [{ name: A, publicKey: hidden-word }]', 'keys.0.publicKey', 'is no public Ed25519 key'],
    ['a private key', '  keys: [{ name: A, publicKey: "-----BEGIN PRIVATE KEY-----\\nhidden-word\\n-----END PRIVATE KEY-----" }]', 'keys.0.publicKey', 'is a private key'],
    ['no key', '  keys: [{ name: A }]', 'keys.0.publicKey', 'is missing'],
    ['a file that is not there', '  keys: [{ name: A, publicKey: { file: nowhere.pub } }]', 'keys.0.publicKey', 'the file "nowhere.pub" cannot be read (ENOENT)'],
    ['a state that does not exist', '  keys: [{ name: A, publicKey: MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=, state: off }]', 'keys.0.state', 'is "active" or "revoked"'],
    ['a day without a time', '  keys: [{ name: A, publicKey: MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=, validFrom: "2027-01-31" }]', 'keys.0.validFrom', 'is not a day and a time'],
    ['the same name twice', '  keys: [{ name: A, publicKey: MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE= }, { name: A, publicKey: MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE= }]', 'keys', 'has two keys with the same name'],
  ])('refuses %s', (_, yaml, field, message) => {
    expect(problems(releases(yaml))).toMatchObject([{ field: `releases.${field}`, message: expect.stringContaining(message) }])
  })
})

describe('what happens with personal data in texts', () => {
  const content = (yaml: string) => but('areas:\n  finance:\n', `areas:\n  finance:\n    content: ${yaml}\n`)

  test('the careful rules hold, and an area changes single ones', () => {
    expect(read(SOUND).areas.map((area) => area.content)).toEqual([DEFAULT_CONTENT_POLICY, DEFAULT_CONTENT_POLICY])
    const [finance, sales] = read(content('{ places: { to_model: { email: hide }, to_system: { secret: refuse } }, marks: { coded_part: note }, outsideCheckFails: refuse }')).areas
    expect([finance!.content.places.to_model.email, finance!.content.places.to_model.card, finance!.content.places.to_system.secret, finance!.content.places.input.email]).toEqual(['hide', 'hide', 'refuse', 'let_through'])
    expect([finance!.content.marks.coded_part, finance!.content.marks.speaks_to_model, finance!.content.outsideCheckFails]).toEqual(['note', 'approval', 'refuse'])
    expect(sales!.content).toEqual(DEFAULT_CONTENT_POLICY)
  })

  test('tests out of real cases go to Studio, until an area says no: then no page allows it either', () => {
    const area = (yaml: string) => but('areas:\n  finance:\n', `areas:\n  finance:\n    testsFromCases: ${yaml}\n`)
    expect([SOUND, area('false'), area('true'), area('null')].map((yaml) => read(yaml).areas.map(({ testsFromCases }) => testsFromCases))).toEqual([[true, true], [false, true], [true, true], [true, true]])
    for (const wrong of ['off', '"no"', '0', '[]']) expect(problems(area(wrong))).toMatchObject([{ field: 'areas.finance.testsFromCases' }])
  })

  test('an area writes words, patterns and topics of its own', () => {
    const own = "{ own: [{ name: Code names, words: [Project Falcon], then: refuse, places: { to_model: hide } }, { name: Customer number, pattern: 'K-[0-9]{6}' }] }"
    const { places } = DEFAULT_CONTENT_POLICY
    expect(read(content(own)).areas[0]!.content).toEqual({
      ...DEFAULT_CONTENT_POLICY,
      places,
      own: [
        { name: 'Code names', words: ['Project Falcon'], pattern: null, places: { input: 'refuse', from_outside: 'refuse', to_model: 'hide', to_system: 'refuse' } },
        { name: 'Customer number', words: [], pattern: 'K-[0-9]{6}', places: { input: 'hide', from_outside: 'hide', to_model: 'hide', to_system: 'hide' } },
      ],
    })
  })

  test('harmful content: nobody looks for it until the area says so, one rule stands for every level, and a level goes on to those above it', () => {
    expect(read(content('{}')).areas[0]!.content.harm).toBeNull()
    expect(read(content('{ harm: null }')).areas[0]!.content.harm).toBeNull()
    expect(read(content('{ harm: {} }')).areas[0]!.content.harm).toEqual(DEFAULT_HARM_POLICY)
    const text = 'Bitte rufen Sie uns gleich an: 0800 123.'
    const { harm } = read(content(`{ harm: { places: { input: { hate: { medium: refuse }, threats: note }, to_system: { sexual: { low: note, high: ask } } }, away: go_on, says: { self_harm: '${text}', refused: { de: '${text}', any: 'Please call us now: 0800 123.' } }, tell: [care, care, operator] } }`)).areas[0]!.content
    expect(harm).toEqual({
      places: {
        ...DEFAULT_HARM_POLICY.places,
        input: { ...DEFAULT_HARM_POLICY.places.input, hate: { low: 'let_through', medium: 'refuse', high: 'refuse' }, threats: { low: 'note', medium: 'note', high: 'note' } },
        to_system: { ...DEFAULT_HARM_POLICY.places.to_system, sexual: { low: 'note', medium: 'note', high: 'ask' } },
      },
      away: 'go_on', says: { self_harm: { any: text }, refused: { de: text, any: 'Please call us now: 0800 123.' } }, tell: ['care', 'operator'],
    })
  })

  test('a topic needs the model that judges in this area', () => {
    const topics = content('{ topics: [{ name: Legal advice, about: Advice about a lawsuit. }] }')
    expect(problems(topics)).toMatchObject([{ field: 'areas.finance.content.topics', message: expect.stringContaining('"models.areas.finance.judge"') }])
    const models = '\nmodels:\n  connections: { local: { kind: openai-compatible, address: https://models.example.com/v1, key: none } }\n  areas: { finance: { judge: { connection: local, model: small } } }\n'
    expect(read(topics + models).areas[0]!.content.topics).toEqual([{ name: 'Legal advice', about: 'Advice about a lawsuit.', places: ['to_system'], then: 'refuse' }])
  })

  test('sources of answers need the part that holds the sentences against what was read', () => {
    const sources = content('{ sources: { below: try_again } }')
    expect(problems(sources)).toMatchObject([{ field: 'areas.finance.content.sources', message: expect.stringContaining('"answer_sources" under "features"') }])
    expect(read(sources.replace('    content:', '    features: [answer_sources]\n    content:')).areas[0]!.content.sources).toEqual({ least: '0.8', below: 'try_again' })
    expect(read(content('{}')).areas[0]!.content.sources).toBeNull()
  })

  test('kinds of values that an area asks for by name need the part that finds them, and each one is said with its place (GRD-7)', () => {
    const rules = content('{ places: { to_model: { date: hide, email: hide }, input: { age: refuse } }, hiddenAs: { date: moved }, notKept: [card, link] }')
    const part = expect.stringContaining('"organization_rules" under "features"')
    expect(problems(rules)).toMatchObject([
      { field: 'areas.finance.content.places.input.age', message: part }, { field: 'areas.finance.content.places.to_model.date', message: part },
      { field: 'areas.finance.content.hiddenAs.date', message: part }, { field: 'areas.finance.content.notKept.1', message: part },
    ])
    const there = read(rules.replace('    content:', '    features: [organization_rules]\n    content:')).areas[0]!.content
    expect([there.places.to_model.date, there.places.input.age, there.hiddenAs, there.notKept]).toEqual(['hide', 'refuse', { date: 'moved', link: 'whole' }, ['card', 'link']])
    // whoever asks for none of them is asked for nothing, and nobody looks for them
    expect(read(content('{ places: { to_model: { email: hide } } }')).areas[0]!.content.places.to_model).toMatchObject({ email: 'hide', date: 'let_through', link: 'let_through', time: 'let_through', age: 'let_through', device_number: 'let_through' })
  })

  test('what stands below each email needs the part that writes it there, and a text for every language', () => {
    const rules = content('{ belowEmails: { text: "Example GmbH, Musterstadt" } }')
    expect(problems(rules)).toMatchObject([{ field: 'areas.finance.content.belowEmails', message: expect.stringContaining('"organization_rules" under "features"') }])
    const withPart = (text: string) => content(text).replace('    content:', '    features: [organization_rules]\n    content:')
    expect(read(withPart('{ belowEmails: { text: { de: "Example GmbH, Musterstadt", any: "Example GmbH, Germany" }, except: [Acme.com] } }')).areas[0]!.content.belowEmails).toEqual({ text: { de: 'Example GmbH, Musterstadt', any: 'Example GmbH, Germany' }, except: ['acme.com'] })
    expect([read(withPart('{ belowEmails: { text: "Example GmbH, Musterstadt" } }')), read(withPart('{}'))].map(({ areas }) => areas[0]!.content.belowEmails)).toEqual([{ text: { any: 'Example GmbH, Musterstadt' }, except: [] }, null])
    for (const [text, field] of [['{ text: { de: "Example GmbH, Musterstadt" } }', 'text'], ['{ text: Example }', 'text.any'], ['{}', 'text'], ['{ text: "Example GmbH, Musterstadt", except: ["+49 30 1234567"] }', 'except.0']]) {
      expect(problems(withPart(`{ belowEmails: ${text} }`)), text).toMatchObject([{ field: `areas.finance.content.belowEmails.${field}` }])
    }
  })

  test('how many messages one person gets needs the part that counts them, and whoever is left out is a domain, an address or a telephone number', () => {
    const rules = content('{ messagesToOne: { most: 5, except: [Acme.com, "+49 30 1234567"] } }')
    expect(problems(rules)).toMatchObject([{ field: 'areas.finance.content.messagesToOne', message: expect.stringContaining('"organization_rules" under "features"') }])
    const withPart = (text: string) => content(text).replace('    content:', '    features: [organization_rules]\n    content:')
    expect(read(withPart('{ messagesToOne: { most: 5, except: [Acme.com, "+49 30 1234567"] } }')).areas[0]!.content.messagesToOne).toEqual({ most: 5, over: 'ask', except: ['acme.com', '+49 30 1234567'] })
    expect([read(withPart('{ messagesToOne: {} }')), read(withPart('{}'))].map(({ areas }) => areas[0]!.content.messagesToOne)).toEqual([{ most: 3, over: 'ask', except: [] }, null])
    for (const [text, field] of [['{ most: 0 }', 'most'], ['{ most: 101 }', 'most'], ['{ over: hide }', 'over'], ['{ except: [our people] }', 'except.0'], ['{ except: ["0170 1234567"] }', 'except.0'], ['{ except: [acme.com, ACME.com] }', 'except']] as const) {
      expect(problems(withPart(`{ messagesToOne: ${text} }`)), text).toMatchObject([{ field: `areas.finance.content.messagesToOne.${field}` }])
    }
  })

  test('topics of the agents, and texts without sense, need the part that looks at a text first, and the topics a model that knows what it is about', () => {
    const rules = content('{ onlyTopics: { topics: [{ name: Parcels, about: Where a parcel is. }] }, sense: {} }')
    const sorted = expect.stringContaining('"models.judge", or "models.embedding"')
    const models = (role: string) => `\nmodels:\n  connections: { local: { kind: openai-compatible, address: https://models.example.com/v1, key: none } }\n  areas: { finance: { ${role}: { connection: local, model: small } } }\n`
    const part = expect.stringContaining('"organization_rules" under "features"')
    expect(problems(rules)).toMatchObject([{ field: 'areas.finance.content.onlyTopics', message: sorted }, { field: 'areas.finance.content.onlyTopics', message: part }, { field: 'areas.finance.content.sense', message: part }])
    expect(problems(rules + models('judge'))).toMatchObject([{ field: 'areas.finance.content.onlyTopics', message: part }, { field: 'areas.finance.content.sense', message: part }])
    const withPart = rules.replace('    content:', '    features: [organization_rules]\n    content:')
    expect(problems(withPart)).toMatchObject([{ field: 'areas.finance.content.onlyTopics', message: sorted }])
    expect(read(withPart + models('judge')).areas[0]!.content).toMatchObject({ onlyTopics: [{ topics: [{ name: 'Parcels', about: 'Where a parcel is.' }], sure: 'usual', then: 'say', away: 'go_on' }], sense: { least: '0.8', then: 'ask_again' } })
    // sense alone needs no model
    expect(read(content('{ sense: {} }').replace('    content:', '    features: [organization_rules]\n    content:')).areas[0]!.content).toMatchObject({ onlyTopics: [], sense: { then: 'ask_again' } })
    expect(read(content('{}')).areas[0]!.content).toMatchObject({ onlyTopics: [], sense: null })
  })

  test('say of a rule for a class what is wrong in it, and where, for one list of rules and for several', () => {
    const wrong = "{ scheme: pspf, rules: [{ from: protected, models: { labels: { region: au } }, system: [] }] }"
    for (const [text, path] of [[wrong, 'classes'], [`[${wrong}]`, 'classes.0']] as const) {
      expect(problems(content(`{ classes: ${text} }`))).toMatchObject([
        { field: `areas.finance.content.${path}.rules.0.models.labels` }, { field: `areas.finance.content.${path}.rules.0.system`, message: 'is not a setting. Do you mean "systems"?' },
      ])
    }
    expect(problems(content('{ classes: { scheme: pspf } }'))).toMatchObject([{ field: 'areas.finance.content.classes.rules', message: 'is missing' }])
    expect(problems(content('{ classes: pspf }'))).toMatchObject([{ field: 'areas.finance.content.classes' }])
  })

  test.each([
    ['a place that does not exist', '{ places: { to_models: { email: hide } } }', 'places.to_models', 'is not a setting'],
    ['a kind that does not exist', '{ places: { to_model: { mail: hide } } }', 'places.to_model.mail', 'is not a setting'],
    ['a rule that does not exist', '{ places: { to_model: { email: hidden-word } } }', 'places.to_model.email', 'has to be one of '],
    ['a mark that refuses', '{ marks: { coded_part: refuse } }', 'marks.coded_part', 'has to be one of '],
    ['a rule without words and without a pattern', '{ own: [{ name: hidden-word }] }', 'own.0', 'needs "words" or "pattern"'],
    ['a pattern that is none', "{ own: [{ name: a, pattern: 'hidden-word[' }] }", 'own.0.pattern', 'is not closed'],
    ['a pattern that fits everything', "{ own: [{ name: a, pattern: '.*' }] }", 'own.0.pattern', 'fits in every text'],
    ['a word of one letter', '{ own: [{ name: a, words: [x] }] }', 'own.0.words.0', 'at least 2 characters'],
    ['two rules with one name', '{ own: [{ name: a, words: [hidden-word] }, { name: a, words: [other] }] }', 'own', 'the same name twice'],
    ['a name that looks like a sign', "{ own: [{ name: '[card 1]', words: [other] }] }", 'own.0.name', 'without quotes, square brackets'],
    ['a mark that belongs to topics', '{ marks: { topic: note } }', 'marks.topic', 'is not a setting'],
    ['a harmful subject that does not exist', '{ harm: { places: { input: { insults: ask } } } }', 'harm.places.input.insults', 'is not a setting'],
    ['harmful content that is hidden', '{ harm: { places: { input: { hate: hide } } } }', 'harm.places.input.hate', 'is one of let_through, note, ask, refuse'],
    ['a level that does not exist', '{ harm: { places: { input: { hate: { low: note, worst: ask } } } } }', 'harm.places.input.hate.worst', 'is not a setting'],
    ['a worse text with less care', '{ harm: { places: { input: { hate: { low: refuse, high: note } } } } }', 'harm.places.input.hate', 'less care than one of a lower level'],
    ['a level without a rule', '{ harm: { places: { input: { hate: {} } } } }', 'harm.places.input.hate', 'names no level'],
    ['nobody who is told', '{ harm: { tell: [] } }', 'harm.tell', 'names nobody'],
    ['a role that is none', '{ harm: { tell: [Hidden-Word] } }', 'harm.tell.0', 'is not a role'],
    ['a text that helps nobody', '{ harm: { says: { self_harm: hidden-word } } }', 'harm.says.self_harm.any', 'fewer than 20 characters'],
    ['a text in no language', "{ harm: { says: { refused: { german: 'Bitte rufen Sie uns gleich an.' } } } }", 'harm.says.refused.german', 'is not a language'],
    ['nothing or something while the model is away', '{ harm: { away: hidden-word } }', 'harm.away', 'has to be one of '],
  ])('%s is a mistake, so that nobody believes in a rule that does not hold', (_, yaml, field, says) => {
    expect(problems(content(yaml))).toMatchObject([{ field: `areas.finance.content.${field}`, line: expect.any(Number), message: expect.stringContaining(says) }])
    expect(JSON.stringify(problems(content(yaml)))).not.toContain('hidden-word')
  })

  test.each([
    ['a topic without a sentence', '{ topics: [{ name: a, about: law }] }', 'topics.0.about', 'needs a sentence'],
    ['a topic that hides', '{ topics: [{ name: a, about: All about the law., then: hide }] }', 'topics.0.then', 'has to be one of '],
  ])('%s is a mistake', (_, yaml, field, says) => {
    expect(problems(content(yaml))).toContainEqual({ field: `areas.finance.content.${field}`, line: expect.any(Number), message: expect.stringContaining(says) })
  })
})

describe('the servers of the company that check', () => {
  const SECRET = { ...ENV, CHECK_SECRET: 'hidden-word-of-more-than-24-bytes', SHORT: 'hidden-word', OPA_TOKEN: 'hidden-word' }
  const HTTP = 'kind: http, url: https://checks.example.com/nexgile, secret: { env: CHECK_SECRET }'
  const OPA = 'kind: opa, url: https://opa.example.com, path: nexgile/agents/decision'
  const withChecks = (checks: string, area = '') => `${area ? SOUND.replace(/^( {4})timeZone: /m, `$1checks: ${area}\n$1timeZone: `) : SOUND}checks: ${checks}\n`

  test('are read with their usual values, and nobody is asked without them', () => {
    expect(read(SOUND)).toMatchObject({ checks: [], areas: [{ checks: {} }, {}] })
    const { checks, areas } = read(withChecks(`{ export-control: { ${HTTP}, name: Export control }, prices: { ${OPA}, token: { env: OPA_TOKEN }, seconds: 0.5 } }`, '{ export-control: , prices: { away: ask } }'), SECRET)
    expect(checks).toEqual([
      { kind: 'http', id: 'export-control', name: 'Export control', timeoutMs: 3_000, target: { url: 'https://checks.example.com/nexgile', headers: {}, tls: {} }, key: Buffer.from(SECRET.CHECK_SECRET) },
      { kind: 'opa', id: 'prices', name: 'prices', timeoutMs: 500, target: { url: 'https://opa.example.com', headers: { authorization: 'Bearer hidden-word' }, tls: {} }, path: 'nexgile/agents/decision' },
    ])
    expect(areas[0]!.checks).toEqual({ 'export-control': { places: ['to_system'], away: 'stop' }, prices: { places: ['to_system'], away: 'ask' } })
    expect(areas[0]!.written).toContain('checks')
  })

  test.each([
    ['another kind', '{ a: { kind: hidden-word, url: https://x.example.com } }', '', 'checks.a.kind', 'has to be http for a server of your own, opa for an Open Policy Agent, or the service of a cloud'],
    ['no address', `{ a: { kind: http, secret: { env: CHECK_SECRET } } }`, '', 'checks.a.url', 'is missing'],
    ['an address without encryption', `{ a: { ${HTTP.replace('https:', 'http:')} } }`, '', 'checks.a.url', 'has to begin with https://'],
    ['a password in the address', `{ a: { ${HTTP.replace('https://', 'https://me:hidden-word@')} } }`, '', 'checks.a.url', 'has no name, password'],
    ['no secret', '{ a: { kind: http, url: https://x.example.com } }', '', 'checks.a.secret', 'is missing'],
    ['a secret in the file', '{ a: { kind: http, url: https://x.example.com, secret: hidden-word } }', '', 'checks.a.secret', 'does not stand in this file'],
    ['a short secret', '{ a: { kind: http, url: https://x.example.com, secret: { env: SHORT } } }', '', 'checks.a.secret', 'has fewer than 24 bytes'],
    ['a wrong path', `{ a: { ${OPA.replace('nexgile/agents/decision', '/v1/data/x')} } }`, '', 'checks.a.path', 'is not the path of a rule'],
    ['no time at all', `{ a: { ${OPA}, seconds: 0 } }`, '', 'checks.a.seconds', 'has to be'],
    ['a field of the other kind', `{ a: { ${OPA}, secret: { env: CHECK_SECRET } } }`, '', 'checks.a.secret', 'is not a setting'],
    ['an id with a dot', `{ a.b: { ${OPA} } }`, '', 'checks.a.b', 'is not the id of a check'],
    ['two with one name', `{ a: { ${OPA}, name: b }, b: { ${OPA} } }`, '', 'checks', 'has two servers with the same name'],
    ['a server that is not there', `{ a: { ${OPA} } }`, '{ b: }', 'areas.finance.checks.b', 'is no server of "checks"'],
    ['places for an OPA server', `{ a: { ${OPA} } }`, '{ a: { places: [input] } }', 'areas.finance.checks.a.places', 'an OPA server is asked about every read and every action'],
    ['no place', `{ a: { ${HTTP} } }`, '{ a: { places: [] } }', 'areas.finance.checks.a.places', 'names no place'],
    ['another word for away', `{ a: { ${HTTP} } }`, '{ a: { away: hidden-word } }', 'areas.finance.checks.a.away', 'has to be one of '],
  ])('refuses %s', (_, checks, area, field, says) => {
    expect(problems(withChecks(checks, area), SECRET)).toMatchObject([{ field, message: expect.stringContaining(says) }])
  })
})

describe('the services of clouds that check', () => {
  const withChecks = (checks: string, area = '') => `${area ? SOUND.replace(/^( {4})timeZone: /m, `$1checks: ${area}\n$1timeZone: `) : SOUND}checks: ${checks}\n`
  const AZURE = 'kind: azure-content-safety, url: https://acme.cognitiveservices.azure.com/'
  const PERSONAL = 'kind: azure-ai-language, url: https://acme.cognitiveservices.azure.com/'
  const AMAZON = 'kind: bedrock-guardrail, region: eu-central-1, guardrail: gr7made0up, version: 3'
  const GOOGLE = 'kind: model-armor, project: acme-dev, location: europe-west4, template: agents'
  const NVIDIA = 'kind: nemo-guardrails, url: https://rails.example.com/v1/checks, config: agents, model: made-up/model'

  test('are read with their usual values', () => {
    const { checks, areas } = read(withChecks(`{ content-safety: { ${AZURE}, access: machine }, guardrail: { ${AMAZON}, access: machine, seconds: 5 }, armor: { ${GOOGLE}, access: machine, name: Model Armor }, rails: { ${NVIDIA} } }`, '{ content-safety: { places: [to_system, input] }, armor: { places: [input], away: go_on, found: note } }'))
    const plain = { headers: {}, tls: {} }
    expect(checks).toEqual([
      { kind: 'azure-content-safety', id: 'content-safety', name: 'content-safety', timeoutMs: 3_000, target: { url: 'https://acme.cognitiveservices.azure.com', ...plain }, access: 'machine', signInAddress: 'https://login.microsoftonline.com', audience: 'https://cognitiveservices.azure.com', lists: [], orders: true },
      { kind: 'bedrock-guardrail', id: 'guardrail', name: 'guardrail', timeoutMs: 5_000, target: { url: 'https://bedrock-runtime.eu-central-1.amazonaws.com', ...plain }, region: 'eu-central-1', guardrail: 'gr7made0up', version: '3', access: 'machine' },
      { kind: 'model-armor', id: 'armor', name: 'Model Armor', timeoutMs: 3_000, target: { url: 'https://modelarmor.europe-west4.rep.googleapis.com', ...plain }, project: 'acme-dev', location: 'europe-west4', template: 'agents', access: 'machine' },
      { kind: 'nemo-guardrails', id: 'rails', name: 'rails', timeoutMs: 3_000, target: { url: 'https://rails.example.com/v1/checks', ...plain }, config: 'agents', model: 'made-up/model', access: 'none' },
    ])
    expect(areas[0]!.checks).toEqual({ 'content-safety': { places: ['input', 'to_system'], away: 'stop' }, armor: { places: ['input'], away: 'go_on', found: 'note' } })
  })

  test('a key stays where it is, and an address of a private endpoint goes before the usual one', () => {
    const { checks } = read(withChecks(`{ a: { ${AZURE}, access: { key: { env: A_KEY } }, lists: [products], orders: false }, b: { ${AMAZON}, url: https://vpce.example.com/, access: { accessKeyId: { env: ID }, secretAccessKey: { file: ./aws } } }, c: { ${GOOGLE}, access: { serviceAccount: { file: ./google.json } } }, d: { ${AZURE}, access: { tenant: t1, clientId: c1, tokenFile: /var/token } } }`))
    expect(checks).toMatchObject([
      { access: { key: { env: 'A_KEY' } }, lists: ['products'], orders: false }, { target: { url: 'https://vpce.example.com' }, access: { accessKeyId: { env: 'ID' }, secretAccessKey: { file: './aws' } } },
      { access: { serviceAccount: { file: './google.json' } } }, { access: { tenant: 't1', clientId: 'c1', tokenFile: '/var/token' } },
    ])
  })

  test('Azure AI Language: the usual kinds and the language that it sees by itself, or what somebody writes', () => {
    const { checks } = read(withChecks(`{ a: { ${PERSONAL}, access: machine }, b: { ${PERSONAL}, access: { key: { env: A_KEY } }, language: pt-BR, categories: [City, AUTaxFileNumber], sure: 0.8, region: West Europe } }`))
    const [a, b] = checks
    expect(a).toEqual({
      kind: 'azure-ai-language', id: 'a', name: 'a', timeoutMs: 3_000, target: { url: 'https://acme.cognitiveservices.azure.com', headers: {}, tls: {} }, access: 'machine', signInAddress: 'https://login.microsoftonline.com',
      audience: 'https://cognitiveservices.azure.com', language: 'auto', categories: [], sure: 0.5,
    })
    expect(b).toMatchObject({ access: { key: { env: 'A_KEY' } }, language: 'pt-BR', categories: ['City', 'AUTaxFileNumber'], sure: 0.8, region: 'West Europe' })
  })

  test.each([
    ['a kind that Azure does not have', `{ a: { ${PERSONAL}, access: machine, categories: [Town] } }`, '', 'checks.a.categories.0', 'is no kind of personal data as Azure writes it'],
    ['a kind twice', `{ a: { ${PERSONAL}, access: machine, categories: [City, City] } }`, '', 'checks.a.categories', 'names a kind twice'],
    ['a language that is none', `{ a: { ${PERSONAL}, access: machine, language: German } }`, '', 'checks.a.language', 'is not a language'],
    ['more than sure', `{ a: { ${PERSONAL}, access: machine, sure: 80 } }`, '', 'checks.a.sure', '1'],
    ['no access', `{ a: { ${AZURE} } }`, '', 'checks.a.access', 'use machine'],
    ['a key in the file', `{ a: { ${AZURE}, access: { key: hidden-word } } }`, '', 'checks.a.access.key', 'does not stand in this file'],
    ['an address without encryption', `{ a: { ${AZURE.replace('https:', 'http:')}, access: machine } }`, '', 'checks.a.url', 'has to begin with https://'],
    ['no address at Azure', '{ a: { kind: azure-content-safety, access: machine } }', '', 'checks.a.url', 'is missing'],
    ['a region that is none', `{ a: { ${AMAZON.replace('eu-central-1', 'Frankfurt')}, access: machine } }`, '', 'checks.a.region', 'is not the name of an AWS region'],
    ['a guardrail that is none', `{ a: { ${AMAZON.replace('gr7made0up', 'x/../y')}, access: machine } }`, '', 'checks.a.guardrail', 'is not the ID or the ARN'],
    ['a version that is none', `{ a: { ${AMAZON.replace('version: 3', 'version: latest')}, access: machine } }`, '', 'checks.a.version', 'is not the number of a version'],
    ['a template that is a path', `{ a: { ${GOOGLE.replace('template: agents', 'template: projects/x')}, access: machine } }`, '', 'checks.a.template', 'is not the ID of a template'],
    ['a configuration that is not named', `{ a: { ${NVIDIA.replace('config: agents, ', '')} } }`, '', 'checks.a.config', 'is missing'],
    ['a field of another one', `{ a: { ${GOOGLE}, access: machine, region: x } }`, '', 'checks.a.region', 'is not a setting'],
    ['a key service that is not there', `{ a: { ${AZURE}, access: { key: { vault: "kv/safety#key" } } } }`, '', 'checks.a.access.key.vault', 'needs "secrets.vault"'],
    ['no place', `{ a: { ${AZURE}, access: machine } }`, '{ a: { away: ask } }', 'areas.finance.checks.a.places', 'say which texts go to this service'],
    ['nothing said at all', `{ a: { ${AZURE}, access: machine } }`, '{ a: }', 'areas.finance.checks.a.places', 'say which texts go to this service'],
    ['another word for what is found', `{ a: { ${AZURE}, access: machine } }`, '{ a: { places: [input], found: hidden-word } }', 'areas.finance.checks.a.found', 'has to be one of '],
    ['what is found, for a server of the company', '{ a: { kind: opa, url: https://opa.example.com, path: x } }', '{ a: { found: note } }', 'areas.finance.checks.a.found', 'goes with the service of a cloud alone'],
  ])('refuses %s', (_, checks, area, field, says) => {
    expect(problems(withChecks(checks, area))).toMatchObject([{ field, message: expect.stringContaining(says) }])
  })
})

describe('the mail server', () => {
  const SMTP = "  smtp: { url: { env: SMTP_URL }, from: 'Agents <agents@example.com>' }"
  const smtp = (url: string, change: (text: string) => string = (text) => text) => ({ text: change(but('  folder: ./mail', SMTP)), env: { ...ENV, SMTP_URL: url } })

  test('has its address with the login as a secret, and must encrypt unless the settings say no', () => {
    const { text, env } = smtp('smtps://agents:made-up%23@mail.example.com')
    expect(read(text, env).mail).toEqual({ kind: 'smtp', url: 'smtps://agents:made-up%23@mail.example.com', from: 'Agents <agents@example.com>', requireTls: true, replyTo: null })
    const plain = smtp('smtp://127.0.0.1:25', (t) => t.replace("'Agents <agents@example.com>'", 'agents@localhost, requireTls: false'))
    expect(read(plain.text, plain.env).mail).toEqual({ kind: 'smtp', url: 'smtp://127.0.0.1:25', from: 'agents@localhost', requireTls: false, replyTo: null })
  })

  test('who reads an answer by email: an address of an area, otherwise the one for all of them, and nobody without both', () => {
    const text = (mail: string, area = '') => but('  folder: ./mail', `  folder: ./mail${mail && `\n  replyTo: ${mail}`}`).replace(/^areas:\n {2}[a-z-]+:\n/m, (head) => `${head}${area && `    replyTo: ${area}\n`}`)
    const readers = (mail: string, area?: string) => {
      const { mail: server, areas } = read(text(mail, area))
      return [server!.replyTo, areas[0]!.replyTo]
    }
    expect(readers('')).toEqual([null, null])
    expect(readers('service@example.com')).toEqual(['service@example.com', 'service@example.com'])
    expect(readers('service@example.com', 'claims@example.com')).toEqual(['service@example.com', 'claims@example.com'])
    expect(readers('', 'claims@example.com')).toEqual([null, 'claims@example.com'])
    for (const wrong of ['"Service <service@example.com>"', '"a@example.com, b@example.com"', 'service', '"a@example.com\\r\\nBcc: b@example.com"']) {
      expect([wrong, problems(text(wrong))]).toMatchObject([wrong, [{ field: 'mail.replyTo' }]])
      expect([wrong, problems(text('', wrong))]).toMatchObject([wrong, [{ field: expect.stringMatching(/^areas\.[a-z-]+\.replyTo$/) }]])
    }
  })

  test('a mailbox of Microsoft 365, which takes no password: who the program is there, and the addresses of the usual cloud', () => {
    const of = (more: string) => read(but('  folder: ./mail', `  microsoft365: { mailbox: agents@example.com${more} }`)).mail
    const access = 'access: { tenant: example.onmicrosoft.com, clientId: 7c1f, secret: { env: MAIL_SECRET } }'
    // the secret is read when the program signs in, as at a key service: one that was changed needs no start
    expect(of(`, ${access}`)).toEqual({
      kind: 'microsoft365', mailbox: 'agents@example.com', from: 'agents@example.com', server: 'smtp.office365.com:587',
      access: { tenant: 'example.onmicrosoft.com', clientId: '7c1f', secret: { env: 'MAIL_SECRET' } }, signInAddress: 'https://login.microsoftonline.com', audience: 'https://outlook.office365.com', replyTo: null,
    })
    expect(of(", from: 'Agents <agents@example.com>', access: machine, server: smtp.office365.us, signInAddress: https://login.microsoftonline.us, audience: https://outlook.office365.us")).toMatchObject({
      from: 'Agents <agents@example.com>', access: 'machine', server: 'smtp.office365.us:587', signInAddress: 'https://login.microsoftonline.us', audience: 'https://outlook.office365.us',
    })
  })

  const M365 = 'microsoft365: { mailbox: agents@example.com, access: machine }'
  test.each<[what: string, from: string, to: string, field: string, says: string]>([
    ['no mailbox', 'mailbox: agents@example.com, ', '', 'mailbox', 'is missing'],
    ['a mailbox that is no address', 'agents@example.com', 'agents', 'mailbox', 'is not an email address'],
    ['nothing to sign in with', ', access: machine', '', 'access', 'use machine, '],
    ['a secret in the file', 'machine', '{ tenant: t, clientId: c, secret: hidden-word }', 'access.secret', 'Never write a key into the settings'],
    ['a server with the kind of its address', 'machine', 'machine, server: "smtp://smtp.office365.com"', 'server', 'is not the name of a mail server'],
    ['a port that does not exist', 'machine', 'machine, server: "smtp.office365.com:65536"', 'server', 'is not the name of a mail server'],
    ['a sender without an address', 'machine', 'machine, from: Agents', 'from', 'is not a sender'],
  ])('a mailbox of Microsoft 365 with %s', (_, from, to, field, says) => {
    const found = problems(but('  folder: ./mail', `  ${M365.replace(from, to)}`))
    expect(found.map((p) => p.field)).toEqual([`mail.microsoft365.${field}`])
    expect(found[0]!.message).toContain(says)
  })

  const wrong: Array<[what: string, url: string, from: string, to: string, field: string, says: string]> = [
    ['another kind of address', 'https://mail.example.com', '', '', 'mail.smtp.url', 'begins with smtps://'],
    ['a password with a sign that ends the address', 'smtps://agents:hidden-word#1@mail.example.com', '', '', 'mail.smtp.url', '"%23"'],
    ['the address in the file', 'smtps://mail.example.com', '{ env: SMTP_URL }', 'smtps://a:hidden-word@mail.example.com', 'mail.smtp.url', 'is a secret'],
    ['no sender', 'smtps://mail.example.com', ", from: 'Agents <agents@example.com>'", '', 'mail.smtp.from', 'is missing'],
    ['a sender without an address', 'smtps://mail.example.com', 'Agents <agents@example.com>', 'Agents', 'mail.smtp.from', 'is not a sender'],
    ['a sender on two lines', 'smtps://mail.example.com', "'Agents <agents@example.com>'", '"A\\r\\nBcc: x <agents@example.com>"', 'mail.smtp.from', 'is not a sender'],
    ['a server and a folder', 'smtps://mail.example.com', '  smtp:', '  folder: ./mail\n  smtp:', 'mail', 'needs one of "smtp", "microsoft365" and "folder"'],
    ['neither', 'smtps://mail.example.com', SMTP, '  {}', 'mail', 'needs one of "smtp", "microsoft365" and "folder"'],
  ]
  test.each(wrong)('%s', (_, url, from, to, field, says) => {
    const { text, env } = smtp(url, (t) => t.replace(from, to))
    const found = problems(text, env)
    expect(found.map((p) => p.field)).toEqual([field])
    expect(found[0]!.message).toContain(says)
  })
})

describe('one wrong setting', () => {
  const cases: Array<[what: string, from: string, to: string, field: string, says: string]> = [
    ['a setting that does not exist', 'address:', 'port: 4150\naddress:', 'port', 'is not a setting'],
    ['one inside a group', '  clientId: agents', '  clientId: agents\n  client: x', 'signIn.client', 'is not a setting'],
    ['a missing one', 'address: https://tools.example.com/agents\n', '', 'address', 'is missing'],
    ['a missing one inside a group', '  issuer: https://sign-in.example.com\n', '', 'signIn.issuer', 'is missing'],
    ['an empty one', '  clientId: agents', '  clientId: ""', 'signIn.clientId', 'is empty'],
    ['a number for a text', '  clientId: agents', '  clientId: 5', 'signIn.clientId', 'has to be a text'],
    ['a text for a number', '  ownerUrl:', '  connections: many\n  ownerUrl:', 'database.connections', 'has to be a number'],
    ['a number that is too large', '  ownerUrl:', '  connections: 1000\n  ownerUrl:', 'database.connections', 'has to be 200 or less'],
    ['an address without https', 'https://tools.example.com/agents', 'http://tools.example.com/agents', 'address', 'has to begin with https://'],
    ['an address with a password', 'https://tools.example.com/agents', 'https://a:hidden-word@tools.example.com', 'address', 'has to begin with https://'],
    ['an address with a question mark', 'https://sign-in.example.com', 'https://sign-in.example.com/?tenant=1', 'signIn.issuer', 'has to begin with https://'],
    ['no port', 'listen: 127.0.0.1:0', 'listen: 127.0.0.1', 'listen', 'is not an address with a port'],
    ['a port that cannot be', 'listen: 127.0.0.1:0', 'listen: 127.0.0.1:70000', 'listen', 'is not an address with a port'],
    ['a secret in the file', '{ env: DB_URL }', 'postgres://program:hidden-word@db.example.com/agents', 'database.url', 'is a secret, so it does not stand in this file'],
    ['a secret without its variable', '{ env: CLIENT_SECRET }', '{ env: NOT_SET }', 'signIn.clientSecret', 'the variable "NOT_SET" is not set'],
    ['a secret without its file', '{ env: CLIENT_SECRET }', '{ file: not-there }', 'signIn.clientSecret', 'the file "not-there" cannot be read (ENOENT)'],
    ['another database', '{ env: DB_URL }', '{ env: CLIENT_SECRET }', 'database.url', 'is not an address that begins with postgres://'],
    ['a key that is too short', '{ env: ENCRYPTION_KEY }', '{ env: CLIENT_SECRET }', 'encryptionKeys.0.key', 'is not 32 random bytes as base64'],
    ['no key', '  - { id: key-1, key: { env: ENCRYPTION_KEY } }', '  []', 'encryptionKeys', 'needs at least one key'],
    ['a key without its value', '{ id: key-1, key: { env: ENCRYPTION_KEY } }', '{ id: key-1 }', 'encryptionKeys.0.key', 'is missing'],
    ['a lost key as the first one', '{ id: key-1, key: { env: ENCRYPTION_KEY } }', '{ id: key-1, lost: true }', 'encryptionKeys', 'begins with a key that is lost'],
    ['a key that is there and lost', '{ id: key-1, key: { env: ENCRYPTION_KEY } }', '{ id: key-1, key: { env: ENCRYPTION_KEY }, lost: true }', 'encryptionKeys.0.lost', 'says that nobody has the key, and here it is'],
    ['a key that is not lost', '{ id: key-1, key: { env: ENCRYPTION_KEY } }', '{ id: key-1, key: { env: ENCRYPTION_KEY }, lost: false }', 'encryptionKeys.0.lost', 'can only be "true"'],
    ['two keys with one name', '  - { id: key-1, key: { env: ENCRYPTION_KEY } }', '  - { id: key-1, key: { env: ENCRYPTION_KEY } }\n  - { id: key-1, key: { env: ENCRYPTION_KEY } }', 'encryptionKeys', 'has two keys with the same id'],
    ['no scope openid', '  clientId: agents', '  clientId: agents\n  scopes: [email]', 'signIn.scopes', 'needs "openid"'],
    ['a parameter that the program sets itself', '  clientId: agents', '  clientId: agents\n  parameters: { redirect_uri: "https://evil.example" }', 'signIn.parameters.redirect_uri', 'is not a name that can stand here'],
    ['a session longer than a week', '  clientId: agents', '  clientId: agents\n  sessionHours: 169', 'signIn.sessionHours', 'has to be 168 or less'],
    ['a bucket without a key', '  folder: ./objects', '  s3: { bucket: b, region: eu-central-1 }', 'objects.s3.accessKeyId', 'is missing. Or write "access: machine" for the role that the machine, the container or the pod has'],
    ['a bucket with a key and a role', '  folder: ./objects', '  s3: { bucket: b, region: eu-central-1, access: machine, accessKeyId: { env: DB_URL } }', 'objects.s3.access', 'is there beside a key: one of the two is enough'],
    ['a bucket of Amazon without its region', '  folder: ./objects', '  s3: { bucket: b, access: machine }', 'objects.s3.region', 'is missing: Amazon has one address for each region'],
    ['a container with a name that Azure does not take', '  folder: ./objects', '  azure: { address: https://acme.blob.core.windows.net, container: My_Agents, access: machine }', 'objects.azure.container', 'is not the name of a container: 3 to 63 small letters, digits and "-"'],
    ['a container with a key in its address', '  folder: ./objects', "  azure: { address: 'https://acme.blob.core.windows.net?sig=hidden-word', container: agents, access: machine }", 'objects.azure.address', 'has to begin with https://, and has no name, password, "?" or "#" in it (http:// only for 127.0.0.1 and localhost)'],
    ['two object stores', '  folder: ./objects', '  folder: ./objects\n  s3: { bucket: b, region: eu-central-1, accessKeyId: { env: DB_URL }, secretAccessKey: { env: DB_URL } }', 'objects', ONE_PLACE],
    ['no object store', '  folder: ./objects', '  {}', 'objects', ONE_PLACE],
    ['two places for the copies', 'areas:', 'record: { copies: {} }\nareas:', 'record.copies', ONE_PLACE],
    ['no day for the records', '    name: Sales', '    name: Sales\n    recordDays: 0', 'areas.sales.recordDays', 'has to be 1 or more'],
    ['a part of a day', '    name: Sales', '    name: Sales\n    recordDays: 1.5', 'areas.sales.recordDays', 'has to be'],
    ['no day for what was read', '    name: Sales', '    name: Sales\n    observationDays: 0', 'areas.sales.observationDays', 'has to be 1 or more'],
    ['conversations that a role of a package may read', '    name: Sales', '    name: Sales\n    conversations: { textsFor: [finance-lead] }', 'areas.sales.conversations.textsFor.0', 'is not one of'],
    ['a conversation that keeps its release for ever', '    name: Sales', '    name: Sales\n    conversations: { releaseDays: 366 }', 'areas.sales.conversations.releaseDays', 'has to be 365 or less'],
    ['no day for messages', '    name: Sales', '    name: Sales\n    conversations: { messageDays: 0 }', 'areas.sales.conversations.messageDays', 'has to be 1 or more'],
    ['days for summaries alone', '    name: Sales', '    name: Sales\n    conversations: { summaryDays: 90 }', 'areas.sales.conversations.summaryDays', 'needs "messageDays" beside it'],
    ['a summary that goes before its messages', '    name: Sales', '    name: Sales\n    conversations: { messageDays: 30, summaryDays: 7 }', 'areas.sales.conversations.summaryDays', 'is shorter than "messageDays" (30)'],
    ['a word that nobody knows about conversations', '    name: Sales', '    name: Sales\n    conversations: { text: [auditor] }', 'areas.sales.conversations.text', 'is not a setting'],
    ['a time zone that does not exist', 'Europe/Berlin', 'Europe/Berlinn', 'areas.finance.timeZone', 'is not a time zone'],
    ['a shift for a time zone', 'Europe/Berlin', "'+01:00'", 'areas.finance.timeZone', 'is not a time zone'],
    ['an area with a capital', '  sales:', '  Sales:', 'areas.Sales', 'is not the id of an area'],
    ['a role with a space', '      finance-lead:', '      finance lead:', 'areas.finance.roles.finance lead', 'is not a role'],
    ['a role for nobody', '{ groups: [sales-admins] }', '{ groups: [] }', 'areas.sales.roles.administrator', 'names nobody'],
    ['a person without an address', 'owner@acme.test', 'owner', 'areas.finance.roles.administrator.people.0', 'is not an email address'],
    ['an area without an administrator', '      administrator: { groups: [sales-admins] }', '      auditor: { groups: [sales-admins] }', 'areas.sales.roles.administrator', 'is missing: without an administrator'],
  ]
  test.each(cases)('%s', (_, from, to, field, says) => {
    const found = problems(but(from, to))
    expect(found.map((p) => p.field)).toEqual([field])
    expect(found[0]!.message).toContain(says)
  })

  test('names the line, and for a missing one the line of its group', () => {
    expect(problems(but('  clientId: agents', '  clientId: 5'))[0]!.line).toBe(13)
    expect(problems(but('  clientId: agents\n', ''))[0]!).toMatchObject({ field: 'signIn.clientId', line: 11 })
    expect(problems(but('address: https://tools.example.com/agents\n', ''))[0]!.line).toBeUndefined()
  })
})

describe('the network and the models', () => {
  const MODELS = `network:
  proxy: http://proxy.example.com:3128
  noProxy: [.internal.example.com]
models:
  connections:
    claude: { kind: anthropic, key: { env: CLAUDE_KEY } }
  areas:
    finance:
      main: { connection: claude, model: made-up }
`
  const wrong = (from: string, to: string) => {
    expect(MODELS).toContain(from)
    return problems(SOUND + MODELS.replace(from, to))
  }

  test('are read with their defaults, and may be left out', () => {
    const settings = read(SOUND + MODELS)
    expect(settings.folder).toBe(folder)
    expect(settings.network).toEqual({ proxy: 'http://proxy.example.com:3128', noProxy: ['.internal.example.com'], insideHosts: [], otherProxies: [], certificates: [] })
    expect(settings.models.connections.claude).toMatchObject({ kind: 'anthropic', address: 'https://api.anthropic.com', key: { env: 'CLAUDE_KEY' } })
    expect(settings.models.areas.finance!.main).toMatchObject({ connection: 'claude', model: 'made-up', thinking: 'off' })
    expect(read(SOUND)).toMatchObject({ network: { noProxy: [], insideHosts: [], certificates: [] }, models: { connections: {}, areas: {} } })
    expect(read(`${SOUND}models:\nnetwork:\n`).models).toEqual({ exchangeRates: {}, connections: {}, areas: {} })
  })

  test('a mistake in them is told with its field and its line, like every other one, and never with a value', () => {
    expect(wrong('{ env: CLAUDE_KEY }', 'hidden-word')).toEqual([{ field: 'models.connections.claude.key', line: 37, message: expect.stringContaining('say where the key lies: { env: NAME } or { file: /path }') }])
    expect(wrong('kind: anthropic, ', '')).toMatchObject([{ field: 'models.connections.claude.kind', message: expect.stringContaining('openai-compatible, google-gemini, anthropic') }])
    expect(wrong('connection: claude, ', '')).toMatchObject([{ field: 'models.areas.finance.main.connection', message: 'is missing' }])
    expect(wrong('connection: claude', 'connection: gpt')).toMatchObject([{ field: 'models.areas.finance.main.connection', line: 40, message: 'there is no connection "gpt"' }])
    expect(wrong('model: made-up', 'model: made-up, prices: { input: 3, output: "15" }')).toMatchObject([{ field: 'models.areas.finance.main.prices.input', message: 'write a price as text, such as "2.50"' }])
    expect(wrong('model: made-up', 'model: made-up, modell: x')).toMatchObject([{ field: 'models.areas.finance.main.modell', message: 'is not a setting. Do you mean "model"?' }])
    expect(wrong('    finance:', '    marketing:')).toMatchObject([{ field: 'models.areas.marketing', line: 39, message: 'is no area of "areas"' }])
    expect(wrong('http://proxy', 'http://name:hidden-word@proxy')).toMatchObject([{ field: 'network.proxy', message: expect.stringContaining('"proxyLogin"') }])
    expect(wrong('[.internal.example.com]', "['a b']")).toMatchObject([{ field: 'network.noProxy.0', message: 'use the name of a host, or .example.com for all below it' }])
  })
})

describe('the business systems of an area', () => {
  const CONNECTIONS = `    connections:
      ledger:
        kind: http
        settings: { url: https://ledger.example.com/api, sign_in: { header: X-Api-Key }, at_once: 4 }
        secret: { env: LEDGER_KEY }
      stock:
        kind: sql
        settings: { system: postgresql, host: stock.example.com, database: stock, user: agents }
        secret: { file: ./stock-password }
      search:
        kind: mcp
        settings: { url: https://tools.example.com/mcp, sign_in: none }
      desk:
        kind: servicenow
        settings: { url: https://acme.service-now.com, sign_in: { basic: { user: svc.agents } } }
        secret: { env: DESK_PASSWORD }
      handbook:
        kind: sharepoint
        settings: { sites: [https://example.sharepoint.com/sites/handbook], sign_in: { person: { authorize_url: https://login.example.com/authorize, token_url: https://login.example.com/token, client_id: studio, scope: offline_access Sites.Read.All } } }
        secret: { env: HANDBOOK_CLIENT }
`
  const withThem = (change: (text: string) => string = (text) => text) => but('  sales:\n', `${change(CONNECTIONS)}  sales:\n`)
  const wrong = (from: string, to: string) => {
    expect(CONNECTIONS).toContain(from)
    return problems(withThem((text) => text.replace(from, to)))
  }

  test('are read with the place of their secret, which need not be there, and may be left out', () => {
    const [finance, sales] = read(withThem()).areas
    expect(finance!.connections).toEqual([
      { name: 'ledger', kind: 'http', settings: { url: 'https://ledger.example.com/api', sign_in: { header: 'X-Api-Key' }, at_once: 4 }, forTests: false, secret: { env: 'LEDGER_KEY' } },
      { name: 'stock', kind: 'sql', settings: { system: 'postgresql', host: 'stock.example.com', database: 'stock', user: 'agents' }, forTests: false, secret: { file: './stock-password' } },
      { name: 'search', kind: 'mcp', settings: { url: 'https://tools.example.com/mcp', sign_in: 'none' }, forTests: false, secret: null },
      { name: 'desk', kind: 'servicenow', settings: { url: 'https://acme.service-now.com', sign_in: { basic: { user: 'svc.agents' } } }, forTests: false, secret: { env: 'DESK_PASSWORD' } },
      {
        name: 'handbook', kind: 'sharepoint', forTests: false, secret: { env: 'HANDBOOK_CLIENT' },
        settings: { url: 'https://graph.microsoft.com/v1.0', sites: ['https://example.sharepoint.com/sites/handbook'], sign_in: { person: { authorize_url: 'https://login.example.com/authorize', token_url: 'https://login.example.com/token', client_id: 'studio', scope: 'offline_access Sites.Read.All' } } },
      },
    ])
    expect(sales!.connections).toEqual([])
    expect(read(withThem(() => '    connections:\n')).areas[0]!.connections).toEqual([])
  })

  test('say whether tests of a package may call them, and where a system is made for each test', () => {
    const worlds = 'http://127.0.0.1:4151/_dev/worlds'
    const [finance] = read(
      withThem((text) =>
        text
          .replace('secret: { env: LEDGER_KEY }', `secret: { env: LEDGER_KEY }\n        test: { worlds: "${worlds}", system: ledgerly, leaveOut: [tokensIssued] }`)
          .replace('secret: { env: DESK_PASSWORD }', `secret: { env: DESK_PASSWORD }\n        test: { worlds: "${worlds}", system: servicely }`)
          .replace('secret: { file: ./stock-password }', 'secret: { file: ./stock-password }\n        test: true'),
      ),
    ).areas
    expect(Object.fromEntries(finance!.connections.map(({ name, test }) => [name, test]))).toEqual({
      ledger: { worlds, system: 'ledgerly', leaveOut: ['tokensIssued'] }, desk: { worlds, system: 'servicely', leaveOut: [] }, stock: true, search: undefined, handbook: undefined,
    })
    // a draft that somebody tries has no systems of its own yet, so the connection itself has to lead to one for tests
    expect(finance!.connections.filter(({ forTests }) => forTests).map(({ name }) => name)).toEqual(['stock'])
  })

  const KEY = `SHA256:${'A'.repeat(43)}`
  const FILES = `      archive:
        kind: sftp
        settings: { host: files.example.com, user: agents, host_key: "${KEY}", folder: /claims }
        secret: { env: ARCHIVE_PASSWORD }
      contracts:
        kind: sharepoint
        settings: { sites: [https://example.sharepoint.com/sites/legal], files: { folder: https://example.sharepoint.com/sites/legal/Shared%20Documents, may_write: true }, sign_in: { person: { authorize_url: https://login.example.com/authorize, token_url: https://login.example.com/token, client_id: studio, scope: offline_access Sites.ReadWrite.All } } }
        secret: { env: HANDBOOK_CLIENT }
    features: [files]
`
  const withFiles = (change: (text: string) => string = (text) => text) => withThem((text) => change(`${text}${FILES}`))

  test('a server for files, and a folder of SharePoint, are there in an area with files', () => {
    const { connections } = read(withFiles()).areas[0]!
    expect(connections.at(-2)).toEqual({ name: 'archive', kind: 'sftp', settings: { host: 'files.example.com', user: 'agents', host_key: KEY, folder: '/claims' }, forTests: false, secret: { env: 'ARCHIVE_PASSWORD' } })
    expect(connections.at(-1)).toMatchObject({ name: 'contracts', settings: { files: { folder: 'https://example.sharepoint.com/sites/legal/Shared%20Documents', may_write: true } } })
    // and nowhere else: what was there before the switch stays as it is
    expect(problems(withFiles((text) => text.replace('    features: [files]\n', '')))).toMatchObject([
      { field: 'areas.finance.connections.archive.kind', message: expect.stringContaining('Write "features: [files]"') },
      { field: 'areas.finance.connections.contracts.settings.files', message: expect.stringContaining('Write "features: [files]"') },
    ])
  })
  test.each<[string, string, string, string, string]>([
    ['no key of the server', `host_key: "${KEY}", `, '', 'archive.settings.host_key', 'is missing'],
    ['a key that is no fingerprint', `"${KEY}"`, '"AAAAC3NzaC1lZDI1NTE5"', 'archive.settings.host_key', 'ssh-keygen -l'],
    ['an address in place of a host', 'host: files.example.com', 'host: "sftp://files.example.com"', 'archive.settings.host', 'without "sftp://"'],
    ['a folder that leads out', 'folder: /claims', 'folder: /claims/../..', 'archive.settings.folder', 'Leave out ".."'],
    ['a password in the settings', 'folder: /claims', 'folder: /claims, password: hidden-word', 'archive.settings.password', 'is not a setting'],
    ['a server without its secret', '        secret: { env: ARCHIVE_PASSWORD }\n', '', 'archive.secret', 'is missing'],
    ['a server that is made for each test', '        secret: { env: ARCHIVE_PASSWORD }\n', '        secret: { env: ARCHIVE_PASSWORD }\n        test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: files }\n', 'archive.test', 'has to be true'],
    ['a folder of another site', 'files: { folder: https://example.sharepoint.com/sites/legal/', 'files: { folder: https://example.sharepoint.com/sites/other/', 'contracts.settings.files.folder', 'in none of the sites'],
    ['files that are put there with a right to read', 'Sites.ReadWrite.All', 'Sites.Read.All', 'contracts.settings.sign_in.person.scope', 'Without a permission to write'],
    ['a right to write that nobody uses', ', may_write: true', '', 'contracts.settings.sign_in.person.scope', 'only reads'],
  ])('files: %s', (_, from, to, at, says) => {
    expect(FILES).toContain(from)
    const all = problems(withFiles((text) => text.replace(FILES, FILES.replace(from, to))))
    expect(all).toMatchObject([{ field: `areas.finance.connections.${at}`, line: expect.any(Number), message: expect.stringContaining(says) }])
    expect(JSON.stringify(all)).not.toContain('hidden-word')
  })

  test('an area for tests goes without some, and no other area does', () => {
    const leaves = (names: string, forTests = true) => withThem((text) => `    connectionsLeftOut: ${names}\n${forTests ? '    forTests: true\n' : ''}${text}`)
    expect(read(leaves('[erp, warehouse]')).areas.map(({ connectionsLeftOut }) => connectionsLeftOut)).toEqual([['erp', 'warehouse'], []])
    expect(problems(leaves('[erp]', false))).toMatchObject([{ field: 'areas.finance.connectionsLeftOut', message: expect.stringContaining('only for an area with "forTests: true"') }])
    expect(problems(leaves('[erp, ledger]'))).toMatchObject([{ field: 'areas.finance.connectionsLeftOut.1', message: 'is also under "connections"' }])
    expect(problems(leaves('[Ledger]'))).toMatchObject([{ field: 'areas.finance.connectionsLeftOut.0', message: 'is not the name of a connection' }])
  })

  const field = 'areas.finance.connections'
  const testIs = (value: string): [string, string] => ['        secret: { env: LEDGER_KEY }\n', `        secret: { env: LEDGER_KEY }\n        test: ${value}\n`]
  test.each<[string, string, string, string, string]>([
    ['tests with a word that is no answer', ...testIs('false'), `${field}.ledger.test`, 'is true for a system that is there for tests, or { worlds, system } for one that is made for each test'],
    ['a place for tests without the name of the system', ...testIs('{ worlds: "http://127.0.0.1:4151/_dev/worlds" }'), `${field}.ledger.test.system`, 'is missing'],
    ['a place for tests with a login in it', ...testIs('{ worlds: "http://clerk:hidden-word@127.0.0.1:4151/_dev/worlds", system: ledgerly }'), `${field}.ledger.test.worlds`, 'no login in it'],
    ['a database that is made for each test', '        secret: { file: ./stock-password }\n', '        secret: { file: ./stock-password }\n        test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: stockly }\n', `${field}.stock.test`, 'has to be true'],
    ['a name that no package can write', '      ledger:', '      Ledger:', `${field}.Ledger`, 'is not a name that can stand here'],
    ['a library without its site', 'sites: [https://example.sharepoint.com/sites/handbook]', 'sites: []', `${field}.handbook.settings.sites`, 'has to be 1 or more'],
    ['documents that nobody may read', 'https://login.example.com/token, client_id: studio, scope: offline_access Sites.Read.All }', 'https://login.example.com/token, client_id: studio }', `${field}.handbook.settings.sign_in.person.scope`, 'Without a permission to read'],
    ['a kind that nobody speaks', 'kind: http', 'kind: soap', `${field}.ledger.kind`, 'http, index, mcp, servicenow, sftp, sharepoint, sql, web or worker'],
    ['no kind', '        kind: http\n', '', `${field}.ledger.kind`, 'http, index, mcp, servicenow, sftp, sharepoint, sql, web or worker'],
    ['no settings', '        settings: { url: https://tools.example.com/mcp, sign_in: none }\n', '', `${field}.search.settings`, 'is missing'],
    ['no address', 'url: https://ledger.example.com/api, ', '', `${field}.ledger.settings.url`, 'is missing'],
    ['a login in the address', 'https://ledger', 'https://clerk:hidden-word@ledger', `${field}.ledger.settings.url`, 'Take the name and the password out'],
    ['no encryption', 'https://ledger', 'http://ledger', `${field}.ledger.settings.url`, 'is not encrypted'],
    ['a setting of another kind', 'at_once: 4', 'port: 4', `${field}.ledger.settings.port`, 'is not a setting'],
    ['a sign-in that does not exist', '{ header: X-Api-Key }', 'digest', `${field}.ledger.settings.sign_in`, 'bearer'],
    ['the secret itself', '{ env: LEDGER_KEY }', 'hidden-word', `${field}.ledger.secret`, 'is a secret, so it does not stand in this file: write { env: NAME }'],
    ['the secret itself in a group', '{ env: LEDGER_KEY }', '{ value: hidden-word }', `${field}.ledger.secret`, 'is a secret'],
    ['a sign-in without its secret', '        secret: { env: LEDGER_KEY }\n', '', `${field}.ledger.secret`, 'is missing: write { env: NAME }'],
    ['a database without a password', '        secret: { file: ./stock-password }\n', '', `${field}.stock.secret`, 'is missing'],
    ['a key service that the settings do not know', '{ env: LEDGER_KEY }', '{ vault: secret/data/finance/ledger#key }', `${field}.ledger.secret.vault`, 'needs "secrets.vault"'],
    ['the address of an API in place of the instance', 'https://acme.service-now.com', 'https://acme.service-now.com/api/now', `${field}.desk.settings.url`, 'Write only the address of the instance'],
    // only the command line of a developer starts one, and gives the Runtime an address for it
    ['a server that is a program', '        settings: { url: https://tools.example.com/mcp, sign_in: none }\n', '        program: { command: [npx, a-server] }\n        settings: { url: https://tools.example.com/mcp, sign_in: none }\n', `${field}.search.program`, 'is not a setting'],
    ['a program among the settings of a server', 'url: https://tools.example.com/mcp, ', 'url: https://tools.example.com/mcp, command: npx, ', `${field}.search.settings.command`, 'is not a setting'],
    ['a server at its standard input', 'https://tools.example.com/mcp', 'stdio://a-server', `${field}.search.settings.url`, 'https'],
    ['a secret that nobody sends', 'sign_in: none }\n', 'sign_in: none }\n        secret: { env: LEDGER_KEY }\n', `${field}.search.secret`, 'is never sent'],
  ])('%s', (_, from, to, at, says) => {
    expect(wrong(from, to)).toMatchObject([{ field: at, line: expect.any(Number), message: expect.stringContaining(says) }])
  })
})

describe('a ready connection of an area', () => {
  const TASKS = `    features: [connections]
    connections:
      to-do:
        kind: app
        settings: { app: todoist, sign_in: key, actions: [find-tasks, make-task], only: { make-task: { project: [p-1] } } }
        secret: { env: TASKS_KEY }
`
  const withThem = (change: (text: string) => string = (text) => text) => but('  sales:\n', `${change(TASKS)}  sales:\n`)
  const own = '{ app: todoist, sign_in: key, actions: [find-tasks, make-task], only: { make-task: { project: [p-1] } } }'

  test('is read as it is written: its addresses and its rights stand in the catalogue, not here', () => {
    expect(read(withThem()).areas[0]!.connections).toEqual([
      { name: 'to-do', kind: 'app', settings: { app: 'todoist', sign_in: 'key', actions: ['find-tasks', 'make-task'], only: { 'make-task': { project: ['p-1'] } } }, forTests: false, secret: { env: 'TASKS_KEY' } },
    ])
  })

  const field = 'areas.finance.connections.to-do'
  test.each<[string, string, string, string, string]>([
    ['without its switch', '    features: [connections]\n', '', `${field}.kind`, 'Write "features: [connections]" beside "connections" to switch them on'],
    ['a system that the catalogue does not have', 'app: todoist', 'app: todolist', `${field}.settings.app`, 'has no system "todolist"'],
    ['an action that the system does not have', '[find-tasks, make-task]', '[find-tasks, fly]', `${field}.settings.actions.1`, 'Todoist has no action "fly"'],
    ['a bound that nobody can hold', '{ project: [p-1] }', '{ title: [x] }', `${field}.settings.only.make-task.title`, 'Nobody can hold "title"'],
    ['a field that the system does not have', 'sign_in: key,', 'sign_in: key, fields: { site: acme },', `${field}.settings.fields.site`, 'has no such field'],
    ['a sign-in that the system does not have', 'sign_in: key', 'sign_in: { program: { client_id: x } }', `${field}.settings.sign_in`, 'does not sign in like this'],
    ['an address that somebody writes down', 'app: todoist,', 'app: todoist, url: https://example.com,', `${field}.settings.url`, 'is not a setting'],
    ['no secret', '        secret: { env: TASKS_KEY }\n', '', `${field}.secret`, 'is missing'],
    ['a start that the system does not have', 'sign_in: key,', 'sign_in: key, starts: [task-lost],', `${field}.settings.starts.0`, 'Todoist has no start "task-lost"'],
    ['a bound of a start that nobody can hold', 'make-task: { project: [p-1] }', 'task-finished: { title: [x] }', `${field}.settings.only.task-finished.title`, 'Nobody can hold "title"'],
    ['the secret of the events itself', '{ env: TASKS_KEY }\n', '{ env: TASKS_KEY }\n        events: { secret: hidden-word }\n', `${field}.events.secret`, 'is a secret'],
    ['events without their secret', '{ env: TASKS_KEY }\n', '{ env: TASKS_KEY }\n        events: { oldSecret: { env: X } }\n', `${field}.events.secret`, 'write { env: NAME }'],
    ['the secret itself', '{ env: TASKS_KEY }', 'hidden-word', `${field}.secret`, 'is a secret'],
    ['a made-up copy that is not marked as one', 'app: todoist,', 'app: todoist, made_up: "http://127.0.0.1:4154",', `${field}.settings.made_up`, 'Write "test: true" beside "settings"'],
    ['a made-up copy without encryption on another machine', own, `{ app: todoist, sign_in: key, made_up: "http://copy.example.com" }\n        test: true`, `${field}.settings.made_up`, 'is not encrypted'],
  ])('%s', (_, from, to, at, says) => {
    expect(TASKS).toContain(from)
    expect(problems(withThem((text) => text.replace(from, to)))).toMatchObject([{ field: at, line: expect.any(Number), message: expect.stringContaining(says) }])
  })

  test('says where the secrets of its events lie, and what may start a run', () => {
    const [found] = read(withThem((text) => text.replace('sign_in: key,', 'sign_in: key, starts: [task-finished],').replace('{ env: TASKS_KEY }\n', '{ env: TASKS_KEY }\n        events: { secret: { env: NEW }, oldSecret: { file: ./old } }\n'))).areas[0]!.connections
    expect(found).toMatchObject({ settings: { starts: ['task-finished'] }, secret: { env: 'TASKS_KEY' }, events: { places: [{ env: 'NEW' }, { file: './old' }] } })
  })

  test('may lead to a made-up copy for tests, and to one that is made for each test', () => {
    const [marked, made] = ['test: true', 'test: { worlds: "http://127.0.0.1:4154/_dev/worlds", system: todoist }'].map((line, index) =>
      read(withThem((text) => (index === 0 ? text.replace('app: todoist,', 'app: todoist, made_up: "http://127.0.0.1:4154",') : text).replace('{ env: TASKS_KEY }\n', `{ env: TASKS_KEY }\n        ${line}\n`))).areas[0]!.connections[0]!)
    expect([marked!.forTests, marked!.settings.made_up, made!.forTests, made!.test]).toEqual([true, 'http://127.0.0.1:4154', false, { worlds: 'http://127.0.0.1:4154/_dev/worlds', system: 'todoist', leaveOut: [] }])
  })

  test('says for its tests whose account the one of the area is, because nobody can agree there', () => {
    const WORLDS = 'worlds: "http://127.0.0.1:4154/_dev/worlds", system: todoist'
    const at = (signIn: string, line: string, more = '') => withThem((text) => text.replace('sign_in: key', `sign_in: ${signIn}${more}`).replace('{ env: TASKS_KEY }\n', `{ env: TASKS_KEY }\n        test: ${line}\n`))
    const byConsent = '{ area: { client_id: nexgile } }'
    // a made-up copy for every day, and one of its own for each test
    const [both] = read(at(byConsent, `{ ${WORLDS}, account: mia }`, ', made_up: "http://127.0.0.1:4154"')).areas[0]!.connections
    expect([both!.forTests, both!.test]).toEqual([true, { worlds: 'http://127.0.0.1:4154/_dev/worlds', system: 'todoist', leaveOut: [], account: 'mia' }])
    for (const [signIn, line, says] of [
      [byConsent, `{ ${WORLDS} }`, 'is missing: whose account over there is the one of the area'],
      ['key', `{ ${WORLDS}, account: mia }`, 'is only for a connection with "sign_in: { area: … }"'],
      ['{ person: { client_id: nexgile } }', `{ ${WORLDS}, account: mia }`, 'is only for a connection with "sign_in: { area: … }"'],
    ] as const)
      expect(problems(at(signIn, line))).toMatchObject([{ field: `${field}.test.account`, line: expect.any(Number), message: expect.stringContaining(says) }])
  })
})

describe('the action workers of an area', () => {
  const WORKERS = `    connections:
      prices:
        kind: worker
        settings:
          functions:
            computeTax: { secrets: [table] }
            book: { secrets: [bank, table] }
        secrets:
          table: { env: TAX_TABLE }
          bank: { file: ./bank }
        test: true
      calendar: { kind: worker }
      ledger: { kind: http, settings: { url: https://ledger.example.com, sign_in: bearer }, secret: stored }
`
  const withThem = (change: (text: string) => string = (text) => text) => but('  sales:\n', `${change(WORKERS)}  sales:\n`)

  test('are read with the secrets of their functions, and may have none', () => {
    expect(read(withThem()).areas[0]!.connections).toEqual([
      {
        name: 'prices',
        kind: 'worker',
        settings: { functions: { computeTax: { secrets: ['table'] }, book: { secrets: ['bank', 'table'] } } },
        forTests: true,
        secret: null,
        test: true,
        moreSecrets: [{ name: 'prices-table', field: 'table', place: { env: 'TAX_TABLE' } }, { name: 'prices-bank', field: 'bank', place: { file: './bank' } }],
      },
      { name: 'calendar', kind: 'worker', settings: { functions: {} }, forTests: false, secret: null, moreSecrets: [] },
      { name: 'ledger', kind: 'http', settings: { url: 'https://ledger.example.com', sign_in: 'bearer' }, forTests: false, secret: 'stored' },
    ])
  })

  test('come to the tests of a package with "test", and work on a system that is made for each test when it says where', () => {
    const made = read(withThem((text) => text.replace('test: true', 'test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }'))).areas[0]!.connections
    const plain = read(withThem()).areas[0]!.connections
    expect([plain[0]!.test, plain[1]!.test, made[0]!.test]).toEqual([true, undefined, { worlds: 'http://127.0.0.1:4151/_dev/worlds', system: 'ledgerly', leaveOut: [] }])
    // its functions do not know such a system in a draft that somebody tries
    expect(made[0]!.forTests).toBeFalse()
  })

  test('may keep a secret in the Runtime, where an administrator gives it', () => {
    const [prices] = read(withThem((text) => text.replace('{ env: TAX_TABLE }', 'stored'))).areas[0]!.connections
    expect(prices!.moreSecrets).toEqual([{ name: 'prices-table', field: 'table', place: 'stored' }, { name: 'prices-bank', field: 'bank', place: { file: './bank' } }])
  })

  const field = 'areas.finance.connections'
  test.each<[string, string, string, string, string]>([
    ['tests with a word that is no answer', 'test: true', 'test: false', `${field}.prices.test`, 'is true for'],
    ['a place for tests without the name of the system', 'test: true', 'test: { worlds: "http://127.0.0.1:4151/_dev/worlds" }', `${field}.prices.test.system`, 'is missing'],
    ['a secret that is not there', '          bank: { file: ./bank }\n', '', `${field}.prices.settings.functions.book.secrets.0`, 'names "bank", which is missing in "secrets"'],
    ['a secret that no function gets', '[bank, table]', '[table]', `${field}.prices.secrets.bank`, 'goes to nobody'],
    ['the secret itself', '{ env: TAX_TABLE }', 'hidden-word', `${field}.prices.secrets.table`, 'is a secret, so it does not stand in this file: write { env: NAME }'],
    ['a key service that the settings do not know', '{ env: TAX_TABLE }', '{ aws: tax }', `${field}.prices.secrets.table.aws`, 'needs "secrets.aws"'],
    ['a secret as another kind has it', '{ kind: worker }', '{ kind: worker, secret: { env: KEY } }', `${field}.calendar.secret`, 'is not a setting'],
    ['an address: the worker comes to the Runtime', '{ kind: worker }', '{ kind: worker, settings: { url: https://worker.example.com } }', `${field}.calendar.settings.url`, 'is not a setting'],
    ['the name of another secret', '      calendar:', '      prices-table:', `${field}.prices.secrets.table`, 'makes the name "prices-table", which another connection or secret of this area has already'],
    ['a name that is too long together', '      prices:', `      ${'p'.repeat(60)}:`, `${field}.${'p'.repeat(60)}.secrets.table`, 'has more than 63 characters'],
  ])('%s', (_, from, to, at, says) => {
    expect(WORKERS).toContain(from)
    expect(problems(withThem((text) => text.replace(from, to)))[0]).toMatchObject({ field: at, line: expect.any(Number), message: expect.stringContaining(says) })
  })
})

describe('the secrets of events', () => {
  const EVENTS = `    events:
      refunds.refund.order-returned: { secret: { env: SHOP_SECRET }, oldSecret: { file: ./shop-secret-old } }
      refunds.refund.2nd: { secret: { file: ./partner-secret } }
`
  const withThem = (change: (text: string) => string = (text) => text) => but('  sales:\n', `${change(EVENTS)}  sales:\n`)

  test('are read with their places, and may be left out', () => {
    expect(read(withThem()).areas.map(({ events }) => events)).toEqual([[
      { trigger: 'refunds.refund.order-returned', places: [{ env: 'SHOP_SECRET' }, { file: './shop-secret-old' }] },
      { trigger: 'refunds.refund.2nd', places: [{ file: './partner-secret' }] },
    ], []])
    expect(read(withThem(() => '    events:\n')).areas[0]!.events).toEqual([])
  })

  const field = 'areas.finance.events'
  const trigger = `${field}.refunds.refund.order-returned`
  test.each<[string, string, string, string, string]>([
    ['the secret itself', '{ env: SHOP_SECRET }', 'hidden-word', `${trigger}.secret`, 'is a secret, so it does not stand in this file: write { env: NAME }'],
    ['the secret itself in place of the group', '{ secret: { file: ./partner-secret } }', 'hidden-word', `${field}.refunds.refund.2nd`, 'needs "secret": write { env: NAME }'],
    ['no secret', 'secret: { env: SHOP_SECRET }, ', '', `${trigger}.secret`, 'is a secret'],
    ['a secret in the Runtime', '{ env: SHOP_SECRET }', 'stored', `${trigger}.secret`, 'cannot be stored in the Runtime: write { env: NAME }'],
    ['a key service that the settings do not know', '{ file: ./shop-secret-old }', '{ aws: shop }', `${trigger}.oldSecret.aws`, 'needs "secrets.aws"'],
    ['a name without its workflow', 'refunds.refund.order-returned', 'order-returned', `${field}.order-returned`, 'is not the name of a start: write the package, the workflow and the id'],
    ['a field that does not exist', 'oldSecret', 'old', `${trigger}.old`, 'is not a setting'],
  ])('%s', (_, from, to, at, says) => {
    expect(EVENTS).toContain(from)
    expect(problems(withThem((text) => text.replace(from, to)))).toMatchObject([{ field: at, line: expect.any(Number), message: expect.stringContaining(says) }])
  })
})

describe('the hash keys', () => {
  const KEYS = `    hashKeys:
      partner: { env: PARTNER_KEY }
      addresses-2027: { file: ./addresses-key }
`
  const withThem = (change: (text: string) => string = (text) => text) => but('  sales:\n', `${change(KEYS)}  sales:\n`)

  test('are read with their places, and may be left out', () => {
    expect(read(withThem()).areas.map(({ hashKeys }) => hashKeys)).toEqual([[{ name: 'partner', place: { env: 'PARTNER_KEY' } }, { name: 'addresses-2027', place: { file: './addresses-key' } }], []])
    expect(read(withThem(() => '    hashKeys:\n')).areas[0]!.hashKeys).toEqual([])
  })

  const field = 'areas.finance.hashKeys'
  test.each<[string, string, string, string, string]>([
    ['the key itself', '{ env: PARTNER_KEY }', 'hidden-word', `${field}.partner`, 'is a secret, so it does not stand in this file: write { env: NAME }'],
    ['a key in the Runtime', '{ env: PARTNER_KEY }', 'stored', `${field}.partner`, 'cannot be stored in the Runtime: write { env: NAME }'],
    ['a key service that the settings do not know', '{ env: PARTNER_KEY }', '{ vault: "secret/data/keys#partner" }', `${field}.partner.vault`, 'needs "secrets.vault"'],
    ['a name with a capital letter', 'partner:', 'Partner:', `${field}.Partner`, 'is not the name of a hash key: small letters, digits and "-", at most 64'],
    ['a name that is too long', 'partner:', `${'p'.repeat(65)}:`, `${field}.${'p'.repeat(65)}`, 'is not the name of a hash key'],
    ['two places', '{ env: PARTNER_KEY }', '{ env: PARTNER_KEY, file: ./key }', `${field}.partner`, 'write { env: NAME }'],
    ['too many', KEYS, `    hashKeys:\n${Array.from({ length: 101 }, (_, at) => `      key-${at}: { env: PARTNER_KEY }\n`).join('')}`, field, 'has more than 100 keys'],
  ])('%s', (_, from, to, at, says) => {
    expect(KEYS).toContain(from)
    const found = problems(withThem((text) => text.replace(from, to)))
    expect(found).toMatchObject([{ field: at, line: expect.any(Number), message: expect.stringContaining(says) }])
    expect(JSON.stringify(found)).not.toContain('hidden-word')
  })
})

describe('the key services of the company', () => {
  const services = (text: string, secret: string) => but('  sales:\n', `    connections:\n      ledger: { kind: http, settings: { url: https://ledger.example.com, sign_in: bearer }, secret: ${secret} }\n  sales:\n`).replace('areas:\n', `secrets:\n${text}\nareas:\n`)
  test('are read, and a connection names a place in them', () => {
    expect(read(SOUND).secrets).toEqual({})
    const settings = read(services('  vault: { address: "https://vault.example.com:8200/", access: { roleId: finance, secretId: { file: ./vault-id } } }', '{ vault: secret/data/finance/ledger#key }'))
    expect(settings.secrets).toEqual({ vault: { address: 'https://vault.example.com:8200', access: { roleId: 'finance', secretId: { file: './vault-id' }, mount: 'approle' } } })
    expect(settings.areas[0]!.connections[0]!.secret).toEqual({ vault: 'secret/data/finance/ledger#key' })
    expect(read(services('  aws: { region: eu-central-1, access: machine }', 'stored')).areas[0]!.connections[0]!.secret).toBe('stored')
  })

  test('a mistake names the field, and no value', () => {
    expect(problems(services('  vault: { address: https://vault.example.com, access: { token: hidden-word } }\n  gcp: {}', '{ vault: secret/../hidden-word#key }')).map(({ field, message }) => `${field} ${message}`)).toEqual([
      'secrets.vault.access.token say where the key lies: { env: NAME } or { file: /path }. Never write a key into the settings',
      'secrets.gcp is not a setting',
      'areas.finance.connections.ledger.secret.vault use a path and a field, such as secret/data/finance/ledger#key, or secret/data/finance/ledger#* for all its fields together',
    ])
  })
})

describe('the secrets of an area by their names', () => {
  /** An area with these secrets, and a connection that signs in with one of them. */
  const area = (secrets: string, named: string) => but('  sales:\n', `    features: [connections, flows]\n    secrets:\n${secrets}
    connections:
      ledger: { kind: http, settings: { url: https://ledger.example.com, sign_in: bearer }, secret: { named: ${named} } }
  sales:\n`)

  test('one that is a key for steps that encrypt and sign signs in nowhere (#2169)', () => {
    const both = '      shop: { place: { env: SHOP } }\n      north-pgp: { place: { env: NORTH }, purposes: [lock, sign] }'
    expect(read(area(both, 'shop')).areas[0]!.secrets).toMatchObject({ shop: { place: { env: 'SHOP' } }, 'north-pgp': { purposes: ['lock', 'sign'] } })
    expect(problems(area(both, 'north-pgp')).map(({ field, message }) => `${field} ${message}`)).toEqual([
      'areas.finance.connections.ledger.secret The secret "north-pgp" is a key for steps that encrypt and sign. It never leaves the Runtime, so nothing signs in with it.',
    ])
  })
  test.each([
    ['none', '[]', 'purposes'],
    ['one twice', '[lock, lock]', 'names a purpose twice'],
    ['another one', '[open]', 'purposes'],
  ])('the purposes of a key: %s is a mistake', (_name, purposes, says) => {
    expect(problems(area(`      shop: { place: { env: SHOP } }\n      north-pgp: { purposes: ${purposes} }`, 'shop')).map(({ field, message }) => `${field} ${message}`)).toEqual([expect.stringContaining(says)])
  })
})

describe('development', () => {
  const WORKER_KEY = `nxr_${'made-up'.padEnd(43, '0')}`
  const dev = (from: string, to: string): string => {
    expect(DEVELOPMENT).toContain(from)
    return DEVELOPMENT.replace(from, to)
  }

  test('is read: without a sign-in service, with three people, and every area is one for tests, whatever it says', () => {
    const settings = read(dev('    name: Development', '    name: Development\n    forTests: false'))
    expect(settings.signIn).toBeNull()
    expect(settings.development).toEqual({
      key: ENV.DEVELOPMENT_KEY!,
      people: [
        { email: 'developer@localhost', name: 'Developer' },
        { email: 'colleague@localhost', name: 'Colleague' },
        { email: 'second-colleague@localhost', name: 'Second colleague' },
      ],
      endsWithInput: false,
      workerKey: null,
      recording: null,
    })
    expect(read(dev('  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  recording: { folder: . }')).development!.recording).toEqual({ folder: folder, play: null })
    expect(read(dev('  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  recording: { folder: ./kept, play: ./then.json }')).development!.recording).toEqual({ folder: join(folder, 'kept'), play: join(folder, 'then.json') })
    expect(read(dev('  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  workerKey: { env: WORKER_KEY }'), { ...ENV, WORKER_KEY }).development!.workerKey).toBe(WORKER_KEY)
    // and a page or an email calls an area a test only where the file does: here everything is made up, and everybody who works here knows it
    expect(settings.areas.map(({ forTests, isSaidForTests }) => [forTests, isSaidForTests])).toEqual([[true, false]])
    expect(read(dev('    name: Development', '    name: Development\n    forTests: true')).areas[0]).toMatchObject({ forTests: true, isSaidForTests: true })
    expect(read(dev('  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  people: { kim@localhost: Kim }')).development!.people).toEqual([{ email: 'kim@localhost', name: 'Kim' }])
    // every other installation
    expect(read(SOUND)).toMatchObject({ development: null, areas: [{ forTests: false, isSaidForTests: false }, { forTests: false, isSaidForTests: false }] })
  })

  test.each(['127.0.0.1:4170', 'localhost:4170', "'[::1]:4170'", '127.9.9.9:4170'])('listens on %s', (listen) => {
    expect(problems(dev('listen: 127.0.0.1:0', `listen: ${listen}`))).toEqual([])
  })

  const cases: Array<[what: string, from: string, to: string, field: string, says: string]> = [
    ['every address of the machine', 'listen: 127.0.0.1:0', 'listen: 0.0.0.0:4170', 'listen', 'In development the Runtime listens on 127.0.0.1 and nowhere else'],
    ['the same with IPv6', 'listen: 127.0.0.1:0', "listen: '[::]:4170'", 'listen', 'is not an address of this machine alone'],
    ['an address in the network', 'listen: 127.0.0.1:0', 'listen: 192.168.1.5:4170', 'listen', 'is not an address of this machine alone'],
    ['a name that only begins like this machine', 'listen: 127.0.0.1:0', 'listen: 127.0.0.1.example.com:4170', 'listen', 'is not an address of this machine alone'],
    ['another spelling of an address', 'listen: 127.0.0.1:0', 'listen: 0x7f000001:4170', 'listen', 'is not an address of this machine alone'],
    ['a name that people open from elsewhere', 'http://127.0.0.1:4170', 'https://tools.example.com', 'address', 'is not an address of this machine alone'],
    ['a sign-in service beside it', 'areas:', 'signIn: { issuer: "https://sign-in.example.com", clientId: agents }\nareas:', 'signIn', 'does not go together with "development"'],
    ['no login of the owner', '  ownerUrl: { env: DB_OWNER_URL }\n', '', 'database.ownerUrl', 'is missing'],
    ['a key that others could guess', '{ env: DEVELOPMENT_KEY }', '{ env: CLIENT_SECRET }', 'development.key', 'is not 32 to 200 random letters'],
    ['a key in the file', '{ env: DEVELOPMENT_KEY }', 'hidden-word', 'development.key', 'is a secret'],
    ['no key', '  key: { env: DEVELOPMENT_KEY }', '  {}', 'development.key', 'is missing'],
    ['a key of the worker that is no access key', '  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  workerKey: { env: DEVELOPMENT_KEY }', 'development.workerKey', 'is not like an access key'],
    ['a key of the worker in the file', '  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  workerKey: hidden-word', 'development.workerKey', 'is a secret'],
    ['nobody', '  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  people: {}', 'development.people', 'names nobody'],
    ['a person without an address', '  key: { env: DEVELOPMENT_KEY }', '  key: { env: DEVELOPMENT_KEY }\n  people: { kim: Kim }', 'development.people.kim', 'is not an email address'],
  ]
  test.each(cases)('is refused with %s', (_, from, to, field, says) => {
    const found = problems(dev(from, to))
    expect(found.map((p) => p.field)).toEqual([field])
    expect(found[0]!.message).toContain(says)
  })

  test('"development:" with nothing behind it is not development: the sign-in service is missing then', () => {
    expect(problems(dev('development:\n  key: { env: DEVELOPMENT_KEY }', 'development:')).map((p) => p.field)).toEqual(['signIn'])
  })
})

describe('a file with many mistakes', () => {
  test('five wrong settings: all five are named at once', () => {
    const text = SOUND.replace('listen: 127.0.0.1:0', 'listen: nowhere').replace('{ env: DB_URL }', '{ env: NOT_SET }').replace('issuer: https:', 'issuer: http:').replace('Europe/Berlin', 'Berlin').replace('areas:\n', 'colour: red\nareas:\n')
    expect(problems(text).map((p) => p.field).sort()).toEqual(['areas.finance.timeZone', 'colour', 'database.url', 'listen', 'signIn.issuer'])
  })

  test('five wrong settings in the same group', () => {
    const text = SOUND.replace('  finance:', '  Finance:').replace('name: Finance', 'name: 1').replace('Europe/Berlin', 'Berlin').replace('approver: { groups: [finance-leads] }', 'approver: {}').replace('finance-lead: { groups: [finance-leads] }', 'Lead: { groups: [5] }')
    expect(problems(text).map((p) => p.field).sort()).toEqual(['areas.Finance', 'areas.Finance.name', 'areas.Finance.roles.Lead', 'areas.Finance.roles.Lead.groups.0', 'areas.Finance.roles.approver', 'areas.Finance.timeZone'])
  })

  test('an empty file, and one that is no YAML', () => {
    expect(problems('')).toEqual([{ field: 'the file', message: 'has no settings' }])
    expect(problems('- a\n- b')).toEqual([{ field: 'the file', message: 'has no settings' }])
    expect(problems('a: [hidden-word')).toMatchObject([{ field: 'the file', line: 1, message: expect.stringContaining('is not valid YAML') }])
    expect(problems(`${SOUND}listen: 127.0.0.1:1\n`)).toMatchObject([{ field: 'the file', message: 'has the same setting twice' }])
    expect(problems('{}').map((p) => p.field)).toEqual(['address', 'database', 'objects', 'encryptionKeys', 'signIn', 'areas'])
  })
})
