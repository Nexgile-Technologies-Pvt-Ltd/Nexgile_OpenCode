/** The commands that change something in a Runtime: what they send, what they ask before, and what they say when only a half is known. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { buildCli, type TestCli } from './cli.ts'
import { KEY, listen, RUN, startDouble, STOP, type Double } from './runtime-double.ts'
import { typeInto } from './terminal.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

let cli: TestCli
let double: Double
beforeAll(async () => void (cli = await buildCli()))
afterAll(() => cli.remove())
beforeEach(async () => void (double = await startDouble()))
afterEach(() => double.close())

const env = () => ({ NEXGILE_RUNTIME: double.address, NEXGILE_ACCESS_KEY: KEY })
const call = (...args: string[]) => cli.call(args, { env: env() })
const type = (answers: Parameters<typeof typeInto>[2], ...args: string[]) => typeInto(cli.folder, args, answers, env())
const [newest, active, oldest] = ['0', '1', '2'].map((last) => `0199d2c4-7a51-7c3e-9b7e-00000000000${last}`) as [string, string, string]
const WHY = ['--reason', 'Lower limit']

describe('activate', () => {
  test('sends the reason, and which release was active when it looked', async () => {
    expect((await call('activate', 'refund@1.2.0', ...WHY)).exit).toBe(0)
    expect(double.changes).toEqual([{ method: 'POST', path: `/agents/api/v1/areas/finance/releases/${newest}/activate`, json: { reason: 'Lower limit', instead: active } }])
  })

  test('names who may not use a system yet, and where the access is given', async () => {
    expect((await call('activate', 'refund@1.2.0', ...WHY)).error).not.toContain('access')
    double.contents.missingAccess = [{ kind: 'workflow', id: 'refund', title: 'Refund a customer', connections: ['ledgerly', 'desk'] }]
    const { exit, error } = await call('activate', 'refund@1.0.0', ...WHY)
    expect(exit).toBe(0)
    expect(error).toContain('Nobody has given these the access to their systems in Finance yet. An administrator does it in the Console, under "People and keys", when the release is active:\n  the workflow refund (Refund a customer): ledgerly, desk\n')
  })

  test('names the keys that the area lacks for steps that encrypt and sign, and installing it says the same', async () => {
    writeFileSync(join(cli.folder, 'keys.release.tar.gz'), Buffer.from([0x1f, 0x8b, 1]))
    expect((await call('install', 'keys.release.tar.gz')).error).not.toContain('key')
    double.contents.missingKeys = ['north-pgp']
    const one = 'Finance does not have the key north-pgp, so the steps that encrypt or sign with it fail. An administrator makes it in the Console, on the page "Secrets".'
    expect(await call('install', 'keys.release.tar.gz')).toMatchObject({ exit: 0, error: expect.stringContaining(one) })
    double.contents.missingKeys = ['north-pgp', 'acme-sign']
    expect(await call('activate', 'refund@1.0.0', ...WHY)).toMatchObject({ exit: 0, error: expect.stringContaining('Finance does not have the keys north-pgp, acme-sign, so the steps that encrypt or sign with them fail. An administrator makes them in the Console') })
  })

  test('names the accounts at business systems that are missing or may not do enough, and who repairs that', async () => {
    expect((await call('activate', 'refund@1.2.0', ...WHY)).error).not.toContain('account')
    double.contents.missingAccounts = [
      { connection: 'to-dos', system: 'Todoist', state: 'ready', rights: [{ right: 'data:read_write', title: { en: 'Change tasks' } }], page: 'https://example.test/settings' },
      { connection: 'notes', system: 'Todoist', state: 'over', rights: [], page: 'https://example.test/settings' },
    ]
    const said = 'Its steps with these systems fail in Finance until somebody has done this:\n  to-dos: its account lacks "Change tasks" (data:read_write). An administrator of Todoist gives that here: https://example.test/settings\n  notes: the access has ended. An administrator of the area connects one of Todoist.\n'
    const { exit, error } = await call('activate', 'refund@1.0.0', ...WHY)
    expect(exit).toBe(0)
    expect(error).toContain(said)
  })

  test('names what the settings of a connection leave out beside what its account lacks, and a connection that leads to another system', async () => {
    const page = 'https://example.test/settings'
    double.contents.missingAccounts = [
      { connection: 'to-dos', system: 'Todoist', state: 'none', rights: [], page, notAllowed: [{ title: { en: 'Make a task' } }, { title: { en: 'Delete a task' } }] },
      { connection: 'notes', system: 'Todoist', state: 'ready', rights: [{ right: 'data:delete', title: { en: 'Delete tasks' } }], page, notAllowed: [{ title: { en: 'Delete a task' } }] },
      { connection: 'desk', system: 'Todoist', state: 'ready', rights: [], page, madeFor: 'Google Workspace' },
    ]
    const { exit, error } = await call('activate', 'refund@1.0.0', ...WHY)
    expect(exit).toBe(0)
    expect(error).toContain([
      'Its steps with these systems fail in Finance until somebody has done this:',
      '  to-dos: no account is connected yet. An administrator of the area connects one of Todoist.',
      '  to-dos: its settings do not allow "Make a task", "Delete a task". An administrator of the area ticks that on the page of the connection.',
      '  notes: its account lacks "Delete tasks" (data:delete). An administrator of Todoist gives that here: https://example.test/settings',
      '  notes: its settings do not allow "Delete a task". An administrator of the area ticks that on the page of the connection.',
      '  desk: it leads to Todoist, and the release was made for Google Workspace. An administrator of the area makes a connection to Google Workspace.\n',
    ].join('\n'))
  })

  test('names the knowledge bases whose owner has not approved them for decisions', async () => {
    expect((await call('activate', 'refund@1.2.0', ...WHY)).error).not.toContain('knowledge base')
    double.contents.missingBases = [{ base: 'refund-rules', connections: ['rules'], why: 'not_approved' }]
    const { exit, error } = await call('activate', 'refund@1.0.0', ...WHY)
    expect(exit).toBe(0)
    expect(error).toContain('Its agents decide nothing by this knowledge base of Finance yet:\n  "refund-rules" is not approved for decisions. Its owner approves the version that is there.')
  })

  test('the first release of a package replaces none, and says so', async () => {
    for (const one of double.contents.releases) one.isActive = false
    const { exit, error } = await call('activate', newest.toUpperCase(), ...WHY)
    expect({ exit, error }).toEqual({ exit: 0, error: 'refund 1.2.0 is active in Finance.\n' })
    expect(double.changes[0]!.json.instead).toBeNull()
  })

  test('stepping back to a release whose tests are old says so after the change', async () => {
    double.contents.warnings.push({ code: 'too_old', message: 'The tests ran on 2026-08-01, and they count for 90 days.' })
    const { exit, error } = await call('activate', 'refund@1.0.0', ...WHY)
    expect(exit).toBe(0)
    expect(error).toContain('refund 1.0.0 is active in Finance.')
    expect(error).toContain('\nIts tests: The tests ran on 2026-08-01, and they count for 90 days.\n')
  })

  test('in a terminal it shows the area, what is active and what comes, and only a yes changes something', async () => {
    const no = await type(['y'], 'activate', 'refund@1.0.0', ...WHY)
    expect({ exit: no.exit, asked: no.asked, error: no.error }).toEqual({
      exit: 1,
      asked: [`Finance at ${double.address}\nActive now: refund 1.1.0. 2 open runs of 1.1.0 stay with it.\nNew runs would take refund 1.0.0, signed with Finance, installed at 2026-12-24T06:00:00Z.\nIt is retired: It books\\ntwice.\nActivate refund 1.0.0? Type yes: `],
      error: 'Nothing was changed.\n',
    })
    expect(double.changes).toEqual([])
    // it stands on the second page of the list
    expect((await type([' Yes '], 'activate', 'refund@1.0.0', ...WHY)).exit).toBe(0)
    expect(double.contents.releases.find(({ isActive }) => isActive)!.id).toBe(oldest)
  })

  test('somebody else activates another release while the question is there: nothing changes', async () => {
    const meanwhile = () => {
      for (const one of double.contents.releases) one.isActive = one.id === oldest
      return 'yes'
    }
    const { exit, error } = await type([meanwhile], 'activate', 'refund@1.2.0', ...WHY)
    expect({ exit, error }).toEqual({ exit: 1, error: 'Somebody else has activated refund 1.0.0 in the meantime. Look at it, and decide again.\n' })
  })

  test('the active one again: good, without a question and without a second entry in the record', async () => {
    expect(await type([], 'activate', 'refund@1.1.0', ...WHY)).toMatchObject({ exit: 0, error: 'refund 1.1.0 is the active one in Finance already.\n' })
    expect((await call('activate', active, ...WHY, '--json')).json).toMatchObject({ ok: true, area: 'finance', release: { id: active } })
    expect(double.changes).toEqual([])
  })

  test('names that are none, and a package that is not there', async () => {
    for (const word of ['refund', 'refund@', '@1.0.0', '']) expect(await call('activate', word, ...WHY)).toMatchObject({ exit: 2, error: expect.stringContaining('Say which release with its version, such as refund@1.2.0') })
    expect(await call('activate', 'refnd@1.2.0', ...WHY)).toMatchObject({ exit: 1, error: 'There is no refnd@1.2.0 in Finance. No version of refnd is installed there.\n' })
    expect(await call('activate', RUN, ...WHY)).toMatchObject({ exit: 1, error: 'There is no such release in this area.\n' })
  })
})

describe('install', () => {
  test('names the knowledge bases that a release cannot use yet, with who sees to it, and those that stop nothing', async () => {
    writeFileSync(join(cli.folder, 'bases.tar.gz'), Buffer.from([0x1f, 0x8b, 1]))
    const said = async (missingBases: typeof double.contents.missingBases) => {
      double.contents.missingBases = missingBases
      const { exit, error, json } = await call('install', 'bases.tar.gz')
      expect(exit).toBe(0)
      return { error, json }
    }
    const [handbook, rules, prices] = [{ base: 'handbook', connections: ['handbook'], why: 'not_there' }, { base: 'refund-rules', connections: ['rules'], why: 'not_open' }, { base: 'prices', connections: ['prices'], why: 'not_approved' }] as const
    const all = (await said([handbook, rules, prices].map((one) => ({ ...one, connections: [...one.connections] })))).error
    expect(all).toContain('Before it can be activated, somebody has to see to the knowledge bases of Finance:\n  "handbook" is not there. An administrator or a builder of the area makes it.\n  "refund-rules" is not open to the package "refund". Whoever owns the base puts the package on its list.\n')
    expect(all).toContain('Its agents decide nothing by this knowledge base of Finance yet:\n  "prices" is not approved for decisions. Its owner approves the version that is there.\n')
    expect(all).not.toContain('So that they do')
    const one = (await said([{ ...prices, connections: ['prices'] }])).error
    expect(one).not.toContain('Before it can be activated')
    expect(one).toContain('So that they do: nexgile-agents activate refund@1.2.0')
    expect((await said([])).error).not.toContain('knowledge base')
    // these stop nothing either: the release is activated, and a part of it does not work yet
    const partly = (await said([{ base: 'closed-tickets', connections: ['answers'], why: 'takes_nothing' }, { base: 'handbook', connections: ['handbook'], why: 'not_for_them', roles: ['clerk', 'visitor'] }])).error
    expect(partly).toContain('Not everything of it works with these knowledge bases of Finance yet:\n  "closed-tickets" takes no documents from workflows of the package "refund", so the steps that bring one end with a problem. Whoever owns the base allows it on the page of the knowledge base in the Console, under "Who may", at "Packages whose workflows bring documents".\n  People with the role clerk or visitor may use "refund" and may not search in "handbook", so it finds nothing there for them.')
    expect(partly).not.toContain('Before it can be activated')
    const less = (await said([{ base: 'goodwill', connections: ['answers'], why: 'not_in_all', roles: ['clerk'] }])).error
    expect(less).toContain('Some people find less than others:\n  People with the role clerk may use "refund" and may not search in "goodwill", so it answers them from its other knowledge bases alone. That is right')
    expect(less).not.toContain('Not everything of it works')
  })

  test('prints the id alone on the standard output, so that activate can take it', async () => {
    writeFileSync(join(cli.folder, 'a release.tar.gz'), new Uint8Array([0x1f, 0x8b, 1]))
    const { exit, out, error } = await call('install', 'a release.tar.gz')
    expect({ exit, out }).toEqual({ exit: 0, out: `${newest}\n` })
    expect(error).toBe('refund 1.2.0 is installed in Finance. New runs do not take it yet.\nThe settings of the Runtime name no model for the role reserve in Finance. It only stands in when another model is away, so everything works without it.\nSo that they do: nexgile-agents activate refund@1.2.0 --reason <why>\n')
  })

  test('a proxy that takes no large request says so in HTML: what to change, and not that this is no Runtime', async () => {
    writeFileSync(join(cli.folder, 'large.tar.gz'), new Uint8Array(3_000_000).fill(0x1f))
    const proxy = createServer((request, response) => {
      if (request.method === 'GET') return void Bun.fetch(`http://127.0.0.1:${double.port}${request.url}`, { headers: { authorization: request.headers.authorization! } }).then(async (answer) => response.writeHead(answer.status).end(await answer.text()))
      // as nginx does it: the answer comes before the body was read, and the rest of the body is read all the same. Who closes at once
      // instead takes the answer away from a client that is still sending
      response.writeHead(413, { 'content-type': 'text/html', connection: 'close' }).write('<h1>413 Request Entity Too Large</h1>')
      request.resume().on('end', () => response.end())
    })
    const port = await listen(proxy)
    try {
      const ended = await cli.call(['install', 'large.tar.gz'], { env: { ...env(), NEXGILE_RUNTIME: `http://127.0.0.1:${port}/agents` } })
      expect({ exit: ended.exit, error: ended.error }).toEqual({ exit: 1, error: `Something in front of the Runtime at http://127.0.0.1:${port}/agents takes no request as large as this. Raise its limit, such as client_max_body_size of nginx.\n` })
    } finally {
      proxy.closeAllConnections()
      proxy.close()
    }
  })

  describe('a proxy that answers in the place of the Runtime, with a page of its own: the command names the proxy and says what its status means', () => {
    const NOT_REACHED = ': it does not reach the Runtime now. See whether the Runtime runs, then send the command again.'
    const NOT_SAID = '. The Runtime did not say this, so look at what stands in front of it.'
    const SAYS: Array<[status: number, page: string, means: string]> = [
      // nginx when the Runtime is away, and HAProxy for the same
      [502, '<html><head><title>502 Bad Gateway</title></head></html>', NOT_REACHED],
      [503, '<html><body><h1>503 Service Unavailable</h1>\nNo server is available to handle this request.\n</body></html>', NOT_REACHED],
      // both when they did not wait: the Runtime may have done it
      [504, '<html><head><title>504 Gateway Time-out</title></head></html>', ': it did not wait for the answer. What the command asked for may be done all the same, so look before you send it again. An answer of the Runtime can take up to 100 seconds: let what stands in front wait that long, such as proxy_read_timeout of nginx.'],
      [500, '', NOT_SAID],
      [520, 'error code: 520', NOT_SAID],
    ]
    // one test for each status: the command is a program of its own, and ten starts of it in one test take too long on a busy machine
    for (const [status, page, means] of SAYS) {
      test(`${status}, for the release alone and for every request`, async () => {
        writeFileSync(join(cli.folder, 'small.tar.gz'), new Uint8Array(3_000).fill(0x1f))
        for (const everyRequest of [false, true]) {
          const proxy = createServer((request, response) => {
            // the first question, who the key is, reaches the Runtime, unless the proxy answers every request by itself
            if (request.method === 'GET' && !everyRequest) return void Bun.fetch(`http://127.0.0.1:${double.port}${request.url}`, { headers: { authorization: request.headers.authorization! } }).then(async (answer) => response.writeHead(answer.status).end(await answer.text()))
            request.resume().on('end', () => response.writeHead(status, { 'content-type': 'text/html' }).end(page))
          })
          const port = await listen(proxy)
          try {
            const ended = await cli.call(everyRequest ? ['releases'] : ['install', 'small.tar.gz'], { env: { ...env(), NEXGILE_RUNTIME: `http://127.0.0.1:${port}/agents` } })
            expect({ everyRequest, exit: ended.exit, error: ended.error }).toEqual({ everyRequest, exit: 4, error: `Something in front of the Runtime at http://127.0.0.1:${port}/agents answered in its place, with the status ${status}${means}\n` })
            expect(ended.out).toBe('')
          } finally {
            proxy.closeAllConnections()
            proxy.close()
          }
        }
        // nothing reached the Runtime that would change something
        expect(double.changes).toEqual([])
      })
    }
  })

  test('an error from 500 on that the Runtime words itself keeps its own words, with the request for the log', async () => {
    const busy = await startDouble('busy')
    try {
      const ended = await cli.call(['releases'], { env: { ...env(), NEXGILE_RUNTIME: busy.address } })
      expect(ended.exit).toBe(4)
      expect(ended.error).toStartWith('The Runtime cannot reach its database now. Try again in a moment.')
      expect(ended.error).not.toContain('in front of')
    } finally {
      await busy.close()
    }
  })
})

describe('stop', () => {
  const changed = () => double.changes.map(({ json }) => json)

  test('a pause asks nothing, because nobody loses time or work by it', async () => {
    expect((await type([], 'stop', 'area', ...WHY)).exit).toBe(0)
    expect(changed()).toEqual([{ covers: 'area', form: 'pause', reason: 'Lower limit' }])
  })

  test('--end asks a person before, and a build server nothing', async () => {
    const no = await type([''], 'stop', 'workflow', 'refund', '--end', ...WHY)
    expect({ exit: no.exit, asked: no.asked, error: no.error }).toEqual({ exit: 1, asked: [`Finance at ${double.address}: workflow refund\nCancel its open runs? This cannot be undone. Type yes: `], error: 'Nothing was stopped.\n' })
    expect(double.changes).toEqual([])
    expect((await type(['yes'], 'stop', 'run', RUN, '--end', ...WHY)).error).toStartWith(`Stopped in Finance: run ${RUN}. The Runtime cancels the run now, and nothing new of it begins.\n`)
    expect((await type([], 'stop', 'area', '--end', '--yes', ...WHY)).exit).toBe(0)
    expect((await call('stop', 'workflow', 'refund', '--end', ...WHY)).exit).toBe(0)
    expect(changed().map(({ covers, id, form }) => [covers, id, form])).toEqual([['run', RUN, 'end'], ['area', undefined, 'end'], ['workflow', 'refund', 'end']])
  })

  test('a name that may be written wrong is said, because a stop of it stops nothing', async () => {
    const doubt = 'The Runtime takes every name. Look whether "book-refnd" is written as in the package: another name stops nothing.'
    expect((await call('stop', 'tool', 'book-refnd', ...WHY)).error).toContain(doubt)
    expect((await call('stop', 'model', 'claude', '--allow-reserve', ...WHY)).error).toContain('Look whether "claude" is written as in the settings')
    expect(changed().at(-1)).toEqual({ covers: 'model', id: 'claude', form: 'pause', reason: 'Lower limit', allowsReserve: true })
    expect((await call('stop', 'area', ...WHY)).error).not.toContain('every name')
  })

  test('a Runtime that knows its names says whether the stop covers something, and what was meant', async () => {
    double.contents.aboutName = { covered: false, message: 'No tool of this area is called "book-refnd" now. Did you mean the tool "book-refund"?', didYouMean: { covers: 'tool', id: 'book-refund' } }
    const { exit, error } = await call('stop', 'tool', 'book-refnd', ...WHY)
    expect({ exit, lines: error.split('\n').slice(1, 2) }).toEqual({ exit: 0, lines: ['No tool of this area is called "book-refnd" now. Did you mean the tool "book-refund"?'] })
    expect(JSON.parse((await call('stop', 'tool', 'book-refnd', ...WHY, '--json')).out)).toMatchObject({ stop: { id: 'book-refnd' }, ...double.contents.aboutName })
    double.contents.aboutName = { covered: true, message: null, didYouMean: null }
    const right = (await call('stop', 'tool', 'book-refund', ...WHY)).error
    expect(right.split('\n')).toHaveLength(3)
    expect(right).not.toContain('every name')
  })

  test('the stop holds, and what comes after it fails: it is still a stop, with its id', async () => {
    double.contents.isAwayAfterChange = true
    const { exit, out, error } = await call('stop', 'workflow', 'refund', ...WHY)
    expect({ exit, out }).toEqual({ exit: 0, out: `${STOP.replace(/a$/, 'b')}\n` })
    expect(error).toStartWith('Stopped in Finance: workflow refund. Nothing new of it begins, and what waits goes on when the stop is taken away.\n')
  })

  test('what is missing or too much', async () => {
    const says = async (...args: string[]) => (await call('stop', ...args)).error
    expect(await says('tool', ...WHY)).toBe('Say which tool: nexgile-agents stop tool <id>, with its id in the package.\n')
    expect(await says('area', 'finance', ...WHY)).toBe('The area is that of the access key: write "nexgile-agents stop area" without a name.\n')
    expect(await says('area')).toBe('Say why: --reason <text>. It stays in the record of the area.\n')
    expect(await says('constructor', 'x', ...WHY)).toContain('<what> is one of run,')
    expect(double.changes).toEqual([])
  })

  test('stops lift sends the reason, and a stop that is over is an error', async () => {
    expect((await call('stops', 'lift', STOP, '--reason', 'Repaired')).exit).toBe(0)
    expect(double.changes).toEqual([{ method: 'DELETE', path: `/agents/api/v1/areas/finance/stops/${STOP}`, json: { reason: 'Repaired' } }])
    expect((await call('stops')).error).toBe('Nothing is stopped in Finance.\n')
    expect((await call('stops', 'lift', STOP, '--reason', 'Repaired')).exit).toBe(1)
    expect((await call('stops', '--help')).out).toContain('\nUse: nexgile-agents stops [options]\n')
  })
})
