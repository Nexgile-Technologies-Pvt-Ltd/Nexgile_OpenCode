/**
 * Puts a made-up product into a project of the local stack, as people would have it there: its files in Knowledge, the
 * shop's repository in a made-up Git host, its tickets in the made-up Jira, and both connected to the project (MSR-1).
 *
 * - Loading again adds only what is missing. What a person changed stays as it is, and is named in `leftAlone`.
 * - Every host that is needed has to answer before anything is loaded, so that nothing is there by half.
 * - Only on this machine, and only on a database of this machine (docs/test-scenarios/depth/README.md).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isPlatformApiError, knowledgeTypeOfName, type PlatformClient } from '@nexgile/platform-client'
import { fakeGithubHelpers, signedInRequestContext } from '../../../apps/web/e2e/support/fixtures.ts'
import { platformClient } from '../../../apps/web/e2e/support/platform.ts'
import { stack } from '../../../apps/web/e2e/support/stack.ts'
import { stackPaths } from '../../cloud-dev/paths.ts'
import { answersOf } from '../answers.ts'
import { MATERIAL_DIR, type ProductId } from './places.ts'
import { buildShopRepository, git } from './shop-repository.ts'

export class LoadError extends Error {}

export const GIT_HOSTS = ['github', 'bitbucket'] as const
export type GitHost = (typeof GIT_HOSTS)[number]

export interface LoadOptions {
  product: ProductId
  /** The organisation's slug. */
  org?: string
  /** An owner or admin of it. */
  as?: string
  /** The project's key; one that is not there is made. */
  project?: string
  /** The name of a project that is made. */
  name?: string
  /** Without it, GitHub where it runs and Bitbucket otherwise. */
  host?: GitHost
  /** Files that are not loaded, by name: a meeting that comes later. */
  without?: readonly string[]
  /** The features of the answer sheet as pages without text, as a project has them once their list is approved. */
  features?: boolean
  say?: (line: string) => void
}

export interface Loaded {
  product: ProductId
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  url: string
  /** How many are there now. */
  files: number
  folders: number
  tickets: number
  /** `owner/name`, or null for the product without code. */
  repository: string | null
  /** How many files of it the agent has read, or why it has not read them yet; null without code. */
  codeRead: number | string | null
  /** What this run added, and what it did not touch because a person changed it. */
  added: string[]
  leftAlone: string[]
  seconds: number
}

const PRODUCTS = {
  invoice: { key: 'INV', project: 'Invoice approval', description: 'One place where an invoice comes in, is checked, is approved and goes to the ledger. Made up.' },
  shop: { key: 'SHOP', project: 'Quillfern shop', description: 'A web shop for plants, seeds, bulbs and garden tools. Made up.' },
} as const satisfies Record<ProductId, object>

/** What an agent gets to read, with the folder of Knowledge it goes in. The files that others are made from stay here. */
export function knowledgeFiles(product: ProductId): Array<{ folder: string | null; file: string }> {
  if (product === 'invoice') return ['brief.md', 'meeting-10-december.vtt', 'email-auditor.eml', 'limits.xlsx', 'sketch.png'].map((file) => ({ folder: null, file: join(MATERIAL_DIR, product, file) }))
  return [
    ...readdirSync(join(MATERIAL_DIR, product, 'handbook')).toSorted().map((file) => ({ folder: 'Handbook', file: join(MATERIAL_DIR, product, 'handbook', file) })),
    { folder: 'Interviews', file: join(MATERIAL_DIR, product, 'interview-customer-service.vtt') },
  ]
}

interface TicketFile {
  project: { key: string; name: string }
  tickets: Array<{ key: string; type: string; status: string; title: string; by: string; at: string; epic?: string; labels?: string[]; text: string[]; comments?: Array<{ by: string; at: string; text: string }> }>
}
export const shopTickets = (): TicketFile => JSON.parse(readFileSync(join(MATERIAL_DIR, 'shop', 'tickets.json'), 'utf8')) as TicketFile

