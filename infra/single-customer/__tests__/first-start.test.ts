/**
 * infra/single-customer/first-start.ts (CTL-10): the secrets of an installation in a cloud and the first set-up of its
 * database, with made-up `aws`, `az`, `kubectl` and `tofu` that refuse every word that this program has no reason to
 * say, and that keep what was said to them, so that a test can look for a secret on a command line.
 *
 * With NEXGILE_BOOTSTRAP_ROLES_DB_URL (the superuser URL of a disposable PostgreSQL 16 server) the made-up cluster
 * runs the job for real: the roles, the passwords out of the secret store and every migration.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect, createSecureContext, createServer } from 'node:tls'
import { SQL } from 'bun'
import { loadRunnerCa } from '../../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { serviceDeployment } from '../../deploy/__tests__/service-deployment.ts'
import { cli, type Cloud, makeCertificates, readMade, type Tools } from '../first-start.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const NAMES = ['DATABASE_MIGRATOR_URL', 'DATABASE_SYSTEM_URL', 'DATABASE_URL', 'INTERNAL_TLS_CERT', 'INTERNAL_TLS_KEY', 'PLATFORM_METRICS_TOKEN', 'PLATFORM_OIDC_CLIENT_SECRET', 'PLATFORM_OPERATOR_TOKEN', 'PLATFORM_SMTP_URL', 'PLATFORM_UNSUBSCRIBE_KEY', 'RUNNER_TLS_CA', 'RUNNER_TLS_CA_KEY']
const ONLY_A_PERSON = { PLATFORM_OIDC_CLIENT_SECRET: 'made-up-client-secret', PLATFORM_SMTP_URL: 'smtp://made-up-user:made%2Fup-pass@email-smtp.eu-central-1.amazonaws.com:587?requireTLS=true' }
const ACCOUNT = '111111111111'
const ADMIN_ARN = `arn:aws:secretsmanager:eu-central-1:${ACCOUNT}:secret:rds!db-1a2b`
const ADMIN_PASSWORD = "made-up/admin#pa'ss:word@1"
const IMAGE = `111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/platform-api@sha256:${'ab'.repeat(32)}`

const outputs = (cloud: Cloud, more: Record<string, unknown> = {}) => {
  const values: Record<string, unknown> = {
    env: 'custshop1',
    address: 'https://app.nexgile.shop.example',
    secrets_to_fill: Object.fromEntries(NAMES.map((name) => [name, `nexgile/custshop1/${name}`])),
    settings: { RUNNER_K8S_PLATFORM_URL: 'https://platform-api.nexgile-platform-api.svc.cluster.local:8081' },
    cluster: { id: 'nexgile-custshop1', api_endpoint: 'https://cluster.example', ca_certificate: 'eA==' },
    database: { endpoint: 'db.shop.example', port: 5432, identifier: 'nexgile-custshop1-postgres', admin_secret_ref: cloud === 'aws' ? ADMIN_ARN : 'https://nexgile-custshop1-a1b2c.vault.azure.net/secrets/postgres-admin' },
    mail: { host: 'email-smtp.eu-central-1.amazonaws.com', port: 587, domain: 'nexgile.shop.example' },
    ...more,
  }
  return JSON.stringify(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { sensitive: false, type: 'dynamic', value }])))
}

const no = (stderr: string, status = 1) => ({ status, stdout: '', stderr })
const yes = (stdout = '') => ({ status: 0, stdout, stderr: '' })

/** The tools of somebody who is signed in to the right account. `store` is the cloud's secret store, by the name of the secret. */
function madeUp(cloud: Cloud, more: { outputs?: string; account?: string; server?: string; refuses?: (command: string[]) => string | null; job?: (files: Record<string, string>, command: string[]) => { ok: boolean; log: string } } = {}) {
  const store = new Map<string, string>()
  const said: string[][] = []
  const files: Array<{ mode: number; path: string }> = []
  const cluster = { jobs: [] as Array<Record<string, any>>, secrets: new Map<string, Record<string, any>>(), deleted: [] as string[], ended: null as { ok: boolean; log: string } | null }
  const read = (path: string) => {
    files.push({ mode: statSync(path).mode & 0o777, path })
    return readFileSync(path, 'utf8')
  }
  const option = (command: string[], name: string) => command[command.indexOf(name) + 1]!
  const only = (command: string[], from: number, allowed: string[]) => {
    for (let i = from; i < command.length; i += 2) if (!allowed.includes(command[i]!)) throw new Error(`made-up ${command[0]}: unknown option ${command[i]}`)
  }

  const aws = (command: string[]) => {
    expect(command.slice(1, 3)).toEqual(['--region', 'eu-central-1'])
    const [service, what] = command.slice(3)
    if (service === 'sts' && what === 'get-caller-identity') return yes(`${more.account ?? ACCOUNT}\n`)
    only(command, 5, ['--secret-id', '--query', '--output', '--secret-string'])
    const id = option(command, '--secret-id')
    if (what === 'get-secret-value' && id === ADMIN_ARN) return yes(`${JSON.stringify({ username: 'nexgile_admin', password: ADMIN_PASSWORD })}\n`)
    const name = id.replace('nexgile/custshop1/', '')
    if (!NAMES.includes(name)) return no("An error occurred (ResourceNotFoundException): Secrets Manager can't find the specified secret.", 254)
    if (what === 'describe-secret') return yes(store.has(name) ? '{\n    "v1": [\n        "AWSCURRENT"\n    ]\n}\n' : 'null\n')
    if (what === 'get-secret-value') return store.has(name) ? yes(`${store.get(name)}\n`) : no("An error occurred (ResourceNotFoundException): Secrets Manager can't find the specified secret value for staging label: AWSCURRENT", 254)
    if (what === 'put-secret-value') {
      store.set(name, read(option(command, '--secret-string').replace(/^file:\/\//, '')))
      return yes('v1\n')
    }
    throw new Error(`made-up aws: ${command.join(' ')}`)
  }
  const az = (command: string[]) => {
    expect(command.slice(1, 3)).toEqual(['keyvault', 'secret'])
    only(command.filter((word) => word !== '--only-show-errors'), 4, ['--vault-name', '--name', '--query', '--output', '--file', '--encoding'])
    expect(option(command, '--vault-name')).toBe('nexgile-custshop1-a1b2c')
    if (more.account) return no('(Forbidden) Client address is not authorized and caller is not a trusted service.')
    const id = option(command, '--name')
    if (id === 'postgres-admin') return yes(option(command, '--query') === 'id' ? 'https://vault/secrets/postgres-admin/1\n' : `${ADMIN_PASSWORD}\n`)
    const name = NAMES.find((one) => one.toLowerCase().replaceAll('_', '-') === id)
    if (!name) return no(`(SecretNotFound) A secret with (name/id) ${id} was not found in this key vault.`, 3)
    const value = store.get(name) ?? 'unset'
    if (command[3] === 'show') return yes(option(command, '--query') === "value == 'unset'" ? `${value === 'unset'}\n` : `${value}\n`)
    if (command[3] === 'set') {
      store.set(name, read(option(command, '--file')))
      return yes('https://vault/secrets/x/2\n')
    }
    throw new Error(`made-up az: ${command.join(' ')}`)
  }
  const kubectl = (command: string[], input?: string) => {
    const words = command.slice(1).join(' ')
    if (words.startsWith('config view --minify')) return yes(more.server ?? 'https://cluster.example')
    expect(words.startsWith('create') || option(command, '--namespace') === 'nexgile-platform-api').toBe(true)
    if (words.startsWith('get deployment platform-api')) return yes(JSON.stringify(serviceDeployment()))
    if (command[1] === 'create') {
      const thing = JSON.parse(input!) as Record<string, any>
      if (thing.kind === 'Job') {
        cluster.jobs.push(thing)
        return yes(JSON.stringify({ ...thing, metadata: { ...thing.metadata, uid: 'uid-1' } }))
      }
      cluster.secrets.set(thing.metadata.name, thing)
      return yes(`secret/${thing.metadata.name}`)
    }
    if (words.startsWith('get job')) {
      // the pod starts once its secret is there
      const job = cluster.jobs.at(-1)!
      const given = cluster.secrets.get(job.metadata.name)
      if (!given) return yes('{}')
      cluster.ended ??= (more.job ?? (() => ({ ok: true, log: 'done\n' })))(Object.fromEntries(Object.entries(given.data as Record<string, string>).map(([file, data]) => [file, Buffer.from(data, 'base64').toString()])), job.spec.template.spec.containers[0].command)
      return yes(JSON.stringify({ status: { conditions: [cluster.ended.ok ? { type: 'Complete', status: 'True' } : { type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded' }] } }))
    }
    if (command[1] === 'logs') return yes(cluster.ended!.log)
    if (command[1] === 'delete') {
      cluster.deleted.push(`${command[2]}/${command[3]}`)
      cluster.secrets.delete(command[3]!)
      return yes()
    }
    throw new Error(`made-up kubectl: ${words}`)
  }
  const tools: Tools = {
    run(command, input) {
      said.push(command)
      const refused = more.refuses?.(command)
      if (refused) return no(refused)
      if (command[0] === 'tofu') return command[1] === `-chdir=${join(ROOT, 'infra', 'tofu', 'envs', `customer-${cloud}`)}` && command.slice(2).join(' ') === 'output -json' ? yes(more.outputs ?? outputs(cloud)) : no('wrong folder')
      if (command[0] === 'aws' && cloud === 'aws') return aws(command)
      if (command[0] === 'az' && cloud === 'azure') return az(command)
      if (command[0] === 'kubectl') return kubectl(command, input)
      throw new Error(`no tool ${command[0]} for ${cloud}`)
    },
    sleep: async () => {},
  }
  const lines: string[] = []
  const run = (...argv: string[]) => cli([argv[0]!, '--cloud', cloud, ...argv.slice(1)], { out: (text) => lines.push(text), err: (line) => lines.push(line) }, tools)
  return { store, said, files, cluster, lines, run }
}

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'own-secrets-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
/** No value of the store in a line, on a command line or left in a file. */
function nothingTold({ store, said, lines, files }: ReturnType<typeof madeUp>) {
  const told = [...said.map((command) => command.join(' ')), ...lines].join('\n')
  for (const value of [...store.values(), ADMIN_PASSWORD]) expect(told).not.toContain(value)
  for (const { mode, path } of files) {
    // Windows keeps no such rights
    if (process.platform !== 'win32') expect(mode).toBe(0o600)
    expect(existsSync(path)).toBe(false)
  }
}

for (const cloud of ['aws', 'azure'] as const) {
  describe(`secrets, ${cloud}`, () => {
    test('makes what can be made, takes the rest from files, and tells no value', async () => {
      const it = madeUp(cloud)
      // first without the two that only a person has
      expect(await it.run('secrets')).toBe(1)
      expect([...it.store.keys()].sort()).toEqual(NAMES.filter((name) => !(name in ONLY_A_PERSON)))
      const list = it.lines.slice(it.lines.findIndex((line) => line.includes('still missing'))).join('\n')
      expect(list).toContain("PLATFORM_OIDC_CLIENT_SECRET: the client secret that the company's own sign-in gave")
      expect(list).toContain('PLATFORM_SMTP_URL: smtp://<user>:<password>@email-smtp.eu-central-1.amazonaws.com:587?requireTLS=true')
      const before = new Map(it.store)

      const from = folder({ ...ONLY_A_PERSON, 'notes.txt': 'is no secret' })
      it.lines.length = 0
      expect(await it.run('secrets', '--from', from)).toBe(0)
      expect(Object.fromEntries(it.store)).toEqual({ ...Object.fromEntries(before), ...ONLY_A_PERSON })
      expect(it.lines.at(-1)).toBe(`all 12 secrets of custshop1 have a value. Delete ${from} now.`)
      // and once more: nothing changes
      const all = new Map(it.store)
      expect(await it.run('secrets')).toBe(0)
      expect(it.store).toEqual(all)
      nothingTold(it)
      rmSync(from, { recursive: true })
    })

    test('the values are what platform-api and the workspaces need', async () => {
      const it = madeUp(cloud)
      await it.run('secrets')
      const get = (name: string) => it.store.get(name)!
      for (const [name, user] of [['DATABASE_URL', 'nexgile_app'], ['DATABASE_SYSTEM_URL', 'nexgile_system'], ['DATABASE_MIGRATOR_URL', 'nexgile_migrator']] as const) {
        expect(get(name)).toMatch(new RegExp(`^postgres://${user}:[0-9a-f]{48}@db\\.shop\\.example:5432/nexgile\\?sslmode=verify-full$`))
      }
      expect(new Set(['DATABASE_URL', 'DATABASE_SYSTEM_URL', 'DATABASE_MIGRATOR_URL'].map((name) => new URL(get(name)).password)).size).toBe(3)
      expect(Buffer.from(get('PLATFORM_UNSUBSCRIBE_KEY'), 'base64')).toHaveLength(32)
      for (const name of ['PLATFORM_METRICS_TOKEN', 'PLATFORM_OPERATOR_TOKEN']) expect(get(name)).toMatch(/^[0-9a-f]{64}$/)
      expect(get('PLATFORM_METRICS_TOKEN')).not.toBe(get('PLATFORM_OPERATOR_TOKEN'))
      expect(get('INTERNAL_TLS_CERT')).toEndWith(get('RUNNER_TLS_CA'))
      expect(loadRunnerCa(get('RUNNER_TLS_CA'), get('RUNNER_TLS_CA_KEY')).certificate.notAfter.getTime()).toBeGreaterThan(Date.now() + 9 * 365 * 86_400_000)
    })

    test('a run that stops half way goes on where it was, and the four certificates always belong together', async () => {
      let left = 5
      const it = madeUp(cloud, { refuses: (command) => ((command.includes('put-secret-value') || command[3] === 'set') && --left < 0 ? 'the connection was lost' : null) })
      expect(await it.run('secrets')).toBe(1)
      expect(it.lines.at(-1)).toContain('cannot fill the secret')
      expect(it.store.size).toBe(5)
      const half = new Map(it.store)
      left = 100
      await it.run('secrets')
      expect(it.store.size).toBe(10)
      for (const [name, value] of half) if (!/TLS/.test(name)) expect(it.store.get(name)).toBe(value)
      expect(it.store.get('INTERNAL_TLS_CERT')).toEndWith(it.store.get('RUNNER_TLS_CA')!)
      loadRunnerCa(it.store.get('RUNNER_TLS_CA')!, it.store.get('RUNNER_TLS_CA_KEY')!)
      nothingTold(it)
    })

    test('workspaces that come later get an authority, and the listener a certificate of it', async () => {
      const without = NAMES.filter((name) => !name.startsWith('RUNNER_TLS'))
      const it = madeUp(cloud, { outputs: outputs(cloud, { secrets_to_fill: Object.fromEntries(without.map((name) => [name, name])), settings: {} }) })
      await it.run('secrets')
      expect([...it.store.keys()].filter((name) => /TLS/.test(name))).toEqual(['INTERNAL_TLS_CERT', 'INTERNAL_TLS_KEY'])
      const later = madeUp(cloud)
      for (const [name, value] of it.store) later.store.set(name, value)
      await later.run('secrets')
      expect(later.store.get('INTERNAL_TLS_CERT')).not.toBe(it.store.get('INTERNAL_TLS_CERT'))
      expect(later.store.get('INTERNAL_TLS_CERT')).toEndWith(later.store.get('RUNNER_TLS_CA')!)
      expect(later.store.get('DATABASE_URL')).toBe(it.store.get('DATABASE_URL'))
    })

    test('a wrong file or name fills nothing and says which', async () => {
      const wrong: Array<[Record<string, string>, string]> = [
        [{ PLATFORM_SMPT_URL: 'x' }, 'no secret of this installation has the name PLATFORM_SMPT_URL'],
        [{ PLATFORM_OIDC_CLIENT_SECRET: ' \n' }, 'the file PLATFORM_OIDC_CLIENT_SECRET is empty'],
        [{ PLATFORM_SMTP_URL: 'mail.shop.example' }, 'the file PLATFORM_SMTP_URL is not smtps://'],
        [{ PLATFORM_SMTP_URL: 'smtp://made-up-user:made-up-pass@mail.shop.example:587' }, 'has no ?requireTLS=true'],
      ]
      for (const [files, says] of wrong) {
        const it = madeUp(cloud)
        const from = folder(files)
        expect(await it.run('secrets', '--from', from)).toBe(1)
        expect(it.lines.join('\n')).toContain(says)
        expect(it.lines.join('\n')).not.toContain('made-up-pass')
        expect(it.store.size).toBe(0)
        rmSync(from, { recursive: true })
      }
      const it = madeUp(cloud)
      expect(await it.run('secrets', '--from', '/nowhere/at/all')).toBe(1)
      expect(it.lines.join('\n')).toContain('the folder /nowhere/at/all is not there')
    })

    test('somebody who is signed in elsewhere, or not let in, fills nothing', async () => {
      const it = madeUp(cloud, { account: '222222222222' })
      expect(await it.run('secrets')).toBe(1)
      expect(it.lines.join('\n')).toContain(cloud === 'aws' ? 'signed in to the account 222222222222, and the installation is in 111111111111' : 'administrator_addresses')
      expect(it.store.size).toBe(0)
    })
  })

  describe(`database, ${cloud}`, () => {
    const filled = async (more: Parameters<typeof madeUp>[1] = {}) => {
      const it = madeUp(cloud, more)
      const from = folder(ONLY_A_PERSON)
      expect(await it.run('secrets', '--from', from)).toBe(0)
      rmSync(from, { recursive: true })
      it.lines.length = 0
      return it
    }

    test('a job of the installed image gets the four addresses in files, and its secret is gone afterwards', async () => {
      let got: Record<string, string> = {}
      const it = await filled({ job: (files) => ((got = files), { ok: true, log: 'roles: there\n' }) })
      expect(await it.run('database')).toBe(0)
      expect(Object.keys(got).sort()).toEqual(['admin', 'app', 'migrator', 'system'])
      expect(got.app).toBe(it.store.get('DATABASE_URL')!)
      const admin = new URL(got.admin!)
      expect([admin.username, decodeURIComponent(admin.password), admin.host, admin.pathname, admin.search]).toEqual(['nexgile_admin', ADMIN_PASSWORD, 'db.shop.example:5432', '/postgres', '?sslmode=verify-full'])

      const [job] = it.cluster.jobs
      const pod = job!.spec.template.spec
      expect(pod.containers[0]).toMatchObject({ image: serviceDeployment().spec.template.spec.containers[0]!.image, command: ['bun', '../../packages/db/src/first-start.ts'] })
      expect(pod.containers[0].volumeMounts.at(-1)).toEqual({ name: 'first-start', mountPath: '/run/first-start', readOnly: true })
      expect(pod.containers[0].readinessProbe).toBeUndefined()
      // the machines of platform-api, which are the only ones that the database answers
      expect(pod.nodeSelector).toEqual({ 'nexgile.com/host-pool': 'platform-api' })
      expect(job!.spec).toMatchObject({ backoffLimit: 0, activeDeadlineSeconds: 3600 })
      expect(JSON.stringify(job)).not.toContain('postgres://')
      expect(it.cluster.secrets.size).toBe(0)
      expect(it.cluster.deleted).toEqual([`secret/${job!.metadata.name}`])
      expect(it.lines).toContain('roles: there\n')
      nothingTold(it)
    })

    test('the secret belongs to the job, so that it goes with the job when this program is stopped', async () => {
      let owner: unknown
      const it = await filled({
        job: () => {
          owner = [...it.cluster.secrets.values()][0]!.metadata.ownerReferences
          return { ok: true, log: '' }
        },
      })
      await it.run('database')
      expect(owner).toEqual([{ apiVersion: 'batch/v1', kind: 'Job', name: it.cluster.jobs[0]!.metadata.name, uid: 'uid-1' }])
    })

    test('a new version: its own image, and the address of the migrator alone', async () => {
      let got: Record<string, string> = {}
      const it = await filled({ job: (files) => ((got = files), { ok: true, log: '' }) })
      expect(await it.run('database', '--migrate-only', '--image', IMAGE)).toBe(0)
      expect(got).toEqual({ migrator: it.store.get('DATABASE_MIGRATOR_URL')! })
      expect(it.cluster.jobs[0]!.spec.template.spec.containers[0]).toMatchObject({ image: IMAGE, command: ['bun', '../../packages/db/src/first-start.ts', '--migrate-only'] })
      // nobody asked for the administrator's password
      expect(it.said.filter((command) => command.includes(ADMIN_ARN) || (command.includes('postgres-admin') && !command.includes('id')))).toEqual([])
    })

    test('a job that fails ends with 1, shows what it said, and leaves no secret', async () => {
      const it = await filled({ job: () => ({ ok: false, log: 'error: nexgile_app cannot sign in\n' }) })
      expect(await it.run('database')).toBe(1)
      expect(it.lines).toContain('error: nexgile_app cannot sign in\n')
      expect(it.cluster.secrets.size).toBe(0)
    })

    test('it starts nothing with an empty secret, in another cluster, or without the secret', async () => {
      const early = madeUp(cloud)
      await early.run('secrets')
      expect(await early.run('database')).toBe(1)
      expect(early.lines.at(-1)).toContain('have no value yet: PLATFORM_OIDC_CLIENT_SECRET, PLATFORM_SMTP_URL')
      const other = await filled({ server: 'https://another.example' })
      expect(await other.run('database')).toBe(1)
      expect(other.lines.at(-1)).toContain("kubectl points at https://another.example, and the installation's cluster is https://cluster.example")
      expect([...early.cluster.jobs, ...other.cluster.jobs]).toEqual([])
      const it = await filled({ refuses: (command) => (command[0] === 'kubectl' && command[1] === 'create' && it.cluster.jobs.length === 1 ? 'the quota is used up' : null) })
      expect(await it.run('database')).toBe(1)
      expect(it.lines.at(-1)).toContain('the quota is used up')
      expect(it.cluster.deleted[0]).toBe(`job/${it.cluster.jobs[0]!.metadata.name}`)
      nothingTold(it)
    })
  })
}

describe('the certificates', () => {
  test('a workspace that trusts the authority alone reaches platform-api by its name inside, and no other name', async () => {
    const made = makeCertificates(readMade(outputs('aws')))
    const leaf = new X509Certificate(made.INTERNAL_TLS_CERT!)
    expect(leaf.checkHost('platform-api.nexgile-platform-api.svc.cluster.local')).toBeDefined()
    expect(leaf.ca).toBe(false)
    const server = createServer({ cert: made.INTERNAL_TLS_CERT, key: made.INTERNAL_TLS_KEY }, (socket) => socket.end('hello'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as { port: number }
    const reach = (servername: string, ca: string) =>
      new Promise<string>((done) => {
        const socket = connect({ host: '127.0.0.1', port, servername, secureContext: createSecureContext({ ca }) }, () => socket.once('data', (data) => (socket.destroy(), done(String(data)))))
        socket.on('error', (error) => done(`refused: ${(error as NodeJS.ErrnoException).code}`))
      })
    try {
      expect(await reach('platform-api.nexgile-platform-api.svc.cluster.local', made.RUNNER_TLS_CA!)).toBe('hello')
      expect(await reach('elsewhere.example', made.RUNNER_TLS_CA!)).toStartWith('refused')
      expect(await reach('platform-api.nexgile-platform-api.svc.cluster.local', makeCertificates(readMade(outputs('aws'))).RUNNER_TLS_CA!)).toStartWith('refused')
    } finally {
      server.close()
    }
  })
})

describe('the command line', () => {
  test('wrong usage ends with 2 and the usage, before anything is asked', async () => {
    const wrong = [[], ['all'], ['secrets'], ['secrets', '--cloud', 'gcp'], ['secrets', '--cloud', 'aws', '--image', IMAGE], ['secrets', '--cloud', 'aws', '--from'], ['database', '--cloud', 'aws', '--from', 'x'], ['database', '--cloud', 'aws', '--migrate-only'], ['database', '--cloud', 'aws', '--image', IMAGE], ['database', '--cloud', 'aws', '--migrate-only', '--image', 'platform-api:latest']]
    for (const argv of wrong) {
      const lines: string[] = []
      const code = await cli(argv, { out: () => {}, err: (line) => lines.push(line) }, { run: () => { throw new Error('asked') }, sleep: async () => {} })
      expect([argv.join(' '), code]).toEqual([argv.join(' '), 2])
      expect(lines.at(-1)).toContain('usage:')
    }
  })

  test('an installation that is half built says what is missing', async () => {
    const all = JSON.parse(outputs('aws')) as Record<string, unknown>
    delete all.cluster
    const it = madeUp('aws', { outputs: JSON.stringify(all) })
    expect(await it.run('database')).toBe(1)
    expect(it.lines.at(-1)).toBe('error: OpenTofu has no output "cluster" yet: run tofu apply to its end first (docs/cloud/single-customer.md)')
    const mixed = madeUp('azure', { outputs: outputs('aws') })
    expect(await mixed.run('secrets')).toBe(1)
    expect(mixed.lines.at(-1)).toContain('is --cloud right?')
  })
})

/** What OpenTofu gives each of these outputs stands in both environments under the same name. */
test('every output that this program reads is an output of both environments', () => {
  for (const cloud of ['aws', 'azure']) {
    const text = readFileSync(join(ROOT, 'infra', 'tofu', 'envs', `customer-${cloud}`, 'outputs.tf'), 'utf8')
    for (const name of ['env', 'address', 'secrets_to_fill', 'settings', 'cluster', 'database', 'mail']) expect(text).toContain(`output "${name}" {`)
  }
  expect(readdirSync(join(ROOT, 'infra', 'db'))).toContain('bootstrap-roles.sql')
})

const ADMIN = process.env.NEXGILE_BOOTSTRAP_ROLES_DB_URL
if (!ADMIN) console.log('[first-start] skipping the run with a real database: NEXGILE_BOOTSTRAP_ROLES_DB_URL is not set (the superuser URL of a disposable PostgreSQL 16 server)')

test.skipIf(!ADMIN)('from nothing to a migrated database whose roles sign in with what is in the secret store, and again', async () => {
  const server = new URL(ADMIN!)
  const local = (url: string) => {
    const there = new URL(url)
    there.searchParams.delete('sslmode')
    there.host = server.host
    if (there.username === 'nexgile_admin') Object.assign(there, { username: server.username, password: server.password })
    return there.toString()
  }
  const drop = async () => {
    const sql = new SQL(ADMIN!, { max: 1 })
    await sql.unsafe('drop database if exists nexgile with (force)')
    await sql.close()
  }
  await drop()
  const it = madeUp('aws', {
    // what the cluster does: the files of the secret in the folder of the job, and its command in the folder of the image
    job(files, command) {
      const dir = folder(Object.fromEntries(Object.entries(files).map(([name, url]) => [name, local(url)])))
      const ran = spawnSync(command[0]!, command.slice(1), { cwd: join(ROOT, 'apps', 'platform-api'), encoding: 'utf8', env: { ...process.env, FIRST_START_DIR: dir, NEXGILE_ENV: 'production' } })
      rmSync(dir, { recursive: true })
      return { ok: ran.status === 0, log: ran.stdout + ran.stderr }
    },
  })
  const from = folder(ONLY_A_PERSON)
  expect(await it.run('secrets', '--from', from)).toBe(0)
  rmSync(from, { recursive: true })
  try {
    expect(await it.run('database')).toBe(0)
    for (const [name, user] of [['DATABASE_URL', 'nexgile_app'], ['DATABASE_SYSTEM_URL', 'nexgile_system'], ['DATABASE_MIGRATOR_URL', 'nexgile_migrator']] as const) {
      const sql = new SQL(local(it.store.get(name)!), { max: 1 })
      const [row] = (await sql.unsafe("select current_user::text as who, to_regclass('public.organizations') is not null as done")) as Array<{ who: string; done: boolean }>
      expect(row).toEqual({ who: user, done: true })
      await sql.close()
    }
    expect(it.lines.join('\n')).toMatch(/^migrations: \d{3,} applied, the last is \d{4}_\w+\.sql$/m)
    it.cluster.ended = null
    it.lines.length = 0
    expect(await it.run('database')).toBe(0)
    expect(it.lines.join('\n')).toContain('migrations: nothing to apply')
    nothingTold(it)
  } finally {
    await drop()
  }
}, 120_000)
