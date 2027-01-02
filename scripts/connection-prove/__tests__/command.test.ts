/** `bun run connection:prove`, the real program at a terminal, against the made-up copies (RDY-3): each way to sign in, and all that goes otherwise than hoped. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { selfSignedClient } from '../../../infra/dev/certificates.ts'
import { DEV_BOX, DEV_ENTRA, DEV_SUCCESSFACTORS, DEV_TODOIST, type FakeApps, PEOPLE, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { googleOf } from '../../../infra/dev/__tests__/fake-apps/google-help.ts'
import { APPS } from '@nexgile/agent-connectors/all'
import { AppDescriptionSchema } from '@nexgile/agent-connectors/schema'
import { parse } from 'yaml'
import { hasOpenssl, openCompany } from '../../../packages/agent-runtime/src/testing/index.ts'
import { between } from '../../../infra/dev/connection-copies/between.ts'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'
import { programs, type Running } from './program.ts'
import { marksIn, placesIn } from '../../../infra/dev/connection-copies/marks.ts'
import { answers } from './whoever-sits-there.ts'

const apps: FakeApps = await startFakeApps({ port: 0 })
afterAll(() => apps.stop())
let its: ReturnType<typeof programs>
let way: ReturnType<typeof between>
beforeEach(() => {
  apps.reset()
  apps.clearFaults()
  its = programs()
  way = between(apps.url)
})
afterEach(() => {
  its.remove()
  void way.stop()
})

const toCopy = () => ['--made-up', way.url]
const todoist = () => its.start(['todoist', '--with', 'key', ...toCopy()])
const free = (): number => {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const { port } = server
  void server.stop(true)
  return port!
}
const mailOf = (key: string) => PEOPLE.find((one) => one.key === key)!.email
/** Everything that lies in its folder, also below. */
const filesOf = (folder: string): string => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => readFileSync(join(one.parentPath, one.name), 'utf8')).join('\n')

/** Fills in what a program of Box is, and gives the page on which somebody agrees. */
async function toThePage(one: Running): Promise<string> {
  for (const [words, answer] of [['Enterprise ID', ''], ['The id of the program', DEV_BOX.clientId], ['The secret of the program (', DEV_BOX.clientSecret]] as const) {
    await one.says(words)
    one.type(answer)
  }
  return /^ {2}(http\S+)$/m.exec(await one.says('Else just wait:'))![1]!
}

describe('it begins', () => {
  test('without a system it says which there are, and how each signs in', async () => {
    const one = its.start([])
    expect(await one.ended).toBe(0)
    for (const { name } of Object.values(APPS)) expect(one.read()).toContain(name)
    expect(one.read()).toMatch(/successfactors +SAP SuccessFactors: .*certificate/)
  })
  test.each([
    [['nowhere'], 'The catalogue has no system "nowhere"'], [['todoist', '--with', 'magic'], 'There is no way "magic"'], [['todoist', '--with', 'certificate'], 'Todoist has no such way to sign in. It has: '],
    [['todoist', '--key', 'abc'], '--key'], [['todoist', 'asana'], 'Checks a ready connection'],
  ])('%p: it does not begin, and says why', async (args, words) => {
    const one = its.start([...args, ...toCopy()])
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain(words)
    expect(way.count).toBe(0)
  })
  test('a system that knows no accounts is asked at once: nobody has to say whose it is, and nothing is made there', async () => {
    const one = its.start(['hacker-news', ...toCopy()])
    expect(await one.ended).toBe(0)
    expect(one.read()).toContain('Hacker News knows no accounts, and the check only reads there.')
    expect(one.read()).toContain('It made nothing.')
    expect(one.read()).not.toMatch(/type its name|makes things in it/)
  }, 60_000)
  test('it begins only with the name of the account, typed by somebody', async () => {
    const before = JSON.stringify(apps.state('todoist'))
    const one = todoist()
    await answers(one, 'todoist', apps, { name: 'Somebody else' })
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain('That is not its name, so the check does not begin. Nothing was changed.')
    expect([JSON.stringify(apps.state('todoist')), its.journals()]).toEqual([before, []])
  })
  test('a key that the system does not take: it says so and has done nothing', async () => {
    const one = todoist()
    await one.says('is not shown')
    one.type('not-a-key-of-todoist')
    expect(await one.ended).toBe(2)
    expect(one.read()).not.toContain('not-a-key-of-todoist')
    expect(its.journals()).toEqual([])
  })
  test('Ctrl+C at a question ends it', async () => {
    const one = todoist()
    await one.says('is not shown')
    one.stop()
    expect(await one.ended).toBe(130)
    expect(one.read()).toContain('Stopped. Nothing was changed over there.')
  })
})

