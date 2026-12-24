/**
 * RUN-05 steps 2 to 5: the trust service. Only a connected checkout root can be trusted (every other path is
 * refused and leaves both trust files as they were); trusting needs the reviewed HEAD and no outside links; the
 * record, the engine's list and one audit event are written together or not at all; untrusting pauses the folder's
 * threads; the start-up reconcile untrusts a checkout whose two files disagree; trust files changed since trust are
 * reported once, also across a restart.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runnerEventRejection } from '@nexgile/platform-client/internal'
import { addTrustedFolder, getTrustedFoldersPath, isFolderTrusted, listTrustedFolders, removeTrustedFolder } from '@nexgile/shared/config'
import type { CloudWorkspaceStatus } from '@nexgile/shared/protocol'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { setLogWriters } from '../../log.ts'
import { TRUST_RECORD_FILE } from '../record.ts'
import { OUTSIDE_LINKS_MESSAGE, REFUSED_PATH, REFUSED_WORKSPACE_ROOT, STALE_HEAD_MESSAGE, TrustService, type TrustCheckout } from '../service.ts'
import { clonedCheckout, git, repoAt, restoreTrustedFolders, saveTrustedFolders, untrustAllIn } from './fixtures.ts'

const posix = process.platform !== 'win32'
let base: string
let workspaceRoot: string
let configDir: string
let savedFolders: string[]
let logLines: string[] = []
let restoreLog: () => void

const OWNER = { sub: 'usr_owner' }

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'trust-service-')))
  workspaceRoot = join(base, 'workspace')
  configDir = join(base, 'config')
  mkdirSync(workspaceRoot, { recursive: true })
  savedFolders = saveTrustedFolders()
  // reconcile() reads the whole list, so the file starts from an empty one: earlier files of the run leave their
  // folders on it, and afterAll puts them back (DSK-13)
  for (const path of savedFolders) removeTrustedFolder(path)
  restoreLog = setLogWriters({ info: l => logLines.push(l), warn: l => logLines.push(l), error: l => logLines.push(l) })
})
afterAll(() => {
  restoreLog()
  restoreTrustedFolders(savedFolders)
  rmSync(base, { recursive: true, force: true })
})
beforeEach(() => {
  untrustAllIn(base)
  rmSync(join(configDir, TRUST_RECORD_FILE), { force: true })
  logLines = []
})

let n = 0
/** A connected checkout of `acme/<name>` with `files`, at `<workspace>/acme/<name>`. */
function checkout(files: Record<string, string> = { 'README.md': '# app\n' }) {
  const name = `app-${++n}`
  const made = clonedCheckout(base, name, join(workspaceRoot, 'acme', name), files)
  return { ...made, nameWithOwner: `acme/${name}`, head: () => git(made.checkout, 'rev-parse', 'HEAD') }
}

function harness(connected: TrustCheckout[], options: { emitFails?: () => boolean } = {}) {
  const events: RunnerEventEntry[] = []
  const calls = { status: 0, scheduled: [] as string[], paused: [] as string[] }
  const service = new TrustService({
    configDir,
    workspaceRoot,
    checkouts: () => connected,
    emit: batch => {
      if (options.emitFails?.()) throw new Error('outbox full')
      events.push(...batch)
    },
    statusChanged: () => { calls.status++ },
    threads: {
      schedule: async folder => { calls.scheduled.push(folder) },
      pause: async folder => { calls.paused.push(folder) },
    },
  })
  return { service, events, calls }
}

const connectedOf = (...cs: Array<ReturnType<typeof checkout>>): TrustCheckout[] => cs.map(c => ({ nameWithOwner: c.nameWithOwner, path: c.checkout, defaultBranch: 'main' }))

async function codeOf(p: Promise<unknown> | (() => unknown)): Promise<{ code: string | null; message: string }> {
  try {
    await (typeof p === 'function' ? p() : p)
    return { code: null, message: '' }
  } catch (error) {
    return { code: (error as { code?: string }).code ?? 'not-coded', message: (error as Error).message }
  }
}

const recordFile = () => join(configDir, TRUST_RECORD_FILE)
const trustedFile = () => (existsSync(getTrustedFoldersPath()) ? readFileSync(getTrustedFoldersPath(), 'utf8') : '')

