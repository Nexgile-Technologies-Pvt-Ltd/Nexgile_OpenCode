#!/usr/bin/env bun
/**
 * The two steps of an installation in a cloud that OpenTofu leaves to a person (CTL-10, docs/cloud/single-customer.md):
 * the values of its secrets, and the first set-up of its database, which answers platform-api's own machines only.
 *
 *   bun infra/single-customer/first-start.ts secrets --cloud aws|azure [--from <folder>]
 *       Fills each empty entry of the secret store. What can be made is made here (keys, tokens, the addresses of the
 *       database with their passwords, the internal authority and the certificate of the internal listener). What only
 *       a person has is read from <folder>, one file for each, named as the secret. An entry that has a value is left
 *       as it is, so it may run again at any time. Ends with 1 and a list while something is missing.
 *   bun infra/single-customer/first-start.ts database --cloud aws|azure
 *       A job in the cluster, in the image that is installed: the roles, their passwords, the migrations
 *       (packages/db/src/first-start.ts). May run again.
 *   bun infra/single-customer/first-start.ts database --cloud aws|azure --migrate-only --image <repository@sha256:…>
 *       The migrations of a new version, in its own image, before the platform moves to it.
 *
 * It reads what OpenTofu made from `tofu output -json` of infra/tofu/envs/customer-<cloud> (or from --outputs <file>),
 * and uses the command line tools that are signed in on this computer: `aws` or `az`, and `kubectl` for the database.
 * No value is ever printed, put on a command line or kept: it goes to the tools in a file that only this user can
 * read and that is gone at once, and to the cluster in a secret that is deleted with the job.
 */
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRunnerCa, issueLeaf, LISTENER_VALID_HOURS, loadRunnerCa } from '../../apps/platform-api/src/modules/runners/providers/runner-ca.ts'
import { FIRST_START_DIR, ROLE_OF } from '../../packages/db/src/first-start.ts'
import { buildTaskJob, type Deployment, runJob, type Said, taskName, TaskError } from '../deploy/task.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const SERVICE = 'platform-api'
const NAMESPACE = `nexgile-${SERVICE}`
export const CLOUDS = ['aws', 'azure'] as const
export type Cloud = (typeof CLOUDS)[number]

export class StartError extends Error {
  constructor(message: string, readonly exitCode: 1 | 2 = 1) {
    super(message)
  }
}

/** What this program does outside of itself. The tests hand in made-up tools. */
export interface Tools {
  run(command: string[], input?: string): { status: number; stdout: string; stderr: string }
  sleep(ms: number): Promise<void>
}
export const systemTools: Tools = {
  run(command, input) {
    const ran = spawnSync(command[0]!, command.slice(1), { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 })
    if (ran.error) throw new StartError(`${command[0]} could not run: ${(ran.error as NodeJS.ErrnoException).code === 'ENOENT' ? 'it is not installed' : ran.error.message}`)
    return { status: ran.status ?? 1, stdout: ran.stdout, stderr: ran.stderr }
  },
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
}

// ── What OpenTofu made ─────────────────────────────────────────────────────────────────────────────────────────

export interface Made {
  env: string
  address: string
  secrets: string[]
  settings: Record<string, string>
  cluster: { api_endpoint: string }
  database: { endpoint: string; port: number; admin_secret_ref: string }
  mail: { host: string; port: number } | null
}

export function readMade(json: string): Made {
  let all: Record<string, { value?: unknown } | undefined>
  try {
    all = JSON.parse(json) as typeof all
  } catch {
    throw new StartError('the outputs of OpenTofu are not JSON (tofu output -json)')
  }
  const value = <T>(name: string): T => {
    const found = all[name]?.value
    if (found === undefined || found === null) throw new StartError(`OpenTofu has no output "${name}" yet: run tofu apply to its end first (docs/cloud/single-customer.md)`)
    return found as T
  }
  return {
    env: value('env'),
    address: value('address'),
    secrets: Object.keys(value<Record<string, string>>('secrets_to_fill')).sort(),
    settings: value('settings'),
    cluster: value('cluster'),
    database: value('database'),
    mail: (all.mail?.value as Made['mail'] | undefined) ?? null,
  }
}

