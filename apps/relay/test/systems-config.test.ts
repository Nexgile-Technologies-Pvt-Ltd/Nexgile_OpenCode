/** MCH-12 (#2337): the part `systems` of the relay's file, the paths that are let through, and the relay's own authority. */
import { describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, connect } from 'node:tls'
import { ConfigProblem, parseConfig } from '../src/config.ts'
import { entryFor, isListed, hostEntryOf } from '../src/hosts.ts'
import { Authority, ipBytes } from '../src/systems/authority.ts'
import { isLimited, readsOnly } from '../src/systems/config.ts'
import { urlOf } from '../src/systems/connect.ts'
import { isLetThrough, meaningOf, patternOf } from '../src/systems/paths.ts'
import { Pace } from '../src/systems/pace.ts'
import { signInOf } from '../src/systems/sign-in.ts'

const parsed = (...systems: object[]) => parseConfig(JSON.stringify({ server: 'https://app.example.test', hosts: [], systems }), '/etc/nexgile-relay').systems
const wrong = (...systems: object[]): string => {
  try {
    parsed(...systems)
  } catch (err) {
    if (err instanceof ConfigProblem) return err.message
    throw err
  }
  return 'nothing'
}
const PACKAGES = { ref: 'packages', address: 'https://packages.acme.internal' }