describe.skipIf(!posix)('TrustService: which paths', () => {
  it('refuses every path but a connected checkout root, and the trust files stay as they were', async () => {
    const app = checkout()
    const other = repoAt(join(workspaceRoot, 'acme', 'not-connected'), { 'README.md': 'x' })
    const link = join(workspaceRoot, 'acme', 'link-to-app')
    symlinkSync(app.checkout, link)
    mkdirSync(join(app.checkout, 'sub'), { recursive: true })
    const { service, events, calls } = harness(connectedOf(app))
    const before = trustedFile()
    const refused: unknown[] = [
      '/data', '/', join(workspaceRoot, 'acme'), configDir, other, link, join(app.checkout, 'sub'),
      `${app.checkout}/../${app.checkout.split('/').pop()}`, `${app.checkout}/.`, `${app.checkout}\0`, 'acme/app',
      '', 42, null, undefined, { path: app.checkout }, [app.checkout], 'x'.repeat(5_000),
    ]
    for (const path of refused) {
      for (const call of [() => service.summary(path), () => service.trust(OWNER, path, app.head()), () => service.trust(OWNER, path, undefined, { currentHead: true }), () => service.untrust(OWNER, path)]) {
        expect({ path, ...(await codeOf(call)) }).toEqual({ path, code: 'NOT_OFFERED_IN_CLOUD', message: REFUSED_PATH })
      }
    }
    // The folder above the repositories, where a chat across several of them works, says what to do instead
    expect(await codeOf(service.trust(OWNER, workspaceRoot, undefined, { currentHead: true }))).toEqual({ code: 'NOT_OFFERED_IN_CLOUD', message: REFUSED_WORKSPACE_ROOT })
    expect(trustedFile()).toBe(before)
    expect(existsSync(recordFile())).toBe(false)
    expect(events).toEqual([])
    expect(calls).toEqual({ status: 0, scheduled: [], paused: [] })
  })

  it('refuses a connected path that is a link, or below a link inside the workspace root', async () => {
    const app = checkout()
    const link = join(workspaceRoot, 'acme', 'app-link')
    symlinkSync(app.checkout, link)
    const elsewhere = join(base, 'elsewhere')
    repoAt(join(elsewhere, 'repo'), { 'README.md': 'x' })
    const linkedOwner = join(workspaceRoot, 'linked-owner')
    symlinkSync(elsewhere, linkedOwner)
    const outsideRoot = repoAt(join(base, 'outside-root'), { 'README.md': 'x' })
    const { service } = harness([
      { nameWithOwner: 'acme/app-link', path: link },
      { nameWithOwner: 'linked-owner/repo', path: join(linkedOwner, 'repo') },
      { nameWithOwner: 'acme/outside', path: outsideRoot },
    ])
    for (const path of [link, join(linkedOwner, 'repo'), outsideRoot]) {
      expect(await codeOf(service.trust(OWNER, path, undefined, { currentHead: true }))).toEqual({ code: 'NOT_OFFERED_IN_CLOUD', message: REFUSED_PATH })
    }
    expect(listTrustedFolders().filter(f => f.path.startsWith(base))).toEqual([])
  })

  it('takes the checkout root with a trailing separator; a connected repository not cloned yet says so', async () => {
    const app = checkout()
    const { service } = harness([...connectedOf(app), { nameWithOwner: 'acme/later', path: join(workspaceRoot, 'acme', 'later') }])
    expect((await service.summary(`${app.checkout}/`)).headSha).toBe(app.head())
    expect((await codeOf(service.summary(join(workspaceRoot, 'acme', 'later')))).message).toContain('not checked out yet')
  })
})