describe('each way to sign in', () => {
  test('a key: it stands on no screen, in no file, in no list of programs', async () => {
    const key = DEV_TODOIST.personalToken('mia')
    const one = todoist()
    way.slow(20)
    await answers(one, 'todoist', apps)
    // while it runs, the journal lies there, and only its owner may read it
    await one.says('✓ make-task')
    const listed = process.platform === 'linux'
      ? ['cmdline', 'environ'].map((name) => readFileSync(`/proc/${one.pid}/${name}`, 'utf8')).join('')
      : spawnSync('ps', ['-E', '-ww', '-o', 'command=', '-p', String(one.pid)], { encoding: 'utf8' }).stdout
    expect(listed).toContain('connection-prove.ts')
    const journal = join(its.folder, 'journal')
    expect([statSync(journal).mode & 0o777, ...its.journals().map((name) => statSync(join(journal, name)).mode & 0o777)]).toEqual([0o700, 0o600])
    const during = filesOf(its.folder)
    expect(await one.ended).toBe(0)
    for (const place of [one.read(), listed, during, filesOf(its.folder)]) expect(place.includes(key)).toBe(false)
    expect(one.read()).toContain('(not shown)')
    expect([marksIn(apps, 'todoist'), its.journals()]).toEqual([[], []])
    // whoever reads the report in an issue must not take it for a real account
    expect(its.files('.md')).toEqual([expect.stringMatching(/^# Todoist, checked with a made-up copy\n\nIt says nothing about the real system\.\n/)])
  }, 30_000)

  test('the browser: somebody agrees on the page of the service, and the check goes on by itself', async () => {
    const port = free()
    const one = its.start(['box', '--with', 'browser', '--redirect', `http://localhost:${port}/signed-in`, ...toCopy()])
    const page = await toThePage(one)
    // somebody else sends a code to the open address: it is no answer to this sign-in
    expect((await fetch(`http://127.0.0.1:${port}/signed-in?code=stolen&state=guessed`)).status).toBe(404)
    const seen = await fetch(`${page}&as=mia`)
    expect([seen.status, await seen.text()]).toEqual([200, expect.stringContaining('You can close this page')])
    await one.says('type its name')
    one.type(/is "(.*)"\.\n/.exec(one.read())![1]!)
    await one.says('mail address of a colleague')
    one.type(mailOf('eddie'))
    expect([await one.ended, one.read().includes(DEV_BOX.clientSecret)]).toEqual([0, false])
    // the mail to the colleague is sent, and nobody takes that back
    expect(placesIn(apps, 'box').filter(({ place }) => !place.startsWith('.mails') && !place.includes('trashed=true'))).toEqual([])
    expect(filesOf(its.folder)).not.toContain(DEV_BOX.clientSecret)
  }, 30_000)
  test('the browser cannot come back: the address of the page that does not open is enough', async () => {
    const one = its.start(['box', '--with', 'browser', '--redirect', 'http://[::1]:9/signed-in', ...toCopy()])
    const page = await toThePage(one)
    one.type('http://[::1]:9/signed-in?code=x&state=y')
    await one.says('This address is not from this sign-in')
    const { headers } = await fetch(`${page}&as=mia`, { redirect: 'manual' })
    one.type(headers.get('location')!)
    await one.says('This account of Box is "')
    one.stop()
    expect(await one.ended).toBe(130)
  }, 30_000)
  test('the access ends in the middle: it is renewed, and the check goes on', async () => {
    const port = free()
    const one = its.start(['box', '--with', 'browser', '--redirect', `http://localhost:${port}/signed-in`, ...toCopy()])
    await fetch(`${await toThePage(one)}&as=mia`)
    await one.says('type its name')
    one.type(/is "(.*)"\.\n/.exec(one.read())![1]!)
    await one.says('mail address of a colleague')
    way.does(() => void apps.fault({ fault: 'token_ended', service: 'box' }), 12, 'before')
    one.type(mailOf('eddie'))
    expect(await one.ended).toBe(0)
    expect(apps.log.filter(({ service, fault }) => service === 'box' && fault === 'token_ended')).toHaveLength(1)
  }, 30_000)
  test('a token of Microsoft holds at one interface: SharePoint gets its own, after one page', async () => {
    const port = free()
    await COPIES['microsoft-365']!.before!(apps)
    const one = its.start(['microsoft-365', '--with', 'browser', '--reads-only', '--redirect', `http://localhost:${port}/signed-in`, ...toCopy()])
    const { tenant, sharepoint } = APPS['microsoft-365']!.settings!
    await one.says(tenant!.title.en)
    one.type(DEV_ENTRA.tenantId)
    // a connection can go without this name. A check that tries everything cannot
    await one.says(sharepoint!.title.en)
    one.type('')
    await one.says(/before \.sharepoint\.com[^]*before \.sharepoint\.com/)
    one.type('fabrikam')
    for (const [words, answer] of [['Service that takes your mails in before Microsoft', ''], ['The id of the program', DEV_ENTRA.connections.clientId], ['The secret of the program (', DEV_ENTRA.connections.clientSecret]] as const) {
      await one.says(words)
      one.type(answer)
    }
    await fetch(`${/^ {2}(http\S+)$/m.exec(await one.says('Else just wait:'))![1]!}&as=mia`)
    await answers(one, 'microsoft-365', apps)
    expect(await one.ended).toBe(0)
    for (const name of ['find-folders', 'find-lists', 'list-folders-in-list']) expect(one.read()).toContain(`✓ ${name}, `)
    expect(filesOf(its.folder)).not.toContain(DEV_ENTRA.connections.clientSecret)
  }, 30_000)
  test('somebody does not agree: it ends with the word of the service', async () => {
    const port = free()
    const one = its.start(['box', '--with', 'browser', '--redirect', `http://localhost:${port}/signed-in`, ...toCopy()])
    const page = await toThePage(one)
    await fetch(`${page}&as=`)
    expect(await one.ended).toBe(2)
    expect(one.read()).toContain('The service says no (access_denied)')
  }, 30_000)

  test('a certificate, from its file', async () => {
    const { key, certificate } = selfSignedClient()
    await apps.do('successfactors', 'certificate', { pem: certificate })
    const file = join(its.folder, 'own.pem')
    writeFileSync(file, `${key}\n${certificate}`)
    const one = its.start(['successfactors', '--with', 'certificate', ...toCopy()])
    const said: Array<[string, string]> = [[APPS.successfactors!.settings!.host!.title.en, DEV_SUCCESSFACTORS.host], [APPS.successfactors!.settings!.company!.title.en, DEV_SUCCESSFACTORS.company], ['The id of the program', DEV_SUCCESSFACTORS.clientId], [APPS.successfactors!.sign_in.certificate!.account!.title.en, DEV_SUCCESSFACTORS.user], ['The path of its file', join(its.folder, 'nothing.pem')], ['This file cannot be read', file]]
    for (const [words, answer] of said) {
      await one.says(words)
      one.type(answer)
    }
    await one.says('type its name')
    one.type(/is "(.*)"\.\n/.exec(one.read())![1]!)
    await one.says('mail address')
    one.type(mailOf('mia'))
    expect(await one.ended).toBe(0)
    expect(its.files('.md')[0]).toContain('with a certificate')
    expect(one.read()).not.toContain(key.split('\n')[1]!)
  }, 30_000)
  test('a service account, which works in the name of a person', async () => {
    await apps.do('google', 'service_account', { delegated_scopes: Object.keys(APPS['google-workspace']!.rights) })
    const file = join(its.folder, 'account.json')
    writeFileSync(file, JSON.stringify(await googleOf(() => apps).newKey()))
    const one = its.start(['google-workspace', '--with', 'service-account', '--made-up', apps.url])
    await one.says('Topic of Pub/Sub')
    one.type('')
    await one.says('Service account with which Pub/Sub sends')
    one.type('')
    await one.says('Service that takes your mails in before Google')
    one.type('')
    await one.says('in whose name the check works')
    one.type('member@acme.test')
    await one.says('The path of its file')
    one.type(file)
    await one.says('type its name')
    expect(one.read()).toContain('This account of Google Workspace is "')
    one.stop()
    expect(await one.ended).toBe(130)
  }, 30_000)
})

describe('while it runs', () => {
  test('two at the same time with the same account: neither takes away what the other has made', async () => {
    way.slow(15)
    const both = [todoist(), todoist()]
    await Promise.all(both.map((one) => answers(one, 'todoist', apps)))
    expect(await Promise.all(both.map((one) => one.ended))).toEqual([0, 0])
    for (const one of both) expect(one.read()).not.toContain('An earlier check')
    const marks = both.map((one) => /"Nexgile check (\d+)"/.exec(one.read())![1])
    expect(new Set(marks).size).toBe(2)
    expect([marksIn(apps, 'todoist'), its.journals()]).toEqual([[], []])
  }, 30_000)
  test('Ctrl+C twice: it ends at once and names what is there; the next one takes it away', async () => {
    const one = todoist()
    way.slow(60)
    await answers(one, 'todoist', apps)
    await one.says('✓ make-task')
    one.stop()
    await one.says('Ctrl+C once more ends it at once')
    one.stop()
    expect(await one.ended).toBe(130)
    const there = marksIn(apps, 'todoist')
    expect(there.length).toBeGreaterThan(0)
    const said = one.read().slice(one.read().indexOf('Left over there'))
    expect(said).toMatch(/Nexgile check \d+ .* \(make-task\)(: |, and nobody knows where)/)
    expect(said).toContain('bun run connection:prove todoist --clean-up')
    way.slow(0)

    const other = its.start(['todoist', '--with', 'key', ...toCopy(), '--clean-up'])
    await other.says('is not shown')
    other.type(DEV_TODOIST.personalToken('eddie'))
    expect(await other.ended).toBe(0)
    expect(other.read()).toMatch(/An earlier check has left \d things? in the account ".*"\. Sign in with that account/)
    expect(marksIn(apps, 'todoist')).toEqual(there)

    const same = its.start(['todoist', '--with', 'key', ...toCopy(), '--clean-up'])
    await answers(same, 'todoist', apps)
    expect(await same.ended).toBe(0)
    expect([marksIn(apps, 'todoist'), its.journals()]).toEqual([[], []])
  }, 40_000)
  test('--reads-only changes nothing over there', async () => {
    const before = JSON.stringify(apps.state('todoist'))
    const one = its.start(['todoist', '--with', 'key', '--reads-only', ...toCopy()])
    await answers(one, 'todoist', apps)
    expect(await one.ended).toBe(0)
    expect(JSON.stringify(apps.state('todoist'))).toBe(before)
    expect(one.read()).toContain('It made nothing.')
  }, 30_000)
  test('a name with everything in it moves nothing on the screen, and can be typed', async () => {
    const name = `Zoë 🚚 <b>${'ü'.repeat(150)}</b>`
    const change = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        const { pathname, search } = new URL(request.url)
        const answer = await fetch(`${apps.url}${pathname}${search}`, { method: request.method, headers: request.headers, body: request.method === 'GET' ? undefined : await request.arrayBuffer() })
        const text = await answer.text()
        return new Response(pathname.endsWith('/user') ? JSON.stringify({ ...(JSON.parse(text) as object), full_name: `\u001B[2J\u202E${name}\u0007` }) : text, { status: answer.status, headers: { 'content-type': 'application/json' } })
      },
    })
    try {
      const one = its.start(['todoist', '--with', 'key', '--reads-only', '--made-up', `http://127.0.0.1:${change.port}`])
      await answers(one, 'todoist', apps, { name })
      expect(await one.ended).toBe(0)
      expect(one.read()).toContain(`is "${name}"`)
      expect(one.read()).not.toMatch(/[\u0007\u202E]/)
      expect(its.files('.md')[0]).not.toContain('Zoë')
    } finally {
      void change.stop(true)
    }
  }, 30_000)
})