describe('the file', () => {
  test('names each kind of system by its address', () => {
    const [packages, api, plain, orders, other, byIp, hr] = parsed(
      PACKAGES,
      { ref: 'orders-api', name: 'Orders', address: 'https://API.acme.internal:8443/v2/', names: ['api-old.acme.internal'], allow: [{ path: '/v2/*', methods: ['GET', 'HEAD'] }] },
      { ref: 'wiki', address: 'http://wiki.acme.internal' },
      { ref: 'orders-db', address: 'postgres://db.acme.internal', signIn: { user: 'reader', password: 'x' }, connections: 20, megabytesPerSecond: 5 },
      { ref: 'mysql', address: 'tcp://mysql.acme.internal:3306' },
      { ref: 'six', address: 'postgres://[fd00::12]:5433', names: ['Six.acme.internal'] },
      { ref: 'web-six', address: 'https://[fd00::12]:8443' },
    )
    expect(packages).toMatchObject({ name: 'packages', kind: 'https', host: 'packages.acme.internal', port: 443, hosts: ['packages.acme.internal'], address: 'https://packages.acme.internal', signIn: null, connections: 400, bytesPerSecond: null })
    expect(api).toMatchObject({ name: 'Orders', port: 8443, hosts: ['api.acme.internal', 'api-old.acme.internal'], address: 'https://api.acme.internal:8443/v2' })
    expect(plain).toMatchObject({ kind: 'http', port: 80 })
    expect(orders).toMatchObject({ kind: 'postgres', port: 5432, address: 'db.acme.internal:5432', encryption: 'verified', connections: 20, bytesPerSecond: 5 * 1024 * 1024 })
    expect(other).toMatchObject({ kind: 'tcp', port: 3306, address: 'mysql.acme.internal:3306', rules: [] })
    // a program cannot call a database by an address of its own, but a web system it can
    expect(byIp).toMatchObject({ host: 'fd00::12', hosts: ['six.acme.internal'], address: '[fd00::12]:5433' })
    expect(hr).toMatchObject({ hosts: ['fd00::12'], address: 'https://[fd00::12]:8443' })
    expect([packages, api, plain, orders].map((s) => [readsOnly(s!), isLimited(s!)])).toEqual([[false, false], [true, false], [false, false], [false, false]])
    const [some] = parsed({ ...PACKAGES, allow: [{ path: '/npm/*', methods: ['GET'] }, { path: '/upload', methods: ['PUT'] }] })
    expect([readsOnly(some!), isLimited(some!)]).toEqual([false, true])
  })

  test.each<[string, object[], string]>([
    ['a password in an address', [{ ref: 'a', address: 'https://ada:hunter2@a.test' }], 'systems.0.address: is not an address'],
    ['another way', [{ ref: 'a', address: 'ftp://a.test' }], 'systems.0.address: is not an address'],
    ['a query', [{ ref: 'a', address: 'https://a.test/?key=hunter2' }], 'systems.0.address: is not an address'],
    ['no port', [{ ref: 'a', address: 'tcp://a.test' }], 'systems.0.address: has no port'],
    ['a port that no program can be given', [{ ref: 'a', address: 'tcp://a.test:389' }], 'systems.0.address: has a port below 1024'],
    ['a path of a database', [{ ref: 'a', address: 'postgres://a.test/orders' }], 'systems.0.address: has a path'],
    ['a database without a name', [{ ref: 'a', address: 'postgres://10.1.2.3' }], 'systems.0.names: is missing'],
    ['a name that is an address', [{ ref: 'a', address: 'https://a.test', names: ['10.1.2.3'] }], 'systems.0.names.0: is not a name'],
    ['a name with a star', [{ ref: 'a', address: 'https://a.test', names: ['*.a.test'] }], 'systems.0.names.0: is not a name'],
    ['paths of a database', [{ ref: 'a', address: 'postgres://a.test', allow: [{ path: '/x' }] }], 'systems.0.allow: is for https:// and http:// alone'],
    ['a star in the middle', [{ ref: 'a', address: 'https://a.test', allow: [{ path: '/x/*/y' }] }], 'systems.0.allow.0.path: is not a path'],
    ['a path that leads out', [{ ref: 'a', address: 'https://a.test', allow: [{ path: '/x/../*' }] }], 'systems.0.allow.0.path: is not a path'],
    ['a path beside the address', [{ ref: 'a', address: 'https://a.test/v2', allow: [{ path: '/v1/*' }] }], 'systems.0.allow.0.path: is not below the path of the address'],
    ['a method that is none', [{ ref: 'a', address: 'https://a.test', allow: [{ path: '/x', methods: ['TRACE'] }] }], 'systems.0.allow.0.methods.0: is not a method'],
    ['a user for a port', [{ ref: 'a', address: 'tcp://a.test:3306', signIn: { user: 'x', password: 'hunter2' } }], 'systems.0.signIn: is for https://, http:// and postgres:// alone'],
    ['a token for a database', [{ ref: 'a', address: 'postgres://a.test', signIn: { token: 'hunter2' } }], 'systems.0.signIn: is not a "user" with a "password"'],
    ['a header that says where to', [{ ref: 'a', address: 'https://a.test', signIn: { header: 'Host', value: 'hunter2' } }], 'systems.0.signIn.header: is not a header to sign in with'],
    ['a user name with a colon', [{ ref: 'a', address: 'https://a.test', signIn: { user: 'a:b', password: 'hunter2' } }], 'systems.0.signIn.user: has a ":"'],
    ['encryption without a sign-in', [{ ref: 'a', address: 'postgres://a.test', encryption: 'any' }], 'systems.0.encryption: is for postgres:// with "signIn" alone'],
    ['the same name twice', [PACKAGES, { ref: 'b', address: 'https://b.test', names: ['Packages.acme.internal'] }], 'systems.1.address: is reached by a name and port that "packages" has already'],
    ['the same ref twice', [PACKAGES, { ...PACKAGES, address: 'https://b.test' }], 'systems.1.ref: is the ref of another part of the file'],
    ['a word that is none', [{ ...PACKAGES, open: true }], 'systems.0'],
  ])('%s is told, without a value', (_, systems, line) => {
    const message = wrong(...systems)
    expect(message).toContain(line)
    expect(message).not.toContain('hunter2')
  })

  test('"hosts" has to name the system too, with a port that is not the usual one', () => {
    const [db, my, six] = parsed({ ref: 'a', address: 'postgres://db.test' }, { ref: 'b', address: 'tcp://my.test:3306' }, { ref: 'c', address: 'https://[fd00::12]:8443' })
    const listed = (system: typeof db, ...hosts: string[]) => isListed(hosts.map((h) => hostEntryOf(h)!), urlOf(system!))
    expect([listed(db, 'db.test'), listed(db, 'db.test:5432'), listed(db, 'db.test:5433'), listed(my, 'my.test'), listed(my, 'my.test:3306'), listed(six, '[fd00::12]:8443'), listed(six, '[fd00::12]')]).toEqual([true, true, false, false, true, true, false])
    expect([db, my, six].map((s) => entryFor(urlOf(s!)))).toEqual(['db.test', 'my.test:3306', '[fd00::12]:8443'])
  })

  test('what the relay signs in with is one line, read each time', () => {
    process.env.SYSTEMS_TEST_TOKEN = 'one'
    const [a, b, c] = parsed({ ref: 'a', address: 'https://a.test', signIn: { token: { env: 'SYSTEMS_TEST_TOKEN' } } }, { ref: 'b', address: 'https://b.test', signIn: { header: 'X-Key', value: 'k' } }, { ref: 'c', address: 'https://c.test' })
    expect(signInOf(a!)).toEqual(['Authorization', 'Bearer one'])
    process.env.SYSTEMS_TEST_TOKEN = 'two'
    expect(signInOf(a!)).toEqual(['Authorization', 'Bearer two'])
    process.env.SYSTEMS_TEST_TOKEN = 'two\r\nHost: elsewhere'
    expect(() => signInOf(a!)).toThrow('more than one line')
    expect([signInOf(b!), signInOf(c!)]).toEqual([['X-Key', 'k'], null])
  })
})