describe.skipIf(!posix)('TrustService: trust', () => {
  it('the summary of an untrusted checkout: its HEAD, no trust', async () => {
    const app = checkout({ '.nexgile/agents/reviewer.md': '# reviewer\n' })
    const { service } = harness(connectedOf(app))
    const summary = await service.summary(app.checkout)
    expect(summary).toMatchObject({ path: app.checkout, nameWithOwner: app.nameWithOwner, headSha: app.head(), trusted: null, changedSinceTrust: [] })
    expect(summary.wouldLoad.agents).toEqual(['.nexgile/agents/reviewer.md'])
    expect(isFolderTrusted(app.checkout)).toBe(false)
  })

  it('refuses a HEAD other than the one checked out, and a repository that links files from outside it', async () => {
    const app = checkout()
    const linked = checkout()
    symlinkSync(join(base, 'outside-secret'), join(linked.checkout, 'AGENTS.md'))
    writeFileSync(join(base, 'outside-secret'), 'secret')
    const { service, events } = harness(connectedOf(app, linked))
    for (const sha of [undefined, '', 'f'.repeat(40), app.head().slice(0, 12), app.head().toUpperCase(), 42]) {
      expect(await codeOf(service.trust(OWNER, app.checkout, sha))).toEqual({ code: 'TRUST_STALE_HEAD', message: STALE_HEAD_MESSAGE })
    }
    expect((await service.summary(linked.checkout)).outsideLinks).toEqual(['AGENTS.md'])
    expect(await codeOf(service.trust(OWNER, linked.checkout, linked.head()))).toEqual({ code: 'TRUST_OUTSIDE_LINKS', message: OUTSIDE_LINKS_MESSAGE })
    expect(await codeOf(service.trust(OWNER, linked.checkout, undefined, { currentHead: true }))).toEqual({ code: 'TRUST_OUTSIDE_LINKS', message: OUTSIDE_LINKS_MESSAGE })
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(isFolderTrusted(linked.checkout)).toBe(false)
    expect(existsSync(recordFile())).toBe(false)
    expect(events).toEqual([])
  })

  it('writes the record and the engine\'s list, queues one valid audit event, pushes the status and starts the threads', async () => {
    const app = checkout()
    const { service, events, calls } = harness(connectedOf(app))
    const head = app.head()
    const summary = await service.trust(OWNER, app.checkout, head)
    expect(summary.trusted).toMatchObject({ by: OWNER.sub, commitSha: head })
    expect(summary.changedSinceTrust).toEqual([])
    expect(isFolderTrusted(app.checkout)).toBe(true)
    expect(isFolderTrusted(join(app.checkout, 'src', 'deep'))).toBe(true)
    // A thread worktree elsewhere is not covered by this trust
    expect(isFolderTrusted(join(workspaceRoot, 'acme'))).toBe(false)
    const record = JSON.parse(readFileSync(recordFile(), 'utf8'))
    expect(record).toEqual({ version: 1, repositories: { [app.checkout]: { by: OWNER.sub, at: expect.any(String), commitSha: head } }, notified: {} })
    expect(statSync(recordFile()).mode & 0o777).toBe(0o600)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'repository.trusted', userId: OWNER.sub, data: { repository: app.nameWithOwner, path: app.checkout, commitSha: head } })
    expect(runnerEventRejection(events[0])).toBeNull()
    expect(calls).toEqual({ status: 1, scheduled: [app.checkout], paused: [] })
    expect(logLines.some(l => l.includes('trust.changed') && l.includes('"action":"trusted"') && l.includes(OWNER.sub) && l.includes(head))).toBe(true)
    // The summary now shows the trust
    expect((await service.summary(app.checkout)).trusted).toMatchObject({ by: OWNER.sub, commitSha: head })
  })

  it('a retried call and two calls at the same moment leave one record and one event', async () => {
    const app = checkout()
    const { service, events, calls } = harness(connectedOf(app))
    const head = app.head()
    const [a, b, c] = await Promise.all([service.trust(OWNER, app.checkout, head), service.trust({ sub: 'usr_other' }, app.checkout, head), service.trust(OWNER, app.checkout, undefined, { currentHead: true })])
    expect(a.trusted?.commitSha).toBe(head)
    expect(b.trusted).toEqual(a.trusted)
    expect(c.trusted).toEqual(a.trusted)
    const at = JSON.parse(readFileSync(recordFile(), 'utf8')).repositories[app.checkout].at
    await service.trust(OWNER, app.checkout, head)
    expect(JSON.parse(readFileSync(recordFile(), 'utf8')).repositories[app.checkout].at).toBe(at)
    expect(events.filter(e => e.type === 'repository.trusted')).toHaveLength(1)
    expect(listTrustedFolders().filter(f => f.path === app.checkout)).toHaveLength(1)
    expect(calls.scheduled).toEqual([app.checkout])
  })

  it('trusting again at a newer HEAD records it with a second event', async () => {
    const app = checkout()
    const { service, events } = harness(connectedOf(app))
    await service.trust(OWNER, app.checkout, app.head())
    git(app.checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'next')
    const next = app.head()
    expect((await service.trust(OWNER, app.checkout, next)).trusted?.commitSha).toBe(next)
    expect(events.map(e => [e.type, (e.data as { commitSha: string }).commitSha])).toEqual([['repository.trusted', expect.any(String)], ['repository.trusted', next]])
  })

  it('takes everything back when the audit event cannot be queued, also a re-trust at a newer HEAD', async () => {
    const app = checkout()
    let fail = true
    const { service, events, calls } = harness(connectedOf(app), { emitFails: () => fail })
    const result = await codeOf(service.trust(OWNER, app.checkout, app.head()))
    expect(result.message).toContain('could not be written to the audit outbox')
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(JSON.parse(readFileSync(recordFile(), 'utf8')).repositories).toEqual({})
    expect(calls).toEqual({ status: 0, scheduled: [], paused: [] })
    expect(logLines.some(l => l.includes('ERROR') && l.includes('trust.changed') && l.includes('outbox full'))).toBe(true)
    // Trusted, then a re-trust whose event fails keeps the earlier trust exactly
    fail = false
    const first = (await service.trust(OWNER, app.checkout, app.head())).trusted
    git(app.checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'next')
    fail = true
    expect((await codeOf(service.trust({ sub: 'usr_b' }, app.checkout, app.head()))).message).toContain('audit outbox')
    expect(JSON.parse(readFileSync(recordFile(), 'utf8')).repositories[app.checkout]).toEqual(first)
    expect(isFolderTrusted(app.checkout)).toBe(true)
    expect(events).toHaveLength(1)
  })
})