function madeBy(tools: Tools, cloud: Cloud, file: string | undefined): Made {
  if (file !== undefined) {
    if (!existsSync(file)) throw new StartError(`${file} is not there`)
    return readMade(readFileSync(file, 'utf8'))
  }
  const folder = join(ROOT, 'infra', 'tofu', 'envs', `customer-${cloud}`)
  const ran = tools.run(['tofu', `-chdir=${folder}`, 'output', '-json'])
  if (ran.status !== 0) throw new StartError(`tofu output failed in infra/tofu/envs/customer-${cloud}: ${ran.stderr.trim()}`)
  return readMade(ran.stdout)
}

// ── The secret store of each cloud ─────────────────────────────────────────────────────────────────────────────

/** Values that went through here: whatever a tool says about a failure is cleaned of them. */
const seen = new Set<string>()
const clean = (text: string) => [...seen].reduce((left, value) => left.replaceAll(value, '***'), text.trim())

/** A value in a file that only this user can read, for as long as `use` runs. */
function inFile<T>(value: string, use: (path: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-first-start-'))
  try {
    const path = join(folder, 'value')
    writeFileSync(path, value, { mode: 0o600 })
    return use(path)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

export interface Store {
  /** Ends with an error when the tool is signed in somewhere else. */
  check(): void
  has(name: string): boolean
  get(name: string): string
  put(name: string, value: string): void
  /** Who the database's administrator is, and the password that the cloud made. */
  administrator(): { user: string; password: string }
}

export function storeOf(cloud: Cloud, made: Made, tools: Tools): Store {
  const ask = (command: string[], what: string): string => {
    const ran = tools.run(command)
    if (ran.status !== 0) throw new StartError(`${what}: ${clean(ran.stderr) || `${command[0]} ended with ${ran.status}`}`)
    return ran.stdout.replace(/\r?\n$/, '')
  }
  const keep = (value: string) => {
    if (value.length >= 8) seen.add(value)
    return value
  }
  const ref = made.database.admin_secret_ref
  if (cloud === 'aws') {
    const [, , , region, account] = ref.split(':')
    if (!region || !account) throw new StartError('the output "database" does not name a secret of AWS: is --cloud right?')
    const aws = (...words: string[]) => ['aws', '--region', region, ...words]
    const id = (name: string) => `nexgile/${made.env}/${name}`
    return {
      check() {
        const signedIn = ask(aws('sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'), 'aws is not signed in')
        if (signedIn !== account) throw new StartError(`aws is signed in to the account ${signedIn}, and the installation is in ${account}: sign in there (AWS_PROFILE)`)
      },
      has: (name) => JSON.parse(ask(aws('secretsmanager', 'describe-secret', '--secret-id', id(name), '--query', 'VersionIdsToStages', '--output', 'json'), `cannot look at the secret ${name}`) || 'null') !== null,
      get: (name) => keep(ask(aws('secretsmanager', 'get-secret-value', '--secret-id', id(name), '--query', 'SecretString', '--output', 'text'), `cannot read the secret ${name}`)),
      put(name, value) {
        keep(value)
        inFile(value, (path) => ask(aws('secretsmanager', 'put-secret-value', '--secret-id', id(name), '--secret-string', `file://${path}`, '--query', 'VersionId', '--output', 'text'), `cannot fill the secret ${name}`))
      },
      administrator() {
        const { username, password } = JSON.parse(ask(aws('secretsmanager', 'get-secret-value', '--secret-id', ref, '--query', 'SecretString', '--output', 'text'), "cannot read the database administrator's password")) as { username: string; password: string }
        return { user: username, password: keep(password) }
      },
    }
  }
  const vault = /^https:\/\/([a-z0-9-]{3,24})\.vault\.azure\.net\/secrets\//.exec(ref)?.[1]
  if (!vault) throw new StartError('the output "database" does not name a secret of Azure: is --cloud right?')
  const secret = (what: string, name: string, ...words: string[]) => ['az', 'keyvault', 'secret', what, '--vault-name', vault, '--name', name, '--only-show-errors', ...words]
  const id = (name: string) => name.toLowerCase().replaceAll('_', '-')
  return {
    check() {
      // a vault has one name in the whole world, so an answer can only come from the right one
      const ran = tools.run(secret('show', 'postgres-admin', '--query', 'id', '--output', 'tsv'))
      if (ran.status !== 0) throw new StartError(`cannot open the key vault ${vault}: ${clean(ran.stderr)}\nIs az signed in (az login), and is the address of this computer in administrator_addresses?`)
    },
    // Key Vault has no empty secret: OpenTofu writes the word "unset" into each new one
    has: (name) => JSON.parse(ask(secret('show', id(name), '--query', "value == 'unset'", '--output', 'json'), `cannot look at the secret ${name}`)) === false,
    get: (name) => keep(ask(secret('show', id(name), '--query', 'value', '--output', 'tsv'), `cannot read the secret ${name}`)),
    put(name, value) {
      keep(value)
      inFile(value, (path) => ask(secret('set', id(name), '--file', path, '--encoding', 'utf-8', '--query', 'id', '--output', 'tsv'), `cannot fill the secret ${name}`))
    },
    administrator: () => ({ user: 'nexgile_admin', password: keep(ask(secret('show', 'postgres-admin', '--query', 'value', '--output', 'tsv'), "cannot read the database administrator's password")) }),
  }
}

// ── secrets ────────────────────────────────────────────────────────────────────────────────────────────────────

const DATABASE = 'nexgile'
/** Which secret is the address of which role (packages/db/src/first-start.ts). */
const ADDRESS_OF = { DATABASE_URL: 'app', DATABASE_SYSTEM_URL: 'system', DATABASE_MIGRATOR_URL: 'migrator' } as const

export function databaseUrl(made: Made, user: string, password: string, database = DATABASE): string {
  return `postgres://${user}:${encodeURIComponent(password)}@${made.database.endpoint}:${made.database.port}/${database}?sslmode=verify-full`
}

const LISTENER = ['INTERNAL_TLS_CERT', 'INTERNAL_TLS_KEY']
/** The internal authority, named only once workspaces run (customer.runner_image). */
const AUTHORITY = ['RUNNER_TLS_CA', 'RUNNER_TLS_CA_KEY']

/** The internal authority and the certificate of platform-api's internal listener, which the workspaces reach it by. */
export function makeCertificates(made: Made, now = Date.now()): Record<string, string> {
  const authority = createRunnerCa({ commonName: `Nexgile ${made.env}`, notAfter: new Date(Math.floor(now / 1000) * 1000 + LISTENER_VALID_HOURS * 3_600_000) })
  const host = made.settings.RUNNER_K8S_PLATFORM_URL ? new URL(made.settings.RUNNER_K8S_PLATFORM_URL).hostname : `${SERVICE}.${NAMESPACE}.svc.cluster.local`
  const listener = issueLeaf(loadRunnerCa(authority.certPem, authority.keyPem), { dnsName: host, validHours: LISTENER_VALID_HOURS, isListener: true }, now)
  return {
    INTERNAL_TLS_CERT: listener.certPem + authority.certPem,
    INTERNAL_TLS_KEY: listener.keyPem,
    RUNNER_TLS_CA: authority.certPem,
    RUNNER_TLS_CA_KEY: authority.keyPem,
  }
}

const MADE_HERE: Record<string, (made: Made) => string> = {
  PLATFORM_UNSUBSCRIBE_KEY: () => randomBytes(32).toString('base64'),
  PLATFORM_MASTER_KEY: () => randomBytes(32).toString('base64'),
  PLATFORM_METRICS_TOKEN: () => randomBytes(32).toString('hex'),
  PLATFORM_OPERATOR_TOKEN: () => randomBytes(32).toString('hex'),
  ...Object.fromEntries(Object.entries(ADDRESS_OF).map(([name, whose]) => [name, (made: Made) => databaseUrl(made, ROLE_OF[whose], randomBytes(24).toString('hex'))])),
}

/** What a person has to find, in words. */
function whatIs(name: string, made: Made): string {
  if (name === 'PLATFORM_OIDC_CLIENT_SECRET') return "the client secret that the company's own sign-in gave for this installation"
  if (name === 'PLATFORM_SMTP_URL') return made.mail ? `smtp://<user>:<password>@${made.mail.host}:${made.mail.port}?requireTLS=true, with the user of the cloud's mail service (the guide, "Email")` : 'smtps://<user>:<password>@<host>:465 of the mail server (or smtp:// with ?requireTLS=true)'
  if (name.startsWith('GITHUB_APP_')) return "from the page of the company's GitHub App (docs/cloud/github-app.md)"
  return 'named in customer.secrets'
}

function wrongValue(name: string, value: string): string | null {
  if (value === '' || value === 'unset') return 'is empty'
  if (name === 'PLATFORM_SMTP_URL') {
    const url = URL.canParse(value) ? new URL(value) : null
    if (!url || !['smtp:', 'smtps:'].includes(url.protocol) || !url.username || !url.password) return 'is not smtps://<user>:<password>@<host>:<port>, with signs such as / and + written as %2F and %2B'
    if (url.protocol === 'smtp:' && url.searchParams.get('requireTLS') !== 'true') return 'begins with smtp:// and has no ?requireTLS=true at its end: platform-api sends nothing unencrypted'
  }
  if (/_PRIVATE_KEY$/.test(name) && !value.includes('-----BEGIN')) return 'is not a private key in PEM'
  return null
}

export async function fillSecrets(made: Made, store: Store, from: string | undefined, io: Said): Promise<boolean> {
  store.check()
  const files = from === undefined ? [] : existsSync(from) ? readdirSync(from).filter((name) => /^[A-Z][A-Z0-9_]+$/.test(name)) : null
  if (files === null) throw new StartError(`the folder ${from} is not there`)
  const unknown = files.filter((name) => !made.secrets.includes(name))
  if (unknown.length > 0) throw new StartError(`no secret of this installation has the name ${unknown.join(', ')}. It has: ${made.secrets.join(', ')}`)
  const taken = new Map<string, string>()
  for (const name of files) {
    const value = readFileSync(join(from!, name), 'utf8').trim()
    const wrong = wrongValue(name, value)
    if (wrong) throw new StartError(`the file ${name} ${wrong}`)
    taken.set(name, value)
  }

  const empty = made.secrets.filter((name) => !store.has(name))
  const certificates = made.secrets.filter((name) => LISTENER.includes(name) || AUTHORITY.includes(name))
  // the four belong together: where one is missing nothing trusts the others yet, and all are made again
  const fresh = certificates.some((name) => empty.includes(name)) && !certificates.some((name) => taken.has(name)) ? makeCertificates(made) : {}
  const missing: string[] = []
  for (const name of made.secrets) {
    const value = name in fresh ? fresh[name] : !empty.includes(name) ? null : (taken.get(name) ?? MADE_HERE[name]?.(made))
    if (value === null) io.err(`  ${name}: has a value, left as it is`)
    else if (value === undefined) missing.push(name)
    else {
      store.put(name, value)
      io.err(`  ${name}: ${taken.has(name) ? 'taken from its file' : 'made'}`)
    }
  }
  if (missing.length === 0) {
    io.err(`all ${made.secrets.length} secrets of ${made.env} have a value.${taken.size > 0 ? ` Delete ${from} now.` : ''}`)
    return true
  }
  io.err(`\nstill missing, for a person to find. Put each into a file of its name in a folder of yours, and run this again with --from <folder>:`)
  for (const name of missing) io.err(`  ${name}: ${whatIs(name, made)}`)
  return false
}

// ── database ───────────────────────────────────────────────────────────────────────────────────────────────────

const IMAGE = /^[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}$/
/** The first migration of an empty database takes a minute; a large change of a large one may take half an hour. */
const MOST_SECONDS = 3600

export async function setUpDatabase(made: Made, store: Store, migrate: { image: string } | null, io: Said, tools: Tools): Promise<boolean> {
  const kubectl = { run: (args: string[], input?: string) => tools.run(['kubectl', ...args], input), sleep: tools.sleep }
  const points = kubectl.run(['config', 'view', '--minify', '--output', 'jsonpath={.clusters[0].cluster.server}'])
  const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url)
  if (points.status !== 0 || hostOf(points.stdout.trim()) !== hostOf(made.cluster.api_endpoint)) {
    throw new StartError(`kubectl points at ${points.stdout.trim() || 'no cluster'}, and the installation's cluster is ${made.cluster.api_endpoint} (the guide says how to point it there)`)
  }
  store.check()
  // a pod with an empty secret waits for ever without a word
  const empty = made.secrets.filter((name) => !store.has(name))
  if (empty.length > 0) throw new StartError(`these secrets have no value yet: ${empty.join(', ')}. Run "first-start.ts secrets" first`)

  const got = kubectl.run(['get', 'deployment', SERVICE, '--namespace', NAMESPACE, '--output', 'json'])
  if (got.status !== 0) throw new StartError(`cannot read platform-api's Deployment (has tofu apply run to its end?): ${got.stderr.trim()}`)
  const files: Record<string, string> = { migrator: store.get('DATABASE_MIGRATOR_URL') }
  if (!migrate) {
    const { user, password } = store.administrator()
    Object.assign(files, { admin: databaseUrl(made, user, password, 'postgres'), app: store.get('DATABASE_URL'), system: store.get('DATABASE_SYSTEM_URL') })
  }

  const name = taskName(SERVICE, new Date())
  const command = ['bun', '../../packages/db/src/first-start.ts', ...(migrate ? ['--migrate-only'] : [])]
  const job = buildTaskJob(JSON.parse(got.stdout) as Deployment, { service: SERVICE, name, command, args: [], timeoutSeconds: MOST_SECONDS })
  const pod = (job.spec as { template: { spec: { containers: Array<Record<string, unknown>>; volumes?: unknown[] } } }).template.spec
  const [container] = pod.containers
  if (migrate) container!.image = migrate.image
  container!.volumeMounts = [...((container!.volumeMounts as unknown[] | undefined) ?? []), { name: 'first-start', mountPath: FIRST_START_DIR, readOnly: true }]
  pod.volumes = [...(pod.volumes ?? []), { name: 'first-start', secret: { secretName: name } }]

  const remove = () => kubectl.run(['delete', 'secret', name, '--namespace', NAMESPACE, '--ignore-not-found'])
  try {
    return await runJob(job, migrate ? 'the migrations' : 'the first set-up of the database', command.join(' '), io, kubectl, undefined, ({ uid }) => {
      // the job waits for it. It belongs to the job, so the cluster deletes it with the job should this program end before
      const secret = {
        apiVersion: 'v1', kind: 'Secret', type: 'Opaque',
        metadata: { name, namespace: NAMESPACE, ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name, uid }] },
        data: Object.fromEntries(Object.entries(files).map(([file, url]) => [file, Buffer.from(url).toString('base64')])),
      }
      const made = kubectl.run(['create', '--filename', '-', '--output', 'name'], JSON.stringify(secret))
      if (made.status !== 0) {
        kubectl.run(['delete', 'job', name, '--namespace', NAMESPACE, '--wait=false'])
        throw new StartError(`the cluster did not take the addresses of the database: ${clean(made.stderr)}`)
      }
    })
  } finally {
    const gone = remove()
    if (gone.status !== 0) io.err(`could not delete the secret ${name} in ${NAMESPACE}, which the cluster deletes with the job within a day: ${gone.stderr.trim()}`)
  }
}

