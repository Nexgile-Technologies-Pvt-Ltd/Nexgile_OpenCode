/**
 * SRC-10 (#913): the program as an administrator starts it, in a process of its own: its commands and what each ends with, where it
 * keeps its state, which way goes through the proxy, how it says that it is alive and how it stops. The file that the guide
 * shows (docs/specs/connect-relay.md) is one that it takes. What it does with an order is tested in worker.test.ts, and with
 * a server and a source beside it in apps/platform-api/src/relay/__tests__/relay-program.integration.ts.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRunnerCa } from '../../platform-api/src/modules/runners/providers/runner-ca.ts'
import { parseConfig } from '../src/config.ts'
import { codeFrom } from '../src/main.ts'
import { VERSION } from '../src/version.ts'

// each command is a program of its own, and some tests start five of them, which takes longer than five seconds on a busy machine
setDefaultTimeout(30_000)

const MAIN = resolve(import.meta.dir, '../src/main.ts')
const WIKI = { ref: 'wiki', name: 'Wiki of the plant', kind: 'confluence', address: 'http://wiki.example.test', space: 'SHOP', token: 'hunter2' }

let folder: string
const started: Bun.Subprocess[] = []
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'relay-main-'))
})
afterEach(async () => {
  for (const p of started.splice(0)) {
    p.kill('SIGKILL')
    await p.exited
  }
  rmSync(folder, { recursive: true, force: true })
})

/** Nothing of this computer's own way out is taken over. */
const plain = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy|^NEXGILE_/i.test(name))) as Record<string, string>
function file(over: object = {}): string {
  const path = join(folder, 'relay.json')
  writeFileSync(path, JSON.stringify({ server: 'http://nexgile.example.test', hosts: [], sources: [], ...over }))
  return path
}
function start(args: string[], env: Record<string, string> = {}, stdin: 'ignore' | 'pipe' = 'ignore') {
  // not from the repository's root: its bunfig.toml loads the desktop app's own way out into each program that starts there
  const p = Bun.spawn([process.execPath, MAIN, ...args], { cwd: folder, env: { ...plain(), ...env }, stdin, stdout: 'pipe', stderr: 'pipe' })
  started.push(p)
  return p
}
async function said(args: string[], env: Record<string, string> = {}): Promise<[number, string]> {
  const p = start(args, env)
  const text = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text())
  return [await p.exited, text]
}
async function until(what: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 15_000
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it did not come to it')
    await Bun.sleep(50)
  }
}