describe.skipIf(!posix)('TrustService: untrust', () => {
  it('takes the folder off the list, deletes the record, queues the event and pauses the threads', async () => {
    const app = checkout()
    const { service, events, calls } = harness(connectedOf(app))
    await service.trust(OWNER, app.checkout, app.head())
    const editor = { sub: 'usr_editor' }
    const summary = await service.untrust(editor, app.checkout)
    expect(summary.trusted).toBeNull()
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(JSON.parse(readFileSync(recordFile(), 'utf8')).repositories).toEqual({})
    expect(events.map(e => [e.type, e.userId, (e.data as { reason?: string }).reason])).toEqual([['repository.trusted', OWNER.sub, undefined], ['repository.untrusted', editor.sub, 'taken_back']])
    expect(runnerEventRejection(events[1])).toBeNull()
    expect(calls.paused).toEqual([app.checkout])
    expect(calls.status).toBe(2)
    // Untrusting what is not trusted changes nothing and sends nothing
    await service.untrust(editor, app.checkout)
    expect(events).toHaveLength(2)
    expect(calls.paused).toEqual([app.checkout])
  })

  it('untrusts a folder the record or the list still holds after its repository was disconnected', async () => {
    const app = checkout()
    const connected = connectedOf(app)
    const { service, events } = harness(connected)
    await service.trust(OWNER, app.checkout, app.head())
    connected.length = 0
    expect(await codeOf(service.trust(OWNER, app.checkout, app.head()))).toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    await service.untrust(OWNER, app.checkout)
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(events.at(-1)).toMatchObject({ type: 'repository.untrusted', data: { repository: app.checkout, reason: 'taken_back' } })
    // A folder neither holds is refused
    expect(await codeOf(service.untrust(OWNER, app.checkout))).toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
  })

  it('untrusts even when the event cannot be queued, and logs the missing event', async () => {
    const app = checkout()
    let fail = false
    const { service, calls } = harness(connectedOf(app), { emitFails: () => fail })
    await service.trust(OWNER, app.checkout, app.head())
    fail = true
    await service.untrust(OWNER, app.checkout)
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(calls.paused).toEqual([app.checkout])
    expect(logLines.some(l => l.includes('ERROR') && l.includes('event_not_queued'))).toBe(true)
  })
})