const REPOSITORY = 'quillfern-shop'
const JIRA_SITE = 'https://fabrikam.atlassian.net'
const once = () => ({ idempotencyKey: randomUUID() })

const answers = (url: string): Promise<boolean> => fetch(url, { signal: AbortSignal.timeout(5_000) }).then(() => true, () => false)

async function order<T>(origin: string, command: string, body: object): Promise<T> {
  const answer = await fetch(`${origin}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  if (!answer.ok) throw new LoadError(`${origin} refused ${command}: ${answer.status} ${(await answer.text()).slice(0, 300)}`)
  return (await answer.json()) as T
}

async function until<T>(what: string, seconds: number, look: () => Promise<T | undefined>): Promise<T> {
  for (const deadline = Date.now() + seconds * 1_000; ; await Bun.sleep(500)) {
    const found = await look()
    if (found !== undefined) return found
    if (Date.now() > deadline) throw new LoadError(`${what} did not happen within ${seconds} seconds`)
  }
}

/** The local stack, or an error that says how to start it. Nothing is loaded before this. */
async function hostsAreThere(product: ProductId, wanted: GitHost | undefined): Promise<GitHost | null> {
  if (!['localhost', '127.0.0.1'].includes(new URL(stack.web).hostname)) throw new LoadError(`${stack.web} is not on this machine`)
  const record = join(stackPaths().dataDir, 'local-dev.json')
  if (existsSync(record) && (JSON.parse(readFileSync(record, 'utf8')) as { database?: string }).database === 'staging') throw new LoadError("local:dev runs on staging's database: stop it, and start it with --local-db")
  const start = 'start the stack with `bun run oss:harness up`, or with `bun run local:dev --detach --local-db`'
  const web = await fetch(`${stack.web}/api/v1/me`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (!web || web.status >= 500) throw new LoadError(`the web app at ${stack.web} does not answer: ${start}. Nothing was loaded.`)
  if (product === 'invoice') return null
  if (!(await answers(stack.fakeDocuments))) throw new LoadError(`the made-up Jira at ${stack.fakeDocuments} does not answer: ${start}. Nothing was loaded.`)
  const origins = { github: stack.fakeGithub, bitbucket: stack.fakeBitbucket }
  for (const host of wanted ? [wanted] : GIT_HOSTS) if (await answers(origins[host])) return host
  throw new LoadError(`no made-up Git host answers (${(wanted ? [wanted] : GIT_HOSTS).map((h) => `${h}: ${origins[h]}`).join(', ')}): ${start}. Nothing was loaded.`)
}

export async function loadProduct(options: LoadOptions): Promise<Loaded> {
  const { product, say = () => {} } = options
  const started = Date.now()
  const host = await hostsAreThere(product, options.host)
  const slug = options.org ?? 'acme-dev'
  const email = options.as ?? (slug === 'globex-dev' ? 'owner@globex.test' : 'owner@acme.test')
  const { request } = await signedInRequestContext(email)
  try {
    const api = platformClient(request)
    const org = (await api.call('orgs.list', {})).items.find((o) => o.slug === slug)
    if (!org) throw new LoadError(`${email} is in no organisation "${slug}"`)
    const added: string[] = []
    const leftAlone: string[] = []
    const did = (line: string): void => {
      added.push(line)
      say(line)
    }
    const project = await projectOf(api, org.id, options, did)
    const at: At = { api, orgId: org.id, orgSlug: slug, email, projectId: project.id, did, leftAlone }
    // the three parts have nothing to do with each other; the first that fails is told once all have ended
    const parts = await Promise.allSettled([knowledge(at, product, options.without ?? []), product === 'shop' ? oneAtATime(slug, () => repository(at, host!)) : null, product === 'shop' ? tickets(at) : 0] as const)
    for (const part of parts) if (part.status === 'rejected') throw part.reason
    const [files, repo, count] = parts.map((p) => (p as PromiseFulfilledResult<unknown>).value) as [{ files: number; folders: number }, string | null, number]
    if (options.features) await features(at, product)
    const read = repo === null ? null : host === 'bitbucket' ? 'a runner cannot reach the made-up Bitbucket' : await codeRead(at, repo)
    return { product, orgId: org.id, orgSlug: slug, projectId: project.id, projectKey: project.key, url: `${stack.web}/o/${slug}/specs/${project.key}`, ...files, tickets: count, repository: repo, codeRead: read, added, leftAlone, seconds: Math.round((Date.now() - started) / 1_000) }
  } finally {
    await request.dispose()
  }
}

interface At {
  api: PlatformClient
  orgId: string
  orgSlug: string
  email: string
  projectId: string
  did: (line: string) => void
  leftAlone: string[]
}

/** Every item of a list that comes in pages. */
async function all<T>(page: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<T[]> {
  const items: T[] = []
  for (let cursor: string | undefined; ;) {
    const next = await page(cursor)
    items.push(...next.items)
    if (!next.nextCursor) return items
    cursor = next.nextCursor
  }
}

async function features({ api, orgId, projectId, did }: At, product: ProductId): Promise<void> {
  const params = { orgId, projectId }
  const there = new Set((await api.call('specs.projectDocs.list', { params, query: { kind: 'feature' } })).items.map((d) => d.name))
  const missing = answersOf(product).features.filter((f) => !there.has(f.id))
  for (const f of missing) await api.call('specs.projectDocs.create', { params, body: { kind: 'feature', name: f.id, title: f.name } }, once())
  if (missing.length > 0) did(`${missing.length} features`)
}

async function projectOf(api: PlatformClient, orgId: string, { product, project: wanted, name }: LoadOptions, did: (line: string) => void): Promise<{ id: string; key: string }> {
  const params = { orgId }
  const key = wanted ?? PRODUCTS[product].key
  const find = async () => (await all((cursor) => api.call('specs.projects.list', { params, query: { limit: 100, cursor } }))).find((p) => p.key === key)
  const there = await find()
  if (there) return there
  try {
    const made = await api.call('specs.projects.create', { params, body: { name: name ?? PRODUCTS[product].project, key, visibility: 'organisation', description: PRODUCTS[product].description } }, once())
    did(`project ${key}`)
    return made
  } catch (error) {
    // somebody else made it at the same time
    if (!isPlatformApiError(error) || error.status !== 409) throw error
    const now = await find()
    if (!now) throw new LoadError(`the key ${key} belongs to a project that is archived, or that is not shown to you: choose another one with --project=. Nothing was loaded.`)
    return now
  }
}

async function knowledge({ api, orgId, projectId, did, leftAlone }: At, product: ProductId, without: readonly string[]): Promise<{ files: number; folders: number }> {
  const params = { orgId, projectId }
  const listed = () => all((cursor) => api.call('specs.knowledge.project.list', { params, query: { limit: 100, cursor } }))
  const files = knowledgeFiles(product).map((f) => ({ ...f, name: basename(f.file), bytes: readFileSync(f.file) }))
  const unknown = without.filter((name) => !files.some((f) => f.name === name))
  if (unknown.length > 0) throw new LoadError(`${product} has no file ${unknown.join(', ')}`)
  const wanted = files.filter((f) => !without.includes(f.name))
  const there = new Map((await listed()).map((f) => [f.name, f]))
  for (const { name, bytes } of wanted) {
    const file = there.get(name)
    if (file && (file.currentVersion > 1 || file.sizeBytes !== bytes.byteLength)) leftAlone.push(`${name} in Knowledge: it was changed there`)
  }

  const folders = new Map((await api.call('specs.knowledge.project.folders.list', { params })).folders.filter((f) => f.parentId === null).map((f) => [f.name, f.id]))
  const missing = wanted.filter((f) => !there.has(f.name))
  for (const folder of new Set(missing.flatMap((f) => f.folder ?? []))) {
    if (folders.has(folder)) continue
    folders.set(folder, (await api.call('specs.knowledge.project.folders.create', { params, body: { name: folder } }, once())).folder.id)
    did(`folder ${folder}`)
  }
  for (const folder of new Set(missing.map((f) => f.folder))) {
    const batch = missing.filter((f) => f.folder === folder)
    for (let i = 0; i < batch.length; i += 20) await upload(batch.slice(i, i + 20), folder === null ? undefined : folders.get(folder))
  }
  const names = new Set(missing.map((f) => f.name))
  const allRead = () =>
    until(`reading ${wanted.length} files`, 90, async () => {
      const list = await listed()
      return list.some((f) => names.has(f.name) && (f.status === 'uploading' || f.status === 'processing')) ? undefined : list
    })
  // Knowledge asks what to do with the test numbers of cards and the addresses, and closes such a file until somebody says it
  const asked = (await allRead()).filter((f) => f.currentVersion === 1 && wanted.some((w) => w.name === f.name) && (f.personalData?.state === 'held' || f.personalData?.state === 'listed'))
  for (const f of asked) await api.call('specs.knowledge.personalData.decide', { params: { orgId, fileId: f.id }, body: { decision: 'store', version: f.currentVersion, hide: [], leaveOut: [], reason: 'Made-up material: nobody and nothing in it is real' } }, once())
  const now = await allRead()
  const unread = now.filter((f) => names.has(f.name) && f.status !== 'ready')
  if (unread.length > 0) throw new LoadError(`Knowledge did not read ${unread.map((f) => `${f.name} (${f.status}${f.failedReason ? `: ${f.failedReason}` : ''}${f.refused ? `: ${f.refused.rule}, line ${f.refused.line}` : ''})`).join(', ')}`)
  if (names.size > 0) did(`${names.size} files in Knowledge`)
  const own = now.filter((f) => files.some((w) => w.name === f.name))
  return { files: own.length, folders: new Set(own.flatMap((f) => f.folderId ?? [])).size }

  async function upload(batch: typeof wanted, folderId: string | undefined): Promise<void> {
    const body = {
      files: batch.map((f) => ({ name: f.name, contentType: knowledgeTypeOfName(f.name)!, sizeBytes: f.bytes.byteLength, sha256: new Bun.CryptoHasher('sha256').update(f.bytes).digest('hex') })),
      ...(folderId ? { folderId } : {}),
    }
    const { uploads } = await api.call('specs.knowledge.project.upload', { params, body }, once())
    await Promise.all(
      uploads.map(async (u, i) => {
        const put = await fetch(u.url, { method: 'PUT', headers: u.headers, body: batch[i]!.bytes })
        if (!put.ok) throw new LoadError(`sending ${batch[i]!.name} answered ${put.status}`)
        await api.call('objects.complete', { params: { orgId, objectId: u.objectId } })
      }),
    )
  }
}

/** Two loads for one organisation share its repository: the second one waits, and finds it there. */
async function oneAtATime<T>(orgSlug: string, work: () => Promise<T>): Promise<T> {
  const lock = join(stackPaths().dataDir, 'specs-depth', `${orgSlug}.lock`)
  mkdirSync(dirname(lock), { recursive: true })
  await until(`the other load for ${orgSlug}`, 180, async () => {
    try {
      mkdirSync(lock)
      return true
    } catch {
      // left behind by a load that was killed
      if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 150_000) rmSync(lock, { recursive: true, force: true })
      return undefined
    }
  })
  try {
    return await work()
  } finally {
    rmSync(lock, { recursive: true, force: true })
  }
}

async function repository(at: At, host: GitHost): Promise<string> {
  const { api, orgId, orgSlug, projectId, did, leftAlone } = at
  const params = { orgId }
  const dir = join(stackPaths().dataDir, 'specs-depth', `${REPOSITORY}-${process.pid}-${randomUUID().slice(0, 8)}`)
  const commit = buildShopRepository(dir)
  try {
    const { fullName, before } = host === 'github' ? await intoGitHub(at, dir) : await intoBitbucket(at, dir)
    if (before === null) did(`repository ${fullName} on the made-up ${host === 'github' ? 'GitHub' : 'Bitbucket'}`)
    else if (before !== commit) leftAlone.push(`${fullName}: it has other commits than the material`)
    const find = async () => (await all((cursor) => api.call('repositories.list', { params, query: { limit: 100, cursor } }))).find((r) => r.provider === host && r.fullName.toLowerCase() === fullName.toLowerCase())
    if (!(await find())) await api.call('repositories.sync', { params, body: {} })
    const known = await until(`listing ${fullName}`, 60, find)
    const connected = await all((cursor) => api.call('specs.repositories.list', { params: { orgId, projectId }, query: { limit: 100, cursor } }))
    if (!connected.some((r) => r.gitRepositoryId === known.id)) {
      await api.call('specs.repositories.connect', { params: { orgId, projectId }, body: { gitRepositoryId: known.id } }, once())
      did(`${fullName} connected to the project of ${orgSlug}`)
    }
    return fullName
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Has the agent read the code now, as **Read it now** does, and waits for it. When that cannot be, everything else is
 * there all the same, and the agent reads the code with the first question that needs it.
 */
async function codeRead({ api, orgId, projectId, did }: At, fullName: string): Promise<number | string> {
  const params = { orgId, projectId }
  const look = async () => (await api.call('specs.codeRepositories.get', { params })).repositories.find((r) => r.fullName === fullName)
  const before = await look()
  if (before?.state === 'ready') return before.files ?? 0
  try {
    await api.call('specs.codeRepositories.read', { params, body: {} })
    const files = await until('reading the code', 90, async () => {
      const now = await look()
      if (now?.state === 'failed' || now?.state === 'not_read') throw new LoadError(`the agent could not read the code: ${now.error ?? now.reason}`)
      return now?.state === 'ready' ? (now.files ?? 0) : undefined
    })
    did(`${files} files of code read by the agent`)
    return files
  } catch (error) {
    // no runners with `local:dev`, or as many running as the plan of the organisation allows
    if (error instanceof LoadError || isPlatformApiError(error)) return error.message
    throw error
  }
}

/** The newest commit of `main` that a host had, or null. */
type Put = Promise<{ fullName: string; before: string | null }>

async function intoGitHub({ api, orgId, orgSlug, email, did }: At, dir: string): Put {
  // An account of its own: what its page made is still there when the made-up GitHub starts again
  const account = orgSlug.length <= 29 ? `quillfern-${orgSlug}` : `quillfern-${orgSlug.slice(0, 20)}-${new Bun.CryptoHasher('sha256').update(orgSlug).digest('hex').slice(0, 8)}`
  if (!(await api.call('git.installations.list', { params: { orgId } })).items.some((i) => i.provider === 'github' && i.accountLogin === account && !i.suspended)) {
    const { helpers, dispose } = fakeGithubHelpers()
    try {
      await helpers.installApp({ id: orgId, slug: orgSlug, name: orgSlug, owner: { email, userId: '' } }, { account, repositories: ['hello-world'] })
      did(`the GitHub App installed on ${account}`)
    } finally {
      await dispose()
    }
  }
  const bare = join(stackPaths().dataDir, 'git', account, `${REPOSITORY}.git`)
  const fullName = `${account}/${REPOSITORY}`
  if (existsSync(bare)) return { fullName, before: git(bare, ['for-each-ref', '--format=%(objectname)', 'refs/heads/main']) || 'nothing' }
  const made = await fetch(`${stack.fakeGithub}/new`, { method: 'POST', body: new URLSearchParams({ owner: account, name: REPOSITORY, description: 'The web shop of Quillfern, made up', visibility: 'private', grant: 'on' }) })
  if (!existsSync(bare)) throw new LoadError(`the made-up GitHub made no repository ${fullName} (status ${made.status})`)
  // over the first commit of a new repository
  git(bare, ['fetch', '--quiet', '--force', dir, 'main:refs/heads/main'])
  return { fullName, before: null }
}

async function intoBitbucket({ api, orgId, orgSlug, did }: At, dir: string): Put {
  // another name than the account on GitHub: the settings show both
  const workspace = `quillfern-plants-${orgSlug}`
  const [fullName, token] = [`${workspace}/${REPOSITORY}`, `made-up-depth-${workspace}`]
  // `mainBranch: null`: without the first commit that the fake writes otherwise
  await order(stack.fakeBitbucket, 'repository', { workspace, name: REPOSITORY, mainBranch: null })
  await order(stack.fakeBitbucket, 'token', { token, target: workspace })
  const remote = new URL(`${stack.fakeBitbucket}/${fullName}.git`)
  remote.username = 'x-token-auth'
  remote.password = token
  const at = ['-c', 'http.extraHeader=x-fake-host: bitbucket.org']
  const before = git(dir, [...at, 'ls-remote', remote.toString(), 'refs/heads/main']).split(/\s/)[0] || null
  if (before === null) git(dir, [...at, 'push', '--quiet', remote.toString(), 'main'])
  await order(stack.fakeBitbucket, 'repository', { workspace, name: REPOSITORY, mainBranch: 'main' })
  const connected = (await api.call('git.installations.list', { params: { orgId } })).items.some((i) => i.provider === 'bitbucket' && i.accountLogin.toLowerCase() === workspace)
  if (!connected) {
    await api.call('git.connections.create', { params: { orgId }, body: { provider: 'bitbucket', baseUrl: `https://bitbucket.org/${workspace}`, label: workspace, token } }, once())
    did(`Bitbucket workspace ${workspace} connected`)
  }
  return { fullName, before }
}