describe('its commands', () => {
  test('say the version, what there is, and which file is missing', async () => {
    expect(await said(['version'])).toEqual([0, `${VERSION}\n`])
    const [none, help] = await said([])
    expect([none, help.includes('nexgile-relay pair <code>')]).toEqual([0, true])
    expect((await said(['install']))[0]).toBe(2)
    expect(await said(['check', '--config', join(folder, 'other.json')])).toEqual([2, expect.stringContaining('other.json cannot be read (ENOENT)')])
  })

  test('a code may be typed in small letters, with spaces, other dashes or none, and with letters for the digits they look like', () => {
    const code = '7Q2M-K4TP-9XW1-0FHB'
    for (const typed of [['7Q2M-K4TP-9XW1-0FHB'], ['7q2m-k4tp-9xw1-0fhb'], ['7Q2M', 'K4TP', '9XW1', '0FHB'], ['7Q2MK4TP9XW10FHB'], [' 7Q2M\u2013K4TP\u20139XWI\u2013OFHB\n'], ['7Q2M-K4TP-9XWl-oFHB']]) expect(codeFrom(typed)).toBe(code)
    // nothing is made up for a code that is too short, too long or empty
    expect([codeFrom([]), codeFrom(['7Q2M-K4TP']), codeFrom(['7Q2M-K4TP-9XW1-0FHB-7Q2M']), codeFrom(['../../etc'])]).toEqual(['', '7Q2MK4TP', '7Q2MK4TP9XW10FHB7Q2M', '../../ETC'])
  })

  test('pair takes a code as it is shown, and tells nobody of another word', async () => {
    const [code, text] = await said(['pair', 'hunter2', '--config', file()])
    expect([code, text.includes('Give the code as it is shown in Nexgile'), text.includes('hunter2')]).toEqual([2, true, false])
  })

  test('check says of each source why it is not read, without its credential', async () => {
    const [code, text] = await said(['check', '--config', file({ sources: [WIKI] })])
    expect(code).toBe(1)
    expect(text).toContain('wiki (Wiki of the plant): NOT READ, "wiki.example.test" is not in "hosts" of the file, so nothing was called.')
    expect(text).toContain('This relay is not paired yet')
    expect(text).not.toContain('hunter2')
    // the host alone is not enough when the address has a port of its own
    const [, withPort] = await said(['check', '--config', file({ hosts: ['wiki.example.test'], sources: [{ ...WIKI, address: 'https://wiki.example.test:8443' }] })])
    expect(withPort).toContain('NOT READ, "wiki.example.test:8443" is not in "hosts" of the file')
  })

  test('check says of a Git server which lines of the file are of no repository, and why its list cannot be read', async () => {
    const { certPem, keyPem } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
    writeFileSync(join(folder, 'ca.pem'), certPem)
    const git = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      tls: { cert: certPem, key: keyPem },
      fetch(req) {
        const { pathname } = new URL(req.url)
        if (pathname.startsWith('/ops/')) return new Response(`001e# service=git-upload-pack\n000000a0${'1'.repeat(40)} HEAD\0symref=HEAD:refs/heads/main\n`, { headers: { 'content-type': 'application/x-git-upload-pack-advertisement' } })
        if (pathname === '/api/v4/user') return Response.json({ username: 'relay-bot' })
        return new Response('', { status: pathname.startsWith('/api/') ? 502 : 401 })
      },
    })
    try {
      const host = `localhost:${git.port}`
      const server = { address: `https://${host}`, token: 'hunter2-hunter2' }
      const [code, text] = await said(['check', '--config', file({ hosts: [host], certificates: 'ca.pem', git: [
        { ...server, ref: 'scripts', name: 'Scripts', kind: 'generic', repositories: [{ path: 'ops/Scripts.git', push: true }, { path: 'opps/scripts.git' }] },
        { ...server, ref: 'plant', name: 'GitLab of the plant', kind: 'gitlab', repositories: [{ path: 'controls/*' }] },
      ] })])
      expect(code).toBe(1)
      expect(text).toContain('Git server scripts (Scripts): 1 repository, 1 of them can be pushed to.\nGit server scripts (Scripts): NOTHING FOUND for opps/scripts.git.')
      expect(text).toContain('Git server plant (GitLab of the plant): answers, and its repositories could NOT be read, its host does not answer')
      expect(text).not.toContain('hunter2')
    } finally {
      await git.stop(true)
    }
  })

  test('check says of a Jira which projects are there, which may be changed, and that a token is refused', async () => {
    const { certPem, keyPem } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
    writeFileSync(join(folder, 'ca.pem'), certPem)
    const jira = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      tls: { cert: certPem, key: keyPem },
      fetch(req) {
        const { pathname } = new URL(req.url)
        if (req.headers.get('authorization') !== 'Bearer hunter2-reads') return new Response('', { status: 401 })
        if (pathname === '/jira/rest/api/2/myself') return Response.json({ displayName: 'Relay' })
        return pathname === '/jira/rest/api/2/project' ? Response.json([{ id: '1', key: 'SHOP' }, { id: '2', key: 'LAB' }]) : new Response('Welcome')
      },
    })
    try {
      const host = `localhost:${jira.port}`
      const one = { name: 'Jira of the plant', address: `https://${host}/jira`, token: 'hunter2-reads', projects: [{ key: 'SHOP', write: true }, { key: 'LAB' }, { key: 'GONE' }] }
      const [code, text] = await said(['check', '--config', file({ hosts: [host], certificates: 'ca.pem', jira: [
        { ...one, ref: 'jira', writeToken: 'hunter2-writes' },
        { ...one, ref: 'none', projects: [{ key: 'GONE' }] },
        { ...one, ref: 'wrong', token: 'hunter2-other' },
        { ...one, ref: 'closed', address: 'https://jira.example.test' },
      ] })])
      expect(code).toBe(1)
      expect(text).toContain('Jira jira (Jira of the plant): 2 projects, tickets can be changed in 1 of them.\nJira jira (Jira of the plant): NOTHING FOUND for GONE. The key may have a mistake, or this account may not see the project.\nJira jira (Jira of the plant): "writeToken" is REFUSED: nothing can be changed until it is a good one.')
      expect(text).toContain('Jira none (Jira of the plant): answers, and NONE of the projects in the file is there.')
      expect(text).toMatch(/Jira wrong \(Jira of the plant\): NOT USED, .*token/)
      expect(text).toContain('Jira closed (Jira of the plant): NOT USED, "jira.example.test" is not in "hosts" of the file, so nothing was called.')
      expect(text).not.toContain('hunter2')
    } finally {
      await jira.stop(true)
    }
  })

  test('check says of each space to publish to whether pages can be made there, and makes none', async () => {
    const { certPem, keyPem } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
    writeFileSync(join(folder, 'ca.pem'), certPem)
    const sent: unknown[] = []
    const wiki = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      tls: { cert: certPem, key: keyPem },
      async fetch(req) {
        const { pathname } = new URL(req.url)
        if (req.headers.get('authorization') !== 'Bearer hunter2-writes') return new Response('', { status: 401 })
        if (pathname === '/wiki/rest/api/user/current') return Response.json({ type: 'known', username: 'relay' })
        const space = /^\/wiki\/rest\/api\/space\/(SPECS|HR)$/.exec(pathname)?.[1]
        if (space) return Response.json({ id: 7, key: space, name: space })
        if (pathname !== '/wiki/rest/api/content' || req.method !== 'POST') return pathname === '/' ? new Response('Welcome') : Response.json({ statusCode: 404 }, { status: 404 })
        const body = (await req.json()) as { space: { key: string } }
        sent.push(body)
        return Response.json({}, { status: body.space.key === 'SPECS' ? 400 : 403 })
      },
    })
    try {
      const host = `localhost:${wiki.port}`
      const one = { ref: 'specs', name: 'Wiki of the plant', address: `https://${host}/wiki`, space: 'SPECS', token: 'hunter2-writes' }
      const [code, text] = await said(['check', '--config', file({ hosts: [host], certificates: 'ca.pem', publish: [
        one,
        { ...one, ref: 'people', space: 'HR' },
        { ...one, ref: 'gone', space: 'GONE' },
        { ...one, ref: 'wrong', token: 'hunter2-other' },
        { ...one, ref: 'closed', address: 'https://wiki.example.test' },
      ] })])
      expect(code).toBe(1)
      expect(text).toContain('Space SPECS to publish to, specs (Wiki of the plant): can be used, this account may add pages.')
      expect(text).toContain('Space HR to publish to, people (Wiki of the plant): NOT USED, this account may not add pages in it.')
      expect(text).toContain('Space GONE to publish to, gone (Wiki of the plant): NOT USED, the space does not exist, or this account may not open it.')
      expect(text).toContain('Space SPECS to publish to, wrong (Wiki of the plant): NOT USED, the system refused the account or token, or the credential could not be read.')
      expect(text).toContain('Space SPECS to publish to, closed (Wiki of the plant): NOT USED, "wiki.example.test" is not in "hosts" of the file, so nothing was called.')
      expect(text).not.toContain('hunter2')
      // a page without a title is never made
      expect(sent).toEqual([{ type: 'page', space: { key: 'SPECS' } }, { type: 'page', space: { key: 'HR' } }])
    } finally {
      await wiki.stop(true)
    }
  })

  test('check names a directory that is not listed, for without it nobody is told who may open files', async () => {
    const directories = { company: { address: 'ldaps://dc1.example.test', base: 'DC=example,DC=test', account: 'relay', password: { env: 'HOME' } } }
    const [code, text] = await said(['check', '--config', file({ directories })])
    expect([code, text.includes('Directory company: NOT USED, "dc1.example.test" is not in "hosts" of the file, so nothing was called.')]).toEqual([1, true])
    expect((await said(['check', '--config', file({ directories, hosts: ['dc1.example.test'] })]))[1]).not.toContain('NOT USED')
  })
})