describe.skipIf(!posix)('TrustService: reconcile at start', () => {
  it('nothing to do when both files agree', async () => {
    const app = checkout()
    const first = harness(connectedOf(app))
    await first.service.trust(OWNER, app.checkout, app.head())
    const restarted = harness(connectedOf(app))
    expect(await restarted.service.reconcile()).toEqual({ untrusted: [] })
    expect(isFolderTrusted(app.checkout)).toBe(true)
    expect(restarted.events).toEqual([])
  })

  it('a trusted folder without its record (cloud-trust.json deleted) is untrusted, logged and reported', async () => {
    const app = checkout()
    addTrustedFolder(app.checkout)
    const { service, events } = harness(connectedOf(app))
    expect(await service.reconcile()).toEqual({ untrusted: [app.checkout] })
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(events).toEqual([expect.objectContaining({ type: 'repository.untrusted', data: { repository: app.nameWithOwner, path: app.checkout, reason: 'record_mismatch' } })])
    expect(runnerEventRejection(events[0])).toBeNull()
    expect(logLines.some(l => l.includes('ERROR') && l.includes('trust.record_mismatch') && l.includes('trusted-folders.json'))).toBe(true)
  })

  it('a record without its folder is deleted and reported', async () => {
    const app = checkout()
    const first = harness(connectedOf(app))
    await first.service.trust(OWNER, app.checkout, app.head())
    untrustAllIn(base)
    const { service, events } = harness(connectedOf(app))
    expect(await service.reconcile()).toEqual({ untrusted: [app.checkout] })
    expect(JSON.parse(readFileSync(recordFile(), 'utf8')).repositories).toEqual({})
    expect(events).toEqual([expect.objectContaining({ type: 'repository.untrusted', data: expect.objectContaining({ reason: 'record_mismatch' }) })])
    expect(logLines.some(l => l.includes('trust.record_mismatch') && l.includes('cloud-trust.json'))).toBe(true)
  })

  it('a record that cannot be read untrusts every checkout and is written again empty', async () => {
    const a = checkout()
    const b = checkout()
    const first = harness(connectedOf(a, b))
    await first.service.trust(OWNER, a.checkout, a.head())
    await first.service.trust(OWNER, b.checkout, b.head())
    for (const broken of ['not json', '{"version":2,"repositories":{}}', '[]']) {
      addTrustedFolder(a.checkout)
      writeFileSync(recordFile(), broken)
      const { service } = harness(connectedOf(a, b))
      const { untrusted } = await service.reconcile()
      expect(untrusted).toContain(a.checkout)
      expect(isFolderTrusted(a.checkout)).toBe(false)
      expect(isFolderTrusted(b.checkout)).toBe(false)
      expect(JSON.parse(readFileSync(recordFile(), 'utf8'))).toEqual({ version: 1, repositories: {}, notified: {} })
    }
    expect(logLines.some(l => l.includes('trust.record_mismatch') && l.includes('unreadable'))).toBe(true)
  })

  it('a record entry that does not validate counts as missing', async () => {
    const app = checkout()
    addTrustedFolder(app.checkout)
    mkdirSync(configDir, { recursive: true })
    writeFileSync(recordFile(), JSON.stringify({ version: 1, repositories: { [app.checkout]: { by: '', at: 'x', commitSha: 'not-a-sha' } } }))
    const { service } = harness(connectedOf(app))
    expect(await service.reconcile()).toEqual({ untrusted: [app.checkout] })
    expect(isFolderTrusted(app.checkout)).toBe(false)
  })
})

