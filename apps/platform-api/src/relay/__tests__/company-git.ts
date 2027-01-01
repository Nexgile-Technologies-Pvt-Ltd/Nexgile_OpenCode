/**
 * The Git servers of a company's network for git-relay-program.integration.ts (RPO-9, #983), in a process of their own: a GitLab, a Bitbucket
 * Data Center below a path of its host, and a server that has Git and nothing else. Each is behind a front with a certificate of the
 * company's own, which writes down who asked for what, and can be cut, send somebody elsewhere, or answer what no Git server should.
 * `bun company-git.ts <token>`.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitEnv } from '../../../../../infra/dev/fake-github/repos.ts'
import { bitbucketServerDelivery } from '../../../test/fakes/bitbucket-webhook.ts'
import { createFakeBitbucketServer } from '../../../test/fakes/fake-bitbucket-server.ts'
import { createFakeGitLab, gitlabWebhook } from '../../../test/fakes/fake-gitlab.ts'
import { FakeGitRepository } from '../../../test/fakes/git-repository.ts'
import { serveSources } from '../../../test/fakes/source-server.ts'
import { createRunnerCa } from '../../modules/runners/providers/runner-ca.ts'

export type ServerName = 'gitlab' | 'bitbucket' | 'plain'
export interface Started {
  /** The address of each, as people in the network open it. */
  addresses: Record<ServerName, string>
  /** A host that nothing may be sent to. */
  elsewhere: string
  certificate: string
}
export interface SeenThere {
  method: string
  path: string
  agent: string
  /** The kind of its credential, and whether it is the right one. */
  signIn: string | null
  isKnown: boolean
}
export type Fault =
  /** The connection ends after so many bytes of the answer. */
  | { cut: number }
  | { redirect: string }
  /** An answer with this text; `CREDENTIAL` in it is what the request signed in with. */
  | { status: number; type: string; text: string; headers?: Record<string, string> }
  /** An answer that never ends. */
  | { endless: string }
  /** Answers after a while. */
  | { slowMs: number }
/** What a test asks for; each answers with JSON. */
export type Ask =
  /** A commit on a branch: its id. */
  | { do: 'commit'; server: ServerName; repository: string; branch: string; files: Record<string, string> }
  | { do: 'head'; server: ServerName; repository: string; branch: string }
  /** The requests since the last question. */
  | { do: 'seen'; server: ServerName }
  /** The next so many requests to such a path are answered in this way. */
  | { do: 'fault'; server: ServerName; path: string; fault: Fault; times?: number }
  | { do: 'faults'; none: true }
  /** Merge requests and pull requests: `source > target: title`. */
  | { do: 'requests'; server: 'gitlab' | 'bitbucket'; repository: string }
  /** A new merge request with these files on a branch of its own: its number. */
  | { do: 'open'; server: 'gitlab' | 'bitbucket'; repository: string; branch: string; files: Record<string, string> }
  /** What the server has of a merge request (PRQ-3): `Commented`. */
  | { do: 'commented'; server: 'gitlab' | 'bitbucket'; repository: string; number: number }
  /** A person of the company answers under a comment: the number of the answer. */
  | { do: 'answer'; server: 'gitlab' | 'bitbucket'; repository: string; number: number; comment: number; text: string }
  /** The server tells the relay of a push: the status of its answer. */
  | { do: 'tell'; server: 'gitlab' | 'bitbucket'; repository: string; to: string; secret: string; before: string; after: string }
  /** A branch with this many megabytes that cannot be made smaller: its commit. */
  | { do: 'fill'; server: ServerName; repository: string; branch: string; megabytes: number }
  | { do: 'elsewhere' }
  /** An account of GitLab with this address and this key for signing (PRQ-7). */
  | { do: 'signer'; email: string; key: string }