describe('the way out', () => {
  /** A proxy that only writes down what it was asked for. */
  function proxy() {
    const asked: string[] = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (req) => (asked.push(req.url), new Response('no', { status: 502 })) })
    return { asked, address: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
  }

  test('to Nexgile goes through the proxy of the file, or else of the environment; to a source it never does', async () => {
    const [own, other] = [proxy(), proxy()]
    try {
      const pair = ['pair', '7Q2M-K4TP-9XWA-3FHB', '--config']
      await said([...pair, file()], { HTTPS_PROXY: other.address })
      expect(other.asked).toEqual(['http://nexgile.example.test/api/v1/relay/pair'])
      await said([...pair, file({ proxy: own.address })], { HTTPS_PROXY: other.address, HTTP_PROXY: other.address })
      expect([own.asked.length, other.asked.length]).toEqual([1, 1])
      // the proxy answered itself: that is not a code that does not work
      expect((await said([...pair, file({ proxy: own.address })]))[1]).toContain('Something else answered in the place of Nexgile: a proxy or a sign-in page on the way, or "server" in the file is another address (502).')
      own.asked.pop()
      const [, text] = await said(['check', '--config', file({ proxy: own.address, hosts: ['wiki.example.test'], sources: [WIKI] })], { HTTPS_PROXY: other.address, HTTP_PROXY: other.address, ALL_PROXY: other.address })
      expect(text).toContain('wiki (Wiki of the plant): NOT READ')
      expect([own.asked.length, other.asked.length]).toEqual([1, 1])
    } finally {
      own.stop()
      other.stop()
    }
  })
})

