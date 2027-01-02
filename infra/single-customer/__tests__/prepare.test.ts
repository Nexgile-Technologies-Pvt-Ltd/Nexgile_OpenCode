/** What an installation makes of its own secrets, and what it says about the company's (CTL-10, ../prepare.ts). */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { certificateFor, newAuthority } from '../../dev/authority.ts'
import { prepare } from '../prepare.ts'

const NAMES = { app: 'cowork.acme.test', frames: 'cowork.acme-frames.test', storage: 'files.acme.test', previews: null as string | null }
const ALL = [NAMES.app, NAMES.frames, NAMES.storage] as [string, ...string[]]
const DAY = 86_400_000
const company = newAuthority('Example company')
const site = certificateFor(company, ALL)
const root = mkdtempSync(join(tmpdir(), 'prepare-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let folder = ''
const owners = new Map<string, number>()
const own = (file: string, user: number) => void owners.set(file.split('/').at(-1)!.replace(/\.part$/, ''), user)
const run = (now?: number, names = NAMES) => prepare(folder, names, { own, ...(now ? { now } : {}) })
const read = (name: string) => readFileSync(join(folder, 'secrets', name), 'utf8')
const put = (name: string, text: string) => {
  mkdirSync(join(folder, 'secrets'), { recursive: true })
  rmSync(join(folder, 'secrets', name), { force: true })
  writeFileSync(join(folder, 'secrets', name), text)
}

beforeEach(() => {
  folder = mkdtempSync(join(root, 'one-'))
  owners.clear()
  writeFileSync(join(folder, 'platform.env'), '')
  put('site.pem', site.cert)
  put('site.key', site.key)
})

// It runs in the container of an installation: owners and rights of its files are those of Linux
describe.skipIf(process.platform === 'win32')('prepare', () => {
  test('makes everything that is missing once, and nothing a second time', () => {
    const first = run()
    expect(first.problems).toEqual([])
    expect(first.made).toContain('database-app')
    const before = Object.fromEntries(readdirSync(join(folder, 'secrets')).map((name) => [name, read(name)]))
    expect(run()).toEqual({ made: [], problems: [], hints: [] })
    expect(Object.fromEntries(readdirSync(join(folder, 'secrets')).map((name) => [name, read(name)]))).toEqual(before)
  })

  test('each secret is another one, none can be read by everybody, and each belongs to the user that reads it', () => {
    run()
    const secrets = ['metrics-token', 'unsubscribe-key', 'database-admin', 'database-app', 'database-system', 'database-migrator', 'database-logins', 'storage-key'].map(read)
    expect(new Set(secrets).size).toBe(secrets.length)
    for (const name of readdirSync(join(folder, 'secrets')).filter((one) => !one.startsWith('site.'))) expect((statSync(join(folder, 'secrets', name)).mode & 0o777).toString(8), name).toBe(name.endsWith('.pem') ? '444' : '400')
    expect(Object.fromEntries(owners)).toMatchObject({ 'database-app': 1000, 'database-admin': 999, 'database-logins': 999, 'database.key': 999, 'site.key': 1000, 'storage.json': 1000, 'authorities.pem': 1000 })
  })

  test('the logins of the database are addresses with a check of its certificate, which an authority of its own signed and whose key nobody has', () => {
    run()
    expect(read('database-app')).toMatch(/^postgres:\/\/nexgile_app:[\w-]{43}@db:5432\/nexgile\?sslmode=verify-full$/)
    // the same password in the address that the platform uses and in the list from which the database gets it
    for (const login of ['app', 'system', 'migrator']) expect(read('database-logins').split('\n')).toContain(`${login}:${new URL(read(`database-${login}`)).password}`)
    expect(read('database-logins')).toMatch(/^backup:[\w-]{43}$/m)
    const [certificate, authority] = [new X509Certificate(read('database.pem')), new X509Certificate(read('database-authority.pem'))]
    expect(certificate.checkHost('db')).toBe('db')
    expect(certificate.verify(authority.publicKey)).toBe(true)
    expect(Date.parse(certificate.validTo)).toBeGreaterThan(Date.now() + 3_000 * DAY)
    expect(authority.subject).toContain('O=Cowork installation')
    expect(readdirSync(join(folder, 'secrets')).filter((name) => name.includes('authority'))).toEqual(['database-authority.pem'])
  })

  test('a start that ended half way is finished by the next one', () => {
    run()
    rmSync(join(folder, 'secrets', 'database.key'))
    const old = read('database.pem')
    expect(run().made).toEqual(['database.pem'])
    expect(read('database.pem')).not.toBe(old)
    expect(read('authorities.pem')).toContain(read('database-authority.pem').trim())
  })

  test('the company\'s authority is trusted from the next run on, and no longer when its file is taken away', () => {
    run()
    expect(read('authorities.pem')).not.toContain(company.certificate.trim())
    put('company.pem', company.certificate)
    expect(run().problems).toEqual([])
    expect(read('authorities.pem')).toContain(company.certificate.trim())
    rmSync(join(folder, 'secrets', 'company.pem'))
    run()
    expect(read('authorities.pem')).not.toContain(company.certificate.trim())
    put('company.pem', 'the certificate, as Word saved it')
    expect(run().problems).toEqual([expect.stringContaining('company.pem holds no certificate')])
  })

  test('what the company forgot is said in words, all at once', () => {
    rmSync(join(folder, 'platform.env'))
    for (const name of ['site.pem', 'site.key']) rmSync(join(folder, 'secrets', name))
    const { problems } = run(undefined, { ...NAMES, app: '' })
    expect(problems).toHaveLength(3)
    expect(problems.join('\n')).toContain('app: "" is not the name of a host')
    expect(problems.join('\n')).toContain('secrets/site.pem and secrets/site.key are missing')
    expect(problems.join('\n')).toContain('platform.env is missing')
  })

  test.each([
    ['a certificate for other names', () => put('site.pem', certificateFor(company, [NAMES.app]).cert), ['not the key of', 'not for cowork.acme-frames.test (the frames)', 'not for files.acme.test (the files)']],
    ['the key of another one', () => put('site.key', certificateFor(company, ALL).key), ['not the key of']],
    ['two files the wrong way round', () => { put('site.pem', site.key); put('site.key', site.cert) }, ['holds no certificate']],
    ['a key that is no key', () => put('site.key', 'x'), ['holds no key']],
  ])('%s', (_, change, words) => {
    change()
    const { problems } = run()
    expect(problems).toHaveLength(words.length)
    words.forEach((word, i) => expect(problems[i]).toContain(word))
  })

  test('a certificate that ends, ended, or has not begun by the clock of the machine, which is named', () => {
    const now = Date.now()
    expect(run(now + 60 * DAY)).toMatchObject({ problems: [], hints: [] })
    expect(run(now + 80 * DAY)).toMatchObject({ problems: [], hints: [expect.stringContaining('ends on')] })
    expect(run(now + 91 * DAY).problems).toEqual([expect.stringContaining('by the clock of this machine it is')])
    expect(run(now - 3 * DAY).problems).toEqual([expect.stringContaining('begins on')])
  })

  test('a certificate for a whole domain is for the names in it', () => {
    const wild = certificateFor(company, ['*.acme.test', NAMES.frames])
    put('site.pem', `${wild.cert}\n${company.certificate}`)
    put('site.key', wild.key)
    expect(run().problems).toEqual([])
    expect(existsSync(join(folder, 'secrets', 'authorities.pem'))).toBe(true)
  })

  test('with previews the certificate is for every name below theirs too', () => {
    const names = { ...NAMES, previews: 'acme-previews.test' }
    expect(run(undefined, names).problems).toEqual(['the certificate in secrets/site.pem is not for *.acme-previews.test (each preview has a name of its own there)'])
    // the domain alone is not enough
    const certified = (more: string) => {
      const { cert, key } = certificateFor(company, [...ALL, more])
      put('site.pem', cert)
      put('site.key', key)
    }
    certified('acme-previews.test')
    expect(run(undefined, names).problems).toHaveLength(1)
    certified('*.acme-previews.test')
    expect(run(undefined, names).problems).toEqual([])
    rmSync(join(folder, 'secrets', 'site.key'))
    expect(run(undefined, names).problems.join()).toContain('the certificate for cowork.acme.test, cowork.acme-frames.test, *.acme-previews.test and files.acme.test')
  })
})