describe('at its real address, through the proxy of a company that opens TLS with its own certificate', () => {
  const names = ['api.todoist.com']
  async function company() {
    const own = (await openCompany({ names, login: 'dev:pass' }))!
    const behind = Bun.serve({
      port: 0, hostname: '127.0.0.1', tls: { key: own.server.key, cert: own.server.cert },
      async fetch(request) {
        const { host, pathname, search } = new URL(request.url)
        const headers = new Headers(request.headers)
        headers.delete('host')
        return fetch(`${apps.url}/${host}${pathname}${search}`, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer() })
      },
    })
    own.leadTo(behind.port!)
    return { ...own, close: () => { own.close(); void behind.stop(true) } }
  }
  /** The description of Todoist in a repository of its own, which the command may change. */
  function repository(): string {
    const place = join(its.folder, 'repository')
    mkdirSync(join(place, 'packages/agent-connectors/apps/todoist'), { recursive: true })
    cpSync(join(import.meta.dir, '../../../packages/agent-connectors/apps/todoist/app.yaml'), join(place, 'packages/agent-connectors/apps/todoist/app.yaml'))
    return place
  }
  test.skipIf(!hasOpenssl)('with the certificate it checks everything, and writes into the description that a real account was tried', async () => {
    const { address, dir, asked, close } = await company()
    const [place, proxy] = [repository(), new URL(address)]
    try {
      const env = { HTTPS_PROXY: `http://dev:pass@${proxy.host}`, https_proxy: '', NO_PROXY: '', no_proxy: '' }
      const without = its.start(['todoist', '--with', 'key', '--repository', place], env)
      await without.says('is not shown')
      without.type(DEV_TODOIST.personalToken('mia'))
      expect(await without.ended).toBe(2)
      expect(without.read()).toMatch(/certificate/i)

      const one = its.start(['todoist', '--with', 'key', '--certificate', join(dir, 'ca.pem'), '--repository', place], env)
      await answers(one, 'todoist', apps)
      expect(await one.ended).toBe(0)
      expect(asked.length).toBeGreaterThan(0)
      expect(marksIn(apps, 'todoist')).toEqual([])
      const written = readFileSync(join(place, 'packages/agent-connectors/apps/todoist/app.yaml'), 'utf8')
      expect(written).toMatch(/^tried_with: real_account\ntried: \{ on: \d{4}-\d\d-\d\d, version: "v1" \}$/m)
      expect(AppDescriptionSchema.parse(parse(written, { merge: true }))).toMatchObject({ tried_with: 'real_account' })
    } finally {
      close()
    }
  }, 40_000)
})