// ── The command line ───────────────────────────────────────────────────────────────────────────────────────────

const USAGE = `usage: bun infra/single-customer/first-start.ts secrets  --cloud aws|azure [--from <folder>] [--outputs <file>]
       bun infra/single-customer/first-start.ts database --cloud aws|azure [--migrate-only --image <repository@sha256:…>] [--outputs <file>]`

export async function cli(argv: string[], io: Said, tools: Tools = systemTools): Promise<0 | 1 | 2> {
  try {
    const [what, ...rest] = argv
    if (what !== 'secrets' && what !== 'database') throw new StartError('name the step: secrets or database', 2)
    const options: Record<string, string> = {}
    const known = what === 'secrets' ? ['cloud', 'from', 'outputs'] : ['cloud', 'image', 'outputs']
    let isMigrateOnly = false
    for (let i = 0; i < rest.length; i++) {
      const word = rest[i]!
      if (word === '--migrate-only' && what === 'database') isMigrateOnly = true
      else if (!word.startsWith('--') || !known.includes(word.slice(2))) throw new StartError(`unknown option ${word}`, 2)
      else {
        const value = rest[++i]
        if (value === undefined || value.startsWith('--')) throw new StartError(`${word} needs a value`, 2)
        options[word.slice(2)] = value
      }
    }
    const cloud = CLOUDS.find((one) => one === options.cloud)
    if (!cloud) throw new StartError('--cloud is aws or azure', 2)
    if (isMigrateOnly !== (options.image !== undefined)) throw new StartError('--migrate-only and --image go together: the migrations run in the image of the new version', 2)
    if (options.image !== undefined && !IMAGE.test(options.image)) throw new StartError('--image is named by its digest: <repository>@sha256:<64 hex>', 2)
    const made = madeBy(tools, cloud, options.outputs)
    const store = storeOf(cloud, made, tools)
    const isDone = what === 'secrets' ? await fillSecrets(made, store, options.from, io) : await setUpDatabase(made, store, options.image === undefined ? null : { image: options.image }, io, tools)
    return isDone ? 0 : 1
  } catch (error) {
    const code = error instanceof StartError || error instanceof TaskError ? error.exitCode : 1
    io.err(`error: ${clean(error instanceof Error ? error.message : String(error))}`)
    if (code === 2) io.err(USAGE)
    return code
  }
}

if (import.meta.main) process.exit(await cli(process.argv.slice(2), { out: (text) => process.stdout.write(text), err: (line) => console.error(line) }))