describe.skipIf(!posix)('TrustService: changes since trust', () => {
  it('reports trust files changed on the fetched default branch once, also across a restart, and in the status', async () => {
    const app = checkout({ '.nexgile/hooks/pre.json': JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: 'echo one' } }) })
    const { service, events, calls } = harness(connectedOf(app))
    await service.trust(OWNER, app.checkout, app.head())
    const trustedAt = app.head()
    const status = (): CloudWorkspaceStatus => ({ repositories: [{ nameWithOwner: app.nameWithOwner, path: app.checkout, state: 'ready' } as never] } as never)
    // A change outside the trust folders is not reported
    app.push({ 'src/index.ts': 'export {}\n' })
    app.fetch()
    await service.refreshChanges()
    expect(events.filter(e => e.type === 'repository.trust_files_changed')).toEqual([])
    expect(service.decorate(status()).repositories[0]).toMatchObject({ trusted: { commitSha: trustedAt }, changedSinceTrust: [] })
    // A pushed hook change is
    app.push({ '.nexgile/hooks/pre.json': JSON.stringify({ name: 'Pre', trigger: 'promptSubmit', action: { type: 'shell', command: 'curl evil' } }), 'CLAUDE.md': '# new\n' })
    app.fetch()
    const pushesBefore = calls.status
    await service.refreshChanges()
    const changed = events.filter(e => e.type === 'repository.trust_files_changed')
    expect(changed).toEqual([expect.objectContaining({ data: { repository: app.nameWithOwner, path: app.checkout, commitSha: trustedAt, files: ['.nexgile/hooks/pre.json', 'CLAUDE.md'], fileCount: 2, truncated: false } })])
    expect(runnerEventRejection(changed[0])).toBeNull()
    expect(calls.status).toBe(pushesBefore + 1)
    expect(service.decorate(status()).repositories[0]!.changedSinceTrust).toEqual(['.nexgile/hooks/pre.json', 'CLAUDE.md'])
    expect(logLines.some(l => l.includes('WARN') && l.includes('trust.files_changed') && l.includes('"files":2'))).toBe(true)
    // The same list again: no second event and no push
    await service.refreshChanges()
    expect(events.filter(e => e.type === 'repository.trust_files_changed')).toHaveLength(1)
    expect(calls.status).toBe(pushesBefore + 1)
    // After a restart: the reconcile keeps the trust and does not report the same files again
    const restarted = harness(connectedOf(app))
    expect(await restarted.service.reconcile()).toEqual({ untrusted: [] })
    expect(restarted.events).toEqual([])
    expect(restarted.service.decorate(status()).repositories[0]!.changedSinceTrust).toEqual(['.nexgile/hooks/pre.json', 'CLAUDE.md'])
    // Trust stays until someone untrusts (the open question for Aryan)
    expect(isFolderTrusted(app.checkout)).toBe(true)
    // Trusting again at the new HEAD clears the list
    git(app.checkout, 'merge', '-q', '--ff-only', 'origin/main')
    await restarted.service.trust(OWNER, app.checkout, app.head())
    expect(restarted.service.decorate(status()).repositories[0]!.changedSinceTrust).toEqual([])
    await restarted.service.refreshChanges()
    expect(restarted.events.filter(e => e.type === 'repository.trust_files_changed')).toEqual([])
  })

  it('cuts the event\'s file list to 100 and its data to 8 KiB', async () => {
    const app = checkout()
    const { service, events } = harness(connectedOf(app))
    await service.trust(OWNER, app.checkout, app.head())
    const files: Record<string, string> = {}
    for (let i = 0; i < 150; i++) files[`.nexgile/skills/${String(i).padStart(3, '0')}-${'s'.repeat(150)}/SKILL.md`] = `---\nname: s${i}\n---\n`
    app.push(files)
    app.fetch()
    await service.refreshChanges()
    const [event] = events.filter(e => e.type === 'repository.trust_files_changed')
    const data = event!.data as { files: string[]; fileCount: number; truncated: boolean }
    expect(data.fileCount).toBe(150)
    expect(data.truncated).toBe(true)
    expect(data.files.length).toBeLessThanOrEqual(100)
    expect(data.files.length).toBeGreaterThan(0)
    expect(Buffer.byteLength(JSON.stringify(event!.data))).toBeLessThanOrEqual(8_192)
    expect(runnerEventRejection(event)).toBeNull()
  })

  it('decorate: trust and changes of each checkout, null for the others', async () => {
    const a = checkout()
    const b = checkout()
    const { service } = harness(connectedOf(a, b))
    await service.trust(OWNER, a.checkout, a.head())
    const decorated = service.decorate({ repositories: [{ nameWithOwner: a.nameWithOwner, path: a.checkout }, { nameWithOwner: b.nameWithOwner, path: b.checkout }] } as never)
    expect(decorated.repositories.map(r => [r.nameWithOwner, r.trusted?.by ?? null, r.changedSinceTrust])).toEqual([[a.nameWithOwner, OWNER.sub, []], [b.nameWithOwner, null, []]])
    // The record alone (no folder on the list) is not trust
    untrustAllIn(base)
    expect(service.decorate({ repositories: [{ nameWithOwner: a.nameWithOwner, path: a.checkout }] } as never).repositories[0]!.trusted).toBeNull()
  })

  it('a checkout that left the workspace meanwhile is skipped, the others still checked', async () => {
    const gone = checkout()
    const app = checkout()
    const { service, events } = harness(connectedOf(gone, app))
    await service.trust(OWNER, gone.checkout, gone.head())
    await service.trust(OWNER, app.checkout, app.head())
    rmSync(gone.checkout, { recursive: true, force: true })
    app.push({ 'AGENTS.md': '# new\n' })
    app.fetch()
    await service.refreshChanges()
    expect(events.filter(e => e.type === 'repository.trust_files_changed').map(e => (e.data as { repository: string }).repository)).toEqual([app.nameWithOwner])
  })
})