export interface Commented {
  /** Beside the lines: where each stands, and what its line says. */
  placed: Array<{ path: string; line: number | null; text: string | null; body: string; isResolved: boolean; answers: string[]; signs: string[] }>
  said: string[]
  /** The checks of the newest commit, the oldest first. */
  checks: Array<{ name: string; state: string }>
}

/** The repositories of each, and their numbers. */
export const REPOSITORIES = { gitlab: { 'plant/control': 7, 'plant/read-me': 8, 'plant/pay': 9 }, bitbucket: { 'LINE/robot': 0, 'LINE/pay': 0 }, plain: { 'srv/tools': 0, 'srv/pay': 0 } } as const

if (import.meta.main) {
  const [token] = process.argv.slice(2) as [string]
  const { certPem: cert, keyPem: key } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
  const root = mkdtempSync(join(tmpdir(), 'company-git-'))
  process.on('exit', () => rmSync(root, { recursive: true, force: true }))

  const fronts = new Map<ServerName, { seen: SeenThere[]; faults: Array<{ path: RegExp; fault: Fault; times: number }>; answer(req: Request): Promise<Response> | Response }>()
  const signedIn = (req: Request): { kind: string | null; value: string } => {
    const own = req.headers.get('private-token')
    if (own) return { kind: 'private-token', value: own }
    const [kind, value = ''] = (req.headers.get('authorization') ?? '').split(' ')
    return { kind: kind ? kind.toLowerCase() : null, value: kind?.toLowerCase() === 'basic' ? Buffer.from(value, 'base64').toString().replace(/^[^:]*:/, '') : value }
  }
  /** An address with the company's certificate, whose requests are written down before `answer` sees them. */
  const front = (name: ServerName): string => {
    fronts.set(name, { seen: [], faults: [], answer: () => new Response('not yet', { status: 503 }) })
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      idleTimeout: 120,
      maxRequestBodySize: 4 * 1024 ** 3,
      tls: { cert, key },
      async fetch(req) {
        const { seen, faults, answer } = fronts.get(name)!
        const url = new URL(req.url)
        const from = signedIn(req)
        seen.push({ method: req.method, path: url.pathname + url.search, agent: req.headers.get('user-agent') ?? '', signIn: from.kind, isKnown: from.value === token })
        const planned = faults.find((f) => f.times > 0 && f.path.test(url.pathname + url.search))
        if (!planned) return answer(req)
        planned.times--
        const { fault } = planned
        if ('redirect' in fault) return new Response(null, { status: 302, headers: { location: fault.redirect } })
        if ('status' in fault) return new Response(fault.text.replaceAll('CREDENTIAL', from.value), { status: fault.status, headers: { 'content-type': fault.type, ...fault.headers } })
        if ('endless' in fault) return new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(randomBytes(64 * 1024))) }), { headers: { 'content-type': fault.endless } })
        if ('slowMs' in fault) {
          await Bun.sleep(fault.slowMs)
          return answer(req)
        }
        const whole = await answer(req)
        return new Response(whole.body && cutAfter(whole.body, fault.cut), { status: whole.status, headers: whole.headers })
      },
    })
    return `https://localhost:${server.port}`
  }
  function cutAfter(body: ReadableStream<Uint8Array>, bytes: number): ReadableStream<Uint8Array> {
    const reader = body.getReader()
    let left = bytes
    return new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read()
        if (done) return controller.close()
        const part = value.subarray(0, left)
        left -= part.byteLength
        if (part.byteLength > 0) controller.enqueue(part)
        if (left > 0) return
        await reader.cancel()
        controller.error(new Error('cut'))
      },
    })
  }
  /** The same request to a server of this process that speaks HTTP. */
  const passTo = (address: string, headers: Record<string, string> = {}) => async (req: Request) => {
    const { pathname, search } = new URL(req.url)
    const sent = new Headers(req.headers)
    for (const [name, value] of Object.entries(headers)) sent.set(name, value)
    return fetch(`${address}${pathname}${search}`, { method: req.method, headers: sent, redirect: 'manual', decompress: false, ...(req.body ? { body: await req.arrayBuffer() } : {}) })
  }

  // ── a GitLab ───────────────────────────────────────────────────────────────
  const gitlabAddress = front('gitlab')
  const gitlab = createFakeGitLab({ baseUrl: gitlabAddress })
  gitlab.addGroup({ id: 70, fullPath: 'plant' })
  for (const [name, id] of Object.entries(REPOSITORIES.gitlab)) {
    gitlab.addProject({ id, path: name.replace('plant/', ''), groupId: 70 })
    gitlab.seedRepository(id, { 'README.md': `# ${name}\n` })
  }
  gitlab.addToken(token, { kind: 'group', targetId: 70, scopes: ['api', 'read_repository', 'write_repository'] })
  fronts.get('gitlab')!.answer = passTo(`http://127.0.0.1:${gitlab.port}`)

  // ── a Bitbucket Data Center ────────────────────────────────────────────────
  const bitbucketHost = front('bitbucket')
  const bitbucket = createFakeBitbucketServer({ host: new URL(bitbucketHost).host, basePath: '/code' })
  const lines = Object.fromEntries(Object.keys(REPOSITORIES.bitbucket).map((name) => {
    const made = bitbucket.repository(name)
    made.write('main', { 'README.md': `# ${name}\n` })
    return [name, made]
  }))
  bitbucket.token(token, { kind: 'project', target: 'LINE', permission: 'write' })
  const served = await serveSources([bitbucket])
  fronts.get('bitbucket')!.answer = passTo(served.url, { 'x-fake-host': new URL(bitbucketHost).host })

  // ── a server with Git and nothing else ─────────────────────────────────────
  const plainAddress = `${front('plain')}/git`
  const plain = Object.fromEntries(Object.keys(REPOSITORIES.plain).map((name) => {
    const made = new FakeGitRepository(join(root, `${name}.git`))
    made.write('main', { 'README.md': `# ${name}\n` })
    return [name, made]
  }))
  fronts.get('plain')!.answer = (req) => {
    if (signedIn(req).value !== token) return new Response('Sign in\n', { status: 401, headers: { 'www-authenticate': 'Basic realm="git"' } })
    return backend(req, root, new URL(req.url).pathname.replace(/^\/git/, ''))
  }

  const dirOf = (server: ServerName, name: string): string => (server === 'plain' ? plain[name]!.dir : server === 'bitbucket' ? lines[name]!.git.dir : gitlab.repositoryPath(REPOSITORIES.gitlab[name as 'plant/control']))
  const run = (dir: string, args: string[], input?: string | Uint8Array): string => {
    const r = spawnSync('git', args, { cwd: dir, env: gitEnv({ GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.test', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.test' }), input, maxBuffer: 64 * 1024 * 1024 })
    if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.toString()}`)
    return r.stdout.toString().trim()
  }
  const headOf = (dir: string, branch: string): string | null => {
    const r = spawnSync('git', ['rev-parse', '--verify', '-q', `refs/heads/${branch}`], { cwd: dir, env: gitEnv() })
    return r.status === 0 ? r.stdout.toString().trim() : null
  }
  /** One commit with these files besides those of the branch, or of the main one. */
  const commit = (dir: string, branch: string, files: Array<[string, string | Uint8Array]>): string => {
    const parent = headOf(dir, branch) ?? headOf(dir, 'main')
    const kept = parent ? run(dir, ['ls-tree', parent]).split('\n').filter((line) => line && !files.some(([name]) => line.endsWith(`\t${name}`))) : []
    const tree = run(dir, ['mktree'], [...kept, ...files.map(([name, content]) => `100644 blob ${run(dir, ['hash-object', '-w', '--stdin'], content)}\t${name}`)].join('\n') + '\n')
    const sha = run(dir, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', `Writes ${files.map(([name]) => name).slice(0, 3).join(', ')}`])
    run(dir, ['update-ref', `refs/heads/${branch}`, sha])
    return sha
  }

  let asksElsewhere = 0
  const elsewhere = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { cert, key }, fetch: () => new Response(`${++asksElsewhere}`) })
  const done: { [K in Ask['do']]: (ask: Extract<Ask, { do: K }>) => unknown } = {
    commit: ({ server, repository, branch, files }) => commit(dirOf(server, repository), branch, Object.entries(files)),
    head: ({ server, repository, branch }) => headOf(dirOf(server, repository), branch),
    seen: ({ server }) => fronts.get(server)!.seen.splice(0),
    fault: ({ server, path, fault, times = 1 }) => void fronts.get(server)!.faults.push({ path: new RegExp(path), fault, times }),
    faults: () => fronts.forEach((f) => (f.faults.length = 0)),
    requests: ({ server, repository }) =>
      server === 'gitlab'
        ? gitlab.mergeRequests(REPOSITORIES.gitlab[repository as 'plant/control']).map((m) => `${m.sourceBranch} > ${m.targetBranch}: ${m.title}`)
        : lines[repository]!.pullRequests.map((p) => `${p.source} > ${p.target}: ${p.title}`),
    open({ server, repository, branch, files }) {
      commit(dirOf(server, repository), branch, Object.entries(files))
      return server === 'gitlab'
        ? gitlab.openMergeRequest(REPOSITORIES.gitlab[repository as 'plant/control'], { source: branch, title: `The branch ${branch}` }).iid
        : lines[repository]!.pullRequest({ source: branch, title: `The branch ${branch}` }).id
    },
    commented({ server, repository, number }): Commented {
      if (server === 'gitlab') {
        const id = REPOSITORIES.gitlab[repository as 'plant/control']
        const mr = gitlab.mergeRequest(id, number)
        const sha = headOf(gitlab.repositoryPath(id), mr.sourceBranch)
        return {
          placed: mr.discussions.flatMap(({ notes: [first, ...answers] }) => (first?.position ? [{ path: first.position.path, line: first.position.line ?? null, text: first.position.text ?? null, body: first.body, isResolved: first.resolved === true, answers: answers.map((a) => a.body), signs: [first, ...answers].flatMap((x) => x.emojis ?? []) }] : [])),
          said: mr.discussions.flatMap((d) => (d.notes[0]?.position ? [] : d.notes.map((x) => x.body))),
          checks: gitlab.statuses(id).filter((x) => x.sha === sha).map((x) => ({ name: x.name, state: x.status })),
        }
      }
      const its = lines[repository]!
      const pr = its.pullRequests.find((x) => x.id === number)!
      return {
        placed: pr.comments.flatMap((c) => (c.anchor ? [{ path: c.anchor.path, line: c.spot?.line ?? null, text: c.spot?.text ?? null, body: c.text, isResolved: c.resolved === true, answers: c.answers.map((a) => a.text), signs: [c, ...c.answers].flatMap((x) => x.reactions ?? []) }] : [])),
        said: pr.comments.filter((c) => !c.anchor).map((c) => c.text),
        checks: its.builds(its.git.head(pr.source)!).map((b) => ({ name: b.name, state: b.state })),
      }
    },
    answer({ server, repository, number, comment, text }) {
      if (server === 'gitlab') return gitlab.answerNote(REPOSITORIES.gitlab[repository as 'plant/control'], number, comment, { body: text, author: 'ada', authorId: 31 })
      const its = lines[repository]!
      return its.comment(number, text, bitbucket.user('ada'), { answers: its.pullRequests.find((x) => x.id === number)!.comments.find((c) => c.id === comment)! }).id
    },
    async tell({ server, repository, to, secret, before, after }) {
      const { headers, body } = server === 'gitlab'
        ? (({ event, body: said }) => gitlabWebhook({ event, body: said, secretToken: secret, instance: gitlabAddress }))(gitlab.pushHook(REPOSITORIES.gitlab[repository as 'plant/control'], 'refs/heads/main', before, after))
        : bitbucketServerDelivery(secret, 'repo:refs_changed', lines[repository]!.event({ changes: [{ name: 'refs/heads/main', before, after }] }))
      return (await fetch(to, { method: 'POST', headers, body })).status
    },
    fill({ server, repository, branch, megabytes }) {
      const files = Array.from({ length: Math.ceil(megabytes / 8) }, (_, i): [string, Uint8Array] => [`part-${String(i).padStart(4, '0')}.bin`, new Uint8Array(randomBytes(Math.min(8, megabytes - i * 8) * 1024 * 1024))])
      const dir = dirOf(server, repository)
      // no time is spent on making random bytes smaller, so that what is measured is the way
      for (const [name, value] of [['core.compression', '0'], ['core.bigFileThreshold', '1m']] as const) run(dir, ['config', name, value])
      return commit(dir, branch, files)
    },
    elsewhere: () => asksElsewhere,
    signer({ email, key: signingKey }) {
      gitlab.people.add({ id: 610, login: 'signer', name: 'Signer', email }).signingKeys.add(signingKey)
    },
  }
  process.on('message', async ({ id, ask }: { id: number; ask: Ask }) => {
    const answer = await Promise.resolve().then(() => (done[ask.do] as (a: Ask) => unknown)(ask)).catch((err: Error) => ({ wrong: err.message }))
    process.send!({ id, answer: answer ?? null })
  })
  const started: Started = { addresses: { gitlab: gitlabAddress, bitbucket: bitbucket.baseUrl, plain: plainAddress }, elsewhere: `https://localhost:${elsewhere.port}`, certificate: cert }
  process.send!({ id: 0, answer: started })
}