describe('one that runs', () => {
  test('is alive while it writes its file, in the folder that the environment names, and not after it stopped', async () => {
    const [path, state] = [file(), join(folder, 'elsewhere')]
    const env = { NEXGILE_RELAY_STATE: state }
    const health = async () => (await said(['health', '--config', path], env))[0]
    expect(await health()).toBe(1)
    const relay = start(['run', '--config', path], env)
    await until(() => existsSync(join(state, 'alive')))
    expect(await health()).toBe(0)
    expect(existsSync(join(folder, 'state'))).toBe(false)
    // one that hangs writes no more
    const old = new Date(Date.now() - 90_000)
    utimesSync(join(state, 'alive'), old, old)
    expect(await health()).toBe(1)
    if (process.platform === 'win32') return
    relay.kill('SIGTERM')
    expect(await relay.exited).toBe(0)
    expect(await new Response(relay.stdout).text()).toContain('relay.stopped')
    expect(await health()).toBe(1)
  }, 30_000)

  test('stops when its input ends, where a service says so: Windows has no signal for it', async () => {
    const path = file()
    const relay = start(['run', '--config', path], { NEXGILE_RELAY_STOPS_WITH_INPUT: '1' }, 'pipe')
    await until(() => existsSync(join(folder, 'state', 'alive')))
    ;(relay.stdin as import('bun').FileSink).end()
    expect(await relay.exited).toBe(0)
    // and without that word a closed input means nothing: a container has none
    const other = start(['run', '--config', path])
    await until(() => existsSync(join(folder, 'state', 'alive')))
    await Bun.sleep(300)
    expect(other.exitCode).toBeNull()
  }, 30_000)
})

test('the file that the guide shows is one that it takes, with each kind of source', () => {
  const guide = readFileSync(resolve(import.meta.dir, '../../../docs/specs/connect-relay.md'), 'utf8')
  const shown = [...guide.matchAll(/^```\n(\{\n[\s\S]*?\n\})\n```$/gm)].map((m) => m[1]!)
  expect(shown.length).toBeGreaterThan(0)
  const config = parseConfig(shown[0]!, '/etc/nexgile-relay')
  expect(config.sources.map((s) => s.kind).toSorted()).toEqual(['confluence', 'files', 'sharepoint'])
  // each line of it is explained; the sources are, one by one
  const rows = [...guide.matchAll(/^\| `"(\w+)"` \|/gm)].map((m) => m[1]!)
  for (const name of [...Object.keys(JSON.parse(shown[0]!)), ...config.sources.flatMap((s) => Object.keys(s))].filter((name) => name !== 'sources')) expect([name, rows.includes(name) || guide.includes(`\`${name}\``) || guide.includes(`\`"${name}"\``)]).toEqual([name, true])
})

test('and so is the one that the guide shows for a Jira alone, with each line explained', () => {
  const guide = readFileSync(resolve(import.meta.dir, '../../../docs/specs/connect-relay.md'), 'utf8')
  const section = guide.slice(guide.indexOf('## A Jira in your network'), guide.indexOf('## Publish to a Confluence in your network'))
  const [shown] = [...section.matchAll(/^```\n(\{\n[\s\S]*?\n\})\n```$/gm)].map((m) => m[1]!)
  const config = parseConfig(shown!, '/etc/nexgile-relay')
  expect(config.sources).toEqual([])
  expect(config.jira.map((jira) => jira.projects)).toEqual([[{ key: 'SHOP', write: true }, { key: 'HR', write: false }]])
  const rows = section.split('\n').filter((line) => line.startsWith('| `"')).map((line) => line.split('|')[1]!).join()
  for (const name of [...Object.keys(config.jira[0]!), 'write']) expect([name, rows.includes(`"${name}"`)]).toEqual([name, true])
})

test('and the one that it shows for a space to publish to', () => {
  const guide = readFileSync(resolve(import.meta.dir, '../../../docs/specs/connect-relay.md'), 'utf8')
  const section = guide.slice(guide.indexOf('## Publish to a Confluence in your network'), guide.indexOf('## 5. '))
  const [shown] = [...section.matchAll(/^```\n(\{\n[\s\S]*?\n\})\n```$/gm)].map((m) => m[1]!)
  const config = parseConfig(shown!, '/etc/nexgile-relay')
  expect([config.sources.length, config.jira.length, config.publish.map((one) => one.space)]).toEqual([0, 0, ['SPECS']])
  const rows = section.split('\n').filter((line) => line.startsWith('| `"')).map((line) => line.split('|')[1]!).join()
  for (const name of Object.keys(config.publish[0]!)) expect([name, rows.includes(`"${name}"`)]).toEqual([name, true])
})
