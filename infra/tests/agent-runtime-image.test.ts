/**
 * SHP-1 (#1437): infra/Dockerfile.agent-runtime, the image of the agent Runtime with its Console, which a customer runs in their own cloud.
 * image-rules.test.ts and image-notices.test.ts hold the rules of every image; this file holds what is true of this one, and starts it
 * as the guide for administrators says: with no rights, a file system that is only read, and a database that lets nobody in without
 * encryption, with a certificate of the company's own authority.
 *
 *   docker build -f infra/Dockerfile.agent-runtime --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/agent-runtime:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-runtime bun test ./infra/tests/
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AREA_FEATURES } from '../../apps/agent-runtime/src/features.ts'
import { parseDockerfile } from '../dockerfile-rules.ts'
import { NOTICE_DIR } from '../image-notices.ts'
import { ROOT } from '../image-rules.ts'

const FILE = 'infra/Dockerfile.agent-runtime'
const text = readFileSync(join(ROOT, FILE), 'utf8')
const steps = parseDockerfile(text)
// as backup-image.test.ts: a job of cloud-ci.yml builds one image and names it
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-runtime')
const IMAGE = process.env.NEXGILE_IMAGE_AGENT_RUNTIME || 'nexgile/agent-runtime:dev'

describe(FILE, () => {
  test('the same Bun as the other images', () => {
    const bun = (file: string) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/g)].map((m) => m[0])
    expect(new Set([...bun(FILE), ...bun('infra/Dockerfile.api')]).size).toBe(1)
  })

  test('what is made before the last stage is made on the machine that builds, for each processor alike', () => {
    const from = steps.filter((s) => s.keyword === 'FROM').map((s) => s.args)
    expect(from[0]).toStartWith('--platform=$BUILDPLATFORM ')
    // the model of the search by meaning is two files that a new package does not change: its stage starts from the image itself (#1994)
    expect(from[1]).toBe(from[0].replace(/ AS deps$/, ' AS search-model'))
    expect(from.slice(2, -1)).toEqual(['deps AS packages', 'deps AS console', 'deps AS notices'])
    // a package with a program of one processor inside would run on that one only
    expect(text).toContain('--omit=optional')
    expect(text.match(/--ignore-scripts/g)).toHaveLength(4)
    // the library of DuckDB is such a package, so both are fetched and each image takes its own (#2457)
    expect(text.match(/^ +bun install(?!.*--omit=optional).*$/gm)!.map((line) => line.trim())).toEqual([expect.stringContaining(`--filter '@nexgile/data-across' --os=linux --cpu=`), expect.stringContaining(`--filter '@nexgile/agent-console'`)])
  })
})

describe.skipIf(!ENABLED)(`the built image (NEXGILE_IMAGE_TESTS=1, ${IMAGE})`, () => {
  const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 32 << 20 })
  const name = `agent-runtime-test-${process.pid}`
  // named, so that Docker has nothing to say when an image for ARM runs in an emulator
  const platform = ['--platform', ENABLED ? docker('image', 'inspect', IMAGE, '--format', '{{.Os}}/{{.Architecture}}').stdout.trim() : '']
  const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-image-'))
  const settings = join(folder, 'settings')
  const POSTGRES = /image: (pgvector\/pgvector:\S+-pg16\S*@sha256:[0-9a-f]{64})/.exec(readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8'))![1]!
  const word = () => crypto.randomUUID().replaceAll('-', '')
  const passwords = { owner: word(), program: word(), other: word() }
  const url = (login: keyof typeof passwords, more = '?sslmode=verify-full', host = 'database') => `postgres://agents_${login}:${passwords[login]}@${host}:5432/nexgile_agents${more}`
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')

  const SETTINGS = `address: http://127.0.0.1:4150
database:
  url: { env: DATABASE_URL }
objects: { folder: /var/lib/nexgile-agents }
encryptionKeys: [{ id: key-1, key: { env: ENCRYPTION_KEY } }]
signIn: { issuer: https://sign-in.example.test, clientId: agents }
areas:
  finance: { name: Finance, timeZone: Europe/Berlin, roles: { administrator: { people: [owner@acme.test] } } }
`
  /** The options of `docker run` that the guide names: no rights, nothing to write but the folder of the objects and a temporary one. */
  const closed = [...platform, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--network', name, '-v', `${settings}:/etc/nexgile-agents:ro`]
  // a named volume takes its owner from the folder in the image
  const itsFolder = ['-v', `${name}:/var/lib/nexgile-agents`]
  // it lies beside the settings
  const withAuthority = ['-e', 'NODE_EXTRA_CA_CERTS=/etc/nexgile-agents/ca.pem']
  const program = (options: string[], ...args: string[]) => {
    const run = docker('run', '--rm', ...closed, '-e', `ENCRYPTION_KEY=${key}`, ...options, IMAGE, ...args)
    for (const secret of [...Object.values(passwords), key]) expect(run.stdout + run.stderr).not.toContain(secret)
    return run
  }
  const migrate = (login: keyof typeof passwords, more?: string, options = withAuthority, host?: string) =>
    program([...options, '-e', `DATABASE_URL=${url('program', more, host)}`, '-e', `NEXGILE_AGENTS_DATABASE_OWNER_URL=${url(login, more, host)}`], 'migrate')

  beforeAll(async () => {
    const openssl = (...args: string[]) => {
      const made = spawnSync('openssl', args, { cwd: folder, encoding: 'utf8' })
      if (made.status !== 0) throw new Error(`openssl ${args[0]}: ${made.stderr}`)
    }
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Acme test authority', '-keyout', 'ca.key', '-out', 'ca.pem', '-addext', 'keyUsage=critical,keyCertSign')
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=database', '-keyout', 'server.key', '-out', 'server.csr')
    writeFileSync(join(folder, 'names'), 'subjectAltName=DNS:database\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n')
    openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'names', '-out', 'server.pem')
    // the two logins of docs/agents/database.md, and one that may do nothing; nobody comes in over the network without encryption
    const start = join(folder, 'start')
    mkdirSync(start)
    const logins = Object.entries(passwords).map(([login, password]) => `create role agents_${login} login password '${password}';`)
    writeFileSync(join(start, '1.sql'), ['create role nexgile_agents nologin;', ...logins, 'grant nexgile_agents to agents_program;', 'grant nexgile_agents to agents_owner with admin option;', 'create database nexgile_agents owner agents_owner;'].join('\n'))
    writeFileSync(join(start, '2.sh'), `printf 'local all all trust\\nhostssl all all all scram-sha-256\\n' > "$PGDATA/pg_hba.conf"\n`)
    mkdirSync(settings)
    writeFileSync(join(settings, 'runtime.yaml'), SETTINGS)
    copyFileSync(join(folder, 'ca.pem'), join(settings, 'ca.pem'))
    for (const path of [folder, start, settings]) chmodSync(path, 0o755)
    for (const file of ['server.key', 'server.pem', 'settings/ca.pem']) chmodSync(join(folder, file), 0o644)

    expect(docker('network', 'create', name).stderr).toBe('')
    const command = 'install -o postgres -m 600 /made/server.key /tmp/server.key && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/made/server.pem -c ssl_key_file=/tmp/server.key'
    const database = docker('run', '-d', '--name', `${name}-database`, '--network', name, '--network-alias', 'database', '--network-alias', 'elsewhere', '-e', `POSTGRES_PASSWORD=${word()}`, '-v', `${folder}:/made:ro`, '-v', `${start}:/docker-entrypoint-initdb.d:ro`, '--entrypoint', 'sh', POSTGRES, '-c', command)
    if (database.status !== 0) throw new Error(database.stderr)
    const end = Date.now() + 60_000
    // over the network: the server that runs the scripts of the first start listens on its socket only
    while (docker('exec', `${name}-database`, 'pg_isready', '-h', 'database').status !== 0) {
      if (Date.now() > end) throw new Error(`PostgreSQL did not start: ${docker('logs', `${name}-database`).stderr.slice(-2000)}`)
      await Bun.sleep(300)
    }
  }, 240_000)

  afterAll(() => {
    docker('rm', '-f', '-v', name, `${name}-database`)
    docker('volume', 'rm', '-f', name)
    docker('network', 'rm', name)
    rmSync(folder, { recursive: true, force: true })
  })

  test('its user, its port, and no secret in its environment', () => {
    const [image] = JSON.parse(docker('image', 'inspect', IMAGE).stdout) as Array<{ Config: { User: string; ExposedPorts: Record<string, unknown>; Env: string[]; Entrypoint: string[]; Cmd: string[] } }>
    const { User, ExposedPorts, Env, Entrypoint, Cmd } = image!.Config
    expect({ User, ports: Object.keys(ExposedPorts), Entrypoint, Cmd }).toEqual({ User: '10001:10001', ports: ['4150/tcp'], Entrypoint: ['nexgile-agent-runtime'], Cmd: ['run'] })
    expect(Env.filter((e) => /TOKEN|KEY|SECRET|PASSWORD|PROXY/i.test(e))).toEqual([])
  }, 60_000)

  test('says the version of its label, and names the packages of the program and of the Console', () => {
    const label = docker('image', 'inspect', IMAGE, '--format', '{{index .Config.Labels "org.opencontainers.image.version"}}').stdout.trim()
    expect(docker('run', '--rm', ...platform, IMAGE, 'version').stdout.trim()).toBe(label)
    const packages = docker('run', '--rm', ...platform, '--entrypoint', 'grep', IMAGE, '^Package: ', `${NOTICE_DIR}/THIRD_PARTY_LICENSES.txt`).stdout
    for (const one of ['pg', 'zod', '@dbos-inc/dbos-sdk', 'react', 'react-dom']) expect(packages).toMatch(new RegExp(`^Package: ${one}$`, 'm'))
  }, 60_000)

  const HERE = join(ROOT, 'infra/agent-runtime')
  test('#2098: every npm package that the program names loads, also those for one vendor of models or one kind of database', () => {
    const run = docker('run', '--rm', ...platform, '--network', 'none', '--entrypoint', 'bun', '-v', `${join(HERE, 'load-packages.ts')}:/load/load-packages.ts:ro`, IMAGE, '--no-env-file', '--config=/app/program.toml', '/load/load-packages.ts')
    expect([run.status, run.stderr]).toEqual([0, ''])
    const { loaded, failed } = JSON.parse(run.stdout) as { loaded: string[]; failed: unknown[] }
    expect(failed).toEqual([])
    expect(loaded).toEqual(expect.arrayContaining(['@hyzyla/pdfium', '@cedar-policy/cedar-wasm/nodejs', 'heic-decode', 'mammoth', 'playwright-core', 'tedious', '@earendil-works/pi-ai/api/openai-completions', '@earendil-works/pi-ai/api/bedrock-converse-stream']))
  }, 120_000)

  test('APP-4: the program that drives a browser in an account outside is there and starts, without a browser, and leaves nothing behind', () => {
    // nobody gives it a task: it ends, after everything that it needs was loaded
    const run = docker('run', '--rm', ...platform, '--read-only', '--tmpfs', '/tmp', '--network', 'none', '-w', '/app/infra/agent-runtime/browser', '--entrypoint', 'sh', IMAGE, '-c',
      'NEXGILE_BROWSER_LINE=ws://127.0.0.1:1/ NEXGILE_BROWSER_FOLDER=/tmp/one bun computer.ts < /dev/null; echo "ended $?"; ls /tmp')
    expect([run.status, run.stdout.trim(), run.stderr]).toEqual([0, 'ended 0', ''])
  }, 60_000)

  test('#2098: it reads PDFs, photos, scans, letters and mails with the packages that are left: the tests of the readers, run in the image', () => {
    const folders = ['packages/file-readers/src/__tests__', 'packages/text-recognition/src/__tests__', 'packages/agent-runtime/src/recognition/__tests__']
    const files = ['0/convert-docx', '0/convert-html', '0/convert-message', '0/office-pdf', '1/picture', '2/page-reader'].map((one) => `./${folders[Number(one[0])]}${one.slice(1)}.test.ts`)
    const run = docker('run', '--rm', ...platform, '--network', 'none', '--entrypoint', 'bun', '-w', '/app', ...folders.flatMap((one) => ['-v', `${join(ROOT, one)}:/app/${one}:ro`]), IMAGE, '--config=/app/program.toml', 'test', '--timeout', '60000', ...files)
    expect([run.status, run.stderr.split('\n').filter((line) => /^\(fail\)|^error/.test(line))]).toEqual([0, []])
    expect(run.stderr).toContain(`across ${files.length} files`)
  }, 300_000)

  test('#2457: it puts the parts of several sources together, and the walls of that stand in a container without rights, a network or a place to write: its own tests, run in the image', () => {
    const folder = 'packages/data-across/src/join/__tests__'
    const files = ['closed', 'walls'].map((one) => `./${folder}/${one}.test.ts`)
    const run = docker('run', '--rm', ...platform, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--network', 'none', '--entrypoint', 'bun', '-w', '/app', '-v', `${join(ROOT, folder)}:/app/${folder}:ro`, IMAGE, '--config=/app/program.toml', 'test', '--timeout', '60000', ...files)
    expect([run.status, run.stderr.split('\n').filter((line) => /^\(fail\)|^error/.test(line))]).toEqual([0, []])
    expect(run.stderr).toContain(`across ${files.length} files`)
  }, 300_000)

  test('takes over neither code nor settings from the folder that it is started in', () => {
    const other = join(folder, 'other')
    mkdirSync(other)
    writeFileSync(join(other, 'bunfig.toml'), 'preload = ["./other.ts"]\n')
    writeFileSync(join(other, 'other.ts'), "console.log('the other code ran')\n")
    writeFileSync(join(other, '.env'), 'NEXGILE_AGENTS_SETTINGS=/etc/other.yaml\n')
    chmodSync(other, 0o755)
    const run = docker('run', '--rm', ...platform, '-v', `${other}:/shared:ro`, '-w', '/shared', IMAGE, 'check')
    expect([run.status, run.stdout, run.stderr.trim()]).toEqual([2, '', expect.stringContaining('/etc/nexgile-agents/runtime.yaml: cannot be read (ENOENT)')])
    expect(run.stderr).not.toContain('other')
  }, 60_000)

  test('settings with mistakes: ends with 2 and says each of them with its line, which a pod then shows as its reason', () => {
    const wrong = join(settings, 'wrong.yaml')
    writeFileSync(wrong, SETTINGS.replace('address: http://127.0.0.1:4150', 'address: tools.example.com').replace('Europe/Berlin', 'Europe/Berlln').replace('{ env: ENCRYPTION_KEY }', '{ env: NOT_THERE }'))
    chmodSync(wrong, 0o644)
    for (const command of ['run', 'check', 'migrate']) {
      const run = program(['-e', `DATABASE_URL=${url('program')}`], command, '--settings', '/etc/nexgile-agents/wrong.yaml')
      expect([command, run.status, run.stdout]).toEqual([command, 2, ''])
      expect(run.stderr).toContain('3 settings are wrong')
      for (const field of ['address (line 1)', 'encryptionKeys.0.key (line 5)', 'areas.finance.timeZone (line 8)']) expect(run.stderr).toContain(field)
    }
  }, 60_000)

  test('a database that forces encryption: says what is missing, and works with the certificate of the company', () => {
    for (const [run, says] of [
      [migrate('owner', ''), 'Add ?sslmode=verify-full'],
      [migrate('owner', '?sslmode=verify-full', []), 'NODE_EXTRA_CA_CERTS'],
      // one meaning for both of the drivers inside, or the first would do its half of the work
      [migrate('owner', '?sslmode=require', []), 'NODE_EXTRA_CA_CERTS'],
      [migrate('owner', '?sslmode=verify-full', withAuthority, 'elsewhere'), 'for a server with another name'],
    ] as const) expect([run.status, run.stdout, run.stderr]).toEqual([2, '', expect.stringContaining(says)])
    // and none of them did a half of the work
    const tables = docker('exec', `${name}-database`, 'psql', '-U', 'postgres', '-d', 'nexgile_agents', '-Atc', "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")
    expect(tables.stdout.trim()).toBe('0')
  }, 60_000)

  test('a login that may not make tables: says so, and what an administrator of the server does', () => {
    const run = migrate('other')
    expect([run.status, run.stdout, run.stderr.trim()]).toEqual([2, '', 'The login may not make tables in this database. Make it the owner, as an administrator of the server: alter database <database> owner to <login>.'])
  }, 60_000)

  test('without its tables it does not start and says who has to do what; the task `migrate` makes them, once', () => {
    const early = program([...itsFolder, ...withAuthority, '-e', `DATABASE_URL=${url('program')}`], 'run')
    expect(early.status).not.toBe(0)
    expect(early.stderr).toContain('Run the migrations with the login of its owner first')
    const first = migrate('owner')
    expect([first.status, first.stderr]).toEqual([0, ''])
    expect(first.stdout).toStartWith('Brought up to date: 0001')
    // the address can name the authority too
    expect(migrate('owner', '?sslmode=verify-full&sslrootcert=/etc/nexgile-agents/ca.pem', []).stdout.trim()).toBe('The tables are up to date.')
  }, 120_000)

  test('the tests of a draft have a temporary folder there, so what stops them is an area that is for real work', () => {
    const run = program(['-e', `DATABASE_URL=${url('program')}`], 'test', '--area', 'finance', '--package', 'none')
    expect([run.status, run.stderr]).toEqual([2, expect.stringContaining('is for real work. Tests of a draft run only in one that')])
  }, 60_000)

  test('runs with no rights on a file system that is only read: healthy, the Console in the browser, and ends at SIGTERM', async () => {
    const run = docker('run', '-d', '--name', name, ...closed, ...withAuthority, ...itsFolder, '-p', '127.0.0.1::4150', '-e', `DATABASE_URL=${url('program')}`, '-e', `ENCRYPTION_KEY=${key}`, IMAGE)
    expect([run.status, run.stderr]).toEqual([0, ''])
    const health = () => docker('inspect', name, '--format', '{{.State.Health.Status}}').stdout.trim()
    const end = Date.now() + 60_000
    while (health() === 'starting' && Date.now() < end) await Bun.sleep(500)
    expect([health(), docker('logs', name).stderr]).toEqual(['healthy', ''])

    const address = `http://${docker('port', name, '4150').stdout.trim().split('\n')[0]}`
    const ready = await fetch(`${address}/health/ready`)
    expect([ready.status, await ready.json()]).toEqual([200, expect.objectContaining({ ready: true })])
    const page = await fetch(`${address}/`, { headers: { accept: 'text/html' } })
    const html = await page.text()
    expect([page.status, page.headers.get('content-security-policy')]).toEqual([200, expect.stringContaining("default-src 'none'")])
    const script = /<script[^>]+src="([^"]+)"/.exec(html)![1]!
    const code = await fetch(new URL(script, `${address}/`))
    expect([code.status, code.headers.get('content-type')]).toEqual([200, expect.stringContaining('javascript')])
    expect((await fetch(`${address}/api/v1/me`)).status).toBe(401)

    // it wrote nothing outside its folder, it is nobody on the machine, and it holds no way to be more
    expect(docker('diff', name).stdout.trim()).toBe('')
    const status = docker('exec', name, 'cat', '/proc/1/status').stdout
    expect([/^Uid:\s+(\d+)/m.exec(status)![1], /^CapEff:\s+(\w+)/m.exec(status)![1], /^NoNewPrivs:\s+(\d)/m.exec(status)![1]]).toEqual(['10001', '0000000000000000', '1'])

    const lines = docker('logs', name).stdout.trim().split('\n').map((line) => JSON.parse(line) as { event?: string; msg?: string })
    expect(JSON.stringify(lines)).toContain('listening')
    const began = Date.now()
    expect(docker('stop', '-t', '40', name).status).toBe(0)
    expect(Date.now() - began).toBeLessThan(20_000)
    expect(docker('inspect', name, '--format', '{{.State.ExitCode}}').stdout.trim()).toBe('0')
    for (const secret of [...Object.values(passwords), key]) expect(docker('logs', name).stdout).not.toContain(secret)
  }, 150_000)

  test('at another port, the health check asks there', async () => {
    docker('rm', '-f', name)
    const run = docker('run', '-d', '--name', name, '--health-interval', '1s', ...closed, ...withAuthority, ...itsFolder, '-e', 'NEXGILE_AGENTS_LISTEN=0.0.0.0:4999', '-e', `DATABASE_URL=${url('program')}`, '-e', `ENCRYPTION_KEY=${key}`, IMAGE)
    expect([run.status, run.stderr]).toEqual([0, ''])
    const health = () => docker('inspect', name, '--format', '{{.State.Health.Status}}').stdout.trim()
    for (const end = Date.now() + 30_000; health() === 'starting' && Date.now() < end; ) await Bun.sleep(300)
    expect(health()).toBe('healthy')
  }, 60_000)

  // docs/agents/install.md promises it for a network without a way to the internet. Where there is one, it says that the Runtime tells nobody else that it runs
  test('with every part on, in a network without a way out, it is ready and asks for no name but those of its settings', async () => {
    const [inside, names] = [`${name}-inside`, `${name}-names`]
    const addressOf = (container: string) => docker('inspect', container, '--format', `{{(index .NetworkSettings.Networks "${inside}").IPAddress}}`).stdout.trim()
    // a name service that knows no name and writes down each one that it is asked for
    const SERVICE = `await Bun.udpSocket({ port: 53, socket: { data(socket, asked, port, address) {
      const words = []
      let at = 12
      for (; asked[at]; at += asked[at] + 1) words.push(asked.toString('latin1', at + 1, at + 1 + asked[at]))
      console.log(words.join('.'))
      socket.send(Buffer.concat([asked.subarray(0, 2), Buffer.from([0x81, 0x83, 0, 1, 0, 0, 0, 0, 0, 0]), asked.subarray(12, at + 5)]), port, address)
    } } })
    console.error('there')`
    docker('rm', '-f', name)
    try {
      expect(docker('network', 'create', '--internal', inside).stderr).toBe('')
      expect(docker('network', 'connect', inside, `${name}-database`).stderr).toBe('')
      expect(docker('run', '-d', '--name', names, ...platform, '--user', '0', '--network', inside, '--entrypoint', 'bun', IMAGE, '--no-env-file', '--config=/app/program.toml', '-e', SERVICE).stderr).toBe('')
      for (const end = Date.now() + 20_000; docker('logs', names).stderr !== 'there\n' && Date.now() < end; ) await Bun.sleep(200)
      const asked = () => docker('logs', names).stdout.split('\n').filter((one) => one !== '')
      writeFileSync(join(folder, 'resolv.conf'), `nameserver ${addressOf(names)}\n`)
      writeFileSync(join(settings, 'every-part.yaml'), SETTINGS.replace('{ name: Finance,', `{ name: Finance, features: [${AREA_FEATURES.join(', ')}],`))
      const run = docker(
        'run', '-d', '--name', name, '--health-interval', '1s', ...closed.map((one) => (one === name ? inside : one)), ...withAuthority, ...itsFolder, '-v', `${join(folder, 'resolv.conf')}:/etc/resolv.conf:ro`,
        '--add-host', `database:${addressOf(`${name}-database`)}`, '-e', `DATABASE_URL=${url('program')}`, '-e', `ENCRYPTION_KEY=${key}`, IMAGE, 'run', '--settings', '/etc/nexgile-agents/every-part.yaml',
      )
      expect([run.status, run.stderr]).toEqual([0, ''])
      const health = () => docker('inspect', name, '--format', '{{.State.Health.Status}}').stdout.trim()
      for (const end = Date.now() + 60_000; health() === 'starting' && Date.now() < end; ) await Bun.sleep(300)
      expect([health(), docker('logs', name).stderr]).toEqual(['healthy', ''])
      // what it does by itself every minute has had its turn
      await Bun.sleep(75_000)
      expect([health(), asked()]).toEqual(['healthy', []])
      // and the name service hears it when somebody wants to sign in: that service stands in the settings
      docker('exec', name, 'bun', '--no-env-file', '--config=/app/program.toml', '-e', `await fetch('http://127.0.0.1:4150/sign-in')`)
      expect([...new Set(asked())]).toEqual(['sign-in.example.test'])
    } finally {
      docker('rm', '-f', name, names)
      docker('network', 'disconnect', '-f', inside, `${name}-database`)
      docker('network', 'rm', inside)
    }
  }, 240_000)

  test('as OpenShift starts it: a user without a name, with a number that nobody knew, in the group 0 and in that of its files', async () => {
    const [user, files] = ['1000650000', '1000650000']
    const asThere = ['--user', `${user}:0`, '--group-add', files]
    docker('rm', '-f', name)
    try {
      // without a folder of its own it stands in the one of the image
      const [check, tables] = [['check'], ['migrate']].map((args) => program([...asThere, ...withAuthority, '-e', `DATABASE_URL=${url('program')}`, '-e', `NEXGILE_AGENTS_DATABASE_OWNER_URL=${url('owner')}`], ...args!))
      expect([check!.status, check!.stderr, tables!.status, tables!.stdout]).toEqual([0, '', 0, expect.stringContaining('up to date')])

      // the cluster gives a volume, with all that lies in it, to the group of its files (fsGroup)
      expect(docker('run', '--rm', ...platform, '--user', '0', '-v', `${name}:/files:nocopy`, '--entrypoint', 'sh', IMAGE, '-c', `chgrp -R ${files} /files && chmod -R g+rwX /files && find /files -type d -exec chmod g+s {} +`).stderr).toBe('')
      const run = docker('run', '-d', '--name', name, '--health-interval', '1s', ...closed, ...withAuthority, ...asThere, '-v', `${name}:/var/lib/nexgile-agents:nocopy`, '-p', '127.0.0.1::4150', '-e', `DATABASE_URL=${url('program')}`, '-e', `ENCRYPTION_KEY=${key}`, IMAGE)
      expect([run.status, run.stderr]).toEqual([0, ''])
      const health = () => docker('inspect', name, '--format', '{{.State.Health.Status}}').stdout.trim()
      for (const end = Date.now() + 60_000; health() === 'starting' && Date.now() < end; ) await Bun.sleep(300)
      expect([health(), docker('logs', name).stderr]).toEqual(['healthy', ''])
      const status = docker('exec', name, 'cat', '/proc/1/status').stdout
      expect([/^Uid:\s+(\d+)/m.exec(status)![1], /^Gid:\s+(\d+)/m.exec(status)![1]]).toEqual([user, '0'])
      // ready means that it has written into its folder and read it again
      const address = `http://${docker('port', name, '4150').stdout.trim().split('\n')[0]}`
      expect(await (await fetch(`${address}/health/ready`)).json()).toEqual(expect.objectContaining({ ready: true }))
      expect(docker('diff', name).stdout.trim()).toBe('')
    } finally {
      docker('rm', '-f', name)
    }
  }, 150_000)
})