async function tickets({ api, orgId, orgSlug, projectId, did, leftAlone }: At): Promise<number> {
  const { project, tickets: list } = shopTickets()
  const person = (name: string) => ({ name, email: `${name.toLowerCase().replaceAll(' ', '.')}@quillfern.test` })
  const [reader, token] = [`nexgile-${orgSlug}@quillfern.test`, `made-up-depth-${orgSlug}`]
  // The made-up Jira forgets everything when it starts again, and then gets it anew
  await order(stack.fakeDocuments, 'token', { product: 'cloud', of: 'jira', token, person: reader, scopes: ['read:jira-work', 'read:jira-user'] })
  const jira = await order<{ id: string; tickets: number }>(stack.fakeDocuments, 'jira', {
    product: 'cloud', project: project.key, name: project.name, types: ['Epic', 'Story', 'Bug', 'Task'],
    list: list.map((t) => ({ ...t, by: person(t.by), comments: t.comments?.map((c) => ({ ...c, by: person(c.by) })) })),
  })
  if (jira.tickets !== list.length) leftAlone.push(`${project.key} in the made-up Jira: it has ${jira.tickets} tickets, the material has ${list.length}`)

  const name = 'Quillfern tickets'
  const connections = (await api.call('specs.knowledgeConnections.list', { params: { orgId } })).connections
  let connection = connections.find((c) => c.kind === 'jira_cloud' && c.name === name)
  if (!connection) {
    connection = (await api.call('specs.knowledgeConnections.create', { params: { orgId }, body: { kind: 'jira_cloud', name, address: JIRA_SITE, credential: { token }, places: [project.key] } }, once())).connection
    did(`connection "${name}"`)
  }
  const { trackers } = await api.call('specs.trackers.list', { params: { orgId, projectId } })
  let tracker = trackers.find((t) => t.connectionId === connection.id && t.key === project.key)
  if (!tracker) {
    tracker = (await api.call('specs.trackers.add', { params: { orgId, projectId }, body: { connectionId: connection.id, externalId: jira.id } }, once())).tracker
    did(`${jira.tickets} tickets of ${project.key}`)
  }
  const { id } = tracker
  return until(`copying ${jira.tickets} tickets`, 90, async () => {
    const { tracker: now } = await api.call('specs.trackers.get', { params: { orgId, trackerId: id } })
    if (now.run?.state === 'failed') throw new LoadError(`the tickets were not copied: ${now.run.errorCode ?? 'no reason given'}`)
    return now.run?.state === 'done' ? now.tickets : undefined
  })
}