describe('paths', () => {
  test('a pattern is a path, with a star at its end only', () => {
    expect(['/npm/*', '/*', '/v2/orders', '/@acme%2fprices'].map((p) => patternOf(p))).toEqual([{ path: '/npm', isBelow: true }, { path: '', isBelow: true }, { path: '/v2/orders', isBelow: false }, { path: '/@acme/prices', isBelow: false }])
    for (const none of ['npm/*', '', '*', '/npm*', '/a b', '/a?b', '/a\\b', '/a/%2e%2e/b']) expect([none, patternOf(none)]).toEqual([none, null])
  })
  test('one path has one meaning, or none', () => {
    expect(['/a//b', '/a%2fb', '/a%20b', '/@acme%2Fprices', '/a/.b/..c/...', '/a%25b', '/100%25ab'].map(meaningOf)).toEqual(['/a/b', '/a/b', '/a b', '/@acme/prices', '/a/.b/..c/...', '/a%b', '/100%ab'])
    for (const none of ['/a/../b', '/a/./b', '/a/%2e%2E/b', '/a/%252e%252e/b', '/a/%25252e%25252e/b', `/a/%${'25'.repeat(9)}2e/b`, '/a/%252e%252e/b%25zz', '/a/..%20/b', '/a/..;x/b', '/a%5cb', '/a%00', '/a%0d%0aX', '/%', '/%ff']) expect([none, meaningOf(none)]).toEqual([none, null])
  })
  test('what is let through', () => {
    const rules = [{ path: '/npm', isBelow: true, methods: ['GET'] }, { path: '/v2/orders', isBelow: false, methods: null }]
    expect([isLetThrough(rules, 'GET', '/npm/x'), isLetThrough(rules, 'POST', '/npm/x'), isLetThrough(rules, 'GET', '/npm'), isLetThrough(rules, 'GET', '/npmx/y'), isLetThrough(rules, 'DELETE', '/v2/orders'), isLetThrough(rules, 'GET', '/v2/orders/1'), isLetThrough([{ path: '', isBelow: true, methods: null }], 'GET', '/')]).toEqual([true, false, false, false, true, false, true])
  })
})

