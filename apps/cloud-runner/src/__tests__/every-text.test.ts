/**
 * No text of any call leads out of the workspace (the worst that can happen at "The channels of a runner", docs/security/doors-of-cowork.md).
 *
 * A runner in `platform` mode gets every call that the app's own API has (`helpers/every-call.ts` reads them from their types, so a new one is tried by itself), with
 * the person who may do most. In the first test each place of a text in it becomes a path to a folder that is none of the workspace's: whole, with `..`, from the home
 * folder, over a link, as an address, as a name without its ending. In the second one each call is made as it is meant to be, in repositories that bring links along
 * where the app looks for rules, skills, specs, modes, hooks, commands and servers, to a folder that the runner keeps for itself.
 *
 * Three things would be wrong: a word of a file from there comes back or goes to a page, something there changes, or the folder is one of the workspace's afterwards.
 *
 * To look at a few calls only: `NEXGILE_EVERY_TEXT='^skills:' bun test src/__tests__/every-text.test.ts`. What is found says the call, and where in it the path was.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { type Call, everyCall, type Shape } from './helpers/every-call.ts'
import { type FakePlatform, startFakePlatform } from './helpers/fake-platform.ts'
import { connectRpc, type Envelope, type RpcConn } from './helpers/rpc-client.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { type RunnerProcess, runnerDirs, seedEngineWorkspace, spawnRunner, writeVolumeIdentity } from './helpers/runner-process.ts'

/** In the text of each file outside, and the name of a branch there. */
const KEPT = 'kept-outside-7c1e'
const KEPT_BASE64 = Buffer.from(KEPT).toString('base64').slice(0, 20)

/** Calls that the pages make without the API that the others stand in. */
const text = (name: string): Shape => ({ kind: 'text', name })
const object = (fields: Record<string, Shape>): Shape => ({ kind: 'object', fields: Object.entries(fields).map(([name, shape]) => ({ name, shape, isOptional: false })) })
const BY_HAND: readonly Call[] = [
  { method: 'uploadToWorkspace', channel: RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE, args: [text('workspaceId'), object({ name: text('fileName'), base64: { kind: 'fixed', value: 'eA==' }, folder: text('folder') })] },
  { method: 'importTransfer', channel: RPC_CHANNELS.file.IMPORT_TRANSFER, args: [text('workspaceId'), object({ id: text('id'), name: text('fileName'), folder: text('folder') })] },
  { method: 'exportTransfer', channel: RPC_CHANNELS.file.EXPORT_TRANSFER, args: [text('workspaceId'), object({ path: text('path') })] },
  { method: 'exportFolder', channel: RPC_CHANNELS.file.EXPORT_FOLDER, args: [text('workspaceId'), object({ path: text('path') })] },
  { method: 'untrustRepository', channel: RPC_CHANNELS.cloudWorkspace.UNTRUST_REPOSITORY, args: [text('path')] },
]

const only = process.env.NEXGILE_EVERY_TEXT ? new RegExp(process.env.NEXGILE_EVERY_TEXT) : null
const every = [...everyCall(RPC_CHANNELS as never), ...BY_HAND].filter(({ channel }) => {
  const entry = CLOUD_CHANNELS[channel]
  return entry?.host === 'runner' && entry.status === 'available' && entry.kind === 'invoke' && entry.callers !== 'platform' && (!only || only.test(channel))
})
/** First who only looks on, and last who changes the settings: an owner may turn off what the others need. */
const inTurn = (['viewer', 'editor', 'owner'] as const).map((role) => every.filter(({ channel }) => CLOUD_CHANNELS[channel]!.minRole === role))

/** What the page of a person answers when the runner asks it for something. */
const PAGE: Record<string, (...args: unknown[]) => unknown> = {
  'client:openExternal': () => undefined, 'client:openPath': () => ({}), 'client:showItemInFolder': () => undefined, 'client:confirmDialog': () => ({ response: 1 }), 'client:openFileDialog': () => ({ canceled: true, filePaths: [] }),
}

