/** How the commands that ask a Runtime find it, and what they say when it cannot be done. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { buildCli, type Ended, type TestCli } from './cli.ts'
import { KEY, listen, RUN, startDouble, type Double, type Mode } from './runtime-double.ts'

let cli: TestCli
const doubles = {} as Record<Mode, Double>
beforeAll(async () => {
  cli = await buildCli()
  for (const mode of ['good', 'newer', 'older', 'busy', 'forbids'] as const) doubles[mode] = await startDouble(mode)
})
afterAll(() => {
  cli.remove()
  for (const double of Object.values(doubles)) double.close()
})
const env = (address: string, more: Record<string, string> = {}) => ({ NEXGILE_RUNTIME: address, NEXGILE_ACCESS_KEY: KEY, ...more })
const runs = (address: string, more?: Record<string, string>, ...args: string[]): Promise<Ended> => cli.call(['runs', ...args], { env: env(address, more) })
const brief = ({ exit, error }: Ended) => ({ exit, error })

describe('the address and the key', () => {
  test('from the variables, or from an option and a file; the option wins', async () => {
    const { address } = doubles.good
    writeFileSync(join(cli.folder, 'key.txt'), `${KEY}\r\n`)
    const good = await runs(`${address}/`)
    expect(brief(good)).toEqual({ exit: 0, error: '1 in Finance.\n' })
    expect(await cli.call(['runs', '--runtime', address, '--access-key-file', 'key.txt'], { env: env('http://127.0.0.1:1', { NEXGILE_ACCESS_KEY: 'x' }) })).toEqual(good)
  })

  test('what cannot be an address or a key is refused before anything is sent, and no message repeats it', async () => {
    const cases: Array<[string, Record<string, string>, number, string]> = [
      ['', {}, 2, 'Say which Runtime: --runtime https://tools.example.com/agents, or the variable NEXGILE_RUNTIME.'],
      ['tools.example.com', {}, 2, 'NEXGILE_RUNTIME is no address. Write it as https://tools.example.com/agents.'],
      ['ftp://tools.example.com', {}, 2, 'NEXGILE_RUNTIME is no address.'],
      ['https://ada:hidden-word@tools.example.com', {}, 2, 'NEXGILE_RUNTIME has more than an address in it.'],
      ['https://tools.example.com/?key=hidden-word', {}, 2, 'NEXGILE_RUNTIME has more than an address in it.'],
      ['http://tools.example.com', {}, 2, 'NEXGILE_RUNTIME begins with http://, and others in the network could read the access key.'],
      ['http://127.0.0.1.example.com', {}, 2, 'NEXGILE_RUNTIME begins with http://'],
      ['https://tools.example.com', { NEXGILE_ACCESS_KEY: '' }, 2, 'Give the access key: --access-key-file <file>, or its text in the variable NEXGILE_ACCESS_KEY.'],
      ['https://tools.example.com', { NEXGILE_ACCESS_KEY: 'hidden-word' }, 1, 'NEXGILE_ACCESS_KEY has no access key in it.'],
      ['https://tools.example.com', { NEXGILE_ACCESS_KEY: `${KEY}\nhidden-word: 1` }, 1, 'NEXGILE_ACCESS_KEY has no access key in it.'],
    ]
    const ends = await Promise.all(cases.map(([address, more]) => runs(address, more)))
    cases.forEach(([, , exit, says], at) => {
      const { error, out } = ends[at]!
      expect({ exit: ends[at]!.exit, says: error.slice(0, says.length) }).toEqual({ exit, says })
      expect(error + out).not.toContain('hidden-word')
    })
  })
})

describe('what a Runtime answers', () => {
  test('a key that it does not know, and one that may not do this: 3', async () => {
    expect(brief(await runs(doubles.good.address, { NEXGILE_ACCESS_KEY: `nxr_${'x'.repeat(43)}` }))).toEqual({ exit: 3, error: 'This access key is not known here, or it has ended.\n' })
    expect(brief(await runs(doubles.forbids.address))).toEqual({ exit: 3, error: 'This needs the role operator in this area.\n' })
    expect((await runs(doubles.forbids.address, {}, '--json')).json).toEqual({ ok: false, error: { code: 'forbidden', message: 'This needs the role operator in this area.' } })
  })

  test('it is there and cannot work, or nothing is there: 4', async () => {
    expect(brief(await runs(doubles.busy.address))).toEqual({ exit: 4, error: 'The Runtime cannot reach its database now. Try again in a moment. (request request-1)\n' })
    expect(brief(await runs('http://127.0.0.1:1/agents'))).toEqual({ exit: 4, error: 'Cannot reach the Runtime at http://127.0.0.1:1/agents: nothing listens there (ECONNREFUSED).\n' })
    expect((await runs('https://no-such-name.invalid')).error).toMatch(/^Cannot reach the Runtime at https:\/\/no-such-name\.invalid: (?:this name is not known in this network|the name service does not answer) \(\w+\)\.\n$/)
  })

  test('something else answers, such as a page to sign in: it says so, and gives the key to nobody else', async () => {
    let asked = 0
    const elsewhere = createServer((_, response) => {
      asked++
      response.end('{}')
    })
    const other = await listen(elsewhere)
    const pages = createServer((request, response) => {
      if (request.url!.startsWith('/moved')) response.writeHead(302, { location: `http://127.0.0.1:${other}/sign-in?for=hidden-word` }).end()
      else response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Sign in</h1>')
    })
    const port = await listen(pages)
    try {
      expect(brief(await runs(`http://127.0.0.1:${port}/moved`))).toEqual({ exit: 4, error: `What answers at http://127.0.0.1:${port}/moved is no Runtime: it sends us to another address (http://127.0.0.1:${other}). Is the address right, with its path?\n` })
      expect((await runs(`http://127.0.0.1:${port}/page`)).error).toContain('is no Runtime: the answer with the status 200 is no JSON.')
      expect((await runs(`http://127.0.0.1:${other}`)).error).toContain('is no Runtime: it does not say whose key this is.')
      expect(asked).toBe(1)
    } finally {
      pages.close()
      elsewhere.close()
    }
  })

  test('a newer one: what is not known here is shown as it is', async () => {
    const list = await runs(doubles.newer.address)
    expect(list.exit).toBe(0)
    expect(list.out).toContain('  thinking  ')
    expect((await runs(doubles.newer.address, {}, '--json')).json.runs[0].mood).toBe('good')
    expect((await runs(doubles.newer.address, {}, RUN)).out).toContain('step.dreamed step=s1 kind=read')
  })

  test('an older one that has no such command: both versions are named, and it is no missing run', async () => {
    const { exit, json } = await runs(doubles.older.address, {}, '--json')
    expect({ exit, code: json.error.code }).toEqual({ exit: 1, code: 'other_version' })
    expect(json.error.message).toMatch(/ has version 0\.0\.0 and does not know what this command asks for\. This command line has version \d/)
    expect((await runs(doubles.good.address, {}, 'none', '--json')).json.error).toEqual({ code: 'not_found', message: 'There is no such run in this area.' })
  })

  test('one run: every page of its events, and no sign of a case moves the cursor', async () => {
    const { exit, out } = await runs(doubles.good.address, {}, RUN)
    expect(exit).toBe(0)
    expect(out).toMatch(/^1 {2}2026-12-25T05:00:00Z {2}step\.started step=s1 kind=read\n2 {2}\S+ {2}step\.started step=s2 kind=read\n3 {2}\S+ {2}step\.started step=s3 kind=read$/m)
    expect(out).toContain('case       INV-1\\u001b[2J\\u202e\n')
    expect(out).toContain('waits for  approval by finance-lead or Mia until 2026-12-27T05:00:01Z\n')
  })
})

const hasOpenssl = spawnSync('openssl', ['version']).status === 0
describe.skipIf(!hasOpenssl)('a proxy with a company certificate', () => {
  let double: Double
  let proxy: { port: number; close(): void; asked: string[] }
  const NAME = 'agents.company.test'
  const made = (...args: string[]) => {
    const { status, stderr } = spawnSync('openssl', args, { cwd: cli.folder })
    if (status !== 0) throw new Error(String(stderr))
  }
  beforeAll(async () => {
    writeFileSync(join(cli.folder, 'ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=Made-up company\n[ca]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign\n')
    writeFileSync(join(cli.folder, 'leaf.cnf'), `subjectAltName=DNS:${NAME}\n`)
    const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes']
    made('req', '-x509', '-config', 'ca.cnf', ...key, '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2')
    made('req', '-config', 'ca.cnf', ...key, '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', `/CN=${NAME}`)
    made('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', 'leaf.cnf', '-out', 'leaf.pem', '-days', '2')
    // what looks into the traffic of a company answers with a certificate of its own, for every name
    double = await startDouble('good', { key: readFileSync(join(cli.folder, 'leaf.key'), 'utf8'), cert: readFileSync(join(cli.folder, 'leaf.pem'), 'utf8') })
    const asked: string[] = []
    const server = createServer((_, response) => response.writeHead(400).end())
    server.on('connect', (request, socket) => {
      asked.push(request.url!)
      if (request.headers['proxy-authorization'] !== `Basic ${btoa('ada:hidden-word')}`) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
      const onward = connect(double.port, '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        onward.pipe(socket).pipe(onward)
      })
      onward.on('error', () => socket.destroy())
      socket.on('error', () => onward.destroy())
    })
    proxy = { port: await listen(server), asked, close: () => { server.closeAllConnections(); server.close() } }
  })
  afterAll(() => {
    double.close()
    proxy.close()
  })
  const through = (login: string) => ({ HTTPS_PROXY: `http://${login}@127.0.0.1:${proxy.port}` })
  const address = `https://${NAME}/agents`

  test('goes through the proxy when this machine trusts the company: by NODE_EXTRA_CA_CERTS, or by the store of the system', async () => {
    const answer = await runs(address, { ...through('ada:hidden-word'), NODE_EXTRA_CA_CERTS: join(cli.folder, 'ca.pem') })
    expect(brief(answer)).toEqual({ exit: 0, error: '1 in Finance.\n' })
    expect(proxy.asked).toContain(`${NAME}:443`)
    // Linux reads the store of the system from here. On Windows and macOS a test would have to change the machine
    if (process.platform === 'linux') expect((await runs(address, { ...through('ada:hidden-word'), SSL_CERT_FILE: join(cli.folder, 'ca.pem') })).exit).toBe(0)
  })

  test('a certificate that nobody trusts, and a proxy that wants a login: 4, with what to do and without the login', async () => {
    const untrusted = await runs(address, through('ada:hidden-word'))
    expect(untrusted.exit).toBe(4)
    expect(untrusted.error).toMatch(/^Cannot reach the Runtime at https:\/\/agents\.company\.test\/agents: its certificate comes from an authority that this machine does not trust\. If it is the one of your company, set NODE_EXTRA_CA_CERTS to its PEM file \([A-Z_]+\)\.\n$/)
    const refused = await runs(address, through('eve:hidden-word'))
    expect(brief(refused)).toEqual({ exit: 4, error: `Cannot reach the Runtime at ${address}: the proxy refused the connection with the status 407 (ERR_PROXY_TUNNEL).\n` })
  })

  test('a Runtime on this machine is asked without the proxy, and NO_PROXY holds', async () => {
    const before = proxy.asked.length
    expect((await runs(doubles.good.address, { ...through('ada:hidden-word'), HTTP_PROXY: `http://127.0.0.1:${proxy.port}` })).exit).toBe(0)
    expect((await runs(address, { ...through('ada:hidden-word'), NO_PROXY: '.company.test' })).exit).toBe(4)
    expect(proxy.asked.length).toBe(before)
  })
})