describe('the authority', () => {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-authority-'))
  test('keeps its key, and gets a new certificate when the names change', () => {
    const first = Authority.in(folder, ['b.acme.internal', 'a.acme.internal'])
    const file = join(folder, 'systems-authority.json')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(Authority.in(folder, ['a.acme.internal', 'b.acme.internal']).certificate).toBe(first.certificate)
    const second = Authority.in(folder, ['a.acme.internal'])
    expect(second.certificate).not.toBe(first.certificate)
    const [one, two] = [first, second].map((a) => new X509Certificate(a.certificate)) as [X509Certificate, X509Certificate]
    expect(two.publicKey.equals(one.publicKey)).toBe(true)
    expect([one.ca, one.verify(one.publicKey)]).toEqual([true, true])
    expect(readFileSync(file, 'utf8')).not.toContain('PRIVATE KEY')
    expect(first.certificate).not.toContain('PRIVATE')
    // half a year before its end it is made anew
    expect(Authority.in(folder, ['a.acme.internal'], () => Date.now() + 3400 * 86_400_000).certificate).not.toBe(second.certificate)
    writeFileSync(file, '{')
    expect(() => Authority.in(folder, ['a.acme.internal'])).toThrow('cannot be read')
    rmSync(file)
  })

  test('its certificates are good for the names of the file, and for nothing else', async () => {
    const authority = Authority.in(folder, ['packages.acme.internal', '10.1.2.3', 'fd00::12'])
    const other = Authority.in(mkdtempSync(join(tmpdir(), 'nexgile-authority-')), ['only.acme.internal'])
    expect(authority.leafFor('secret.acme.internal')).toBeNull()
    expect(authority.leafFor('packages.acme.internal')).toBe(authority.leafFor('packages.acme.internal'))
    for (const [ip, bytes] of [['10.1.2.3', '0a010203'], ['fd00::12', 'fd000000000000000000000000000012'], ['::1', '00000000000000000000000000000001'], ['::ffff:10.1.2.3', '00000000000000000000ffff0a010203']]) expect(Buffer.from(ipBytes(ip!)).toString('hex')).toBe(bytes!)
    /** What a program thinks of a certificate that this authority made for a name. */
    const taken = (by: Authority, name: string, leaf = by.leafFor(name)!) =>
      new Promise<string>((resolve) => {
        const server = createServer({ key: leaf.key, cert: leaf.cert }, (s) => s.on('error', () => undefined).end())
        server.on('tlsClientError', () => undefined)
        server.listen(0, '127.0.0.1', () => {
          const done = (word: string) => {
            socket.destroy()
            server.close()
            resolve(word)
          }
          const socket = connect({ port: (server.address() as { port: number }).port, host: '127.0.0.1', ca: by.certificate, checkServerIdentity: () => undefined, servername: 'x.test' })
          socket.once('secureConnect', () => done('taken')).once('error', (err: { code?: string }) => done(err.code ?? 'refused'))
        })
      })
    expect(await taken(authority, 'packages.acme.internal')).toBe('taken')
    // whoever had the key could make one for another name: no program takes it
    const beyond = (by: Authority, name: string) => Reflect.construct(Authority, [Reflect.get(by, 'key'), by.certificate, new Set([name]), Date.now]) as Authority
    for (const name of ['registry.npmjs.org', 'acme.internal', '10.1.2.4']) expect([name, await taken(authority, name, beyond(authority, name).leafFor(name)!)]).not.toEqual([name, 'taken'])
    // the TLS of Bun does not know constraints on addresses, and refuses each certificate for one; OpenSSL, with which most programs work, does
    const openssl = Bun.which('openssl')
    const byOpenssl = (by: Authority, name: string, leaf = by.leafFor(name)!) => {
      const [ca, one] = [join(folder, 'ca.pem'), join(folder, 'leaf.pem')]
      writeFileSync(ca, by.certificate)
      writeFileSync(one, leaf.cert)
      return Bun.spawnSync([openssl!, 'verify', '-x509_strict', '-CAfile', ca, one]).exitCode === 0
    }
    if (openssl) {
      const names = ['packages.acme.internal', '10.1.2.3', 'fd00::12', 'registry.npmjs.org', '10.1.2.4', 'fd00::13']
      expect(names.map((name) => byOpenssl(authority, name, beyond(authority, name).leafFor(name)!))).toEqual([true, true, true, false, false, false])
      expect(['only.acme.internal', '10.1.2.3', 'fd00::12'].map((name) => byOpenssl(other, name, beyond(other, name).leafFor(name)!))).toEqual([true, false, false])
      const addresses = Authority.in(mkdtempSync(join(tmpdir(), 'nexgile-authority-')), ['10.1.2.3'])
      expect(['10.1.2.3', '10.1.2.4', 'fd00::12', 'packages.acme.internal'].map((name) => byOpenssl(addresses, name, beyond(addresses, name).leafFor(name)!))).toEqual([true, false, false, false])
    }
    for (const name of ['registry.npmjs.org', '10.1.2.3', 'fd00::12']) expect([name, await taken(other, name, beyond(other, name).leafFor(name)!)]).not.toEqual([name, 'taken'])
    rmSync(folder, { recursive: true, force: true })
  })
})

test('a pace lets a second of it through at once, and then waits', () => {
  let now = 10_000
  const pace = new Pace(1000, () => now)
  expect([pace.take(500), pace.take(500), pace.take(1000)]).toEqual([0, 0, 0])
  expect(pace.take(500)).toBe(1000)
  now += 5000
  expect(pace.take(100)).toBe(0)
})