/** `git http-backend` for one request, whose pack is never whole in memory. */
async function backend(req: Request, root: string, path: string): Promise<Response> {
  const child = Bun.spawn(['git', 'http-backend'], {
    stdio: [req.body ?? 'ignore', 'pipe', 'inherit'],
    env: gitEnv({
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: '1',
      PATH_INFO: path,
      REQUEST_METHOD: req.method,
      QUERY_STRING: new URL(req.url).search.slice(1),
      CONTENT_TYPE: req.headers.get('content-type') ?? '',
      REMOTE_USER: 'relay',
      REMOTE_ADDR: '127.0.0.1',
      SERVER_PROTOCOL: 'HTTP/1.1',
      ...(req.headers.get('content-length') ? { CONTENT_LENGTH: req.headers.get('content-length')! } : {}),
      ...(req.headers.get('git-protocol') ? { GIT_PROTOCOL: req.headers.get('git-protocol')! } : {}),
      ...(req.headers.get('content-encoding') ? { HTTP_CONTENT_ENCODING: req.headers.get('content-encoding')! } : {}),
    }),
  })
  const reader = child.stdout.getReader()
  let head = Buffer.alloc(0)
  while (head.indexOf('\r\n\r\n') < 0) {
    const { done, value } = await reader.read()
    if (done) return new Response(head, { status: 500 })
    head = Buffer.concat([head, value])
  }
  const end = head.indexOf('\r\n\r\n')
  const headers = new Headers()
  let status = 200
  for (const line of head.subarray(0, end).toString('latin1').split('\r\n')) {
    const [name, ...value] = line.split(': ')
    if (name!.toLowerCase() === 'status') status = Number.parseInt(value.join(': '), 10)
    else headers.append(name!, value.join(': '))
  }
  let first: Uint8Array | null = head.subarray(end + 4)
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (first?.byteLength) controller.enqueue(first)
        else {
          const { done, value } = await reader.read()
          if (done) controller.close()
          else controller.enqueue(value)
        }
        first = null
      },
      cancel: () => child.kill(),
    }),
    { status, headers },
  )
}