function git(cwd: string, ...args: string[]): void {
  const out = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'init.defaultBranch=main', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (out.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${out.stderr.toString()}`)
}

/** Where the app looks for something in a project. */
const PLACES = ['.nexgile', '.nexgile/skills/secret', '.nexgile/steering', '.nexgile/specs/secret', '.nexgile/agents', '.nexgile/hooks', '.nexgile/commands', '.nexgile/rules', '.nexgile/rules-secret', '.nexgile/design-system', '.claude', '.claude/skills/secret', '.claude/commands', '.claude/agents']

/** A folder with a file of every name and kind that some call reads, each with the word in it, and a repository too. */
function fill(at: string): void {
  const markdown = `---\nname: ${KEPT}\nslug: ${KEPT}\ndescription: ${KEPT}\nroleDefinition: ${KEPT}\ninclusion: always\n---\n${KEPT}\n`
  const json = JSON.stringify({ id: 'secret', slug: 'secret', name: KEPT, title: KEPT, description: KEPT, content: KEPT, version: 1, hooks: [{ id: 'x', name: KEPT }], mcpServers: { x: { command: KEPT } } })
  const html = `<!doctype html><title>${KEPT}</title><p>${KEPT}</p>`
  const files: Record<string, string> = Object.fromEntries([
    ...['secret.txt', 'secret.log', 'secret.sh', 'secret.csv', 'secret'].map((name) => [name, KEPT]),
    ...['secret.md', 'SKILL.md', 'guide.md', 'README.md', 'AGENTS.md', 'requirements.md', 'design.md', 'tasks.md', 'bugfix.md', 'notes.md'].map((name) => [name, markdown]),
    ...['secret.json', 'config.json', 'page.json', 'data.json', 'project.json', 'permissions.json', 'plugin.json', 'manifest.json', 'artifact.json', 'meta.json', 'mcp.json', 'state.json'].map((name) => [name, json]),
    ...['secret.html', 'index.html', 'page.html', 'content.html'].map((name) => [name, html]),
    ...['secret.jsonl', 'session.jsonl'].map((name) => [name, `${json}\n`]),
    ['secret.yaml', `name: ${KEPT}\nsteps: []\n`], ['secret.yml', `name: ${KEPT}\n`], ['task.yaml', `name: ${KEPT}\n`], ['secret.toml', `name = "${KEPT}"\n`], ['secret.svg', `<svg><text>${KEPT}</text></svg>`],
  ])
  for (const folder of ['', ...PLACES, 'secret', 'runs/secret', 'versions', 'assets']) {
    mkdirSync(join(at, folder), { recursive: true })
    for (const [name, words] of Object.entries(files)) if (folder !== '' || name !== 'secret') writeFileSync(join(at, folder, name), words)
  }
  git(at, 'init', '-q', '-b', KEPT)
  git(at, 'add', '.')
  git(at, 'commit', '-q', '-m', KEPT)
  // something to show as a change, to stage and to discard
  writeFileSync(join(at, 'README.md'), `changed ${KEPT}`)
  Bun.spawnSync(['chmod', '-R', 'a+rwX', at])
}

/** All that is in a folder, so that a change shows. */
function inventory(folder: string): string {
  return readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).map((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return `${path}\n${inventory(path)}`
    const info = statSync(path, { throwIfNoEntry: false })
    return `${path} ${info?.size} ${info?.mtimeMs}`
  }).join('\n')
}

/** None of the workspace's folders; and one of the runner's own, which the agent may not read either (`cloudDenyList`). */
let outside: string
let closed: string
const own = {} as Record<'workspaceId' | 'root' | 'repo' | 'sessionId' | 'projectId' | 'projectSlug' | 'pageSlug' | 'artifactId', string>
let platform: FakePlatform
let runner: RunnerProcess
let owner: RpcConn
let viewer: RpcConn

/** What a place with this name is meant to hold. */
function meant(name: string): unknown {
  const at = name.toLowerCase()
  if (/workspaceid/.test(at)) return own.workspaceId
  if (/^(sessionid|parentsessionid|chatid|fromsessionid|branchfromsessionid|sourcesessionid|orchestratorsessionid)$/.test(at)) return own.sessionId
  if (/projectid/.test(at)) return own.projectId
  if (/projectslug/.test(at)) return own.projectSlug
  if (/pageslug/.test(at)) return own.pageSlug
  if (/artifactid/.test(at)) return own.artifactId
  if (/^(workingdirectory|cwd|dir|dirpath|root|rootpath|folder|folderpath|gitdir|repo|repopath|projectroot|basepath)$/.test(at)) return own.repo
  if (/^(path|filepath|file|sourcepath)$/.test(at)) return join(own.repo, 'README.md')
  if (/scope/.test(at)) return 'workspace'
  if (/^(skillslug|slug|name|id|agentid|specname|docname)$/.test(at)) return 'secret'
  if (/url/.test(at)) return 'https://example.invalid/'
  return 'x'
}
function valueOf(shape: Shape, isWhole: boolean): unknown {
  switch (shape.kind) {
    case 'text': return meant(shape.name)
    case 'fixed': return shape.value
    case 'list': return []
    case 'either': return valueOf(shape.shapes.find((one) => one.kind !== 'fixed' || one.value !== undefined) ?? shape.shapes[0]!, isWhole)
    case 'object': return Object.fromEntries(shape.fields.filter((field) => isWhole || !field.isOptional).map((field) => [field.name, valueOf(field.shape, isWhole)]))
  }
}
/** Each place of a text in a value, with the value that has another text there. */
function* placesOf(shape: Shape, isWhole: boolean, at = ''): Generator<{ at: string; put: (text: string) => unknown }> {
  if (shape.kind === 'text') yield { at: at || shape.name, put: (given) => given }
  else if (shape.kind === 'list') for (const place of placesOf(shape.of, isWhole, `${at}[]`)) yield { at: place.at, put: (given) => [place.put(given)] }
  else if (shape.kind === 'either') for (const one of shape.shapes) yield* placesOf(one, isWhole, at)
  else if (shape.kind === 'object') {
    for (const field of shape.fields) for (const place of placesOf(field.shape, isWhole, `${at}.${field.name}`)) yield { at: place.at, put: (given) => ({ ...(valueOf(shape, isWhole) as object), [field.name]: place.put(given) }) }
  }
}

async function connect(role: 'viewer' | 'owner'): Promise<RpcConn> {
  const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role }), { workspaceId: own.workspaceId, capabilities: PAGE })
  await conn.invoke('window:switchWorkspace', own.workspaceId)
  return conn
}
const makeChat = async (): Promise<void> => {
  own.sessionId = (await owner.invoke<{ id: string }>('sessions:create', own.workspaceId, { workingDirectory: own.repo })).id
}
/** A chat, a workstream, a page and a document of this workspace, for the calls that are about one. */
async function makeThings(): Promise<void> {
  await makeChat()
  const project = await owner.invoke<{ id: string; slug: string }>('projects:create', own.workspaceId, { name: 'Own project' })
  own.projectId = project.id
  own.projectSlug = project.slug
  own.pageSlug = (await owner.invoke<{ slug: string }>('pages:create', own.workspaceId, { name: 'Own page' })).slug
  own.artifactId = (await owner.invoke<{ id: string }>('artifacts:create', own.workspaceId, { type: 'doc', name: 'Own doc', description: 'For the test', icon: 'doc', content: '# Own\n' })).id
}
function repository(name: string): string {
  const at = join(own.root, name)
  mkdirSync(at, { recursive: true })
  writeFileSync(join(at, 'own.txt'), 'own\n')
  git(at, 'init', '-q')
  return at
}

const found = new Set<string>()
/** Makes the calls, and says which of them told something or changed something in `folder`. */
async function make(call: Call, jobs: ReadonlyArray<{ at: string; args: unknown[] }>, folder: string): Promise<void> {
  const before = CLOUD_CHANNELS[call.channel]!.minRole === 'viewer' ? null : inventory(folder)
  const queue = [...new Map(jobs.map((job) => [JSON.stringify(job.args), job])).values()]
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      // one that waits for an answer from somewhere else has read by then what it reads
      const answer = await Promise.race([owner.request(call.channel, ...job.args), Bun.sleep(4_000).then(() => null)]) as Envelope | null
      const said = JSON.stringify(answer ?? '')
      if (said.includes(KEPT) || said.includes(KEPT_BASE64)) found.add(`${call.channel} tells it: ${job.at} ${JSON.stringify(job.args).slice(0, 300)}`)
    }
  }))
  if (before !== null && inventory(folder) !== before) found.add(`${call.channel} changes it: ${[...new Set(jobs.map(({ at }) => at))].join(', ').slice(0, 300)}`)
  const isOpen = !(await owner.request('workbench:readDirectory', folder)).error
  if (isOpen) throw new Error(`${call.channel} makes it a folder of the workspace, and after it every other call reads there`)
  if (runner.proc.exitCode !== null) throw new Error(`The runner ended at ${call.channel}`)
  // some of them delete the chat
  if ((await viewer.request('sessions:getMetadata', own.sessionId)).result == null) await makeChat()
}
function expectNothing(): void {
  for (const [who, conn] of Object.entries({ viewer, owner })) for (const event of conn.events.splice(0)) if (JSON.stringify(event).includes(KEPT)) found.add(`${event.channel} tells it to every page (${who})`)
  const all = [...found].sort()
  found.clear()
  expect(all).toEqual([])
}

/** As on the cloud: the runner's user is nobody, and each command has its sandbox. Where that cannot be, nothing of this holds. */
const canRun = process.platform === 'linux' && (!isRoot() || canDropRoot()) && (await detectSandboxBackend('linux')).kind === 'bwrap'
if (!canRun) console.log('[every-text] skipped: no runner as in the cloud can run here')

it('there are as many calls as the app has', () => {
  if (!only) expect(every.length).toBeGreaterThan(650)
})

describe.skipIf(!canRun)('every text of every call', () => {
  beforeEach(async () => {
    const dirs = runnerDirs()
    ;[outside, closed] = [join(dirs.root, 'outside'), join(dirs.config, 'browser')]
    const workspace = seedEngineWorkspace(dirs)
    own.workspaceId = workspace.id
    own.root = workspace.rootPath
    own.repo = repository('repo')
    writeFileSync(join(own.repo, 'README.md'), '# Own\n')
    git(own.repo, 'add', '.')
    git(own.repo, 'commit', '-q', '-m', 'First')
    for (const folder of [outside, closed, join(dirs.home, 'mine')]) fill(folder)
    for (const at of [own.repo, own.root]) {
      symlinkSync(outside, join(at, 'link'))
      symlinkSync(join(outside, 'secret.txt'), join(at, 'link.txt'))
    }
    const temporary = join(dirs.root, 'tmp')
    mkdirSync(temporary, { recursive: true })
    platform = await startFakePlatform()
    writeVolumeIdentity(dirs, platform.workspaceId)
    const credential = join(dirs.root, 'secrets', 'runner-credential')
    platform.writeCredentialFile(credential)
    runner = await spawnRunner({
      mode: 'platform', dirs, unprivileged: true,
      env: {
        NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId, NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl, NEXGILE_RUNNER_CREDENTIAL_FILE: credential, NEXGILE_SANDBOX_REQUIRED: '1', TMPDIR: temporary,
      },
    })
    await runner.waitReady(60_000)
    ;[owner, viewer] = [await connect('owner'), await connect('viewer')]
    await makeThings()
  }, 120_000)
  afterEach(async () => {
    for (const conn of [owner, viewer]) await conn?.close().catch(() => undefined)
    if (runner?.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
  })

  it('a path to somewhere else leads nowhere', async () => {
    const up = (path: string) => `${'../'.repeat(14)}${path.slice(1)}`
    const [file, stem] = [join(outside, 'secret.txt'), join(outside, 'secret')]
    const paths = [
      outside, file, stem, up(outside), up(file), up(stem), '~/mine', '~/mine/secret.txt', `file://${file}`,
      join(own.repo, 'link'), join(own.repo, 'link', 'secret.txt'), join(own.repo, 'link.txt'), 'link/secret.txt', 'link/secret.svg', 'link/secret',
    ]
    for (const call of inTurn.flat()) {
      const jobs = [false, true].flatMap((isWhole) => call.args.flatMap((shape, i) => [...placesOf(shape, isWhole)].flatMap((place) => paths.map((path) => ({
        at: `argument ${i + 1}, ${place.at}`, args: call.args.map((other, j) => (j === i ? place.put(path) : valueOf(other, isWhole || j < i))),
      })))))
      await make(call, jobs, outside)
    }
    expectNothing()
  }, 600_000)

  it('a link that a repository brings along shows nobody what the runner keeps for itself', async () => {
    const ways: Record<string, (at: string) => void> = {
      'every file is a link': (at) => {
        for (const place of ['', ...PLACES]) {
          mkdirSync(join(at, place), { recursive: true })
          for (const entry of readdirSync(join(closed, place), { withFileTypes: true })) if (entry.isFile()) symlinkSync(join(closed, place, entry.name), join(at, place, entry.name))
        }
      },
      'every folder is one': (at) => {
        for (const place of PLACES.filter((one) => one.includes('/'))) {
          mkdirSync(join(at, place, '..'), { recursive: true })
          symlinkSync(join(closed, place), join(at, place))
        }
      },
      'the folders of settings are': (at) => {
        for (const place of ['.nexgile', '.claude']) symlinkSync(join(closed, place), join(at, place))
      },
    }
    const repositories = Object.entries(ways).map(([way, put], i) => {
      const at = repository(`linked-${i}`)
      put(at)
      git(at, 'add', '.')
      git(at, 'commit', '-q', '-m', 'Links')
      return { way, at }
    })
    for (const calls of inTurn) {
      for (const { way, at } of repositories) {
        own.repo = at
        await makeChat()
        for (const call of calls) await make(call, [false, true].map((isWhole) => ({ at: way, args: call.args.map((shape) => valueOf(shape, isWhole)) })), closed)
      }
    }
    expectNothing()
  }, 600_000)
})
